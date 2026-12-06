<script lang="ts">
  import type { Snippet } from "svelte";
  import { focusable } from "../lib/nav/nav";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons/icons";

  let {
    variant = "secondary",
    icon,
    iconFill = false,
    autofocus = false,
    disabled = false,
    label,
    onclick,
    children,
  }: {
    variant?: "primary" | "secondary" | "ghost";
    icon?: IconName;
    iconFill?: boolean;
    autofocus?: boolean;
    disabled?: boolean;
    /** Текст для кнопки лише з іконкою. */
    label?: string;
    onclick?: () => void;
    children?: Snippet;
  } = $props();
</script>

<button
  class="btn {variant}"
  class:icon-only={!children}
  {disabled}
  aria-label={label}
  use:focusable={{ autofocus }}
  {onclick}
>
  {#if icon}<Icon name={icon} size={30} fill={iconFill} />{/if}
  {#if children}<span>{@render children()}</span>{/if}
</button>

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    gap: var(--s-3);
    height: 64px;
    padding: 0 var(--s-6);
    border-radius: var(--r-pill);
    font-size: var(--t-m);
    font-weight: var(--w-medium);
    white-space: nowrap;
    transition:
      transform var(--dur) var(--ease),
      background-color var(--dur-fast) linear,
      color var(--dur-fast) linear;
  }
  .icon-only {
    width: 64px;
    padding: 0;
    justify-content: center;
  }
  .primary {
    background: var(--text);
    color: var(--bg);
  }
  .secondary {
    background: var(--surface-3);
    color: var(--text);
  }
  .ghost {
    color: var(--text-dim);
  }
  .btn:focus {
    background: var(--accent);
    color: var(--on-accent);
    transform: scale(var(--focus-scale));
  }
  .btn:disabled {
    opacity: 0.4;
  }
</style>
