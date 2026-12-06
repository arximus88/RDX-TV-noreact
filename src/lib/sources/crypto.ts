/**
 * Криптографія для розшифрування `<player-control data-tag1>` uaserials
 * (у UDX: `pbkdf2_hmac::<Sha512>` + `cbc::Decryptor<Aes256>` з `Pkcs7`).
 *
 * На ТВ сторінка відкрита через `file://`, і `crypto.subtle` там може бути відсутній
 * (WebCrypto є лише в secure context). Тому:
 *   - `*Async`-функції спершу пробують `crypto.subtle`, а якщо його немає або він кинув
 *     виняток — переходять на чисту реалізацію;
 *   - чиста реалізація (SHA-512, HMAC-SHA512, PBKDF2-HMAC-SHA512, AES-CBC decrypt + PKCS7)
 *     без залежностей і без Node API.
 *
 * Обсяг роботи малий (PBKDF2 на 999 ітерацій ≈ 2000 стискань SHA-512 + кілька КБ AES),
 * тож табличних оптимізацій немає — пріоритет компактність і перевірюваність.
 */

export type CryptoImpl = "auto" | "subtle" | "pure";

// ───────────────────────────── кодування ─────────────────────────────

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_LOOKUP: Int16Array = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) t[B64_ALPHABET.charCodeAt(i)] = i;
  return t;
})();

/**
 * Суворе декодування base64 зі стандартним алфавітом, як у крейті `base64`:
 * - `"canonical"` ≡ `general_purpose::STANDARD` (паддінг обов'язковий і канонічний);
 * - `"none"` ≡ `general_purpose::STANDARD_NO_PAD` (паддінг заборонено).
 * В обох режимах ненульові «хвостові» біти та пробіли — помилка. Повертає `null` на помилці.
 */
export function base64Decode(s: string, padding: "canonical" | "none" = "canonical"): Uint8Array | null {
  let body = s;
  if (padding === "canonical") {
    if (s.length % 4 !== 0) return null;
    const pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
    body = s.slice(0, s.length - pad);
  }
  const rem = body.length % 4;
  if (rem === 1) return null;
  const out = new Uint8Array(Math.floor(body.length / 4) * 3 + (rem === 0 ? 0 : rem - 1));
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    const v = c < 128 ? B64_LOOKUP[c]! : -1;
    if (v < 0) return null;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >>> bits) & 0xff;
    }
  }
  // Хвостові біти останнього символу мають бути нульовими (decode_allow_trailing_bits = false).
  if (bits > 0 && (acc & ((1 << bits) - 1)) !== 0) return null;
  return out;
}

/** Як `hex::decode`: парна довжина, лише [0-9a-fA-F]. */
export function hexDecode(s: string): Uint8Array | null {
  if (s.length % 2 !== 0) return null;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) {
    const hi = hexVal(s.charCodeAt(i * 2));
    const lo = hexVal(s.charCodeAt(i * 2 + 1));
    if (hi < 0 || lo < 0) return null;
    out[i] = (hi << 4) | lo;
  }
  return out;
}

function hexVal(c: number): number {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 102) return c - 87;
  if (c >= 65 && c <= 70) return c - 55;
  return -1;
}

export function utf8Encode(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

/** Як `String::from_utf8(...).ok()`: невалідний UTF-8 → `null`. */
export function utf8DecodeStrict(b: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b);
  } catch {
    return null;
  }
}

// ───────────────────────────── SHA-512 ─────────────────────────────

let K512: Int32Array | null = null;
let H512: Int32Array | null = null;

/** Цілий корінь степеня `k` (floor) методом Ньютона. */
function iroot(n: bigint, k: bigint): bigint {
  let x = BigInt(1) << BigInt(Math.ceil(n.toString(2).length / Number(k)) + 1);
  for (;;) {
    const y = ((k - BigInt(1)) * x + n / x ** (k - BigInt(1))) / k;
    if (y >= x) return x;
    x = y;
  }
}

/**
 * Константи SHA-512 обчислюються з визначення FIPS 180-4 (дробові частини коренів
 * перших простих чисел), а не переписуються вручну — так немає ризику одруку.
 */
function initSha512Constants(): void {
  if (K512) return;
  const primes: number[] = [];
  for (let n = 2; primes.length < 80; n++) {
    let prime = true;
    for (const p of primes) {
      if (p * p > n) break;
      if (n % p === 0) {
        prime = false;
        break;
      }
    }
    if (prime) primes.push(n);
  }
  const mask32 = BigInt(0xffffffff);
  const split = (v: bigint, out: Int32Array, i: number) => {
    out[i * 2] = Number((v >> BigInt(32)) & mask32) | 0;
    out[i * 2 + 1] = Number(v & mask32) | 0;
  };
  const k = new Int32Array(160);
  for (let i = 0; i < 80; i++) split(iroot(BigInt(primes[i]!) << BigInt(192), BigInt(3)), k, i);
  const h = new Int32Array(16);
  for (let i = 0; i < 8; i++) split(iroot(BigInt(primes[i]!) << BigInt(128), BigInt(2)), h, i);
  K512 = k;
  H512 = h;
}

const TWO32 = 0x100000000;

function sha512Compress(st: Int32Array, w: Int32Array, data: Uint8Array, off: number): void {
  const K = K512!;
  for (let i = 0; i < 32; i++) {
    const j = off + i * 4;
    w[i] = (data[j]! << 24) | (data[j + 1]! << 16) | (data[j + 2]! << 8) | data[j + 3]!;
  }
  for (let i = 16; i < 80; i++) {
    let h = w[(i - 15) * 2]!;
    let l = w[(i - 15) * 2 + 1]!;
    // σ0 = ROTR1 ^ ROTR8 ^ SHR7
    const s0h = ((h >>> 1) | (l << 31)) ^ ((h >>> 8) | (l << 24)) ^ (h >>> 7);
    const s0l = ((l >>> 1) | (h << 31)) ^ ((l >>> 8) | (h << 24)) ^ ((l >>> 7) | (h << 25));
    h = w[(i - 2) * 2]!;
    l = w[(i - 2) * 2 + 1]!;
    // σ1 = ROTR19 ^ ROTR61 ^ SHR6
    const s1h = ((h >>> 19) | (l << 13)) ^ ((l >>> 29) | (h << 3)) ^ (h >>> 6);
    const s1l = ((l >>> 19) | (h << 13)) ^ ((h >>> 29) | (l << 3)) ^ ((l >>> 6) | (h << 26));
    const lo = (s0l >>> 0) + (s1l >>> 0) + (w[(i - 7) * 2 + 1]! >>> 0) + (w[(i - 16) * 2 + 1]! >>> 0);
    w[i * 2] = s0h + s1h + w[(i - 7) * 2]! + w[(i - 16) * 2]! + Math.floor(lo / TWO32);
    w[i * 2 + 1] = lo;
  }

  let ah = st[0]!, al = st[1]!, bh = st[2]!, bl = st[3]!, ch = st[4]!, cl = st[5]!, dh = st[6]!, dl = st[7]!;
  let eh = st[8]!, el = st[9]!, fh = st[10]!, fl = st[11]!, gh = st[12]!, gl = st[13]!, hh = st[14]!, hl = st[15]!;

  for (let i = 0; i < 80; i++) {
    // Σ1(e) = ROTR14 ^ ROTR18 ^ ROTR41
    const S1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
    const S1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
    const chh = (eh & fh) ^ (~eh & gh);
    const chl = (el & fl) ^ (~el & gl);
    const t1lo = (hl >>> 0) + (S1l >>> 0) + (chl >>> 0) + (K[i * 2 + 1]! >>> 0) + (w[i * 2 + 1]! >>> 0);
    const t1h = (hh + S1h + chh + K[i * 2]! + w[i * 2]! + Math.floor(t1lo / TWO32)) | 0;
    const t1l = t1lo | 0;
    // Σ0(a) = ROTR28 ^ ROTR34 ^ ROTR39
    const S0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
    const S0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
    const majh = (ah & bh) ^ (ah & ch) ^ (bh & ch);
    const majl = (al & bl) ^ (al & cl) ^ (bl & cl);
    const t2lo = (S0l >>> 0) + (majl >>> 0);
    const t2h = (S0h + majh + Math.floor(t2lo / TWO32)) | 0;
    const t2l = t2lo | 0;

    hh = gh; hl = gl;
    gh = fh; gl = fl;
    fh = eh; fl = el;
    const elo = (dl >>> 0) + (t1l >>> 0);
    eh = (dh + t1h + Math.floor(elo / TWO32)) | 0;
    el = elo | 0;
    dh = ch; dl = cl;
    ch = bh; cl = bl;
    bh = ah; bl = al;
    const alo = (t1l >>> 0) + (t2l >>> 0);
    ah = (t1h + t2h + Math.floor(alo / TWO32)) | 0;
    al = alo | 0;
  }

  const add = (i: number, h: number, l: number) => {
    const lo = (st[i + 1]! >>> 0) + (l >>> 0);
    st[i] = st[i]! + h + Math.floor(lo / TWO32);
    st[i + 1] = lo;
  };
  add(0, ah, al);
  add(2, bh, bl);
  add(4, ch, cl);
  add(6, dh, dl);
  add(8, eh, el);
  add(10, fh, fl);
  add(12, gh, gl);
  add(14, hh, hl);
}

/** Потоковий SHA-512 (лише для повідомлень < 2^53 біт, чого вистачає з запасом). */
export class Sha512 {
  private st: Int32Array;
  private w = new Int32Array(160);
  private buf = new Uint8Array(128);
  private bufLen = 0;
  private total = 0;

  constructor(state?: Int32Array) {
    initSha512Constants();
    this.st = state ? state.slice() : H512!.slice();
  }

  update(data: Uint8Array): this {
    let i = 0;
    this.total += data.length;
    if (this.bufLen > 0) {
      const take = Math.min(128 - this.bufLen, data.length);
      this.buf.set(data.subarray(0, take), this.bufLen);
      this.bufLen += take;
      i = take;
      if (this.bufLen < 128) return this;
      sha512Compress(this.st, this.w, this.buf, 0);
      this.bufLen = 0;
    }
    for (; i + 128 <= data.length; i += 128) sha512Compress(this.st, this.w, data, i);
    if (i < data.length) {
      this.buf.set(data.subarray(i), 0);
      this.bufLen = data.length - i;
    }
    return this;
  }

  digest(): Uint8Array {
    const bitLen = this.total * 8;
    const tail = new Uint8Array(this.bufLen + 17 <= 128 ? 128 : 256);
    tail.set(this.buf.subarray(0, this.bufLen));
    tail[this.bufLen] = 0x80;
    const hi = Math.floor(bitLen / TWO32);
    const lo = bitLen >>> 0;
    const e = tail.length;
    tail[e - 8] = hi >>> 24;
    tail[e - 7] = hi >>> 16;
    tail[e - 6] = hi >>> 8;
    tail[e - 5] = hi;
    tail[e - 4] = lo >>> 24;
    tail[e - 3] = lo >>> 16;
    tail[e - 2] = lo >>> 8;
    tail[e - 1] = lo;
    const st = this.st.slice();
    for (let off = 0; off < tail.length; off += 128) sha512Compress(st, this.w, tail, off);
    const out = new Uint8Array(64);
    for (let i = 0; i < 16; i++) {
      const v = st[i]!;
      out[i * 4] = v >>> 24;
      out[i * 4 + 1] = v >>> 16;
      out[i * 4 + 2] = v >>> 8;
      out[i * 4 + 3] = v;
    }
    return out;
  }

  clone(): Sha512 {
    const c = new Sha512(this.st);
    c.buf.set(this.buf);
    c.bufLen = this.bufLen;
    c.total = this.total;
    return c;
  }
}

export function sha512(data: Uint8Array): Uint8Array {
  return new Sha512().update(data).digest();
}

/** Попередньо «завантажені» стани ipad/opad, щоб не перераховувати ключ на кожну ітерацію PBKDF2. */
function hmacSha512Keyed(key: Uint8Array): (msg: Uint8Array) => Uint8Array {
  const k = key.length > 128 ? sha512(key) : key;
  const ipad = new Uint8Array(128).fill(0x36);
  const opad = new Uint8Array(128).fill(0x5c);
  for (let i = 0; i < k.length; i++) {
    ipad[i]! ^= k[i]!;
    opad[i]! ^= k[i]!;
  }
  const inner = new Sha512().update(ipad);
  const outer = new Sha512().update(opad);
  return (msg) => outer.clone().update(inner.clone().update(msg).digest()).digest();
}

export function hmacSha512(key: Uint8Array, msg: Uint8Array): Uint8Array {
  return hmacSha512Keyed(key)(msg);
}

/** PBKDF2-HMAC-SHA512 (RFC 8018), чиста реалізація. */
export function pbkdf2Sha512(password: Uint8Array, salt: Uint8Array, iterations: number, dkLen: number): Uint8Array {
  if (iterations < 1) throw new RangeError("PBKDF2: iterations must be >= 1");
  const prf = hmacSha512Keyed(password);
  const out = new Uint8Array(dkLen);
  const block = new Uint8Array(salt.length + 4);
  block.set(salt);
  for (let i = 1, pos = 0; pos < dkLen; i++, pos += 64) {
    block[salt.length] = i >>> 24;
    block[salt.length + 1] = i >>> 16;
    block[salt.length + 2] = i >>> 8;
    block[salt.length + 3] = i;
    let u = prf(block);
    const t = u.slice();
    for (let j = 1; j < iterations; j++) {
      u = prf(u);
      for (let x = 0; x < 64; x++) t[x]! ^= u[x]!;
    }
    out.set(t.subarray(0, Math.min(64, dkLen - pos)), pos);
  }
  return out;
}

// ───────────────────────────── AES ─────────────────────────────

let SBOX: Uint8Array | null = null;
let INV_SBOX: Uint8Array | null = null;
let MUL9: Uint8Array, MUL11: Uint8Array, MUL13: Uint8Array, MUL14: Uint8Array;

function gmul(a: number, b: number): number {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

/** S-box генерується з визначення (обернення в GF(2^8) + афінне перетворення), без таблиць-літералів. */
function initAes(): void {
  if (SBOX) return;
  const sbox = new Uint8Array(256);
  const inv = new Uint8Array(256);
  const rotl8 = (x: number, s: number) => ((x << s) | (x >>> (8 - s))) & 0xff;
  let p = 1;
  let q = 1;
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0)) & 0xff; // p *= 3
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    q &= 0xff;
    if (q & 0x80) q ^= 0x09; // q /= 3
    sbox[p] = q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4) ^ 0x63;
  } while (p !== 1);
  sbox[0] = 0x63;
  for (let i = 0; i < 256; i++) inv[sbox[i]!] = i;
  MUL9 = new Uint8Array(256);
  MUL11 = new Uint8Array(256);
  MUL13 = new Uint8Array(256);
  MUL14 = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    MUL9[i] = gmul(i, 9);
    MUL11[i] = gmul(i, 11);
    MUL13[i] = gmul(i, 13);
    MUL14[i] = gmul(i, 14);
  }
  SBOX = sbox;
  INV_SBOX = inv;
}

function aesExpandKey(key: Uint8Array): { rk: Uint8Array; rounds: number } {
  const nk = key.length / 4;
  const rounds = nk + 6;
  const words = 4 * (rounds + 1);
  const rk = new Uint8Array(words * 4);
  rk.set(key);
  const S = SBOX!;
  let rcon = 1;
  for (let i = nk; i < words; i++) {
    let t0 = rk[(i - 1) * 4]!, t1 = rk[(i - 1) * 4 + 1]!, t2 = rk[(i - 1) * 4 + 2]!, t3 = rk[(i - 1) * 4 + 3]!;
    if (i % nk === 0) {
      const tmp = t0;
      t0 = S[t1]! ^ rcon;
      t1 = S[t2]!;
      t2 = S[t3]!;
      t3 = S[tmp]!;
      rcon = gmul(rcon, 2);
    } else if (nk > 6 && i % nk === 4) {
      t0 = S[t0]!;
      t1 = S[t1]!;
      t2 = S[t2]!;
      t3 = S[t3]!;
    }
    const b = (i - nk) * 4;
    rk[i * 4] = rk[b]! ^ t0;
    rk[i * 4 + 1] = rk[b + 1]! ^ t1;
    rk[i * 4 + 2] = rk[b + 2]! ^ t2;
    rk[i * 4 + 3] = rk[b + 3]! ^ t3;
  }
  return { rk, rounds };
}

function aesDecryptBlock(rk: Uint8Array, rounds: number, s: Uint8Array): void {
  const IS = INV_SBOX!;
  const tmp = new Uint8Array(16);
  const addRoundKey = (r: number) => {
    for (let i = 0; i < 16; i++) s[i]! ^= rk[r * 16 + i]!;
  };
  // InvShiftRows + InvSubBytes: s'[r][c] = S⁻¹(s[r][(c - r) mod 4]); байт (r, c) лежить за індексом r + 4c.
  const invShiftSub = () => {
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) tmp[r + 4 * c] = IS[s[r + 4 * ((c - r + 4) & 3)]!]!;
    }
    s.set(tmp);
  };
  addRoundKey(rounds);
  for (let round = rounds - 1; round >= 1; round--) {
    invShiftSub();
    addRoundKey(round);
    for (let c = 0; c < 4; c++) {
      const i = c * 4;
      const a0 = s[i]!, a1 = s[i + 1]!, a2 = s[i + 2]!, a3 = s[i + 3]!;
      s[i] = MUL14[a0]! ^ MUL11[a1]! ^ MUL13[a2]! ^ MUL9[a3]!;
      s[i + 1] = MUL9[a0]! ^ MUL14[a1]! ^ MUL11[a2]! ^ MUL13[a3]!;
      s[i + 2] = MUL13[a0]! ^ MUL9[a1]! ^ MUL14[a2]! ^ MUL11[a3]!;
      s[i + 3] = MUL11[a0]! ^ MUL13[a1]! ^ MUL9[a2]! ^ MUL14[a3]!;
    }
  }
  invShiftSub();
  addRoundKey(0);
}

/** Шифрування одного блоку — лише для тестів (NIST FIPS-197 вектори) і перевірки дешифратора. */
export function aesEncryptBlock(key: Uint8Array, block: Uint8Array): Uint8Array {
  initAes();
  const { rk, rounds } = aesExpandKey(key);
  const S = SBOX!;
  const s = block.slice();
  const tmp = new Uint8Array(16);
  const xt = (b: number) => ((b << 1) ^ (b & 0x80 ? 0x1b : 0)) & 0xff;
  for (let i = 0; i < 16; i++) s[i]! ^= rk[i]!;
  for (let round = 1; round <= rounds; round++) {
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) tmp[r + 4 * c] = S[s[r + 4 * ((c + r) & 3)]!]!;
    }
    s.set(tmp);
    if (round !== rounds) {
      for (let c = 0; c < 4; c++) {
        const i = c * 4;
        const a0 = s[i]!, a1 = s[i + 1]!, a2 = s[i + 2]!, a3 = s[i + 3]!;
        const all = a0 ^ a1 ^ a2 ^ a3;
        s[i] = a0 ^ all ^ xt(a0 ^ a1);
        s[i + 1] = a1 ^ all ^ xt(a1 ^ a2);
        s[i + 2] = a2 ^ all ^ xt(a2 ^ a3);
        s[i + 3] = a3 ^ all ^ xt(a3 ^ a0);
      }
    }
    for (let i = 0; i < 16; i++) s[i]! ^= rk[round * 16 + i]!;
  }
  return s;
}

/** AES-CBC без зняття паддінгу. `null`, якщо довжини ключа/IV/шифротексту некоректні. */
export function aesCbcDecryptRaw(key: Uint8Array, iv: Uint8Array, ct: Uint8Array): Uint8Array | null {
  if (![16, 24, 32].includes(key.length) || iv.length !== 16 || ct.length % 16 !== 0) return null;
  initAes();
  const { rk, rounds } = aesExpandKey(key);
  const out = new Uint8Array(ct.length);
  const block = new Uint8Array(16);
  let prev = iv;
  for (let off = 0; off < ct.length; off += 16) {
    const c = ct.subarray(off, off + 16);
    block.set(c);
    aesDecryptBlock(rk, rounds, block);
    for (let i = 0; i < 16; i++) out[off + i] = block[i]! ^ prev[i]!;
    prev = c;
  }
  return out;
}

/** Зняття PKCS#7; `null` на некоректному паддінгу (як `decrypt_padded_mut::<Pkcs7>` → Err). */
export function pkcs7Unpad(data: Uint8Array): Uint8Array | null {
  if (data.length === 0 || data.length % 16 !== 0) return null;
  const n = data[data.length - 1]!;
  if (n < 1 || n > 16) return null;
  for (let i = data.length - n; i < data.length; i++) if (data[i] !== n) return null;
  return data.subarray(0, data.length - n);
}

/** AES-CBC + PKCS7, чиста реалізація. */
export function aesCbcDecrypt(key: Uint8Array, iv: Uint8Array, ct: Uint8Array): Uint8Array | null {
  const raw = aesCbcDecryptRaw(key, iv, ct);
  return raw ? pkcs7Unpad(raw) : null;
}

// ───────────────────────────── SHA-256 ─────────────────────────────
// Потрібен для proof-of-work Anubis (src/lib/net/anubis.ts). Константи, як і в SHA-512,
// не зашиваємо таблицею: K — дробові частини кубічних коренів перших 64 простих, H — квадратних.

let K256: Int32Array | null = null;
let H256: Int32Array | null = null;

function initSha256Constants(): void {
  if (K256) return;
  const primes: number[] = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p !== 0)) primes.push(n);
  const frac = (x: number) => ((x - Math.floor(x)) * 0x100000000) | 0;
  K256 = Int32Array.from(primes, (p) => frac(Math.cbrt(p)));
  H256 = Int32Array.from(primes.slice(0, 8), (p) => frac(Math.sqrt(p)));
}

const rotr32 = (x: number, n: number) => (x >>> n) | (x << (32 - n));

function sha256Compress(st: Int32Array, w: Int32Array, data: Uint8Array, off: number): void {
  const k = K256!;
  for (let i = 0; i < 16; i++) {
    const j = off + i * 4;
    w[i] = (data[j]! << 24) | (data[j + 1]! << 16) | (data[j + 2]! << 8) | data[j + 3]!;
  }
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15]!;
    const y = w[i - 2]!;
    const s0 = rotr32(x, 7) ^ rotr32(x, 18) ^ (x >>> 3);
    const s1 = rotr32(y, 17) ^ rotr32(y, 19) ^ (y >>> 10);
    w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
  }
  let a = st[0]!;
  let b = st[1]!;
  let c = st[2]!;
  let d = st[3]!;
  let e = st[4]!;
  let f = st[5]!;
  let g = st[6]!;
  let h = st[7]!;
  for (let i = 0; i < 64; i++) {
    const t1 = (h + (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) + ((e & f) ^ (~e & g)) + k[i]! + w[i]!) | 0;
    const t2 = ((rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  st[0] = (st[0]! + a) | 0;
  st[1] = (st[1]! + b) | 0;
  st[2] = (st[2]! + c) | 0;
  st[3] = (st[3]! + d) | 0;
  st[4] = (st[4]! + e) | 0;
  st[5] = (st[5]! + f) | 0;
  st[6] = (st[6]! + g) | 0;
  st[7] = (st[7]! + h) | 0;
}

const SHA256_W = new Int32Array(64);

/** SHA-256 одним викликом (повідомлення < 2^53 біт), чиста реалізація. */
export function sha256(data: Uint8Array): Uint8Array {
  initSha256Constants();
  const st = H256!.slice();
  const full = data.length - (data.length % 64);
  for (let off = 0; off < full; off += 64) sha256Compress(st, SHA256_W, data, off);
  const rest = data.length - full;
  const tail = new Uint8Array(rest + 9 <= 64 ? 64 : 128);
  tail.set(data.subarray(full));
  tail[rest] = 0x80;
  const bitLen = data.length * 8;
  const hi = Math.floor(bitLen / TWO32);
  const e = tail.length;
  tail[e - 8] = hi >>> 24;
  tail[e - 7] = hi >>> 16;
  tail[e - 6] = hi >>> 8;
  tail[e - 5] = hi;
  tail[e - 4] = bitLen >>> 24;
  tail[e - 3] = bitLen >>> 16;
  tail[e - 2] = bitLen >>> 8;
  tail[e - 1] = bitLen;
  for (let off = 0; off < e; off += 64) sha256Compress(st, SHA256_W, tail, off);
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    const v = st[i]!;
    out[i * 4] = v >>> 24;
    out[i * 4 + 1] = v >>> 16;
    out[i * 4 + 2] = v >>> 8;
    out[i * 4 + 3] = v;
  }
  return out;
}

export function toHex(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += (b[i]! < 16 ? "0" : "") + b[i]!.toString(16);
  return s;
}

// ───────────────────────────── WebCrypto з відкатом ─────────────────────────────

function getSubtle(): SubtleCrypto | null {
  try {
    const s = globalThis.crypto?.subtle;
    return s && typeof s.deriveBits === "function" && typeof s.decrypt === "function" ? s : null;
  } catch {
    return null;
  }
}

/** Чи доступний `crypto.subtle` у поточному середовищі. */
export function hasSubtle(): boolean {
  return getSubtle() !== null;
}

function buf(b: Uint8Array): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

export async function pbkdf2Sha512Async(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  dkLen: number,
  impl: CryptoImpl = "auto",
): Promise<Uint8Array> {
  const subtle = impl === "pure" ? null : getSubtle();
  if (impl === "subtle" && !subtle) throw new Error("crypto.subtle недоступний");
  if (subtle) {
    try {
      const pw = await subtle.importKey("raw", buf(password), "PBKDF2", false, ["deriveBits"]);
      const bits = await subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-512", salt: buf(salt), iterations },
        pw,
        dkLen * 8,
      );
      return new Uint8Array(bits);
    } catch (err) {
      if (impl === "subtle") throw err;
    }
  }
  return pbkdf2Sha512(password, salt, iterations, dkLen);
}

export async function aesCbcDecryptAsync(
  key: Uint8Array,
  iv: Uint8Array,
  ct: Uint8Array,
  impl: CryptoImpl = "auto",
): Promise<Uint8Array | null> {
  // Ті самі перевірки, що й у `new_from_slices` + блочність шифротексту.
  if (![16, 24, 32].includes(key.length) || iv.length !== 16 || ct.length === 0 || ct.length % 16 !== 0) {
    return null;
  }
  const subtle = impl === "pure" ? null : getSubtle();
  if (impl === "subtle" && !subtle) throw new Error("crypto.subtle недоступний");
  if (subtle) {
    try {
      const k = await subtle.importKey("raw", buf(key), "AES-CBC", false, ["decrypt"]);
      return new Uint8Array(await subtle.decrypt({ name: "AES-CBC", iv: buf(iv) }, k, buf(ct)));
    } catch (err) {
      if (impl === "subtle") return null; // OperationError = некоректний паддінг
      void err;
    }
  }
  return aesCbcDecrypt(key, iv, ct);
}

function getDigest(): SubtleCrypto | null {
  try {
    const s = globalThis.crypto?.subtle;
    return s && typeof s.digest === "function" ? s : null;
  } catch {
    return null;
  }
}

/** SHA-256: `crypto.subtle.digest`, а без нього (ТВ на `file://`) або при помилці — чиста реалізація. */
export async function sha256Async(data: Uint8Array, impl: CryptoImpl = "auto"): Promise<Uint8Array> {
  const subtle = impl === "pure" ? null : getDigest();
  if (impl === "subtle" && !subtle) throw new Error("crypto.subtle недоступний");
  if (subtle) {
    try {
      return new Uint8Array(await subtle.digest("SHA-256", buf(data)));
    } catch (err) {
      if (impl === "subtle") throw err;
    }
  }
  return sha256(data);
}
