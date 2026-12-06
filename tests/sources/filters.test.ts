/**
 * Фільтри каталогу: жанр / рік / сортування для кожного джерела, без мережі.
 * URL-и звірені з живими сайтами (грудень 2026); фікстури — збережені сторінки каталогів.
 */
import "./happydom-compat";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { anitube, buildAnitubeQueryUrl, parseAnitubeCards } from "../../src/lib/sources/anitube";
import { buildEneyidaQueryUrl, eneyida } from "../../src/lib/sources/eneyida";
import { genreFromText, genresFor, ratingValue, sortOf, yearOptions } from "../../src/lib/sources/genres";
import { categoryFeed, sortByRating } from "../../src/lib/sources/index";
import { buildUafixQueryUrl, uafix } from "../../src/lib/sources/uafix";
import { buildUaserialsQueryUrls, uaserials } from "../../src/lib/sources/uaserials";
import type { MediaCard } from "../../src/lib/sources/types";
import { mockRoutes, restoreDirect } from "./mock-net";

const fx = (p: string) => readFileSync(new URL(`../fixtures/${p}`, import.meta.url), "utf8");

afterEach(() => restoreDirect());

describe("eneyida — /f/ фільтр", () => {
  const B = "https://eneyida.tv";
  test("без фільтрів — звичайний розділ", () => {
    expect(buildEneyidaQueryUrl(B, { category: "films" })).toBe(`${B}/films/`);
    expect(buildEneyidaQueryUrl(B, { category: "cartoons", page: 3 })).toBe(`${B}/cartoon/page/3/`);
  });
  test("жанр + рік + рейтинг комбінуються", () => {
    expect(buildEneyidaQueryUrl(B, { category: "films", genre: "comedy", year: 2023, sort: "rating" })).toBe(
      `${B}/f/o.cat=14/p.cat=1/r.year=2023;2023/sort=rating/order=desc/`,
    );
  });
  test("популярні — за переглядами; аніме — p.cat=5; сторінка в кінці", () => {
    expect(buildEneyidaQueryUrl(B, { category: "series", sort: "popular", page: 2 })).toBe(
      `${B}/f/p.cat=2/sort=news_read/order=desc/page/2/`,
    );
    expect(buildEneyidaQueryUrl(B, { category: "anime", genre: "action" })).toBe(`${B}/f/o.cat=6/p.cat=5/sort=date/order=desc/`);
  });
  test("застарілий filter: popular ≡ sort: popular", () => {
    expect(sortOf({ filter: "popular" })).toBe("popular");
    expect(buildEneyidaQueryUrl(B, { category: "films", filter: "popular" })).toBe(`${B}/f/p.cat=1/sort=news_read/order=desc/`);
  });
  test("невідомий жанр → null, catalog() → [] без запиту", async () => {
    expect(buildEneyidaQueryUrl(B, { category: "anime", genre: "isekai" })).toBeNull();
    const calls = mockRoutes({});
    expect(await eneyida.catalog({ category: "anime", genre: "isekai" })).toEqual([]);
    expect(calls).toHaveLength(0);
  });
  test("catalog() з жанром тягне /f/ і розбирає картки", async () => {
    const url = `${B}/f/o.cat=11/p.cat=1/sort=date/order=desc/`;
    mockRoutes({ [url]: fx("eneyida/catalog-films.html") });
    const cards = await eneyida.catalog({ category: "films", genre: "drama" });
    expect(cards.length).toBeGreaterThan(10);
  });
});

describe("uaserials — filter-mod", () => {
  const B = "https://uaserials.com";
  test("жанр і рік — сегменти /f/", () => {
    expect(buildUaserialsQueryUrls(B, { category: "films", genre: "comedy", year: 2023 })).toEqual([
      `${B}/films/f/cat=30/year=2023;2023/`,
    ]);
    expect(buildUaserialsQueryUrls(B, { category: "series", genre: "comedy" })).toEqual([`${B}/series/f/cat=7/`]);
  });
  test("популярні без фільтрів — «Зараз дивляться» /w/; з фільтрами — IMDb ≥ 7.5", () => {
    expect(buildUaserialsQueryUrls(B, { category: "films", sort: "popular", page: 2 })).toEqual([`${B}/films/w/page/2/`]);
    expect(buildUaserialsQueryUrls(B, { category: "films", sort: "popular", genre: "horror" })).toEqual([
      `${B}/films/f/cat=34/imdb=7.5;10/`,
    ]);
    expect(buildUaserialsQueryUrls(B, { category: "series", sort: "rating" })).toEqual([`${B}/series/f/imdb=7.5;10/`]);
  });
  test("мультфільми — два розділи; жанр там не підтримується", () => {
    expect(buildUaserialsQueryUrls(B, { category: "cartoons", year: 2024 })).toEqual([
      `${B}/fcartoon/f/year=2024;2024/`,
      `${B}/cartoons/f/year=2024;2024/`,
    ]);
    expect(buildUaserialsQueryUrls(B, { category: "cartoons", genre: "comedy" })).toBeNull();
  });
  test("аніме — лише без фільтрів", () => {
    expect(buildUaserialsQueryUrls(B, { category: "anime" })).toEqual([`${B}/anime/`]);
    expect(buildUaserialsQueryUrls(B, { category: "anime", sort: "rating" })).toBeNull();
    expect(buildUaserialsQueryUrls(B, { category: "anime", year: 2020 })).toBeNull();
  });
  test("catalog() з фільтром", async () => {
    mockRoutes({ [`${B}/films/f/cat=30/year=2023;2023/`]: fx("uaserials/catalog-films.html") });
    const cards = await uaserials.catalog({ category: "films", genre: "comedy", year: 2023 });
    expect(cards.length).toBe(18);
    expect(await uaserials.catalog({ category: "anime", genre: "comedy" })).toEqual([]);
  });
});

describe("uafix — статичні розділи", () => {
  const B = "https://uafix.net";
  test("жанрові підрозділи фільмів і серіалів", () => {
    expect(buildUafixQueryUrl(B, { category: "films", genre: "comedy" })).toBe(`${B}/films/comedy/`);
    expect(buildUafixQueryUrl(B, { category: "films", genre: "fantasy", page: 2 })).toBe(`${B}/films/fantastics/page/2/`);
    expect(buildUafixQueryUrl(B, { category: "series", genre: "historical" })).toBe(`${B}/serials/history_serials/`);
    expect(buildUafixQueryUrl(B, { category: "series", genre: "action" })).toBeNull();
  });
  test("рік — добірки /top-films-РРРР/, /top-serials-РРРР/", () => {
    expect(buildUafixQueryUrl(B, { category: "films", year: 2023 })).toBe(`${B}/top-films-2023/`);
    expect(buildUafixQueryUrl(B, { category: "series", year: 2025 })).toBe(`${B}/top-serials-2025/`);
    expect(buildUafixQueryUrl(B, { category: "films", year: 2001 })).toBeNull();
    expect(buildUafixQueryUrl(B, { category: "anime", year: 2023 })).toBeNull();
  });
  test("жанр+рік і будь-яке сортування, крім новинок, — не вміє", () => {
    expect(buildUafixQueryUrl(B, { category: "films", genre: "comedy", year: 2023 })).toBeNull();
    expect(buildUafixQueryUrl(B, { category: "films", sort: "popular" })).toBeNull();
    expect(buildUafixQueryUrl(B, { category: "films", sort: "rating" })).toBeNull();
    expect(buildUafixQueryUrl(B, { category: "films", sort: "new" })).toBe(`${B}/films/`);
  });
  test("catalog() пропускає невмілий запит без мережі", async () => {
    const calls = mockRoutes({});
    expect(await uafix.catalog({ category: "films", sort: "rating" })).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("anitube — жанри й роки", () => {
  const B = "https://anitube.in.ua";
  test("жанр — /anime/<slug>/, рік — /xfsearch/year/", () => {
    expect(buildAnitubeQueryUrl(B, { category: "anime", genre: "isekai" })).toBe(`${B}/anime/isekai/`);
    expect(buildAnitubeQueryUrl(B, { category: "anime", genre: "school", page: 2 })).toBe(`${B}/anime/school-life/page/2/`);
    expect(buildAnitubeQueryUrl(B, { category: "anime", year: 2023 })).toBe(`${B}/xfsearch/year/2023/`);
    expect(buildAnitubeQueryUrl(B, { category: "anime" })).toBe(`${B}/anime/`);
  });
  test("не аніме, жанр+рік, сортування — null", () => {
    expect(buildAnitubeQueryUrl(B, { category: "films" })).toBeNull();
    expect(buildAnitubeQueryUrl(B, { category: "anime", genre: "comedy", year: 2020 })).toBeNull();
    expect(buildAnitubeQueryUrl(B, { category: "anime", sort: "popular" })).toBeNull();
    expect(buildAnitubeQueryUrl(B, { category: "anime", genre: "western" })).toBeNull();
  });
  test("оцінка сайту на картці каталогу", () => {
    const cards = parseAnitubeCards(fx("anitube/catalog.html"));
    expect(cards[0]!.rating).toBe("8.0");
    expect(cards.filter((c) => c.rating !== undefined).length).toBeGreaterThan(cards.length / 2);
  });
  test("неоцінене (0/10) — без рейтингу", () => {
    const html = `<article class="story"><h2><a href="https://anitube.in.ua/1-x.html">X</a></h2>
      <div class="lexington-box"><span><span>0</span>/<span>10</span>&nbsp;(<span>0</span>)</span></div></article>`;
    expect(parseAnitubeCards(html)[0]!.rating).toBeUndefined();
  });
  test("catalog() з жанром", async () => {
    mockRoutes({ [`${B}/anime/comedy/`]: fx("anitube/catalog.html") });
    expect((await anitube.catalog({ category: "anime", genre: "comedy" })).length).toBeGreaterThan(5);
  });
});

describe("агрегатор і довідники", () => {
  const card = (url: string, rating?: string): MediaCard => ({
    id: url,
    url,
    title: url,
    poster: "",
    entityType: "Фільм",
    miscInfo: "",
    altUrls: [],
    source: "eneyida",
    ...(rating ? { rating } : {}),
  });

  test("sortByRating: оцінені за спаданням, решта у вихідному порядку", () => {
    const out = sortByRating([card("a"), card("b", "7.1"), card("c"), card("d", "9,0"), card("e", "8")]);
    expect(out.map((c) => c.url)).toEqual(["d", "e", "b", "a", "c"]);
  });

  test("categoryFeed: невмілі джерела пропущені, лишаються вмілі", async () => {
    const calls = mockRoutes({
      "https://eneyida.tv/f/o.cat=14/p.cat=1/r.year=2023;2023/sort=date/order=desc/": fx("eneyida/catalog-films.html"),
      "https://uaserials.com/films/f/cat=30/year=2023;2023/": fx("uaserials/catalog-films.html"),
    });
    const cards = await categoryFeed({ category: "films", genre: "comedy", year: 2023 });
    expect(new Set(cards.map((c) => c.source))).toEqual(new Set(["eneyida", "uaserials"]));
    // uafix (жанр+рік) і anitube (не аніме) у мережу не ходили
    expect(calls.map(([u]) => new URL(u).host).sort()).toEqual(["eneyida.tv", "uaserials.com"]);
  });

  test("жанри категорії, підписи зі сторінок, роки, рейтинг", () => {
    expect(genresFor("anime").some((g) => g.id === "isekai")).toBe(true);
    expect(genresFor("films").find((g) => g.id === "comedy")?.label).toBe("Комедії");
    expect(genreFromText("Комедія")).toBe("comedy");
    expect(genreFromText(" бойовик")).toBe("action");
    expect(genreFromText("мелодрама")).toBe("melodrama");
    expect(genreFromText("щось інше")).toBeUndefined();
    expect(yearOptions(new Date(2026, 5, 1))[0]).toBe(2026);
    expect(yearOptions(new Date(2026, 5, 1)).at(-1)).toBe(2000);
    expect(ratingValue("IMDb 7,9")).toBe(7.9);
    expect(Number.isNaN(ratingValue(undefined))).toBe(true);
  });
});

