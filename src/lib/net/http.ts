/**
 * Єдиний HTTP-шар застосунку.
 *
 * - На телевізорі (Tizen .wgt з `<access origin="*">`) — прямий `fetch`, CORS не діє.
 *   Заголовки `Referer`/`User-Agent`/`Cookie` браузер виставити не дає, тому джерела
 *   не мають на них покладатися; `referer` у HttpOptions — лише підказка для dev-проксі.
 * - У dev-режимі (браузер на ПК) — через `/__proxy` з vite.config.ts, який обходить CORS
 *   і прокидає `referer` та інші заголовки.
 * - У тестах — підміна через `setHttpTransport`.
 * - `getText`/`postForm` прозоро проходять захист Anubis (див. anubis.ts).
 */
import { isAnubisChallenge, solveAnubis } from "./anubis";

export interface HttpOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  /** Бажаний Referer. На ТВ ігнорується (див. вище). */
  referer?: string;
  timeoutMs?: number;
  /**
   * На ТВ іти напряму, оминаючи локальний проксі. Для сайтів за Cloudflare, які відбивають
   * HTTP/1.1-клієнтів (проксі на Node.js) сторінкою «Just a moment», а браузер ТВ пропускають (HTTP/2).
   */
  direct?: boolean;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  /** Кінцевий URL після редиректів. */
  url: string;
  text: string;
}

export type HttpTransport = (url: string, opts: HttpOptions) => Promise<HttpResponse>;

const DEFAULT_TIMEOUT_MS = 15_000;

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly url: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

async function withTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new HttpError(`Тайм-аут ${Math.round(timeoutMs / 1000)} с`, 0, url);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const directTransport: HttpTransport = async (url, opts) => {
  const res = await withTimeout(
    url,
    {
      method: opts.method ?? "GET",
      headers: opts.headers,
      body: opts.body,
      credentials: "include",
    },
    opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  return { status: res.status, ok: res.ok, url: res.url || url, text: await res.text() };
};

const devProxyTransport: HttpTransport = (url, opts) => proxyTransport("")(url, opts);

/** Транспорт через проксі з тим самим API, що й dev-проксі (vite.config.ts / tizen/service). */
export function proxyTransport(base: string): HttpTransport {
  return async (url, opts) => {
    // Dev-проксі (base === "") лишаємо: з браузера на ПК без нього не обійти CORS.
    if (opts.direct && base) return directTransport(url, opts);
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.referer) headers.Referer = opts.referer;
    const res = await withTimeout(
      `${base}/__proxy?url=${encodeURIComponent(url)}`,
      {
        method: opts.method ?? "GET",
        headers: { "x-rdx-headers": JSON.stringify(headers) },
        body: opts.body,
      },
      opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    return {
      status: res.status,
      ok: res.ok,
      url: res.headers.get("x-rdx-final-url") || url,
      text: await res.text(),
    };
  };
}

let transport: HttpTransport = import.meta.env?.DEV ? devProxyTransport : directTransport;

/* ---------- Локальний проксі на ТВ (tizen/service) ---------- */

const TV_PROXY = "http://127.0.0.1:8790";

/** Стан локального проксі ТВ — для діагностики в налаштуваннях. */
export const proxyInfo: { state: "n/a" | "on" | "down"; error: string } = { state: "n/a", error: "" };

async function proxyAlive(): Promise<boolean> {
  try {
    const res = await withTimeout(`${TV_PROXY}/health`, {}, 700);
    return res.ok;
  } catch {
    return false;
  }
}

function launchService(): Promise<void> {
  return new Promise((resolve) => {
    const app = window.tizen?.application;
    const Ctl = window.tizen?.ApplicationControl;
    if (!app || !Ctl) return resolve();
    const id = `${app.getCurrentApplication().appInfo.packageId}.Proxy`;
    try {
      app.launchAppControl(new Ctl("http://tizen.org/appcontrol/operation/service"), id, resolve, (e) => {
        console.warn("[http] сервіс-проксі не запустився:", e.message);
        proxyInfo.error = e.message;
        resolve();
      });
    } catch (e) {
      console.warn("[http] launchAppControl:", e);
      proxyInfo.error = String(e);
      resolve();
    }
  });
}

/**
 * На ТВ піднімає локальний проксі (потрібен для Referer у UAFix/AniTube) і перемикає транспорт на нього.
 * Якщо сервіс недоступний — лишається прямий fetch: решта джерел працює й без нього.
 */
export async function initTvProxy(): Promise<boolean> {
  if (import.meta.env?.DEV || !window.tizen) return false;
  let alive = await proxyAlive();
  if (!alive) {
    await launchService();
    for (let i = 0; i < 10 && !alive; i++) {
      await new Promise((r) => setTimeout(r, 300));
      alive = await proxyAlive();
    }
  }
  if (alive) transport = proxyTransport(TV_PROXY);
  proxyInfo.state = alive ? "on" : "down";
  if (alive) proxyInfo.error = "";
  else if (!proxyInfo.error) proxyInfo.error = "сервіс запущено, але він не відповідає на 127.0.0.1:8790";
  return alive;
}

/** Лише для тестів. */
export function setHttpTransport(t: HttpTransport): void {
  transport = t;
}

export function request(url: string, opts: HttpOptions = {}): Promise<HttpResponse> {
  return transport(url, opts);
}

/** Скільки разів поспіль розв'язувати Anubis для одного запиту, перш ніж здатися. */
const ANUBIS_MAX_SOLVES = 2;

/**
 * Запит із прозорим проходженням Anubis: якщо замість сторінки прийшов виклик — розв'язуємо PoW,
 * проходимо `pass-challenge` (кука) і повторюємо запит. Кидає HttpError на не-2xx.
 */
async function fetchText(url: string, opts: HttpOptions): Promise<string> {
  for (let solves = 0; ; solves++) {
    const res = await transport(url, opts);
    if (isAnubisChallenge(res.text)) {
      if (solves >= ANUBIS_MAX_SOLVES) throw new HttpError("Anubis: виклик не знімається", res.status, url);
      if (!(await solveAnubis(res.text, url, transport, opts))) {
        throw new HttpError("Anubis: не вдалося розв'язати виклик", res.status, url);
      }
      continue;
    }
    if (!res.ok) throw new HttpError(`HTTP ${res.status}`, res.status, url);
    return res.text;
  }
}

/** GET і текст тіла; кидає HttpError на не-2xx. */
export function getText(url: string, opts: HttpOptions = {}): Promise<string> {
  return fetchText(url, { ...opts, method: "GET" });
}

/** POST application/x-www-form-urlencoded; кидає HttpError на не-2xx. */
export async function postForm(
  url: string,
  data: Record<string, string>,
  opts: HttpOptions = {},
): Promise<string> {
  const body = Object.entries(data)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return fetchText(url, {
    ...opts,
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      ...(opts.headers ?? {}),
    },
  });
}

export function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

export function absUrl(raw: string, base: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (s.startsWith("//")) return `https:${s}`;
  try {
    return new URL(s, base).toString();
  } catch {
    return s;
  }
}
