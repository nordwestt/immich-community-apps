<script lang="ts">
  import type { Snippet } from "svelte";
  let { title = "", label, onclose, children, footer, wide = false }: { title?: string; label?: string; onclose: () => void; children: Snippet; footer?: Snippet; wide?: boolean } = $props();
  let dlg: HTMLDialogElement;
  $effect(() => {
    dlg.showModal();
  });

  // A click on the backdrop closes the dialog, like Escape or the close button. The dialog element itself
  // only receives clicks outside its content box; the press must start there too, so selecting text and
  // releasing outside doesn't close it.
  let pressedOutside = false;
  const outside = (e: MouseEvent) => {
    const r = dlg.getBoundingClientRect();
    return e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };
</script>

<dialog bind:this={dlg} class:wide aria-label={label ?? title} onclose={onclose} oncancel={(e) => { e.preventDefault(); onclose(); }}
  onpointerdown={(e) => (pressedOutside = outside(e))} onclick={(e) => { if (pressedOutside && outside(e)) onclose(); pressedOutside = false; }}>
  <header>{#if title}<h2>{title}</h2>{:else}<span class="fill"></span>{/if}<button class="close" aria-label="Close" onclick={onclose}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg></button></header>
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
  .close { flex: none; display: grid; place-items: center; width: 32px; height: 32px; margin: -4px -6px 0 12px; padding: 0; border: 0; border-radius: 50%;
    background: var(--surface-2); color: var(--muted); cursor: pointer; transition: background .15s, color .15s, transform .1s; }
  .close svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; }
  .close:hover { background: color-mix(in srgb, var(--fg) 14%, var(--surface-2)); color: var(--fg); }
  .close:active { transform: scale(.92); }
  .close:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
  .body { padding: 16px 20px; max-height: 70vh; overflow: auto; }
  footer { display: flex; gap: 8px; justify-content: flex-end; padding: 0 20px 18px; flex-wrap: wrap; }
</style>
