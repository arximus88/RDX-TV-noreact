<script lang="ts">
  import { focusable } from "../lib/nav/nav";
  import Icon from "./Icon.svelte";

  let {
    title,
    poster,
    subtitle = "",
    rating,
    badge,
    progress,
    autofocus = false,
    onclick,
  }: {
    title: string;
    poster: string;
    subtitle?: string;
    rating?: string;
    badge?: string;
    /** 0..1 — смужка перегляду внизу постера. */
    progress?: number;
    autofocus?: boolean;
    onclick?: () => void;
  } = $props();

  let failed = $state(false);
</script>

<button class="card" use:focusable={{ autofocus }} {onclick} aria-label={title}>
  <span class="frame">
    {#if poster && !failed}
      <img referrerpolicy="no-referrer" src={poster} alt="" loading="lazy" decoding="async" onerror={() => (failed = true)} />
    {:else}
      <span class="placeholder">{title.slice(0, 1)}</span>
    {/if}
    {#if rating}
      <span class="rating"><Icon name="star" size={18} fill />{rating}</span>
    {/if}
    {#if badge}<span class="badge">{badge}</span>{/if}
    {#if progress !== undefined}
      <span class="progress"><span style:width="{Math.min(1, progress) * 100}%"></span></span>
    {/if}
  </span>
  <span class="title">{title}</span>
  {#if subtitle}<span class="sub">{subtitle}</span>{/if}
</button>

<style>
  .card {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    width: var(--card-w);
    text-align: left;
    scroll-margin: var(--s-6) var(--safe-x);
  }
  .frame {
    position: relative;
    display: block;
    width: var(--card-w);
    height: var(--card-h);
    border-radius: var(--r-m);
    overflow: hidden;
    background: var(--surface-2);
    /* Росте вгору, щоб не наїжджати на назву під постером */
    transform-origin: center bottom;
    transition:
      transform var(--dur) var(--ease),
      box-shadow var(--dur) var(--ease);
  }
  .card:focus .frame {
    transform: scale(var(--focus-scale));
    box-shadow: var(--focus-ring), var(--shadow-pop);
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    font-size: var(--t-hero);
    font-weight: var(--w-bold);
    color: var(--text-faint);
  }
  .rating,
  .badge {
    position: absolute;
    top: var(--s-2);
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    padding: 2px var(--s-2);
    border-radius: var(--r-s);
    background: var(--scrim);
    font-size: var(--t-xs);
    font-weight: var(--w-bold);
  }
  .rating {
    left: var(--s-2);
    color: #ffd166;
  }
  .badge {
    right: var(--s-2);
    color: var(--text);
  }
  .progress {
    position: absolute;
    left: var(--s-3);
    right: var(--s-3);
    bottom: var(--s-3);
    height: 6px;
    border-radius: var(--r-pill);
    background: rgba(255, 255, 255, 0.25);
    overflow: hidden;
  }
  .progress span {
    display: block;
    height: 100%;
    background: var(--accent);
  }
  .title {
    font-size: var(--t-s);
    font-weight: var(--w-medium);
    line-height: var(--lh-tight);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    color: var(--text-dim);
  }
  .card:focus .title {
    color: var(--text);
  }
  .sub {
    font-size: var(--t-xs);
    color: var(--text-faint);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
