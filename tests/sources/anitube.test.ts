import "./happydom-compat";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  anitube,
  ANITUBE_BASE,
  anitubeCardsToSearchItems,
  anitubeSeasonNum,
  buildAnitubeCatalogUrl,
  buildAnitubeDetails,
  buildAnitubePlaylistsUrl,
  extractPlaylistsResponse,
  parseAnitubeCards,
  parseAnitubeDetailHtml,
  parseAnitubePlaylistsHtml,
} from "../../src/lib/sources/anitube";
import { mockRoutes, restoreDirect } from "./mock-net";

const fx = (p: string) => readFileSync(new URL(`../fixtures/anitube/${p}`, import.meta.url), "utf8");
const LIVE = process.env.RDX_LIVE === "1";
const DETAIL_URL = "https://anitube.in.ua/6088-chorna-konyushina-sezon-2.html";

describe("anitube — порт Rust-тестів", () => {
  test("test_parse_anitube_cards", () => {
    const html = `
        <article class="story">
            <div class="box">
                <div class="story_c">
                    <h2><a href="https://anitube.in.ua/6085-monolog-travnic-3-sezon.html">Монолог травниці (3 сезон)</a></h2>
                    <div class="story_c_l">
                        <a href="https://anitube.in.ua/6085-monolog-travnic-3-sezon.html">
                            <span class="story_post"><img data-src="/uploads/posts/2026-10/poster.jpg" /></span>
                        </a>
                        <a href="https://anitube.in.ua/xfsearch/year/2026/">2026</a>
                    </div>
                </div>
            </div>
        </article>`;
    const cards = parseAnitubeCards(html, ANITUBE_BASE);
    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe("at-6085");
    expect(cards[0].title).toBe("Монолог травниці (3 сезон)");
    expect(cards[0].poster).toBe("https://anitube.in.ua/uploads/posts/2026-10/poster.jpg");
    expect(cards[0].entityType).toBe("Аніме");
    expect(cards[0].miscInfo).toBe("2026");
    expect(cards[0].source).toBe("anitube");
  });

  test("test_parse_anitube_playlists_html", () => {
    const frag = `
        <div class="playlists-player">
          <div class="playlists-lists">
            <div class="playlists-items"><ul><li data-id="0_0">СУБТИТРИ</li><li data-id="0_1">ОЗВУЧЕННЯ</li></ul></div>
            <div class="playlists-items"><ul><li data-id="0_0_0">Рідний Голос</li><li data-id="0_1_0">FanVoxUA</li></ul></div>
          </div>
          <div class="playlists-videos"><div class="playlists-items"><ul>
            <li data-file="https://ashdi.vip/vod/101" data-id="0_0_0_0">1 серія</li>
            <li data-file="https://ashdi.vip/vod/201" data-id="0_1_0_0">1 серія</li>
            <li data-file="https://fenixplay.xyz/vod/abc" data-id="0_1_0_1">1 серія</li>
            <li data-file="https://ashdi.vip/vod/202" data-id="0_1_0_0">2 серія</li>
          </ul></div></div>
        </div>`;
    const studios = parseAnitubePlaylistsHtml(frag);
    expect(studios).toHaveLength(2);
    // Озвучення перед субтитрами.
    expect(studios[0].translatorId).toBe("anitube:0");
    expect(studios[0].translatorName).toBe("FanVoxUA");
    expect(studios[0].episodes).toHaveLength(2);
    expect(studios[0].episodes[0]).toEqual([1, "https://ashdi.vip/vod/201"]);
    expect(studios[0].episodes[1]).toEqual([2, "https://ashdi.vip/vod/202"]);
    expect(studios[1].translatorId).toBe("anitube:1");
    expect(studios[1].translatorName).toBe("Рідний Голос (Субтитри)");
    expect(studios[1].episodes).toHaveLength(1);
  });
});

describe("anitube — дрібні правила", () => {
  test("пріоритет плеєрів і номер серії за замовчуванням", () => {
    const frag = `<div class="playlists-videos">
      <li data-file="//tortuga.wtf/vod/1" data-id="0_0_0_0">перша</li>
      <li data-file="https://ashdi.vip/vod/2" data-id="0_0_0_1">перша</li>
      <li data-file="https://moonanime.net/x" data-id="0_0_0_2">2</li>
    </div>`;
    // Номера в тексті нема → seq + 1 (1 і 2) — різні серії; moonanime пропущено.
    expect(parseAnitubePlaylistsHtml(frag)).toEqual([
      {
        translatorId: "anitube:0",
        translatorName: "Українська",
        episodes: [
          [1, "https://tortuga.wtf/vod/1"],
          [2, "https://ashdi.vip/vod/2"],
        ],
      },
    ]);
    const better = `<div class="playlists-videos">
      <li data-file="https://tortuga.wtf/vod/1" data-id="0_0_0_0">1 серія</li>
      <li data-file="https://ashdi.vip/vod/2" data-id="0_0_0_1">1 серія</li></div>`;
    expect(parseAnitubePlaylistsHtml(better)[0].episodes).toEqual([[1, "https://ashdi.vip/vod/2"]]);
  });

  test("URL-и, сезон із назви, JSON-відповідь", () => {
    expect(buildAnitubeCatalogUrl(ANITUBE_BASE + "/", 1)).toBe("https://anitube.in.ua/anime/");
    expect(buildAnitubeCatalogUrl(ANITUBE_BASE, 4)).toBe("https://anitube.in.ua/anime/page/4/");
    expect(buildAnitubePlaylistsUrl("6088", "")).toBe(
      "https://anitube.in.ua/engine/ajax/playlists.php?news_id=6088&xfield=playlist",
    );
    expect(buildAnitubePlaylistsUrl("6088", "a b")).toBe(
      "https://anitube.in.ua/engine/ajax/playlists.php?news_id=6088&xfield=playlist&user_hash=a%20b",
    );
    expect(anitubeSeasonNum("Чорна конюшина (2 сезон)")).toBe(2);
    expect(anitubeSeasonNum("Чорна конюшина")).toBe(1);
    expect(extractPlaylistsResponse('{"success":true,"response":"<b>x</b>"}')).toBe("<b>x</b>");
    expect(extractPlaylistsResponse('{"response":1}')).toBeUndefined();
    expect(extractPlaylistsResponse("<html>403</html>")).toBeUndefined();
  });
});

describe("anitube — живі сторінки (фікстури)", () => {
  test("каталог і пошук", () => {
    const cards = parseAnitubeCards(fx("catalog.html"));
    expect(cards.length).toBeGreaterThanOrEqual(10);
    for (const c of cards) {
      expect(c.id).toMatch(/^at-\d+$/);
      expect(c.poster).toMatch(/^https:\/\/anitube\.in\.ua\/uploads\//);
      expect(c.miscInfo).toMatch(/^(19|20)\d{2}$/);
    }
    const found = parseAnitubeCards(fx("search.html"));
    expect(found.map((c) => [c.title, c.miscInfo])).toContainEqual(["Чорна конюшина (2 сезон)", "2026"]);
    expect(anitubeCardsToSearchItems(found)[0]).toMatchObject({ year: "2026", entityType: "Аніме" });
  });

  test("сторінка тайтлу", () => {
    const d = parseAnitubeDetailHtml(fx("detail.html"), DETAIL_URL);
    expect(d.title).toBe("Чорна конюшина (2 сезон)");
    expect(d.newsId).toBe("6088");
    expect(d.loginHash).toMatch(/^[0-9a-f]{40}$/);
    expect(d.poster).toMatch(/^https:\/\/anitube\.in\.ua\/uploads\/posts\//);
    expect(d.description.length).toBeGreaterThan(0);
    // Як і в UDX: перше посилання /xfsearch/year/ на сторінці — з бічного фільтра, а не року тайтлу.
    expect(d.infoTable[0][0]).toBe("Рік");
  });

  test("плейлист: студії, порядок, лише Playerjs-плеєри", () => {
    const studios = parseAnitubePlaylistsHtml(extractPlaylistsResponse(fx("playlists.json"))!);
    expect(studios.map((s) => s.translatorName)).toEqual([
      "Рідний Голос",
      "FanVoxUА",
      "Шалене Чаювання",
      "Далі Буде",
      "Рідний Голос (Субтитри)",
      "Шалене Чаювання (Субтитри)",
    ]);
    expect(studios.map((s) => s.translatorId)).toEqual(studios.map((_, i) => `anitube:${i}`));
    for (const s of studios) {
      expect(s.episodes.every(([, u]) => /ashdi|hdvbua|tortuga|zetvideo/.test(u))).toBe(true);
      const nums = s.episodes.map(([n]) => n);
      expect(nums).toEqual([...nums].sort((a, b) => a - b));
    }

    const page = parseAnitubeDetailHtml(fx("detail.html"), DETAIL_URL);
    const { result, initial } = buildAnitubeDetails(page, DETAIL_URL, studios);
    expect(result.details.id).toBe("at-6088");
    expect(result.details.seasons).toEqual([{ id: "2", title: "2 сезон" }]);
    expect(result.details.episodes).toHaveLength(studios[0].episodes.length);
    expect(result.lazy["anitube:0|2|1"]).toBe(`embed|${studios[0].episodes[0][1]}`);
    expect(initial).toEqual({ key: "anitube:0|2|1", embedUrl: studios[0].episodes[0][1] });
  });

  test("одна серія (фільм) — без сезонів і вкладок серій", () => {
    const page = parseAnitubeDetailHtml("<h1>Фільм</h1>", "https://anitube.in.ua/1-film.html");
    const { result } = buildAnitubeDetails(page, "https://anitube.in.ua/1-film.html", [
      { translatorId: "anitube:0", translatorName: "Студія", episodes: [[1, "https://ashdi.vip/vod/1"]] },
    ]);
    expect(result.details.seasons).toEqual([]);
    expect(result.details.episodes).toEqual([]);
    expect(result.lazy).toEqual({ "anitube:0|1|1": "embed|https://ashdi.vip/vod/1" });
  });

  test("заголовок: лише прямі текстові вузли h2", () => {
    const d = parseAnitubeDetailHtml(
      `<div class="story_c"><h2>  Назва <ul><li>модерація</li></ul> тайтлу </h2></div>`,
      "https://anitube.in.ua/2-x.html",
    );
    expect(d.title).toBe("Назва тайтлу");
    expect(d.newsId).toBe("2");
  });
});

describe("anitube — details() з підміненою мережею", () => {
  afterEach(restoreDirect);

  test("плейлист через AJAX і перший потік", async () => {
    const calls = mockRoutes({
      [DETAIL_URL]: () => fx("detail.html"),
      [buildAnitubePlaylistsUrl("6088", parseAnitubeDetailHtml(fx("detail.html"), DETAIL_URL).loginHash)]: () =>
        fx("playlists.json"),
      "https://ashdi.vip/vod/292128": () => fx("embed.html"),
    });
    const r = await anitube.details(DETAIL_URL);
    expect(r.details.translators).toHaveLength(6);
    expect(r.details.initialStreams?.qualities[0].hlsUrl).toContain("ashdi.vip");
    expect(r.streams["anitube:0|2|1"]).toBe(r.details.initialStreams!);
    const ajax = calls.find(([u]) => u.includes("playlists.php"))!;
    expect(ajax[1].referer).toBe(DETAIL_URL);
    expect(ajax[1].headers?.["X-Requested-With"]).toBe("XMLHttpRequest");

    const s = await anitube.resolveLazy!("embed|https://ashdi.vip/vod/292128", DETAIL_URL);
    expect(s.qualities[0].hlsUrl).toMatch(/\.m3u8$/);
  });

  test("403 на плейлисті (нема Referer) — метадані без перекладачів", async () => {
    mockRoutes({ [DETAIL_URL]: () => fx("detail.html") });
    const r = await anitube.details(DETAIL_URL);
    expect(r.details.title).toBe("Чорна конюшина (2 сезон)");
    expect(r.details.translators).toEqual([]);
    expect(r.lazy).toEqual({});
  });

  test("catalog лише для аніме", async () => {
    mockRoutes({});
    expect(await anitube.catalog({ category: "films" })).toEqual([]);
  });
});

describe.skipIf(!LIVE)("anitube — живі запити (RDX_LIVE=1)", () => {
  beforeAll(restoreDirect);

  test("каталог і пошук", async () => {
    const cards = await anitube.catalog({ category: "anime" });
    expect(cards.length).toBeGreaterThan(5);
    const found = await anitube.search("Чорна конюшина");
    expect(found.some((c) => c.id === "at-6088")).toBe(true);
  }, 60_000);

  test("сторінка тайтлу доступна без Referer", async () => {
    const r = await anitube.details(DETAIL_URL);
    expect(r.details.title).toBe("Чорна конюшина (2 сезон)");
  }, 60_000);

  // ВІДОМА ПРОБЛЕМА ТВ: playlists.php відповідає 403 без Referer з домену anitube.in.ua
  // (X-Requested-With теж обов'язковий). Тест «падає очікувано»; коли з'явиться обхід — стане червоним.
  test.failing("ВІДОМА ПРОБЛЕМА ТВ: плейлист і перший потік без Referer", async () => {
    const r = await anitube.details(DETAIL_URL);
    expect(r.details.translators.length).toBeGreaterThan(0);
    expect(r.details.initialStreams?.qualities[0].hlsUrl).toMatch(/\.m3u8/);
  }, 60_000);

  test("embed ashdi напряму, без Referer", async () => {
    const s = await anitube.resolveLazy!("embed|https://ashdi.vip/vod/292121", "");
    expect(s.qualities[0].hlsUrl).toMatch(/\.m3u8/);
  }, 30_000);
});
