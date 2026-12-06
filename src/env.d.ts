/// <reference types="svelte" />
/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** Ключ TMDB API v3 (необов'язковий): підказки назв для пошуку з опечатками. */
  readonly VITE_TMDB_API_KEY?: string;
}
