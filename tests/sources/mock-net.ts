/**
 * Підміна мережі для тестів джерел eneyida / uafix / anitube.
 * `restoreDirect()` ставить транспорт, еквівалентний `directTransport` з http.ts
 * (той не експортується): прямий запит, `referer` ігнорується — як на ТВ.
 * Важливо: береться нативний `Bun.fetch`, бо happy-dom (tests/setup.ts) підміняє
 * глобальні `fetch`/`AbortSignal` своїми (fetch застосовує CORS). На ТВ (`<access origin="*">`) CORS нема.
 * Тайм-аут тут не ставимо — його дає тайм-аут тесту.
 */
import { setHttpTransport, type HttpOptions } from "../../src/lib/net/http";

export type Calls = Array<[string, HttpOptions]>;

export function mockRoutes(routes: Record<string, string | (() => string)>): Calls {
  const calls: Calls = [];
  setHttpTransport(async (url, opts) => {
    calls.push([url, opts]);
    const r = routes[url];
    if (r === undefined) return { status: 404, ok: false, url, text: "" };
    return { status: 200, ok: true, url, text: typeof r === "function" ? r() : r };
  });
  return calls;
}

export function restoreDirect(): void {
  setHttpTransport(async (url, opts) => {
    const res = await Bun.fetch(url, {
      method: opts.method ?? "GET",
      headers: opts.headers,
      body: opts.body,
    });
    return { status: res.status, ok: res.ok, url: res.url || url, text: await res.text() };
  });
}
