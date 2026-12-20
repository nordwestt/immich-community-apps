<script lang="ts">
  import { api } from "../lib/api.ts";
  import { apps, confirmDialog, errorMessage, home, link, loadStatus, navigate, session, setHomePhotos, status, toast } from "../lib/state.svelte.ts";

  // Immich admins can see and (unless IMMICH_URL is set) change the server ICA talks to.
  let immichUrl = $state<string | null>(null);
  let draft = $state("");
  let busy = $state(false);
  let urlError = $state<string | null>(null);

  $effect(() => {
    if (!session.user?.isAdmin) return;
    api<{ url: string | null }>("GET", "/api/settings/immich-url").then((r) => { immichUrl = r.url; draft = r.url ?? ""; }).catch(() => undefined);
  });

  async function saveUrl(e: SubmitEvent) {
    e.preventDefault();
    if (draft.trim() === immichUrl) return;
    const ok = await confirmDialog({
      title: "Change the Immich server?",
      message: "Everyone, you included, is signed out and signs in again against the new server. Approved apps keep their access if it is the same Immich reached by a different address.",
      confirmText: "Change and sign out", danger: true,
    });
    if (!ok) return;
    busy = true;
    urlError = null;
    try {
      await api("PUT", "/api/settings/immich-url", { url: draft });
      toast("Immich server changed. Sign in again.", "success");
      session.user = null;
      await loadStatus().catch(() => undefined);
      navigate("/login", { replace: true });
    } catch (err) {
      urlError = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="page stack narrow">
  <h1>Settings</h1>
  <div class="card stack">
    <h3>Account</h3>
    <div>{session.user?.name} <span class="muted">({session.user?.email})</span> {#if session.user?.isAdmin}<span class="badge info">Immich admin</span>{/if}</div>
  </div>
  <div class="card stack">
    <h3>Home</h3>
    <label class="row toggle"><input type="checkbox" checked={home.photos} onchange={(e) => setHomePhotos(e.currentTarget.checked)} />
      Show a few of your photos behind the Home page</label>
    <p class="small muted">A random handful from your timeline each visit, softly blurred. Archived, hidden and locked photos are never used, and they never leave your own server.</p>
  </div>
  <div class="card stack">
    <h3>Connection</h3>
    <div class="row">Immich:
      {#if status.immich?.reachable}<span class="badge ok">connected</span> v{status.immich.version}{:else}<span class="badge bad">unreachable</span> <span class="small">{status.immich?.error}</span>{/if}</div>
    <div>Immich Community Apps v{status.ica?.version} · host API {status.ica?.hostApi} {#if status.ica?.devMode}<span class="badge warn">dev mode</span>{/if}</div>
    {#if session.user?.isAdmin && immichUrl}
      {#if status.immich?.urlSource === "env"}
        <div>Immich server: <code>{immichUrl}</code> <span class="small muted">(set by <code>IMMICH_URL</code>)</span></div>
      {:else}
        <form class="stack url" onsubmit={saveUrl}>
          <label class="field"><span>Immich server URL</span>
            <span class="row"><input class="input" type="url" bind:value={draft} required />
              <button class="btn" type="submit" disabled={busy || draft.trim() === immichUrl}>{busy ? "Checking…" : "Change"}</button></span></label>
          {#if urlError}<div class="notice bad small">{urlError}</div>{/if}
          <p class="small muted">The address ICA uses to reach Immich. Setting <code>IMMICH_URL</code> overrides it.</p>
        </form>
      {/if}
    {/if}
    {#if status.immich?.publicUrl}<div>Immich web: <a href={status.immich.publicUrl} target="_blank" rel="noreferrer">{status.immich.publicUrl}</a></div>{/if}
  </div>
  <div class="card stack">
    <h3>Apps you have approved</h3>
    {#each apps.list.filter((a) => a.granted) as a}
      <div class="row"><span>{a.name}</span><span class="spacer"></span><a class="btn sm" href={`/app-settings/${a.id}`} use:link>Data & access</a></div>
    {:else}<p class="muted small">None yet.</p>{/each}
    <p class="small muted">Each approved app has its own Immich API key named <code>ICA · App name</code>, visible in Immich → Account Settings → API Keys.</p>
  </div>
</div>

<style>.narrow { max-width: 640px; } .url .row { display: flex; gap: 8px; margin: 0; font-weight: 400; } .url .input { flex: 1; } .url p { margin: 0; } .toggle { cursor: pointer; font-weight: 600; } .toggle + p { margin-top: 4px; }</style>
