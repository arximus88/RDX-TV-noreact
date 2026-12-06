/**
 * Сумісність happy-dom з реальним Chromium для тестів парсерів джерел.
 * Імпортується тестами заради побічного ефекту; патч ідемпотентний.
 *
 * 1. Баг парсера happy-dom 21: коментар, що закінчується на `</tag-->`
 *    (напр. `<!--span class="fa"></span-->` на uafix.net), не закривається й
 *    «ковтає» решту сторінки. Chromium (і html5ever у UDX) розбирають його коректно.
 *    Обхід: пробіл перед `-->` у такому місці — для HTML-парсера це нейтрально
 *    (усередині коментаря змінюється лише текст коментаря, поза ним `</span -->` ≡ `</span-->`).
 * 2. DOMParser у happy-dom намагається вантажити iframe/CSS документа й пише помилки
 *    в консоль. У браузері документ DOMParser інертний, тож ці повідомлення глушимо.
 */

const FLAG = Symbol.for("rdx.happydomCompat");
const g = globalThis as unknown as Record<symbol, boolean> & {
  happyDOM?: { settings?: Record<string, unknown> };
};

if (!g[FLAG]) {
  g[FLAG] = true;

  const settings = g.happyDOM?.settings;
  if (settings) settings.handleDisabledFileLoadingAsSuccess = true;

  const proto = DOMParser.prototype;
  const original = proto.parseFromString;
  proto.parseFromString = function (this: DOMParser, text: string, type: DOMParserSupportedType) {
    const fixed = text.replace(/(<\/[A-Za-z][^<>]*?)-->/g, "$1 -->");
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      const msg = args.map(String).join(" ");
      if (/loading is disabled/i.test(msg)) return;
      origError.apply(console, args);
    };
    try {
      return original.call(this, fixed, type);
    } finally {
      console.error = origError;
    }
  } as typeof proto.parseFromString;
}

export {};
