import "./happydom-compat";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { request } from "../../src/lib/net/http";
import {
  buildUafixCatalogUrl,
  extractUafixPlayerIframes,
  parseUafixCatalogCards,
  parseUafixDetailHtml,
  parseUafixSearchCards,
  splitTitleAndOrig,
  UAFIX_BASE,
  uafix,
  uafixCardsToSearchItems,
} from "../../src/lib/sources/uafix";
import { mockRoutes, restoreDirect } from "./mock-net";

const fx = (p: string) => readFileSync(new URL(`../fixtures/uafix/${p}`, import.meta.url), "utf8");
const LIVE = process.env.RDX_LIVE === "1";

describe("uafix — порт Rust-тестів", () => {
  test("test_parse_uafix_catalog_and_search_cards", () => {
    const catHtml = `
        <div class="video-item with-mask new-item">
            <div class="vi-in">
                <a class="vi-img img-resp-h" href="https://uafix.net/films/pabynia-kate1/" alt="Падіння кита / Whalefall">
                    <img class="lazy" src="/templates/uaflix/images/lazy-poster.png" data-src="/uploads/posts/2026-11/1796074285_1.jpg" alt="Падіння кита / Whalefall" />
                    <div class="vi-desc"><div class="vi-title">Падіння кита</div></div>
                </a>
            </div>
        </div>
        <div class="video-item">
            <div class="vi-in">
                <a class="vi-img" href="/serials/persi-dzhekson/" alt="Персі Джексон / Percy Jackson">
                    <img src="/uploads/posts/2026-01/pj.jpg" />
                    <div class="vi-desc"><div class="vi-title">Персі Джексон</div></div>
                </a>
            </div>
        </div>`;
    const cards = parseUafixCatalogCards(catHtml, UAFIX_BASE, "Фільм");
    expect(cards).toHaveLength(2);
    expect(cards[0].id).toBe("uf-pabynia-kate1");
    expect(cards[0].title).toBe("Падіння кита");
    expect(cards[0].miscInfo).toBe("Whalefall");
    expect(cards[0].poster).toBe("https://uafix.net/uploads/posts/2026-11/1796074285_1.jpg");
    expect(cards[0].entityType).toBe("Фільм");
    expect(cards[1].entityType).toBe("Серіал");
    expect(cards[1].source).toBe("uafix");

    const searchHtml = `
        <a class="sres-wrap clearfix" href="https://uafix.net/films/finding-harry/">
            <div class="sres-img"><img src="/uploads/posts/2026-04/hp.jpg" /></div>
            <div class="sres-text">
                <h2>Світ Гаррі Поттера / Finding Harry</h2>
                <div class="sres-desc">Опис фільму 2026 року...</div>
            </div>
        </a>`;
    const scards = parseUafixSearchCards(searchHtml, UAFIX_BASE);
    expect(scards).toHaveLength(1);
    expect(scards[0].title).toBe("Світ Гаррі Поттера");
    expect(scards[0].miscInfo).toBe("2026 • Finding Harry");
    expect(scards[0].poster).toBe("https://uafix.net/uploads/posts/2026-04/hp.jpg");
  });

  test("test_parse_uafix_movie_and_series_detail_html", () => {
    const html = `
        <html>
        <head><meta property="og:image" content="https://uafix.net/uploads/posts/2026-11/poster.jpg"/></head>
        <body>
            <h1 id="ftitle">Падіння кита дивитись онлайн</h1>
            <span class="eng-rus">Whalefall</span>
            <span class="rat-imdb">6.6</span>
            <div class="fposter2"><img src="/templates/uaflix/images/lazy-poster.png" data-src="/uploads/posts/2026-11/poster.jpg" /></div>
            <div itemprop="description">  У центрі історії аквалангіст.  </div>
            <ul id="finfo">
                <li><span>Рік виходу:</span> 2026</li>
                <li><span>Жанр:</span> драма, трилер</li>
            </ul>
            <div class="tabs-sel">
                <span class="tabs-link">Дивитись онлайн</span>
                <span class="tabs-link">Плеєр #2 (субтитри)</span>
            </div>
            <div class="tabs-b"><iframe src="https://zetvideo.net/vod/75566"></iframe></div>
            <div class="tabs-b"><iframe src="https://zetvideo.net/vod/75678"></iframe></div>
        </body>
        </html>`;
    const d = parseUafixDetailHtml(html, "https://uafix.net/films/pabynia-kate1/", UAFIX_BASE);
    expect(d.title).toBe("Падіння кита");
    expect(d.origTitle).toBe("Whalefall");
    expect(d.imdbRating).toBe("6.6");
    expect(d.poster).toBe("https://uafix.net/uploads/posts/2026-11/poster.jpg");
    expect(d.description).toBe("У центрі історії аквалангіст.");
    expect(d.infoTable).toHaveLength(2);
    expect(d.movieIframes).toHaveLength(2);
    expect(d.movieIframes[0][0]).toBe("Українська");
    expect(d.movieIframes[1][0]).toBe("Субтитри");
    expect(d.episodeLinks).toEqual([]);
  });

  test("test_parse_uafix_skips_announced_episodes_with_premiere_badge", () => {
    const html = `
        <html><body>
            <h1 id="ftitle">Декстер: Воскресіння</h1>
            <div class="video-item with-mask">
                <a class="vi-img img-resp-h" href="https://uafix.net/serials/dekster-voskresinnja/season-02-episode-05/">
                    <div class="vi-desc"><div class="vi-title">Сезон 2 Серія 5</div></div>
                </a>
            </div>
            <div class="video-item with-mask">
                <a class="vi-img img-resp-h" href="https://uafix.net/serials/dekster-voskresinnja/season-02-episode-06/">
                    <div class="vi-desc"><div class="vi-title">Прем'єра. 05.12.2026<br>Сезон 2 Серія 6</div></div>
                </a>
            </div>
            <div class="video-item with-mask">
                <a class="vi-img img-resp-h" href="https://uafix.net/serials/dekster-voskresinnja/season-02-episode-07/">
                    <div class="vi-desc"><div class="vi-title">Прем'єра. 12.12.2026<br>Сезон 2 Серія 7</div></div>
                </a>
            </div>
        </body></html>`;
    const d = parseUafixDetailHtml(html, "https://uafix.net/serials/dekster-voskresinnja/", UAFIX_BASE);
    expect(d.episodeLinks).toHaveLength(1);
    expect(d.episodeLinks[0][0]).toBe(2);
    expect(d.episodeLinks[0][1]).toBe(5);
  });
});

describe("uafix — дрібні правила", () => {
  test("splitTitleAndOrig: ASCII-регістр, порожні частини", () => {
    expect(splitTitleAndOrig("Matrix / MATRIX / The Matrix", "Matrix")).toEqual(["Matrix", "The Matrix"]);
    expect(splitTitleAndOrig(" / ", "Fallback ")).toEqual(["Fallback", ""]);
    expect(splitTitleAndOrig("Укр / Orig", "")).toEqual(["Укр", "Orig"]);
    // eq_ignore_ascii_case не зрівнює кирилицю різного регістру.
    expect(splitTitleAndOrig("Кіт / КІТ", "Кіт")).toEqual(["Кіт", "КІТ"]);
  });

  test("URL каталогу", () => {
    expect(buildUafixCatalogUrl(UAFIX_BASE, "films")).toBe("https://uafix.net/films/");
    expect(buildUafixCatalogUrl(UAFIX_BASE, "films", "horror", undefined, 2)).toBe("https://uafix.net/films/films_horror/page/2/");
    expect(buildUafixCatalogUrl(UAFIX_BASE, "series", "horror")).toBe("https://uafix.net/serials/");
    expect(buildUafixCatalogUrl(UAFIX_BASE, "anime")).toBe("https://uafix.net/anime/");
    expect(buildUafixCatalogUrl(UAFIX_BASE + "/", "new")).toBe("https://uafix.net/films/new_netflix_ua/");
    expect(buildUafixCatalogUrl(UAFIX_BASE, "new", "cartoons", "popular", 3)).toBe("https://uafix.net/cartoons/page/3/");
  });

  test("мітки вкладок: «Плеєр 1», порожні, без вкладок", () => {
    const html = `<div class="tabs-sel"><span class="tabs-link">Плеєр 1</span><span class="tabs-link">  Дубляж  </span></div>
      <div class="tabs-b"><iframe src="//ashdi.vip/vod/1"></iframe></div>
      <div class="tabs-b"><iframe src="https://www.youtube.com/embed/x"></iframe></div>
      <div class="tabs-b"><iframe src="/embed/2"></iframe></div>
      <div class="tabs-b"><iframe src="https://ashdi.vip/vod/1"></iframe></div>
      <div class="tabs-b"><iframe src="https://tortuga.wtf/vod/3"></iframe></div>`;
    expect(extractUafixPlayerIframes(html)).toEqual([
      ["Українська", "https://ashdi.vip/vod/1"],
      ["Дубляж", "https://uafix.net/embed/2"],
      ["Озвучення 3", "https://tortuga.wtf/vod/3"],
    ]);
    // Без .tabs-b — будь-які iframe, включно з data-src.
    expect(extractUafixPlayerIframes(`<iframe data-src="https://zetvideo.net/vod/9"></iframe>`)).toEqual([
      ["Українська", "https://zetvideo.net/vod/9"],
    ]);
  });
});

describe("uafix — живі сторінки (фікстури)", () => {
  test("каталоги", () => {
    const films = parseUafixCatalogCards(fx("catalog-films.html"), UAFIX_BASE, "Фільм");
    expect(films.length).toBeGreaterThanOrEqual(10);
    for (const c of films) {
      expect(c.id).toMatch(/^uf-[\w-]+$/);
      expect(c.url).toMatch(/^https:\/\/uafix\.net\/[a-z_]+\/.+\/$/);
      expect(c.poster).not.toContain("lazy-poster");
    }
    expect(films.find((c) => c.id === "uf-pabynia-kate1")).toMatchObject({ title: "Падіння кита", miscInfo: "Whalefall" });

    const series = parseUafixCatalogCards(fx("catalog-series.html"), UAFIX_BASE, "Серіал");
    expect(series.length).toBeGreaterThanOrEqual(10);
    expect(series.every((c) => c.entityType === "Серіал")).toBe(true);
    expect(series.some((c) => c.id === "uf-dekster-voskresinnja")).toBe(true);
  });

  test("пошук", () => {
    const cards = parseUafixSearchCards(fx("search.html"));
    expect(cards[0]).toMatchObject({ id: "uf-pabynia-kate1", title: "Падіння кита", miscInfo: "Whalefall" });
    expect(uafixCardsToSearchItems(cards)[0]).toMatchObject({ title: "Падіння кита", origTitle: "Whalefall" });
  });

  test("сторінка фільму", () => {
    const d = parseUafixDetailHtml(fx("film.html"), "https://uafix.net/films/pabynia-kate1/");
    expect(d.title).toBe("Падіння кита");
    expect(d.origTitle).toBe("Whalefall");
    expect(d.imdbRating).toBe("6.6");
    expect(d.poster).toBe("https://uafix.net/uploads/posts/2026-11/1796074285_1.jpg");
    expect(d.description.length).toBeGreaterThan(100);
    expect(d.infoTable).toContainEqual(["Жанр", "пригоди, драма, жахи, трилер"]);
    expect(d.movieIframes).toEqual([
      ["Українська", "https://zetvideo.net/vod/75566"],
      ["Субтитри", "https://zetvideo.net/vod/75678"],
    ]);
    expect(d.episodeLinks).toEqual([]);
  });

  test("сторінка серіалу: серії відсортовані, анонс відкинуто", () => {
    const d = parseUafixDetailHtml(fx("series.html"), "https://uafix.net/serials/dekster-voskresinnja/");
    expect(d.title).toBe("Декстер: Воскресіння");
    expect(d.movieIframes).toEqual([]);
    const se = d.episodeLinks.map(([s, e]) => `${s}x${e}`);
    expect(se.slice(0, 3)).toEqual(["1x1", "1x2", "1x3"]);
    expect(se).toContain("1x10");
    // S2E7 на сторінці з плашкою «Прем'єра. 12.12.2026».
    expect(se).not.toContain("2x7");
    expect(d.episodeLinks[0][2]).toBe("https://uafix.net/serials/dekster-voskresinnja/season-01-episode-01/");
  });

  test("сторінка серії: трейлер YouTube пропущено", () => {
    expect(extractUafixPlayerIframes(fx("episode.html"))).toEqual([["Українська", "https://zetvideo.net/vod/21012"]]);
  });
});

describe("uafix — details() і resolveLazy() з підміненою мережею", () => {
  afterEach(restoreDirect);

  const files: Record<string, string> = {
    "https://uafix.net/serials/dekster-voskresinnja/": "series.html",
    "https://uafix.net/serials/dekster-voskresinnja/season-01-episode-01/": "episode.html",
    "https://zetvideo.net/vod/21012": "episode-embed.html",
    "https://uafix.net/films/pabynia-kate1/": "film.html",
    "https://zetvideo.net/vod/75566": "film-embed.html",
    "https://zetvideo.net/vod/75678": "film-embed.html",
  };
  const mock = () => mockRoutes(Object.fromEntries(Object.entries(files).map(([u, f]) => [u, () => fx(f)])));

  test("серіал: вкладки з першої серії, ліниві потоки, Referer-підказки", async () => {
    const calls = mock();
    const r = await uafix.details("https://uafix.net/serials/dekster-voskresinnja/");
    expect(r.details.id).toBe("uf-dekster-voskresinnja");
    expect(r.details.seasons.map((s) => s.id)).toEqual(["1", "2"]);
    expect(r.details.translators).toEqual([
      { id: "uafix:0", name: "Українська", language: "uk", isActive: true, isPremium: false },
    ]);
    expect(r.lazy["uafix:0|1|2"]).toBe("page|0|https://uafix.net/serials/dekster-voskresinnja/season-01-episode-02/");
    expect(r.streams["uafix:0|1|1"].qualities[0].hlsUrl).toContain("dexter_resurrection_s01e01");
    expect(r.details.initialStreams).toBe(r.streams["uafix:0|1|1"]);
    // zetvideo без Referer віддає 404 — referer передається як підказка (працює лише через dev-проксі).
    expect(calls.find(([u]) => u === "https://zetvideo.net/vod/21012")?.[1].referer).toBe(
      "https://uafix.net/serials/dekster-voskresinnja/season-01-episode-01/",
    );

    const s = await uafix.resolveLazy!("page|0|https://uafix.net/serials/dekster-voskresinnja/season-01-episode-01/", "");
    expect(s.qualities[0].hlsUrl).toContain("dexter_resurrection_s01e01");
    await expect(uafix.resolveLazy!("embed|x", "")).rejects.toThrow("Невідомий формат потоку");
  });

  test("фільм: кожна вкладка — окремий перекладач", async () => {
    mock();
    const r = await uafix.details("https://uafix.net/films/pabynia-kate1/");
    expect(r.details.translators.map((t) => [t.id, t.name, t.isActive])).toEqual([
      ["uafix:0", "Українська", true],
      ["uafix:1", "Субтитри", false],
    ]);
    expect(Object.keys(r.streams).sort()).toEqual(["uafix:0|1|1", "uafix:1|1|1"]);
    expect(r.lazy).toEqual({});
  });

  test("помилка сторінки тайтлу пробрасується", async () => {
    mock();
    await expect(uafix.details("https://uafix.net/films/nema/")).rejects.toThrow("HTTP 404");
  });
});

describe.skipIf(!LIVE)("uafix — живі запити (RDX_LIVE=1)", () => {
  beforeAll(restoreDirect);

  test("каталог, пошук і сторінки (без потоків)", async () => {
    const films = await uafix.catalog({ category: "films" });
    expect(films.length).toBeGreaterThan(5);
    const found = await uafix.search("Падіння кита");
    expect(found.some((c) => c.id === "uf-pabynia-kate1")).toBe(true);
    const series = await uafix.details("https://uafix.net/serials/dekster-voskresinnja/");
    expect(series.details.episodes.length).toBeGreaterThan(5);
  }, 60_000);

  // ВІДОМА ПРОБЛЕМА ТВ: zetvideo.net без заголовка Referer віддає 404 замість Playerjs,
  // а на ТВ Referer виставити не можна. Тест «падає очікувано»; коли з'явиться обхід — стане червоним.
  test.failing("ВІДОМА ПРОБЛЕМА ТВ: потоки фільму й серії без Referer", async () => {
    const film = await uafix.details("https://uafix.net/films/pabynia-kate1/");
    expect(film.details.translators.length).toBeGreaterThan(0);
    const s = await uafix.resolveLazy!("page|0|https://uafix.net/serials/dekster-voskresinnja/season-01-episode-01/", "");
    expect(s.qualities[0].hlsUrl).toMatch(/\.m3u8/);
  }, 60_000);

  test("контроль: zetvideo з Referer віддає Playerjs", async () => {
    const res = await request("https://zetvideo.net/vod/75566", { headers: { Referer: "https://uafix.net/" } });
    expect(res.text).toContain("Playerjs");
  }, 30_000);
});
