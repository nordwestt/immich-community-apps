<script lang="ts">
  import { onMount } from "svelte";
  import { api, setUnauthenticatedHandler } from "./lib/api.ts";
  import { apps, link, loadApps, loadSession, loadStatus, navigate, route, session, setTheme, status, theme, toast } from "./lib/state.svelte.ts";
  import Overlays from "./lib/Overlays.svelte";
  import AppIcon from "./lib/AppIcon.svelte";
  import Login from "./pages/Login.svelte";
  import Home from "./pages/Home.svelte";
  import AppView from "./pages/AppView.svelte";
  import Store from "./pages/Store.svelte";
  import Manage from "./pages/Manage.svelte";
  import AppSettings from "./pages/AppSettings.svelte";
  import Settings from "./pages/Settings.svelte";

  onMount(async () => {
    setUnauthenticatedHandler(() => {
      session.user = null;
      if (!route.path.startsWith("/login")) navigate("/login", { replace: true });
    });
    await Promise.all([loadSession(), loadStatus().catch(() => undefined)]);
    if (session.user) await loadApps().catch(() => undefined);
    else if (!route.path.startsWith("/login")) navigate("/login", { replace: true });
  });

  const path = $derived(route.path.split("?")[0]!);
  // The query string belongs to the app's in-app path (e.g. /apps/x/search?q=cats → "/search?q=cats").
  const query = $derived(route.path.includes("?") ? route.path.slice(route.path.indexOf("?")) : "");
  const appMatch = $derived(path.match(/^\/apps\/([a-z0-9-]+)(\/.*)?$/));
  const settingsMatch = $derived(path.match(/^\/app-settings\/([a-z0-9-]+)$/));
  const usable = $derived(apps.list.filter((a) => a.enabled));

  async function logout() {
    await api("POST", "/api/auth/logout").catch(() => undefined);
    session.user = null;
    apps.list = [];
    navigate("/login");
    toast("Signed out");
  }
</script>

{#if !session.loaded}
  <div class="center"><div class="spinner"></div></div>
{:else if !session.user || path === "/login"}
  <Login />
{:else}
  <div class="shell">
    <aside>
      <a class="brand" href="/" use:link>
        <img src="./favicon.svg" alt="" width="30" height="30" />
        <span>Community Apps<small>for Immich</small></span>
      </a>
      <nav>
        <a href="/" use:link class:active={path === "/"}>⌂ Home</a>
        {#if usable.length}<div class="section">Apps</div>{/if}
        {#each usable as a (a.id)}
          <a href={`/apps/${a.id}`} use:link class="app" class:active={appMatch?.[1] === a.id || settingsMatch?.[1] === a.id}>
            <AppIcon name={a.name} src={a.iconUrl} size={22} /> <span>{a.name}</span>
          </a>
          {#if appMatch?.[1] === a.id || settingsMatch?.[1] === a.id}
            {#if a.navigation.length > 1}
              {#each a.navigation as n}
                <a href={`/apps/${a.id}${n.path === "/" ? "" : n.path}`} use:link class="sub" class:active={appMatch?.[1] === a.id && (appMatch?.[2] ?? "/") === n.path}>{n.label}</a>
              {/each}
            {/if}
            <a href={`/app-settings/${a.id}`} use:link class="sub" class:active={settingsMatch?.[1] === a.id}>Settings & data</a>
          {/if}
        {/each}
        {#if session.user.isAdmin}
          <div class="section">Administration</div>
          <a href="/store" use:link class:active={path === "/store"}>＋ Add apps</a>
          <a href="/manage" use:link class:active={path === "/manage"}>
            ⚙ Manage apps
            {#if apps.list.some((a) => a.updateAvailable)}<span class="badge info">update</span>{/if}
          </a>
        {/if}
      </nav>
      <div class="foot">
        {#if status.immich && !status.immich.reachable}<div class="badge bad" title={status.immich.error}>Immich unreachable</div>{/if}
        <a href="/settings" use:link class:active={path === "/settings"}>{session.user.name}</a>
        <div class="row">
          <select class="input theme" aria-label="Theme" value={theme.pref} onchange={(e) => setTheme((e.currentTarget as HTMLSelectElement).value as any)}>
            <option value="auto">Auto theme</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
          <button class="btn sm ghost" onclick={logout}>Sign out</button>
        </div>
      </div>
    </aside>
    <main>
      {#if appMatch}
        {#key appMatch[1]}<AppView id={appMatch[1]!} subpath={(appMatch[2] ?? "/") + query} />{/key}
      {:else if settingsMatch}
        <AppSettings id={settingsMatch[1]!} />
      {:else if path === "/store" && session.user.isAdmin}
        <Store />
      {:else if path === "/manage" && session.user.isAdmin}
        <Manage />
      {:else if path === "/settings"}
        <Settings />
      {:else if path === "/"}
        <Home />
      {:else}
        <div class="page"><h1>Not found</h1><a href="/" use:link>Go home</a></div>
      {/if}
    </main>
  </div>
{/if}
<Overlays />

<style>
  .center { display: grid; place-items: center; height: 100%; }
  .shell { display: grid; grid-template-columns: 250px 1fr; height: 100%; }
  aside { border-right: 1px solid var(--border); display: flex; flex-direction: column; padding: 14px 10px; gap: 10px; overflow: auto; }
  .brand { display: flex; gap: 10px; align-items: center; padding: 4px 10px 12px; color: var(--fg); font-weight: 800; text-decoration: none; }
  .brand small { display: block; font-weight: 500; color: var(--muted); font-size: .75rem; }
  nav { display: flex; flex-direction: column; gap: 2px; flex: 1; }
  nav a, .foot > a { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 0 999px 999px 0; color: var(--fg); text-decoration: none; font-weight: 500; }
  nav a:hover, .foot > a:hover { background: var(--surface); }
  nav a.active, .foot > a.active { background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--primary); }
  nav a.sub { padding-left: 50px; font-size: .9rem; }
  nav a span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .section { font-size: .72rem; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); padding: 14px 12px 4px; font-weight: 700; }
  .foot { display: flex; flex-direction: column; gap: 6px; }
  .theme { width: auto; padding: 4px 8px; font-size: .8rem; }
  main { overflow: auto; position: relative; }
  @media (max-width: 760px) {
    .shell { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
    aside { border-right: 0; border-bottom: 1px solid var(--border); max-height: 40vh; }
  }
</style>
