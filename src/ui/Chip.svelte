<script lang="ts">
  import type { Snippet } from "svelte";
  import { focusable } from "../lib/nav/nav";
  import Icon from "./Icon.svelte";

  let {
    selected = false,
    autofocus = false,
    removable = false,
    onclick,
    children,
  }: {
    selected?: boolean;
    autofocus?: boolean;
    /** Активний фільтр: хрестик праворуч, OK прибирає. */
    removable?: boolean;
    onclick?: () => void;
    children: Snippet;
  } = $props();
</script>

<button
  class="chip"
  class:selected={selected || removable}
  class:removable
  aria-pressed={removable ? undefined : selected}
  use:focusable={{ autofocus }}
  {onclick}
>
  {@render children()}
  {#if removable}<Icon name="x" size={22} stroke={2.5} />{/if}
</button>

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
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
  .removable {
    padding-right: var(--s-4);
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
