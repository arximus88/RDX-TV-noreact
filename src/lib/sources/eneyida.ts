/**
 * Eneyida (eneyida.tv, DLE). Порт `src-tauri/src/parser/eneyida.rs` з thecapibara/UDX.
 *
 * Розбір (html → дані) — чисті функції `parseEneyida*`, мережа — лише в об'єкті `eneyida`.
 */

import { getText, parseHtml, postForm } from "../net/http";
import { parsePlayerjsHtml } from "./playerjs";
import {
  collapseWs,
  DLE_ID_RE,
  normalizeUrl,
  parseRustFloat,
  textOf,
  YEAR_RE,
} from "./scrape-utils";
import { sortOf } from "./genres";
import type {
  Category,
  CatalogQuery,
  CatalogSort,
  DetailsResult,
  EpisodeTab,
  MediaCard,
  SearchItem,
  SeasonTab,
  Source,
  StreamData,
  Translator,
} from "./types";

export const ENEYIDA_BASE = "https://eneyida.tv";

const SHORT_SEL = "article.short, div.short";
const SHORT_TITLE_SEL = "a.short_title, .short_title a, .short_title";
const SHORT_SUBTITLE_SEL = ".short_subtitle";
const SHORT_META_BOTTOM_SEL = ".metaBottom";
const SHORT_IMG_SEL = ".short_img img, img";
const FULL_DESC_P_SEL = "#full_content-desc p, .full_content-desc p";
const FULL_SUBTITLE_SEL = ".full_header-subtitle";
const FULL_IMDB_SEL = ".r_imdb span, .r_imdb";
const FULL_BG_SEL = ".full_header__bg-img";
const FULL_INFO_LI_SEL = "#full_info li";
const FULL_IMG_SEL = ".full_content-poster img, .full_img img, .fposter img, .poster img";
const OG_IMG_SEL = 'meta[property="og:image"]';
const META_DESC_SEL = 'meta[name="description"]';

const BG_URL_RE = /url\(['"]?([^'")]+)['"]?\)/;

function idFromUrl(url: string): string {
  const m = DLE_ID_RE.exec(url);
  return m ? `en-${m[1]}` : url;
}

/** Картки `.short` (каталог, пошук, «схожі» на сторінці тайтлу). */
export function parseEneyidaCards(
  html: string | Document,
  baseUrl: string = ENEYIDA_BASE,
  defaultType = "Фільм",
): MediaCard[] {
  const doc = typeof html === "string" ? parseHtml(html) : html;
  const out: MediaCard[] = [];
  const seen = new Set<string>();

  for (const el of Array.from(doc.querySelectorAll(SHORT_SEL))) {
    const titleEl = el.querySelector(SHORT_TITLE_SEL);
    if (!titleEl) continue;
    const title = textOf(titleEl).trim();
    if (!title) continue;
    const href = titleEl.getAttribute("href");
    if (href === null) continue;
    const url = normalizeUrl(href, baseUrl);
    const id = idFromUrl(url);
    if (seen.has(id)) continue;
    seen.add(id);

    const img = el.querySelector(SHORT_IMG_SEL);
    const rawPoster = img ? (img.getAttribute("data-src") ?? img.getAttribute("src")) : null;
    const poster = rawPoster !== null ? normalizeUrl(rawPoster, baseUrl) : "";

    const subEl = el.querySelector(SHORT_SUBTITLE_SEL);
    const miscInfo = subEl ? collapseWs(textOf(subEl).split("•").join(" • ")) : "";

    const metaEl = el.querySelector(SHORT_META_BOTTOM_SEL);
    let seriesInfo: string | undefined;
    if (metaEl) {
      const s = collapseWs(textOf(metaEl));
      const low = s.toLowerCase();
      if (s && (low.includes("сезон") || low.includes("сері"))) seriesInfo = s;
    }

    const entityType =
      defaultType === "Аніме" || defaultType === "Мультфільм"
        ? defaultType
        : seriesInfo !== undefined
          ? "Серіал"
          : defaultType;

    const card: MediaCard = {
      id,
      url,
      title,
      poster,
      entityType,
      miscInfo,
      altUrls: [],
      source: "eneyida",
    };
    if (seriesInfo !== undefined) card.seriesInfo = seriesInfo;
    out.push(card);
  }
  return out;
}

const GENRE_O_CAT: Record<string, string> = {
  action: "6",
  western: "7",
  military: "8",
  detective: "9",
  documentary: "10",
  drama: "11",
  horror: "12",
  historical: "13",
  comedy: "14",
  crime: "15",
  musical: "16",
  adventures: "17",
  melodrama: "18",
  romance: "18",
  family: "19",
  thriller: "20",
  fiction: "21",
  fantasy: "22",
  biographical: "29",
};

/**
 * URL каталогу. `category` — як у UDX: `films | series | cartoons | anime | animation | new`.
 * Для `new` (головна, «Новинки») `genre` — підкатегорія (`films`, `series`, `cartoons`, `anime`).
 */
export function buildEneyidaCatalogUrl(
  baseUrl: string,
  category: string,
  genre?: string,
  filter?: string,
  page?: number,
): string {
  const base = baseUrl.replace(/\/+$/, "");
  const pageSuffix = page !== undefined && page > 1 ? `page/${page}/` : "";

  if (category === "new") {
    const sub =
      genre === "films"
        ? "films/"
        : genre === "series"
          ? "series/"
          : genre === "cartoons"
            ? "cartoon/"
            : genre === "animation" || genre === "anime"
              ? "anime/"
              : "";
    let url = `${base}/${sub}`;
    if (filter === "popular" && sub) {
      const pCat =
        genre === "series"
          ? "2"
          : genre === "cartoons"
            ? "3"
            : genre === "animation" || genre === "anime"
              ? "5"
              : "1";
      url = `${base}/f/p.cat=${pCat}/sort=rating/order=desc/`;
    }
    return url + pageSuffix;
  }

  const [catPath, pCat] =
    category === "series"
      ? ["series", "2"]
      : category === "cartoons"
        ? ["cartoon", "3"]
        : category === "animation" || category === "anime"
          ? ["anime", "5"]
          : ["films", "1"];

  const oCat = genre !== undefined && Object.hasOwn(GENRE_O_CAT, genre) ? GENRE_O_CAT[genre] : undefined;
  const isPopular = filter === "popular";
  let url: string;
  if (oCat !== undefined || isPopular) {
    const parts = [`${base}/f`];
    if (oCat !== undefined) parts.push(`o.cat=${oCat}`);
    parts.push(`p.cat=${pCat}`);
    if (isPopular) parts.push("sort=rating/order=desc");
    url = `${parts.join("/")}/`;
  } else {
    url = `${base}/${catPath}/`;
  }
  return url + pageSuffix;
}

const ENEYIDA_P_CAT: Record<Category, string> = { films: "1", series: "2", cartoons: "3", anime: "5" };
const ENEYIDA_PATH: Record<Category, string> = { films: "films", series: "series", cartoons: "cartoon", anime: "anime" };
const ENEYIDA_SORT: Record<CatalogSort, string> = { new: "date", popular: "news_read", rating: "rating" };

/**
 * URL каталогу з фільтрами (модуль DLE-фільтра eneyida, усе комбінується):
 * `/f/o.cat=<жанр>/p.cat=<розділ>/r.year=<рік>;<рік>/sort=<date|news_read|rating>/order=desc/`.
 * Без фільтрів і з типовим сортуванням — звичайний розділ (`/films/`).
 * `null` — жанр, якого eneyida не має.
 */
export function buildEneyidaQueryUrl(baseUrl: string, q: CatalogQuery): string | null {
  const base = baseUrl.replace(/\/+$/, "");
  const sort = sortOf(q);
  const pageSuffix = q.page !== undefined && q.page > 1 ? `page/${q.page}/` : "";
  let oCat: string | undefined;
  if (q.genre !== undefined) {
    if (!Object.hasOwn(GENRE_O_CAT, q.genre)) return null;
    oCat = GENRE_O_CAT[q.genre];
  }
  if (oCat === undefined && q.year === undefined && sort === "new") return `${base}/${ENEYIDA_PATH[q.category]}/${pageSuffix}`;
  const parts = [`${base}/f`];
  if (oCat !== undefined) parts.push(`o.cat=${oCat}`);
  parts.push(`p.cat=${ENEYIDA_P_CAT[q.category]}`);
  if (q.year !== undefined) parts.push(`r.year=${q.year};${q.year}`);
  parts.push(`sort=${ENEYIDA_SORT[sort]}/order=desc`);
  return `${parts.join("/")}/${pageSuffix}`;
}

export function eneyidaDefaultType(category: string): string {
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

function posterFromDoc(doc: Document, base: string): string {
  const usable = (v: string | null): string | undefined => {
    const s = v?.trim();
    return s && !s.startsWith("data:") ? s : undefined;
  };
  for (const img of Array.from(doc.querySelectorAll(FULL_IMG_SEL))) {
    const s = usable(img.getAttribute("src")) ?? usable(img.getAttribute("data-src"));
    if (s !== undefined) return normalizeUrl(s, base);
  }
  const og = doc.querySelector(OG_IMG_SEL)?.getAttribute("content")?.trim();
  return og ? normalizeUrl(og, base) : "";
}

/** Постер зі сторінки тайтлу (UDX використовує для «лікування» постерів в історії). */
export function extractEneyidaPoster(html: string, base: string = ENEYIDA_BASE): string {
  return posterFromDoc(parseHtml(html), base);
}

export interface EneyidaDetailPage {
  title: string;
  description: string;
  poster: string;
  highResPoster?: string;
  imdbRating?: string;
  infoTable: Array<[string, string]>;
  origTitle?: string;
  related: MediaCard[];
  /** URL iframe плеєра Playerjs. */
  playerUrl?: string;
}

/** Сторінка тайтлу → метадані й URL плеєра. */
export function parseEneyidaDetailHtml(
  html: string,
  itemUrl: string,
  base: string = ENEYIDA_BASE,
): EneyidaDetailPage {
  const doc = parseHtml(html);

  const title = textOf(doc.querySelector("h1")).trim() || "Без назви";

  const fullDesc = Array.from(doc.querySelectorAll(FULL_DESC_P_SEL))
    .map((p) => collapseWs(textOf(p)))
    .filter(Boolean)
    .join("\n\n");
  const description =
    fullDesc || (doc.querySelector(META_DESC_SEL)?.getAttribute("content")?.trim() ?? "");

  const poster = posterFromDoc(doc, base);

  const style = doc.querySelector(FULL_BG_SEL)?.getAttribute("style");
  const bgMatch = style != null ? BG_URL_RE.exec(style) : null;
  const highResPoster = bgMatch ? normalizeUrl(bgMatch[1], base) : undefined;

  const imdbEl = doc.querySelector(FULL_IMDB_SEL);
  let imdbRating: string | undefined;
  if (imdbEl) {
    const s = textOf(imdbEl).trim();
    const v = parseRustFloat(s);
    const ok = v !== undefined ? v > 0 : /[0-9]/.test(s);
    if (ok) imdbRating = s;
  }

  const infoTable: Array<[string, string]> = [];
  const subEl = doc.querySelector(FULL_SUBTITLE_SEL);
  let origTitle: string | undefined = subEl ? collapseWs(textOf(subEl)) || undefined : undefined;

  for (const li of Array.from(doc.querySelectorAll(FULL_INFO_LI_SEL))) {
    const span = li.querySelector("span");
    const label = span ? textOf(span).trim().replace(/:+$/, "") : "";
    const fullLi = textOf(li);
    const trimmed = fullLi.trim();
    const prefix = `${label}:`;
    const val = (trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : fullLi).trim();
    if (label && val) {
      if (origTitle === undefined && label.toLowerCase().includes("оригінал")) origTitle = val;
      infoTable.push([label, val]);
    }
  }

  const related = parseEneyidaCards(doc, base, "Фільм")
    .filter((c) => c.url !== itemUrl)
    .slice(0, 12);

  let playerUrl: string | undefined;
  for (const ifr of Array.from(doc.querySelectorAll("iframe[src]"))) {
    const src = ifr.getAttribute("src");
    if (src === null) continue;
    const low = src.toLowerCase();
    if (low.includes("youtube") || low.includes("youtu.be")) continue;
    if (
      low.includes("hdvbua") ||
      low.includes("ashdi") ||
      low.includes("tortuga") ||
      low.includes("/embed/")
    ) {
      playerUrl = normalizeUrl(src, base);
      break;
    }
  }

  return {
    title,
    description,
    poster,
    highResPoster,
    imdbRating,
    infoTable,
    origTitle,
    related,
    playerUrl,
  };
}

/** Збирає DetailsResult зі сторінки тайтлу й (необов'язково) HTML плеєра. */
export function buildEneyidaDetails(
  page: EneyidaDetailPage,
  itemUrl: string,
  playerHtml?: string,
): DetailsResult {
  let translators: Translator[] = [];
  let seasons: SeasonTab[] = [];
  let episodes: EpisodeTab[] = [];
  let initialStreams: StreamData | undefined;
  let streams: Record<string, StreamData> = {};

  if (playerHtml !== undefined) {
    const parsed = parsePlayerjsHtml(playerHtml, "eneyida", "Українська");
    if (parsed) {
      translators = parsed.translators;
      seasons = parsed.seasons;
      episodes = parsed.episodes;
      initialStreams = parsed.defaultStream;
      streams = parsed.streams;
    }
  }

  return {
    details: {
      id: idFromUrl(itemUrl),
      url: itemUrl,
      title: page.title,
      origTitle: page.origTitle,
      poster: page.poster,
      highResPoster: page.highResPoster,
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
    lazy: {},
  };
}

export function eneyidaCardsToSearchItems(cards: MediaCard[]): SearchItem[] {
  return cards.slice(0, 8).map((c) => {
    const item: SearchItem = { title: c.title, entityType: c.entityType, url: c.url };
    const year = YEAR_RE.exec(c.miscInfo)?.[0];
    if (year !== undefined) item.year = year;
    if (c.rating !== undefined) item.rating = c.rating;
    return item;
  });
}

/** Каталог за «сирою» UDX-категорією (включно з `new` для головної). */
export async function fetchEneyidaCatalog(
  category: string,
  genre?: string,
  filter?: string,
  page?: number,
): Promise<MediaCard[]> {
  const url = buildEneyidaCatalogUrl(ENEYIDA_BASE, category, genre, filter, page);
  const html = await getText(url);
  return parseEneyidaCards(html, ENEYIDA_BASE, eneyidaDefaultType(category));
}

async function search(query: string): Promise<MediaCard[]> {
  const html = await postForm(
    `${ENEYIDA_BASE}/index.php?do=search`,
    { do: "search", subaction: "search", story: query.trim() },
    { referer: ENEYIDA_BASE },
  );
  return parseEneyidaCards(html, ENEYIDA_BASE, "Фільм");
}

export const eneyida: Source = {
  id: "eneyida",
  name: "Eneyida",
  baseUrl: ENEYIDA_BASE,

  owns(url: string): boolean {
    return url.includes("eneyida.");
  },

  async catalog(q: CatalogQuery): Promise<MediaCard[]> {
    const url = buildEneyidaQueryUrl(ENEYIDA_BASE, q);
    if (url === null) return [];
    const html = await getText(url, { referer: ENEYIDA_BASE });
    return parseEneyidaCards(html, ENEYIDA_BASE, eneyidaDefaultType(q.category));
  },

  search,

  async autocomplete(query: string): Promise<SearchItem[]> {
    return eneyidaCardsToSearchItems(await search(query));
  },

  async details(url: string): Promise<DetailsResult> {
    const html = await getText(url, { referer: ENEYIDA_BASE });
    const page = parseEneyidaDetailHtml(html, url, ENEYIDA_BASE);
    let playerHtml: string | undefined;
    if (page.playerUrl) {
      try {
        playerHtml = await getText(page.playerUrl, { referer: url });
      } catch {
        // Як у UDX: без плеєра віддаємо метадані без потоків.
      }
    }
    return buildEneyidaDetails(page, url, playerHtml);
  },
};
