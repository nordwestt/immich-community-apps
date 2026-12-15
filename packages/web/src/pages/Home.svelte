<script lang="ts">
  import { onMount } from "svelte";
  import { api, type RegistryApp, type RegistryResponse, type StagedPreview } from "../lib/api.ts";
  import { apps, errorMessage, home, link, navigate, session, toast } from "../lib/state.svelte.ts";
  import AppIcon from "../lib/AppIcon.svelte";
  import InstallPreview from "../lib/InstallPreview.svelte";
  import PhotoBackdrop from "../lib/PhotoBackdrop.svelte";
  const list = $derived(apps.list.filter((a) => a.enabled));
  const updates = $derived(apps.list.filter((a) => a.updateAvailable).length);
  const hour = new Date().getHours();
  const greeting = hour < 5 ? "Up late" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const first = $derived(session.user?.name?.split(" ")[0] ?? "");

  // Recommended apps the admin hasn't installed yet. Only admins can install, so only they see this.
  let registry = $state<RegistryResponse | null>(null);
  let busy = $state<string | null>(null);
  let preview = $state<StagedPreview | null>(null);
  const installed = $derived(new Set(apps.list.flatMap((a) => (a.repo ? [a.repo.toLowerCase()] : []))));
  const suggestions = $derived((registry?.apps ?? [])
    .filter((r) => r.recommended && !r.installedVersion && !installed.has(r.repo.toLowerCase()) && !r.blocked && r.compatible !== false)
    .sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0) || a.name.localeCompare(b.name))
    .slice(0, 6));

  onMount(() => {
    if (session.user?.isAdmin) void api<RegistryResponse>("GET", "/api/registry").then((r) => (registry = r), () => undefined);
  });

  async function get(r: RegistryApp) {
    busy = r.repo;
    try {
      preview = await api<StagedPreview>("POST", "/api/admin/apps/preview", { repo: r.repo });
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      busy = null;
    }
  }
</script>

{#if home.photos}<PhotoBackdrop />{/if}

<div class="page home">
  <header>
    <h1>{greeting}{first ? `, ${first}` : ""} <span class="wave" aria-hidden="true">👋</span></h1>
    <p class="muted">Community-built tools for your Immich library. Each app only gets the permissions you approve.</p>
  </header>

  {#if session.user?.isAdmin && updates}
    <a class="nudge" href="/store/updates" use:link><span class="pip">{updates}</span> {updates === 1 ? "An app has" : `${updates} apps have`} an update waiting in the App Store →</a>
  {/if}

  {#if !apps.loaded}
    <div class="spinner"></div>
  {:else if list.length === 0}
    <div class="card empty">
      <div class="big" aria-hidden="true">🪄</div>
      <h3>No apps installed yet</h3>
      {#if session.user?.isAdmin}
        <p class="muted">Open the App Store in the dock to find your first one.</p>
        <a class="btn primary" href="/store" use:link>Browse the App Store</a>
      {:else}
        <p class="muted">Ask your Immich administrator to install some.</p>
      {/if}
    </div>
  {:else}
    <div class="grid">
      {#each list as a, i (a.id)}
        <a class="tile" href={`/apps/${a.id}`} use:link style="--i:{i}" title={a.description ?? a.name}>
          <span class="icon"><AppIcon name={a.name} src={a.iconUrl} size={84} />
            {#if a.needsConsent}<span class="pip" title="Needs your approval">!</span>{/if}</span>
          <span class="name">{a.name}</span>
          <span class="meta">
            {#if a.source === "dev"}<span class="badge warn">Dev</span>{/if}
            {#if !a.compatible}<span class="badge bad">Incompatible</span>{/if}
            {#if a.recommended}<span class="star" title="Recommended">★</span>{/if}
          </span>
        </a>
      {/each}
      {#if session.user?.isAdmin}
        <a class="tile add" href="/store" use:link style="--i:{list.length}">
          <span class="icon"><svg class="plus" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></span>
          <span class="name">Get more apps</span>
        </a>
      {/if}
    </div>
  {/if}

  {#if suggestions.length}
    <section class="suggest" aria-labelledby="suggest-h">
      <div class="suggest-head">
        <h2 id="suggest-h">Recommended for you</h2>
        <a href="/store" use:link>See all in the App Store →</a>
      </div>
      <div class="cards">
        {#each suggestions as r (r.repo)}
          <div class="card pick">
            <a class="hit" href={`/store?details=${encodeURIComponent(r.repo)}`} use:link aria-label={`About ${r.name}`}></a>
            <AppIcon name={r.name} src={r.icon ?? null} size={56} />
            <div class="pick-info">
              <strong>{r.name}</strong>
              <p class="muted small">{r.description ?? ""}</p>
            </div>
            <button class="get" disabled={!!busy} onclick={() => get(r)}>{busy === r.repo ? "…" : "Get"}</button>
          </div>
        {/each}
      </div>
    </section>
  {/if}
</div>

{#if preview}
  <InstallPreview {preview} onclose={() => (preview = null)} ondone={(id) => navigate(`/apps/${id}`)} />
{/if}

<style>
  /* A full-height column, so the recommendations sit in the bottom half however few apps are installed. */
  .home { position: relative; z-index: 1; max-width: 1000px; margin: 0 auto; padding-top: 48px; display: flex; flex-direction: column; min-height: calc(100dvh - 150px); }
  header { text-align: center; }
  h1 { font-size: 2.2rem; letter-spacing: -.02em; margin-bottom: .2em; }
  .wave { display: inline-block; transform-origin: 70% 70%; animation: wave 2.2s ease-in-out 1; }
  @keyframes wave { 0%, 60%, 100% { transform: rotate(0); } 10%, 30% { transform: rotate(14deg); } 20% { transform: rotate(-8deg); } 40% { transform: rotate(-4deg); } 50% { transform: rotate(10deg); } }
  .nudge { display: block; width: fit-content; margin: 18px auto 0; padding: 8px 16px; border-radius: 999px; background: var(--glass); border: 1px solid var(--border);
    color: var(--fg); font-weight: 600; font-size: .9rem; backdrop-filter: blur(14px); }
  .nudge:hover { text-decoration: none; border-color: var(--primary); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 28px 12px; margin-top: 44px; }
  .tile { display: flex; flex-direction: column; align-items: center; gap: 8px; color: var(--fg); text-align: center; padding: 8px 4px; border-radius: 18px;
    animation: rise .45s cubic-bezier(.2, 1.3, .5, 1) both; animation-delay: calc(var(--i) * 45ms); }
  .tile:hover { text-decoration: none; }
  .icon { position: relative; display: block; transition: transform .2s cubic-bezier(.3, 1.6, .5, 1); }
  .icon :global(.app-icon) { box-shadow: 0 10px 24px rgb(0 0 0 / .16), inset 0 0 0 1px rgb(255 255 255 / .14); }
  .tile:hover .icon, .tile:focus-visible .icon { transform: translateY(-4px) scale(1.07) rotate(-2deg); }
  .tile:active .icon { transform: scale(.94); }
  .name { font-weight: 600; font-size: .92rem; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { display: flex; gap: 4px; min-height: 1em; }
  .star { color: #f5a623; font-size: .9rem; }
  .pip { position: absolute; top: -6px; right: -6px; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; background: #ff3b30; color: #fff;
    font-size: .75rem; font-weight: 800; line-height: 22px; text-align: center; box-shadow: 0 1px 4px rgb(0 0 0 / .3); }
  .nudge .pip { position: static; display: inline-block; margin-right: 4px; }
  .add .icon { width: 84px; height: 84px; border-radius: 20px; display: grid; place-items: center; border: 2px dashed color-mix(in srgb, var(--fg) 25%, transparent);
    color: var(--muted); font-size: 2rem; }
  .add .plus { width: 34px; height: 34px; }
  .add:hover .icon { color: var(--primary); border-color: var(--primary); }
  .add .name { color: var(--muted); }
  .empty { margin: 44px auto 0; max-width: 460px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 36px; }
  .empty .big { font-size: 3rem; }
  .suggest { margin-top: auto; padding-top: 56px; animation: rise .5s cubic-bezier(.2, 1.3, .5, 1) .2s both; }
  .suggest-head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
  .suggest-head h2 { margin: 0; font-size: 1.15rem; flex: 1; }
  .suggest-head a { font-size: .88rem; font-weight: 600; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 12px; }
  .pick { position: relative; display: flex; align-items: center; gap: 14px; padding: 14px; transition: transform .15s, box-shadow .15s; }
  .pick:hover { transform: translateY(-2px); box-shadow: 0 10px 26px rgb(0 0 0 / .08); }
  .hit { position: absolute; inset: 0; border-radius: inherit; z-index: 1; }
  .hit:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
  .pick-info { flex: 1; min-width: 0; }
  .pick-info p { margin: 2px 0 0; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .get { position: relative; z-index: 2; flex: none; min-width: 72px; padding: 5px 16px; border-radius: 999px; border: 0; cursor: pointer;
    font: inherit; font-weight: 800; font-size: .85rem; text-transform: uppercase; letter-spacing: .03em;
    background: color-mix(in srgb, var(--primary) 14%, var(--bg)); color: var(--primary); transition: transform .1s, filter .1s; }
  .get:hover:not(:disabled) { filter: brightness(.96); }
  .get:active:not(:disabled) { transform: scale(.94); }
  .get:disabled { opacity: .5; cursor: default; }
  @keyframes rise { from { opacity: 0; transform: translateY(14px) scale(.9); } }
  @media (max-width: 600px) { .home { padding-top: 24px; } h1 { font-size: 1.6rem; } .grid { grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 20px 6px; } }
  @media (prefers-reduced-motion: reduce) { .tile, .wave, .suggest { animation: none; } }
</style>
