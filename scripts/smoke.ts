#!/usr/bin/env bun
/**
 * Живий smoke-тест джерел: для кожного джерела й категорії бере кілька свіжих карток і проходить
 * увесь шлях застосунку — details → stream → перші байти HLS-плейлиста.
 *
 *   bun run smoke                 — як на ТВ із робочим проксі (Referer доходить до сайтів)
 *   bun run smoke --no-referer    — як на ТВ без проксі (браузер ТВ відкидає Referer)
 *   bun run smoke --source uafix --per 5 --q "Самозванка"
 *
 * UAKino з bun завжди 403: Cloudflare пропускає лише HTTP/2, а fetch у bun — HTTP/1.1.
 */
import "../tests/setup";
import "../tests/sources/happydom-compat";
import { parseArgs } from "node:util";
import { setHttpTransport } from "../src/lib/net/http";
import { SOURCES, details, stream } from "../src/lib/sources/index";
import type { Category, MediaCard } from "../src/lib/sources/types";

const { values: args } = parseArgs({
  options: {
    "no-referer": { type: "boolean", default: false },
    source: { type: "string" },
    per: { type: "string", default: "2" },
    q: { type: "string" },
  },
});
const withReferer = !args["no-referer"];
const per = Number(args.per) || 2;

setHttpTransport(async (url, opts) => {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.referer && withReferer) headers.Referer = opts.referer;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20000);
  try {
    const res = await fetch(url, { method: opts.method ?? "GET", headers, body: opts.body, signal: ctl.signal });
    return { status: res.status, ok: res.ok, url: res.url || url, text: await res.text() };
  } finally {
    clearTimeout(t);
  }
});

type Row = { source: string; title: string; step: string; ok: boolean; note: string };
const rows: Row[] = [];
const short = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

async function probe(source: string, card: MediaCard): Promise<void> {
  const row = (step: string, ok: boolean, note = ""): void => {
    rows.push({ source, title: card.title, step, ok, note });
  };
  let d;
  try {
    d = await details(card.url);
  } catch (e) {
    return row("details", false, String(e));
  }
  const tr = d.translators[0];
  if (!tr) return row("details", false, "немає озвучок");
  const ep = d.episodes[0];
  const season = ep ? Number(ep.seasonId) || 1 : 1;
  const episode = ep ? Number(ep.episodeId) || 1 : 1;
  let s;
  try {
    s = d.initialStreams && !ep ? d.initialStreams : await stream(card.url, tr.id, season, episode);
  } catch (e) {
    return row("stream", false, `${tr.id} s${season}e${episode}: ${String(e)}`);
  }
  const q = s.qualities.find((x) => x.hlsUrl) ?? s.qualities[0];
  const hls = q?.hlsUrl;
  if (!hls) return row("stream", false, "немає hlsUrl");
  try {
    // AVPlay не ставить Referer, тож плейлист перевіряємо без нього.
    const res = await fetch(hls, { signal: AbortSignal.timeout(15000) });
    const head = (await res.text()).slice(0, 200);
    const ok = res.ok && head.includes("#EXTM3U");
    row("hls", ok, ok ? `${d.translators.length} озв., ${s.qualities.length} як.` : `HTTP ${res.status}: ${short(head, 50)}`);
  } catch (e) {
    row("hls", false, String(e));
  }
}

const CATS: Category[] = ["films", "series", "cartoons", "anime"];
const sources = SOURCES.filter((s) => !args.source || s.id === args.source);

for (const src of sources) {
  let cards: MediaCard[] = [];
  try {
    if (args.q) cards = (await src.search(args.q)).slice(0, per);
    else
      for (const category of CATS) {
        const list = await src.catalog({ category }).catch(() => []);
        cards.push(...list.slice(0, per));
      }
  } catch (e) {
    rows.push({ source: src.id, title: "—", step: "catalog", ok: false, note: String(e) });
    continue;
  }
  if (!cards.length) rows.push({ source: src.id, title: "—", step: "catalog", ok: false, note: "порожньо" });
  for (const c of cards) await probe(src.id, c);
}

console.log(`\nReferer: ${withReferer ? "так (ТВ з проксі)" : "ні (ТВ без проксі)"}\n`);
for (const r of rows) {
  console.log(`${r.ok ? "✓" : "✗"} ${r.source.padEnd(9)} ${short(r.title, 34).padEnd(35)} ${r.step.padEnd(8)} ${short(r.note, 90)}`);
}
const bad = rows.filter((r) => !r.ok).length;
console.log(`\n${rows.length - bad}/${rows.length} пройшло`);
process.exit(bad ? 1 : 0);
