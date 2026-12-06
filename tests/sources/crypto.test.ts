import { afterEach, describe, expect, test } from "bun:test";
import {
  aesCbcDecrypt,
  aesCbcDecryptAsync,
  aesCbcDecryptRaw,
  aesEncryptBlock,
  base64Decode,
  hasSubtle,
  hexDecode,
  hmacSha512,
  pbkdf2Sha512,
  pbkdf2Sha512Async,
  pkcs7Unpad,
  sha512,
  Sha512,
} from "../../src/lib/sources/crypto";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => hexDecode(s.replace(/\s+/g, ""))!;
const ascii = (s: string) => new TextEncoder().encode(s);

describe("SHA-512 (FIPS 180-4 / NIST CAVS)", () => {
  test("порожнє повідомлення", () => {
    expect(hex(sha512(new Uint8Array()))).toBe(
      "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e",
    );
  });
  test("abc", () => {
    expect(hex(sha512(ascii("abc")))).toBe(
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    );
  });
  test("896 біт (два блоки)", () => {
    const m =
      "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu";
    expect(hex(sha512(ascii(m)))).toBe(
      "8e959b75dae313da8cf4f72814fc143f8f7779c6eb9f7fa17299aeadb6889018501d289e4900f7e4331b99dec4b5433ac7d329eeb6dd26545e96e55b874be909",
    );
  });
  test("мільйон 'a', потоково шматками різного розміру", () => {
    const h = new Sha512();
    const chunk = new Uint8Array(997).fill(0x61);
    let left = 1_000_000;
    while (left > 0) {
      const n = Math.min(left, chunk.length);
      h.update(chunk.subarray(0, n));
      left -= n;
    }
    expect(hex(h.digest())).toBe(
      "e718483d0ce769644e2e42c7bc15b4638e1f98b13b2044285632a803afa973ebde0ff244877ea60a4cb0432ce577c31beb009c5c2c49aa2e4eadb217ad8cc09b",
    );
  });
  test("межі паддінгу 111/112/127/128 байт збігаються з crypto.subtle", async () => {
    for (const n of [0, 1, 111, 112, 113, 127, 128, 129, 255, 256]) {
      const m = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 0xff);
      const ref = new Uint8Array(await crypto.subtle.digest("SHA-512", m));
      expect(hex(sha512(m))).toBe(hex(ref));
    }
  });
});

describe("HMAC-SHA512 (RFC 4231)", () => {
  test("TC1", () => {
    expect(hex(hmacSha512(new Uint8Array(20).fill(0x0b), ascii("Hi There")))).toBe(
      "87aa7cdea5ef619d4ff0b4241a1d6cb02379f4e2ce4ec2787ad0b30545e17cdedaa833b7d6b8a702038b274eaea3f4e4be9d914eeb61f1702e696c203a126854",
    );
  });
  test("TC2", () => {
    expect(hex(hmacSha512(ascii("Jefe"), ascii("what do ya want for nothing?")))).toBe(
      "164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea2505549758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737",
    );
  });
  test("TC6 — ключ довший за блок", () => {
    expect(
      hex(hmacSha512(new Uint8Array(131).fill(0xaa), ascii("Test Using Larger Than Block-Size Key - Hash Key First"))),
    ).toBe(
      "80b24263c7c1a3ebb71493c1dd7be8b49b46d1f41b4aeec1121b013783f8f3526b56d037e05f2598bd0fd2215d6a1e5295e64f73f63f0aec8b915a985d786598",
    );
  });
});

describe("PBKDF2-HMAC-SHA512 (вектори RFC 6070, перераховані для SHA-512)", () => {
  const cases: Array<[string, string, number, string]> = [
    [
      "password",
      "salt",
      1,
      "867f70cf1ade02cff3752599a3a53dc4af34c7a669815ae5d513554e1c8cf252c02d470a285a0501bad999bfe943c08f050235d7d68b1da55e63f73b60a57fce",
    ],
    [
      "password",
      "salt",
      2,
      "e1d9c16aa681708a45f5c7c4e215ceb66e011a2e9f0040713f18aefdb866d53cf76cab2868a39b9f7840edce4fef5a82be67335c77a6068e04112754f27ccf4e",
    ],
    [
      "password",
      "salt",
      4096,
      "d197b1b33db0143e018b12f3d1d1479e6cdebdcc97c5c0f87f6902e072f457b5143f30602641b3d55cd335988cb36b84376060ecd532e039b742a239434af2d5",
    ],
    [
      "passwordPASSWORDpassword",
      "saltSALTsaltSALTsaltSALTsaltSALTsalt",
      4096,
      "8c0511f4c6e597c6ac6315d8f0362e225f3c501495ba23b868c005174dc4ee71115b59f9e60cd9532fa33e0f75aefe30225c583a186cd82bd4daea9724a3d3b8",
    ],
  ];
  for (const [p, s, c, dk] of cases) {
    test(`${p}/${s}/${c}`, () => {
      expect(hex(pbkdf2Sha512(ascii(p), ascii(s), c, 64))).toBe(dk);
    });
  }
  test("dkLen > 64 (кілька блоків) і < 64 збігаються з crypto.subtle", async () => {
    for (const len of [16, 32, 100, 130]) {
      const a = await pbkdf2Sha512Async(ascii("pw"), ascii("NaCl"), 10, len, "pure");
      const b = await pbkdf2Sha512Async(ascii("pw"), ascii("NaCl"), 10, len, "subtle");
      expect(hex(a)).toBe(hex(b));
    }
  });
});

describe("AES (FIPS-197 додаток C, SP 800-38A F.2)", () => {
  const pt = unhex("00112233445566778899aabbccddeeff");
  const cases: Array<[string, string]> = [
    ["000102030405060708090a0b0c0d0e0f", "69c4e0d86a7b0430d8cdb78070b4c55a"],
    ["000102030405060708090a0b0c0d0e0f1011121314151617", "dda97ca4864cdfe06eaf70a0ec0d7191"],
    ["000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "8ea2b7ca516745bfeafc49904b496089"],
  ];
  for (const [key, ct] of cases) {
    test(`AES-${key.length * 4} шифрування і розшифрування блоку`, () => {
      expect(hex(aesEncryptBlock(unhex(key), pt))).toBe(ct);
      // CBC з нульовим IV на одному блоці = чистий блоковий decrypt.
      expect(hex(aesCbcDecryptRaw(unhex(key), new Uint8Array(16), unhex(ct))!)).toBe(hex(pt));
    });
  }

  test("CBC-AES256.Decrypt (SP 800-38A F.2.6)", () => {
    const key = unhex("603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4");
    const iv = unhex("000102030405060708090a0b0c0d0e0f");
    const ct = unhex(`f58c4c04d6e5f1ba779eabfb5f7bfbd6 9cfc4e967edb808d679f777bc6702c7d
      39f23369a9d9bacfa530e26304231461 b2eb05e2c39be9fcda6c19078c6a9d1b`);
    const expected = `6bc1bee22e409f96e93d7e117393172a ae2d8a571e03ac9c9eb76fac45af8e51
      30c81c46a35ce411e5fbc1191a0a52ef f69f2445df4f9b17ad2b417be66c3710`.replace(/\s+/g, "");
    expect(hex(aesCbcDecryptRaw(key, iv, ct)!)).toBe(expected);
  });

  test("PKCS7: коректний і зіпсований паддінг", () => {
    expect(hex(pkcs7Unpad(unhex("41424344" + "0c".repeat(12)))!)).toBe("41424344");
    expect(pkcs7Unpad(new Uint8Array(16).fill(16))!.length).toBe(0);
    expect(pkcs7Unpad(unhex("41424344" + "0c".repeat(11) + "0b"))).toBeNull();
    expect(pkcs7Unpad(unhex("00".repeat(15) + "00"))).toBeNull();
    expect(pkcs7Unpad(unhex("00".repeat(15) + "11"))).toBeNull();
    expect(pkcs7Unpad(new Uint8Array(0))).toBeNull();
  });

  test("некоректні довжини ключа/IV/шифротексту → null", async () => {
    expect(aesCbcDecrypt(new Uint8Array(31), new Uint8Array(16), new Uint8Array(16))).toBeNull();
    expect(aesCbcDecrypt(new Uint8Array(32), new Uint8Array(15), new Uint8Array(16))).toBeNull();
    expect(aesCbcDecrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array(17))).toBeNull();
    expect(await aesCbcDecryptAsync(new Uint8Array(32), new Uint8Array(16), new Uint8Array(0))).toBeNull();
  });
});

describe("crypto.subtle і чиста реалізація дають однаковий результат", () => {
  const realCrypto = globalThis.crypto;
  afterEach(() => {
    Object.defineProperty(globalThis, "crypto", { value: realCrypto, configurable: true, writable: true });
  });

  test("subtle доступний у bun", () => {
    expect(hasSubtle()).toBe(true);
  });

  test("AES-256-CBC/PKCS7 на випадкових даних різної довжини", async () => {
    for (const len of [0, 1, 15, 16, 17, 100, 1000]) {
      const key = crypto.getRandomValues(new Uint8Array(32));
      const iv = crypto.getRandomValues(new Uint8Array(16));
      const plain = crypto.getRandomValues(new Uint8Array(len));
      const k = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["encrypt"]);
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, k, plain));
      const viaSubtle = await aesCbcDecryptAsync(key, iv, ct, "subtle");
      const viaPure = await aesCbcDecryptAsync(key, iv, ct, "pure");
      expect(hex(viaSubtle!)).toBe(hex(plain));
      expect(hex(viaPure!)).toBe(hex(plain));
    }
  });

  test("зіпсований шифротекст: обидва шляхи → null", async () => {
    const key = new Uint8Array(32).fill(1);
    const iv = new Uint8Array(16).fill(2);
    const k = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["encrypt"]);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, k, ascii("hello world")));
    // Один блок: зміна останнього байта IV детерміновано перетворює паддінг 0x05 на 0xfa.
    const badIv = iv.slice();
    badIv[15]! ^= 0xff;
    expect(await aesCbcDecryptAsync(key, badIv, ct, "subtle")).toBeNull();
    expect(await aesCbcDecryptAsync(key, badIv, ct, "pure")).toBeNull();
    expect(await aesCbcDecryptAsync(key, badIv, ct, "auto")).toBeNull();
  });

  test("без crypto.subtle (як на ТВ з file://) auto переходить на чисту реалізацію", async () => {
    const expected = hex(pbkdf2Sha512(ascii("password"), ascii("salt"), 2, 64));
    Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true, writable: true });
    expect(hasSubtle()).toBe(false);
    expect(hex(await pbkdf2Sha512Async(ascii("password"), ascii("salt"), 2, 64))).toBe(expected);
    let threw = false;
    try {
      await pbkdf2Sha512Async(ascii("p"), ascii("s"), 1, 32, "subtle");
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });
});

describe("кодування (як крейти base64/hex)", () => {
  test("base64 STANDARD: канонічний паддінг обов'язковий", () => {
    expect(hex(base64Decode("TWFu")!)).toBe("4d616e");
    expect(hex(base64Decode("TWE=")!)).toBe("4d61");
    expect(hex(base64Decode("TQ==")!)).toBe("4d");
    expect(base64Decode("TWE")).toBeNull(); // немає паддінгу
    expect(base64Decode("TQ=")).toBeNull();
    expect(base64Decode("TR==")).toBeNull(); // ненульові хвостові біти
    expect(base64Decode("T===")).toBeNull();
    expect(base64Decode("TW E=")).toBeNull();
    expect(base64Decode("TWE=TWE=")).toBeNull(); // паддінг посередині
    expect(base64Decode("")!.length).toBe(0);
  });
  test("base64 STANDARD_NO_PAD", () => {
    expect(hex(base64Decode("TWE", "none")!)).toBe("4d61");
    expect(base64Decode("TWE=", "none")).toBeNull();
    expect(base64Decode("T", "none")).toBeNull();
  });
  test("hex", () => {
    expect(hex(hexDecode("00fFaB")!)).toBe("00ffab");
    expect(hexDecode("abc")).toBeNull();
    expect(hexDecode("zz")).toBeNull();
  });
});
