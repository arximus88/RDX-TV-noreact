/**
 * Бібліотека користувача: історія переглядів, закладки, налаштування, історія пошуку.
 * Реактивні ($state) і синхронізовані з localStorage.
 */
import type { MediaCard, SourceId } from "../sources/types";
import { load, save } from "./persist";

export interface Progress {
  url: string;
  title: string;
  poster: string;
  source: SourceId;
  entityType: string;
  translatorId?: string;
  season: number;
  episode: number;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

export interface Bookmark {
  url: string;
  title: string;
  poster: string;
  source: SourceId;
  entityType: string;
  addedAt: number;
}

export type Accent = "ember" | "lagoon" | "violet" | "lime";

export interface Settings {
  accent: Accent;
  uiSounds: boolean;
  autoplayNext: boolean;
  /** Скільки секунд перемотувати кнопками ◀▶ у плеєрі. */
  seekStepSec: number;
}

const DEFAULT_SETTINGS: Settings = {
  accent: "ember",
  uiSounds: true,
  autoplayNext: true,
  seekStepSec: 10,
};

const MAX_HISTORY = 100;
const MAX_SEARCHES = 12;

class Library {
  progress = $state<Progress[]>(load("progress", []));
  bookmarks = $state<Bookmark[]>(load("bookmarks", []));
  settings = $state<Settings>({ ...DEFAULT_SETTINGS, ...load<Partial<Settings>>("settings", {}) });
  searches = $state<string[]>(load("searches", []));

  /** Незавершені перегляди, найсвіжіші першими. */
  get continueWatching(): Progress[] {
    return this.progress.filter((p) => p.durationSec <= 0 || p.positionSec / p.durationSec < 0.95);
  }

  progressFor(url: string): Progress | undefined {
    return this.progress.find((p) => p.url === url);
  }

  saveProgress(p: Omit<Progress, "updatedAt">): void {
    const rest = this.progress.filter((x) => x.url !== p.url);
    this.progress = [{ ...p, updatedAt: Date.now() }, ...rest].slice(0, MAX_HISTORY);
    save("progress", this.progress);
  }

  removeProgress(url: string): void {
    this.progress = this.progress.filter((p) => p.url !== url);
    save("progress", this.progress);
  }

  clearProgress(): void {
    this.progress = [];
    save("progress", this.progress);
  }

  isBookmarked(url: string): boolean {
    return this.bookmarks.some((b) => b.url === url);
  }

  toggleBookmark(card: Pick<MediaCard, "url" | "title" | "poster" | "source" | "entityType">): boolean {
    if (this.isBookmarked(card.url)) {
      this.bookmarks = this.bookmarks.filter((b) => b.url !== card.url);
    } else {
      const { url, title, poster, source, entityType } = card;
      this.bookmarks = [{ url, title, poster, source, entityType, addedAt: Date.now() }, ...this.bookmarks];
    }
    save("bookmarks", this.bookmarks);
    return this.isBookmarked(card.url);
  }

  updateSettings(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    save("settings", this.settings);
  }

  rememberSearch(q: string): void {
    const t = q.trim();
    if (t.length < 2) return;
    this.searches = [t, ...this.searches.filter((s) => s.toLowerCase() !== t.toLowerCase())].slice(0, MAX_SEARCHES);
    save("searches", this.searches);
  }

  clearSearches(): void {
    this.searches = [];
    save("searches", this.searches);
  }
}

export const library = new Library();
