<script lang="ts" generics="V extends string | number">
  import { onDestroy } from "svelte";
  import { navScope, onAction } from "../lib/nav/nav";
  import Chip from "./Chip.svelte";

  /**
   * Модальний вибір одного значення пультом: сітка чипів у власному шарі навігації.
   * Фокус стає на обране значення; «Назад» закриває без змін.
   */
  let {
    title,
    options,
    selected,
    onpick,
    onclose,
  }: {
    title: string;
    options: Array<{ value: V; label: string }>;
    selected: V;
    onpick: (v: V) => void;
    onclose: () => void;
  } = $props();

  const off = onAction((a) => {
    if (a !== "back") return false;
    onclose();
    return true;
  });
  onDestroy(off);
</script>

<div class="scrim" role="presentation">
  <div class="sheet" role="dialog" aria-label={title} use:navScope>
    <h2>{title}</h2>
    <div class="options" data-nav-group>
      {#each options as o (o.value)}
        <Chip selected={o.value === selected} autofocus={o.value === selected} onclick={() => onpick(o.value)}>{o.label}</Chip>
      {/each}
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--scrim);
  }
  .sheet {
    display: flex;
    flex-direction: column;
    gap: var(--s-5);
    width: 1320px;
    max-height: 900px;
    padding: var(--s-7);
    border-radius: var(--r-l);
    background: var(--surface-1);
    box-shadow: var(--shadow-pop);
  }
  h2 {
    font-size: var(--t-xl);
  }
  .options {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-4);
    /* Запас під збільшення чипа у фокусі */
    padding: var(--s-2);
    overflow-y: auto;
  }
</style>
