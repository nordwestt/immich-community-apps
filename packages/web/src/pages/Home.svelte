<script lang="ts">
  import { apps, link, session } from "../lib/state.svelte.ts";
  import AppIcon from "../lib/AppIcon.svelte";
  const list = $derived(apps.list.filter((a) => a.enabled));
</script>

<div class="page">
  <h1>Your apps</h1>
  <p class="muted">Community-built tools for your Immich library. Each app only gets the permissions you approve.</p>
  {#if !apps.loaded}
    <div class="spinner"></div>
  {:else if list.length === 0}
    <div class="card empty">
      <h3>No apps installed yet</h3>
      {#if session.user?.isAdmin}
        <p class="muted">Install your first app from a GitHub repository.</p>
        <a class="btn primary" href="/store" use:link>＋ Add apps</a>
      {:else}
        <p class="muted">Ask your Immich administrator to install some.</p>
      {/if}
    </div>
  {:else}
    <div class="grid">
      {#each list as a (a.id)}
        <a class="tile card" href={`/apps/${a.id}`} use:link>
          <div class="row"><AppIcon name={a.name} src={a.iconUrl} /><div class="t"><h3>{a.name}</h3><span class="muted small">v{a.version}{a.author ? ` · ${a.author}` : ""}</span></div></div>
          <p class="muted small">{a.description ?? ""}</p>
          <div class="row">
            {#if a.recommended}<span class="badge ok">Recommended</span>{/if}
            {#if a.source === "dev"}<span class="badge warn">Dev</span>{/if}
            {#if !a.compatible}<span class="badge bad">Incompatible</span>{/if}
            {#if a.needsConsent}<span class="badge info">Needs approval</span>{/if}
          </div>
        </a>
      {/each}
    </div>
  {/if}
</div>

<style>
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 14px; margin-top: 20px; }
  .tile { color: var(--fg); text-decoration: none; display: flex; flex-direction: column; gap: 8px; transition: transform .1s, box-shadow .1s; }
  .tile:hover { text-decoration: none; transform: translateY(-2px); box-shadow: 0 6px 20px rgb(0 0 0 / .08); }
  .tile p { margin: 0; flex: 1; }
  .t h3 { margin: 0; }
  .empty { margin-top: 20px; }
</style>
