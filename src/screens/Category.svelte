<script lang="ts">
  import { categoryFeed, type Category, type MediaCard } from "../lib/sources";
  import { cardSubtitle, openCard } from "../lib/open";
  import Button from "../ui/Button.svelte";
  import Grid from "../ui/Grid.svelte";
  import Message from "../ui/Message.svelte";
  import PosterCard from "../ui/PosterCard.svelte";
  import Screen from "../ui/Screen.svelte";
  import Spinner from "../ui/Spinner.svelte";

  const TITLES: Record<Category, string> = {
    films: "Фільми",
    series: "Серіали",
    cartoons: "Мультфільми",
    anime: "Аніме",
  };

  let { category }: { category: Category } = $props();

  let items = $state<MediaCard[]>([]);
  let page = $state(1);
  let loading = $state(false);
  let error = $state("");
  let exhausted = $state(false);

  async function loadPage(p: number) {
    loading = true;
    error = "";
    try {
      const next = await categoryFeed(category, p);
      const seen = new Set(items.map((c) => c.url));
      const fresh = next.filter((c) => !seen.has(c.url));
      if (!fresh.length) exhausted = true;
      items = p === 1 ? next : [...items, ...fresh];
      page = p;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    // Нова вкладка — з чистого аркуша.
    void category;
    items = [];
    exhausted = false;
    void loadPage(1);
  });
</script>

<Screen title={TITLES[category]}>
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
    <Message icon="film" title="Порожньо" text="Джерела нічого не повернули для цієї категорії." />
  {:else if !exhausted}
    <div class="center"><Button onclick={() => loadPage(page + 1)}>Показати ще</Button></div>
  {/if}
</Screen>

<style>
  .center {
    display: flex;
    justify-content: center;
    padding: 0 0 var(--s-9);
  }
</style>
