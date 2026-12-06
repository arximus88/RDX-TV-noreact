<script lang="ts">
  import { inView } from "../lib/inview";
  import { cardSubtitle, openCard } from "../lib/open";
  import { router, type BrowseFilters } from "../lib/router.svelte";
  import { categoryFeed, type CatalogSort, type Category, type MediaCard } from "../lib/sources";
  import { genreLabel, genresFor, SORT_LABELS, yearOptions } from "../lib/sources/genres";
  import Button from "../ui/Button.svelte";
  import Chip from "../ui/Chip.svelte";
  import Grid from "../ui/Grid.svelte";
  import Message from "../ui/Message.svelte";
  import PickerSheet from "../ui/PickerSheet.svelte";
  import PosterCard from "../ui/PosterCard.svelte";
  import Screen from "../ui/Screen.svelte";
  import SelectButton from "../ui/SelectButton.svelte";
  import Spinner from "../ui/Spinner.svelte";

  const TITLES: Record<Category, string> = {
    films: "Фільми",
    series: "Серіали",
    cartoons: "Мультфільми",
    anime: "Аніме",
  };

  /** «Усі» в пікерах — порожній рядок (значення пікера мусить бути примітивом). */
  const ANY = "";

  let { category }: { category: Category } = $props();

  const filters = $derived(router.filters[category]);
  const sort = $derived<CatalogSort>(filters.sort ?? "new");

  let items = $state<MediaCard[]>([]);
  let page = $state(1);
  let loading = $state(false);
  let error = $state("");
  let exhausted = $state(false);
  let picker = $state<"genre" | "year" | "sort" | null>(null);
  /** Номер запиту: відповіді на старі фільтри відкидаються. */
  let generation = 0;

  async function loadPage(p: number) {
    const gen = generation;
    const f = filters;
    loading = true;
    error = "";
    try {
      const next = await categoryFeed({ category, page: p, genre: f.genre, year: f.year, sort: f.sort });
      if (gen !== generation) return;
      const seen = new Set(p === 1 ? [] : items.map((c) => c.url));
      const fresh = next.filter((c) => !seen.has(c.url));
      if (!fresh.length) exhausted = true;
      items = p === 1 ? fresh : [...items, ...fresh];
      page = p;
    } catch (e) {
      if (gen === generation) error = e instanceof Error ? e.message : String(e);
    } finally {
      if (gen === generation) loading = false;
    }
  }

  $effect(() => {
    // Нова категорія чи фільтри — з чистого аркуша.
    void category;
    void filters.genre;
    void filters.year;
    void filters.sort;
    generation++;
    items = [];
    page = 1;
    exhausted = false;
    void loadPage(1);
  });

  function more() {
    if (!loading && !exhausted && !error && items.length) void loadPage(page + 1);
  }

  function apply(patch: BrowseFilters) {
    picker = null;
    router.setFilters(category, { ...filters, ...patch });
  }

  const genreOptions = $derived([{ value: ANY, label: "Усі жанри" }, ...genresFor(category).map((g) => ({ value: g.id, label: g.label }))]);
  const yearOpts = [{ value: 0, label: "Будь-який" }, ...yearOptions().map((y) => ({ value: y, label: String(y) }))];
  const sortOpts = (Object.keys(SORT_LABELS) as CatalogSort[]).map((s) => ({ value: s, label: SORT_LABELS[s] }));

  const hasFilters = $derived(Boolean(filters.genre || filters.year || sort !== "new"));
</script>

<Screen title={TITLES[category]}>
  <div class="bar" data-nav-group>
    <SelectButton
      label="Жанр"
      value={filters.genre ? (genreLabel(filters.genre) ?? filters.genre) : "Усі"}
      active={Boolean(filters.genre)}
      onclick={() => (picker = "genre")}
    />
    <SelectButton label="Рік" value={filters.year ? String(filters.year) : "Будь-який"} active={Boolean(filters.year)} onclick={() => (picker = "year")} />
    <SelectButton label="Сортування" value={SORT_LABELS[sort]} active={sort !== "new"} onclick={() => (picker = "sort")} />

    {#if hasFilters}
      <span class="sep" aria-hidden="true"></span>
      {#if filters.genre}<Chip removable onclick={() => apply({ genre: undefined })}>{genreLabel(filters.genre) ?? filters.genre}</Chip>{/if}
      {#if filters.year}<Chip removable onclick={() => apply({ year: undefined })}>{filters.year}</Chip>{/if}
      {#if sort !== "new"}<Chip removable onclick={() => apply({ sort: undefined })}>{SORT_LABELS[sort]}</Chip>{/if}
    {/if}
  </div>

  {#if items.length}
    <Grid>
      {#each items as c (c.url)}
        <PosterCard title={c.title} poster={c.poster} subtitle={cardSubtitle(c)} rating={c.rating} onclick={() => openCard(c)} />
      {/each}
    </Grid>
  {/if}

  {#if loading}
    <div class="center"><Spinner /></div>
  {:else if error}
    <Message title="Не вдалося завантажити" text={error}>
      <Button icon="rotateCw" onclick={() => loadPage(page)}>Спробувати ще</Button>
    </Message>
  {:else if !items.length}
    {#if hasFilters}
      <Message icon="film" title="Нічого не знайшлося" text="Жодне джерело не має такого поєднання фільтрів. Спробуйте прибрати рік чи жанр.">
        <Button icon="x" onclick={() => router.setFilters(category, {})}>Скинути фільтри</Button>
      </Message>
    {:else}
      <Message icon="film" title="Порожньо" text="Джерела нічого не повернули для цієї категорії." />
    {/if}
  {:else if !exhausted}
    <!-- Автопідвантаження, коли кінець сітки наближається; кнопка — запасний шлях -->
    <div class="center" use:inView={{ margin: 900, onenter: more }}>
      <Button onclick={more}>Показати ще</Button>
    </div>
  {/if}
</Screen>

{#if picker === "genre"}
  <PickerSheet
    title="Жанр"
    options={genreOptions}
    selected={filters.genre ?? ANY}
    onpick={(v) => apply({ genre: v || undefined })}
    onclose={() => (picker = null)}
  />
{:else if picker === "year"}
  <PickerSheet
    title="Рік виходу"
    options={yearOpts}
    selected={filters.year ?? 0}
    onpick={(v) => apply({ year: v || undefined })}
    onclose={() => (picker = null)}
  />
{:else if picker === "sort"}
  <PickerSheet title="Сортування" options={sortOpts} selected={sort} onpick={(v) => apply({ sort: v === "new" ? undefined : v })} onclose={() => (picker = null)} />
{/if}

<style>
  .bar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--s-4);
    padding: var(--s-4) var(--safe-x) 0;
  }
  .sep {
    width: 2px;
    height: 40px;
    margin: 0 var(--s-2);
    background: var(--line-strong);
  }
  .center {
    display: flex;
    justify-content: center;
    padding: 0 0 var(--s-9);
  }
</style>
