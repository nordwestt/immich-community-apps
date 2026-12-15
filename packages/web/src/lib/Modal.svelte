<script lang="ts">
  import type { Snippet } from "svelte";
  let { title = "", label, onclose, children, footer, wide = false }: { title?: string; label?: string; onclose: () => void; children: Snippet; footer?: Snippet; wide?: boolean } = $props();
  let dlg: HTMLDialogElement;
  $effect(() => {
    dlg.showModal();
  });
</script>

<dialog bind:this={dlg} class:wide aria-label={label ?? title} onclose={onclose} oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <header>{#if title}<h2>{title}</h2>{:else}<span class="fill"></span>{/if}<button class="btn ghost sm" aria-label="Close" onclick={onclose}>✕</button></header>
  <div class="body">{@render children()}</div>
  {#if footer}<footer>{@render footer()}</footer>{/if}
</dialog>

<style>
  dialog { border: 1px solid var(--border); border-radius: 16px; padding: 0; width: min(560px, calc(100vw - 32px)); background: var(--bg); color: var(--fg); box-shadow: 0 20px 60px rgb(0 0 0 / .3); }
  dialog.wide { width: min(760px, calc(100vw - 32px)); }
  dialog::backdrop { background: rgb(10 12 20 / .55); }
  header { display: flex; align-items: center; padding: 16px 20px 0; }
  header h2 { margin: 0; flex: 1; }
  .fill { flex: 1; }
  .body { padding: 16px 20px; max-height: 70vh; overflow: auto; }
  footer { display: flex; gap: 8px; justify-content: flex-end; padding: 0 20px 18px; flex-wrap: wrap; }
</style>
