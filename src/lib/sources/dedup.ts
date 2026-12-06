/**
 * Дедуплікація та ранжування карток між джерелами.
 * Порт `src-tauri/src/parser/dedup.rs` з thecapibara/UDX (без `fuzzy.rs`, який ходить у TMDB).
 *
 * Unicode-семантика відтворена як у Rust: `char::is_alphanumeric`, посимвольний
 * `char::to_lowercase`, `\d`/`\b`/`\s` крейту `regex`, `chars().count()` і байтова `len()`.
 */

import type { MediaCard, SearchItem, Translator } from "./types";
import { RS_D, RS_W, RS_WS, charCount, rsSplitWhitespace, rsTrim, utf8Len } from "./rsText";

// \b(19\d{2}|20\d{2})\b з Unicode-межею слова.
const YEAR_RE = new RegExp(`(?<![${RS_W}])(19${RS_D}{2}|20${RS_D}{2})(?![${RS_W}])`, "u");
const PURE_YEAR_RE = new RegExp(`^(19|20)${RS_D}{2}$`, "u");
const SERIES_SLUG_RE = new RegExp(`-s(?:19|20)${RS_D}{2}\\.html$`, "u");
const SEASON_SUFFIX_RE = new RegExp(`[${RS_WS}]*\\(?[${RS_WS}]*${RS_D}+[${RS_WS}]*сезон[^)]*\\)?`, "giu");
/** `char::is_alphanumeric` = Alphabetic ∪ Numeric (Nd, Nl, No). */
const ALNUM_RE = /^[\p{Alphabetic}\p{N}]$/u;
const ASCII_ALPHA_RE = /[A-Za-z]/;

const LATIN_FOLD: Record<string, string> = {};
for (const [to, from] of [
  ["a", "àáâãäåāăą"],
  ["e", "èéêëēĕėęě"],
  ["i", "ìíîïĩīĭį"],
  ["o", "òóôõöøōŏő"],
  ["u", "ùúûüũūŭůűų"],
  ["c", "çćĉċč"],
  ["n", "ñńņň"],
  ["y", "ýÿŷ"],
  ["l", "łĺļľ"],
  ["s", "śŝşš"],
  ["z", "źżž"],
  ["r", "řŕŗ"],
  ["d", "ďđ"],
  ["t", "ťţ"],
] as const) {
  for (const ch of from) LATIN_FOLD[ch] = to;
}

function foldChar(ch: string): string {
  // Українсько-російські варіанти написання, що мають порівнюватися як рівні.
  if (ch === "ґ") return "г";
  if (ch === "ё") return "е";
  return LATIN_FOLD[ch] ?? ch;
}

/** Нормалізований ключ: без «(N сезон)», нижній регістр, фолдинг, небуквенно-цифрове → один пробіл. */
export function normalizeKeyPart(raw: string): string {
  const withoutSeason = rsTrim(raw).replace(SEASON_SUFFIX_RE, "");
  let out = "";
  let prevSpace = true;
  for (const ch of withoutSeason) {
    if (ALNUM_RE.test(ch)) {
      // `char::to_lowercase` може дати кілька символів (напр. 'İ' → "i̇"), кожен фолдиться окремо.
      for (const lc of ch.toLowerCase()) out += foldChar(lc);
      prevSpace = false;
    } else if (!prevSpace && ch !== "'" && ch !== "’" && ch !== "ʼ" && ch !== "`") {
      out += " ";
      prevSpace = true;
    }
  }
  return rsTrim(out);
}

function pushUniqueKeysFromText(text: string, keys: string[]): void {
  for (const part of text.split("/")) {
    const trimmed = rsTrim(part);
    if (!trimmed || PURE_YEAR_RE.test(trimmed)) continue;
    const norm = normalizeKeyPart(trimmed);
    if (charCount(norm) >= 2 && !PURE_YEAR_RE.test(norm) && !keys.includes(norm)) keys.push(norm);
  }
}

export function extractAllDedupKeys(card: MediaCard): string[] {
  const keys: string[] = [];
  pushUniqueKeysFromText(card.title, keys);
  for (const segment of card.miscInfo.split("•")) pushUniqueKeysFromText(segment, keys);
  return keys;
}

type Kind = "anime" | "series" | "film";

export function cardKind(card: MediaCard): Kind {
  const et = card.entityType.toLowerCase();
  const url = card.url.toLowerCase();
  if (et.includes("аніме") || url.includes("/anime/") || url.includes("anitube.")) return "anime";
  if (
    card.seriesInfo != null ||
    et.includes("серіал") ||
    et.includes("сезон") ||
    url.includes("/series/") ||
    url.includes("/serials/") ||
    SERIES_SLUG_RE.test(url)
  ) {
    return "series";
  }
  return "film";
}

function extractYear(card: MediaCard): string | undefined {
  return YEAR_RE.exec(card.miscInfo)?.[0];
}

function providerTag(url: string): string {
  const low = url.toLowerCase();
  if (low.includes("uaserials.")) return "uaserials";
  if (low.includes("eneyida.")) return "eneyida";
  if (low.includes("uafix.")) return "uafix";
  if (low.includes("anitube.")) return "anitube";
  if (low.includes("uakino.")) return "uakino";
  return "other";
}

function isStrongCrossKindKey(k: string): boolean {
  return ASCII_ALPHA_RE.test(k) || rsSplitWhitespace(k).length >= 2;
}

function pushIdx(map: Map<string, number[]>, key: string, idx: number): void {
  let entries = map.get(key);
  if (!entries) {
    entries = [];
    map.set(key, entries);
  }
  if (!entries.includes(idx)) entries.push(idx);
}

/**
 * Дедуплікація карток між джерелами: одна картка на реліз, URL інших джерел — у `altUrls`.
 * Порівнює всі `/`-варіанти назви й оригінальні назви з `miscInfo`; допускає збіг між різними
 * видами (фільм/серіал/аніме) лише з різних джерел і під захистом року або «сильного» ключа.
 *
 * Вхідні картки не мутуються (на відміну від Rust, де вони переміщуються).
 */
export function deduplicateCards(cards: MediaCard[]): MediaCard[] {
  const result: MediaCard[] = [];
  const byKey = new Map<string, number[]>();
  const byUrl = new Map<string, number>();

  for (const input of cards) {
    if (!input.url) continue;
    const dupIdx = byUrl.get(input.url);
    if (dupIdx !== undefined) {
      const ex = result[dupIdx]!;
      if (ex.rating == null && input.rating != null) ex.rating = input.rating;
      continue;
    }

    const card: MediaCard = { ...input, altUrls: [...input.altUrls] };
    const keys = extractAllDedupKeys(card);
    const kind = cardKind(card);
    const year = extractYear(card);
    const prov = providerTag(card.url);

    let best: [number, number] | null = null; // [rank, idx]

    for (const k of keys) {
      const candidates = byKey.get(k);
      if (!candidates) continue;
      for (const idx of candidates) {
        const existing = result[idx]!;
        const exYear = extractYear(existing);
        const exKind = cardKind(existing);

        if (year !== undefined && exYear !== undefined && year !== exYear) continue;

        const sameProv = prov !== "other" && prov === providerTag(existing.url);
        const bothYears = year !== undefined && exYear !== undefined;

        let rank: number;
        if (kind === exKind) rank = bothYears ? 0 : 1;
        else if (sameProv) continue;
        else if (bothYears) rank = 2;
        else if (isStrongCrossKindKey(k)) rank = 3;
        else continue;

        if (best === null || rank < best[0]) {
          best = [rank, idx];
          if (rank === 0) break;
        }
      }
      if (best !== null && best[0] === 0) break;
    }

    if (best !== null) {
      const idx = best[1];
      const existing = result[idx]!;
      if (existing.url !== card.url && !existing.altUrls.includes(card.url)) existing.altUrls.push(card.url);
      for (const alt of card.altUrls) {
        if (existing.url !== alt && !existing.altUrls.includes(alt)) existing.altUrls.push(alt);
      }
      if (existing.rating == null && card.rating != null) existing.rating = card.rating;
      if (existing.seriesInfo == null && card.seriesInfo != null) existing.seriesInfo = card.seriesInfo;
      const existingWeakPoster = !rsTrim(existing.poster) || existing.poster.toLowerCase().includes("uafix.");
      const incomingBetterPoster = !!rsTrim(card.poster) && !card.poster.toLowerCase().includes("uafix.");
      if (existingWeakPoster && incomingBetterPoster) existing.poster = card.poster;
      // Rust порівнює `String::len()`, тобто байти UTF-8, а не символи.
      if (utf8Len(card.miscInfo) > utf8Len(existing.miscInfo)) existing.miscInfo = card.miscInfo;
      for (const k of keys) pushIdx(byKey, k, idx);
      byUrl.set(card.url, idx);
    } else {
      const idx = result.length;
      byUrl.set(card.url, idx);
      for (const k of keys) pushIdx(byKey, k, idx);
      result.push(card);
    }
  }

  return result;
}

function roundRobin<T>(lists: T[][]): T[] {
  const mixed: T[] = [];
  const max = lists.reduce((m, l) => Math.max(m, l.length), 0);
  for (let i = 0; i < max; i++) {
    for (const l of lists) if (i < l.length) mixed.push(l[i]!);
  }
  return mixed;
}

/** Round-robin елементів автодоповнення з N джерел + дедуплікація за варіантами назв і роком. */
export function interleaveAndDedupSearchItemsMulti(lists: SearchItem[][], limit: number): SearchItem[] {
  const out: SearchItem[] = [];
  const seenByKey = new Map<string, Array<string | undefined>>();

  for (const item of roundRobin(lists)) {
    if (out.length >= limit) break;
    const keys: string[] = [];
    pushUniqueKeysFromText(item.title, keys);
    if (item.origTitle != null) pushUniqueKeysFromText(item.origTitle, keys);
    const itemYear = item.year != null ? YEAR_RE.exec(item.year)?.[0] : undefined;

    const isDup = keys.some((k) =>
      (seenByKey.get(k) ?? []).some((exY) => (itemYear !== undefined && exY !== undefined ? itemYear === exY : true)),
    );
    if (isDup) continue;

    for (const k of keys) {
      let ys = seenByKey.get(k);
      if (!ys) {
        ys = [];
        seenByKey.set(k, ys);
      }
      ys.push(itemYear);
    }
    out.push(item);
  }
  return out;
}

/** 1:1 round-robin двох списків автодоповнення. */
export function interleaveAndDedupSearchItems(a: SearchItem[], b: SearchItem[], limit: number): SearchItem[] {
  return interleaveAndDedupSearchItemsMulti([a, b], limit);
}

/** Round-robin карток з N джерел («рівний тандем») + дедуплікація. */
export function interleaveMulti(lists: MediaCard[][]): MediaCard[] {
  return deduplicateCards(roundRobin(lists));
}

/** 1:1 round-robin двох джерел + дедуплікація. */
export function interleaveTandem(a: MediaCard[], b: MediaCard[]): MediaCard[] {
  return interleaveMulti([a, b]);
}

/**
 * Додає « • Джерело» до назви перекладача лише якщо кілька перекладачів мають однакову
 * нормалізовану назву; генеричні однодоріжкові назви UAFLIX позначаються завжди.
 * Мутує масив на місці (як `&mut [Translator]` у Rust).
 */
export function disambiguateTranslatorNames(translators: Translator[]): void {
  const counts = new Map<string, number>();
  for (const tr of translators) {
    const key = normalizeKeyPart(tr.name);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const isGenericUaflixName = (name: string) => {
    const key = normalizeKeyPart(name);
    return key === "українська" || key === "український" || key.startsWith("озвучення") || key.startsWith("плеєр");
  };
  for (const tr of translators) {
    const key = normalizeKeyPart(tr.name);
    const needsTag = (counts.get(key) ?? 0) > 1 || (tr.id.startsWith("uafix:") && isGenericUaflixName(tr.name));
    if (!needsTag) continue;
    const tag = tr.id.startsWith("uas:")
      ? "UASerials"
      : tr.id.startsWith("eneyida:")
        ? "Eneyida"
        : tr.id.startsWith("uafix:")
          ? "UAFLIX"
          : tr.id.startsWith("anitube:")
            ? "AniTube"
            : tr.id.startsWith("uakino:")
              ? "UAKino"
              : null;
    if (tag && !tr.name.includes(tag)) tr.name = `${tr.name} • ${tag}`;
  }
}

/** 0 — точний збіг, 1 — префікс, 2 — підрядок, 3 — усі слова, 4 — будь-яке слово ≥3 символів, 5 — нічого. */
export function searchRelevanceTier(card: MediaCard, qNorm: string, qWords: string[]): number {
  let best = 5;
  for (const k of extractAllDedupKeys(card)) {
    let tier: number;
    if (k === qNorm) tier = 0;
    else if (k.startsWith(qNorm)) tier = 1;
    else if (k.includes(qNorm)) tier = 2;
    else if (qWords.length >= 2 && qWords.every((w) => k.includes(w))) tier = 3;
    else if (qWords.some((w) => charCount(w) >= 3 && k.includes(w))) tier = 4;
    else tier = 5;
    if (tier < best) {
      best = tier;
      if (best === 0) break;
    }
  }
  return best;
}

/** Стабільне ранжування за релевантністю назви; порядок round-robin усередині рівня зберігається. */
export function rankSearchResults(cards: MediaCard[], query: string): MediaCard[] {
  const qNorm = normalizeKeyPart(query);
  if (!qNorm) return cards;
  const qWords = rsSplitWhitespace(qNorm);
  return cards
    .map((card, i) => ({ card, i, tier: searchRelevanceTier(card, qNorm, qWords) }))
    .sort((a, b) => a.tier - b.tier || a.i - b.i)
    .map((x) => x.card);
}

/**
 * Відкидає явно нерелевантні збіги (напр. «Гаррі Поттер» на запит «Гарфілд»), але лише коли
 * сильних збігів (рівень ≤ 3) щонайменше три. Повертає `[cards, strongCount]`.
 */
export function filterIrrelevantSearchResults(cards: MediaCard[], query: string): [MediaCard[], number] {
  const qNorm = normalizeKeyPart(query);
  if (!qNorm) return [cards, 0];
  const qWords = rsSplitWhitespace(qNorm);
  let scored = cards
    .map((card, i) => ({ card, i, tier: searchRelevanceTier(card, qNorm, qWords) }))
    .sort((a, b) => a.tier - b.tier || a.i - b.i);
  const strong = scored.filter((s) => s.tier <= 3).length;
  if (strong >= 3) scored = scored.filter((s) => s.tier <= 3);
  return [scored.map((s) => s.card), strong];
}
