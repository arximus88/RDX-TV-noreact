/**
 * Спільна модель даних для всіх контент-джерел.
 * Порт `src-tauri/src/parser/models.rs` з thecapibara/UDX (поля перейменовано в camelCase).
 */

export type SourceId = "uaserials" | "uafix" | "eneyida" | "anitube" | "uakino";

export type Category = "films" | "series" | "cartoons" | "anime";

/** Тип сутності на картці, українською як у UDX: "Фільм", "Серіал", "Мультфільм", "Аніме". */
export type EntityType = string;

export interface MediaCard {
  /** Стабільний ідентифікатор у межах джерела (зазвичай slug або числовий id зі сторінки). */
  id: string;
  /** Абсолютний URL сторінки тайтлу на сайті джерела. */
  url: string;
  title: string;
  poster: string;
  entityType: EntityType;
  seriesInfo?: string;
  miscInfo: string;
  rating?: string;
  /** URL того самого тайтлу в інших джерелах (заповнює dedup). */
  altUrls: string[];
  source: SourceId;
}

export interface SearchItem {
  title: string;
  origTitle?: string;
  year?: string;
  entityType?: EntityType;
  rating?: string;
  url: string;
}

export interface Translator {
  /** Формат `<prefix>:<id>`, наприклад `uas:3`, `uafix:0`, `eneyida:0`, `anitube:12`. */
  id: string;
  name: string;
  language?: string;
  isActive: boolean;
  isPremium: boolean;
}

export interface SeasonTab {
  id: string;
  title: string;
}

export interface EpisodeTab {
  seasonId: string;
  episodeId: string;
  title: string;
}

export interface StreamQuality {
  label: string;
  hlsUrl?: string;
  mp4Url?: string;
}

export interface SubtitleTrack {
  label: string;
  url: string;
}

export interface StreamData {
  qualities: StreamQuality[];
  defaultQuality: string;
  subtitles: SubtitleTrack[];
  /** URL VTT-спрайтів прев'ю, якщо джерело їх дає. */
  thumbnails?: string;
}

export interface MediaDetails {
  id: string;
  url: string;
  title: string;
  origTitle?: string;
  poster: string;
  highResPoster?: string;
  imdbRating?: string;
  description: string;
  infoTable: Array<[string, string]>;
  translators: Translator[];
  seasons: SeasonTab[];
  episodes: EpisodeTab[];
  initialStreams?: StreamData;
  related: MediaCard[];
}

/**
 * Ключ потоку: `<translatorId>|<season>|<episode>`, для фільмів season = episode = 1.
 * Приклад: `uas:3|2|7`, `uafix:0|1|1`.
 */
export type StreamKey = string;

export interface DetailsResult {
  details: MediaDetails;
  /** Потоки, які вже розібрано зі сторінки. */
  streams: Record<StreamKey, StreamData>;
  /**
   * «Ліниві» потоки: значення — payload для `Source.resolveLazy`
   * (у UDX: `page|<tab>|<episodeUrl>` для uafix, `embed|<url>` для anitube).
   */
  lazy: Record<StreamKey, string>;
}

export interface CatalogQuery {
  category: Category;
  /**
   * Канонічний жанр (`GenreId` з genres.ts). Джерело, що не вміє цей жанр у цій категорії,
   * повертає [] — агрегатор просто не підмішує його.
   */
  genre?: string;
  /** Рік виходу (одиночний). */
  year?: number;
  /** Порядок: новинки (типово), популярні, за рейтингом. Невміле джерело пропускається. */
  sort?: CatalogSort;
  /** Застаріле з UDX: `"popular"` ≡ `sort: "popular"`. */
  filter?: string;
  page?: number;
}

export type CatalogSort = "new" | "popular" | "rating";

export interface Source {
  readonly id: SourceId;
  readonly name: string;
  readonly baseUrl: string;
  /** Чи належить URL цьому джерелу. */
  owns(url: string): boolean;
  /** Джерело може не підтримувати категорію — тоді повертає []. */
  catalog(q: CatalogQuery): Promise<MediaCard[]>;
  search(query: string): Promise<MediaCard[]>;
  autocomplete(query: string): Promise<SearchItem[]>;
  details(url: string): Promise<DetailsResult>;
  resolveLazy?(payload: string, refererUrl: string): Promise<StreamData>;
}
