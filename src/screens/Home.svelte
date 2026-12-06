<script lang="ts">
  import { homeFeed, type MediaCard } from "../lib/sources";
  import { cardSubtitle, openCard } from "../lib/open";
  import { library } from "../lib/store/library.svelte";
  import Button from "../ui/Button.svelte";
  import Message from "../ui/Message.svelte";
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
  const bookmarks = $derived(library.bookmarks.slice(0, 20));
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

  {#if loading}
    <div class="center"><Spinner /></div>
  {:else if error}
    <Message title="Каталог не завантажився" text={error}>
      <Button icon="rotateCw" onclick={load}>Спробувати ще</Button>
    </Message>
  {:else}
    <Rail title="Нове на джерелах">
      {#each feed.slice(1) as c (c.url)}
        <PosterCard title={c.title} poster={c.poster} subtitle={cardSubtitle(c)} rating={c.rating} onclick={() => openCard(c)} />
      {/each}
    </Rail>
  {/if}

  {#if bookmarks.length}
    <Rail title="Закладки">
      {#each bookmarks as b (b.url)}
        <PosterCard title={b.title} poster={b.poster} onclick={() => openCard(b)} />
      {/each}
    </Rail>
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
