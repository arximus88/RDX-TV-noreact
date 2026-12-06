/**
 * Єдиний HTTP-шар застосунку.
 *
 * - На телевізорі (Tizen .wgt з `<access origin="*">`) — прямий `fetch`, CORS не діє.
 *   Заголовки `Referer`/`User-Agent`/`Cookie` браузер виставити не дає, тому джерела
 *   не мають на них покладатися; `referer` у HttpOptions — лише підказка для dev-проксі.
 * - У dev-режимі (браузер на ПК) — через `/__proxy` з vite.config.ts, який обходить CORS
 *   і прокидає `referer` та інші заголовки.
 * - У тестах — підміна через `setHttpTransport`.
 */

export interface HttpOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  /** Бажаний Referer. На ТВ ігнорується (див. вище). */
  referer?: string;
  timeoutMs?: number;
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

const devProxyTransport: HttpTransport = async (url, opts) => {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.referer) headers.Referer = opts.referer;
  const res = await withTimeout(
    `/__proxy?url=${encodeURIComponent(url)}`,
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

let transport: HttpTransport = import.meta.env?.DEV ? devProxyTransport : directTransport;

/** Лише для тестів. */
export function setHttpTransport(t: HttpTransport): void {
  transport = t;
}

export function request(url: string, opts: HttpOptions = {}): Promise<HttpResponse> {
  return transport(url, opts);
}

/** GET і текст тіла; кидає HttpError на не-2xx. */
export async function getText(url: string, opts: HttpOptions = {}): Promise<string> {
  const res = await transport(url, { ...opts, method: "GET" });
  if (!res.ok) throw new HttpError(`HTTP ${res.status}`, res.status, url);
  return res.text;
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
  const res = await transport(url, {
    ...opts,
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      ...(opts.headers ?? {}),
    },
  });
  if (!res.ok) throw new HttpError(`HTTP ${res.status}`, res.status, url);
  return res.text;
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
