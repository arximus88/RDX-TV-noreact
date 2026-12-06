import "./happydom-compat";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { setHttpTransport } from "../../src/lib/net/http";
import { SOURCES, searchCorrected } from "../../src/lib/sources";
import {
  apostropheVariants,
  cleanSuggestion,
  collapseConsecutiveDups,
  fixMixedScript,
  isPlausibleCorrection,
  levenshtein,
  queryVariants,
  rankCorrections,
  swapLayout,
} from "../../src/lib/sources/fuzzy";
import { resolveTmdbMatch, setTmdbApiKey, suggestTitlesForQuery, tmdbEnabled } from "../../src/lib/sources/tmdb";
import type { MediaCard, Source } from "../../src/lib/sources/types";
import { restoreDirect, restoreDirectH2 } from "./mock-net";

describe("levenshtein", () => {
  test("базові випадки", () => {
    expect(levenshtein("", "")).toBe(0);
    expect(levenshtein("", "абв")).toBe(3);
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(levenshtein("відьмакк", "відьмак")).toBe(1);
    expect(levenshtein("відьмок", "відьмак")).toBe(1);
    // Рахує символи, а не UTF-16 одиниці.
    expect(levenshtein("😀a", "😀b")).toBe(1);
  });
});

describe("локальні варіанти запиту", () => {
  test("повтори літер", () => {
    expect(collapseConsecutiveDups("відьмакк")).toBe("відьмак");
    expect(collapseConsecutiveDups("Відьммакк")).toBe("Відьмак");
    expect(collapseConsecutiveDups("відьмак")).toBeNull();
    // Цифри не чіпаємо: «2001» — не опечатка.
    expect(collapseConsecutiveDups("2001")).toBeNull();
  });

  test("шумові слова й рік", () => {
    expect(cleanSuggestion("Відьмак серіал дивитись онлайн 2019")).toBe("Відьмак");
    expect(cleanSuggestion("«Дюна»: частина друга!")).toBe("Дюна частина друга");
    expect(cleanSuggestion("пам'ять")).toBe("пам'ять");
  });

  test("латинська розкладка", () => {
    expect(swapLayout("dslmvfr")).toBe("відьмак");
    expect(swapLayout("Ltyn")).toBe("Дент");
    expect(swapLayout("gfv`znm")).toBe("памʼять");
    expect(swapLayout("відьмак")).toBeNull();
    expect(swapLayout("doctor who?")).toBeNull();
  });

  test("латинські двійники в кириличному слові", () => {
    expect(fixMixedScript("вiдьмак")).toBe("відьмак");
    expect(fixMixedScript("вiдьмак witcher")).toBe("відьмак witcher");
    expect(fixMixedScript("відьмак")).toBeNull();
  });

  test("апострофи", () => {
    expect(apostropheVariants("пам'ять")).toEqual(["пам’ять", "память"]);
    expect(apostropheVariants("памʼять")).toEqual(["пам’ять", "пам'ять", "память"]);
    expect(apostropheVariants("дюна")).toEqual([]);
  });

  test("queryVariants: порядок, без повторів і без самого запиту", () => {
    expect(queryVariants("відьмакк")).toEqual(["відьмак"]);
    expect(queryVariants("відьмакк серіал онлайн")).toEqual(["відьмакк", "відьмак"]);
    expect(queryVariants("dslmvfr")).toEqual(["відьмак"]);
    // `{` — це «Х» на тій самій клавіші; розкладку міняємо до чистки розділових знаків.
    expect(queryVariants("Ljrnjh {fec")).toEqual(["Ljrnjh fec", "Доктор Хаус"]);
    expect(queryVariants("відьмак")).toEqual([]);
  });
});

describe("відбір виправлень", () => {
  test("isPlausibleCorrection", () => {
    expect(isPlausibleCorrection("відьмакк", "Відьмак")).toBe(true);
    expect(isPlausibleCorrection("відьмак", "Відьмак")).toBe(false); // те саме
    expect(isPlausibleCorrection("відьмак", "Дюна")).toBe(false);
  });

  test("rankCorrections бере початок довгої назви й сортує за відстанню", () => {
    const titles = ["Відьми Іст-Енду", "Відьмак: Сирени з глибин / The Witcher: Sirens of the Deep", "Дюна"];
    expect(rankCorrections("відьмок", titles)).toEqual(["Відьмак", "Відьми"]);
    expect(rankCorrections("гарі потер", ["Гаррі Поттер і філософський камінь"])).toEqual(["Гаррі Поттер"]);
    expect(rankCorrections("ab", titles)).toEqual([]);
  });
});

/* ---------------- Пошук із виправленням на підставних джерелах ---------------- */

function card(title: string, source = "eneyida", year = "2019"): MediaCard {
  const slug = encodeURIComponent(title.toLowerCase());
  return {
    id: slug,
    url: `https://${source}.test/${slug}`,
    title,
    poster: "",
    entityType: "Серіал",
    miscInfo: year,
    altUrls: [],
    source: source as MediaCard["source"],
  };
}

/** Підставне джерело: відповідь на запит — з таблиці (точний збіг рядка), решта — порожньо. */
function fakeSource(id: string, table: Record<string, MediaCard[]>, log: string[]): Source {
  return {
    id: id as Source["id"],
    name: id,
    baseUrl: `https://${id}.test`,
    owns: (u) => u.startsWith(`https://${id}.test`),
    catalog: async () => [],
    search: async (q) => {
      log.push(q);
      return table[q] ?? [];
    },
    autocomplete: async () => [],
    details: async () => {
      throw new Error("не потрібно");
    },
  };
}

describe("searchCorrected", () => {
  const saved = [...SOURCES];
  let log: string[] = [];

  function useSources(table: Record<string, MediaCard[]>) {
    log = [];
    SOURCES.splice(0, SOURCES.length, fakeSource("eneyida", table, log));
  }

  beforeAll(() => setTmdbApiKey(null));
  afterEach(restoreDirect);
  afterAll(() => {
    SOURCES.splice(0, SOURCES.length, ...saved);
    setTmdbApiKey(undefined);
  });

  test("є сильні збіги — без виправлення й без зайвих запитів", async () => {
    useSources({ "відьмак": [card("Відьмак"), card("Відьмак: Кошмар вовка", "eneyida", "2021")] });
    const r = await searchCorrected("відьмак");
    expect(r.correctedQuery).toBeUndefined();
    expect(r.cards.map((c) => c.title)).toEqual(["Відьмак", "Відьмак: Кошмар вовка"]);
    expect(log).toEqual(["відьмак"]);
  });

  test("порожньо → локальний варіант (повтор літери)", async () => {
    useSources({ "відьмак": [card("Відьмак")] });
    const r = await searchCorrected("відьмакк");
    expect(r.correctedQuery).toBe("відьмак");
    expect(r.cards.map((c) => c.title)).toEqual(["Відьмак"]);
  });

  test("набрано в латинській розкладці", async () => {
    useSources({ "відьмак": [card("Відьмак")] });
    expect((await searchCorrected("dslmvfr")).correctedQuery).toBe("відьмак");
  });

  test("лише слабкі збіги → виправлення з назв уже знайдених карток, слабкі йдуть слідом", async () => {
    useSources({
      "відьмок": [card("Відьми Іст-Енду"), card("Відьмак: Сирени з глибин", "eneyida", "2025")],
      "Відьмак": [card("Відьмак"), card("Відьмак: Сирени з глибин", "eneyida", "2025")],
    });
    const r = await searchCorrected("відьмок");
    expect(r.correctedQuery).toBe("Відьмак");
    expect(r.cards.map((c) => c.title)).toEqual(["Відьмак", "Відьмак: Сирени з глибин", "Відьми Іст-Енду"]);
  });

  test("нічого не допомогло — повертає вихідний результат без виправлення", async () => {
    useSources({});
    const r = await searchCorrected("зюзюкщо");
    expect(r).toEqual({ cards: [] });
  });

  test("без ключа TMDB мережу не чіпає", async () => {
    const urls: string[] = [];
    setHttpTransport(async (url) => {
      urls.push(url);
      return { status: 500, ok: false, url, text: "" };
    });
    useSources({});
    await searchCorrected("гарі потер");
    expect(tmdbEnabled()).toBe(false);
    expect(await suggestTitlesForQuery("гарі потер")).toEqual([]);
    expect(await resolveTmdbMatch("Відьмак")).toBeNull();
    expect(urls).toEqual([]);
  });

  test("з ключем TMDB: виправлений початок назви, потім повна й оригінальна", async () => {
    setTmdbApiKey("test-key");
    const urls: string[] = [];
    setHttpTransport(async (url) => {
      urls.push(url);
      const body = {
        results: [
          { id: 1, media_type: "person", name: "Гаррі Поттер" },
          {
            id: 671,
            media_type: "movie",
            title: "Гаррі Поттер і філософський камінь",
            original_title: "Harry Potter and the Philosopher's Stone",
          },
        ],
      };
      return { status: 200, ok: true, url, text: JSON.stringify(body) };
    });
    // Сайт знає тайтл лише за оригінальною назвою (вона в miscInfo картки).
    const hp = card("Гаррі Поттер і філософський камінь", "eneyida", "2001 • Harry Potter and the Philosopher's Stone");
    useSources({ "Harry Potter and the Philosopher's Stone": [hp] });
    const r = await searchCorrected("гарі потер");
    setTmdbApiKey(null);
    expect(urls.length).toBe(1);
    expect(urls[0]).toStartWith("https://api.themoviedb.org/3/search/multi?api_key=test-key&language=uk-UA");
    expect(r.correctedQuery).toBe("Harry Potter and the Philosopher's Stone");
    expect(log).toEqual([
      "гарі потер",
      "Гаррі Поттер",
      "Гаррі Поттер і філософський камінь",
      "Harry Potter and the Philosopher's Stone",
    ]);
  });
});

/* ---------------- Живі запити ---------------- */

const LIVE = process.env.RDX_LIVE === "1";
const HAS_TMDB = Boolean(process.env.VITE_TMDB_API_KEY?.trim());

describe.skipIf(!LIVE)("пошук з опечатками — живі запити (RDX_LIVE=1)", () => {
  // uakino.best вимагає HTTP/2 (див. mock-net.ts); решті джерел він не заважає.
  beforeAll(() => {
    restoreDirectH2();
    setTmdbApiKey(null);
  });
  afterAll(() => {
    restoreDirect();
    setTmdbApiKey(undefined);
  });

  for (const [typo, expected] of [
    ["відьмакк", "Відьмак"],
    ["dslmvfr", "Відьмак"],
    ["вiдьмак", "Відьмак"],
    ["відьмок", "Відьмак"],
  ] as const) {
    test(`«${typo}» без TMDB → «${expected}»`, async () => {
      const r = await searchCorrected(typo);
      console.log(`[live] ${typo} → «${r.correctedQuery ?? "—"}»: ${r.cards.slice(0, 3).map((c) => c.title).join(" | ")}`);
      expect(r.cards[0]?.title.toLowerCase()).toStartWith(expected.toLowerCase());
    }, 60_000);
  }

  test.skipIf(!HAS_TMDB)("«гарі потер» через TMDB → «Гаррі Поттер…»", async () => {
    setTmdbApiKey(undefined);
    try {
      const r = await searchCorrected("гарі потер");
      console.log(`[live tmdb] гарі потер → «${r.correctedQuery ?? "—"}»: ${r.cards.slice(0, 3).map((c) => c.title).join(" | ")}`);
      expect(r.cards[0]?.title.toLowerCase()).toContain("гаррі поттер");
    } finally {
      setTmdbApiKey(null);
    }
  }, 60_000);
});
