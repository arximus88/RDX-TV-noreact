<script lang="ts">
  import { ICONS, type IconName } from "./icons/icons";

  let { name, size = 32, stroke = 2, fill = false }: { name: IconName; size?: number; stroke?: number; fill?: boolean } =
    $props();
</script>

<svg
  class="icon"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill={fill ? "currentColor" : "none"}
  stroke="currentColor"
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {@html ICONS[name]}
</svg>

<style>
  .icon {
    flex: none;
    display: block;
  }
</style>
