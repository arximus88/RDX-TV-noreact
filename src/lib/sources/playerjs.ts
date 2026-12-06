/**
 * Розбір embed-сторінок плеєра Playerjs (hdvbua.pro, ashdi.vip, tortuga.wtf, zetvideo.net).
 * Порт `src-tauri/src/parser/playerjs.rs` з thecapibara/UDX.
 *
 * Чистий модуль: лише рядок HTML на вході, без мережі й DOM.
 */

import type {
  EpisodeTab,
  SeasonTab,
  StreamData,
  StreamKey,
  StreamQuality,
  SubtitleTrack,
  Translator,
} from "./types";

export interface ParsedPlayerJs {
  translators: Translator[];
  seasons: SeasonTab[];
  episodes: EpisodeTab[];
  /** Ключ: `<translatorId>|<seasonId>|<episodeId>`. */
  streams: Record<StreamKey, StreamData>;
  defaultStream?: StreamData;
}

// `(?s)` у Rust → `[\s\S]` у JS; лінива квантифікація та сама.
const FILE_SINGLE_RE = /Playerjs\s*\(\s*\{[\s\S]*?file\s*:\s*'([^']+)'/;
const FILE_DOUBLE_RE = /Playerjs\s*\(\s*\{[\s\S]*?file\s*:\s*"([^"]+)"/;
const SUB_SINGLE_RE = /Playerjs\s*\(\s*\{[\s\S]*?subtitle\s*:\s*'([^']+)'/;
const SUB_DOUBLE_RE = /Playerjs\s*\(\s*\{[\s\S]*?subtitle\s*:\s*"([^"]+)"/;
const DIRECT_M3U8_RE = /https?:\/\/[^\s'"\\]+\.m3u8[^\s'"\\]*/;
const QUALITY_PREFIX_RE = /\[(\d+p[^\]]*)\](https?:\/\/[^,\s]+)/g;
const NUM_RE = /\d+/;

const DEFAULT_SUB_LABEL = "Українська";

interface PlayerJsNode {
  title: string;
  file?: string;
  subtitle?: string;
  folder: PlayerJsNode[];
}

const isHttp = (s: string): boolean => s.startsWith("http://") || s.startsWith("https://");

function quality(label: string, url: string): StreamQuality {
  const isHls = url.includes(".m3u8");
  return isHls ? { label, hlsUrl: url } : { label, mp4Url: url };
}

/** Рядок `file` (з можливими префіксами якості `[1080p]url,...`) → StreamData. */
export function parseStreamValue(rawFile: string, rawSub?: string): StreamData | undefined {
  const trimmed = rawFile.trim();
  if (!trimmed) return undefined;

  const qualities: StreamQuality[] = [];
  for (const m of trimmed.matchAll(QUALITY_PREFIX_RE)) {
    qualities.push(quality(m[1].trim(), m[2].trim()));
  }

  if (qualities.length === 0) {
    const cleanUrl = (trimmed.split(",")[0] ?? trimmed).trim();
    if (isHttp(cleanUrl)) qualities.push(quality("Auto", cleanUrl));
  }

  if (qualities.length === 0) return undefined;

  const defaultQuality = (
    qualities.find((q) => q.label.includes("1080")) ??
    qualities.find((q) => q.label.includes("720")) ??
    qualities[0]
  ).label;

  const subtitles: SubtitleTrack[] = [];
  if (rawSub !== undefined) {
    for (const part of rawSub.split(",")) {
      const p = part.trim();
      if (p.startsWith("[")) {
        const rest = p.slice(1);
        const close = rest.indexOf("]");
        if (close >= 0) {
          const url = rest.slice(close + 1).trim();
          if (isHttp(url)) {
            const label = rest.slice(0, close).trim();
            subtitles.push({ label: label || DEFAULT_SUB_LABEL, url });
          }
        }
      } else if (isHttp(p)) {
        subtitles.push({ label: DEFAULT_SUB_LABEL, url: p });
      }
    }
  }

  return { qualities, defaultQuality, subtitles };
}

function extractNumOrFallback(s: string, fallback: number): string {
  const m = NUM_RE.exec(s);
  return m ? m[0] : String(fallback);
}

function isSeasonTitle(t: string): boolean {
  const low = t.toLowerCase();
  return low.includes("сезон") || low.includes("season");
}

/**
 * Перевірка JSON-дерева так само суворо, як `serde` у UDX:
 * `title` — рядок або відсутній, `file`/`subtitle` — рядок/null/відсутні,
 * `folder` — масив вузлів або відсутній. Інакше весь розбір провалюється.
 */
function toNode(v: unknown): PlayerJsNode {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("node");
  const o = v as Record<string, unknown>;
  const optStr = (x: unknown): string | undefined => {
    if (x === undefined || x === null) return undefined;
    if (typeof x !== "string") throw new Error("str");
    return x;
  };
  let title = "";
  if (o.title !== undefined) {
    if (typeof o.title !== "string") throw new Error("title");
    title = o.title;
  }
  let folder: PlayerJsNode[] = [];
  if (o.folder !== undefined) {
    if (!Array.isArray(o.folder)) throw new Error("folder");
    folder = o.folder.map(toNode);
  }
  return { title, file: optStr(o.file), subtitle: optStr(o.subtitle), folder };
}

function parseNodes(json: string): PlayerJsNode[] | undefined {
  try {
    const v: unknown = JSON.parse(json);
    if (!Array.isArray(v)) return undefined;
    return v.map(toNode);
  } catch {
    return undefined;
  }
}

const isLeaf = (n: PlayerJsNode): boolean => n.folder.length === 0 && n.file !== undefined;

/**
 * Розбирає HTML embed-сторінки з `Playerjs({...})`.
 * Повертає `undefined`, якщо потоків не знайдено (як `None` у Rust).
 */
export function parsePlayerjsHtml(
  html: string,
  providerPrefix: string,
  defaultTranslatorName: string,
): ParsedPlayerJs | undefined {
  const rawFile =
    FILE_SINGLE_RE.exec(html)?.[1].trim() ??
    FILE_DOUBLE_RE.exec(html)?.[1].trim() ??
    DIRECT_M3U8_RE.exec(html)?.[0];
  if (rawFile === undefined) return undefined;

  const unescaped = rawFile.split("\\/").join("/");
  if (!unescaped.startsWith("[")) {
    const rawSubMatch = SUB_SINGLE_RE.exec(html)?.[1] ?? SUB_DOUBLE_RE.exec(html)?.[1];
    const rawSub = rawSubMatch?.split("\\/").join("/");
    const stream = parseStreamValue(unescaped, rawSub);
    if (!stream) return undefined;
    const tid = `${providerPrefix}:0`;
    return {
      translators: [
        { id: tid, name: defaultTranslatorName, language: "uk", isActive: true, isPremium: false },
      ],
      seasons: [],
      episodes: [],
      streams: { [`${tid}|1|1`]: stream },
      defaultStream: stream,
    };
  }

  const nodes = parseNodes(unescaped);
  if (!nodes || nodes.length === 0) return undefined;

  const translators: Translator[] = [];
  const translatorIds = new Map<string, string>();
  const seasons: SeasonTab[] = [];
  const seenSeasons = new Set<string>();
  const episodes: EpisodeTab[] = [];
  const streams: Record<StreamKey, StreamData> = {};
  let defaultStream: StreamData | undefined;

  const ensureTranslator = (name: string): string => {
    const clean = name.trim() === "" ? defaultTranslatorName : name.trim();
    const existing = translatorIds.get(clean);
    if (existing !== undefined) return existing;
    const idx = translators.length;
    const tid = `${providerPrefix}:${idx}`;
    translators.push({ id: tid, name: clean, language: "uk", isActive: idx === 0, isPremium: false });
    translatorIds.set(clean, tid);
    return tid;
  };

  const addSeason = (id: string, title: string): void => {
    if (seenSeasons.has(id)) return;
    seenSeasons.add(id);
    seasons.push({ id, title });
  };

  const addEpisodeUnique = (seasonId: string, episodeId: string, title: string): void => {
    if (!episodes.some((e) => e.seasonId === seasonId && e.episodeId === episodeId)) {
      episodes.push({ seasonId, episodeId, title });
    }
  };

  /** Обходить серії однієї папки; `onEpisode` вирішує, чи додавати вкладку серії. */
  const walkEpisodes = (
    list: PlayerJsNode[],
    tid: string,
    sId: string,
    onEpisode: (eId: string, title: string) => void,
  ): void => {
    list.forEach((ep, epIdx) => {
      if (ep.file === undefined) return;
      const stream = parseStreamValue(ep.file, ep.subtitle);
      if (!stream) return;
      const eId = extractNumOrFallback(ep.title, epIdx + 1);
      if (!defaultStream) defaultStream = stream;
      onEpisode(eId, ep.title.trim());
      streams[`${tid}|${sId}|${eId}`] = stream;
    });
  };

  // Випадок 1: фільм з кількома озвученнями: [{ title: "Озвучка", file: "...m3u8" }, ...]
  if (nodes.every(isLeaf)) {
    for (const node of nodes) {
      if (node.file === undefined) continue;
      const stream = parseStreamValue(node.file, node.subtitle);
      if (!stream) continue;
      const tid = ensureTranslator(node.title);
      if (!defaultStream) defaultStream = stream;
      streams[`${tid}|1|1`] = stream;
    }
    return translators.length === 0
      ? undefined
      : { translators, seasons, episodes, streams, defaultStream };
  }

  // Випадок 2: дерево серіалу.
  //  2A: Сезон → Озвучення → Серія (стандарт hdvbua.pro)
  //  2B: Озвучення → Сезон → Серія (або Сезон → Серія)
  nodes.forEach((top, topIdx) => {
    if (isSeasonTitle(top.title)) {
      const sId = extractNumOrFallback(top.title, topIdx + 1);
      addSeason(sId, top.title.trim());

      if (top.folder.every(isLeaf)) {
        const tid = ensureTranslator(defaultTranslatorName);
        walkEpisodes(top.folder, tid, sId, (eId, title) => {
          // Як у UDX: без перевірки на дублікати, лише для першого озвучення.
          if (tid.endsWith(":0")) episodes.push({ seasonId: sId, episodeId: eId, title });
        });
      } else {
        for (const trNode of top.folder) {
          const tid = ensureTranslator(trNode.title);
          walkEpisodes(trNode.folder, tid, sId, (eId, title) => addEpisodeUnique(sId, eId, title));
        }
      }
    } else {
      // Верхній рівень — озвучення.
      const tid = ensureTranslator(top.title);
      if (top.folder.every(isLeaf)) {
        const sId = "1";
        addSeason(sId, "1 сезон");
        walkEpisodes(top.folder, tid, sId, (eId, title) => addEpisodeUnique(sId, eId, title));
      } else {
        top.folder.forEach((sNode, sIdx) => {
          const sId = extractNumOrFallback(sNode.title, sIdx + 1);
          addSeason(sId, sNode.title.trim());
          walkEpisodes(sNode.folder, tid, sId, (eId, title) => addEpisodeUnique(sId, eId, title));
        });
      }
    }
  });

  if (translators.length === 0) return undefined;
  return { translators, seasons, episodes, streams, defaultStream };
}
