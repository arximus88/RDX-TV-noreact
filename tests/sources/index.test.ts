import "./happydom-compat";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { availableKeys, details } from "../../src/lib/sources";
import { cleanInfoTable } from "../../src/lib/sources/scrape-utils";
import { mockRoutes, restoreDirect } from "./mock-net";

const fx = (p: string) => readFileSync(new URL(`../fixtures/${p}`, import.meta.url), "utf8");

describe("cleanInfoTable", () => {
  test("прибирає незаповнені шаблони, порожні значення й повтори", () => {
    expect(
      cleanInfoTable([
        ["Рік", "2022"],
        ["Вік", "+ - глядачам від  років"],
        ["Жанр", "  драма •  кримінал "],
        ["Звук", "-"],
        ["Країна", "н/д"],
        ["", "щось"],
        ["Режисер:", "Allen Coulter"],
        ["Жанр", "дубль"],
        ["Вік", "16+"],
        ["Тривалість", "00:45:00"],
      ]),
    ).toEqual([
      ["Рік", "2022"],
      ["Жанр", "драма • кримінал"],
      ["Режисер", "Allen Coulter"],
      ["Вік", "16+"],
      ["Тривалість", "00:45:00"],
    ]);
  });
});

describe("details() — пошук альтернатив без altUrls", () => {
  afterEach(restoreDirect);

  const ENEYIDA_URL = "https://eneyida.tv/8177-korol-talsy-2022.html";
  // Справжня сторінка «Декстера» стоїть за карткою «Король Талси» — для злиття важливі лише озвучки.
  const UAFIX_URL = "https://uafix.net/serials/dekster-voskresinnja/";
  const uafixSearch = `
    <a class="sres-wrap clearfix" href="${UAFIX_URL}">
      <div class="sres-img"><img src="/uploads/posts/2022-11/tk.jpg" /></div>
      <div class="sres-text"><h2>Король Талси / Tulsa King</h2><div class="sres-desc">Серіал 2022 року</div></div>
    </a>`;
  const routes = {
    [ENEYIDA_URL]: () => fx("eneyida/series.html"),
    "https://hdvbua.pro/embd/1754": () => fx("eneyida/series-embed.html"),
    [`https://uafix.net/index.php?do=search&subaction=search&story=${encodeURIComponent("Король Талси")}`]: uafixSearch,
    // Пошук знаходить і сам тайтл: dedup пошуку зводить uafix в altUrls картки eneyida.
    "https://eneyida.tv/index.php?do=search": `
      <article class="short related_item"><div class="short_in">
        <a class="short_img img_box" href="${ENEYIDA_URL}"><img data-src="/uploads/posts/2022-11/tulsa-king-2022.jpg">
          <div class="metaBottom">4 сезон 9 серія</div></a>
        <a class="short_title" href="${ENEYIDA_URL}">Король Талси</a>
        <div class="short_subtitle"><a href="#">2022</a> &bull; Tulsa King</div>
      </div></article>`,
    // Інші джерела нічого не знаходять (порожня сторінка, а не 404 — без шуму в лозі).
    "https://anitube.in.ua/index.php?do=search": "",
    [`https://uaserials.com/index.php?do=search&subaction=search&story=${encodeURIComponent("Король Талси")}`]: "",
    [UAFIX_URL]: () => fx("uafix/series.html"),
    "https://uafix.net/serials/dekster-voskresinnja/season-01-episode-01/": () => fx("uafix/episode.html"),
    "https://zetvideo.net/vod/21012": () => fx("uafix/episode-embed.html"),
  };

  test("зливає озвучки іншого джерела, чистить факти й кешує знайдені URL", async () => {
    const calls = mockRoutes(routes);
    const d = await details(ENEYIDA_URL);
    expect(d.translators.map((t) => t.id)).toEqual(["eneyida:0", "eneyida:1", "uafix:0"]);
    expect(d.infoTable.some(([k]) => k === "Вік")).toBe(false);
    expect(d.infoTable[0]).toEqual(["Рік", "2022"]);
    expect([...availableKeys(ENEYIDA_URL)].some((k) => k.startsWith("uafix:0|"))).toBe(true);
    const searches = () => calls.filter(([u]) => u.includes("search") || u.includes("story=")).length;
    const first = searches();
    expect(first).toBeGreaterThan(0);

    // Повторне відкриття: пошук не повторюється, альтернатива та сама.
    const again = await details(ENEYIDA_URL);
    expect(searches()).toBe(first);
    expect(again.translators.map((t) => t.id)).toContain("uafix:0");
  });
});
