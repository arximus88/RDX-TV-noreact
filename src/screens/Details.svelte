<script lang="ts">
  import { availableKeys, details as loadDetails, type MediaDetails } from "../lib/sources";
  import type { MediaCard } from "../lib/sources/types";
  import { navScope } from "../lib/nav/nav";
  import { cardSubtitle, openCard } from "../lib/open";
  import { router } from "../lib/router.svelte";
  import { library } from "../lib/store/library.svelte";
  import Button from "../ui/Button.svelte";
  import Chip from "../ui/Chip.svelte";
  import Icon from "../ui/Icon.svelte";
  import Message from "../ui/Message.svelte";
  import PosterCard from "../ui/PosterCard.svelte";
  import Rail from "../ui/Rail.svelte";
  import Spinner from "../ui/Spinner.svelte";

  type CardLike = Pick<MediaCard, "url" | "title" | "poster" | "source" | "entityType" | "altUrls">;
  let { card }: { card: CardLike } = $props();

  let d = $state<MediaDetails | null>(null);
  let error = $state("");
  let keys = $state<Set<string>>(new Set());
  let translatorId = $state("");
  let season = $state(1);
  /** Широкий кадр (eneyida `…_w.jpg`) — фон сторінки, а не постер. */
  let backdropReady = $state(false);

  const num = (s: string | undefined, fb = 1) => {
    const n = parseInt(s ?? "", 10);
    return Number.isFinite(n) && n > 0 ? n : fb;
  };

  async function load() {
    error = "";
    d = null;
    try {
      const res = await loadDetails(card.url, card.altUrls);
      const p = library.progressFor(card.url);
      translatorId =
        (p?.translatorId && res.translators.some((t) => t.id === p.translatorId) ? p.translatorId : undefined) ??
        res.translators.find((t) => t.isActive)?.id ??
        res.translators[0]?.id ??
        "";
      season = p?.season ?? num(res.seasons[0]?.id);
      keys = availableKeys(card.url);
      d = res;
      selectTranslator(translatorId);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  void load();

  const isSeries = $derived(Boolean(d && (d.seasons.length || d.episodes.length > 1)));
  const progress = $derived(library.progressFor(card.url));
  const bookmarked = $derived(library.isBookmarked(card.url));

  /** Серії обраного сезону, які має обрана озвучка (якщо про неї щось відомо). */
  const episodes = $derived.by(() => {
    if (!d) return [];
    const inSeason = d.episodes.filter((e) => num(e.seasonId) === season);
    // Якщо про озвучку нічого не відомо (потоки «ліниві»), показуємо весь сезон.
    if (!translatorKnown) return inSeason;
    return inSeason.filter((e) => keys.has(`${translatorId}|${season}|${num(e.episodeId)}`));
  });

  /** Чи знає кеш потоків щось про обрану озвучку (інакше потоки «ліниві» й невідомі). */
  const translatorKnown = $derived([...keys].some((k) => k.startsWith(`${translatorId}|`)));

  /** Сезони, які має обрана озвучка (або всі, якщо про неї нічого не відомо). */
  const seasonsForTranslator = $derived.by(() => {
    if (!d) return [];
    if (!translatorKnown) return d.seasons;
    return d.seasons.filter((s) => [...keys].some((k) => k.startsWith(`${translatorId}|${num(s.id)}|`)));
  });

  function selectTranslator(id: string) {
    translatorId = id;
    // Сезон лишаємо, якщо він є в новій озвучці; інакше — перший доступний.
    const list = seasonsForTranslator;
    if (list.length && !list.some((s) => num(s.id) === season)) season = num(list[0].id);
  }

  function onBackdrop(e: Event) {
    const img = e.currentTarget as HTMLImageElement;
    backdropReady = img.naturalWidth > img.naturalHeight;
  }

  const posterSrc = $derived(d ? d.poster || card.poster || d.highResPoster || "" : "");
  const backdropSrc = $derived(d?.highResPoster && d.highResPoster !== posterSrc ? d.highResPoster : "");

  const facts = $derived(d ? d.infoTable.filter(([k, v]) => k && v).slice(0, 6) : []);

  function play(ep?: number, startSec = 0) {
    if (!d) return;
    router.open({
      kind: "player",
      req: {
        url: card.url,
        title: d.title,
        poster: d.poster || card.poster,
        source: card.source,
        entityType: card.entityType,
        isSeries,
        translatorId,
        season: isSeries ? season : 1,
        episode: isSeries ? (ep ?? num(episodes[0]?.episodeId)) : 1,
        startSec,
        meta: { translators: d.translators, seasons: d.seasons, episodes: d.episodes },
      },
    });
  }

  function resume() {
    if (!progress) return play();
    translatorId = progress.translatorId ?? translatorId;
    season = progress.season;
    play(progress.episode, progress.positionSec);
  }

  function toggleBookmark() {
    library.toggleBookmark({ ...card, title: d?.title ?? card.title, poster: d?.poster || card.poster });
  }
</script>

<div class="details" use:navScope>
  {#if error}
    <Message title="Не вдалося відкрити" text={error}>
      <Button icon="rotateCw" autofocus onclick={load}>Спробувати ще</Button>
      <Button icon="chevronLeft" onclick={() => router.close()}>Назад</Button>
    </Message>
  {:else if !d}
    <div class="loading">
      <h1>{card.title}</h1>
      <Spinner />
    </div>
  {:else}
    {#if backdropSrc}
      <img
        referrerpolicy="no-referrer"
        class="backdrop"
        class:ready={backdropReady}
        src={backdropSrc}
        alt=""
        onload={onBackdrop}
      />
      <div class="backdrop-scrim"></div>
    {/if}
    <div class="scroll">
      <header class="head" class:on-backdrop={backdropReady}>
        <img referrerpolicy="no-referrer" class="poster" src={posterSrc} alt="" />
        <div class="info">
          <h1>{d.title}</h1>
          {#if d.origTitle}<p class="orig">{d.origTitle}</p>{/if}
          <div class="badges">
            {#if d.imdbRating}<span class="badge imdb"><Icon name="star" size={20} fill />IMDb {d.imdbRating}</span>{/if}
            {#if isSeries}<span class="badge">{d.seasons.length || 1} сез.</span>{/if}
          </div>
          {#if d.description}<p class="desc">{d.description}</p>{/if}
          {#if facts.length}
            <dl class="facts">
              {#each facts as [k, v] (k)}
                <dt>{k}</dt>
                <dd>{v}</dd>
              {/each}
            </dl>
          {/if}
          <div class="actions">
            {#if progress && progress.positionSec > 5}
              <Button variant="primary" icon="play" autofocus onclick={resume}>
                Продовжити{isSeries ? ` · S${progress.season}E${progress.episode}` : ""}
              </Button>
              <Button icon="rotateCcw" onclick={() => play()}>З початку</Button>
            {:else}
              <Button variant="primary" icon="play" autofocus disabled={!translatorId} onclick={() => play()}>Дивитись</Button>
            {/if}
            <Button icon={bookmarked ? "check" : "bookmark"} onclick={toggleBookmark}>
              {bookmarked ? "У списку «Пізніше»" : "Дивитися пізніше"}
            </Button>
          </div>
          {#if !d.translators.length}
            <p class="warn">Жодне джерело не віддало потоків для цього тайтлу.</p>
          {/if}
        </div>
      </header>

      {#if d.translators.length > 1}
        <section class="block">
          <h2><Icon name="languages" size={28} /> Озвучка</h2>
          <div class="chips" data-nav-group>
            {#each d.translators as t (t.id)}
              <Chip selected={t.id === translatorId} onclick={() => selectTranslator(t.id)}>{t.name}</Chip>
            {/each}
          </div>
        </section>
      {/if}

      {#if isSeries}
        {#if d.seasons.length > 1 && seasonsForTranslator.length}
          <section class="block">
            <h2>Сезон</h2>
            <div class="chips" data-nav-group>
              {#each seasonsForTranslator as s (s.id)}
                <Chip selected={num(s.id) === season} onclick={() => (season = num(s.id))}>{s.title}</Chip>
              {/each}
            </div>
          </section>
        {/if}
        <section class="block episodes">
          <h2><Icon name="listVideo" size={28} /> Серії</h2>
          <div class="chips" data-nav-group>
            {#each episodes as e (e.seasonId + ":" + e.episodeId)}
              {@const n = num(e.episodeId)}
              {@const watched = progress && progress.season === season && progress.episode === n}
              <Chip selected={Boolean(watched)} onclick={() => play(n, watched ? progress!.positionSec : 0)}>{e.title || `Серія ${n}`}</Chip>
            {:else}
              <p class="hint">У цієї озвучки немає серій цього сезону — оберіть іншу озвучку чи сезон.</p>
            {/each}
          </div>
        </section>
      {/if}

      {#if d.related.length}
        <Rail title="Схоже">
          {#each d.related as c (c.url)}
            <PosterCard title={c.title} poster={c.poster} subtitle={cardSubtitle(c)} onclick={() => openCard(c)} />
          {/each}
        </Rail>
      {/if}
      <div class="tail"></div>
    </div>
  {/if}
</div>

<style>
  .details {
    position: absolute;
    inset: 0;
    z-index: 20;
    background: var(--bg);
    overflow: hidden;
  }
  /* Широкий кадр як фон: без blur (дорого на ТВ) — лише затемнення градієнтами. */
  .backdrop {
    position: absolute;
    top: 0;
    right: 0;
    width: 1440px;
    height: 810px;
    object-fit: cover;
    opacity: 0;
    transition: opacity var(--dur-slow) var(--ease);
  }
  .backdrop.ready {
    opacity: 0.45;
  }
  .backdrop-scrim {
    position: absolute;
    top: 0;
    right: 0;
    width: 1440px;
    height: 810px;
    background:
      linear-gradient(90deg, var(--bg) 0%, rgba(11, 13, 18, 0.6) 35%, rgba(11, 13, 18, 0) 70%),
      linear-gradient(0deg, var(--bg) 0%, rgba(11, 13, 18, 0) 45%);
  }
  .loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--s-6);
    height: 100%;
  }
  .scroll {
    position: relative;
    height: 100%;
    overflow-y: auto;
    scroll-behavior: smooth;
    /* Фокус біля краю не впирається в нього: scrollIntoView враховує scroll-padding. */
    scroll-padding: var(--s-8) 0 var(--s-9);
  }
  .head {
    display: flex;
    gap: var(--s-7);
    padding: var(--safe-y) var(--safe-x) var(--s-6);
    background: linear-gradient(180deg, var(--accent-soft), rgba(11, 13, 18, 0) 70%);
  }
  .head.on-backdrop {
    background: none;
  }
  .poster {
    flex: none;
    width: 400px;
    height: 600px;
    object-fit: cover;
    border-radius: var(--r-l);
    background: var(--surface-2);
    box-shadow: var(--shadow-pop);
  }
  .info {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    min-width: 0;
  }
  h1 {
    font-size: var(--t-2xl);
    line-height: var(--lh-tight);
  }
  .orig {
    margin-top: calc(-1 * var(--s-2));
    color: var(--text-faint);
    font-size: var(--t-l);
  }
  .badges {
    display: flex;
    gap: var(--s-3);
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    padding: var(--s-1) var(--s-3);
    border-radius: var(--r-s);
    background: var(--surface-2);
    font-size: var(--t-s);
    font-weight: var(--w-bold);
  }
  .imdb {
    color: #ffd166;
  }
  .desc {
    max-width: 1100px;
    color: var(--text-dim);
    display: -webkit-box;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: var(--s-1) var(--s-5);
    margin: 0;
    font-size: var(--t-s);
  }
  dt {
    color: var(--text-faint);
  }
  dd {
    margin: 0;
    color: var(--text-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .actions {
    display: flex;
    gap: var(--s-4);
    margin-top: var(--s-3);
  }
  .warn {
    color: var(--danger);
  }
  .hint {
    color: var(--text-faint);
  }
  .block {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding: var(--s-4) var(--safe-x);
  }
  h2 {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    font-size: var(--t-l);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    padding: var(--s-2) 0;
  }
  .tail {
    height: var(--s-9);
  }
</style>
