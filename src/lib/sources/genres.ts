/**
 * Канонічні жанри, роки й сортування для фільтрів каталогу.
 *
 * Ідентифікатор жанру (`GenreId`) — спільний для всіх джерел; кожне джерело саме
 * перекладає його у свій slug / id (див. `buildXxxQueryUrl` у файлах джерел).
 * Джерело, яке не вміє жанр, рік чи сортування, для такого запиту пропускається.
 */
import type { Category, CatalogSort } from "./types";

export type { CatalogSort } from "./types";

export type GenreId =
  | "action"
  | "comedy"
  | "drama"
  | "thriller"
  | "horror"
  | "fiction"
  | "fantasy"
  | "detective"
  | "crime"
  | "adventures"
  | "melodrama"
  | "romance"
  | "family"
  | "historical"
  | "military"
  | "documentary"
  | "biographical"
  | "western"
  | "musical"
  | "sport"
  | "isekai"
  | "mecha"
  | "school"
  | "supernatural"
  | "slice"
  | "shounen"
  | "mystic";

export interface GenreDef {
  id: GenreId;
  /** Назва в множині, як у меню й заголовках полиць: «Комедії». */
  label: string;
}

const G: Record<GenreId, string> = {
  action: "Бойовики",
  comedy: "Комедії",
  drama: "Драми",
  thriller: "Трилери",
  horror: "Жахи",
  fiction: "Фантастика",
  fantasy: "Фентезі",
  detective: "Детективи",
  crime: "Кримінал",
  adventures: "Пригоди",
  melodrama: "Мелодрами",
  romance: "Романтика",
  family: "Сімейні",
  historical: "Історичні",
  military: "Військові",
  documentary: "Документальні",
  biographical: "Біографічні",
  western: "Вестерни",
  musical: "Музичні",
  sport: "Спорт",
  isekai: "Ісекай",
  mecha: "Меха",
  school: "Школа",
  supernatural: "Надприродне",
  slice: "Буденність",
  shounen: "Шьонен",
  mystic: "Містика",
};

const LIVE_ACTION: GenreId[] = [
  "action",
  "comedy",
  "drama",
  "thriller",
  "horror",
  "fiction",
  "fantasy",
  "detective",
  "crime",
  "adventures",
  "melodrama",
  "family",
  "historical",
  "military",
  "documentary",
  "biographical",
  "western",
  "musical",
];

const BY_CATEGORY: Record<Category, GenreId[]> = {
  films: LIVE_ACTION,
  series: LIVE_ACTION,
  cartoons: ["comedy", "adventures", "family", "fantasy", "fiction", "action", "drama", "detective", "musical"],
  anime: [
    "action",
    "comedy",
    "drama",
    "romance",
    "fantasy",
    "fiction",
    "isekai",
    "adventures",
    "detective",
    "horror",
    "thriller",
    "sport",
    "mecha",
    "school",
    "supernatural",
    "slice",
    "shounen",
    "mystic",
  ],
};

/** Жанри, які має сенс пропонувати в категорії (хоча б одне джерело їх уміє). */
export function genresFor(category: Category): GenreDef[] {
  return BY_CATEGORY[category].map((id) => ({ id, label: G[id] }));
}

export function genreLabel(id: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(G, id) ? G[id as GenreId] : undefined;
}

/**
 * Жанр за підписом зі сторінки тайтлу («комедія», «Бойовик», «драма»…).
 * Для клікабельних жанрів у деталях: `genreFromText("Комедія") === "comedy"`.
 */
export function genreFromText(text: string): GenreId | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return undefined;
  for (const [stem, id] of STEMS) if (t.startsWith(stem)) return id;
  return undefined;
}

const STEMS: Array<[string, GenreId]> = [
  ["бойов", "action"],
  ["екшн", "action"],
  ["комед", "comedy"],
  ["драм", "drama"],
  ["трилер", "thriller"],
  ["трилл", "thriller"],
  ["жах", "horror"],
  ["фантаст", "fiction"],
  ["фентез", "fantasy"],
  ["детектив", "detective"],
  ["кримін", "crime"],
  ["пригод", "adventures"],
  ["мелодрам", "melodrama"],
  ["романт", "romance"],
  ["сімей", "family"],
  ["істор", "historical"],
  ["військ", "military"],
  ["документ", "documentary"],
  ["біограф", "biographical"],
  ["вестерн", "western"],
  ["музи", "musical"],
  ["мюзикл", "musical"],
  ["спорт", "sport"],
  ["ісекай", "isekai"],
  ["меха", "mecha"],
  ["школ", "school"],
  ["надприрод", "supernatural"],
  ["буденн", "slice"],
  ["шьонен", "shounen"],
  ["містик", "mystic"],
];

export const SORT_LABELS: Record<CatalogSort, string> = {
  new: "Новинки",
  popular: "Популярні",
  rating: "За рейтингом",
};

/** Сортування запиту з урахуванням застарілого `filter: "popular"`. */
export function sortOf(q: { sort?: CatalogSort; filter?: string }): CatalogSort {
  return q.sort ?? (q.filter === "popular" ? "popular" : "new");
}

/** Роки для фільтра: від поточного вниз до 2000-го. */
export function yearOptions(now = new Date()): number[] {
  const out: number[] = [];
  for (let y = now.getFullYear(); y >= 2000; y--) out.push(y);
  return out;
}

/** Числове значення рейтингу з рядка картки («8.5», «7,9», «IMDb 7.1») або NaN. */
export function ratingValue(r: string | undefined): number {
  const m = r ? /\d+(?:[.,]\d+)?/.exec(r) : null;
  return m ? parseFloat(m[0].replace(",", ".")) : NaN;
}
