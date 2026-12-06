/** Обгортка над localStorage з префіксом версії й захистом від зіпсованого JSON. */

const PREFIX = "rdx3:";

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* переповнене сховище — не критично */
  }
}
