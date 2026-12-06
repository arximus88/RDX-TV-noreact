import "./happydom-compat";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { getText } from "../../src/lib/net/http";
import { parsePlayerjsHtml } from "../../src/lib/sources/playerjs";
import {
  buildUakinoCatalogUrl,
  buildUakinoDetails,
  buildUakinoPlaylistsUrl,
  buildUakinoSearchUrl,
  extractUakinoPlaylistsResponse,
  parseUakinoCards,
  parseUakinoDetailHtml,
  parseUakinoPlaylistsHtml,
  uakino,
  UAKINO_BASE,
  uakinoCardsToSearchItems,
  uakinoEntityType,
  uakinoSeasonNum,
} from "../../src/lib/sources/uakino";
import { mockRoutes, restoreDirectH2 } from "./mock-net";

const fx = (p: string) => readFileSync(new URL(`../fixtures/uakino/${p}`, import.meta.url), "utf8");
const LIVE = process.env.RDX_LIVE === "1";
const DETAIL_URL = "https://uakino.best/seriesss/comedy_series/37627-odnoklasnyky-1-sezon.html";
const FILM_IFRAME_URL = "https://uakino.best/filmy/genre_melodrama/20302-moye-velike-grecke-vesllya-3.html";

describe("uakino — дрібні правила", () => {
  test("URL-и, сезон із назви, тип за розділом", () => {
    expect(buildUakinoCatalogUrl("films")).toBe("https://uakino.best/filmy/");
    expect(buildUakinoCatalogUrl("series", 1)).toBe("https://uakino.best/seriesss/");
    expect(buildUakinoCatalogUrl("cartoons", 3)).toBe("https://uakino.best/cartoon/page/3/");
    expect(buildUakinoCatalogUrl("anime", 2, UAKINO_BASE + "/")).toBe("https://uakino.best/animeukr/page/2/");
    expect(buildUakinoSearchUrl(" Леді Дракон ")).toBe(
      "https://uakino.best/search/%D0%9B%D0%B5%D0%B4%D1%96%20%D0%94%D1%80%D0%B0%D0%BA%D0%BE%D0%BD/",
    );
    expect(buildUakinoPlaylistsUrl("37627")).toBe(
      "https://uakino.best/engine/ajax/playlists.php?news_id=37627&xfield=playlist",
    );
    expect(uakinoSeasonNum("Однокласники 1 сезон")).toBe(1);
    expect(uakinoSeasonNum("Троянди і гріхи 2 сезон")).toBe(2);
    expect(uakinoSeasonNum("Ріддік")).toBe(1);
    expect(uakinoEntityType("https://uakino.best/filmy/genre-action/1-x.html")).toBe("Фільм");
    expect(uakinoEntityType("https://uakino.best/seriesss/drama_series/2-x.html")).toBe("Серіал");
    expect(uakinoEntityType("https://uakino.best/cartoon/cartoonseries/3-x.html")).toBe("Мультсеріал");
    expect(uakinoEntityType("https://uakino.best/cartoon/features/4-x.html")).toBe("Мультфільм");
    expect(uakinoEntityType("https://uakino.best/animeukr/anime-ova/5-x.html")).toBe("Аніме");
  });

  test("JSON-відповідь playlists.php", () => {
    expect(extractUakinoPlaylistsResponse('{"success":true,"response":"<b>x</b>"}')).toBe("<b>x</b>");
    expect(extractUakinoPlaylistsResponse('{"success":false,"message":"ERR_NOT_DATA"}')).toBeUndefined();
    expect(extractUakinoPlaylistsResponse("error")).toBeUndefined();
    expect(extractUakinoPlaylistsResponse("<!DOCTYPE html><title>Just a moment...</title>")).toBeUndefined();
  });

  test("плейлист: вкладки озвучень, номери серій, сторонні плеєри пропущено", () => {
    const frag = `<div class="playlists-player">
      <div class="playlists-lists"><div class="playlists-items"><ul>
        <li data-id="0_0">Субтитри | X (1-3)</li><li data-id="0_1">Студія (1-2)</li>
        <li class="voice_crating"><span>Рейтинг озвучень</span></li></ul></div></div>
      <div class="playlists-videos"><div class="playlists-items"><ul>
        <li data-file="//ashdi.vip/vod/1" data-id="0_0" data-voice="X">Серія 1</li>
        <li data-file="//ashdi.vip/vod/2" data-id="0_0" data-voice="X">Серія 2</li>
        <li data-file="//ashdi.vip/vod/3" data-id="0_0" data-voice="X">Серія 3</li>
        <li data-file="https://ashdi.vip/vod/11" data-id="0_1" data-voice="Студія">Серія 1</li>
        <li data-file="https://moonanime.net/x" data-id="0_1" data-voice="Студія">Серія 2</li>
        <li data-file="https://ashdi.vip/vod/12" data-id="0_1" data-voice="Студія">Серія 2</li>
      </ul></div></div></div>`;
    expect(parseUakinoPlaylistsHtml(frag)).toEqual({
      kind: "series",
      voices: [
        { name: "Студія", episodes: [[1, "https://ashdi.vip/vod/11"], [2, "https://ashdi.vip/vod/12"]] },
        {
          name: "Субтитри | X",
          episodes: [[1, "https://ashdi.vip/vod/1"], [2, "https://ashdi.vip/vod/2"], [3, "https://ashdi.vip/vod/3"]],
        },
      ],
    });
  });
});

describe("uakino — живі сторінки (фікстури)", () => {
  test("каталог", () => {
    const cards = parseUakinoCards(fx("catalog.html"));
    expect(cards.length).toBeGreaterThanOrEqual(30);
    for (const c of cards) {
      expect(c.id).toMatch(/^uak-\d+$/);
      expect(c.url).toMatch(/^https:\/\/uakino\.best\/seriesss\/.+\/\d+-.+\.html$/);
      expect(c.poster).toMatch(/^https:\/\/uakino\.best\/uploads\//);
      expect(c.miscInfo).toMatch(/^(19|20)\d{2}$/);
      expect(c.entityType).toBe("Серіал");
      expect(c.source).toBe("uakino");
    }
    expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length);
    expect(cards.some((c) => /сезон/.test(c.title) && /сезон/.test(c.seriesInfo ?? ""))).toBe(true);
  });

  test("пошук", () => {
    const found = parseUakinoCards(fx("search.html"));
    expect(found.length).toBe(6);
    const series = found.find((c) => c.id === "uak-37627")!;
    expect(series).toMatchObject({
      url: DETAIL_URL,
      title: "Однокласники 1 сезон",
      entityType: "Серіал",
      miscInfo: "2006",
      rating: "7.6",
      seriesInfo: "1 сезон / 1-19 серія",
    });
    const film = found.find((c) => c.id === "uak-679")!;
    expect(film).toMatchObject({ title: "Однокласники", entityType: "Фільм", miscInfo: "2010" });
    expect(film.seriesInfo).toBeUndefined();
    expect(uakinoCardsToSearchItems(found)[0]).toMatchObject({ title: "Однокласники 1 сезон", year: "2006" });
  });

  test("сторінка серіалу", () => {
    const d = parseUakinoDetailHtml(fx("detail.html"), DETAIL_URL);
    expect(d.title).toBe("Однокласники 1 сезон");
    expect(d.origTitle).toBe("The Class 1 season");
    expect(d.newsId).toBe("37627");
    expect(d.iframeUrl).toBeUndefined();
    expect(d.poster).toBe("https://uakino.best/uploads/posts/2026-12/oekarepa.webp");
    expect(d.imdbRating).toBe("7.6");
    expect(d.description).toStartWith("Колишній сором'язливий школяр");
    expect(d.infoTable).toContainEqual(["Рік виходу", "2006"]);
    expect(d.infoTable).toContainEqual(["Жанр", "Комедії, Мелодрами"]);
    expect(d.infoTable.some(([k]) => k.startsWith("Доступно"))).toBe(false);
    expect(d.related.map((r) => r.title)).toEqual(["Квіткарка", "Маканай: Куховарство в будинку Майко", "Батьки"]);
    for (const r of d.related) {
      expect(r.entityType).toBe("Серіал");
      expect(r.url).toMatch(/^https:\/\/uakino\.best\/.+\/\d+-.+\.html$/);
      expect(r.url).not.toBe(DETAIL_URL);
      expect(r.title).not.toMatch(/постер|онлайн/);
    }
  });

  test("плейлист серіалу → сезон із назви, серії, ліниві потоки", () => {
    const playlist = parseUakinoPlaylistsHtml(extractUakinoPlaylistsResponse(fx("playlists.json"))!);
    expect(playlist.kind).toBe("series");
    expect(playlist.voices).toHaveLength(1);
    expect(playlist.voices[0].name).toBe("Новий Канал");
    expect(playlist.voices[0].episodes).toHaveLength(19);
    expect(playlist.voices[0].episodes[0]).toEqual([1, "https://ashdi.vip/vod/308394"]);

    const page = parseUakinoDetailHtml(fx("detail.html"), DETAIL_URL);
    const { result, initial } = buildUakinoDetails(page, DETAIL_URL, playlist);
    expect(result.details.id).toBe("uak-37627");
    expect(result.details.translators).toEqual([
      { id: "uakino:0", name: "Новий Канал", language: "uk", isActive: true, isPremium: false },
    ]);
    expect(result.details.seasons).toEqual([{ id: "1", title: "1 сезон" }]);
    expect(result.details.episodes).toHaveLength(19);
    expect(result.details.episodes[18]).toEqual({ seasonId: "1", episodeId: "19", title: "Серія 19" });
    expect(result.lazy["uakino:0|1|19"]).toBe("embed|https://ashdi.vip/vod/308412");
    expect(initial).toEqual({ key: "uakino:0|1|1", embedUrl: "https://ashdi.vip/vod/308394" });
  });

  test("кілька озвучень: субтитри в кінці, серії — об'єднання", () => {
    const playlist = parseUakinoPlaylistsHtml(extractUakinoPlaylistsResponse(fx("playlists-multi.json"))!);
    expect(playlist.voices.map((v) => v.name)).toEqual(["Рідний Голос", "VRdub", "Субтитри | Рідний Голос"]);
    for (const v of playlist.voices) expect(v.episodes).toHaveLength(11);
    const page = parseUakinoDetailHtml("<h1><span class='solototle'>Бос 2 сезон</span></h1>", "https://uakino.best/animeukr/anime-series/36316-x-2-sezon.html");
    const { result } = buildUakinoDetails(page, "https://uakino.best/animeukr/anime-series/36316-x-2-sezon.html", playlist);
    expect(result.details.translators.map((t) => t.id)).toEqual(["uakino:0", "uakino:1", "uakino:2"]);
    expect(result.details.seasons).toEqual([{ id: "2", title: "2 сезон" }]);
    expect(Object.keys(result.lazy)).toHaveLength(33);
    expect(result.lazy["uakino:1|2|11"]).toMatch(/^embed\|https:\/\/ashdi\.vip\/vod\/\d+$/);
  });

  test("фільм із плейлистом: кожен пункт — окреме озвучення, без сезонів", () => {
    const playlist = parseUakinoPlaylistsHtml(extractUakinoPlaylistsResponse(fx("playlists-film.json"))!);
    expect(playlist.kind).toBe("film");
    expect(playlist.voices.map((v) => v.name)).toEqual([
      "LeDoyen (Розширена версія)",
      "ICTV (Розширена версія)",
      "Cine+ (Розширена версія)",
      "LeDoyen (Театральна версія)",
    ]);
    const url = "https://uakino.best/filmy/genre-action/1065-rddk.html";
    const { result, initial } = buildUakinoDetails(parseUakinoDetailHtml("<h1>Ріддік</h1>", url), url, playlist);
    expect(result.details.seasons).toEqual([]);
    expect(result.details.episodes).toEqual([]);
    expect(result.lazy).toEqual({
      "uakino:0|1|1": "embed|https://ashdi.vip/vod/3062",
      "uakino:1|1|1": "embed|https://ashdi.vip/vod/307978",
      "uakino:2|1|1": "embed|https://ashdi.vip/vod/307977",
      "uakino:3|1|1": "embed|https://ashdi.vip/vod/307979",
    });
    expect(initial?.key).toBe("uakino:0|1|1");
  });

  test("фільм з iframe-плеєром на сторінці (без плейлиста)", () => {
    const page = parseUakinoDetailHtml(fx("film-iframe.html"), FILM_IFRAME_URL);
    expect(page.title).toBe("Моє велике грецьке весілля 3");
    expect(page.newsId).toBe("");
    expect(page.iframeUrl).toBe("https://ashdi.vip/vod/307981");
    expect(page.imdbRating).toBe("5.2");
    const { result, initial } = buildUakinoDetails(page, FILM_IFRAME_URL, undefined);
    expect(result.details.translators.map((t) => [t.id, t.name])).toEqual([["uakino:0", "Українська"]]);
    expect(result.details.seasons).toEqual([]);
    expect(result.lazy).toEqual({ "uakino:0|1|1": "embed|https://ashdi.vip/vod/307981" });
    expect(initial?.embedUrl).toBe("https://ashdi.vip/vod/307981");
  });

  test("embed ashdi.vip → m3u8", () => {
    const s = parsePlayerjsHtml(fx("embed.html"), "uakino", "Українська")?.defaultStream;
    expect(s?.qualities[0].hlsUrl).toMatch(/^https:\/\/ashdi\.vip\/.+\/index\.m3u8$/);
  });
});

describe("uakino — details() з підміненою мережею", () => {
  afterEach(() => mockRoutes({}));

  test("сторінка + плейлист + перший потік, заголовки запитів", async () => {
    const calls = mockRoutes({
      [DETAIL_URL]: () => fx("detail.html"),
      [buildUakinoPlaylistsUrl("37627")]: () => fx("playlists.json"),
      "https://ashdi.vip/vod/308394": () => fx("embed.html"),
    });
    const r = await uakino.details(DETAIL_URL);
    expect(r.details.title).toBe("Однокласники 1 сезон");
    expect(r.details.translators).toHaveLength(1);
    expect(r.details.initialStreams?.qualities[0].hlsUrl).toContain("ashdi.vip");
    expect(r.streams["uakino:0|1|1"]).toBe(r.details.initialStreams!);

    const page = calls.find(([u]) => u === DETAIL_URL)!;
    expect(page[1].direct).toBe(true);
    expect(page[1].headers?.["Accept-Language"]).toContain("uk");
    const ajax = calls.find(([u]) => u.includes("playlists.php"))!;
    expect(ajax[1].direct).toBe(true);
    expect(ajax[1].headers?.["X-Requested-With"]).toBe("XMLHttpRequest");
    expect(ajax[1].referer).toBe(DETAIL_URL);

    const s = await uakino.resolveLazy!("embed|https://ashdi.vip/vod/308394", DETAIL_URL);
    expect(s.qualities[0].hlsUrl).toMatch(/\.m3u8$/);
  });

  test("плейлист недоступний — лише метадані", async () => {
    mockRoutes({ [DETAIL_URL]: () => fx("detail.html") });
    const r = await uakino.details(DETAIL_URL);
    expect(r.details.title).toBe("Однокласники 1 сезон");
    expect(r.details.translators).toEqual([]);
    expect(r.lazy).toEqual({});
  });

  test("каталог, пошук і жанр", async () => {
    const calls = mockRoutes({
      "https://uakino.best/seriesss/page/2/": () => fx("catalog.html"),
      [buildUakinoSearchUrl("однокласники")]: () => fx("search.html"),
    });
    expect((await uakino.catalog({ category: "series", page: 2 })).length).toBeGreaterThan(30);
    expect(await uakino.catalog({ category: "series", genre: "comedy" })).toEqual([]);
    expect((await uakino.search("однокласники")).length).toBe(6);
    expect((await uakino.autocomplete("однокласники"))[0].title).toBe("Однокласники 1 сезон");
    expect(await uakino.search("   ")).toEqual([]);
    expect(calls.every(([, o]) => o.direct === true)).toBe(true);
  });
});

describe.skipIf(!LIVE)("uakino — живі запити (RDX_LIVE=1, HTTP/2)", () => {
  beforeAll(restoreDirectH2);

  test("каталог усіх розділів", async () => {
    for (const category of ["films", "series", "cartoons", "anime"] as const) {
      const cards = await uakino.catalog({ category, page: 2 });
      expect(cards.length).toBeGreaterThan(10);
    }
  }, 60_000);

  test("пошук", async () => {
    const found = await uakino.search("Однокласники");
    expect(found.some((c) => c.id === "uak-37627")).toBe(true);
  }, 30_000);

  test("серіал: плейлист і серія до m3u8", async () => {
    const r = await uakino.details(DETAIL_URL);
    expect(r.details.title).toBe("Однокласники 1 сезон");
    expect(r.details.translators.length).toBeGreaterThan(0);
    expect(r.details.episodes.length).toBeGreaterThanOrEqual(19);
    expect(r.details.initialStreams?.qualities[0].hlsUrl).toMatch(/\.m3u8/);

    const s = await uakino.resolveLazy!(r.lazy["uakino:0|1|2"], DETAIL_URL);
    const master = s.qualities[0].hlsUrl!;
    // ashdi інколи віддає адресу з явним портом: https://ashdi.vip:443/…
    expect(master).toMatch(/^https:\/\/ashdi\.vip(?::443)?\/.+\.m3u8/);
    expect(await getText(master)).toStartWith("#EXTM3U");
  }, 60_000);

  test("фільм з iframe-плеєром", async () => {
    const r = await uakino.details(FILM_IFRAME_URL);
    expect(r.details.translators).toHaveLength(1);
    expect(r.details.initialStreams?.qualities[0].hlsUrl).toMatch(/\.m3u8/);
  }, 60_000);
});
