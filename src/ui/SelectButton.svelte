<script lang="ts">
  import { focusable } from "../lib/nav/nav";
  import Icon from "./Icon.svelte";

  /** Кнопка-«випадайка» для пульта: підпис зверху, значення знизу; OK відкриває PickerSheet. */
  let {
    label,
    value,
    active = false,
    autofocus = false,
    onclick,
  }: { label: string; value: string; active?: boolean; autofocus?: boolean; onclick?: () => void } = $props();
</script>

<button class="select" class:active use:focusable={{ autofocus }} {onclick} aria-haspopup="dialog">
  <span class="text">
    <small>{label}</small>
    <b>{value}</b>
  </span>
  <Icon name="chevronDown" size={26} />
</button>

<style>
  .select {
    display: inline-flex;
    align-items: center;
    gap: var(--s-4);
    height: 72px;
    min-width: 240px;
    padding: 0 var(--s-5) 0 var(--s-6);
    border-radius: var(--r-m);
    background: var(--surface-2);
    color: var(--text-dim);
    text-align: left;
    box-shadow: inset 0 0 0 2px transparent;
    transition:
      transform var(--dur) var(--ease),
      background-color var(--dur-fast) linear;
  }
  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    line-height: var(--lh-tight);
  }
  small {
    font-size: var(--t-xs);
    color: var(--text-faint);
  }
  b {
    font-size: var(--t-m);
    font-weight: var(--w-medium);
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .active {
    background: var(--accent-soft);
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .select:focus {
    background: var(--accent);
    color: var(--on-accent);
    transform: scale(var(--focus-scale));
  }
  .select:focus small,
  .select:focus b {
    color: var(--on-accent);
  }
</style>
