<script lang="ts">
  import type { Snippet } from "svelte";

  let { title, children }: { title?: string; children: Snippet } = $props();
</script>

<main class="screen">
  {#if title}<h1>{title}</h1>{/if}
  {@render children()}
</main>

<style>
  .screen {
    position: absolute;
    inset: 0 0 0 112px;
    overflow-x: hidden;
    overflow-y: auto;
    padding-top: var(--safe-y);
    scroll-behavior: smooth;
  }
  h1 {
    padding: 0 var(--safe-x) var(--s-3);
    font-size: var(--t-2xl);
    font-weight: var(--w-bold);
    line-height: var(--lh-tight);
  }
</style>
