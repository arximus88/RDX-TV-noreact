/**
 * Локальний проксі ТВ (tizen/service/index.js) під Node: саме він дає UAFix і AniTube
 * заголовки Referer/X-Requested-With, яких не виставити з браузера телевізора.
 * Живий тест: RDX_LIVE=1 bun test service
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Subprocess } from "bun";
import { proxyTransport, setHttpTransport } from "../src/lib/net/http";
import { anitube } from "../src/lib/sources/anitube";
import { uafix } from "../src/lib/sources/uafix";

const LIVE = process.env.RDX_LIVE === "1";
const BASE = "http://127.0.0.1:8790";

describe.skipIf(!LIVE)("сервіс-проксі ТВ (RDX_LIVE=1)", () => {
  let proc: Subprocess | undefined;

  beforeAll(async () => {
    proc = Bun.spawn(["node", "tizen/service/index.js"], { stdout: "ignore", stderr: "ignore" });
    for (let i = 0; i < 30; i++) {
      try {
        if ((await Bun.fetch(`${BASE}/health`)).ok) break;
      } catch {
        await Bun.sleep(100);
      }
    }
    setHttpTransport(proxyTransport(BASE));
  });

  afterAll(() => proc?.kill());

  test("UAFix: потоки фільму й ліниві серії через проксі", async () => {
    const film = await uafix.details("https://uafix.net/films/pabynia-kate1/");
    expect(film.details.translators.length).toBeGreaterThan(0);
    const s = await uafix.resolveLazy!("page|0|https://uafix.net/serials/dekster-voskresinnja/season-01-episode-01/", "");
    expect(s.qualities[0].hlsUrl).toMatch(/\.m3u8/);
  }, 60_000);

  test("AniTube: плейлист озвучок і потік через проксі", async () => {
    const r = await anitube.details("https://anitube.in.ua/6088-chorna-konyushina-sezon-2.html");
    expect(r.details.translators.length).toBeGreaterThan(0);
    const hasStream = Boolean(r.details.initialStreams?.qualities[0]?.hlsUrl) || Object.keys(r.lazy).length > 0;
    expect(hasStream).toBe(true);
  }, 60_000);
});
