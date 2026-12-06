import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setHttpTransport, type HttpTransport } from "../../src/lib/net/http";
import {
  UASERIALS_BASE,
  buildCatalogUrl,
  buildSearchUrl,
  cardsToSearchItems,
  cleanElementText,
  collectEmbedStreams,
  decodeTortugaString,
  decryptPlayerTag,
  getCatalog,
  getDetailsWithStreams,
  normalizeUrl,
  parseCatalogCards,
  parseDetailsPage,
  parsePlayerTabs,
  parseSearchCards,
  parseSubtitles,
  parseTortugaEmbed,
  uaserials,
} from "../../src/lib/sources/uaserials";

// happy-dom інакше логує помилку на кожен <link rel="stylesheet"> у збережених сторінках.
(globalThis as { happyDOM?: { settings: { handleDisabledFileLoadingAsSuccess: boolean } } }).happyDOM!.settings.handleDisabledFileLoadingAsSuccess = true;

const FIX = `${import.meta.dir}/../fixtures/uaserials/`;
const fixture = (name: string) => Bun.file(FIX + name).text();

/**
 * Еквівалент прямого транспорту http.ts — щоб повернути його після моків.
 * `Bun.fetch`, а не глобальний `fetch`: tests/setup.ts реєструє happy-dom, і той підміняє
 * глобальний `fetch` своїм із політикою same-origin (крос-доменні запити блокуються).
 */
const realTransport: HttpTransport = async (url, opts) => {
  const res = await Bun.fetch(url, { method: opts.method ?? "GET", headers: opts.headers, body: opts.body });
  return { status: res.status, ok: res.ok, url: res.url || url, text: await res.text() };
};

function mockTransport(routes: Record<string, string>, log: Array<{ url: string; referer?: string }> = []): HttpTransport {
  return async (url, opts) => {
    log.push({ url, referer: opts.referer });
    const file = routes[url];
    if (file === undefined) return { status: 404, ok: false, url, text: "" };
    return { status: 200, ok: true, url, text: await fixture(file) };
  };
}

afterAll(() => setHttpTransport(realTransport));

/** Інверсія decode_tortuga_string — як у Rust-тестах. */
function encodeTortuga(plain: string, seed: number): string {
  const bytes = new TextEncoder().encode(plain);
  let bin = String.fromCharCode(seed);
  bytes.forEach((b, idx) => {
    const k = (seed + ((7 * (idx % 256)) & 0xff) + 13) & 0xff;
    bin += String.fromCharCode(b ^ k);
  });
  return `${btoa(bin)}==`;
}

// ─────────────── порт #[cfg(test)] з uaserials.rs ───────────────

describe("uaserials.rs tests", () => {
  test("test_tortuga_xor_decode", () => {
    const plain = "https://calypso.tortuga.tw/hls/test/index.m3u8";
    expect(decodeTortugaString(encodeTortuga(plain, 0x2a))).toBe(plain);
  });

  test("test_build_catalog_url_filters_and_genres", () => {
    expect(buildCatalogUrl(UASERIALS_BASE, "films", "horror")).toBe("https://uaserials.com/films/f/cat=34/");
    expect(buildCatalogUrl(UASERIALS_BASE, "series", "fiction", "popular", 2)).toBe(
      "https://uaserials.com/series/f/cat=3/imdb=7.5;10/page/2/",
    );
    expect(buildCatalogUrl(UASERIALS_BASE, "cartoons", "cartoon_series")).toBe("https://uaserials.com/cartoons/");
    expect(buildCatalogUrl(UASERIALS_BASE, "animation")).toBe("https://uaserials.com/anime/");
  });

  test("test_parse_uaserials_catalog_and_search_cards", () => {
    const catalogHtml = `
        <div class="short-item k592eab width-16">
            <div class="short-cols fx-row">
                <a class="short-img img-fit" href="https://uaserials.com/12865-12-12-12.html" data-ml>
                    <img class="lazyload" data-src="https://uaserials.com/posters/12865.jpg" src="/media/default.png" alt="12 12 12">
                    <div class="short-label short-label-level-1"><span>1 сезон</span></div>
                    <div class="short-label short-label-level-2"><span>4 серії з 8</span></div>
                </a>
                <div class="th-title truncate">12 12 12</div>
                <div class="th-title-oname truncate">Twelve</div>
            </div>
        </div>`;
    const cards = parseCatalogCards(catalogHtml, UASERIALS_BASE, "Фільм");
    expect(cards.length).toBe(1);
    expect(cards[0]!.id).toBe("uas_12865");
    expect(cards[0]!.entityType).toBe("Серіал");
    expect(cards[0]!.seriesInfo).toBe("1 сезон, 4 серії з 8");
    expect(cards[0]!.miscInfo).toBe("Twelve");
    expect(cards[0]!.source).toBe("uaserials");
    expect(cards[0]!.altUrls).toEqual([]);

    const searchHtml = `
        <a class="uas-card" href="https://uaserials.com/5427-dyuna-2021.html" data-uas-id="5427">
            <span class="uas-card__poster">
                <img class="uas-card__img lazyload" data-src="/posters/5427.jpg" src="/media/default.png" />
                <span class="uas-card__rating">8.0</span>
                <span class="uas-card__year">2021</span>
            </span>
            <span class="uas-card__body">
                <span class="uas-card__title"><mark>Дюна</mark></span>
                <span class="uas-card__orig">Dune: Part One</span>
            </span>
        </a>`;
    const s = parseSearchCards(searchHtml, UASERIALS_BASE);
    expect(s.length).toBe(1);
    expect(s[0]!.id).toBe("uas_5427");
    expect(s[0]!.title).toBe("Дюна");
    expect(s[0]!.poster).toBe("https://uaserials.com/posters/5427.jpg");
    expect(s[0]!.rating).toBe("8.0");
    expect(s[0]!.miscInfo).toBe("2021 • Dune: Part One");
  });

  test("test_parse_tortuga_series_tree_and_subtitles", () => {
    const treeJson =
      '[{"title":"Сезон 1","number":"1","season":"1","folder":[{"id":"1-1","title":"Серія 1","number":"1","file":"{ТакТребаПродакшн}https://cdn.example.com/a.m3u8(subtitle:[Українські]https://cdn.example.com/a.vtt);{Струґачка}https://cdn.example.com/b.m3u8(subtitle:)"}]}]';
    const html = `new TortugaCore({id:"x",file:"${encodeTortuga(treeJson, 0x55)}",skin:"uaserials"});`;
    const r = parseTortugaEmbed(html)!;
    expect(r).not.toBeNull();
    expect(r.translators.map((t) => t.name)).toEqual(["ТакТребаПродакшн", "Струґачка"]);
    expect(r.seasons.length).toBe(1);
    expect(r.episodes.length).toBe(1);
    const s0 = r.streams["uas:0|1|1"]!;
    expect(s0.qualities[0]!.hlsUrl).toBe("https://cdn.example.com/a.m3u8");
    expect(s0.subtitles.length).toBe(1);
    expect(s0.subtitles[0]!.url).toBe("https://cdn.example.com/a.vtt");
    expect(r.defaultStream).toBeDefined();
  });

  test("test_parse_uaserials_player_tab_with_episodes_array", () => {
    const json = `[
      {
        "tabName": "Плеєр",
        "autoswitch": false,
        "episodes": [
          {"title": "1+1", "url": "https://tortuga.tw/vod/5775"},
          {"title": "Новий канал", "url": "https://tortuga.tw/vod/133067"},
          {"title": "Дубляж", "url": "https://tortuga.tw/vod/133066"}
        ]
      },
      {"tabName": "Трейлер", "url": "https://tortuga.tw/vod/5774"}
    ]`;
    const tabs = parsePlayerTabs(json)!;
    expect(tabs.length).toBe(2);
    expect(tabs[0]!.episodes.length).toBe(3);
    expect(tabs[0]!.episodes[0]!.title).toBe("1+1");
    expect(tabs[0]!.episodes[2]!.url).toBe("https://tortuga.tw/vod/133066");
    expect(tabs[1]!.url).toBe("https://tortuga.tw/vod/5774");
  });
});

// ─────────────── чисті функції: крайні випадки ───────────────

describe("утиліти", () => {
  test("normalizeUrl", () => {
    expect(normalizeUrl("  //cdn.x/a.jpg ", "https://b.com/")).toBe("https://cdn.x/a.jpg");
    expect(normalizeUrl("/a.jpg", "https://b.com///")).toBe("https://b.com/a.jpg");
    expect(normalizeUrl("a.jpg", "https://b.com")).toBe("https://b.com/a.jpg");
    expect(normalizeUrl("http://x/a", "https://b.com")).toBe("http://x/a");
    expect(normalizeUrl("   ", "https://b.com")).toBe("");
  });

  test("buildCatalogUrl: new/home, аніме ігнорує popular, невідомий жанр", () => {
    expect(buildCatalogUrl(UASERIALS_BASE, "home")).toBe("https://uaserials.com/");
    expect(buildCatalogUrl(UASERIALS_BASE, "new", "series", "popular", 3)).toBe(
      "https://uaserials.com/series/f/imdb=7.5;10/page/3/",
    );
    expect(buildCatalogUrl(UASERIALS_BASE, "new", "anime", "popular")).toBe("https://uaserials.com/anime/");
    expect(buildCatalogUrl(UASERIALS_BASE, "anime", "drama", "popular")).toBe("https://uaserials.com/anime/");
    expect(buildCatalogUrl(UASERIALS_BASE, "films", "reality", undefined, 1)).toBe("https://uaserials.com/films/");
    expect(buildCatalogUrl(UASERIALS_BASE, "films", "toString")).toBe("https://uaserials.com/films/");
    expect(buildCatalogUrl(UASERIALS_BASE, "cartoons", "romance")).toBe("https://uaserials.com/fcartoon/");
  });

  test("buildSearchUrl кодує як urlencoding (включно з !'()*)", () => {
    expect(buildSearchUrl(UASERIALS_BASE, "  Дюна (2021)! ")).toBe(
      "https://uaserials.com/index.php?do=search&subaction=search&story=%D0%94%D1%8E%D0%BD%D0%B0%20%282021%29%21",
    );
  });

  test("decodeTortugaString: btoa уже з паддінгом + '==', погані дані", () => {
    // 'ab' → 3 байти (seed + 2) → btoa без паддінгу; 'a' → 2 байти → btoa з '='.
    expect(decodeTortugaString(encodeTortuga("ab", 1))).toBe("ab");
    expect(decodeTortugaString(encodeTortuga("a", 1))).toBe("a");
    expect(decodeTortugaString(encodeTortuga("Серія", 200))).toBe("Серія");
    expect(decodeTortugaString("")).toBeNull();
    expect(decodeTortugaString("QQ==")).toBeNull(); // 1 байт < 2
    expect(decodeTortugaString("!!!!")).toBeNull();
  });

  test("parseSubtitles: мітка за замовчуванням і дублікати", () => {
    expect(parseSubtitles(" [Англ]https://a/en.vtt,https://a/ua.vtt,[x]https://a/ua.vtt ")).toEqual([
      { label: "Англ", url: "https://a/en.vtt" },
      { label: "Українські", url: "https://a/ua.vtt" },
    ]);
  });

  test("parseTortugaEmbed: фільм — чистий URL з fallbackDub, кілька {dub} і порожній результат", () => {
    const single = `file: "${encodeTortuga("https://h/a.m3u8", 9)}"`;
    const r1 = parseTortugaEmbed(single, "  Дубляж  ")!;
    expect(r1.translators).toEqual([
      { id: "uas:0", name: "Дубляж", language: "Українська", isActive: true, isPremium: false },
    ]);
    expect(r1.streams["uas:0|1|1"]!.qualities[0]!.hlsUrl).toBe("https://h/a.m3u8");

    const multi = `x.file = 1; new TortugaCore({file:"${encodeTortuga("{A}https://h/1.m3u8;{B}https://h/2.m3u8(subtitle:[S]https://h/s.vtt)", 3)}", subtitle:"${encodeTortuga("https://h/top.vtt", 4)}"})`;
    const r2 = parseTortugaEmbed(multi)!;
    expect(r2.translators.map((t) => [t.id, t.name, t.isActive])).toEqual([
      ["uas:0", "A", true],
      ["uas:1", "B", false],
    ]);
    expect(r2.streams["uas:0|1|1"]!.subtitles).toEqual([{ label: "Українські", url: "https://h/top.vtt" }]);
    expect(r2.streams["uas:1|1|1"]!.subtitles).toEqual([{ label: "S", url: "https://h/s.vtt" }]);
    expect(r2.defaultStream).toBe(r2.streams["uas:0|1|1"]);

    expect(parseTortugaEmbed(`file: "${encodeTortuga("nothing here", 1)}"`)).toBeNull();
    expect(parseTortugaEmbed("<html>no player</html>")).toBeNull();
    // `profile:"..."` — не `file` (межа слова).
    expect(parseTortugaEmbed(`profile: "${encodeTortuga("https://h/a.m3u8", 9)}"`)).toBeNull();
  });

  test("parseTortugaEmbed: серіал — номери з season/number/title, fallback-озвучка, null-поля", () => {
    const tree = JSON.stringify([
      {
        title: "",
        number: "",
        season: "Сезон 2",
        folder: [
          { title: "Серія 5", number: "", file: "https://h/s2e5.m3u8", subtitle: "[UA]https://h/s2e5.vtt" },
          { title: "", number: "", file: "{X}https://h/s2e2.m3u8" },
        ],
      },
      { title: "Спецвипуск", number: "", season: null, folder: [{ title: "Без номера", file: "https://h/sp.m3u8" }] },
    ]);
    const r = parseTortugaEmbed(`file:"${encodeTortuga(tree, 77)}"`, "Озвучка сайту")!;
    // Другий вузол без season/number отримує індекс "2" і зливається з першим (сезон уже є).
    expect(r.seasons).toEqual([{ id: "2", title: "Сезон 2" }]);
    expect(r.episodes).toEqual([
      { seasonId: "2", episodeId: "5", title: "Серія 5" },
      { seasonId: "2", episodeId: "2", title: "Серія 2" },
      { seasonId: "2", episodeId: "1", title: "Без номера" },
    ]);
    expect(r.translators.map((t) => t.name)).toEqual(["Озвучка сайту", "X"]);
    expect(r.streams["uas:0|2|5"]!.subtitles).toEqual([{ label: "UA", url: "https://h/s2e5.vtt" }]);
    expect(r.streams["uas:1|2|2"]!.qualities[0]!.hlsUrl).toBe("https://h/s2e2.m3u8");
    expect(r.defaultStream).toBe(r.streams["uas:0|2|5"]);
  });

  test("parseTortugaEmbed: числове поле у JSON → null (як serde)", () => {
    const tree = JSON.stringify([{ title: "S", number: 1, folder: [] }]);
    expect(parseTortugaEmbed(`file:"${encodeTortuga(tree, 1)}"`)).toBeNull();
  });

  test("cleanElementText пропускає script/style і розставляє пробіли на блоках", () => {
    const doc = new DOMParser().parseFromString(
      "<div id=x>Перший<p>абзац</p><script>var a=1</script><style>p{}</style>другий<br>рядок  <!-- c --> кінець</div>",
      "text/html",
    );
    expect(cleanElementText(doc.getElementById("x")!)).toBe("Перший абзац другий рядок кінець");
  });

  test("cardsToSearchItems: рік лише з 4 ASCII-цифр; без року оригінальна назва губиться (як у UDX)", () => {
    const base = { id: "1", url: "u", title: "T", poster: "", entityType: "Фільм", altUrls: [], source: "uaserials" as const };
    expect(cardsToSearchItems([{ ...base, miscInfo: "2021 • Dune" }])[0]).toEqual({
      title: "T",
      entityType: "Фільм",
      url: "u",
      year: "2021",
      origTitle: "Dune",
    });
    expect(cardsToSearchItems([{ ...base, miscInfo: "Dune" }])[0]).toEqual({ title: "T", entityType: "Фільм", url: "u" });
    expect(cardsToSearchItems([{ ...base, miscInfo: "٢٠٢١" }])[0]!.year).toBeUndefined();
    expect(cardsToSearchItems(Array.from({ length: 10 }, () => ({ ...base, miscInfo: "" }))).length).toBe(6);
  });
});

// ─────────────── збережені живі сторінки ───────────────

describe("фікстури uaserials.com (збережено 2026-12-06)", () => {
  test("каталог фільмів", async () => {
    const cards = parseCatalogCards(await fixture("catalog-films.html"), UASERIALS_BASE, "Фільм");
    expect(cards.length).toBe(18);
    expect(cards[0]).toEqual({
      id: "uas_1693",
      url: "https://uaserials.com/1693-sam-udoma-films1990.html",
      title: "Сам удома",
      poster: "https://uaserials.com/posters/1693.jpg",
      entityType: "Фільм",
      miscInfo: "1990 • Home Alone",
      altUrls: [],
      source: "uaserials",
    });
    for (const c of cards) {
      expect(c.id).toMatch(/^uas_\d+$/);
      expect(c.url.startsWith("https://uaserials.com/")).toBe(true);
      expect(c.poster.startsWith("https://")).toBe(true);
      expect(c.title.length).toBeGreaterThan(0);
    }
  });

  test("каталог серіалів: тип «Серіал», seriesInfo з міток", async () => {
    const cards = parseCatalogCards(await fixture("catalog-series.html"), UASERIALS_BASE, "Серіал");
    expect(cards.length).toBeGreaterThan(10);
    expect(cards.every((c) => c.entityType === "Серіал")).toBe(true);
    expect(cards.some((c) => c.seriesInfo !== undefined)).toBe(true);
  });

  test("пошук «Дюна» + автодоповнення", async () => {
    const cards = parseSearchCards(await fixture("search-dyuna.html"), UASERIALS_BASE);
    expect(cards.length).toBe(8);
    expect(cards[0]).toMatchObject({
      id: "uas_5427",
      title: "Дюна",
      miscInfo: "2021 • Dune: Part One",
      rating: "8.0",
      entityType: "Фільм",
    });
    const items = cardsToSearchItems(cards);
    expect(items.length).toBe(6);
    expect(items[0]).toMatchObject({ year: "2021", origTitle: "Dune: Part One", rating: "8.0" });
  });

  test("розшифрування тегу плеєра: subtle і чиста реалізація однакові", async () => {
    const html = await fixture("film-dyuna.html");
    const doc = new DOMParser().parseFromString(html, "text/html");
    const raw = doc.querySelector("player-control")!.getAttribute("data-tag1")!;
    const viaSubtle = await decryptPlayerTag(raw, "subtle");
    const viaPure = await decryptPlayerTag(raw, "pure");
    expect(viaSubtle).toBe(viaPure);
    expect(viaPure).toBe(
      '[{"tabName":"Плеєр","url":"https://tortuga.tw/vod/71219"},{"tabName":"Трейлер","url":"https://tortuga.tw/vod/67894"}]',
    );
    expect(await decryptPlayerTag("{not json")).toBeNull();
    expect(await decryptPlayerTag('{"ciphertext":"AAAA","iv":"00","salt":"00"}')).toBeNull();
  });

  test("сторінка фільму", async () => {
    const p = await parseDetailsPage(await fixture("film-dyuna.html"), "https://uaserials.com/5427-dyuna-2021.html", "pure");
    expect(p).toMatchObject({
      title: "Дюна",
      origTitle: "Dune: Part One",
      mediaId: "uas_5427",
      poster: "https://uaserials.com/posters/5427.jpg",
      imdbRating: "8.0",
      defaultDub: "професійний дубльований",
      embedTargets: [{ url: "https://tortuga.tw/vod/71219" }],
    });
    expect(p.description.startsWith("Пустельна планета Арракіс")).toBe(true);
    expect(p.infoTable).toContainEqual(["Країна", "США, Канада"]);
    expect(p.infoTable).toContainEqual(["Режисер", "Дені Вільнев"]);
  });

  test("embed фільму", async () => {
    const r = parseTortugaEmbed(await fixture("embed-film-71219.html"), "професійний дубльований")!;
    expect(r.seasons).toEqual([]);
    expect(r.translators).toEqual([
      { id: "uas:0", name: "професійний дубльований", language: "Українська", isActive: true, isPremium: false },
    ]);
    const s = r.streams["uas:0|1|1"]!;
    expect(s.qualities[0]!.hlsUrl).toMatch(/^https:\/\/calypso\.tortuga\.tw\/.+\/index\.m3u8$/);
    expect(s.subtitles).toEqual([{ label: "Українські", url: "https://tortuga.tw/player/subtitle/71219_ua.vtt" }]);
  });

  test("embed серіалу (Дивні дива): 5 сезонів, 3 озвучки", async () => {
    const r = parseTortugaEmbed(await fixture("embed-series-24.html"))!;
    expect(r.seasons.length).toBe(5);
    expect(r.episodes.length).toBe(42);
    expect(r.translators.map((t) => t.name)).toEqual(["ТакТребаПродакшн", "Струґачка", "BaibaKoTV"]);
    expect(Object.keys(r.streams).length).toBe(76);
    expect(r.defaultStream).toBe(r.streams["uas:0|1|1"]);
    for (const k of Object.keys(r.streams)) expect(k).toMatch(/^uas:\d+\|\d+\|\d+$/);
  });

  test("getDetailsWithStreams фільму через мок-транспорт: Referer передається, lazy порожній", async () => {
    const log: Array<{ url: string; referer?: string }> = [];
    setHttpTransport(
      mockTransport(
        {
          "https://uaserials.com/5427-dyuna-2021.html": "film-dyuna.html",
          "https://tortuga.tw/vod/71219": "embed-film-71219.html",
        },
        log,
      ),
    );
    const r = await uaserials.details("https://uaserials.com/5427-dyuna-2021.html");
    expect(log).toEqual([
      { url: "https://uaserials.com/5427-dyuna-2021.html", referer: UASERIALS_BASE },
      { url: "https://tortuga.tw/vod/71219", referer: UASERIALS_BASE },
    ]);
    expect(r.lazy).toEqual({});
    expect(r.details.translators.map((t) => t.name)).toEqual(["професійний дубльований"]);
    expect(r.details.initialStreams).toBe(r.streams["uas:0|1|1"]);
    expect(r.details.related).toEqual([]);
    expect(r.details.url).toBe("https://uaserials.com/5427-dyuna-2021.html");
  });

  test("getDetailsWithStreams серіалу", async () => {
    setHttpTransport(
      mockTransport({
        "https://uaserials.com/853-dyvni-dyva-s2016.html": "series-stranger-things.html",
        "https://tortuga.tw/embed/24": "embed-series-24.html",
      }),
    );
    const r = await getDetailsWithStreams("https://uaserials.com/853-dyvni-dyva-s2016.html");
    expect(r.details.title).toBe("Дивні дива");
    expect(r.details.origTitle).toBe("Stranger Things");
    expect(r.details.seasons.length).toBe(5);
    expect(r.details.translators.length).toBe(3);
    expect(Object.keys(r.streams).length).toBe(76);
  });

  test("помилка embed пропускається, а не валить деталі", async () => {
    setHttpTransport(mockTransport({ "https://uaserials.com/5427-dyuna-2021.html": "film-dyuna.html" }));
    const r = await getDetailsWithStreams("https://uaserials.com/5427-dyuna-2021.html");
    expect(r.details.translators).toEqual([]);
    expect(r.streams).toEqual({});
  });

  test("мультфільми без жанру: /fcartoon/ і /cartoons/ через одну; обидва впали → помилка", async () => {
    setHttpTransport(
      mockTransport({
        "https://uaserials.com/fcartoon/": "catalog-films.html",
        "https://uaserials.com/cartoons/page/2/": "catalog-series.html",
      }),
    );
    const one = await getCatalog(UASERIALS_BASE, "cartoons", undefined, undefined, 1);
    expect(one.length).toBe(18);
    expect(one.every((c) => c.entityType === "Мультфільм")).toBe(true);

    setHttpTransport(
      mockTransport({
        "https://uaserials.com/fcartoon/page/2/": "catalog-films.html",
        "https://uaserials.com/cartoons/page/2/": "catalog-series.html",
      }),
    );
    const both = await uaserials.catalog({ category: "cartoons", page: 2 });
    const films = parseCatalogCards(await fixture("catalog-films.html"), UASERIALS_BASE, "Мультфільм");
    const series = parseCatalogCards(await fixture("catalog-series.html"), UASERIALS_BASE, "Мультфільм");
    expect(both.length).toBe(films.length + series.length);
    expect(both[0]!.url).toBe(films[0]!.url);
    expect(both[1]!.url).toBe(series[0]!.url);

    setHttpTransport(mockTransport({}));
    let err: unknown;
    try {
      await uaserials.catalog({ category: "cartoons" });
    } catch (e) {
      err = e;
    }
    expect(String(err)).toContain("мультфільми");
  });

  test("collectEmbedStreams: фільмові embed зливаються, повний дублікат пропускається", async () => {
    const emb = (dubList: string) => `file:"${encodeTortuga(dubList, 5)}"`;
    const pages: Record<string, string> = {
      e1: emb("{Dub}https://h/1.m3u8"),
      e2: emb("{dub}https://h/1.m3u8;{Інша}https://h/2.m3u8"),
      e3: emb("{Dub}https://h/3.m3u8"),
      // Як у Rust: eq_ignore_ascii_case не зводить регістр кирилиці → «ІНША» ≠ «Інша», хоча HLS той самий.
      e4: emb("{ІНША}https://h/2.m3u8"),
    };
    const r = await collectEmbedStreams(
      [{ url: "e1" }, { url: "e2" }, { url: "bad" }, { url: "e3" }, { url: "e4" }],
      undefined,
      async (u) => {
        if (!(u in pages)) throw new Error("404");
        return pages[u]!;
      },
    );
    expect(r.translators.map((t) => [t.id, t.name, t.isActive])).toEqual([
      ["uas:0", "Dub", true], // e2 «dub» з тим самим HLS — дублікат
      ["uas:1", "Інша", false],
      ["uas:2", "Dub", false], // та сама назва, але інший HLS
      ["uas:3", "ІНША", false],
    ]);
    expect(r.streams["uas:2|1|1"]!.qualities[0]!.hlsUrl).toBe("https://h/3.m3u8");
    expect(r.initialStreams).toBe(r.streams["uas:0|1|1"]);
  });

  test("owns", () => {
    expect(uaserials.owns("https://uaserials.com/1-x.html")).toBe(true);
    expect(uaserials.owns("https://eneyida.tv/1-x.html")).toBe(false);
  });
});

// ─────────────── живий e2e (RDX_LIVE=1) ───────────────

describe.skipIf(process.env.RDX_LIVE !== "1")("live uaserials.com (RDX_LIVE=1)", () => {
  beforeAll(() => setHttpTransport(realTransport));

  test(
    "live_uaserials_end_to_end",
    async () => {
      const films = await uaserials.catalog({ category: "films" });
      expect(films.length).toBeGreaterThan(0);

      const horror = await uaserials.catalog({ category: "films", genre: "horror", filter: "popular" });
      expect(horror.length).toBeGreaterThan(0);

      const search = await uaserials.search("Дюна");
      expect(search.length).toBeGreaterThan(0);
      const ac = await uaserials.autocomplete("Дюна");
      expect(ac.length).toBeGreaterThan(0);

      const film = await uaserials.details("https://uaserials.com/5427-dyuna-2021.html");
      expect(film.details.translators.length).toBeGreaterThan(0);
      const hls = film.details.initialStreams?.qualities[0]?.hlsUrl;
      expect(hls).toContain(".m3u8");
      expect(Object.keys(film.streams).length).toBeGreaterThan(0);

      const ser = await uaserials.details("https://uaserials.com/853-dyvni-dyva-s2016.html");
      expect(ser.details.seasons.length).toBeGreaterThanOrEqual(4);
      expect(ser.details.episodes.length).toBeGreaterThan(0);
      expect(ser.details.translators.length).toBeGreaterThanOrEqual(2);
      expect(Object.keys(ser.streams).length).toBeGreaterThan(10);

      // HLS віддається без Referer (як на ТВ).
      const m3u8 = await Bun.fetch(hls!);
      expect(m3u8.ok).toBe(true);
      expect((await m3u8.text()).startsWith("#EXTM3U")).toBe(true);

      console.log(
        `[LIVE UASERIALS] films=${films.length}, horror=${horror.length}, search=${search.length}, ` +
          `dune_hls=${hls}, st_seasons=${ser.details.seasons.length}, st_streams=${Object.keys(ser.streams).length}`,
      );
    },
    60_000,
  );
});
