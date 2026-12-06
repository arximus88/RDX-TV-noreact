/**
 * Anubis (TecharoHQ/anubis) — захист від ботів через proof-of-work: замість сторінки сайт віддає
 * HTML із JSON-викликом, браузер підбирає nonce, для якого SHA-256(randomData + nonce) починається
 * з `difficulty` нульових hex-цифр, і проходить `pass-challenge`, отримуючи куку.
 *
 * Порт `packages/tv-core/src/anubis.ts` з thecapibara/KFDX (GPL-3.0). Відмінності:
 * - мережа не тут: `solveAnubis` приймає транспорт, а повтор запиту робить `src/lib/net/http.ts`;
 * - хешування синхронне чисте (`sha256` з crypto.ts): на коротких рядках воно в ~10 разів швидше
 *   за `await crypto.subtle.digest` на кожен nonce і не залежить від secure context на ТВ;
 * - розпізнаємо лише за `<script id="anubis_challenge">` (а не за текстом «не бот» чи шляхом
 *   `/.within.website/`), щоб не зламати звичайну сторінку, яка їх просто згадує;
 *   підтримано й старий формат, де `challenge` — рядок.
 */
import { sha256, toHex, utf8Encode } from "../sources/crypto";
import type { HttpOptions, HttpTransport } from "./http";

const PASS_PATH = "/.within.website/x/cmd/anubis/api/pass-challenge";
const CHALLENGE_RE = /<script[^>]*id=["']anubis_challenge["'][^>]*>([\s\S]*?)<\/script>/;

/** Бюджет на підбір: на слабкому ТВ складність 4 (≈65 тис. хешів) вкладається з запасом. */
const MAX_POW_MS = 10_000;
const MAX_NONCE = 5_000_000;
/** Раз на стільки хешів віддаємо керування UI, щоб пульт не «замерзав». */
const YIELD_EVERY = 2048;

export interface AnubisChallenge {
  /** Ідентифікатор виклику (новий формат); у старому форматі його немає. */
  id?: string;
  randomData: string;
  difficulty: number;
}

export interface PowSolution {
  nonce: number;
  hash: string;
  elapsedMs: number;
}

/** Сторінка-виклик завжди містить `<script id="anubis_challenge">` з JSON. */
export function isAnubisChallenge(html: string): boolean {
  return html.includes("anubis_challenge") && CHALLENGE_RE.test(html);
}

export function parseAnubisChallenge(html: string): AnubisChallenge | null {
  const raw = html.match(CHALLENGE_RE)?.[1]?.trim();
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as {
      rules?: { algorithm?: string; difficulty?: number };
      challenge?: string | { id?: string; randomData?: string; difficulty?: number };
    };
    // "fast" і "slow" — той самий SHA-256 PoW (різниться лише клієнтська реалізація);
    // інші алгоритми (metarefresh, preact…) не підтримуємо.
    const alg = p.rules?.algorithm?.trim().toLowerCase();
    if (alg && alg !== "fast" && alg !== "slow") return null;
    const ch = p.challenge;
    const randomData = typeof ch === "string" ? ch : ch?.randomData;
    if (!randomData) return null;
    const rawDiff = (typeof ch === "object" ? ch.difficulty : undefined) ?? p.rules?.difficulty ?? 4;
    return {
      id: typeof ch === "object" ? ch.id : undefined,
      randomData,
      difficulty: Math.min(8, Math.max(1, Math.round(rawDiff))),
    };
  } catch {
    return null;
  }
}

/** Чи починається хеш з `difficulty` нульових hex-цифр (перевірка по байтах, без рядка). */
function hasZeroPrefix(h: Uint8Array, difficulty: number): boolean {
  const full = difficulty >> 1;
  for (let i = 0; i < full; i++) if (h[i] !== 0) return false;
  return difficulty % 2 === 0 || h[full]! < 16;
}

export async function solvePow(
  randomData: string,
  difficulty: number,
  budgetMs = MAX_POW_MS,
): Promise<PowSolution | null> {
  const start = Date.now();
  for (let nonce = 0; nonce < MAX_NONCE; nonce++) {
    if (nonce % YIELD_EVERY === YIELD_EVERY - 1) {
      if (Date.now() - start > budgetMs) return null;
      await new Promise<void>((r) => setTimeout(r, 0));
    }
    const h = sha256(utf8Encode(`${randomData}${nonce}`));
    if (hasZeroPrefix(h, difficulty)) return { nonce, hash: toHex(h), elapsedMs: Date.now() - start };
  }
  return null;
}

export function passChallengeUrl(targetUrl: string, ch: AnubisChallenge, sol: PowSolution): string {
  const u = new URL(targetUrl);
  const q = [
    ch.id ? `id=${encodeURIComponent(ch.id)}` : "",
    `response=${sol.hash}`,
    `nonce=${sol.nonce}`,
    `redir=${encodeURIComponent(`${u.pathname || "/"}${u.search}`)}`,
    // Сервер відкидає підозріло швидкі розв'язки — як у KFDX, не менше 120 мс.
    `elapsedTime=${Math.max(120, Math.min(30_000, sol.elapsedMs))}`,
  ].filter(Boolean);
  return `${u.origin}${PASS_PATH}?${q.join("&")}`;
}

/**
 * Розв'язує виклик зі сторінки `html`, отриманої за `targetUrl`, і проходить `pass-challenge`
 * тим самим транспортом (кука осідає там, де й наступний запит: у браузері чи в cookie jar проксі).
 */
export async function solveAnubis(
  html: string,
  targetUrl: string,
  transport: HttpTransport,
  opts: HttpOptions = {},
): Promise<boolean> {
  const ch = parseAnubisChallenge(html);
  if (!ch) return false;
  const sol = await solvePow(ch.randomData, ch.difficulty);
  if (!sol) return false;
  try {
    const res = await transport(passChallengeUrl(targetUrl, ch, sol), {
      direct: opts.direct,
      referer: targetUrl,
      timeoutMs: opts.timeoutMs,
      method: "GET",
    });
    return res.ok || (res.status >= 300 && res.status < 400);
  } catch {
    return false;
  }
}
