<script lang="ts">
  import { apps, home, link, session, setHomePhotos, status } from "../lib/state.svelte.ts";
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

<style>.narrow { max-width: 640px; } .toggle { cursor: pointer; font-weight: 600; } .toggle + p { margin-top: 4px; }</style>
