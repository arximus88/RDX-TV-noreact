<script lang="ts">
  import { openCard } from "../lib/open";
  import { library } from "../lib/store/library.svelte";
  import Grid from "../ui/Grid.svelte";
  import Message from "../ui/Message.svelte";
  import PosterCard from "../ui/PosterCard.svelte";
  import Screen from "../ui/Screen.svelte";
</script>

<Screen title="Закладки">
  {#if library.bookmarks.length}
    <Grid>
      {#each library.bookmarks as b (b.url)}
        <PosterCard title={b.title} poster={b.poster} onclick={() => openCard(b)} />
      {/each}
    </Grid>
  {:else}
    <Message icon="bookmark" title="Закладок поки немає" text="Відкрийте фільм чи серіал і натисніть «У закладки»." />
  {/if}
</Screen>
