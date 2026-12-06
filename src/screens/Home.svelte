<script lang="ts">
  import { categoryFeed, homeFeed, type CatalogQuery, type MediaCard } from "../lib/sources";
  import { cardSubtitle, openCard } from "../lib/open";
  import { router } from "../lib/router.svelte";
  import { library } from "../lib/store/library.svelte";
  import Button from "../ui/Button.svelte";
  import FeedRail from "../ui/FeedRail.svelte";
  import Message from "../ui/Message.svelte";
  import MoreCard from "../ui/MoreCard.svelte";
  import PosterCard from "../ui/PosterCard.svelte";
  import Rail from "../ui/Rail.svelte";
  import Screen from "../ui/Screen.svelte";
  import Spinner from "../ui/Spinner.svelte";

  let feed = $state<MediaCard[]>([]);
  let error = $state("");
  let loading = $state(true);

  async function load() {
    loading = true;
    error = "";
    try {
      feed = await homeFeed();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }
  void load();

  const hero = $derived(feed[0]);
  const watching = $derived(library.continueWatching.slice(0, 20));
  const later = $derived(library.watchLater.slice(0, 20));

  /** Тематичні полиці: вантажаться ліниво, коли до них доходить прокрутка. */
  const RAILS: Array<{ title: string; more: string; q: CatalogQuery }> = [
    { title: "Популярні фільми", more: "Усі популярні фільми", q: { category: "films", sort: "popular" } },
    { title: "Популярні серіали", more: "Усі популярні серіали", q: { category: "series", sort: "popular" } },
    { title: "Топ за рейтингом", more: "Увесь топ фільмів", q: { category: "films", sort: "rating" } },
    { title: "Комедії", more: "Усі комедії", q: { category: "films", genre: "comedy" } },
    { title: "Бойовики", more: "Усі бойовики", q: { category: "films", genre: "action" } },
    { title: "Аніме", more: "Усе аніме", q: { category: "anime" } },
    { title: "Мультфільми для всієї родини", more: "Усі мультфільми", q: { category: "cartoons", sort: "popular" } },
    { title: "Серіали-детективи", more: "Усі детективи", q: { category: "series", genre: "detective" } },
    { title: "Жахи", more: "Усі жахи", q: { category: "films", genre: "horror" } },
    { title: "Фантастика", more: "Уся фантастика", q: { category: "films", genre: "fiction" } },
  ];

  function openAll(q: CatalogQuery) {
    router.openCategory(q.category, { genre: q.genre, year: q.year, sort: q.sort });
  }
</script>

<Screen>
  {#if hero}
    <section class="hero">
      <div class="hero-text">
        <span class="kicker">Новинка</span>
        <h1>{hero.title}</h1>
        <p class="meta">{cardSubtitle(hero)}</p>
        <div class="actions">
          <Button variant="primary" icon="play" onclick={() => openCard(hero)}>Дивитись</Button>
          <Button icon={library.inWatchLater(hero.url) ? "check" : "bookmark"} onclick={() => library.toggleWatchLater(hero)}>
            {library.inWatchLater(hero.url) ? "У списку" : "Дивитися пізніше"}
          </Button>
        </div>
      </div>
      {#if hero.poster}<img referrerpolicy="no-referrer" class="hero-poster" src={hero.poster} alt="" />{/if}
    </section>
  {/if}

  {#if watching.length}
    <Rail title="Продовжити перегляд">
      {#each watching as p (p.url)}
        <PosterCard
          title={p.title}
          poster={p.poster}
          subtitle={p.season > 1 || p.episode > 1 ? `Сезон ${p.season}, серія ${p.episode}` : ""}
          progress={p.durationSec ? p.positionSec / p.durationSec : 0}
          onclick={() => openCard(p)}
        />
      {/each}
    </Rail>
  {/if}

  {#if later.length}
    <Rail title="Дивитися пізніше">
      {#each later as b (b.url)}
        <PosterCard title={b.title} poster={b.poster} onclick={() => openCard(b)} />
      {/each}
      {#if library.watchLater.length > later.length}<MoreCard label="Увесь список" onclick={() => router.go("library")} />{/if}
    </Rail>
  {/if}

  {#if loading}
    <div class="center"><Spinner /></div>
  {:else if error}
    <Message title="Каталог не завантажився" text={error}>
      <Button icon="rotateCw" onclick={load}>Спробувати ще</Button>
    </Message>
  {:else}
    <Rail title="Новинки">
      {#each feed.slice(1, 25) as c (c.url)}
        <PosterCard title={c.title} poster={c.poster} subtitle={cardSubtitle(c)} rating={c.rating} onclick={() => openCard(c)} />
      {/each}
      <MoreCard label="Усі новинки фільмів" onclick={() => router.openCategory("films", { sort: "new" })} />
    </Rail>

    {#each RAILS as r (r.title)}
      <FeedRail title={r.title} load={() => categoryFeed(r.q)} more={{ label: r.more, onclick: () => openAll(r.q) }} />
    {/each}
  {/if}
  <div class="tail"></div>
</Screen>

<style>
  .hero {
    position: relative;
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    height: 440px;
    margin: 0 var(--safe-x) var(--s-5);
    padding: var(--s-7);
    border-radius: var(--r-l);
    background: linear-gradient(110deg, var(--surface-2) 30%, var(--accent-soft));
    overflow: hidden;
  }
  .hero-text {
    position: relative;
    z-index: 1;
    max-width: 1100px;
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .kicker {
    color: var(--accent);
    font-size: var(--t-s);
    font-weight: var(--w-bold);
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  h1 {
    font-size: var(--t-hero);
    line-height: var(--lh-tight);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .meta {
    color: var(--text-dim);
  }
  .actions {
    display: flex;
    gap: var(--s-4);
    margin-top: var(--s-4);
  }
  .hero-poster {
    position: absolute;
    right: var(--s-7);
    top: 50%;
    height: 380px;
    width: 254px;
    margin-top: -190px;
    object-fit: cover;
    border-radius: var(--r-m);
    box-shadow: var(--shadow-pop);
    transform: rotate(3deg);
  }
  .center {
    display: flex;
    justify-content: center;
    padding: var(--s-9);
  }
  .tail {
    height: var(--s-9);
  }
</style>
