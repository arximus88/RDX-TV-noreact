/**
 * Пошук, стійкий до опечаток: локальні переписування запиту й відбір правдоподібних виправлень.
 *
 * Порт `packages/tv-core/src/fuzzy.ts` з thecapibara/KFDX (GPL-3.0), що сам є портом
 * `UDX/src-tauri/src/parser/fuzzy.rs`. Відмінності:
 * - без Google Suggest і Wikipedia (жодних зовнішніх сервісів, крім необов'язкового TMDB);
 * - натомість локальні варіанти: повтори літер, апострофи, «шумові» слова й рік, латинські
 *   двійники в кириличному слові, набір у латинській розкладці (типово для екранної клавіатури ТВ);
 * - кандидати на виправлення беруться й з назв карток, які сайти вже повернули на запит з опечаткою;
 * - порівняння через `normalizeKeyPart` з dedup.ts — той самий ключ, що й у ранжуванні пошуку.
 */
import { normalizeKeyPart } from "./dedup";

const NOISE_WORDS = new Set([
  "фільми", "фільм", "фильмы", "фильм", "серіали", "серіал", "сериалы", "сериал",
  "дивитись", "дивитися", "смотреть", "онлайн", "актори", "хронологія", "мультфільм",
  "мультфільми", "аніме", "кіно", "кино", "юа", "по", "черзі", "українською", "сезон", "сезони",
]);

/** Апострофи (і дефіс, як у KFDX) — частина слова, а не межа. */
const APOSTROPHES = new Set(["'", "’", "ʼ", "`", "-"]);
const YEAR_RE = /^(19|20)\d{2}$/;
const CYR_RE = /[а-яіїєґё]/i;
const LAT_RE = /[a-z]/i;

const chars = (s: string) => Array.from(s);

export function levenshtein(a: string, b: string): number {
  const x = chars(a);
  const y = chars(b);
  if (!x.length) return y.length;
  if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  let curr = new Array<number>(y.length + 1);
  for (let i = 1; i <= x.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[y.length]!;
}

/** «відьмакк» → «відьмак». `null`, якщо повторів немає. */
export function collapseConsecutiveDups(input: string): string | null {
  let out = "";
  let prev = "";
  let changed = false;
  for (const ch of input.trim()) {
    const low = ch.toLowerCase();
    if (low === prev && /\p{L}/u.test(ch)) {
      changed = true;
      continue;
    }
    prev = low;
    out += ch;
  }
  return changed && chars(out).length >= 2 ? out : null;
}

function trimToken(w: string): string {
  const cs = chars(w);
  const edge = (ch: string) => !/[\p{L}\p{N}]/u.test(ch) && !APOSTROPHES.has(ch);
  let s = 0;
  let e = cs.length;
  while (s < e && edge(cs[s]!)) s++;
  while (e > s && edge(cs[e - 1]!)) e--;
  return cs.slice(s, e).join("");
}

/** Прибирає «шумові» слова («дивитись онлайн», «серіал»…), рік і розділові знаки по краях слів. */
export function cleanSuggestion(raw: string): string {
  return (raw || "")
    .split(/\s+/)
    .map(trimToken)
    .filter((w) => w && !NOISE_WORDS.has(w.toLowerCase()) && !YEAR_RE.test(w))
    .join(" ");
}

/** Чи схоже `cand` на виправлення `orig` (порівняння нормалізованих ключів). */
export function isPlausibleCorrection(orig: string, cand: string): boolean {
  const o = normalizeKeyPart(orig);
  const c = normalizeKeyPart(cand);
  if (chars(c).length < 2 || !o || o === c) return false;
  const dist = levenshtein(o, c);
  if (dist <= Math.max(Math.floor(chars(o).length / 3), 2)) return true;
  // Спільний початок (4 символи) прощає трохи більше: «зоряні війн» → «зоряні війни: …».
  const p = (s: string) => chars(s).slice(0, 4).join("");
  return p(o) === p(c) && dist <= 3;
}

/* ---------------- Локальні переписування ---------------- */

// Стандартна українська розкладка поверх QWERTY (` — апостроф, як на клавіатурі ТВ).
// Друга пара — ті самі клавіші з Shift (`{` → «Х» тощо).
const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`" + '{}:"<>';
const UK = "йцукенгшщзхїфівапролджєячсмитьбюʼ" + "ХЇЖЄБЮ";
const LAYOUT = new Map(chars(EN).map((c, i) => [c, chars(UK)[i]!]));

/** «dslmvfr» → «відьмак»: запит набрано в латинській розкладці. `null`, якщо не схоже. */
export function swapLayout(q: string): string | null {
  if (!LAT_RE.test(q) || CYR_RE.test(q)) return null;
  let out = "";
  for (const ch of q) {
    const low = ch.toLowerCase();
    const m = LAYOUT.get(low);
    if (m) out += low === ch ? m : m.toUpperCase();
    else if (/[\s\d-]/.test(ch)) out += ch;
    else return null;
  }
  return out;
}

const LOOKALIKES: Record<string, string> = {
  a: "а", c: "с", e: "е", i: "і", o: "о", p: "р", x: "х", y: "у", k: "к",
  A: "А", B: "В", C: "С", E: "Е", H: "Н", I: "І", K: "К", M: "М", O: "О", P: "Р", T: "Т", X: "Х",
};

/** «вiдьмак» з латинською «i» → кирилиця; лише у словах, де вже є кирилиця. */
export function fixMixedScript(q: string): string | null {
  const out = q
    .split(/(\s+)/)
    .map((w) => (CYR_RE.test(w) && LAT_RE.test(w) ? chars(w).map((c) => LOOKALIKES[c] ?? c).join("") : w))
    .join("");
  return out !== q ? out : null;
}

/** Різні апострофи («пам'ять» / «пам’ять» / «памʼять») і без апострофа: сайти пишуть по-різному. */
export function apostropheVariants(q: string): string[] {
  if (!/['’ʼ`]/.test(q)) return [];
  return ["’", "'", ""].map((a) => q.replace(/['’ʼ`]/g, a)).filter((v) => v !== q);
}

/**
 * Локальні варіанти запиту в порядку правдоподібності, без повторів і без самого запиту.
 * Мережі не потребують — лише переписування рядка.
 */
export function queryVariants(query: string): string[] {
  const q = query.trim().replace(/\s+/g, " ");
  const out: string[] = [];
  // Порівнюємо рядки, а не ключі normalizeKeyPart: апострофні варіанти мають однаковий ключ,
  // але для пошуку сайту це різні запити.
  const seen = new Set([q.toLowerCase()]);
  const push = (v: string | null) => {
    const s = v?.trim();
    if (!s || seen.has(s.toLowerCase())) return;
    seen.add(s.toLowerCase());
    out.push(s);
  };
  const cleaned = cleanSuggestion(q);
  const base = cleaned || q;
  push(cleaned);
  push(fixMixedScript(base));
  push(collapseConsecutiveDups(base));
  for (const v of apostropheVariants(base)) push(v);
  // Розкладку міняємо в сирому запиті: розділові знаки там — це літери («{fec» → «Хаус»).
  const swapped = swapLayout(q);
  push(swapped && cleanSuggestion(swapped));
  return out;
}

/**
 * Найближчі до запиту назви серед кандидатів (`/`-частини назв карток, підказки TMDB).
 * Довгу назву порівнюємо й за її початком тієї ж довжини в словах, що й запит:
 * «відьмок» → «Відьмак» з «Відьмак: Сирени з глибин».
 */
export function rankCorrections(query: string, candidates: string[], limit = 2): string[] {
  const q = cleanSuggestion(query) || query.trim();
  const qKey = normalizeKeyPart(q);
  if (chars(qKey).length < 3) return [];
  const words = qKey.split(" ").length;
  const best = new Map<string, { text: string; dist: number }>();
  for (const cand of candidates) {
    for (const part of cand.split("/")) {
      const full = cleanSuggestion(part);
      const head = full.split(" ").slice(0, words).join(" ");
      for (const text of new Set([head, full])) {
        if (!text || !isPlausibleCorrection(q, text)) continue;
        const key = normalizeKeyPart(text);
        const dist = levenshtein(qKey, key);
        const prev = best.get(key);
        if (!prev || dist < prev.dist) best.set(key, { text, dist });
      }
    }
  }
  return [...best.values()]
    .sort((a, b) => a.dist - b.dist)
    .slice(0, limit)
    .map((x) => x.text);
}
