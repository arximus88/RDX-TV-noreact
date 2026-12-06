<script lang="ts">
  import { openCard } from "../lib/open";
  import { library, type Progress } from "../lib/store/library.svelte";
  import Message from "../ui/Message.svelte";
  import PosterCard from "../ui/PosterCard.svelte";
  import Rail from "../ui/Rail.svelte";
  import Screen from "../ui/Screen.svelte";

  /** «Моє»: продовжити, дивитися пізніше, переглянуте. Усе локальне, без мережі. */
  const watching = $derived(library.continueWatching);
  const later = $derived(library.watchLater);
  const watched = $derived(library.watched);
  const empty = $derived(!watching.length && !later.length && !watched.length);

  const episodeLabel = (p: Progress) => (p.season > 1 || p.episode > 1 ? `Сезон ${p.season}, серія ${p.episode}` : "");
</script>

<Screen title="Моє">
  {#if empty}
    <Message
      icon="bookmark"
      title="Тут поки порожньо"
      text="Відкрийте фільм чи серіал і натисніть «Дивитися пізніше» — він з'явиться тут. Почате й переглянуте теж збирається тут."
    />
  {:else}
    <div class="sections">
      {#if watching.length}
        <Rail title="Продовжити перегляд">
          {#each watching as p (p.url)}
            <PosterCard
              title={p.title}
              poster={p.poster}
              subtitle={episodeLabel(p)}
              progress={p.durationSec ? p.positionSec / p.durationSec : 0}
              onclick={() => openCard(p)}
            />
          {/each}
        </Rail>
      {/if}

      {#if later.length}
        <Rail title="Дивитися пізніше · {later.length}">
          {#each later as b (b.url)}
            <PosterCard title={b.title} poster={b.poster} subtitle={b.entityType} onclick={() => openCard(b)} />
          {/each}
        </Rail>
      {/if}

      {#if watched.length}
        <Rail title="Переглянуто">
          {#each watched as p (p.url)}
            <PosterCard title={p.title} poster={p.poster} subtitle={episodeLabel(p)} progress={1} onclick={() => openCard(p)} />
          {/each}
        </Rail>
      {/if}
    </div>
  {/if}
</Screen>

<style>
  .sections {
    display: flex;
    flex-direction: column;
    gap: var(--s-5);
    padding-bottom: var(--s-9);
  }
</style>
