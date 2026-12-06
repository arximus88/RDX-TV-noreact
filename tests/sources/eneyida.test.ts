import "./happydom-compat";
import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildEneyidaCatalogUrl,
  buildEneyidaDetails,
  ENEYIDA_BASE,
  eneyida,
  eneyidaCardsToSearchItems,
  extractEneyidaPoster,
  parseEneyidaCards,
  parseEneyidaDetailHtml,
} from "../../src/lib/sources/eneyida";
import { restoreDirect } from "./mock-net";

const fx = (p: string) => readFileSync(new URL(`../fixtures/eneyida/${p}`, import.meta.url), "utf8");
const LIVE = process.env.RDX_LIVE === "1";

describe("eneyida — порт Rust-тестів", () => {
  test("test_parse_eneyida_short_card", () => {
    const html = `
        <article class="short related_item ignore-select clearfix">
            <div class="short_in">
                <a class="short_img img_box with_mask" href="https://eneyida.tv/10188-vyprobuvannia-vognem.html">
                    <img data-src="/uploads/posts/2026-08/images.webp" alt="Poster">
                </a>
                <a class="short_title" href="https://eneyida.tv/10188-vyprobuvannia-vognem.html">Випробування вогнем / Серця у вогні</a>
                <div class="short_subtitle"><a href="#">2026</a> &bull; Hearts on Fire</div>
            </div>
        </article>`;
    const cards = parseEneyidaCards(html, ENEYIDA_BASE, "Фільм");
    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe("en-10188");
    expect(cards[0].title).toBe("Випробування вогнем / Серця у вогні");
    expect(cards[0].poster).toBe("https://eneyida.tv/uploads/posts/2026-08/images.webp");
    expect(cards[0].entityType).toBe("Фільм");
    expect(cards[0].seriesInfo).toBeUndefined();
    expect(cards[0].miscInfo).toBe("2026 • Hearts on Fire");
    expect(cards[0].source).toBe("eneyida");
    expect(cards[0].altUrls).toEqual([]);
  });

  test("test_parse_eneyida_series_card_with_meta_bottom", () => {
    const html = `
        <article class="short related_item ignore-select clearfix">
            <div class="short_in">
                <a class="short_img img_box with_mask" href="https://eneyida.tv/8177-korol-talsy-2022.html">
                    <img data-src="/uploads/posts/2022-11/tulsa-king-2022.jpg" alt="Poster">
                    <div class="metaBottom label_quel-camrip">4 сезон 9 серія</div>
                </a>
                <a class="short_title" href="https://eneyida.tv/8177-korol-talsy-2022.html">Король Талси</a>
                <div class="short_subtitle"><a href="#">2022</a> &bull; Tulsa King</div>
            </div>
        </article>`;
    const cards = parseEneyidaCards(html, ENEYIDA_BASE, "Фільм");
    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe("en-8177");
    expect(cards[0].entityType).toBe("Серіал");
    expect(cards[0].seriesInfo).toBe("4 сезон 9 серія");
    expect(cards[0].miscInfo).toBe("2022 • Tulsa King");
  });

  test("test_parse_eneyida_detail_page_poster_and_metadata", () => {
    const html = `
        <html>
        <head>
            <meta name="description" content="Truncated meta description..." />
        </head>
        <body>
            <header class="full_header">
                <div class="full_header-bg">
                    <div class="full_header__bg-img" style="background-image: url(/uploads/posts/2019-11/1573754274_1.jpg);"></div>
                </div>
                <div class="full_header-inner">
                    <div class="full_header-title">
                        <div class="full_content-poster img_box">
                            <img src="/uploads/posts/2020-10/1602611460_1.jpg" alt="Постер до Гаррі Поттер" />
                        </div>
                        <h1>Гаррі Поттер і філософський камінь</h1>
                        <div class="full_header-subtitle">Harry Potter and the Philosopher's Stone</div>
                    </div>
                </div>
            </header>
            <div class="full_content fx_row">
                <div class="full_content-poster img_box">
                    <img data-src="/uploads/posts/2020-10/1602611460_1.jpg" alt="Fallback" />
                </div>
                <ul class="full_info" id="full_info">
                    <li><span>Рік:</span> <a href="#">2001</a></li>
                    <li><span>Тривалість:</span> 02:32:22</li>
                </ul>
                <div class="r_imdb" data-label="IMDb"> <span>7.6</span></div>
            </div>
            <article class="full_content-desc" id="full_content-desc">
                <p>Повний опис фільму про хлопчика, який вижив.</p>
                <p>Другий абзац опису без обрізання.</p>
            </article>
            <iframe src="https://hdvbua.pro/embed/12345"></iframe>
        </body>
        </html>`;
    const d = parseEneyidaDetailHtml(html, "https://eneyida.tv/1451-garri-potter-i-filosofskyy-kamin-2001.html", ENEYIDA_BASE);
    expect(d.title).toBe("Гаррі Поттер і філософський камінь");
    expect(d.poster).toBe("https://eneyida.tv/uploads/posts/2020-10/1602611460_1.jpg");
    expect(d.highResPoster).toBe("https://eneyida.tv/uploads/posts/2019-11/1573754274_1.jpg");
    expect(d.origTitle).toBe("Harry Potter and the Philosopher's Stone");
    expect(d.imdbRating).toBe("7.6");
    expect(d.description).toBe("Повний опис фільму про хлопчика, який вижив.\n\nДругий абзац опису без обрізання.");
    expect(d.infoTable.some(([k, v]) => k === "Рік" && v === "2001")).toBe(true);
    expect(d.playerUrl).toBe("https://hdvbua.pro/embed/12345");
  });
});

describe("eneyida — URL каталогу", () => {
  test("категорії, жанри, popular, сторінки", () => {
    const b = ENEYIDA_BASE;
    expect(buildEneyidaCatalogUrl(b, "films")).toBe("https://eneyida.tv/films/");
    expect(buildEneyidaCatalogUrl(b, "cartoons", undefined, undefined, 2)).toBe("https://eneyida.tv/cartoon/page/2/");
    expect(buildEneyidaCatalogUrl(b, "series", "comedy")).toBe("https://eneyida.tv/f/o.cat=14/p.cat=2/");
    expect(buildEneyidaCatalogUrl(b, "anime", undefined, "popular", 3)).toBe(
      "https://eneyida.tv/f/p.cat=5/sort=rating/order=desc/page/3/",
    );
    expect(buildEneyidaCatalogUrl(b, "films", "unknown-genre", undefined, 1)).toBe("https://eneyida.tv/films/");
    expect(buildEneyidaCatalogUrl(b, "films", "toString")).toBe("https://eneyida.tv/films/");
  });

  test("категорія new (головна)", () => {
    const b = ENEYIDA_BASE + "/";
    expect(buildEneyidaCatalogUrl(b, "new")).toBe("https://eneyida.tv/");
    expect(buildEneyidaCatalogUrl(b, "new", undefined, "popular", 2)).toBe("https://eneyida.tv/page/2/");
    expect(buildEneyidaCatalogUrl(b, "new", "cartoons")).toBe("https://eneyida.tv/cartoon/");
    expect(buildEneyidaCatalogUrl(b, "new", "series", "popular")).toBe("https://eneyida.tv/f/p.cat=2/sort=rating/order=desc/");
  });
});

describe("eneyida — живі сторінки (фікстури)", () => {
  test("каталог фільмів", () => {
    const cards = parseEneyidaCards(fx("catalog-films.html"), ENEYIDA_BASE, "Фільм");
    expect(cards.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length);
    for (const c of cards) {
      expect(c.id).toMatch(/^en-\d+$/);
      expect(c.url).toMatch(/^https:\/\/eneyida\.tv\/\d+-.+\.html$/);
      expect(c.poster).toMatch(/^https:\/\/eneyida\.tv\/uploads\//);
      expect(c.title.length).toBeGreaterThan(0);
    }
    expect(cards[0]).toMatchObject({
      id: "en-10210",
      title: "Нерозказане: Зізнання Вінса Янга",
      miscInfo: "2026 • Untold: The Testimony of Vince Young",
      entityType: "Фільм",
    });
  });

  test("каталог серіалів: seriesInfo і тип", () => {
    const cards = parseEneyidaCards(fx("catalog-series.html"), ENEYIDA_BASE, "Серіал");
    expect(cards.length).toBeGreaterThanOrEqual(20);
    expect(cards.every((c) => c.entityType === "Серіал")).toBe(true);
    expect(cards.find((c) => c.id === "en-8177")?.seriesInfo).toBe("4 сезон 9 серія");
  });

  test("пошук (POST) і автодоповнення", () => {
    const cards = parseEneyidaCards(fx("search.html"), ENEYIDA_BASE, "Фільм");
    expect(cards.map((c) => c.title)).toContain("Король Талси");
    const items = eneyidaCardsToSearchItems(cards);
    expect(items[0]).toMatchObject({ title: "Король Талси", year: "2022", url: "https://eneyida.tv/8177-korol-talsy-2022.html" });
  });

  test("сторінка фільму + embed", () => {
    const url = "https://eneyida.tv/10210-nerozkazane-ziznannia-vinsa-ianga.html";
    const page = parseEneyidaDetailHtml(fx("film.html"), url);
    expect(page.title).toBe("Нерозказане: Зізнання Вінса Янга");
    expect(page.origTitle).toBe("Untold: The Testimony of Vince Young");
    expect(page.imdbRating).toBe("6.2");
    expect(page.playerUrl).toBe("https://hdvbua.pro/embed/1011930/b0c42c552");
    expect(page.highResPoster).toMatch(/^https:\/\/eneyida\.tv\/uploads\//);
    expect(page.description.length).toBeGreaterThan(200);
    expect(page.infoTable).toContainEqual(["Рік", "2026"]);
    expect(page.related.every((c) => c.url !== url)).toBe(true);
    expect(extractEneyidaPoster(fx("film.html"))).toBe(page.poster);

    const r = buildEneyidaDetails(page, url, fx("film-embed.html"));
    expect(r.details.id).toBe("en-10210");
    expect(r.details.translators).toEqual([
      { id: "eneyida:0", name: "Українська", language: "uk", isActive: true, isPremium: false },
    ]);
    expect(r.streams["eneyida:0|1|1"].qualities[0].hlsUrl).toContain("1011930");
    expect(r.details.initialStreams).toBe(r.streams["eneyida:0|1|1"]);
    expect(r.lazy).toEqual({});
  });

  test("сторінка серіалу + embed", () => {
    const url = "https://eneyida.tv/8177-korol-talsy-2022.html";
    const page = parseEneyidaDetailHtml(fx("series.html"), url);
    expect(page.title).toBe("Король Талси");
    // Перший iframe — плеєр (`/embd/`), трейлер `vid` іде другим.
    expect(page.playerUrl).toBe("https://hdvbua.pro/embd/1754");
    const r = buildEneyidaDetails(page, url, fx("series-embed.html"));
    expect(r.details.seasons.map((s) => s.id)).toEqual(["1", "2", "3", "4"]);
    expect(r.details.translators.length).toBe(2);
    expect(Object.keys(r.streams).length).toBeGreaterThan(30);
  });

  test("без плеєра — метадані без потоків", () => {
    const page = parseEneyidaDetailHtml("<h1> </h1>", "https://eneyida.tv/x");
    expect(page.title).toBe("Без назви");
    const r = buildEneyidaDetails(page, "https://eneyida.tv/x", undefined);
    expect(r.details.id).toBe("https://eneyida.tv/x");
    expect(r.details.translators).toEqual([]);
  });
});

describe.skipIf(!LIVE)("eneyida — живі запити (RDX_LIVE=1)", () => {
  beforeAll(restoreDirect);

  test("каталог, пошук, деталі фільму й серіалу", async () => {
    const films = await eneyida.catalog({ category: "films" });
    expect(films.length).toBeGreaterThan(10);

    const found = await eneyida.search("Король Талси");
    expect(found.some((c) => c.id === "en-8177")).toBe(true);

    const film = await eneyida.details(films[0].url);
    expect(film.details.translators.length).toBeGreaterThan(0);
    expect(film.details.initialStreams?.qualities[0]?.hlsUrl).toMatch(/\.m3u8/);

    const series = await eneyida.details("https://eneyida.tv/8177-korol-talsy-2022.html");
    expect(series.details.seasons.length).toBeGreaterThan(0);
    expect(Object.keys(series.streams).length).toBeGreaterThan(10);
  }, 60_000);
});
