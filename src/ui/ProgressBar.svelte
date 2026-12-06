<script lang="ts">
  let { value, height = 6 }: { value: number; height?: number } = $props();
  const pct = $derived(Math.max(0, Math.min(1, value)) * 100);
</script>

<div class="track" style:height="{height}px">
  <div class="fill" style:width="{pct}%"></div>
</div>

<style>
  .track {
    width: 100%;
    border-radius: var(--r-pill);
    background: rgba(255, 255, 255, 0.18);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    background: var(--accent);
    border-radius: inherit;
  }
</style>
