/**
 * UAFIX / UAFLIX (uafix.net, DLE). Порт `src-tauri/src/parser/uafix.rs` з thecapibara/UDX.
 *
 * Серіали: кожна серія — окрема сторінка з iframe плеєра. Сторінку тайтлу розбираємо
 * в список серій, пробуємо першу (до 3) серію, щоб дізнатися вкладки плеєрів, а решту
 * віддаємо як «ліниві» потоки `page|<tab>|<episodeUrl>` для `resolveLazy`.
 */

import { getText, parseHtml } from "../net/http";
import { parsePlayerjsHtml } from "./playerjs";
import { cleanElementText, collapseWs, normalizeUrl, textOf, YEAR_RE } from "./scrape-utils";
import { sortOf } from "./genres";
import type {
  Category,
  CatalogQuery,
  DetailsResult,
  EpisodeTab,
  MediaCard,
  SearchItem,
  SeasonTab,
  Source,
  StreamData,
  Translator,
} from "./types";

export const UAFIX_BASE = "https://uafix.net";

const VIDEO_ITEM_SEL = ".video-item";
const VI_IMG_LINK_SEL = "a.vi-img";
const VI_TITLE_SEL = ".vi-title";
const SRES_WRAP_SEL = "a.sres-wrap";
const SRES_IMG_SEL = ".sres-img img";
const SRES_TITLE_SEL = ".sres-text h2";
const SRES_DESC_SEL = ".sres-desc";
const H1_SEL = "h1#ftitle, h1";
const ORIG_SEL = ".eng-rus";
const META_ALT_SEL = 'meta[itemprop="alternativeHeadline"]';
const IMDB_SEL = ".rat-imdb";
const POSTER_SEL = ".fposter2 img, .fposter3 img";
const OG_IMG_SEL = 'meta[property="og:image"]';
const DESC_SEL = '[itemprop="description"]';
const META_DESC_SEL = 'meta[name="description"]';
const FINFO_LI_SEL = "#finfo li";
const TAB_LINK_SEL = ".tabs-sel .tabs-link";
const TAB_IFRAME_SEL = ".tabs-b iframe[src], #fplayer iframe[src]";
const ANY_IFRAME_SEL = "iframe[src], iframe[data-src]";

const EPISODE_LINK_RE = /\/season-(\d+)-episode-(\d+)\/?$/;
const WATCH_ONLINE_RE = /\s+дивитись\s+онлайн.*$/i;

function extractSlugId(url: string): string {
  const trimmed = url.replace(/\/+$/, "");
  const slug = trimmed.slice(trimmed.lastIndexOf("/") + 1);
  return `uf-${slug}`;
}

function extractImgSrc(img: Element, baseUrl: string): string | undefined {
  const usable = (v: string | null): string | undefined => {
    const s = v?.trim();
    return s && !s.includes("lazy-poster") && !s.startsWith("data:") ? s : undefined;
  };
  const cand = usable(img.getAttribute("data-src")) ?? usable(img.getAttribute("src"));
  return cand !== undefined ? normalizeUrl(cand, baseUrl) : undefined;
}

function inferEntityType(url: string, defaultType: string): string {
  if (defaultType === "Аніме" || defaultType === "Мультфільм") return defaultType;
  const low = url.toLowerCase();
  if (low.includes("/serials/")) return "Серіал";
  if (low.includes("/cartoons/")) return "Мультфільм";
  if (low.includes("/anime/")) return "Аніме";
  if (low.includes("/films/") && defaultType !== "Серіал") return "Фільм";
  return defaultType;
}

/** Rust `eq_ignore_ascii_case`: регістр ігнорується лише для ASCII. */
function eqIgnoreAsciiCase(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const lowerAscii = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  return lowerAscii(a) === lowerAscii(b);
}

/** `"Укр / Orig / Alt"` → [укр. назва, оригінальні назви через « / »]. */
export function splitTitleAndOrig(rawAlt: string, fallbackTitle: string): [string, string] {
  const parts = rawAlt
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return [fallbackTitle.trim(), ""];
  const uk = fallbackTitle.trim() || parts[0];
  const orig = parts
    .slice(1)
    .filter((p) => !eqIgnoreAsciiCase(p, uk))
    .join(" / ");
  return [uk, orig];
}

function toDoc(html: string | Document): Document {
  return typeof html === "string" ? parseHtml(html) : html;
}

/** Картки `.video-item` (каталог, «схожі», списки серій). */
export function parseUafixCatalogCards(
  html: string | Document,
  baseUrl: string = UAFIX_BASE,
  defaultType = "Фільм",
): MediaCard[] {
  const doc = toDoc(html);
  const out: MediaCard[] = [];
  const seen = new Set<string>();

  for (const item of Array.from(doc.querySelectorAll(VIDEO_ITEM_SEL))) {
    const link = item.querySelector(VI_IMG_LINK_SEL);
    if (!link) continue;
    const href = link.getAttribute("href");
    if (href === null) continue;
    const url = normalizeUrl(href, baseUrl);
    if (EPISODE_LINK_RE.test(url)) continue;
    const id = extractSlugId(url);
    if (seen.has(id)) continue;
    seen.add(id);

    const titleEl = item.querySelector(VI_TITLE_SEL);
    const rawTitle = titleEl ? collapseWs(textOf(titleEl)) : "";

    const img = item.querySelector("img");
    const poster = (img && extractImgSrc(img, baseUrl)) ?? "";

    const rawAlt = link.getAttribute("alt") ?? img?.getAttribute("alt") ?? "";
    const [title, miscInfo] = splitTitleAndOrig(rawAlt, rawTitle);
    if (!title) continue;

    out.push({
      id,
      url,
      title,
      poster,
      entityType: inferEntityType(url, defaultType),
      miscInfo,
      altUrls: [],
      source: "uafix",
    });
  }
  return out;
}

/** Результати пошуку `a.sres-wrap`; якщо їх нема — розбір як каталогу. */
export function parseUafixSearchCards(html: string, baseUrl: string = UAFIX_BASE): MediaCard[] {
  const doc = parseHtml(html);
  const out: MediaCard[] = [];
  const seen = new Set<string>();

  for (const el of Array.from(doc.querySelectorAll(SRES_WRAP_SEL))) {
    const href = el.getAttribute("href");
    if (href === null) continue;
    const url = normalizeUrl(href, baseUrl);
    if (EPISODE_LINK_RE.test(url)) continue;
    const id = extractSlugId(url);
    if (seen.has(id)) continue;
    seen.add(id);

    const h = el.querySelector(SRES_TITLE_SEL);
    const fullTitle = h ? collapseWs(textOf(h)) : "";
    if (!fullTitle) continue;

    let [title, miscInfo] = splitTitleAndOrig(fullTitle, "");
    const desc = el.querySelector(SRES_DESC_SEL);
    if (desc) {
      const yr = YEAR_RE.exec(textOf(desc))?.[0];
      if (yr !== undefined) {
        if (!miscInfo) miscInfo = yr;
        else if (!miscInfo.includes(yr)) miscInfo = `${yr} • ${miscInfo}`;
      }
    }

    const img = el.querySelector(SRES_IMG_SEL);
    const poster = (img && extractImgSrc(img, baseUrl)) ?? "";

    out.push({
      id,
      url,
      title,
      poster,
      entityType: inferEntityType(url, "Фільм"),
      miscInfo,
      altUrls: [],
      source: "uafix",
    });
  }

  if (out.length === 0) return parseUafixCatalogCards(doc, baseUrl, "Фільм");
  return out;
}

/** URL каталогу. `category` — як у UDX (`films | series | cartoons | anime | animation | new`). */
export function buildUafixCatalogUrl(
  baseUrl: string,
  category: string,
  genre?: string,
  _filter?: string,
  page?: number,
): string {
  const base = baseUrl.replace(/\/+$/, "");
  let path: string;
  switch (category) {
    case "new":
      path =
        genre === "series"
          ? "/serials/"
          : genre === "cartoons"
            ? "/cartoons/"
            : genre === "animation" || genre === "anime"
              ? "/anime/"
              : "/films/new_netflix_ua/";
      break;
    case "series":
      path = "/serials/";
      break;
    case "cartoons":
      path = "/cartoons/";
      break;
    case "animation":
    case "anime":
      path = "/anime/";
      break;
    default:
      switch (genre) {
        case "action":
          path = "/films/action/";
          break;
        case "horror":
          path = "/films/films_horror/";
          break;
        case "comedy":
          path = "/films/comedy/";
          break;
        case "melodrama":
        case "romance":
        case "drama":
          path = "/films/melodrama/";
          break;
        case "fiction":
        case "fantasy":
          path = "/films/fantastics/";
          break;
        case "documentary":
          path = "/films/documental_films/";
          break;
        default:
          path = "/films/";
      }
  }
  let url = `${base}${path}`;
  if (page !== undefined && page > 1) url += `page/${page}/`;
  return url;
}

const UAFIX_FILM_GENRES: Partial<Record<string, string>> = {
  action: "/films/action/",
  comedy: "/films/comedy/",
  fiction: "/films/fantastics/",
  fantasy: "/films/fantastics/",
  horror: "/films/films_horror/",
  drama: "/films/melodrama/",
  melodrama: "/films/melodrama/",
  romance: "/films/love_films/",
  documentary: "/films/documental_films/",
};

const UAFIX_SERIES_GENRES: Partial<Record<string, string>> = {
  comedy: "/serials/comedy_serials/",
  detective: "/serials/detective/",
  documentary: "/serials/documental/",
  fiction: "/serials/fantastichni_serialy/",
  fantasy: "/serials/fantasy_serialy/",
  historical: "/serials/history_serials/",
  horror: "/serials/horror_serials/",
  melodrama: "/serials/pro_love/",
  romance: "/serials/pro_love/",
};

const UAFIX_CATEGORY_PATH: Record<Category, string> = {
  films: "/films/",
  series: "/serials/",
  cartoons: "/cartoons/",
  anime: "/anime/",
};

/**
 * URL каталогу з фільтрами. Сортування й комбінації фільтрів на uafix живуть у сесії
 * (POST `xf_sort`), тож для ТВ лишаються статичні розділи: жанрові підрозділи фільмів і серіалів
 * та добірки за роком `/top-films-<рік>/`, `/top-serials-<рік>/` (з 2009/2010).
 * Жанр і рік разом, «популярні» й «за рейтингом» — `null` (джерело пропускається).
 */
export function buildUafixQueryUrl(baseUrl: string, q: CatalogQuery): string | null {
  const base = baseUrl.replace(/\/+$/, "");
  if (sortOf(q) !== "new") return null;
  if (q.genre !== undefined && q.year !== undefined) return null;
  let path: string | undefined = UAFIX_CATEGORY_PATH[q.category];
  if (q.genre !== undefined) {
    const table = q.category === "films" ? UAFIX_FILM_GENRES : q.category === "series" ? UAFIX_SERIES_GENRES : {};
    path = table[q.genre];
  } else if (q.year !== undefined) {
    path =
      q.category === "films" && q.year >= 2009
        ? `/top-films-${q.year}/`
        : q.category === "series" && q.year >= 2010
          ? `/top-serials-${q.year}/`
          : undefined;
  }
  if (path === undefined) return null;
  return `${base}${path}${q.page !== undefined && q.page > 1 ? `page/${q.page}/` : ""}`;
}

function uafixDefaultType(category: string): string {
  switch (category) {
    case "series":
      return "Серіал";
    case "cartoons":
      return "Мультфільм";
    case "animation":
    case "anime":
      return "Аніме";
    default:
      return "Фільм";
  }
}

function cleanTabLabel(raw: string, idx: number): string {
  const t = collapseWs(raw);
  const low = t.toLowerCase();
  if (low.includes("субтитр")) return "Субтитри";
  if (!t || low.includes("дивитись онлайн") || low.startsWith("плеєр 1") || low === "плеєр #1") {
    return idx === 0 ? "Українська" : `Озвучення ${idx + 1}`;
  }
  return t;
}

/** Вкладки плеєрів сторінки: [назва озвучення, URL iframe]. */
export function extractUafixPlayerIframes(
  html: string | Document,
  base: string = UAFIX_BASE,
): Array<[string, string]> {
  const doc = toDoc(html);
  const tabLabels = Array.from(doc.querySelectorAll(TAB_LINK_SEL)).map((el) => textOf(el).trim());

  const iframes: Array<[string, string]> = [];
  const seenUrls = new Set<string>();
  let candidates = Array.from(doc.querySelectorAll(TAB_IFRAME_SEL));
  if (candidates.length === 0) candidates = Array.from(doc.querySelectorAll(ANY_IFRAME_SEL));

  for (const ifr of candidates) {
    const src = ifr.getAttribute("src") ?? ifr.getAttribute("data-src");
    if (src === null) continue;
    const low = src.toLowerCase();
    if (low.includes("youtube") || low.includes("youtu.be")) continue;
    if (
      low.includes("zetvideo") ||
      low.includes("ashdi") ||
      low.includes("tortuga") ||
      low.includes("hdvbua") ||
      low.includes("/vod/") ||
      low.includes("/embed/")
    ) {
      const norm = normalizeUrl(src, base);
      if (!seenUrls.has(norm)) {
        seenUrls.add(norm);
        const idx = iframes.length;
        iframes.push([cleanTabLabel(tabLabels[idx] ?? "", idx), norm]);
      }
    }
  }
  return iframes;
}

export interface UafixDetailPage {
  title: string;
  description: string;
  poster: string;
  imdbRating?: string;
  origTitle?: string;
  infoTable: Array<[string, string]>;
  /** Вкладки плеєрів (для фільму). */
  movieIframes: Array<[string, string]>;
  /** [сезон, серія, URL сторінки серії], відсортовано за (сезон, серія). */
  episodeLinks: Array<[number, number, string]>;
  related: MediaCard[];
}

const UPCOMING_MARKERS = ["прем'єр", "прем’єр", "премʼєр", "премьер", "скоро"];

export function parseUafixDetailHtml(
  html: string,
  itemUrl: string,
  base: string = UAFIX_BASE,
): UafixDetailPage {
  const doc = parseHtml(html);

  const h1 = doc.querySelector(H1_SEL);
  const rawTitle = h1 ? collapseWs(textOf(h1)) : "";
  const title = rawTitle.replace(WATCH_ONLINE_RE, "").trim() || "Без назви";

  const origTitle =
    textOf(doc.querySelector(ORIG_SEL)).trim() ||
    doc.querySelector(META_ALT_SEL)?.getAttribute("content")?.trim() ||
    undefined;

  const imdbText = textOf(doc.querySelector(IMDB_SEL)).trim();
  const imdbRating = doc.querySelector(IMDB_SEL) && /[0-9]/.test(imdbText) ? imdbText : undefined;

  let poster = "";
  let found = false;
  for (const img of Array.from(doc.querySelectorAll(POSTER_SEL))) {
    const s = extractImgSrc(img, base);
    if (s !== undefined) {
      poster = s;
      found = true;
      break;
    }
  }
  if (!found) {
    const og = doc.querySelector(OG_IMG_SEL)?.getAttribute("content");
    if (og != null) poster = normalizeUrl(og, base);
  }

  const descEl = doc.querySelector(DESC_SEL);
  const description =
    (descEl ? cleanElementText(descEl) : "") ||
    (doc.querySelector(META_DESC_SEL)?.getAttribute("content")?.trim() ?? "");

  const infoTable: Array<[string, string]> = [];
  for (const li of Array.from(doc.querySelectorAll(FINFO_LI_SEL))) {
    const span = li.querySelector("span");
    const label = span ? textOf(span).trim().replace(/:+$/, "") : "";
    const full = collapseWs(textOf(li));
    const prefix = `${label}:`;
    const val = (full.startsWith(prefix) ? full.slice(prefix.length) : full).trim();
    if (label && val) infoTable.push([label, val]);
  }

  const itemBasePath = itemUrl.replace(/\/+$/, "");
  const epMap = new Map<string, [number, number, string]>();
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href");
    if (href === null) continue;
    const fullHref = normalizeUrl(href, base);
    if (!fullHref.startsWith(itemBasePath) && !itemUrl.includes("/season-")) {
      // Відносні посилання на серії під тим самим slug серіалу.
      const slug = itemBasePath.slice(itemBasePath.lastIndexOf("/") + 1);
      if (!slug || !fullHref.includes(slug)) continue;
    }
    // UAFLIX показує анонсовані серії з плашкою «Прем'єра. DD.MM.YYYY»; там лише трейлер.
    const linkText = textOf(a).toLowerCase();
    if (UPCOMING_MARKERS.some((m) => linkText.includes(m))) continue;
    const caps = EPISODE_LINK_RE.exec(fullHref);
    if (caps) {
      const s = parseI32(caps[1]);
      const e = parseI32(caps[2]);
      if (s !== undefined && e !== undefined) {
        const key = `${s}|${e}`;
        if (!epMap.has(key)) epMap.set(key, [s, e, fullHref]);
      }
    }
  }
  const episodeLinks = Array.from(epMap.values()).sort((x, y) => x[0] - y[0] || x[1] - y[1]);

  const movieIframes = extractUafixPlayerIframes(doc, base);
  const related = parseUafixCatalogCards(doc, base, "Фільм")
    .filter((c) => c.url !== itemUrl)
    .slice(0, 12);

  return {
    title,
    description,
    poster,
    imdbRating,
    origTitle,
    infoTable,
    movieIframes,
    episodeLinks,
    related,
  };
}

/** Rust `str::parse::<i32>()` для рядка з одних цифр. */
function parseI32(s: string): number | undefined {
  const n = Number(s);
  return Number.isSafeInteger(n) && n <= 2147483647 ? n : undefined;
}

export function uafixCardsToSearchItems(cards: MediaCard[]): SearchItem[] {
  return cards.slice(0, 8).map((c) => {
    const item: SearchItem = { title: c.title, entityType: c.entityType, url: c.url };
    if (c.miscInfo) item.origTitle = c.miscInfo;
    if (c.rating !== undefined) item.rating = c.rating;
    return item;
  });
}

async function fetchHtml(url: string, referer: string): Promise<string> {
  return getText(url, { referer });
}

export async function fetchUafixCatalog(
  category: string,
  genre?: string,
  filter?: string,
  page?: number,
): Promise<MediaCard[]> {
  const url = buildUafixCatalogUrl(UAFIX_BASE, category, genre, filter, page);
  const html = await fetchHtml(url, UAFIX_BASE);
  return parseUafixCatalogCards(html, UAFIX_BASE, uafixDefaultType(category));
}

async function search(query: string): Promise<MediaCard[]> {
  const url = `${UAFIX_BASE}/index.php?do=search&subaction=search&story=${encodeURIComponent(query.trim())}`;
  return parseUafixSearchCards(await fetchHtml(url, UAFIX_BASE), UAFIX_BASE);
}

/** Сторінка серії → потік вкладки `tabIdx` (або першої). */
async function resolveEpisodePage(epUrl: string, tabIdx: number): Promise<StreamData> {
  const epHtml = await fetchHtml(epUrl, UAFIX_BASE);
  const iframes = extractUafixPlayerIframes(epHtml, UAFIX_BASE);
  const target = (iframes[tabIdx] ?? iframes[0])?.[1];
  if (target === undefined) throw new Error("На сторінці серії відсутній відеоплеєр");
  const pHtml = await fetchHtml(target, epUrl);
  const stream = parsePlayerjsHtml(pHtml, "uafix", "Українська")?.defaultStream;
  if (!stream) {
    // zetvideo без Referer відповідає 200 зі сторінкою nginx «404 Not Found».
    if (/404 Not Found/i.test(pHtml)) {
      throw new Error("Плеєр UAFLIX не віддав відео: потрібен локальний проксі (див. Налаштування → Діагностика)");
    }
    throw new Error("Не вдалося розпарсити потік плеєра");
  }
  return stream;
}

async function tryFetch(url: string, referer: string): Promise<string | undefined> {
  try {
    return await fetchHtml(url, referer);
  } catch {
    return undefined;
  }
}

async function details(itemUrl: string): Promise<DetailsResult> {
  const html = await fetchHtml(itemUrl, UAFIX_BASE);
  const page = parseUafixDetailHtml(html, itemUrl, UAFIX_BASE);

  const translators: Translator[] = [];
  const seasons: SeasonTab[] = [];
  const episodes: EpisodeTab[] = [];
  let initialStreams: StreamData | undefined;
  let streams: Record<string, StreamData> = {};
  const lazy: Record<string, string> = {};

  if (page.episodeLinks.length > 0) {
    const seenSeasons = new Set<number>();
    for (const [s, e] of page.episodeLinks) {
      if (!seenSeasons.has(s)) {
        seenSeasons.add(s);
        seasons.push({ id: String(s), title: `${s} сезон` });
      }
      episodes.push({ seasonId: String(s), episodeId: String(e), title: `Серія ${e}` });
    }

    // Пробуємо першу випущену серію (до 3 кандидатів), щоб знайти вкладки плеєрів.
    let epIframes: Array<[string, string]> = [];
    let probedEpUrl = "";
    let probedSe: [number, number] = [1, 1];
    for (const [s, e, epUrl] of page.episodeLinks.slice(0, 3)) {
      const epHtml = await tryFetch(epUrl, itemUrl);
      if (epHtml === undefined) continue;
      const found = extractUafixPlayerIframes(epHtml, UAFIX_BASE);
      if (found.length > 0) {
        epIframes = found;
        probedEpUrl = epUrl;
        probedSe = [s, e];
        break;
      }
    }

    // Якщо плеєра нема (лише трейлер/анонс) — translators порожні: UI покаже «В очікуванні».
    for (let tabIdx = 0; tabIdx < epIframes.length; tabIdx++) {
      const [label, ifrUrl] = epIframes[tabIdx];
      const tid = `uafix:${tabIdx}`;
      translators.push({ id: tid, name: label, language: "uk", isActive: tabIdx === 0, isPremium: false });
      for (const [s, e, epUrl] of page.episodeLinks) {
        lazy[`${tid}|${s}|${e}`] = `page|${tabIdx}|${epUrl}`;
      }
      if (tabIdx === 0 && ifrUrl) {
        const pHtml = await tryFetch(ifrUrl, probedEpUrl);
        const stream = pHtml !== undefined ? parsePlayerjsHtml(pHtml, "uafix", label)?.defaultStream : undefined;
        if (stream) {
          initialStreams = stream;
          streams[`${tid}|${probedSe[0]}|${probedSe[1]}`] = stream;
        }
      }
    }
  } else {
    // Фільм: розбираємо вбудовані Playerjs-iframe (до 4 вкладок).
    const tabs = page.movieIframes.slice(0, 4);
    for (let tabIdx = 0; tabIdx < tabs.length; tabIdx++) {
      const [label, ifrUrl] = tabs[tabIdx];
      const pHtml = await tryFetch(ifrUrl, itemUrl);
      if (pHtml === undefined) continue;
      const parsed = parsePlayerjsHtml(pHtml, "uafix", label);
      if (!parsed) continue;
      if (parsed.translators.length > 1 && translators.length === 0) {
        translators.push(...parsed.translators);
        streams = { ...streams, ...parsed.streams };
        if (!initialStreams) initialStreams = parsed.defaultStream;
      } else if (parsed.defaultStream) {
        const tid = `uafix:${tabIdx}`;
        translators.push({
          id: tid,
          name: label,
          language: "uk",
          isActive: translators.length === 0,
          isPremium: false,
        });
        if (!initialStreams) initialStreams = parsed.defaultStream;
        streams[`${tid}|1|1`] = parsed.defaultStream;
      }
    }
  }

  return {
    details: {
      id: extractSlugId(itemUrl),
      url: itemUrl,
      title: page.title,
      origTitle: page.origTitle,
      poster: page.poster,
      imdbRating: page.imdbRating,
      description: page.description,
      infoTable: page.infoTable,
      translators,
      seasons,
      episodes,
      initialStreams,
      related: page.related,
    },
    streams,
    lazy,
  };
}

export const uafix: Source = {
  id: "uafix",
  name: "UAFLIX",
  baseUrl: UAFIX_BASE,

  owns(url: string): boolean {
    return url.includes("uafix.net");
  },

  async catalog(q: CatalogQuery): Promise<MediaCard[]> {
    const url = buildUafixQueryUrl(UAFIX_BASE, q);
    if (url === null) return [];
    return parseUafixCatalogCards(await fetchHtml(url, UAFIX_BASE), UAFIX_BASE, uafixDefaultType(q.category));
  },

  search,

  async autocomplete(query: string): Promise<SearchItem[]> {
    return uafixCardsToSearchItems(await search(query));
  },

  details,

  async resolveLazy(payload: string): Promise<StreamData> {
    if (payload.startsWith("page|")) {
      const rest = payload.slice("page|".length);
      const bar = rest.indexOf("|");
      if (bar >= 0) {
        const tabIdx = /^\+?\d+$/.test(rest.slice(0, bar)) ? Number(rest.slice(0, bar)) : 0;
        return resolveEpisodePage(rest.slice(bar + 1), tabIdx);
      }
    }
    throw new Error("Невідомий формат потоку");
  },
};
