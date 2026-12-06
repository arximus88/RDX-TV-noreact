/**
 * TMDB (themoviedb.org) — допоміжне джерело метаданих: підказки назв для виправлення опечаток
 * у пошуку й пошук тайтлу (id, фон) за назвою.
 *
 * Порт `packages/tv-core/src/tmdb.ts` з thecapibara/KFDX (GPL-3.0). Відмінності:
 * - ключ НЕ вшитий у код: береться з `VITE_TMDB_API_KEY` (`.env.local`, див. `.env.example`).
 *   Без ключа всі функції одразу повертають порожнє, без жодного запиту;
 * - мережа через `src/lib/net/http.ts`, лише мова uk-UA (російську локаль не запитуємо);
 * - підказки повертають і українську, і оригінальну назву (сайти часто знають лише одну з них).
 */
import { getText } from "../net/http";

const API = "https://api.themoviedb.org/3";
const TIMEOUT_MS = 6_000;
const IMG = "https://image.tmdb.org/t/p/w1280";

type MediaType = "movie" | "tv";

export interface TmdbMatch {
  id: number;
  mediaType: MediaType;
  backdropUrl: string | null;
}

interface TmdbItem {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  backdrop_path?: string | null;
  original_language?: string;
  vote_count?: number;
  popularity?: number;
  release_date?: string;
  first_air_date?: string;
}

/** `undefined` — брати з env; рядок чи `null` — підміна (тести). */
let keyOverride: string | null | undefined;

/** Лише для тестів: підмінити ключ (`null` — «ключа немає»), `undefined` — повернути env. */
export function setTmdbApiKey(key: string | null | undefined): void {
  keyOverride = key;
}

function apiKey(): string {
  const k = keyOverride !== undefined ? keyOverride : import.meta.env?.VITE_TMDB_API_KEY;
  return (k ?? "").trim();
}

export function tmdbEnabled(): boolean {
  return apiKey() !== "";
}

async function tmdbGet<T>(path: string, params: Record<string, string>): Promise<T | null> {
  const key = apiKey();
  if (!key) return null;
  const qs = Object.entries({ api_key: key, language: "uk-UA", include_adult: "false", ...params })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  try {
    // TMDB не потребує Referer, тож на ТВ іде напряму, повз локальний проксі.
    return JSON.parse(await getText(`${API}/${path}?${qs}`, { direct: true, timeoutMs: TIMEOUT_MS })) as T;
  } catch (err) {
    console.warn("[tmdb]", path, err instanceof Error ? err.message : err);
    return null;
  }
}

export interface TmdbTitle {
  /** Назва українською (якщо TMDB її знає, інакше оригінальна). */
  title: string;
  /** Оригінальна назва, якщо відрізняється. */
  origTitle?: string;
}

const suggestCache = new Map<string, Promise<TmdbTitle[]>>();

/**
 * Тайтли з TMDB для запиту з опечаткою (search/multi терпить помилки краще за пошук DLE-сайтів):
 * перші `limit` фільмів/серіалів — українська й оригінальна назви.
 */
export function suggestTitlesForQuery(query: string, limit = 3): Promise<TmdbTitle[]> {
  const q = query.trim();
  if (!q || !tmdbEnabled()) return Promise.resolve([]);
  const hit = suggestCache.get(q);
  if (hit) return hit;
  const p = tmdbGet<{ results?: TmdbItem[] }>("search/multi", { query: q }).then((data) => {
    if (!data) suggestCache.delete(q); // мережева помилка — не кешуємо порожнє
    const out: TmdbTitle[] = [];
    for (const r of data?.results ?? []) {
      if (r.media_type !== "movie" && r.media_type !== "tv") continue;
      const orig = (r.original_title ?? r.original_name ?? "").trim();
      const title = (r.title ?? r.name ?? "").trim() || orig;
      if (!title) continue;
      out.push(orig && orig !== title ? { title, origTitle: orig } : { title });
      if (out.length >= limit) break;
    }
    return out;
  });
  suggestCache.set(q, p);
  return p;
}

const CYRILLIC_RE = /[а-яА-ЯёЁіІїЇєЄґҐ]/;

/**
 * Найімовірніший тайтл TMDB за назвою (і, якщо є, оригінальною назвою та роком).
 * Оцінка як у KFDX: голоси й популярність, бонус за збіг року й типу, за кириличну назву —
 * бонус слов'янській мові оригіналу.
 */
export async function resolveTmdbMatch(
  title: string,
  origTitle?: string,
  year?: string,
  mediaType?: MediaType,
): Promise<TmdbMatch | null> {
  if (!tmdbEnabled()) return null;
  const queries = [...new Set([...(origTitle ?? "").split("/"), ...title.split("/")].map((s) => s.trim()).filter(Boolean))];
  const expectedYear = year ? parseInt(year.slice(0, 4), 10) : NaN;
  const types: MediaType[] = mediaType ? [mediaType] : ["movie", "tv"];
  let best = null as (TmdbMatch & { score: number }) | null;

  for (const q of queries) {
    for (const t of types) {
      const yearParam: Record<string, string> = Number.isNaN(expectedYear)
        ? {}
        : { [t === "movie" ? "year" : "first_air_date_year"]: String(expectedYear) };
      const data = await tmdbGet<{ results?: TmdbItem[] }>(`search/${t}`, { query: q, ...yearParam });
      for (const item of data?.results ?? []) {
        if (!item.backdrop_path) continue;
        let score = (item.vote_count ?? 0) * 2 + (item.popularity ?? 0);
        if (mediaType === t) score += 20_000;
        if (CYRILLIC_RE.test(q) && ["uk", "ru", "be"].includes(item.original_language ?? "")) score += 5_000;
        const iy = parseInt((item.release_date || item.first_air_date || "").slice(0, 4), 10);
        if (!Number.isNaN(expectedYear) && !Number.isNaN(iy)) {
          const diff = Math.abs(iy - expectedYear);
          score += diff === 0 ? 100_000 : diff === 1 ? 40_000 : -50_000;
        }
        if (!best || score > best.score) best = { score, id: item.id, mediaType: t, backdropUrl: `${IMG}${item.backdrop_path}` };
      }
      if (best && best.score >= (Number.isNaN(expectedYear) ? 100 : 100_000)) {
        return { id: best.id, mediaType: best.mediaType, backdropUrl: best.backdropUrl };
      }
    }
  }
  return best ? { id: best.id, mediaType: best.mediaType, backdropUrl: best.backdropUrl } : null;
}

/** Широкий фон (1280 px) для тайтлу або `null`. */
export async function getTmdbBackdrop(
  title: string,
  origTitle?: string,
  year?: string,
  mediaType?: MediaType,
): Promise<string | null> {
  return (await resolveTmdbMatch(title, origTitle, year, mediaType))?.backdropUrl ?? null;
}
