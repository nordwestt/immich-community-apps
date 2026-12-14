<script lang="ts">
  import { onMount } from "svelte";
  import { api, type StagedPreview } from "../lib/api.ts";
  import { errorMessage, loadApps, navigate, status, toast } from "../lib/state.svelte.ts";
  import InstallPreview from "../lib/InstallPreview.svelte";

  let repo = $state("");
  let busy = $state(false);
  let error = $state<{ message: string; details?: any } | null>(null);
  let preview = $state<StagedPreview | null>(null);
  let registry = $state<{ source: string | null; apps: any[] } | null>(null);
  let registryError = $state<string | null>(null);
  let devUrl = $state("http://localhost:5173");

  onMount(async () => {
    try {
      registry = await api("GET", "/api/registry");
    } catch (e) {
      registryError = errorMessage(e);
    }
  });

  async function check(r = repo) {
    busy = true;
    error = null;
    try {
      preview = await api<StagedPreview>("POST", "/api/admin/apps/preview", { repo: r });
    } catch (e: any) {
      error = { message: errorMessage(e), details: e.details };
    } finally {
      busy = false;
    }
  }

  async function upload(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f) return;
    busy = true;
    error = null;
    try {
      preview = await api<StagedPreview>("POST", "/api/admin/apps/upload", undefined, { raw: f, contentType: "application/zip" });
    } catch (err: any) {
      error = { message: errorMessage(err), details: err.details };
    } finally {
      busy = false;
      (e.currentTarget as HTMLInputElement).value = "";
    }
  }

  async function registerDev() {
    busy = true;
    error = null;
    try {
      const base = devUrl.replace(/\/$/, "");
      const res = await fetch(`${base}/ica-app.json`, { cache: "no-store" });
      if (!res.ok) throw new Error(`Could not fetch ${base}/ica-app.json (HTTP ${res.status})`);
      const manifest = await res.json();
      const r = await api("POST", "/api/admin/dev-apps", { devUrl: base, manifest });
      await api("POST", `/api/apps/${r.id}/grant`).catch(() => undefined);
      await loadApps();
      toast(`Dev app ${r.id} registered`, "success");
      navigate(`/apps/${r.id}`);
    } catch (e: any) {
      error = { message: errorMessage(e) + (e instanceof TypeError ? " (is the dev server running with CORS enabled?)" : ""), details: e.details };
    } finally {
      busy = false;
    }
  }
</script>

<div class="page stack">
  <h1>Add apps</h1>

  <section class="card stack">
    <h3>Install from GitHub</h3>
    <p class="muted small">Paste the repository of an Immich Community App. ICA installs its latest GitHub release containing an <code>ica-app.zip</code> asset.</p>
    <form class="row" onsubmit={(e) => { e.preventDefault(); check(); }}>
      <input class="input grow" placeholder="https://github.com/owner/repo" bind:value={repo} required />
      <button class="btn primary" disabled={busy}>{busy ? "Checking…" : "Check"}</button>
    </form>
    <div class="row small muted">or <label class="btn sm">Upload .zip<input type="file" accept=".zip,application/zip" hidden onchange={upload} /></label></div>
    {#if error}
      <div class="notice bad small">{error.message}
        {#if Array.isArray(error.details)}<ul>{#each error.details as d}<li><code>{d.path || "(root)"}</code> {d.message ?? d}</li>{/each}</ul>{/if}</div>
    {/if}
  </section>

  <section class="stack">
    <h2>Community registry</h2>
    {#if registryError}<div class="notice warn small">{registryError}</div>
    {:else if !registry}<div class="spinner"></div>
    {:else if !registry.source}<p class="muted small">No registry configured. Set <code>ICA_REGISTRY_URL</code> to browse a curated list of apps.</p>
    {:else if registry.apps.length === 0}<p class="muted small">The registry is empty.</p>
    {:else}
      <div class="grid">
        {#each registry.apps as a}
          <div class="card stack">
            <div class="row"><strong>{a.name}</strong>{#if a.recommended}<span class="badge ok">Recommended</span>{/if}{#if a.blocked}<span class="badge bad">{a.blocked.severity}</span>{/if}</div>
            <p class="muted small m0">{a.description ?? ""}</p>
            <div class="row small"><a href={`https://github.com/${a.repo}`} target="_blank" rel="noreferrer">{a.repo}</a><span class="spacer"></span>
              {#if a.installedVersion}<span class="badge">installed v{a.installedVersion}</span>
              {:else}<button class="btn sm primary" disabled={busy || a.blocked?.severity === "critical"} onclick={() => check(a.repo)}>Install</button>{/if}</div>
          </div>
        {/each}
      </div>
    {/if}
  </section>

  {#if status.ica?.devMode}
    <section class="card stack">
      <h3>Developer: register a dev server <span class="badge warn">dev mode</span></h3>
      <p class="muted small">Point to a running app dev server (e.g. <code>pnpm dev</code> in the app template). It must serve <code>ica-app.json</code> with CORS enabled.</p>
      <div class="row"><input class="input grow" bind:value={devUrl} /><button class="btn" disabled={busy} onclick={registerDev}>Register</button></div>
    </section>
  {/if}
</div>

{#if preview}
  <InstallPreview {preview} onclose={() => (preview = null)} ondone={(id) => navigate(`/apps/${id}`)} />
{/if}

<style>
  .grow { flex: 1; min-width: 200px; width: auto; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
  .m0 { margin: 0; }
  ul { margin: 6px 0 0; padding-left: 20px; }
</style>
