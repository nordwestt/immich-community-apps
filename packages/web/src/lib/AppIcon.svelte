<script lang="ts">
  let { name, src = null, size = 44 }: { name: string; src?: string | null; size?: number } = $props();
</script>

<div class="app-icon" style="width:{size}px;height:{size}px;font-size:{size * 0.42}px;border-radius:{size / 4}px">
  {#if src}<img {src} alt="" />{:else}{name.slice(0, 1).toUpperCase()}{/if}
</div>
