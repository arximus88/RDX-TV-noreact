<script lang="ts">
  import { focusable } from "../lib/nav/nav";
  import Icon from "./Icon.svelte";

  /** Остання плитка полиці: «Усі …» — відкриває повний каталог з тими самими фільтрами. */
  let { label, onclick }: { label: string; onclick?: () => void } = $props();
</script>

<button class="more" use:focusable {onclick}>
  <span class="frame">
    <Icon name="arrowRight" size={48} />
    <span class="label">{label}</span>
  </span>
</button>

<style>
  .more {
    flex: none;
    width: var(--card-w);
    scroll-margin: var(--s-6) var(--safe-x);
  }
  .frame {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--s-4);
    height: var(--card-h);
    padding: var(--s-5);
    border-radius: var(--r-m);
    background: var(--surface-1);
    box-shadow: inset 0 0 0 2px var(--line-strong);
    color: var(--text-dim);
    text-align: center;
    transform-origin: center bottom;
    transition:
      transform var(--dur) var(--ease),
      background-color var(--dur-fast) linear;
  }
  .label {
    font-size: var(--t-m);
    font-weight: var(--w-medium);
    line-height: var(--lh-tight);
  }
  .more:focus .frame {
    background: var(--accent);
    color: var(--on-accent);
    box-shadow: var(--shadow-pop);
    transform: scale(var(--focus-scale));
  }
</style>
