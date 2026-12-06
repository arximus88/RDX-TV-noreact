<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons/icons";

  let {
    icon = "circleAlert",
    title,
    text,
    children,
  }: { icon?: IconName; title: string; text?: string; children?: Snippet } = $props();
</script>

<div class="msg">
  <Icon name={icon} size={64} stroke={1.5} />
  <h2>{title}</h2>
  {#if text}<p>{text}</p>{/if}
  {#if children}<div class="actions">{@render children()}</div>{/if}
</div>

<style>
  .msg {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--s-4);
    padding: var(--s-9) var(--safe-x);
    color: var(--text-dim);
    text-align: center;
  }
  h2 {
    font-size: var(--t-xl);
    color: var(--text);
  }
  p {
    max-width: 900px;
  }
  .actions {
    display: flex;
    gap: var(--s-4);
    margin-top: var(--s-4);
  }
</style>
