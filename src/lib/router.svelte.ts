/**
 * Навігація між екранами: вкладка в бічному меню + стек оверлеїв (деталі, плеєр).
 * «Назад» знімає верхній оверлей; на вкладці, відмінній від головної, — веде на головну;
 * на головній — вихід після повторного натискання.
 */
import type { CatalogSort, Category, EpisodeTab, MediaCard, SeasonTab, Translator } from "./sources/types";

export type Tab = "home" | Category | "search" | "library" | "settings";

/** Фільтри екрана категорії. Живуть у роутері, щоб пережити перехід між вкладками. */
export interface BrowseFilters {
  genre?: string;
  year?: number;
  sort?: CatalogSort;
}

export interface PlayRequest {
  url: string;
  title: string;
  poster: string;
  source: MediaCard["source"];
  entityType: string;
  isSeries: boolean;
  translatorId: string;
  season: number;
  episode: number;
  startSec: number;
  /** Озвучки й серії з деталей — для перемикання прямо в плеєрі. */
  meta?: { translators: Translator[]; seasons: SeasonTab[]; episodes: EpisodeTab[] };
}

export type Overlay =
  | { kind: "details"; card: Pick<MediaCard, "url" | "title" | "poster" | "source" | "entityType" | "altUrls"> }
  | { kind: "player"; req: PlayRequest };

class Router {
  tab = $state<Tab>("home");
  overlays = $state<Overlay[]>([]);
  filters = $state<Record<Category, BrowseFilters>>({ films: {}, series: {}, cartoons: {}, anime: {} });

  get top(): Overlay | undefined {
    return this.overlays[this.overlays.length - 1];
  }

  go(tab: Tab): void {
    this.overlays = [];
    this.tab = tab;
  }

  /** Відкриває категорію з фільтрами (наприклад, жанр із деталей чи «Усі» з полиці головної). */
  openCategory(category: Category, f: BrowseFilters = {}): void {
    this.filters = { ...this.filters, [category]: { ...f } };
    this.go(category);
  }

  setFilters(category: Category, f: BrowseFilters): void {
    this.filters = { ...this.filters, [category]: { ...f } };
  }

  open(o: Overlay): void {
    // Плеєр завжди один: новий запит замінює попередній.
    this.overlays = [...this.overlays.filter((x) => !(o.kind === "player" && x.kind === "player")), o];
  }

  close(): void {
    this.overlays = this.overlays.slice(0, -1);
  }

  /** true — якщо щось закрили/перейшли; false — вже на корені головної. */
  back(): boolean {
    if (this.overlays.length) {
      this.close();
      return true;
    }
    if (this.tab !== "home") {
      this.tab = "home";
      return true;
    }
    return false;
  }
}

export const router = new Router();
