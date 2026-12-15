<script lang="ts">
  let { name, src = null, size = 44 }: { name: string; src?: string | null; size?: number } = $props();

  // Apps without an icon get a colourful gradient picked from their name, so every app looks distinct in the dock.
  const hue = $derived([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7));
  const bg = $derived(src ? "" : `background:linear-gradient(135deg,hsl(${hue} 80% 62%),hsl(${(hue + 45) % 360} 72% 46%));color:#fff;`);
</script>

<div class="app-icon" style="{bg}width:{size}px;height:{size}px;font-size:{size * 0.42}px;border-radius:{size * 0.24}px">
  {#if src}<img {src} alt="" />{:else}{name.slice(0, 1).toUpperCase()}{/if}
</div>
