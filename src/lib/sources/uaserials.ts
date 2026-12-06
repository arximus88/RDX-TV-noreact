/**
 * Джерело UASerials (uaserials.com + плеєр TortugaCore на tortuga.tw).
 * Порт `src-tauri/src/parser/uaserials.rs` з thecapibara/UDX.
 *
 * Мережевий шар тонкий (лише `src/lib/net/http.ts`); увесь розбір — чисті функції,
 * які тестуються на збережених сторінках `tests/fixtures/uaserials/`.
 *
 * Заголовки: UDX передає `Referer: https://uaserials.com` для всіх запитів. Перевірено
 * (2026-12-06): сторінки сайту й embed tortuga.tw віддаються і без Referer/UA/Cookie,
 * тому на ТВ, де браузер їх не виставляє, джерело працює. `referer` у опціях лишається
 * підказкою для dev-проксі.
 */

import { getText, parseHtml } from "../net/http";
import {
  aesCbcDecryptAsync,
  base64Decode,
  hexDecode,
  pbkdf2Sha512Async,
  utf8DecodeStrict,
  utf8Encode,
  type CryptoImpl,
} from "./crypto";
import { RS_D, RS_W, RS_WS, eqIgnoreAsciiCase, rsSplitWhitespace, rsTrim } from "./rsText";
import { sortOf } from "./genres";
import type {
  Category,
  CatalogQuery,
  DetailsResult,
  EpisodeTab,
  MediaCard,
  MediaDetails,
  SearchItem,
  SeasonTab,
  Source,
  StreamData,
  SubtitleTrack,
  Translator,
} from "./types";

export const UASERIALS_BASE = "https://uaserials.com";
const TAG_PASSPHRASE = "297796CCB81D255125";

const ID_RE = new RegExp(`/(${RS_D}+)-`, "u");
const SLUG_YEAR_RE = new RegExp(`(?:^|[-s])(19${RS_D}{2}|20${RS_D}{2})\\.html$`, "u");
const SERIES_SLUG_RE = new RegExp(`-s(?:19|20)${RS_D}{2}\\.html$`, "u");
// `\b` крейту regex — межа Unicode-слова; перед `file`/`subtitle` достатньо «не-слово ліворуч».
const TORTUGA_FILE_RE = new RegExp(`(?<![${RS_W}])file[${RS_WS}]*:[${RS_WS}]*"([^"]+)"`, "u");
const TORTUGA_SUB_RE = new RegExp(`(?<![${RS_W}])subtitle[${RS_WS}]*:[${RS_WS}]*"([^"]+)"`, "u");
const DUB_ENTRY_SRC = `\\{([^}]+)\\}(https?://[^(${RS_WS};]+)(?:\\(subtitle:([^)]*)\\))?`;
const SUB_TRACK_SRC = `(?:\\[([^\\]]*)\\])?(https?://[^${RS_WS},]+)`;
const NUM_RE = new RegExp(`${RS_D}+`, "u");

// ───────────────────────────── утиліти ─────────────────────────────

function trimEndChar(s: string, ch: string): string {
  let end = s.length;
  while (end > 0 && s[end - 1] === ch) end--;
  return s.slice(0, end);
}

/** Як `UaserialsParser::normalize_url`: `//` → https, абсолютні як є, інакше склеювання з базою. */
export function normalizeUrl(raw: string, base: string): string {
  const trimmed = rsTrim(raw);
  if (!trimmed) return "";
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  const cleanBase = trimEndChar(base, "/");
  return trimmed.startsWith("/") ? `${cleanBase}${trimmed}` : `${cleanBase}/${trimmed}`;
}

/** `el.text().collect::<String>().trim()` з `scraper`. */
function textOf(el: Element | null | undefined): string {
  return el ? rsTrim(el.textContent ?? "") : "";
}

function nonEmpty(s: string): string | undefined {
  return s ? s : undefined;
}

/** `urlencoding::encode`: усе, крім `A-Za-z0-9-_.~`, кодується. */
function urlEncode(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Порт `crate::parser::clean_element_text`: текст елемента без `<script>`, `<style>`,
 * `<noscript>`, `<template>`, `<iframe>`; блокові `p/br/div/li` дають пробіл; пробіли згортаються.
 */
export function cleanElementText(el: Element): string {
  const SKIP = new Set(["script", "style", "noscript", "template", "iframe"]);
  const BLOCK = new Set(["p", "br", "div", "li"]);
  let raw = "";
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        raw += (child as Text).data;
      } else if (child.nodeType === 1) {
        const tag = (child as Element).tagName.toLowerCase();
        if (SKIP.has(tag)) continue;
        const isBlock = BLOCK.has(tag);
        if (isBlock) raw += " ";
        walk(child);
        if (isBlock) raw += " ";
      }
    }
  };
  walk(el);
  return rsSplitWhitespace(raw).join(" ");
}

// ───────────────────────────── криптографія тегу плеєра ─────────────────────────────

/**
 * Розшифровує JSON з `<player-control data-tag1='...'>`:
 * PBKDF2-HMAC-SHA512 (999 ітерацій, ключ 32 байти) + AES-256-CBC/PKCS7.
 * Як і в Rust, з результату прибираються всі зворотні слеші. `null` на будь-якій помилці.
 */
export async function decryptPlayerTag(rawJson: string, impl: CryptoImpl = "auto"): Promise<string | null> {
  let tag: unknown;
  try {
    tag = JSON.parse(rsTrim(rawJson));
  } catch {
    return null;
  }
  if (!tag || typeof tag !== "object" || Array.isArray(tag)) return null;
  const { ciphertext, iv, salt } = tag as Record<string, unknown>;
  if (typeof ciphertext !== "string" || typeof iv !== "string" || typeof salt !== "string") return null;
  const saltB = hexDecode(rsTrim(salt));
  const ivB = hexDecode(rsTrim(iv));
  const ct = base64Decode(rsTrim(ciphertext), "canonical");
  if (!saltB || !ivB || !ct) return null;
  try {
    const key = await pbkdf2Sha512Async(utf8Encode(TAG_PASSPHRASE), saltB, 999, 32, impl);
    const plain = await aesCbcDecryptAsync(key, ivB, ct, impl);
    if (!plain) return null;
    const text = utf8DecodeStrict(plain);
    return text === null ? null : text.split("\\").join("");
  } catch {
    return null;
  }
}

/** TortugaCore: `btoa(seed_byte + xor_stream) + "=="`; ключ `seed + 7·(idx mod 256) + 13` (mod 256). */
export function decodeTortugaString(encoded: string): string | null {
  const trimmed = rsTrim(encoded);
  if (!trimmed) return null;
  const stripped = trimmed.endsWith("==") ? trimmed.slice(0, -2) : trimmed;
  const raw = base64Decode(stripped, "canonical") ?? base64Decode(trimEndChar(stripped, "="), "none");
  if (!raw || raw.length < 2) return null;
  const seed = raw[0]!;
  const out = new Uint8Array(raw.length - 1);
  for (let idx = 0; idx < out.length; idx++) {
    const k = (seed + ((7 * (idx % 256)) & 0xff) + 13) & 0xff;
    out[idx] = raw[idx + 1]! ^ k;
  }
  return utf8DecodeStrict(out);
}

/** `[Мітка]https://...vtt,[Мітка2]https://...` → доріжки (без дублікатів URL). */
export function parseSubtitles(raw: string): SubtitleTrack[] {
  const tracks: SubtitleTrack[] = [];
  for (const cap of rsTrim(raw).matchAll(new RegExp(SUB_TRACK_SRC, "gu"))) {
    const url = rsTrim(cap[2] ?? "");
    if (!url) continue;
    const label = nonEmpty(rsTrim(cap[1] ?? "")) ?? "Українські";
    if (!tracks.some((t) => t.url === url)) tracks.push({ label, url });
  }
  return tracks;
}

// ───────────────────────────── каталог ─────────────────────────────

const FILM_GENRES: Record<string, string> = {
  drama: "29",
  comedy: "30",
  melodrama: "31",
  romance: "31",
  fiction: "32",
  fantasy: "33",
  horror: "34",
  thriller: "35",
  detective: "36",
  crime: "37",
  action: "38",
  western: "39",
  family: "40",
  adventures: "41",
  historical: "42",
  military: "43",
  musical: "44",
  biographical: "46",
  documentary: "47",
  sport: "48",
  short: "53",
};

const SERIES_GENRES: Record<string, string> = {
  miniseries: "2",
  fiction: "3",
  drama: "4",
  detective: "5",
  thriller: "6",
  comedy: "7",
  western: "8",
  crime: "9",
  biographical: "10",
  horror: "11",
  fantasy: "12",
  action: "13",
  melodrama: "14",
  romance: "14",
  adventures: "16",
  historical: "17",
  military: "18",
  musical: "19",
  family: "20",
  documentary: "25",
  reality: "51",
  sport: "54",
};

export function genreCatId(section: string, genre: string): string | undefined {
  const table = section === "/films" ? FILM_GENRES : section === "/series" ? SERIES_GENRES : null;
  return table && Object.prototype.hasOwnProperty.call(table, genre) ? table[genre] : undefined;
}

/**
 * URL каталогу. `category`: `films`/`series`/`cartoons`/`anime`|`animation`, а також `new`/`home`
 * (тоді `genre` вибирає підрозділ). `filter: "popular"` → IMDb ≥ 7.5 (крім аніме).
 */
export function buildCatalogUrl(
  baseUrl: string,
  category: string,
  genre?: string,
  filter?: string,
  page?: number,
): string {
  const base = trimEndChar(baseUrl, "/");
  const pageSuffix = page !== undefined && page > 1 ? `page/${page}/` : "";

  if (category === "new" || category === "home") {
    const sub =
      genre === "films"
        ? "/films"
        : genre === "series"
          ? "/series"
          : genre === "cartoons"
            ? "/fcartoon"
            : genre === "animation" || genre === "anime"
              ? "/anime"
              : "";
    let url: string;
    if (!sub) url = `${base}/`;
    else if (filter === "popular" && sub !== "/anime") url = `${base}${sub}/f/imdb=7.5;10/`;
    else url = `${base}${sub}/`;
    return url + pageSuffix;
  }

  const section =
    category === "films"
      ? "/films"
      : category === "series"
        ? "/series"
        : category === "cartoons"
          ? genre === "cartoon_series"
            ? "/cartoons"
            : "/fcartoon"
          : category === "animation" || category === "anime"
            ? "/anime"
            : "/films";

  const segments: string[] = [];
  if (genre !== undefined) {
    const catId = genreCatId(section, genre);
    if (catId) segments.push(`cat=${catId}`);
  }
  if (filter === "popular" && section !== "/anime") segments.push("imdb=7.5;10");

  const url = segments.length === 0 ? `${base}${section}/` : `${base}${section}/f/${segments.join("/")}/`;
  return url + pageSuffix;
}

const UAS_SECTIONS: Record<Category, string[]> = {
  films: ["/films"],
  series: ["/series"],
  // Мультфільми й мультсеріали — два окремі розділи, тягнемо обидва.
  cartoons: ["/fcartoon", "/cartoons"],
  anime: ["/anime"],
};

/**
 * URL каталогу з фільтрами (модуль filter-mod uaserials):
 * `/<розділ>/f/cat=<id>/year=<рік>;<рік>/imdb=7.5;10/`.
 * Сортування на сайті вміє лише «Зараз дивляться» (`/<розділ>/w/`) і лише без фільтрів,
 * тож «популярні» з жанром/роком і «за рейтингом» — це відсів за IMDb ≥ 7.5.
 * Жанри — лише для фільмів і серіалів; аніме без фільтрів. `null` — джерело не вміє запит.
 */
export function buildUaserialsQueryUrls(baseUrl: string, q: CatalogQuery): string[] | null {
  const base = trimEndChar(baseUrl, "/");
  const sort = sortOf(q);
  const pageSuffix = q.page !== undefined && q.page > 1 ? `page/${q.page}/` : "";
  const isAnime = q.category === "anime";
  if (isAnime && (q.genre !== undefined || q.year !== undefined || sort !== "new")) return null;

  return UAS_SECTIONS[q.category]
    .map((section) => {
      const segments: string[] = [];
      if (q.genre !== undefined) {
        const catId = genreCatId(section, q.genre);
        if (!catId) return null;
        segments.push(`cat=${catId}`);
      }
      if (q.year !== undefined) segments.push(`year=${q.year};${q.year}`);
      if (sort === "popular" && segments.length === 0) return `${base}${section}/w/${pageSuffix}`;
      if (sort !== "new") segments.push("imdb=7.5;10");
      const path = segments.length ? `${section}/f/${segments.join("/")}/` : `${section}/`;
      return `${base}${path}${pageSuffix}`;
    })
    .reduce<string[] | null>((acc, u) => (acc === null || u === null ? null : [...acc, u]), []);
}

function idFromUrl(url: string): string | undefined {
  const m = ID_RE.exec(url);
  return m ? `uas_${m[1]}` : undefined;
}

/** `data-src`, якщо атрибут є (навіть порожній), інакше `src`, якщо це не заглушка `default.png`. */
function posterAttr(img: Element | null): string | undefined {
  if (!img) return undefined;
  const dataSrc = img.getAttribute("data-src");
  if (dataSrc !== null) return dataSrc;
  const src = img.getAttribute("src");
  return src !== null && !src.includes("default.png") ? src : undefined;
}

function joinMisc(year: string | undefined, orig: string | undefined): string {
  if (year !== undefined && orig !== undefined) return `${year} • ${orig}`;
  return year ?? orig ?? "";
}

/** Картки каталогу (`.short-item`). `defaultType` — «Фільм», «Серіал», «Мультфільм», «Аніме» тощо. */
export function parseCatalogCards(html: string, baseUrl: string, defaultType: string): MediaCard[] {
  const doc = parseHtml(html);
  const base = trimEndChar(baseUrl, "/");
  const out: MediaCard[] = [];

  for (const item of Array.from(doc.querySelectorAll(".short-item"))) {
    const link = item.querySelector("a.short-img");
    if (!link) continue;
    const rawHref = rsTrim(link.getAttribute("href") ?? "");
    if (!rawHref) continue;
    const url = normalizeUrl(rawHref, base);
    const id = idFromUrl(url) ?? url;

    const firstImg = item.querySelector("img");
    const posterRaw = posterAttr(firstImg);
    const poster = posterRaw !== undefined ? normalizeUrl(posterRaw, base) : "";

    const title = nonEmpty(textOf(item.querySelector(".th-title"))) ?? rsTrim(firstImg?.getAttribute("alt") ?? "");
    if (!title) continue;

    const origRaw = textOf(item.querySelector(".th-title-oname"));
    const origTitle = origRaw && !eqIgnoreAsciiCase(origRaw, title) ? origRaw : undefined;

    const yearHint = SLUG_YEAR_RE.exec(url)?.[1];
    const miscInfo = joinMisc(yearHint, origTitle);

    const l1 = nonEmpty(textOf(item.querySelector(".short-label-level-1")));
    const l2 = nonEmpty(textOf(item.querySelector(".short-label-level-2")));
    const seriesInfo = l1 !== undefined && l2 !== undefined ? `${l1}, ${l2}` : (l1 ?? l2);

    const entityType =
      defaultType === "Аніме" || defaultType === "Мультфільм"
        ? defaultType
        : seriesInfo !== undefined || SERIES_SLUG_RE.test(url)
          ? "Серіал"
          : defaultType;

    const card: MediaCard = { id, url, title, poster, entityType, miscInfo, altUrls: [], source: "uaserials" };
    if (seriesInfo !== undefined) card.seriesInfo = seriesInfo;
    out.push(card);
  }
  return out;
}

/** Картки пошуку (`a.uas-card`); якщо їх немає — розбір як каталогу. */
export function parseSearchCards(html: string, baseUrl: string): MediaCard[] {
  const doc = parseHtml(html);
  const base = trimEndChar(baseUrl, "/");
  const out: MediaCard[] = [];

  for (const card of Array.from(doc.querySelectorAll("a.uas-card"))) {
    const rawHref = rsTrim(card.getAttribute("href") ?? "");
    if (!rawHref) continue;
    const url = normalizeUrl(rawHref, base);

    const dataId = card.getAttribute("data-uas-id");
    const id = dataId !== null ? `uas_${rsTrim(dataId)}` : (idFromUrl(url) ?? url);

    const posterRaw = posterAttr(card.querySelector("img.uas-card__img"));
    const poster = posterRaw !== undefined ? normalizeUrl(posterRaw, base) : "";

    const title = textOf(card.querySelector(".uas-card__title"));
    if (!title) continue;

    const origRaw = textOf(card.querySelector(".uas-card__orig"));
    const orig = origRaw && !eqIgnoreAsciiCase(origRaw, title) ? origRaw : undefined;
    const year = nonEmpty(textOf(card.querySelector(".uas-card__year")));
    const ratingRaw = textOf(card.querySelector(".uas-card__rating"));
    const rating = ratingRaw && ratingRaw !== "0" && ratingRaw !== "0.0" ? ratingRaw : undefined;

    const mc: MediaCard = {
      id,
      url,
      title,
      poster,
      entityType: SERIES_SLUG_RE.test(url) ? "Серіал" : "Фільм",
      miscInfo: joinMisc(year, orig),
      altUrls: [],
      source: "uaserials",
    };
    if (rating !== undefined) mc.rating = rating;
    out.push(mc);
  }

  return out.length === 0 ? parseCatalogCards(html, base, "Фільм") : out;
}

/** Перетворення карток пошуку на елементи автодоповнення (перші 6), як `search_autocomplete`. */
export function cardsToSearchItems(cards: MediaCard[]): SearchItem[] {
  return cards.slice(0, 6).map((c) => {
    // Як у UDX: перша частина — рік (лише 4 ASCII-цифри), друга — оригінальна назва.
    const parts = c.miscInfo.split(" • ");
    const first = rsTrim(parts[0] ?? "");
    const item: SearchItem = { title: c.title, entityType: c.entityType, url: c.url };
    if (/^[0-9]{4}$/.test(first)) item.year = first;
    if (parts.length > 1) item.origTitle = rsTrim(parts[1]!);
    if (c.rating !== undefined) item.rating = c.rating;
    return item;
  });
}

function defaultTypeFor(category: string, genre?: string): string {
  if (category === "series") return "Серіал";
  if (category === "cartoons") return genre === "cartoon_series" ? "Мультсеріал" : "Мультфільм";
  if (category === "animation" || category === "anime") return "Аніме";
  return "Фільм";
}

export async function getCatalog(
  baseUrl: string,
  category: string,
  genre?: string,
  filter?: string,
  page?: number,
): Promise<MediaCard[]> {
  const base = trimEndChar(baseUrl, "/");

  // Загальна вкладка «Мультфільми» без підфільтра: /fcartoon/ і /cartoons/ паралельно, через одну.
  if (category === "cartoons" && genre === undefined) {
    const moviesUrl = buildCatalogUrl(base, "cartoons", "cartoon_films", filter, page);
    const seriesUrl = buildCatalogUrl(base, "cartoons", "cartoon_series", filter, page);
    const [m, s] = await Promise.all([
      getText(moviesUrl, { referer: base }).then(
        (h) => parseCatalogCards(h, base, "Мультфільм"),
        () => [] as MediaCard[],
      ),
      getText(seriesUrl, { referer: base }).then(
        (h) => parseCatalogCards(h, base, "Мультфільм"),
        () => [] as MediaCard[],
      ),
    ]);
    if (m.length === 0 && s.length === 0) throw new Error("Не вдалося завантажити мультфільми з UASerials");
    const merged: MediaCard[] = [];
    for (let i = 0; i < Math.max(m.length, s.length); i++) {
      if (i < m.length) merged.push(m[i]!);
      if (i < s.length) merged.push(s[i]!);
    }
    return merged;
  }

  const url = buildCatalogUrl(base, category, genre, filter, page);
  const html = await getText(url, { referer: base });
  return parseCatalogCards(html, base, defaultTypeFor(category, genre));
}

/** Каталог за `CatalogQuery` (жанр/рік/сортування); кілька розділів — через одну картку. */
export async function getQueryCatalog(baseUrl: string, q: CatalogQuery): Promise<MediaCard[]> {
  const base = trimEndChar(baseUrl, "/");
  const urls = buildUaserialsQueryUrls(base, q);
  if (urls === null) return [];
  const type = defaultTypeFor(q.category);
  if (urls.length === 1) return parseCatalogCards(await getText(urls[0]!, { referer: base }), base, type);

  const lists = await Promise.all(
    urls.map((u) =>
      getText(u, { referer: base }).then(
        (h) => parseCatalogCards(h, base, type),
        () => null,
      ),
    ),
  );
  if (lists.every((l) => l === null)) throw new Error("Не вдалося завантажити мультфільми з UASerials");
  const ok = lists.map((l) => l ?? []);
  const merged: MediaCard[] = [];
  for (let i = 0; i < Math.max(...ok.map((l) => l.length)); i++) {
    for (const l of ok) if (i < l.length) merged.push(l[i]!);
  }
  return merged;
}

export function buildSearchUrl(baseUrl: string, query: string): string {
  return `${trimEndChar(baseUrl, "/")}/index.php?do=search&subaction=search&story=${urlEncode(rsTrim(query))}`;
}

export async function searchMedia(baseUrl: string, query: string): Promise<MediaCard[]> {
  const base = trimEndChar(baseUrl, "/");
  const html = await getText(buildSearchUrl(base, query), { referer: base });
  return parseSearchCards(html, base);
}

export async function searchAutocomplete(baseUrl: string, query: string): Promise<SearchItem[]> {
  return cardsToSearchItems(await searchMedia(baseUrl, query));
}

// ───────────────────────────── плеєр Tortuga ─────────────────────────────

export interface PlayerTabEpisode {
  title: string;
  url: string;
}

export interface PlayerTab {
  tabName: string;
  url: string;
  episodes: PlayerTabEpisode[];
}

class SchemaError extends Error {}

/** `#[serde(default)] String`: відсутнє → "", рядок → рядок, будь-що інше (вкл. null) → помилка. */
function strField(o: Record<string, unknown>, k: string): string {
  const v = o[k];
  if (v === undefined) return "";
  if (typeof v !== "string") throw new SchemaError(k);
  return v;
}

/** `Option<String>`: відсутнє/null → undefined. */
function optStrField(o: Record<string, unknown>, k: string): string | undefined {
  const v = o[k];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new SchemaError(k);
  return v;
}

function objOf(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new SchemaError("object");
  return v as Record<string, unknown>;
}

function arrField(o: Record<string, unknown>, k: string): unknown[] {
  const v = o[k];
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new SchemaError(k);
  return v;
}

/** `serde_json::from_str::<Vec<PlayerTab>>` з тією ж суворістю типів. */
export function parsePlayerTabs(json: string): PlayerTab[] | null {
  try {
    const data: unknown = JSON.parse(json);
    if (!Array.isArray(data)) return null;
    return data.map((t) => {
      const o = objOf(t);
      return {
        tabName: strField(o, "tabName"),
        url: strField(o, "url"),
        episodes: arrField(o, "episodes").map((e) => {
          const eo = objOf(e);
          return { title: strField(eo, "title"), url: strField(eo, "url") };
        }),
      };
    });
  } catch {
    return null;
  }
}

interface TortugaEpisodeNode {
  title: string;
  number: string;
  file: string;
  subtitle?: string;
}

interface TortugaSeasonNode {
  title: string;
  number: string;
  season?: string;
  folder: TortugaEpisodeNode[];
}

function parseTortugaTree(json: string): TortugaSeasonNode[] | null {
  try {
    const data: unknown = JSON.parse(json);
    if (!Array.isArray(data)) return null;
    return data.map((s) => {
      const o = objOf(s);
      return {
        title: strField(o, "title"),
        number: strField(o, "number"),
        season: optStrField(o, "season"),
        folder: arrField(o, "folder").map((e) => {
          const eo = objOf(e);
          return {
            title: strField(eo, "title"),
            number: strField(eo, "number"),
            file: strField(eo, "file"),
            subtitle: optStrField(eo, "subtitle"),
          };
        }),
      };
    });
  } catch {
    return null;
  }
}

export interface TortugaParsed {
  translators: Translator[];
  seasons: SeasonTab[];
  episodes: EpisodeTab[];
  /** Ключ `<translatorId>|<season>|<episode>`. */
  streams: Record<string, StreamData>;
  defaultStream?: StreamData;
}

function hlsStream(hlsUrl: string, subtitles: SubtitleTrack[]): StreamData {
  return { qualities: [{ label: "1080p", hlsUrl }], defaultQuality: "1080p", subtitles };
}

function firstValue(map: Record<string, StreamData>): StreamData | undefined {
  for (const k in map) return map[k];
  return undefined;
}

/**
 * Розбір сторінки embed TortugaCore. `file` — або JSON-дерево сезонів/серій (серіал),
 * або `{Озвучка}url(subtitle:...)` / чистий URL (фільм). `null`, якщо потоків немає.
 */
export function parseTortugaEmbed(embedHtml: string, fallbackDub?: string): TortugaParsed | null {
  const encFile = TORTUGA_FILE_RE.exec(embedHtml)?.[1];
  if (encFile === undefined) return null;
  const decodedFile = decodeTortugaString(encFile);
  if (decodedFile === null) return null;
  const subEnc = TORTUGA_SUB_RE.exec(embedHtml)?.[1];
  const subDecoded = subEnc !== undefined ? decodeTortugaString(subEnc) : null;
  const topSubs = subDecoded !== null ? parseSubtitles(subDecoded) : [];

  const trimmed = rsTrim(decodedFile);
  const translators: Translator[] = [];
  const seasons: SeasonTab[] = [];
  const episodes: EpisodeTab[] = [];
  const streams: Record<string, StreamData> = {};

  if (trimmed.startsWith("[")) {
    const seasonNodes = parseTortugaTree(trimmed);
    if (!seasonNodes) return null;
    const dubToId = new Map<string, string>();
    const tidFor = (rawDub: string) => {
      const existing = dubToId.get(rawDub);
      if (existing !== undefined) return existing;
      const id = `uas:${translators.length}`;
      translators.push({
        id,
        name: rawDub,
        language: "Українська",
        isActive: translators.length === 0,
        isPremium: false,
      });
      dubToId.set(rawDub, id);
      return id;
    };

    seasonNodes.forEach((sNode, sIdx) => {
      const pick = sNode.season ? sNode.season : sNode.number ? sNode.number : undefined;
      const sNum = (pick !== undefined ? NUM_RE.exec(pick)?.[0] : undefined) ?? String(sIdx + 1);
      const sTitle = rsTrim(sNode.title) ? rsTrim(sNode.title) : `Сезон ${sNum}`;
      if (!seasons.some((s) => s.id === sNum)) seasons.push({ id: sNum, title: sTitle });

      sNode.folder.forEach((ep, eIdx) => {
        const eNum = NUM_RE.exec(ep.number)?.[0] ?? NUM_RE.exec(ep.title)?.[0] ?? String(eIdx + 1);
        const eTitle = rsTrim(ep.title) ? rsTrim(ep.title) : `Серія ${eNum}`;
        if (!episodes.some((e) => e.seasonId === sNum && e.episodeId === eNum)) {
          episodes.push({ seasonId: sNum, episodeId: eNum, title: eTitle });
        }

        const epTopSubs = ep.subtitle !== undefined ? parseSubtitles(ep.subtitle) : [];
        let matchedAny = false;
        for (const cap of ep.file.matchAll(new RegExp(DUB_ENTRY_SRC, "gu"))) {
          matchedAny = true;
          const rawDub = rsTrim(cap[1] ?? "Українська");
          const hls = rsTrim(cap[2] ?? "");
          if (!hls) continue;
          let subs = cap[3] !== undefined ? parseSubtitles(cap[3]) : [];
          if (subs.length === 0) subs = epTopSubs.slice();
          streams[`${tidFor(rawDub)}|${sNum}|${eNum}`] = hlsStream(hls, subs);
        }
        if (!matchedAny && rsTrim(ep.file).startsWith("http")) {
          const tid = tidFor(fallbackDub ?? "Українська");
          streams[`${tid}|${sNum}|${eNum}`] = hlsStream(rsTrim(ep.file), epTopSubs);
        }
      });
    });

    const t0 = translators[0];
    const e0 = episodes[0];
    const defaultStream =
      t0 && e0 ? (streams[`${t0.id}|${e0.seasonId}|${e0.episodeId}`] ?? firstValue(streams)) : firstValue(streams);
    return { translators, seasons, episodes, streams, defaultStream };
  }

  // Фільм: список `{Озвучка}url` або просто `https://...m3u8`.
  let matchedAny = false;
  for (const cap of trimmed.matchAll(new RegExp(DUB_ENTRY_SRC, "gu"))) {
    matchedAny = true;
    const rawDub = rsTrim(cap[1] ?? "Українська");
    const hls = rsTrim(cap[2] ?? "");
    if (!hls) continue;
    let subs = cap[3] !== undefined ? parseSubtitles(cap[3]) : [];
    if (subs.length === 0) subs = topSubs.slice();
    const tid = `uas:${translators.length}`;
    translators.push({
      id: tid,
      name: rawDub,
      language: "Українська",
      isActive: translators.length === 0,
      isPremium: false,
    });
    streams[`${tid}|1|1`] = hlsStream(hls, subs);
  }

  if (!matchedAny && trimmed.startsWith("http")) {
    const dubName = fallbackDub !== undefined && rsTrim(fallbackDub) ? rsTrim(fallbackDub) : "Українська";
    translators.push({ id: "uas:0", name: dubName, language: "Українська", isActive: true, isPremium: false });
    streams["uas:0|1|1"] = hlsStream(trimmed, topSubs);
  }

  if (Object.keys(streams).length === 0) return null;
  const t0 = translators[0];
  const defaultStream = (t0 ? streams[`${t0.id}|1|1`] : undefined) ?? firstValue(streams);
  return { translators, seasons, episodes, streams, defaultStream };
}

// ───────────────────────────── сторінка тайтлу ─────────────────────────────

export interface EmbedTarget {
  /** Назва озвучки з вкладки плеєра (для серіалів із кількома embed). */
  dub?: string;
  url: string;
}

export interface DetailsPage {
  title: string;
  origTitle?: string;
  mediaId: string;
  poster: string;
  description: string;
  imdbRating?: string;
  infoTable: Array<[string, string]>;
  /** Значення рядка «Переклад»/«Озвучення» з інфотаблиці — запасна назва озвучки. */
  defaultDub?: string;
  related: MediaCard[];
  embedTargets: EmbedTarget[];
}

function isTrailer(name: string): boolean {
  const low = name.toLowerCase();
  return low.includes("трейлер") || low.includes("trailer");
}

/** Розбір HTML сторінки тайтлу без мережі (асинхронний лише через розшифрування тегу плеєра). */
export async function parseDetailsPage(html: string, itemUrl: string, impl: CryptoImpl = "auto"): Promise<DetailsPage> {
  const doc = parseHtml(html);

  const titleEl = doc.querySelector(".oname_ua") ?? doc.querySelector("h1.short-title, h1");
  const title = nonEmpty(textOf(titleEl)) ?? "Без назви";

  const onameEl = doc.querySelector(".oname");
  const onameText = textOf(onameEl);
  const origTitle = onameText && !eqIgnoreAsciiCase(onameText, title) ? onameText : undefined;

  const dataId = onameEl?.getAttribute("data-id");
  const mediaId = dataId != null ? `uas_${rsTrim(dataId)}` : (idFromUrl(itemUrl) ?? itemUrl);

  const posterImg = doc.querySelector("img#fposter, .fimg img");
  const posterRaw = posterImg ? (posterImg.getAttribute("src") ?? posterImg.getAttribute("data-src")) : null;
  const poster = posterRaw !== null ? normalizeUrl(posterRaw, UASERIALS_BASE) : "";

  const ftext = doc.querySelector(".ftext.full-text, .full-text");
  const description = ftext ? cleanElementText(ftext) : "";

  const imdbRating = nonEmpty(textOf(doc.querySelector(".short-rate-imdb span")));

  const infoTable: Array<[string, string]> = [];
  let defaultDub: string | undefined;
  for (const li of Array.from(doc.querySelectorAll("ul.short-list > li"))) {
    const span = li.querySelector("span");
    const label = span ? trimEndChar(rsTrim(span.textContent ?? ""), ":") : "";
    const lowLabel = label.toLowerCase();
    if (!label || lowLabel.includes("списки") || lowLabel.includes("добірки")) continue;
    const fullLi = li.textContent ?? "";
    const fullTrim = rsTrim(fullLi);
    const prefix = `${label}:`;
    const val = rsTrim(fullTrim.startsWith(prefix) ? fullTrim.slice(prefix.length) : fullLi);
    if (!val) continue;
    if (lowLabel.includes("переклад") || lowLabel.includes("озвуч")) defaultDub = val;
    infoTable.push([label, val]);
  }

  const related = parseCatalogCards(html, UASERIALS_BASE, "Фільм")
    .filter((c) => c.url !== itemUrl)
    .slice(0, 12);

  const embedTargets: EmbedTarget[] = [];
  const seen = new Set<string>();
  const ctrl = doc.querySelector("player-control");
  if (ctrl) {
    for (const attr of ["data-tag1", "data-tag2"]) {
      const rawTag = ctrl.getAttribute(attr);
      if (rawTag === null) continue;
      const decrypted = await decryptPlayerTag(rawTag, impl);
      if (decrypted === null) continue;
      const tabs = parsePlayerTabs(decrypted);
      if (!tabs) continue;
      for (const tab of tabs) {
        if (isTrailer(tab.tabName)) continue;
        if (rsTrim(tab.url)) {
          const norm = normalizeUrl(tab.url, UASERIALS_BASE);
          if (!seen.has(norm)) {
            seen.add(norm);
            embedTargets.push({ url: norm });
          }
        }
        for (const ep of tab.episodes) {
          if (isTrailer(ep.title)) continue;
          if (!rsTrim(ep.url)) continue;
          const norm = normalizeUrl(ep.url, UASERIALS_BASE);
          if (seen.has(norm)) continue;
          seen.add(norm);
          const dub = rsTrim(ep.title);
          embedTargets.push(dub ? { dub, url: norm } : { url: norm });
        }
      }
    }
  }

  const page: DetailsPage = { title, mediaId, poster, description, infoTable, related, embedTargets };
  if (origTitle !== undefined) page.origTitle = origTitle;
  if (imdbRating !== undefined) page.imdbRating = imdbRating;
  if (defaultDub !== undefined) page.defaultDub = defaultDub;
  return page;
}

interface MergedStreams {
  translators: Translator[];
  seasons: SeasonTab[];
  episodes: EpisodeTab[];
  streams: Record<string, StreamData>;
  initialStreams?: StreamData;
}

/**
 * Злиття кількох embed (як цикл у `get_details_with_streams`): перший серіальний embed
 * заміняє все й зупиняє обхід; фільмові embed додаються як нові озвучки, крім повних
 * дублікатів (та сама назва без урахування ASCII-регістру І той самий HLS).
 */
export async function collectEmbedStreams(
  targets: EmbedTarget[],
  defaultDub: string | undefined,
  fetchEmbed: (url: string) => Promise<string>,
): Promise<MergedStreams> {
  let translators: Translator[] = [];
  let seasons: SeasonTab[] = [];
  let episodes: EpisodeTab[] = [];
  let initialStreams: StreamData | undefined;
  let streams: Record<string, StreamData> = {};

  for (const target of targets.slice(0, 8)) {
    let html: string;
    try {
      html = await fetchEmbed(target.url);
    } catch {
      continue;
    }
    const parsed = parseTortugaEmbed(html, target.dub ?? defaultDub);
    if (!parsed) continue;

    if (parsed.seasons.length > 0) {
      translators = parsed.translators;
      seasons = parsed.seasons;
      episodes = parsed.episodes;
      streams = parsed.streams;
      initialStreams = parsed.defaultStream;
      break;
    }

    for (const tr of parsed.translators) {
      const oldPrefix = `${tr.id}|`;
      const matching = Object.entries(parsed.streams)
        .filter(([k]) => k.startsWith(oldPrefix))
        .map(([k, v]) => [k.slice(oldPrefix.length), v] as const);
      const sampleHls = matching[0]?.[1].qualities[0]?.hlsUrl;
      const trName = rsTrim(tr.name);
      const dupName = translators.some((t) => eqIgnoreAsciiCase(t.name, trName));
      const dupHls =
        sampleHls !== undefined &&
        Object.values(streams).some((st) => st.qualities.some((q) => q.hlsUrl === sampleHls));
      if (dupName && dupHls) continue;

      const newTid = `uas:${translators.length}`;
      const t: Translator = { id: newTid, name: tr.name, isActive: translators.length === 0, isPremium: tr.isPremium };
      if (tr.language !== undefined) t.language = tr.language;
      translators.push(t);
      for (const [rest, st] of matching) streams[`${newTid}|${rest}`] = st;
      if (initialStreams === undefined) initialStreams = streams[`${newTid}|1|1`] ?? parsed.defaultStream;
    }
  }

  const out: MergedStreams = { translators, seasons, episodes, streams };
  if (initialStreams !== undefined) out.initialStreams = initialStreams;
  return out;
}

export async function getDetailsWithStreams(itemUrl: string): Promise<DetailsResult> {
  const html = await getText(itemUrl, { referer: UASERIALS_BASE });
  const page = await parseDetailsPage(html, itemUrl);
  const merged = await collectEmbedStreams(page.embedTargets, page.defaultDub, (u) =>
    getText(u, { referer: UASERIALS_BASE }),
  );

  const details: MediaDetails = {
    id: page.mediaId,
    url: itemUrl,
    title: page.title,
    poster: page.poster,
    description: page.description,
    infoTable: page.infoTable,
    translators: merged.translators,
    seasons: merged.seasons,
    episodes: merged.episodes,
    related: page.related,
  };
  if (page.origTitle !== undefined) details.origTitle = page.origTitle;
  if (page.imdbRating !== undefined) details.imdbRating = page.imdbRating;
  if (merged.initialStreams !== undefined) details.initialStreams = merged.initialStreams;

  return { details, streams: merged.streams, lazy: {} };
}

// ───────────────────────────── Source ─────────────────────────────

export const uaserials: Source = {
  id: "uaserials",
  name: "UASerials",
  baseUrl: UASERIALS_BASE,
  owns: (url) => url.includes("uaserials."),
  catalog: (q: CatalogQuery) => getQueryCatalog(UASERIALS_BASE, q),
  search: (query) => searchMedia(UASERIALS_BASE, query),
  autocomplete: (query) => searchAutocomplete(UASERIALS_BASE, query),
  details: (url) => getDetailsWithStreams(url),
};
