/**
 * Агрегатор джерел: те, що в UDX робить `src-tauri/src/commands/mod.rs`
 * (get_home_catalog, get_category_catalog, search_media, get_media_details, get_stream).
 *
 * Кеш потоків живе в пам'яті сесії: після закриття застосунку деталі просто підтягнуться знову.
 */
import { anitube } from "./anitube";
import { deduplicateCards, disambiguateTranslatorNames, filterIrrelevantSearchResults, interleaveAndDedupSearchItemsMulti, interleaveMulti } from "./dedup";
import { eneyida, fetchEneyidaCatalog } from "./eneyida";
import { queryVariants, rankCorrections } from "./fuzzy";
import { suggestTitlesForQuery } from "./tmdb";
import { cleanInfoTable } from "./scrape-utils";
import { uafix } from "./uafix";
import { uakino } from "./uakino";
import { uaserials } from "./uaserials";
import { ratingValue, sortOf } from "./genres";
import type { CatalogQuery, Category, DetailsResult, MediaCard, MediaDetails, SearchItem, Source, StreamData } from "./types";

export type { CatalogQuery, CatalogSort, Category, MediaCard, MediaDetails, SearchItem, StreamData } from "./types";

export const SOURCES: Source[] = [eneyida, uaserials, uafix, anitube, uakino];

const ALT_TIMEOUT_MS = 4_000;
const MAX_ALTS = 3;

export function sourceFor(url: string): Source | undefined {
  return SOURCES.find((s) => s.owns(url));
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

async function settle<T>(p: Promise<T[]>, label: string): Promise<T[]> {
  try {
    return await p;
  } catch (err) {
    console.warn(`[sources] ${label}:`, err);
    return [];
  }
}

function roundRobin<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) {
    for (const l of lists) if (i < l.length) out.push(l[i]);
  }
  return out;
}

const ALL_CATEGORIES: Category[] = ["films", "series", "cartoons", "anime"];

/* ---------------- Каталоги ---------------- */

/** Кеш стрічок у пам'яті сесії: головна перестворюється при кожному поверненні на вкладку. */
const FEED_TTL_MS = 10 * 60_000;
const feedCache = new Map<string, { at: number; p: Promise<MediaCard[]> }>();

function cached(key: string, load: () => Promise<MediaCard[]>): Promise<MediaCard[]> {
  const hit = feedCache.get(key);
  if (hit && Date.now() - hit.at < FEED_TTL_MS) return hit.p;
  const p = load();
  feedCache.set(key, { at: Date.now(), p });
  p.catch(() => feedCache.delete(key));
  return p;
}

/** Змішана стрічка «Новинки» для головної. */
export function homeFeed(page = 1): Promise<MediaCard[]> {
  return cached(`home|${page}`, async () => {
    const perCat = (src: Source) =>
      Promise.all(ALL_CATEGORIES.map((category) => settle(src.catalog({ category, page }), `${src.id} ${category}`)));
    const [en, uas, uf, uak] = await Promise.all([
      settle(fetchEneyidaCatalog("new", undefined, undefined, page), "eneyida new"),
      perCat(uaserials),
      perCat(uafix),
      perCat(uakino),
    ]);
    const combined = interleaveMulti([en, roundRobin(uas), roundRobin(uf), roundRobin(uak)]);
    if (combined.length === 0) throw new Error("Не вдалося завантажити каталог з жодного джерела");
    return combined;
  });
}

/**
 * Джерела каталогів. Кожне мусить розуміти `CatalogQuery` (жанр/рік/сортування) і повертати []
 * на запит, якого не вміє, — інакше нефільтровані картки змішаються з відфільтрованими.
 */
const CATALOG_SOURCES: Source[] = [eneyida, uaserials, uafix, anitube, uakino];

/** Картки з оцінкою — першими, за спаданням; решта зберігає порядок джерел. */
export function sortByRating(cards: MediaCard[]): MediaCard[] {
  return cards
    .map((c, i) => ({ c, i, r: ratingValue(c.rating) }))
    .sort((a, b) => {
      const ra = Number.isNaN(a.r) ? -1 : a.r;
      const rb = Number.isNaN(b.r) ? -1 : b.r;
      return rb - ra || a.i - b.i;
    })
    .map((x) => x.c);
}

/**
 * Каталог категорії з фільтрами (жанр, рік, сортування). Кожне джерело саме вирішує,
 * чи вміє запит; невміле повертає [] і просто не підмішується.
 */
export function categoryFeed(q: CatalogQuery): Promise<MediaCard[]> {
  const sort = sortOf(q);
  const key = `cat|${q.category}|${q.genre ?? ""}|${q.year ?? ""}|${sort}|${q.page ?? 1}`;
  return cached(key, async () => {
    const query: CatalogQuery = { ...q, sort };
    const lists = await Promise.all(CATALOG_SOURCES.map((s) => settle(s.catalog(query), `${s.id} catalog`)));
    const merged = interleaveMulti(lists);
    return sort === "rating" ? sortByRating(merged) : merged;
  });
}

/* ---------------- Пошук ---------------- */

async function searchAll(query: string): Promise<MediaCard[]> {
  const lists = await Promise.all(SOURCES.map((s) => settle(s.search(query), `${s.id} search`)));
  return interleaveMulti(lists);
}

/** Результат пошуку; `correctedQuery` — якщо показано результати для виправленого запиту. */
export interface SearchOutcome {
  cards: MediaCard[];
  correctedQuery?: string;
}

interface Ranked {
  query: string;
  cards: MediaCard[];
  /** Скільки карток реально відповідають запиту (рівень релевантності ≤ 3). */
  strong: number;
}

const MAX_LOCAL_TRIES = 4;
const MAX_TMDB_TRIES = 3;

async function searchRanked(query: string): Promise<Ranked> {
  const [cards, strong] = filterIrrelevantSearchResults(await searchAll(query), query);
  return { query, cards, strong };
}

/** Паралельно шукає всі варіанти й бере перший за порядком, що має сильні збіги. */
async function firstStrong(queries: string[]): Promise<Ranked | null> {
  if (!queries.length) return null;
  return (await Promise.all(queries.map(searchRanked))).find((r) => r.strong > 0) ?? null;
}

/**
 * Пошук із виправленням опечаток. Якщо на запит немає жодного сильного збігу:
 * 1) локальні варіанти (fuzzy.ts) і найближчі назви серед уже знайдених карток;
 * 2) якщо є ключ TMDB — назви, які пропонує TMDB (українська й оригінальна).
 * Перший варіант із сильними збігами виграє; його картки йдуть першими, решта — слідом.
 */
export async function searchCorrected(query: string): Promise<SearchOutcome> {
  const q = query.trim();
  const orig = await searchRanked(q);
  if (orig.strong > 0 || [...q].length < 3) return { cards: orig.cards };

  // TMDB питаємо одночасно з локальними спробами; без ключа це миттєвий [].
  const tmdbP = suggestTitlesForQuery(q);
  const local = [...new Set([...queryVariants(q), ...rankCorrections(q, orig.cards.map((c) => c.title))])].slice(
    0,
    MAX_LOCAL_TRIES,
  );
  let hit = await firstStrong(local);
  if (!hit) {
    // Лише тайтли, схожі на запит (TMDB на будь-що щось та знайде): спершу виправлений початок
    // назви («гарі потер» → «Гаррі Поттер»), потім повна українська й оригінальна назви.
    const tried = new Set([q, ...local].map((s) => s.toLowerCase()));
    const fromTmdb = (await tmdbP)
      .flatMap((t) => {
        const fix = rankCorrections(q, [t.title, t.origTitle ?? ""], 1);
        return fix.length ? [...fix, t.title, t.origTitle ?? ""] : [];
      })
      .filter((s) => s && !tried.has(s.toLowerCase()) && tried.add(s.toLowerCase()))
      .slice(0, MAX_TMDB_TRIES);
    hit = await firstStrong(fromTmdb);
  }
  if (!hit) return { cards: orig.cards };
  const [cards] = filterIrrelevantSearchResults(deduplicateCards([...hit.cards, ...orig.cards]), hit.query);
  return { cards, correctedQuery: hit.query };
}

export async function search(query: string): Promise<MediaCard[]> {
  return (await searchCorrected(query)).cards;
}

export async function autocomplete(query: string): Promise<SearchItem[]> {
  const lists = await Promise.all(SOURCES.map((s) => settle(s.autocomplete(query), `${s.id} suggest`)));
  return interleaveAndDedupSearchItemsMulti(lists, 12);
}

/* ---------------- Деталі й потоки ---------------- */

interface StreamCache {
  streams: Map<string, StreamData>;
  lazy: Map<string, string>;
  /** URL у кожному джерелі для цього тайтлу. */
  urls: string[];
}

const cacheByUrl = new Map<string, StreamCache>();

function fetchDetails(url: string): Promise<DetailsResult> {
  const src = sourceFor(url);
  if (!src) return Promise.reject(new Error(`Невідоме джерело: ${url}`));
  return src.details(url);
}

const SEO_PREFIXES = ["дивитись нові серії", "дивитися нові серії", "дивитись онлайн", "дивитися онлайн"];
const isSeo = (s: string) => SEO_PREFIXES.some((p) => s.trim().toLowerCase().startsWith(p));

function merge(base: DetailsResult, alt: DetailsResult): void {
  const d = base.details;
  const a = alt.details;
  for (const tr of a.translators) {
    if (!d.translators.some((t) => t.id === tr.id)) d.translators.push({ ...tr, isActive: false });
  }
  if (!d.seasons.length && a.seasons.length) d.seasons = a.seasons;
  if (!d.episodes.length && a.episodes.length) d.episodes = a.episodes;
  const weakPoster = !d.poster.trim() || d.poster.toLowerCase().includes("uafix.");
  if (weakPoster && a.poster.trim() && !a.poster.toLowerCase().includes("uafix.")) d.poster = a.poster;
  d.highResPoster ??= a.highResPoster;
  d.origTitle ??= a.origTitle;
  d.imdbRating ??= a.imdbRating;
  const weakDesc = !d.description.trim() || isSeo(d.description);
  if (weakDesc && a.description.trim() && !isSeo(a.description)) d.description = a.description;
  d.initialStreams ??= a.initialStreams;
  if (!d.infoTable.length) d.infoTable = a.infoTable;
  Object.assign(base.streams, alt.streams);
  Object.assign(base.lazy, alt.lazy);
}

async function fetchAlts(urls: string[]): Promise<DetailsResult[]> {
  const res = await Promise.all(urls.map((u) => withTimeout(fetchDetails(u), ALT_TIMEOUT_MS)));
  return res.filter((r): r is DetailsResult => r !== null);
}

/** Знайдені пошуком альтернативні URL тайтлу (щоб не шукати вдруге за сесію). */
const altsByUrl = new Map<string, string[]>();

/** Шукає той самий тайтл в інших джерелах (пошук + dedup), обмежено тайм-аутом. */
async function discoverAlts(d: MediaDetails, exclude: string[]): Promise<string[]> {
  const cached = altsByUrl.get(d.url);
  if (cached) return cached.filter((u) => !exclude.includes(u));
  let pool = (await withTimeout(searchAll(d.title), ALT_TIMEOUT_MS)) ?? [];
  if (!pool.length && d.origTitle?.trim()) pool = (await withTimeout(searchAll(d.origTitle), ALT_TIMEOUT_MS)) ?? [];
  const year = d.infoTable.find(([k]) => /^рік/i.test(k))?.[1].match(/\d{4}/)?.[0];
  const synthetic: MediaCard = {
    id: d.id,
    url: d.url,
    title: d.title,
    poster: d.poster,
    entityType: d.seasons.length ? "Серіал" : "Фільм",
    miscInfo: [year, d.origTitle].filter(Boolean).join(" • "),
    rating: d.imdbRating,
    altUrls: [],
    source: sourceFor(d.url)?.id ?? "uaserials",
  };
  // Пошук уже зведений dedup-ом: якщо наш тайтл у ньому є, альтернативи вже в його altUrls
  // (повторний dedup їх би загубив — картка з тим самим URL відкидається як дубль).
  const own = pool.find((c) => c.url === d.url || c.altUrls.includes(d.url));
  const matched = own ?? (pool.length ? deduplicateCards([synthetic, ...pool]).find((c) => c.url === d.url) : undefined);
  const found = [...new Set([matched?.url ?? "", ...(matched?.altUrls ?? [])])].filter((u) => u && u !== d.url);
  // Порожній результат кешуємо лише коли пошук щось повернув (інакше це могла бути мережа).
  if (pool.length) altsByUrl.set(d.url, found);
  return found.filter((u) => !exclude.includes(u));
}

/**
 * Деталі тайтлу з основного джерела, доповнені іншими (озвучки, сезони, опис).
 * `altUrls` — з картки (їх заповнює dedup). Якщо їх немає (головна, «Продовжити», закладки)
 * або основне джерело не дало потоків — шукаємо тайтл по всіх джерелах.
 */
export async function details(url: string, altUrls: string[] = []): Promise<MediaDetails> {
  const alts = [...new Set(altUrls.map((u) => u.trim()).filter((u) => u && u !== url))].slice(0, MAX_ALTS);
  const [primary, altResults] = await Promise.all([fetchDetails(url), fetchAlts(alts)]);
  for (const r of altResults) merge(primary, r);

  const d = primary.details;
  if (!alts.length || !d.translators.length || !d.initialStreams) {
    const extra = (await discoverAlts(d, alts)).slice(0, Math.max(2, MAX_ALTS - alts.length));
    for (const r of await fetchAlts(extra)) merge(primary, r);
    alts.push(...extra);
  }

  d.infoTable = cleanInfoTable(d.infoTable);
  disambiguateTranslatorNames(d.translators);
  cacheByUrl.set(url, {
    streams: new Map(Object.entries(primary.streams).map(([k, v]) => [shortKey(k), v])),
    lazy: new Map(Object.entries(primary.lazy).map(([k, v]) => [shortKey(k), v])),
    urls: [url, ...alts],
  });
  return d;
}

/** `<mediaId>|<tid>|<s>|<e>` → `<tid>|<s>|<e>` (як `extract_short_stream_key` в UDX). */
function shortKey(k: string): string {
  return k.split("|").length - 1 >= 3 ? k.slice(k.indexOf("|") + 1) : k;
}

const PREFIX_TO_SOURCE: Array<[string, Source]> = [
  ["uas:", uaserials],
  ["uafix:", uafix],
  ["eneyida:", eneyida],
  ["anitube:", anitube],
  ["uakino:", uakino],
];

function sourceForTranslator(translatorId: string): Source | undefined {
  return PREFIX_TO_SOURCE.find(([p]) => translatorId.startsWith(p))?.[1];
}

/** Потік для озвучки/сезону/серії. Для фільмів season = episode = 1. */
export async function stream(mediaUrl: string, translatorId: string, season = 1, episode = 1): Promise<StreamData> {
  const key = `${translatorId}|${season}|${episode}`;
  let cache = cacheByUrl.get(mediaUrl);
  if (!cache) {
    await details(mediaUrl);
    cache = cacheByUrl.get(mediaUrl)!;
  }
  const hit = cache.streams.get(key);
  if (hit) return hit;

  const src = sourceForTranslator(translatorId);
  const referer = cache.urls.find((u) => src?.owns(u)) ?? mediaUrl;
  const payload = cache.lazy.get(key);
  if (payload && src?.resolveLazy) {
    const resolved = await src.resolveLazy(payload, referer);
    cache.streams.set(key, resolved);
    return resolved;
  }
  throw new Error("Потік для цієї серії не знайдено");
}

/** Ключі доступних потоків — щоб UI знав, які серії є в обраної озвучки. */
export function availableKeys(mediaUrl: string): Set<string> {
  const c = cacheByUrl.get(mediaUrl);
  return new Set(c ? [...c.streams.keys(), ...c.lazy.keys()] : []);
}
