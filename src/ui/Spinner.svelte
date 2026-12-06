<script lang="ts">
  import Icon from "./Icon.svelte";

  let { size = 48, label = "Завантаження" }: { size?: number; label?: string } = $props();
</script>

<span class="spinner" role="status" aria-label={label}><Icon name="loaderCircle" {size} /></span>

<style>
  .spinner {
    display: inline-flex;
    color: var(--accent);
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
