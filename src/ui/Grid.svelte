<script lang="ts">
  import type { Snippet } from "svelte";

  let { children }: { children: Snippet } = $props();
</script>

<div class="grid">{@render children()}</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(6, var(--card-w));
    justify-content: space-between;
    row-gap: var(--s-7);
    padding: var(--s-5) var(--safe-x) var(--s-9);
  }
</style>
