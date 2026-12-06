/**
 * Підміна мережі для тестів джерел eneyida / uafix / anitube.
 * `restoreDirect()` ставить транспорт, еквівалентний `directTransport` з http.ts
 * (той не експортується): прямий запит, `referer` ігнорується — як на ТВ.
 * Важливо: береться нативний `Bun.fetch`, бо happy-dom (tests/setup.ts) підміняє
 * глобальні `fetch`/`AbortSignal` своїми (fetch застосовує CORS). На ТВ (`<access origin="*">`) CORS нема.
 * Тайм-аут тут не ставимо — його дає тайм-аут тесту.
 */
import http2 from "node:http2";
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

/**
 * Як `restoreDirect`, але через HTTP/2 (`node:http2`). Потрібен для uakino.best: його Cloudflare
 * відбиває HTTP/1.1-клієнтів (а `Bun.fetch` ходить лише HTTP/1.1), браузер ТВ же говорить HTTP/2.
 * Переходить за редиректами (до 5); Accept-Encoding не шлемо, тож тіло без стиснення.
 */
export function restoreDirectH2(): void {
  setHttpTransport(async (url, opts) => {
    let target = url;
    for (let hop = 0; hop < 5; hop++) {
      const res = await h2Request(target, opts);
      if (res.status >= 300 && res.status < 400 && res.location) {
        target = new URL(res.location, target).toString();
        continue;
      }
      return { status: res.status, ok: res.status >= 200 && res.status < 300, url: target, text: res.text };
    }
    throw new Error(`Забагато редиректів: ${url}`);
  });
}

function h2Request(url: string, opts: HttpOptions): Promise<{ status: number; location?: string; text: string }> {
  const u = new URL(url);
  const headers: Record<string, string> = { ":method": opts.method ?? "GET", ":path": u.pathname + u.search };
  for (const [k, v] of Object.entries(opts.headers ?? {})) headers[k.toLowerCase()] = v;
  if (opts.referer) headers.referer = opts.referer;
  return new Promise((resolve, reject) => {
    const client = http2.connect(u.origin);
    client.on("error", reject);
    const req = client.request(headers);
    let status = 0;
    let location: string | undefined;
    let text = "";
    req.setEncoding("utf8");
    req.on("response", (h) => {
      status = Number(h[":status"]);
      const loc = h.location;
      location = Array.isArray(loc) ? loc[0] : loc;
    });
    req.on("data", (chunk: string) => (text += chunk));
    req.on("end", () => {
      client.close();
      resolve({ status, location, text });
    });
    req.on("error", (e) => {
      client.close();
      reject(e);
    });
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
