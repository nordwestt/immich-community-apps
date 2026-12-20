<script lang="ts">
  import { api } from "../lib/api.ts";
  import { errorMessage, loadStatus } from "../lib/state.svelte.ts";

  let url = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = null;
    try {
      await api("POST", "/api/setup/immich-url", { url });
      await loadStatus(); // configured → App shows the sign-in page
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="wrap">
  <form class="card" onsubmit={submit}>
    <div class="row head"><img src="./favicon.svg" alt="" width="40" height="40" /><div><h1>Community Apps</h1><div class="muted">for Immich</div></div></div>
    <p class="muted">Where is your Immich server? ICA connects to it on your behalf, so use the address that works from the machine ICA runs on.</p>
    <label class="field"><span>Immich server URL</span>
      <input class="input" type="url" inputmode="url" autocomplete="url" placeholder="http://immich-server:2283" bind:value={url} required /></label>
    <p class="small muted">In Docker Compose next to Immich this is usually <code>http://immich-server:2283</code>. You can also set it with the <code>IMMICH_URL</code> environment variable.</p>
    {#if error}<div class="notice bad small">{error}</div>{/if}
    <button class="btn primary" type="submit" disabled={busy}>{busy ? "Checking…" : "Connect"}</button>
    <p class="small muted">Only needed once. After this, Immich administrators can change it in Settings.</p>
  </form>
</div>

<style>
  .wrap { min-height: 100%; display: grid; place-items: center; padding: 24px; background: radial-gradient(circle at 20% 10%, color-mix(in srgb, var(--primary) 14%, transparent), transparent 50%); }
  form { width: min(420px, 100%); display: flex; flex-direction: column; gap: 14px; background: var(--bg); }
  .head h1 { margin: 0; font-size: 1.4rem; }
  p { margin: 0; }
</style>
