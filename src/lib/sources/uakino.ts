/**
 * UAKino (uakino.best, DLE). Власне джерело, у UDX його немає.
 *
 * - Каталог: `/filmy/`, `/seriesss/`, `/cartoon/`, `/animeukr/` + `page/N/`.
 * - Пошук: SEO-адреса модуля LazyDev `/search/<запит>/` (GET). Звичайна DLE-форма
 *   (`do=search`, і GET, і POST) та AJAX `engine/lazydev/dle_search/ajax.php` віддають
 *   Cloudflare-челендж «Just a moment», а `/search/…/` — звичайну сторінку з картками.
 * - Серії й озвучення — з `/engine/ajax/playlists.php` (як AniTube); у фільмів без плейлиста
 *   плеєр стоїть на сторінці `<iframe id="pre-ashdivip">`. Потоки — «ліниві» `embed|<url>` (ashdi.vip).
 * - Кожен сезон — окрема новина («Однокласники 1 сезон»), номер сезону береться з назви.
 *
 * Cloudflare сайту відбиває HTTP/1.1-клієнтів (Node.js, Bun, curl --http1.1) і пропускає
 * HTTP/2 з браузера, тому запити до uakino.best ідуть з `direct: true` — повз проксі на ТВ.
 * Referer не потрібен, для `playlists.php` обов'язковий `X-Requested-With`.
 */

import { sortOf } from "./genres";
import { getText, parseHtml } from "../net/http";
import { parsePlayerjsHtml } from "./playerjs";
import { cleanElementText, collapseWs, DLE_ID_RE, normalizeUrl, textOf, YEAR_RE } from "./scrape-utils";
import type {
  Category,
  CatalogQuery,
  DetailsResult,
  EntityType,
  EpisodeTab,
  MediaCard,
  SearchItem,
  SeasonTab,
  Source,
  StreamData,
  Translator,
} from "./types";

export const UAKINO_BASE = "https://uakino.best";

const CATEGORY_PATHS: Record<Category, string> = {
  films: "/filmy/",
  series: "/seriesss/",
  cartoons: "/cartoon/",
  anime: "/animeukr/",
};

/** Заголовки, як у браузера: без них сторінки тайтлів можуть віддати челендж Cloudflare. */
const HTML_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "uk-UA,uk;q=0.9",
};

const CARD_SEL = ".movie-item.short-item";
const CARD_LINK_SEL = "a.movie-title, .movie-img a[href]";
const CARD_TITLE_SEL = ".deck-title";
const CARD_IMG_SEL = "img.uk-cls-card-poster, .movie-img img";
const CARD_SEASON_SEL = ".full-season";
const CARD_ROW_SEL = ".movie-desk-item";
const DETAIL_TITLE_SEL = "h1 .solototle, h1";
const DETAIL_ORIG_SEL = ".origintitle";
const DETAIL_DESC_SEL = '.full-text[itemprop="description"]';
const DETAIL_POSTER_SEL = ".film-poster img";
const DETAIL_INFO_SEL = ".film-info .fi-item-s, .film-info .fi-item";
const META_DESC_SEL = 'meta[name="description"]';
const OG_IMG_SEL = 'meta[property="og:image"]';
const PLAYLISTS_AJAX_SEL = ".playlists-ajax[data-news_id]";
const RELATED_SEL = ".related-item a.rel-movie";
const PLAYLIST_LIST_ITEM_SEL = ".playlists-lists li[data-id]";
const PLAYLIST_VIDEO_ITEM_SEL = ".playlists-videos li[data-file]";

const SEASON_NUM_RE = /(\d+)\s*сезон/i;
/** Slug сезону в URL: `…-odnoklasnyky-1-sezon.html`. */
const SEASON_SLUG_RE = /-\d+-sezon\.html$/;
const NUM_RE = /\d+/;
/** «Новий Канал (1-19)» → «Новий Канал». */
const COUNT_SUFFIX_RE = /\s*\(\d+(?:\s*-\s*\d+)?\)\s*$/;
const EPISODE_TEXT_RE = /сері|episode/i;
const SUBS_RE = /субтитр/i;
const PLAYER_HOST_RE = /ashdi\.vip|hdvbua|tortuga|zetvideo/i;
const RELATED_ALT_RE = /^\s*постер\s+(.+?)\s+онлайн(?:\s+в\s+HD)?\s*$/i;

const DEFAULT_VOICE = "Українська";

export interface ParsedUakinoVoice {
  name: string;
  /** [номер серії, embed URL], за зростанням номера. */
  episodes: Array<[number, string]>;
}

export interface ParsedUakinoPlaylist {
  /** "series" — є вкладки озвучень і серії; "film" — кожен пункт плейлиста є окремим озвученням. */
  kind: "series" | "film";
  voices: ParsedUakinoVoice[];
}

export interface UakinoDetailPage {
  title: string;
  origTitle?: string;
  description: string;
  poster: string;
  imdbRating?: string;
  /** Порожній, якщо на сторінці нема блоку плейлиста. */
  newsId: string;
  /** Плеєр прямо на сторінці (фільми без плейлиста). */
  iframeUrl?: string;
  /** «Мова озвучення» зі сторінки — назва озвучення для iframe-плеєра. */
  voiceName?: string;
  infoTable: Array<[string, string]>;
  related: MediaCard[];
}

function idFromUrl(url: string): string {
  const m = DLE_ID_RE.exec(url);
  return m ? `uak-${m[1]}` : url;
}

function toDoc(html: string | Document): Document {
  return typeof html === "string" ? parseHtml(html) : html;
}

/** Тип тайтлу за розділом в URL. */
export function uakinoEntityType(url: string, hasSeasonInfo = false): EntityType {
  const low = url.toLowerCase();
  if (low.includes("/animeukr/")) return "Аніме";
  if (low.includes("/cartoon/")) return low.includes("/cartoonseries/") || hasSeasonInfo ? "Мультсеріал" : "Мультфільм";
  if (low.includes("/seriesss/")) return "Серіал";
  return hasSeasonInfo ? "Серіал" : "Фільм";
}

function usableSrc(v: string | null): string | undefined {
  const s = v?.trim();
  return s && !s.includes("spacer.gif") && !s.startsWith("data:") ? s : undefined;
}

export function parseUakinoCards(html: string | Document, baseUrl: string = UAKINO_BASE): MediaCard[] {
  const doc = toDoc(html);
  const out: MediaCard[] = [];
  const seen = new Set<string>();

  for (const el of Array.from(doc.querySelectorAll(CARD_SEL))) {
    const href = el.querySelector(CARD_LINK_SEL)?.getAttribute("href");
    if (href == null) continue;
    const url = normalizeUrl(href, baseUrl);
    if (!DLE_ID_RE.test(url)) continue;
    const id = idFromUrl(url);
    if (seen.has(id)) continue;

    // `.deck-title` містить сезон («Однокласники 1 сезон»), `.movie-title` — лише назву.
    const title = collapseWs(textOf(el.querySelector(CARD_TITLE_SEL))) || collapseWs(textOf(el.querySelector("a.movie-title")));
    if (!title) continue;
    seen.add(id);

    let poster = "";
    for (const img of Array.from(el.querySelectorAll(CARD_IMG_SEL))) {
      const s = usableSrc(img.getAttribute("data-src")) ?? usableSrc(img.getAttribute("src"));
      if (s !== undefined) {
        poster = normalizeUrl(s, baseUrl);
        break;
      }
    }

    let year = "";
    let rating: string | undefined;
    for (const row of Array.from(el.querySelectorAll(CARD_ROW_SEL))) {
      const label = collapseWs(textOf(row.querySelector(".fi-label"))).toLowerCase();
      const value = collapseWs(textOf(row.querySelector(".deck-value")));
      if (label.startsWith("рік")) year = YEAR_RE.exec(value)?.[0] ?? "";
      else if (label.startsWith("imdb") && /^\d+(?:\.\d+)?$/.test(value) && Number(value) > 0) rating = value;
    }

    const seriesInfo = collapseWs(textOf(el.querySelector(CARD_SEASON_SEL))) || undefined;
    const card: MediaCard = {
      id,
      url,
      title,
      poster,
      entityType: uakinoEntityType(url, seriesInfo !== undefined),
      miscInfo: year,
      altUrls: [],
      source: "uakino",
    };
    if (seriesInfo !== undefined) card.seriesInfo = seriesInfo;
    if (rating !== undefined) card.rating = rating;
    out.push(card);
  }
  return out;
}

export function buildUakinoCatalogUrl(category: Category, page?: number, baseUrl: string = UAKINO_BASE): string {
  let url = `${baseUrl.replace(/\/+$/, "")}${CATEGORY_PATHS[category]}`;
  if (page !== undefined && page > 1) url += `page/${page}/`;
  return url;
}

export function buildUakinoSearchUrl(query: string, baseUrl: string = UAKINO_BASE): string {
  return `${baseUrl.replace(/\/+$/, "")}/search/${encodeURIComponent(query.trim())}/`;
}

export function buildUakinoPlaylistsUrl(newsId: string, baseUrl: string = UAKINO_BASE): string {
  return `${baseUrl.replace(/\/+$/, "")}/engine/ajax/playlists.php?news_id=${newsId}&xfield=playlist`;
}

function cleanVoiceName(raw: string): string {
  return collapseWs(raw).replace(COUNT_SUFFIX_RE, "").trim();
}

/** HTML-фрагмент з `playlists.php` → озвучення (спершу озвучення, потім субтитри) і їхні серії. */
export function parseUakinoPlaylistsHtml(respHtml: string): ParsedUakinoPlaylist {
  const doc = parseHtml(respHtml);
  const labels = new Map<string, string>();
  for (const li of Array.from(doc.querySelectorAll(PLAYLIST_LIST_ITEM_SEL))) {
    const id = li.getAttribute("data-id")?.trim();
    const name = cleanVoiceName(textOf(li));
    if (id && name) labels.set(id, name);
  }

  const items = Array.from(doc.querySelectorAll(PLAYLIST_VIDEO_ITEM_SEL))
    .map((li) => ({
      url: normalizeUrl(li.getAttribute("data-file") ?? "", UAKINO_BASE),
      group: (li.getAttribute("data-id") ?? "0").trim(),
      voice: collapseWs(li.getAttribute("data-voice") ?? ""),
      text: collapseWs(textOf(li)),
    }))
    // Лише плеєри на Playerjs, які вміє розбирати playerjs.ts.
    .filter((it) => PLAYER_HOST_RE.test(it.url));

  // Без вкладок озвучень і без «Серія N» — фільм: кожен пункт є окремим озвученням.
  const kind: ParsedUakinoPlaylist["kind"] =
    labels.size > 0 || items.some((it) => EPISODE_TEXT_RE.test(it.text)) ? "series" : "film";

  const voices: ParsedUakinoVoice[] = [];
  if (kind === "film") {
    const seen = new Set<string>();
    for (const it of items) {
      if (seen.has(it.url)) continue;
      seen.add(it.url);
      voices.push({ name: it.voice || it.text || DEFAULT_VOICE, episodes: [[1, it.url]] });
    }
  } else {
    const groups = new Map<string, { name: string; eps: Map<number, string> }>();
    for (const it of items) {
      let g = groups.get(it.group);
      if (!g) {
        g = { name: labels.get(it.group) ?? (it.voice || DEFAULT_VOICE), eps: new Map() };
        groups.set(it.group, g);
      }
      const m = NUM_RE.exec(it.text);
      const parsed = m ? Number(m[0]) : Number.NaN;
      const ep = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : g.eps.size + 1;
      if (!g.eps.has(ep)) g.eps.set(ep, it.url);
    }
    for (const g of groups.values()) {
      const episodes = Array.from(g.eps.entries()).sort((a, b) => a[0] - b[0]);
      if (episodes.length) voices.push({ name: g.name, episodes });
    }
  }

  // Стабільне сортування: озвучення перед субтитрами (порядок сайту всередині групи зберігається).
  const isSub = (v: ParsedUakinoVoice) => (SUBS_RE.test(v.name) ? 1 : 0);
  voices.sort((a, b) => isSub(a) - isSub(b));
  return { kind, voices };
}

/** JSON-відповідь `playlists.php` → HTML-фрагмент (`response`), або undefined (`{"success":false}`, челендж). */
export function extractUakinoPlaylistsResponse(text: string): string | undefined {
  try {
    const json: unknown = JSON.parse(text);
    if (json && typeof json === "object" && !Array.isArray(json)) {
      const o = json as Record<string, unknown>;
      if (o.success !== false && typeof o.response === "string") return o.response;
    }
  } catch {
    // не JSON
  }
  return undefined;
}

function parseRelated(doc: Document, baseUrl: string, itemUrl: string): MediaCard[] {
  const out: MediaCard[] = [];
  const seen = new Set<string>();
  for (const a of Array.from(doc.querySelectorAll(RELATED_SEL))) {
    const href = a.getAttribute("href");
    if (href === null) continue;
    const url = normalizeUrl(href, baseUrl);
    if (url === itemUrl || !DLE_ID_RE.test(url) || seen.has(url)) continue;
    const img = a.querySelector("img");
    // `.full-movie-title` обрізаний («Маканай: Куховарство в»), повна назва — в alt постера.
    const alt = RELATED_ALT_RE.exec(img?.getAttribute("alt") ?? "")?.[1];
    const title = collapseWs(alt ?? textOf(a.querySelector(".full-movie-title")));
    if (!title) continue;
    seen.add(url);
    const src = usableSrc(img?.getAttribute("data-src") ?? null) ?? usableSrc(img?.getAttribute("src") ?? null);
    out.push({
      id: idFromUrl(url),
      url,
      title,
      poster: src ? normalizeUrl(src, baseUrl) : "",
      entityType: uakinoEntityType(url, SEASON_SLUG_RE.test(url)),
      miscInfo: "",
      altUrls: [],
      source: "uakino",
    });
  }
  return out.slice(0, 12);
}

export function parseUakinoDetailHtml(html: string, itemUrl: string, baseUrl: string = UAKINO_BASE): UakinoDetailPage {
  const doc = parseHtml(html);

  const title = collapseWs(textOf(doc.querySelector(DETAIL_TITLE_SEL))) || "Без назви";
  const origTitle = collapseWs(textOf(doc.querySelector(DETAIL_ORIG_SEL))) || undefined;

  let poster = "";
  const og = usableSrc(doc.querySelector(OG_IMG_SEL)?.getAttribute("content") ?? null);
  if (og !== undefined) poster = normalizeUrl(og, baseUrl);
  else {
    const s = usableSrc(doc.querySelector(DETAIL_POSTER_SEL)?.getAttribute("src") ?? null);
    if (s !== undefined) poster = normalizeUrl(s, baseUrl);
  }

  const descEl = doc.querySelector(DETAIL_DESC_SEL);
  const description =
    (descEl ? cleanElementText(descEl) : "") ||
    (doc.querySelector(META_DESC_SEL)?.getAttribute("content")?.trim() ?? "");

  const infoTable: Array<[string, string]> = [];
  let imdbRating: string | undefined;
  let voiceName: string | undefined;
  for (const row of Array.from(doc.querySelectorAll(DETAIL_INFO_SEL))) {
    const labelEl = row.querySelector(".fi-label");
    const value = collapseWs(textOf(row.querySelector(".fi-desc")).replace(/\s+,/g, ","));
    if (!labelEl || !value) continue;
    let label = collapseWs(textOf(labelEl)).replace(/:\s*$/, "");
    if (!label && labelEl.querySelector('img[src*="imdb"]')) label = "IMDb";
    if (!label || label.toLowerCase().startsWith("доступно")) continue;
    if (label === "IMDb") {
      const r = /^\d+(?:\.\d+)?/.exec(value)?.[0];
      if (r !== undefined && Number(r) > 0) imdbRating = r;
    }
    if (label.toLowerCase().startsWith("мова озвучення")) voiceName = value;
    infoTable.push([label, value]);
  }

  const newsId = doc.querySelector(PLAYLISTS_AJAX_SEL)?.getAttribute("data-news_id")?.trim() ?? "";

  let iframeUrl: string | undefined;
  for (const f of Array.from(doc.querySelectorAll("iframe[src]"))) {
    const src = normalizeUrl(f.getAttribute("src") ?? "", baseUrl);
    if (PLAYER_HOST_RE.test(src)) {
      iframeUrl = src;
      break;
    }
  }

  const page: UakinoDetailPage = {
    title,
    description,
    poster,
    newsId,
    infoTable,
    related: parseRelated(doc, baseUrl, itemUrl),
  };
  if (origTitle !== undefined) page.origTitle = origTitle;
  if (imdbRating !== undefined) page.imdbRating = imdbRating;
  if (iframeUrl !== undefined) page.iframeUrl = iframeUrl;
  if (voiceName !== undefined) page.voiceName = voiceName;
  return page;
}

export function uakinoSeasonNum(title: string): number {
  const m = SEASON_NUM_RE.exec(title);
  const n = m ? Number(m[1]) : Number.NaN;
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : 1;
}

export interface UakinoDetailsPlan {
  result: DetailsResult;
  /** Перша серія першого озвучення: її потік розв'язується одразу (initialStreams). */
  initial?: { key: string; embedUrl: string };
}

/** Збирає DetailsResult без мережі (крім розв'язання першого потоку). */
export function buildUakinoDetails(
  page: UakinoDetailPage,
  itemUrl: string,
  playlist: ParsedUakinoPlaylist | undefined,
): UakinoDetailsPlan {
  const translators: Translator[] = [];
  const seasons: SeasonTab[] = [];
  const episodes: EpisodeTab[] = [];
  const lazy: Record<string, string> = {};
  let initial: UakinoDetailsPlan["initial"];

  const voices: ParsedUakinoVoice[] =
    playlist && playlist.voices.length
      ? playlist.voices
      : page.iframeUrl
        ? [{ name: page.voiceName || DEFAULT_VOICE, episodes: [[1, page.iframeUrl]] }]
        : [];
  const isSeries = playlist?.kind === "series" && playlist.voices.length > 0;
  const seasonNum = isSeries ? uakinoSeasonNum(page.title) : 1;

  if (isSeries) {
    seasons.push({ id: String(seasonNum), title: `${seasonNum} сезон` });
    // Серії — об'єднання по всіх озвученнях: у субтитрів їх часто більше, ніж в озвучки.
    const nums = new Set<number>();
    for (const v of voices) for (const [n] of v.episodes) nums.add(n);
    for (const n of Array.from(nums).sort((a, b) => a - b)) {
      episodes.push({ seasonId: String(seasonNum), episodeId: String(n), title: `Серія ${n}` });
    }
  }

  voices.forEach((voice, idx) => {
    const tid = `uakino:${idx}`;
    translators.push({ id: tid, name: voice.name, language: "uk", isActive: idx === 0, isPremium: false });
    voice.episodes.forEach(([epNum, embedUrl], epIdx) => {
      const key = isSeries ? `${tid}|${seasonNum}|${epNum}` : `${tid}|1|1`;
      lazy[key] = `embed|${embedUrl}`;
      if (idx === 0 && epIdx === 0) initial = { key, embedUrl };
    });
  });

  const details: DetailsResult["details"] = {
    id: idFromUrl(itemUrl),
    url: itemUrl,
    title: page.title,
    poster: page.poster,
    description: page.description,
    infoTable: page.infoTable,
    translators,
    seasons,
    episodes,
    related: page.related,
  };
  if (page.origTitle !== undefined) details.origTitle = page.origTitle;
  if (page.imdbRating !== undefined) details.imdbRating = page.imdbRating;

  return { result: { details, streams: {}, lazy }, initial };
}

export function uakinoCardsToSearchItems(cards: MediaCard[]): SearchItem[] {
  return cards.slice(0, 8).map((c) => {
    const item: SearchItem = { title: c.title, entityType: c.entityType, url: c.url };
    const year = YEAR_RE.exec(c.miscInfo)?.[0];
    if (year !== undefined) item.year = year;
    if (c.rating !== undefined) item.rating = c.rating;
    return item;
  });
}

function fetchPage(url: string): Promise<string> {
  return getText(url, { referer: UAKINO_BASE, headers: HTML_HEADERS, direct: true });
}

async function resolveEmbedUrl(embedUrl: string, referer: string): Promise<StreamData> {
  const pHtml = await getText(embedUrl, { referer });
  const stream = parsePlayerjsHtml(pHtml, "uakino", DEFAULT_VOICE)?.defaultStream;
  if (!stream) throw new Error("Не вдалося отримати відеопотік з плеєра UAKino");
  return stream;
}

async function search(query: string): Promise<MediaCard[]> {
  if (!query.trim()) return [];
  return parseUakinoCards(await fetchPage(buildUakinoSearchUrl(query)), UAKINO_BASE);
}

async function details(itemUrl: string): Promise<DetailsResult> {
  const html = await fetchPage(itemUrl);
  const page = parseUakinoDetailHtml(html, itemUrl, UAKINO_BASE);

  let playlist: ParsedUakinoPlaylist | undefined;
  if (page.newsId) {
    try {
      const text = await getText(buildUakinoPlaylistsUrl(page.newsId), {
        referer: itemUrl,
        headers: { "X-Requested-With": "XMLHttpRequest" },
        direct: true,
      });
      const frag = extractUakinoPlaylistsResponse(text);
      if (frag !== undefined) playlist = parseUakinoPlaylistsHtml(frag);
    } catch {
      // Без плейлиста — лишається iframe-плеєр (якщо є) або самі метадані.
    }
  }

  const { result, initial } = buildUakinoDetails(page, itemUrl, playlist);
  if (initial) {
    try {
      const stream = await resolveEmbedUrl(initial.embedUrl, itemUrl);
      result.details.initialStreams = stream;
      result.streams[initial.key] = stream;
    } catch {
      // перший потік не розв'язався — лишається лінивим
    }
  }
  return result;
}

export const uakino: Source = {
  id: "uakino",
  name: "UAKino",
  baseUrl: UAKINO_BASE,

  owns(url: string): boolean {
    return url.includes("uakino.best");
  },

  /** Жанрові фільтри не підтримуються: з жанром повертаємо [], щоб не змішувати нефільтроване. */
  async catalog(q: CatalogQuery): Promise<MediaCard[]> {
    // Фільтрів (жанр/рік/сортування) UAKino-каталог поки не вміє — не підмішуємо нефільтровані картки.
    if (q.genre !== undefined || q.year !== undefined || sortOf(q) !== "new") return [];
    return parseUakinoCards(await fetchPage(buildUakinoCatalogUrl(q.category, q.page)), UAKINO_BASE);
  },

  search,

  async autocomplete(query: string): Promise<SearchItem[]> {
    return uakinoCardsToSearchItems(await search(query));
  },

  details,

  resolveLazy(payload: string, refererUrl: string): Promise<StreamData> {
    if (payload.startsWith("embed|")) return resolveEmbedUrl(payload.slice("embed|".length), refererUrl);
    return Promise.reject(new Error("Невідомий формат потоку"));
  },
};
