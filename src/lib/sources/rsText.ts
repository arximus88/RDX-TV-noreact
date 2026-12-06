/**
 * Дрібні хелпери, що відтворюють семантику Rust-стандартної бібліотеки та крейту `regex`
 * там, де JS поводиться інакше. Потрібні, щоб порти парсерів UDX давали той самий результат.
 *
 * - Rust `char::is_whitespace` / `str::trim` / `split_whitespace` — Unicode `White_Space`
 *   (містить U+0085, але НЕ містить U+FEFF; у JS `\s` навпаки).
 * - Rust `regex` `\d` — будь-яка `Nd`, `\w` — Unicode-слово, `\b` — межа Unicode-слова
 *   (у JS усі три ASCII-only навіть із прапорцем `u`).
 */

/** Клас символів Rust `\s` (Unicode White_Space) для вставки в `[...]`. */
export const RS_WS = "\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000";
/** Клас символів Rust `\w` (Unicode) для вставки в `[...]`. */
export const RS_W = "\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}\\p{Join_Control}";
/** Rust `\d` (Unicode Nd). */
export const RS_D = "\\p{Nd}";

const TRIM_START_RE = new RegExp(`^[${RS_WS}]+`, "u");
const TRIM_END_RE = new RegExp(`[${RS_WS}]+$`, "u");
const SPLIT_WS_RE = new RegExp(`[${RS_WS}]+`, "u");

/** Rust `str::trim`. */
export function rsTrim(s: string): string {
  return s.replace(TRIM_START_RE, "").replace(TRIM_END_RE, "");
}

/** Rust `str::split_whitespace`. */
export function rsSplitWhitespace(s: string): string[] {
  return rsTrim(s)
    .split(SPLIT_WS_RE)
    .filter((p) => p.length > 0);
}

/** Rust `str::eq_ignore_ascii_case`. */
export function eqIgnoreAsciiCase(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    let x = a.charCodeAt(i);
    let y = b.charCodeAt(i);
    if (x >= 65 && x <= 90) x += 32;
    if (y >= 65 && y <= 90) y += 32;
    if (x !== y) return false;
  }
  return true;
}

/** Rust `str::len()` — довжина в байтах UTF-8. */
export function utf8Len(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

/** Rust `str::chars().count()` — кількість кодових точок. */
export function charCount(s: string): number {
  return Array.from(s).length;
}
