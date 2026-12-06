<script lang="ts">
  import { inView } from "../lib/inview";
  import { cardSubtitle, openCard } from "../lib/open";
  import type { MediaCard } from "../lib/sources/types";
  import MoreCard from "./MoreCard.svelte";
  import PosterCard from "./PosterCard.svelte";
  import Rail from "./Rail.svelte";
  import SkeletonCard from "./SkeletonCard.svelte";

  /**
   * Полиця каталогу, що вантажиться лише коли наближається до екрана.
   * Порожня чи з помилкою — згортається, щоб не лишати дірку на головній.
   */
  let {
    title,
    load,
    more,
    limit = 20,
  }: {
    title: string;
    load: () => Promise<MediaCard[]>;
    /** Плитка «Усі …» в кінці полиці. */
    more?: { label: string; onclick: () => void };
    limit?: number;
  } = $props();

  let phase = $state<"idle" | "loading" | "ready" | "empty">("idle");
  let cards = $state<MediaCard[]>([]);

  async function start() {
    if (phase !== "idle") return;
    phase = "loading";
    try {
      cards = (await load()).slice(0, limit);
      phase = cards.length ? "ready" : "empty";
    } catch {
      phase = "empty";
    }
  }
</script>

{#if phase !== "empty"}
  <div class="lazy" use:inView={{ onenter: start }}>
    <Rail {title}>
      {#if phase === "ready"}
        {#each cards as c (c.url)}
          <PosterCard title={c.title} poster={c.poster} subtitle={cardSubtitle(c)} rating={c.rating} onclick={() => openCard(c)} />
        {/each}
        {#if more}<MoreCard label={more.label} onclick={more.onclick} />{/if}
      {:else}
        {#each { length: 7 } as _, i (i)}<SkeletonCard />{/each}
      {/if}
    </Rail>
  </div>
{/if}

<style>
  .lazy {
    /* Висота полиці наперед — щоб прокрутка не стрибала, коли картки приїдуть */
    min-height: calc(var(--card-h) + 160px);
  }
</style>
