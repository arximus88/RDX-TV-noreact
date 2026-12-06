import { describe, expect, test } from "bun:test";
import {
  cardKind,
  deduplicateCards,
  disambiguateTranslatorNames,
  extractAllDedupKeys,
  filterIrrelevantSearchResults,
  interleaveAndDedupSearchItems,
  interleaveAndDedupSearchItemsMulti,
  interleaveMulti,
  interleaveTandem,
  normalizeKeyPart,
  rankSearchResults,
} from "../../src/lib/sources/dedup";
import type { MediaCard, SearchItem, SourceId, Translator } from "../../src/lib/sources/types";

function sourceOf(url: string): SourceId {
  if (url.includes("eneyida.")) return "eneyida";
  if (url.includes("uafix.")) return "uafix";
  if (url.includes("anitube.")) return "anitube";
  return "uaserials";
}

function makeCard(id: string, url: string, title: string, misc: string, series?: string): MediaCard {
  const c: MediaCard = {
    id,
    url,
    title,
    poster: "https://example.com/p.jpg",
    entityType: series !== undefined ? "Серіал" : "Фільм",
    miscInfo: misc,
    altUrls: [],
    source: sourceOf(url),
  };
  if (series !== undefined) c.seriesInfo = series;
  return c;
}

function tr(id: string, name: string, language: string, isActive = false): Translator {
  return { id, name, language, isActive, isPremium: false };
}

function si(title: string, origTitle: string, year: string, entityType: string, url: string): SearchItem {
  return { title, origTitle, year, entityType, url };
}

// ─────────────── порт #[cfg(test)] з dedup.rs ───────────────

describe("dedup.rs tests", () => {
  test("test_dedup_merges_eneyida_and_uaserials_into_single_card", () => {
    const c1 = makeCard(
      "en-9866",
      "https://eneyida.tv/9866-dekster-voskresinnia.html",
      "Декстер: Воскресіння / Dexter: Resurrection",
      "2025 • США • Трилер",
      "1 сезон",
    );
    const c2 = makeCard(
      "uas_5511",
      "https://uaserials.com/5511-dekster-voskresinnia-s2025.html",
      "Декстер: Воскресіння (1 сезон)",
      "2025",
      "1 сезон 10 серій",
    );
    c2.rating = "9.1";
    const d = deduplicateCards([c1, c2]);
    expect(d.length).toBe(1);
    expect(d[0]!.altUrls).toEqual(["https://uaserials.com/5511-dekster-voskresinnia-s2025.html"]);
    expect(d[0]!.rating).toBe("9.1");
  });

  test("test_dedup_keeps_different_years_separate", () => {
    const c1 = makeCard("1", "https://eneyida.tv/1-dune.html", "Дюна", "1984");
    const c2 = makeCard("2", "https://uaserials.com/2-dune.html", "Дюна", "2021");
    expect(deduplicateCards([c1, c2]).length).toBe(2);
  });

  test("test_interleave_tandem_alternates_equally_and_deduplicates", () => {
    const a = [
      makeCard("en-1", "https://eneyida.tv/1-alpha.html", "Альфа", "2024"),
      makeCard("en-2", "https://eneyida.tv/2-shared.html", "Спільний фільм", "2025"),
      makeCard("en-3", "https://eneyida.tv/3-gamma.html", "Гамма", "2023"),
    ];
    const b = [
      makeCard("uas_1", "https://uaserials.com/1-beta.html", "Бета", "2024"),
      makeCard("uas_2", "https://uaserials.com/2-shared.html", "Спільний фільм", "2025 • США • Бойовик"),
      makeCard("uas_3", "https://uaserials.com/3-delta.html", "Дельта", "2022"),
    ];
    const merged = interleaveTandem(a, b);
    expect(merged.map((c) => c.title)).toEqual(["Альфа", "Бета", "Спільний фільм", "Гамма", "Дельта"]);
    expect(merged[2]!.altUrls).toEqual(["https://uaserials.com/2-shared.html"]);
    expect(merged[2]!.miscInfo).toBe("2025 • США • Бойовик");
  });

  test("test_dedup_merges_by_slash_variant_and_original_title", () => {
    const c1 = makeCard(
      "en-wind",
      "https://eneyida.tv/100-viter-duzhchaie.html",
      "Вітер дужчає / Здійнявся вітер",
      "2013 • Kaze tachinu",
    );
    const c2 = makeCard(
      "uas_wind",
      "https://uaserials.com/200-zdijnyavsya-viter.html",
      "Здійнявся вітер",
      "2013 • Kaze tachinu",
    );
    const merged = interleaveTandem([c1], [c2]);
    expect(merged.length).toBe(1);
    expect(merged[0]!.altUrls).toEqual(["https://uaserials.com/200-zdijnyavsya-viter.html"]);
  });

  test("test_dedup_merges_different_ukrainian_translations_with_same_orig_title", () => {
    const c1 = makeCard("en-wind", "https://eneyida.tv/100-viter-duzhchaie.html", "Вітер дужчає", "2013 • Kaze tachinu");
    const c2 = makeCard(
      "uas_wind",
      "https://uaserials.com/200-zdijnyavsya-viter.html",
      "Здійнявся вітер",
      "2013 • Kaze tachinu",
    );
    const merged = interleaveTandem([c1], [c2]);
    expect(merged.length).toBe(1);
    expect(merged[0]!.altUrls).toEqual(["https://uaserials.com/200-zdijnyavsya-viter.html"]);
  });

  test("test_interleave_and_dedup_search_items_merges_variants", () => {
    const a = [
      si("Вітер дужчає / Здійнявся вітер", "Kaze tachinu", "2013", "Аніме", "https://eneyida.tv/100.html"),
      si("Дюна", "Dune", "2021", "Фільм", "https://eneyida.tv/101.html"),
    ];
    const b = [
      si("Здійнявся вітер", "Kaze tachinu", "2013", "Аніме", "https://uaserials.com/200.html"),
      si("Дюна", "Dune", "1984", "Фільм", "https://uaserials.com/201.html"),
    ];
    const merged = interleaveAndDedupSearchItems(a, b, 10);
    expect(merged.map((m) => m.url)).toEqual([
      "https://eneyida.tv/100.html",
      "https://eneyida.tv/101.html",
      "https://uaserials.com/201.html",
    ]);
  });

  test("test_disambiguate_translator_names_only_labels_collisions", () => {
    const t = [
      tr("eneyida:0", "Дубляж", "uk", true),
      tr("uas:0", "Дубляж", "Українська"),
      tr("uas:1", "Цікава Ідея", "Українська"),
    ];
    disambiguateTranslatorNames(t);
    expect(t.map((x) => x.name)).toEqual(["Дубляж • Eneyida", "Дубляж • UASerials", "Цікава Ідея"]);
  });

  test("test_disambiguate_labels_generic_uafix_translator_even_without_collision", () => {
    const t = [tr("uafix:0", "Українська", "uk", true), tr("uas:0", "Sunnysiders", "Українська")];
    disambiguateTranslatorNames(t);
    expect(t.map((x) => x.name)).toEqual(["Українська • UAFLIX", "Sunnysiders"]);
  });

  test("test_interleave_multi_dedups_four_providers_cleanly", () => {
    const cEn = makeCard("en-1", "https://eneyida.tv/1.html", "Монолог травниці", "2024 • Kusuriya", "1 сезон");
    cEn.entityType = "Аніме";
    const cUas = makeCard("ua-1", "https://uaserials.com/1.html", "Монолог фармацевта", "2024 • Kusuriya", "1 сезон");
    cUas.entityType = "Аніме";
    const cUf1 = makeCard("uf-1", "https://uafix.net/films/whalefall/", "Падіння кита", "Whalefall");
    const cUf2 = makeCard("uf-2", "https://uafix.net/anime/kusuriya/", "Монолог травниці", "Kusuriya");
    cUf2.entityType = "Аніме";
    const cAt = makeCard("at-1", "https://anitube.in.ua/6085-kusuriya.html", "Монолог травниці", "2024");
    cAt.entityType = "Аніме";

    const merged = interleaveMulti([[cEn], [cUas], [cUf1, cUf2], [cAt]]);
    expect(merged.length).toBe(2);
    expect(merged[0]!.altUrls.length).toBe(3);
    expect(merged[1]!.id).toBe("uf-1");
  });

  test("test_dedup_merges_cross_provider_anime_and_series_variants", () => {
    const ufAnime = makeCard(
      "uf-rayearth",
      "https://uafix.net/serials/magic-knight-rayearth/",
      "Чарівний лицар Рейарт",
      "Magic Knight Rayearth",
    );
    ufAnime.entityType = "Серіал";
    const atAnime = makeCard("at-rayearth", "https://anitube.in.ua/100-rayearth.html", "Чарівний лицар Рейарт", "2026");
    atAnime.entityType = "Аніме";
    const enDune = makeCard(
      "en-dune",
      "https://eneyida.tv/101-dune-prophecy.html",
      "Дюна: Пророцтво",
      "2024 • Dune: Prophecy",
    );
    const ufDune = makeCard("uf-dune", "https://uafix.net/serials/dune-prophecy/", "Дюна. Пророцтво", "Dune: Prophecy");
    ufDune.entityType = "Серіал";
    const uasInv = makeCard("uas-inv", "https://uaserials.com/invincible.html", "Невколупний", "Invincible");
    uasInv.entityType = "Мультфільм";
    const ufInv = makeCard(
      "uf-inv",
      "https://uafix.net/serials/invincible/",
      "Невколупний / Невразливий",
      "Невразливий / Invincible",
    );
    ufInv.entityType = "Серіал";

    const d = deduplicateCards([ufAnime, atAnime, enDune, ufDune, uasInv, ufInv]);
    expect(d.length).toBe(3);
    expect(d.map((c) => c.altUrls.length)).toEqual([1, 1, 1]);
  });

  test("test_dedup_keeps_single_cyrillic_cross_kind_and_same_provider_separate", () => {
    const ufGangs = makeCard("uf-hoods", "https://uafix.net/films/hoods/", "Гангстери", "Громили / Hoods");
    const atGangsta = makeCard("at-gangsta", "https://anitube.in.ua/200-gangsta.html", "Ґанґста / Гангстери", "2015");
    atGangsta.entityType = "Аніме";
    const enBatmanMovie = makeCard("en-batman-film", "https://eneyida.tv/1-the-batman.html", "Бетмен", "2022 • The Batman");
    const enBatmanSeries = makeCard(
      "en-batman-series",
      "https://eneyida.tv/2-the-batman.html",
      "Бетмен",
      "The Batman",
      "1 сезон",
    );
    enBatmanSeries.entityType = "Серіал";
    expect(deduplicateCards([ufGangs, atGangsta, enBatmanMovie, enBatmanSeries]).length).toBe(4);
  });

  test("test_filter_irrelevant_search_results_drops_noise_for_strong_query", () => {
    const cards = [
      makeCard("uf-garfild", "https://uaserials.com/4418-garfild.html", "Гарфілд", "2004 • Garfield"),
      makeCard(
        "uf-garfild-kino",
        "https://uaserials.com/8872-garfild-u-kino.html",
        "Ґарфілд у кіно",
        "2024 • The Garfield Movie",
      ),
      makeCard(
        "uf-garfild-2",
        "https://uaserials.com/4419-garfild-2.html",
        "Гарфілд 2",
        "2006 • Garfield: A Tale of Two Kitties",
      ),
      makeCard(
        "uas-hp",
        "https://uaserials.com/1695-hp.html",
        "Гаррі Поттер і філософський камінь",
        "2001 • Harry Potter and the Sorcerer's Stone",
      ),
      makeCard(
        "en-spider",
        "https://eneyida.tv/6941-spider.html",
        "Людина-павук: Додому шляху нема",
        "2021 • Spider-Man: No Way Home",
      ),
    ];
    const [filtered, strong] = filterIrrelevantSearchResults(cards, "Гарфілд");
    expect(strong).toBe(3);
    expect(filtered.map((c) => c.id)).toEqual(["uf-garfild", "uf-garfild-kino", "uf-garfild-2"]);
  });

  test("test_filter_irrelevant_search_results_keeps_weak_hits_for_typo_queries", () => {
    const cards = [
      makeCard("uas-gangster", "https://uaserials.com/5882-gangster.html", "Гангстер, коп і диявол", "2019 • Akinjeon"),
    ];
    const [filtered, strong] = filterIrrelevantSearchResults(cards, "Ганстер");
    expect(strong).toBe(0);
    expect(filtered.length).toBe(1);
  });

  test("test_rank_search_results_folds_ukrainian_ghe_variants", () => {
    const cards = [
      makeCard(
        "uf-garfild-kino",
        "https://uaserials.com/8872-garfild-u-kino.html",
        "Ґарфілд у кіно",
        "2024 • The Garfield Movie",
      ),
    ];
    const [filtered, strong] = filterIrrelevantSearchResults(cards, "Гарфілд");
    expect(strong).toBe(1);
    expect(filtered.length).toBe(1);
  });

  test("test_rank_search_results_prioritizes_exact_and_prefix_matches", () => {
    const noisyAnime = makeCard("at-noise", "https://anitube.in.ua/999-mag.html", "Магічна академія", "2024");
    const prefixHp = makeCard(
      "en-hp1",
      "https://eneyida.tv/1-hp.html",
      "Гаррі Поттер і філософський камінь",
      "2001 • Harry Potter",
    );
    const subHp = makeCard(
      "uf-hp2",
      "https://uafix.net/films/world-harry/",
      "Світ Гаррі Поттера",
      "2026 • World of Harry Potter",
    );
    const exactHp = makeCard("uas-hp", "https://uaserials.com/hp.html", "Гаррі Поттер", "2001");
    const prefixHp2 = makeCard("uf-hp3", "https://uafix.net/films/hp-2/", "Гаррі Поттер і таємна кімната", "2002");
    const ranked = rankSearchResults([noisyAnime, prefixHp, subHp, exactHp, prefixHp2], "Гаррі Поттер");
    expect(ranked.map((c) => c.id)).toEqual(["uas-hp", "en-hp1", "uf-hp3", "uf-hp2", "at-noise"]);
  });

  test("test_dedup_prefers_vertical_poster_over_uafix_thumbnail", () => {
    const uf = makeCard(
      "uf-sword",
      "https://uafix.net/anime/reincarnated-as-a-sword/",
      "Моє переродження в меч",
      "Reincarnated as a Sword",
    );
    uf.poster = "https://uafix.net/uploads/posts/2026-01/banner.jpg";
    uf.entityType = "Аніме";
    const at = makeCard("at-sword", "https://anitube.in.ua/5000-sword.html", "Моє переродження в меч", "2026");
    at.poster = "https://anitube.in.ua/uploads/mini/full-news-poster/sword.jpg";
    at.entityType = "Аніме";
    const d = deduplicateCards([uf, at]);
    expect(d.length).toBe(1);
    expect(d[0]!.poster).toBe("https://anitube.in.ua/uploads/mini/full-news-poster/sword.jpg");
  });
});

// ─────────────── додаткові: Unicode і семантика Rust ───────────────

describe("Unicode-семантика як у Rust", () => {
  test("normalizeKeyPart: регістр кирилиці, ґ/ё, латинські діакритики, апострофи", () => {
    expect(normalizeKeyPart("  ҐАРФІЛД  ")).toBe("гарфілд");
    expect(normalizeKeyPart("Ёлка")).toBe("елка");
    expect(normalizeKeyPart("Amélie — Poulain!")).toBe("amelie poulain");
    expect(normalizeKeyPart("Хав'єр Бардем")).toBe("хавєр бардем");
    expect(normalizeKeyPart("Хав’єр")).toBe("хавєр");
    expect(normalizeKeyPart("ŁÓDŹ")).toBe("lodz");
  });

  test("normalizeKeyPart: суфікс сезону без урахування регістру", () => {
    expect(normalizeKeyPart("Декстер (1 СЕЗОН)")).toBe("декстер");
    expect(normalizeKeyPart("Відьмак 3 сезон")).toBe("відьмак");
  });

  test("normalizeKeyPart: багатосимвольний lowercase (İ → i̇) і нелатинські цифри як alphanumeric", () => {
    expect(normalizeKeyPart("İstanbul")).toBe("i̇stanbul");
    expect(normalizeKeyPart("Ⅻ cats")).toBe("ⅻ cats"); // Nl — numeric у Rust
  });

  test("ключ із 2 кодових точок (емодзі/сурогатна пара рахується як 1 символ)", () => {
    const c = makeCard("1", "https://uaserials.com/1.html", "Я", "");
    expect(extractAllDedupKeys(c)).toEqual([]); // 1 символ < 2
    const c2 = makeCard("2", "https://uaserials.com/2.html", "𝔸", "");
    // '𝔸' (U+1D538) — Alphabetic; одна кодова точка, хоча `.length === 2`.
    expect(extractAllDedupKeys(c2)).toEqual([]);
    const c3 = makeCard("3", "https://uaserials.com/3.html", "Ох", "");
    expect(extractAllDedupKeys(c3)).toEqual(["ох"]);
  });

  test("рік: межа слова Unicode — '2021' всередині кириличного слова не рік", () => {
    const a = makeCard("a", "https://eneyida.tv/a.html", "Фільм", "абв2021");
    const b = makeCard("b", "https://uaserials.com/b.html", "Фільм", "1999");
    // У a року немає (у JS-ному `\b` він знайшовся б) → злиття за назвою.
    expect(deduplicateCards([a, b]).length).toBe(1);
  });

  test("чисті роки й «/»-частини, що є роками, не стають ключами", () => {
    const c = makeCard("1", "https://uaserials.com/1.html", "Дюна / 2021", "2021 • Dune");
    expect(extractAllDedupKeys(c)).toEqual(["дюна", "dune"]);
  });

  test("miscInfo довший за байтами UTF-8 (а не символами) замінює наявний", () => {
    // 'Сша' = 6 байт / 3 символи; 'USAx' = 4 байти / 4 символи → Rust оставляє кириличний.
    const a = makeCard("a", "https://eneyida.tv/a.html", "Тест", "Сша");
    const b = makeCard("b", "https://uaserials.com/b.html", "Тест", "USAx");
    const d = deduplicateCards([a, b]);
    expect(d.length).toBe(1);
    expect(d[0]!.miscInfo).toBe("Сша");
  });

  test("cardKind", () => {
    expect(cardKind(makeCard("1", "https://uaserials.com/1-x-s2016.html", "X", ""))).toBe("series");
    expect(cardKind(makeCard("1", "https://anitube.in.ua/1.html", "X", ""))).toBe("anime");
    expect(cardKind(makeCard("1", "https://uaserials.com/1.html", "X", "", "1 сезон"))).toBe("series");
    expect(cardKind(makeCard("1", "https://uaserials.com/1.html", "X", ""))).toBe("film");
  });
});

describe("інша поведінка", () => {
  test("повтор URL: перша картка лишається, рейтинг підтягується", () => {
    const a = makeCard("a", "https://uaserials.com/a.html", "А", "");
    const b = { ...a, id: "b", rating: "7.0" };
    const d = deduplicateCards([a, b]);
    expect(d.length).toBe(1);
    expect(d[0]!.id).toBe("a");
    expect(d[0]!.rating).toBe("7.0");
  });

  test("картки без URL відкидаються; вхідні об'єкти не мутуються", () => {
    const a = makeCard("a", "https://eneyida.tv/a.html", "Спільна назва", "2020");
    const b = makeCard("b", "https://uaserials.com/b.html", "Спільна назва", "2020");
    const empty = makeCard("e", "", "Порожня", "");
    const d = deduplicateCards([a, b, empty]);
    expect(d.length).toBe(1);
    expect(d[0]!.altUrls).toEqual(["https://uaserials.com/b.html"]);
    expect(a.altUrls).toEqual([]);
  });

  test("altUrls вхідної картки переносяться", () => {
    const a = makeCard("a", "https://eneyida.tv/a.html", "Назва", "2020");
    const b = makeCard("b", "https://uaserials.com/b.html", "Назва", "2020");
    b.altUrls = ["https://uafix.net/films/c/", "https://eneyida.tv/a.html"];
    expect(deduplicateCards([a, b])[0]!.altUrls).toEqual(["https://uaserials.com/b.html", "https://uafix.net/films/c/"]);
  });

  test("interleaveAndDedupSearchItemsMulti: limit і три списки", () => {
    const mk = (t: string, u: string): SearchItem => ({ title: t, url: u });
    const r = interleaveAndDedupSearchItemsMulti(
      [[mk("А1", "a1"), mk("А2", "a2")], [mk("Б1", "b1")], [mk("В1", "c1"), mk("А1", "c2"), mk("В3", "c3")]],
      4,
    );
    expect(r.map((x) => x.url)).toEqual(["a1", "b1", "c1", "a2"]);
  });

  test("disambiguate: назва вже містить джерело → не дублюється", () => {
    const t = [tr("uas:0", "Дубляж UASerials", "uk"), tr("eneyida:0", "Дубляж UASerials", "uk")];
    disambiguateTranslatorNames(t);
    expect(t.map((x) => x.name)).toEqual(["Дубляж UASerials", "Дубляж UASerials • Eneyida"]);
  });

  test("порожній запит не змінює порядок", () => {
    const cards = [makeCard("a", "https://x/a", "Б", ""), makeCard("b", "https://x/b", "А", "")];
    expect(rankSearchResults(cards, "  !! ").map((c) => c.id)).toEqual(["a", "b"]);
    expect(filterIrrelevantSearchResults(cards, "")[1]).toBe(0);
  });
});
