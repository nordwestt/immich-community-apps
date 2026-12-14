<script lang="ts">
  import { closeDialog, dialogs, toasts } from "./state.svelte.ts";
  import Modal from "./Modal.svelte";
</script>

{#each dialogs as d (d.id)}
  <Modal title={d.title} onclose={() => closeDialog(d.id, false)}>
    {#if d.source}<p class="src small">Request from the app <strong>{d.source}</strong></p>{/if}
    {#if d.message}<p class="msg">{d.message}</p>{/if}
    {#snippet footer()}
      <button class="btn" onclick={() => closeDialog(d.id, false)}>{d.cancelText}</button>
      <button class="btn" class:primary={!d.danger} class:danger={d.danger} onclick={() => closeDialog(d.id, true)}>{d.confirmText}</button>
    {/snippet}
  </Modal>
{/each}

<div class="toasts" role="status" aria-live="polite">
  {#each toasts as t (t.id)}
    <div class="toast {t.type}">
      {#if t.source}<div class="src">{t.source}</div>{/if}
      {t.message}
    </div>
  {/each}
</div>

<style>
  .src { color: var(--muted); margin: 0 0 8px; }
  .msg { white-space: pre-wrap; word-break: break-word; margin: 0; }
  .toasts { position: fixed; right: 20px; bottom: 20px; display: flex; flex-direction: column; gap: 8px; z-index: 1000; max-width: 380px; }
  .toast { background: var(--fg); color: var(--bg); padding: 10px 16px; border-radius: 12px; box-shadow: 0 6px 24px rgb(0 0 0 / .2); border-left: 5px solid var(--primary); }
  .toast.success { border-left-color: var(--success); }
  .toast.error { border-left-color: var(--danger); }
  .toast .src { font-size: .75rem; opacity: .7; margin: 0 0 2px; color: inherit; }
</style>
