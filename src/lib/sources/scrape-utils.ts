/**
 * Дрібні помічники розбору, спільні для eneyida / uafix / anitube.
 * Відтворюють поведінку відповідних Rust-конструкцій з UDX.
 */

/** `normalize_url` з парсерів UDX (НЕ те саме, що `absUrl`: відносні шляхи завжди від кореня). */
export function normalizeUrl(raw: string, baseUrl: string): string {
  const t = raw.trim();
  if (t.startsWith("http://") || t.startsWith("https://")) return t;
  if (t.startsWith("//")) return `https:${t}`;
  return `${baseUrl.replace(/\/+$/, "")}/${t.replace(/^\/+/, "")}`;
}

/** `s.split_whitespace().collect::<Vec<_>>().join(" ")`. */
export function collapseWs(s: string): string {
  return s.split(/\s+/).filter(Boolean).join(" ");
}

/** Текст елемента з усіма нащадками (`el.text().collect::<String>()`). */
export function textOf(el: Element | null | undefined): string {
  return el?.textContent ?? "";
}

/**
 * `\b(19\d{2}|20\d{2})\b` з Rust: там `\b` юнікодний, тобто кирилиця — «словесні» символи.
 * У JS `\b` лише ASCII, тож межу слова емулюємо через lookaround з `\p{…}`.
 */
export const YEAR_RE = /(?<![\p{L}\p{M}\p{N}_])(?:19\d{2}|20\d{2})(?![\p{L}\p{M}\p{N}_])/u;

/** `/(\d+)-[^/]+\.html` — числовий id DLE-новини в URL. */
export const DLE_ID_RE = /\/(\d+)-[^/]+\.html/;

const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "iframe"]);
const BLOCK_TAGS = new Set(["p", "br", "div", "li"]);

/** Порт `parser::clean_element_text`: текст без script/style/…, блоки розділені пробілом. */
export function cleanElementText(el: Element): string {
  let out = "";
  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        out += child.nodeValue ?? "";
      } else if (child.nodeType === 1) {
        const tag = (child as Element).tagName.toLowerCase();
        if (SKIP_TAGS.has(tag)) continue;
        const isBlock = BLOCK_TAGS.has(tag);
        if (isBlock) out += " ";
        // <template> пропущено вище, тож content не потрібен.
        walk(child);
        if (isBlock) out += " ";
      }
    }
  };
  walk(el);
  return collapseWs(out);
}

/** Розбір числа з плаваючою точкою за правилами Rust `str::parse::<f32>()`. */
export function parseRustFloat(s: string): number | undefined {
  if (/^[+-]?(?:inf|infinity)$/i.test(s)) return s.startsWith("-") ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(s)) return Number.NaN;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return Number(s);
  return undefined;
}
