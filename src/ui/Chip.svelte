<script lang="ts">
  import type { Snippet } from "svelte";
  import { focusable } from "../lib/nav/nav";

  let {
    selected = false,
    autofocus = false,
    onclick,
    children,
  }: { selected?: boolean; autofocus?: boolean; onclick?: () => void; children: Snippet } = $props();
</script>

<button class="chip" class:selected aria-pressed={selected} use:focusable={{ autofocus }} {onclick}>
  {@render children()}
</button>

<style>
  .chip {
    height: 52px;
    padding: 0 var(--s-5);
    border-radius: var(--r-pill);
    background: var(--surface-2);
    color: var(--text-dim);
    font-size: var(--t-s);
    font-weight: var(--w-medium);
    white-space: nowrap;
    box-shadow: inset 0 0 0 2px transparent;
    transition:
      transform var(--dur) var(--ease),
      background-color var(--dur-fast) linear;
  }
  .selected {
    color: var(--text);
    box-shadow: inset 0 0 0 2px var(--accent);
    background: var(--accent-soft);
  }
  .chip:focus {
    background: var(--accent);
    color: var(--on-accent);
    transform: scale(var(--focus-scale));
  }
</style>
