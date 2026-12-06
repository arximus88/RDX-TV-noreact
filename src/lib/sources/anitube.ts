/**
 * AniTube (anitube.in.ua, DLE). Порт `src-tauri/src/parser/anitube.rs` з thecapibara/UDX.
 *
 * Плейлист серій приходить з `/engine/ajax/playlists.php` (JSON `{ response: "<html>" }`).
 * Потоки серій — «ліниві» `embed|<url>`; одразу розбирається лише перша серія першої студії.
 */

import { getText, parseHtml, postForm } from "../net/http";
import { parsePlayerjsHtml } from "./playerjs";
import { cleanElementText, collapseWs, DLE_ID_RE, normalizeUrl, textOf, YEAR_RE } from "./scrape-utils";
import { sortOf } from "./genres";
import type {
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

export const ANITUBE_BASE = "https://anitube.in.ua";

const STORY_SEL = "article.story";
const STORY_LINK_SEL = "h2 a";
const STORY_IMG_SEL = ".story_post img, img";
const YEAR_LINK_SEL = 'a[href*="/xfsearch/year/"]';
const RATING_SEL = ".lexington-box";
/** Розмітка блоку зіпсована (незакрита лапка в style), тож беремо текст: «8.5/10 (70)». */
const RATING_RE = /(\d+(?:[.,]\d+)?)\s*\/\s*10\b/;
const DETAIL_TITLE_SEL = "h2[id-mal], .story_c h2, h1";
const DETAIL_DESC_SEL = ".my-text";
const META_DESC_SEL = 'meta[name="description"]';
const OG_IMG_SEL = 'meta[property="og:image"]';
const PLAYLISTS_AJAX_SEL = "#playlists-ajax";
const PLAYLIST_LIST_ITEM_SEL = ".playlists-lists li[data-id]";
const PLAYLIST_VIDEO_ITEM_SEL = ".playlists-videos li[data-file]";

const HASH_RE = /dle_login_hash\s*=\s*['"]([^'"]+)['"]/;
const SEASON_NUM_RE = /(\d+)\s*сезон/;
const NUM_RE = /\d+/;

export interface ParsedAnitubeStudio {
  translatorId: string;
  translatorName: string;
  /** [номер серії, embed URL], за зростанням номера. */
  episodes: Array<[number, string]>;
}

function idFromUrl(url: string): string {
  const m = DLE_ID_RE.exec(url);
  return m ? `at-${m[1]}` : url;
}

function toDoc(html: string | Document): Document {
  return typeof html === "string" ? parseHtml(html) : html;
}

/** Оцінка сайту з блоку `.lexington-box`; 0 — «ще не оцінено». */
function parseAnitubeRating(el: Element): string | undefined {
  const m = RATING_RE.exec(textOf(el.querySelector(RATING_SEL)));
  const n = m ? parseFloat(m[1]!.replace(",", ".")) : NaN;
  return Number.isFinite(n) && n > 0 && n <= 10 ? n.toFixed(1) : undefined;
}

export function parseAnitubeCards(html: string | Document, baseUrl: string = ANITUBE_BASE): MediaCard[] {
  const doc = toDoc(html);
  const out: MediaCard[] = [];
  const seen = new Set<string>();

  for (const el of Array.from(doc.querySelectorAll(STORY_SEL))) {
    const linkEl = el.querySelector(STORY_LINK_SEL);
    if (!linkEl) continue;
    const title = collapseWs(textOf(linkEl));
    if (!title) continue;
    const href = linkEl.getAttribute("href");
    if (href === null) continue;
    const url = normalizeUrl(href, baseUrl);
    const id = idFromUrl(url);
    if (seen.has(id)) continue;
    seen.add(id);

    const usable = (v: string | null): string | undefined => {
      const s = v?.trim();
      return s && !s.includes("spacer.gif") && !s.startsWith("data:") ? s : undefined;
    };
    let poster = "";
    for (const img of Array.from(el.querySelectorAll(STORY_IMG_SEL))) {
      const s = usable(img.getAttribute("data-src")) ?? usable(img.getAttribute("src"));
      if (s !== undefined) {
        poster = normalizeUrl(s, baseUrl);
        break;
      }
    }

    const yearText = textOf(el.querySelector(YEAR_LINK_SEL)).trim();
    const miscInfo = YEAR_RE.test(yearText) ? yearText : "";

    const card: MediaCard = {
      id,
      url,
      title,
      poster,
      entityType: "Аніме",
      miscInfo,
      altUrls: [],
      source: "anitube",
    };
    const rating = parseAnitubeRating(el);
    if (rating !== undefined) card.rating = rating;
    out.push(card);
  }
  return out;
}

const ANITUBE_GENRES: Partial<Record<string, string>> = {
  action: "action",
  comedy: "comedy",
  drama: "drama",
  romance: "romance",
  melodrama: "romance",
  fantasy: "fantasy",
  fiction: "fantaskyka",
  isekai: "isekai",
  adventures: "prigodi",
  detective: "detective",
  horror: "horror",
  thriller: "triller",
  sport: "sport",
  mecha: "mecha",
  school: "school-life",
  supernatural: "supernatural",
  slice: "routine",
  shounen: "shounen",
  mystic: "mystic",
  historical: "story",
  military: "war",
  musical: "music",
};

/**
 * URL каталогу з фільтрами: жанр — `/anime/<slug>/`, рік — `/xfsearch/year/<рік>/`.
 * Разом вони не комбінуються, сортування сайт через URL не дає → `null` (пропуск).
 */
export function buildAnitubeQueryUrl(baseUrl: string, q: CatalogQuery): string | null {
  if (q.category !== "anime" || sortOf(q) !== "new") return null;
  if (q.genre !== undefined && q.year !== undefined) return null;
  const base = baseUrl.replace(/\/+$/, "");
  let path = "/anime/";
  if (q.genre !== undefined) {
    const slug = ANITUBE_GENRES[q.genre];
    if (slug === undefined) return null;
    path = `/anime/${slug}/`;
  } else if (q.year !== undefined) {
    path = `/xfsearch/year/${q.year}/`;
  }
  return `${base}${path}${q.page !== undefined && q.page > 1 ? `page/${q.page}/` : ""}`;
}

export function buildAnitubeCatalogUrl(baseUrl: string, page?: number): string {
  let url = `${baseUrl.replace(/\/+$/, "")}/anime/`;
  if (page !== undefined && page > 1) url += `page/${page}/`;
  return url;
}

function playerPriority(url: string): number {
  const low = url.toLowerCase();
  if (low.includes("ashdi.vip")) return 0;
  if (low.includes("hdvbua") || low.includes("tortuga") || low.includes("zetvideo")) return 1;
  return 9;
}

/** HTML-фрагмент з `playlists.php` → студії озвучення/субтитрів (спершу озвучення). */
export function parseAnitubePlaylistsHtml(respHtml: string): ParsedAnitubeStudio[] {
  const doc = parseHtml(respHtml);
  const labels = new Map<string, string>();
  for (const li of Array.from(doc.querySelectorAll(PLAYLIST_LIST_ITEM_SEL))) {
    const id = li.getAttribute("data-id");
    if (id === null) continue;
    const text = collapseWs(textOf(li));
    if (text) labels.set(id.trim(), text);
  }

  // (kind: 0 = озвучення, 1 = субтитри; studioKey) → назва; порядок як у BTreeMap.
  const studioMeta = new Map<string, { kind: number; key: string; name: string }>();
  // `${studioKey}|${ep}` → найкращий (пріоритет, url)
  const epBest = new Map<string, { studio: string; ep: number; prio: number; url: string }>();

  Array.from(doc.querySelectorAll(PLAYLIST_VIDEO_ITEM_SEL)).forEach((li, seq) => {
    const fileRaw = li.getAttribute("data-file");
    if (fileRaw === null) return;
    const fileUrl = normalizeUrl(fileRaw, ANITUBE_BASE);
    const prio = playerPriority(fileUrl);
    // Сторонні не-Playerjs дзеркала (fenixplay / moon тощо) пропускаємо.
    if (prio === 9) return;

    const dataId = (li.getAttribute("data-id") ?? "0_1_0").trim();
    const parts = dataId.split("_");
    const categoryId = parts.length >= 2 ? `${parts[0]}_${parts[1]}` : "0_1";
    const studioKey = parts.length >= 3 ? `${parts[0]}_${parts[1]}_${parts[2]}` : categoryId;

    const catLabel = (labels.get(categoryId) ?? "").toLowerCase();
    const isSub = catLabel.includes("субтитр");
    const kind = isSub ? 1 : 0;

    const baseStudio = labels.get(studioKey) ?? "Українська";
    const displayName =
      isSub && !baseStudio.toLowerCase().includes("субтитр") ? `${baseStudio} (Субтитри)` : baseStudio;
    const metaKey = `${kind}|${studioKey}`;
    if (!studioMeta.has(metaKey)) studioMeta.set(metaKey, { kind, key: studioKey, name: displayName });

    const epMatch = NUM_RE.exec(textOf(li));
    const parsedEp = epMatch ? Number(epMatch[0]) : Number.NaN;
    const epNum = Number.isSafeInteger(parsedEp) && parsedEp <= 2147483647 ? parsedEp : seq + 1;

    const bestKey = `${studioKey}|${epNum}`;
    const cur = epBest.get(bestKey);
    if (!cur) epBest.set(bestKey, { studio: studioKey, ep: epNum, prio, url: fileUrl });
    else if (prio < cur.prio) epBest.set(bestKey, { studio: studioKey, ep: epNum, prio, url: fileUrl });
  });

  const ordered = Array.from(studioMeta.values()).sort((a, b) =>
    a.kind !== b.kind ? a.kind - b.kind : a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  );

  const studios: ParsedAnitubeStudio[] = [];
  ordered.forEach((meta, idx) => {
    const eps: Array<[number, string]> = Array.from(epBest.values())
      .filter((v) => v.studio === meta.key)
      .map((v): [number, string] => [v.ep, v.url])
      .sort((a, b) => a[0] - b[0]);
    if (eps.length > 0) {
      // Як у UDX: індекс береться з позиції в BTreeMap, тож порожні студії лишають «дірку».
      studios.push({ translatorId: `anitube:${idx}`, translatorName: meta.name, episodes: eps });
    }
  });
  return studios;
}

export interface AnitubeDetailPage {
  title: string;
  description: string;
  poster: string;
  newsId: string;
  loginHash: string;
  infoTable: Array<[string, string]>;
  related: MediaCard[];
}

export function parseAnitubeDetailHtml(
  html: string,
  itemUrl: string,
  base: string = ANITUBE_BASE,
): AnitubeDetailPage {
  const doc = parseHtml(html);

  let title = "Без назви";
  const titleEl = doc.querySelector(DETAIL_TITLE_SEL);
  if (titleEl) {
    // Лише прямі текстові вузли: у h2 буває вкладений <ul> модерації.
    const direct = Array.from(titleEl.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.nodeValue ?? "")
      .join(" ");
    const cleaned = collapseWs(direct) || collapseWs(textOf(titleEl));
    if (cleaned) title = cleaned;
  }

  let poster = "";
  const og = doc.querySelector(OG_IMG_SEL)?.getAttribute("content");
  if (og != null) {
    poster = normalizeUrl(og, base);
  } else {
    for (const img of Array.from(doc.querySelectorAll(STORY_IMG_SEL))) {
      const s = img.getAttribute("data-src") ?? img.getAttribute("src");
      if (s !== null && !s.includes("spacer.gif") && !s.startsWith("data:")) {
        poster = normalizeUrl(s, base);
        break;
      }
    }
  }

  const descEl = doc.querySelector(DETAIL_DESC_SEL);
  const description =
    (descEl ? cleanElementText(descEl) : "") ||
    (doc.querySelector(META_DESC_SEL)?.getAttribute("content")?.trim() ?? "");

  const newsId =
    doc.querySelector(PLAYLISTS_AJAX_SEL)?.getAttribute("data-news_id") ?? DLE_ID_RE.exec(itemUrl)?.[1] ?? "";

  const loginHash = HASH_RE.exec(html)?.[1] ?? "";

  const infoTable: Array<[string, string]> = [];
  const yearEl = doc.querySelector(YEAR_LINK_SEL);
  if (yearEl) {
    const yr = textOf(yearEl).trim();
    if (yr) infoTable.push(["Рік", yr]);
  }

  const related = parseAnitubeCards(doc, base)
    .filter((c) => c.url !== itemUrl)
    .slice(0, 12);

  return { title, description, poster, newsId, loginHash, infoTable, related };
}

export function buildAnitubePlaylistsUrl(newsId: string, loginHash: string, base: string = ANITUBE_BASE): string {
  const url = `${base}/engine/ajax/playlists.php?news_id=${newsId}&xfield=playlist`;
  return loginHash ? `${url}&user_hash=${encodeURIComponent(loginHash)}` : url;
}

/** JSON-відповідь `playlists.php` → HTML-фрагмент (`response`), або undefined. */
export function extractPlaylistsResponse(text: string): string | undefined {
  try {
    const json: unknown = JSON.parse(text);
    if (json && typeof json === "object" && !Array.isArray(json)) {
      const r = (json as Record<string, unknown>).response;
      if (typeof r === "string") return r;
    }
  } catch {
    // не JSON
  }
  return undefined;
}

export function anitubeSeasonNum(title: string): number {
  const m = SEASON_NUM_RE.exec(title);
  const n = m ? Number(m[1]) : Number.NaN;
  return Number.isSafeInteger(n) && n <= 2147483647 ? n : 1;
}

export interface AnitubeDetailsPlan {
  result: DetailsResult;
  /** Перша серія першої студії: її потік треба розв'язати одразу (initialStreams). */
  initial?: { key: string; embedUrl: string };
}

/** Збирає DetailsResult без мережі (крім розв'язання першого потоку). */
export function buildAnitubeDetails(
  page: AnitubeDetailPage,
  itemUrl: string,
  studios: ParsedAnitubeStudio[] | undefined,
): AnitubeDetailsPlan {
  const seasonNum = anitubeSeasonNum(page.title);
  const translators: Translator[] = [];
  const seasons: SeasonTab[] = [];
  const episodes: EpisodeTab[] = [];
  const lazy: Record<string, string> = {};
  let initial: AnitubeDetailsPlan["initial"];

  if (studios) {
    const isMultiEpisode = studios.some((s) => s.episodes.length > 1);
    if (isMultiEpisode) seasons.push({ id: String(seasonNum), title: `${seasonNum} сезон` });

    studios.forEach((studio, idx) => {
      translators.push({
        id: studio.translatorId,
        name: studio.translatorName,
        language: "uk",
        isActive: idx === 0,
        isPremium: false,
      });
      studio.episodes.forEach(([epNum, embedUrl], epIdx) => {
        if (idx === 0 && isMultiEpisode) {
          episodes.push({ seasonId: String(seasonNum), episodeId: String(epNum), title: `Серія ${epNum}` });
        }
        const key = `${studio.translatorId}|${seasonNum}|${epNum}`;
        lazy[key] = `embed|${embedUrl}`;
        if (idx === 0 && epIdx === 0) initial = { key, embedUrl };
      });
    });
  }

  return {
    result: {
      details: {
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
      },
      streams: {},
      lazy,
    },
    initial,
  };
}

export function anitubeCardsToSearchItems(cards: MediaCard[]): SearchItem[] {
  return cards.slice(0, 8).map((c) => {
    const item: SearchItem = { title: c.title, entityType: c.entityType, url: c.url };
    const year = YEAR_RE.exec(c.miscInfo)?.[0];
    if (year !== undefined) item.year = year;
    if (c.rating !== undefined) item.rating = c.rating;
    return item;
  });
}

async function resolveEmbedUrl(embedUrl: string, referer: string): Promise<StreamData> {
  const pHtml = await getText(embedUrl, { referer });
  const stream = parsePlayerjsHtml(pHtml, "anitube", "Українська")?.defaultStream;
  if (!stream) throw new Error("Не вдалося отримати відеопотік з плеєра AniTube");
  return stream;
}

async function search(query: string): Promise<MediaCard[]> {
  const html = await postForm(
    `${ANITUBE_BASE}/index.php?do=search`,
    { do: "search", subaction: "search", story: query.trim() },
    { referer: ANITUBE_BASE },
  );
  return parseAnitubeCards(html, ANITUBE_BASE);
}

export async function fetchAnitubeCatalog(page?: number): Promise<MediaCard[]> {
  const html = await getText(buildAnitubeCatalogUrl(ANITUBE_BASE, page), { referer: ANITUBE_BASE });
  return parseAnitubeCards(html, ANITUBE_BASE);
}

async function details(itemUrl: string): Promise<DetailsResult> {
  const html = await getText(itemUrl, { referer: ANITUBE_BASE });
  const page = parseAnitubeDetailHtml(html, itemUrl, ANITUBE_BASE);

  let studios: ParsedAnitubeStudio[] | undefined;
  if (page.newsId) {
    try {
      const text = await getText(buildAnitubePlaylistsUrl(page.newsId, page.loginHash), {
        referer: itemUrl,
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      const frag = extractPlaylistsResponse(text);
      if (frag !== undefined) studios = parseAnitubePlaylistsHtml(frag);
    } catch {
      // Як у UDX: без плейлиста — лише метадані.
    }
  }

  const { result, initial } = buildAnitubeDetails(page, itemUrl, studios);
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

export const anitube: Source = {
  id: "anitube",
  name: "AniTube",
  baseUrl: ANITUBE_BASE,

  owns(url: string): boolean {
    return url.includes("anitube.in.ua");
  },

  /** AniTube має лише аніме; в UDX підключається тільки для категорії аніме. */
  async catalog(q: CatalogQuery): Promise<MediaCard[]> {
    const url = buildAnitubeQueryUrl(ANITUBE_BASE, q);
    if (url === null) return [];
    return parseAnitubeCards(await getText(url, { referer: ANITUBE_BASE }), ANITUBE_BASE);
  },

  search,

  async autocomplete(query: string): Promise<SearchItem[]> {
    return anitubeCardsToSearchItems(await search(query));
  },

  details,

  resolveLazy(payload: string, refererUrl: string): Promise<StreamData> {
    if (payload.startsWith("embed|")) return resolveEmbedUrl(payload.slice("embed|".length), refererUrl);
    return Promise.reject(new Error("Невідомий формат потоку"));
  },
};
