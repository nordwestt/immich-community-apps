<script lang="ts">
  import { api } from "../lib/api.ts";
  import { errorMessage, loadApps, navigate, session, status } from "../lib/state.svelte.ts";

  let mode = $state<"password" | "apikey">("password");
  let email = $state("");
  let password = $state("");
  let apiKey = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = null;
    try {
      const r = await api("POST", "/api/auth/login", mode === "password" ? { email, password } : { apiKey });
      session.user = r.user;
      password = apiKey = "";
      await loadApps();
      navigate("/", { replace: true });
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
    <p class="muted">Sign in with your Immich account.</p>
    {#if status.immich && !status.immich.reachable}
      <div class="notice bad small">Cannot reach Immich: {status.immich.error}.
        {#if status.immich.urlSource === "env"}Check <code>IMMICH_URL</code>.{:else}The URL was set in ICA's setup screen. If Immich has moved, set the <code>IMMICH_URL</code> environment variable to override it.{/if}</div>
    {/if}
    <div class="tabs row">
      <button type="button" class="btn sm" class:primary={mode === "password"} onclick={() => (mode = "password")}>Email & password</button>
      <button type="button" class="btn sm" class:primary={mode === "apikey"} onclick={() => (mode = "apikey")}>API key</button>
    </div>
    {#if mode === "password"}
      <label class="field"><span>Email</span><input class="input" type="email" autocomplete="username" bind:value={email} required /></label>
      <label class="field"><span>Password</span><input class="input" type="password" autocomplete="current-password" bind:value={password} required /></label>
    {:else}
      <label class="field"><span>Immich API key</span><input class="input" type="password" autocomplete="off" bind:value={apiKey} required /></label>
      <p class="small muted">For OAuth/passkey accounts. Create the key in Immich → Account Settings → API Keys with the <b>all</b> permission
        (ICA uses it to create narrowly scoped keys for each app you approve).</p>
    {/if}
    {#if error}<div class="notice bad small">{error}</div>{/if}
    <button class="btn primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    <p class="small muted">Your credentials go to your Immich server only. Immich administrators can manage apps here.</p>
  </form>
</div>

<style>
  .wrap { min-height: 100%; display: grid; place-items: center; padding: 24px; background: radial-gradient(circle at 20% 10%, color-mix(in srgb, var(--primary) 14%, transparent), transparent 50%); }
  form { width: min(420px, 100%); display: flex; flex-direction: column; gap: 14px; background: var(--bg); }
  .head h1 { margin: 0; font-size: 1.4rem; }
  p { margin: 0; }
</style>
