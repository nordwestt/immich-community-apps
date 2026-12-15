<script lang="ts">
  import { onMount } from "svelte";
  import { setUnauthenticatedHandler } from "./lib/api.ts";
  import { layout, loadApps, loadSession, loadStatus, navigate, route, session } from "./lib/state.svelte.ts";
  import Overlays from "./lib/Overlays.svelte";
  import Dock from "./lib/Dock.svelte";
  import Login from "./pages/Login.svelte";
  import Home from "./pages/Home.svelte";
  import AppView from "./pages/AppView.svelte";
  import AppStore from "./pages/AppStore.svelte";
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
  const storeMatch = $derived(path.match(/^\/store(?:\/(discover|installed|updates))?\/?$/));

  // The old "Manage apps" page now lives in the App Store's Installed tab.
  $effect(() => {
    if (path === "/manage") navigate("/store/installed", { replace: true });
  });
</script>

{#if !session.loaded}
  <div class="center"><div class="spinner"></div></div>
{:else if !session.user || path === "/login"}
  <Login />
{:else}
  <div class="shell" class:autohide={layout.dockAutoHide}>
    <main class:frame={!!appMatch}>
      {#if appMatch}
        {#key appMatch[1]}<AppView id={appMatch[1]!} subpath={(appMatch[2] ?? "/") + query} />{/key}
      {:else if settingsMatch}
        <AppSettings id={settingsMatch[1]!} />
      {:else if storeMatch && session.user.isAdmin}
        <AppStore tab={(storeMatch[1] as "discover" | "installed" | "updates" | undefined) ?? "discover"} />
      {:else if path === "/settings"}
        <Settings />
      {:else if path === "/"}
        <Home />
      {:else if path !== "/manage"}
        <div class="page"><h1>Not found</h1><a href="/" onclick={(e) => { e.preventDefault(); navigate("/"); }}>Go home</a></div>
      {/if}
    </main>
    <Dock />
  </div>
{/if}
<Overlays />

<style>
  .center { display: grid; place-items: center; height: 100%; }
  /* Space kept free under pages so the dock never covers content (apps get the full height when it auto-hides). */
  .shell { --dock-space: 92px; position: relative; height: 100%; background: var(--wallpaper); }
  .shell.autohide { --dock-space: 0px; }
  main { position: absolute; inset: 0 0 var(--dock-space) 0; overflow: auto; }
  main:not(.frame) { padding-bottom: 12px; }
  .shell.autohide main:not(.frame) { padding-bottom: 96px; }
  @media (max-width: 760px) { .shell { --dock-space: 78px; } }
</style>
