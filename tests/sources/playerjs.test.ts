import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parsePlayerjsHtml, parseStreamValue } from "../../src/lib/sources/playerjs";

const fx = (p: string) => readFileSync(new URL(`../fixtures/${p}`, import.meta.url), "utf8");

describe("playerjs — порт Rust-тестів", () => {
  test("test_parse_playerjs_single_film", () => {
    const html = `
        <script>
        var player = new Playerjs({
            id: "player",
            file: "https://s11.hdvbua.pro/media/content/stream/2025/1011930/index.m3u8"
        });
        </script>`;
    const parsed = parsePlayerjsHtml(html, "eneyida", "Eneyida")!;
    expect(parsed.translators).toHaveLength(1);
    expect(parsed.translators[0].id).toBe("eneyida:0");
    expect(parsed.defaultStream!.qualities[0].hlsUrl).toBe(
      "https://s11.hdvbua.pro/media/content/stream/2025/1011930/index.m3u8",
    );
  });

  test("test_parse_playerjs_series_tree", () => {
    const html = `
        <script>
        Playerjs({
            id: "playerlist_1011944",
            file: '[{"title":"1 сезон","folder":[{"title":"Двохгол. зак.","folder":[{"title":"1 серія","file":"https://s11.hdvbua.pro/1/1/index.m3u8","subtitle":""},{"title":"2 серія","file":"https://s11.hdvbua.pro/1/2/index.m3u8","subtitle":""}]}]}]'
        });
        </script>`;
    const parsed = parsePlayerjsHtml(html, "eneyida", "Eneyida")!;
    expect(parsed.translators).toHaveLength(1);
    expect(parsed.translators[0].name).toBe("Двохгол. зак.");
    expect(parsed.seasons).toHaveLength(1);
    expect(parsed.seasons[0].id).toBe("1");
    expect(parsed.episodes).toHaveLength(2);
    expect(parsed.streams["eneyida:0|1|2"].qualities[0].hlsUrl).toBe("https://s11.hdvbua.pro/1/2/index.m3u8");
  });
});

describe("playerjs — крайні випадки", () => {
  test("якості з префіксами та вибір 1080 за замовчуванням", () => {
    const s = parseStreamValue("[480p]https://a.test/480.mp4,[720p]https://a.test/720.mp4,[1080p Ultra]https://a.test/1080.m3u8")!;
    expect(s.qualities.map((q) => q.label)).toEqual(["480p", "720p", "1080p Ultra"]);
    expect(s.qualities[0].mp4Url).toBe("https://a.test/480.mp4");
    expect(s.qualities[2].hlsUrl).toBe("https://a.test/1080.m3u8");
    expect(s.defaultQuality).toBe("1080p Ultra");
  });

  test("субтитри: з міткою, без мітки, порожня мітка, сміття", () => {
    const s = parseStreamValue("https://a.test/x.m3u8", "[English]https://a.test/en.vtt, https://a.test/uk.vtt,[]https://a.test/z.vtt,[bad]ftp://no,junk")!;
    expect(s.subtitles).toEqual([
      { label: "English", url: "https://a.test/en.vtt" },
      { label: "Українська", url: "https://a.test/uk.vtt" },
      { label: "Українська", url: "https://a.test/z.vtt" },
    ]);
  });

  test("не-http значення → undefined", () => {
    expect(parseStreamValue("   ")).toBeUndefined();
    expect(parseStreamValue("/relative/path.m3u8")).toBeUndefined();
  });

  test("екрановані слеші й subtitle з подвійними лапками", () => {
    const html = `<script>new Playerjs({file:"https:\\/\\/a.test\\/v.m3u8", subtitle:"[UA]https:\\/\\/a.test\\/s.vtt"})</script>`;
    const p = parsePlayerjsHtml(html, "uafix", "Укр")!;
    expect(p.defaultStream!.qualities[0].hlsUrl).toBe("https://a.test/v.m3u8");
    expect(p.defaultStream!.subtitles).toEqual([{ label: "UA", url: "https://a.test/s.vtt" }]);
    expect(p.translators[0].name).toBe("Укр");
  });

  test("запасний варіант — пряме посилання на m3u8 без Playerjs", () => {
    const p = parsePlayerjsHtml(`<video src="https://cdn.test/a/index.m3u8?t=1"></video>`, "x", "X")!;
    expect(p.streams["x:0|1|1"].qualities[0].hlsUrl).toBe("https://cdn.test/a/index.m3u8?t=1");
  });

  test("фільм із кількома озвученнями (плаский список)", () => {
    const json = JSON.stringify([
      { title: "Дубляж", file: "https://a.test/d.m3u8" },
      { title: "", file: "https://a.test/o.m3u8" },
      { title: "Дубляж", file: "https://a.test/d2.m3u8" },
    ]);
    const p = parsePlayerjsHtml(`Playerjs({file:'${json}'})`, "uafix", "Оригінал")!;
    expect(p.translators.map((t) => [t.id, t.name, t.isActive])).toEqual([
      ["uafix:0", "Дубляж", true],
      ["uafix:1", "Оригінал", false],
    ]);
    // Як у UDX: однакова назва — той самий перекладач, потік перезаписується.
    expect(p.streams["uafix:0|1|1"].qualities[0].hlsUrl).toBe("https://a.test/d2.m3u8");
    expect(p.defaultStream!.qualities[0].hlsUrl).toBe("https://a.test/d.m3u8");
  });

  test("Озвучення → серії напряму (сезон 1 за замовчуванням)", () => {
    const json = JSON.stringify([
      { title: "Студія А", folder: [{ title: "Серія 1", file: "https://a.test/1.m3u8" }, { title: "Серія 2", file: "https://a.test/2.m3u8" }] },
      { title: "Студія Б", folder: [{ title: "Серія 2", file: "https://b.test/2.m3u8" }] },
    ]);
    const p = parsePlayerjsHtml(`Playerjs({file:'${json}'})`, "eneyida", "Укр")!;
    expect(p.seasons).toEqual([{ id: "1", title: "1 сезон" }]);
    expect(p.episodes.map((e) => e.episodeId)).toEqual(["1", "2"]);
    expect(Object.keys(p.streams).sort()).toEqual(["eneyida:0|1|1", "eneyida:0|1|2", "eneyida:1|1|2"]);
  });

  test("Озвучення → Сезон → Серія; номер з назви або fallback за індексом", () => {
    const json = JSON.stringify([
      { title: "Студія", folder: [{ title: "Season two", folder: [{ title: "Пілот", file: "https://a.test/p.m3u8" }] }] },
    ]);
    const p = parsePlayerjsHtml(`Playerjs({file:'${json}'})`, "eneyida", "Укр")!;
    expect(p.seasons).toEqual([{ id: "1", title: "Season two" }]);
    expect(p.episodes).toEqual([{ seasonId: "1", episodeId: "1", title: "Пілот" }]);
  });

  test("Сезон → серії напряму: перекладач за замовчуванням", () => {
    const json = JSON.stringify([{ title: "Сезон 3", folder: [{ title: "1 серія", file: "https://a.test/1.m3u8" }] }]);
    const p = parsePlayerjsHtml(`Playerjs({file:'${json}'})`, "anitube", "Українська")!;
    expect(p.translators[0]).toMatchObject({ id: "anitube:0", name: "Українська" });
    expect(p.streams["anitube:0|3|1"]).toBeDefined();
  });

  test("невалідний JSON або невірні типи полів → undefined (як serde)", () => {
    expect(parsePlayerjsHtml(`Playerjs({file:'[{"title":1,"file":"https://a.test/x.m3u8"}]'})`, "x", "X")).toBeUndefined();
    expect(parsePlayerjsHtml(`Playerjs({file:'[{"title":"a","folder":null}]'})`, "x", "X")).toBeUndefined();
    expect(parsePlayerjsHtml(`Playerjs({file:'[]'})`, "x", "X")).toBeUndefined();
    // file: null валідний; як у UDX — перекладач і порожній сезон без потоків.
    const empty = parsePlayerjsHtml(`Playerjs({file:'[{"title":"a","file":null}]'})`, "x", "X")!;
    expect(empty.translators.map((t) => t.name)).toEqual(["a"]);
    expect(empty.seasons).toEqual([{ id: "1", title: "1 сезон" }]);
    expect(empty.streams).toEqual({});
    expect(empty.defaultStream).toBeUndefined();
    expect(parsePlayerjsHtml(`<html>nothing</html>`, "x", "X")).toBeUndefined();
  });
});

describe("playerjs — живі embed-сторінки (фікстури)", () => {
  test("hdvbua фільм (eneyida)", () => {
    const p = parsePlayerjsHtml(fx("eneyida/film-embed.html"), "eneyida", "Українська")!;
    expect(p.translators).toHaveLength(1);
    expect(p.defaultStream!.qualities[0].hlsUrl).toMatch(/^https:\/\/s\d+\.hdvbua\.pro\/.+\/index\.m3u8$/);
    expect(p.defaultStream!.subtitles[0].url).toMatch(/\.vtt$/);
  });

  test("hdvbua серіал: озвучення → сезони → серії", () => {
    const p = parsePlayerjsHtml(fx("eneyida/series-embed.html"), "eneyida", "Українська")!;
    expect(p.translators.map((t) => t.name)).toEqual(["HDrezka Studio", "Двохгол. зак."]);
    expect(p.seasons.map((s) => s.id)).toEqual(["1", "2", "3", "4"]);
    expect(p.episodes.length).toBeGreaterThan(30);
    expect(p.streams["eneyida:0|1|1"].qualities[0].hlsUrl).toContain("tulsa.king.s01e01");
  });

  test("zetvideo (uafix) і ashdi (anitube)", () => {
    expect(parsePlayerjsHtml(fx("uafix/film-embed.html"), "uafix", "Укр")!.defaultStream!.qualities[0].hlsUrl).toContain("whalefall");
    expect(parsePlayerjsHtml(fx("uafix/episode-embed.html"), "uafix", "Укр")!.defaultStream!.qualities[0].hlsUrl).toContain("dexter_resurrection_s01e01");
    expect(parsePlayerjsHtml(fx("anitube/embed.html"), "anitube", "Укр")!.defaultStream!.qualities[0].hlsUrl).toContain("ashdi.vip");
  });

  test("zetvideo без Referer віддає 404-сторінку → потоку нема", () => {
    expect(parsePlayerjsHtml(fx("uafix/film-embed-noreferer.html"), "uafix", "Укр")).toBeUndefined();
  });
});
