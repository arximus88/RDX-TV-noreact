<script lang="ts">
  import { focusable } from "../lib/nav/nav";
  import { router, type Tab } from "../lib/router.svelte";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons/icons";

  const ITEMS: Array<{ tab: Tab; icon: IconName; label: string }> = [
    { tab: "search", icon: "search", label: "Пошук" },
    { tab: "home", icon: "house", label: "Головна" },
    { tab: "films", icon: "film", label: "Фільми" },
    { tab: "series", icon: "tv", label: "Серіали" },
    { tab: "cartoons", icon: "smile", label: "Мультфільми" },
    { tab: "anime", icon: "sparkles", label: "Аніме" },
    { tab: "bookmarks", icon: "bookmark", label: "Закладки" },
    { tab: "settings", icon: "settings", label: "Налаштування" },
  ];
</script>

<nav class="sidebar" data-nav-group>
  <div class="brand">R<b>·</b></div>
  <ul>
    {#each ITEMS as it (it.tab)}
      <li>
        <button
          class="item"
          class:active={router.tab === it.tab}
          use:focusable={{ autofocus: it.tab === "home" }}
          onclick={() => router.go(it.tab)}
          onfocus={() => router.tab !== it.tab && it.tab !== "search" && it.tab !== "settings" && router.go(it.tab)}
        >
          <Icon name={it.icon} size={34} />
          <span class="label">{it.label}</span>
        </button>
      </li>
    {/each}
  </ul>
</nav>

<style>
  .sidebar {
    position: absolute;
    z-index: 10;
    top: 0;
    left: 0;
    bottom: 0;
    width: 112px;
    display: flex;
    flex-direction: column;
    padding: var(--safe-y) var(--s-4);
    background: linear-gradient(90deg, var(--bg) 60%, rgba(11, 13, 18, 0));
    transition: width var(--dur) var(--ease);
    overflow: hidden;
  }
  .sidebar:focus-within {
    width: 360px;
    background: linear-gradient(90deg, var(--bg) 75%, rgba(11, 13, 18, 0));
  }
  .brand {
    height: 64px;
    padding-left: 22px;
    font-size: var(--t-xl);
    font-weight: var(--w-bold);
  }
  .brand b {
    color: var(--accent);
  }
  ul {
    list-style: none;
    margin: var(--s-6) 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--s-5);
    width: 100%;
    height: 72px;
    padding: 0 23px;
    border-radius: var(--r-m);
    color: var(--text-faint);
    white-space: nowrap;
    transition:
      background-color var(--dur-fast) linear,
      color var(--dur-fast) linear;
  }
  .item.active {
    color: var(--accent);
  }
  .label {
    font-size: var(--t-m);
    font-weight: var(--w-medium);
    opacity: 0;
    transition: opacity var(--dur) var(--ease);
  }
  .sidebar:focus-within .label {
    opacity: 1;
  }
  .item:focus {
    background: var(--accent);
    color: var(--on-accent);
  }
</style>
