<script lang="ts">
  import { untrack } from "svelte";
  import { api, basePath, type AppSummary } from "../lib/api.ts";
  import { attachBridge, type BridgeHandle } from "../lib/bridge.ts";
  import { apps, errorMessage, link, loadApps, navigate, route, session, status, theme, themeTokens, toast } from "../lib/state.svelte.ts";
  import PermissionList from "../lib/PermissionList.svelte";
  import AppIcon from "../lib/AppIcon.svelte";

  let { id, subpath }: { id: string; subpath: string } = $props();

  let app = $state<AppSummary | null>(null);
  let error = $state<string | null>(null);
  let launching = $state(false);
  let frameSrc = $state<string | null>(null);
  let violation = $state<string | null>(null);
  let iframe = $state<HTMLIFrameElement>();
  let bridge: BridgeHandle | null = null;
  let launchInfo: any = null;
  let appPath = untrack(() => subpath);
  let frameKey = $state(0);

  async function load() {
    error = null;
    try {
      app = await api<AppSummary>("GET", `/api/apps/${id}`);
      if (!app.needsConsent && app.enabled) await launch();
    } catch (e) {
      error = errorMessage(e);
    }
  }

  async function launch() {
    launching = true;
    violation = null;
    try {
      launchInfo = await api("POST", `/api/apps/${id}/launch`);
      frameSrc = launchInfo.frameUrl;
      frameKey++;
    } catch (e) {
      error = errorMessage(e);
    } finally {
      launching = false;
    }
  }

  async function approve() {
    try {
      await api("POST", `/api/apps/${id}/grant`);
      await loadApps();
      app = await api<AppSummary>("GET", `/api/apps/${id}`);
      await launch();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  // Attach the bridge whenever a new frame element is rendered.
  $effect(() => {
    const el = iframe;
    if (!el || !launchInfo || !app) return;
    const a = app;
    const info = launchInfo;
    const handle = attachBridge(el, {
      appId: a.id,
      appName: a.name,
      immichPublicUrl: status.immich?.publicUrl ?? null,
      onNav(p, replace) {
        appPath = p;
        navigate(`/apps/${a.id}${p === "/" ? "" : p}`, { replace });
      },
      onTitle(t) {
        document.title = t ? `${t} · ${a.name}` : a.name;
      },
      onViolation(reason) {
        frameSrc = null;
        violation = reason;
      },
    }, () => ({
      ...info.context,
      route: appPath,
      theme: { mode: theme.mode, tokens: themeTokens(theme.mode) },
      mediaBase: new URL(info.mediaBase, location.origin).toString().replace(/\/$/, ""),
    }));
    bridge = handle;
    document.title = a.name;
    return () => {
      handle.destroy();
      bridge = null;
      document.title = "Immich Community Apps";
    };
  });

  // Push theme changes into the frame.
  $effect(() => {
    const mode = theme.mode;
    untrack(() => bridge?.emit("theme.change", { mode, tokens: themeTokens(mode) }));
  });

  // Back/forward or sidebar navigation within the same app.
  $effect(() => {
    const p = subpath;
    untrack(() => {
      if (p !== appPath) {
        appPath = p;
        bridge?.emit("nav.change", { path: p });
      }
    });
  });

  load();
  void route;
  void basePath;
</script>

{#if error}
  <div class="page"><div class="notice bad">{error}</div><p><a href="/" use:link>Back to apps</a></p></div>
{:else if !app}
  <div class="page"><div class="spinner"></div></div>
{:else if !app.enabled}
  <div class="page"><div class="notice warn">This app is disabled by an administrator.{#if app.lastError}<br />{app.lastError}{/if}</div></div>
{:else if app.needsConsent}
  <div class="page consent">
    <div class="row"><AppIcon name={app.name} src={app.iconUrl} size={56} />
      <div><h1>{app.name}</h1><div class="muted">v{app.version}{app.author ? ` · by ${app.author}` : ""}{#if app.repo} · <a href={`https://github.com/${app.repo}`} target="_blank" rel="noreferrer">{app.repo}</a>{/if}</div></div>
    </div>
    {#if app.description}<p>{app.description}</p>{/if}
    <div class="card stack">
      <h3>{app.granted ? "This app was updated and now asks for:" : "This app will be able to:"}</h3>
      <PermissionList permissions={app.permissions} network={app.network} />
      <p class="small muted">ICA creates an Immich API key named <code>ICA · {app.name}</code> in your account limited to exactly these permissions.
        You can revoke it any time here or in Immich → Account Settings → API Keys.</p>
    </div>
    {#if !app.recommended}
      <div class="notice warn small">This app is community code that has not been reviewed. It runs isolated from Immich Community Apps,
        but it can use (and could leak) the data you grant it. Only approve apps you trust.</div>
    {/if}
    {#if !app.compatible}<div class="notice bad small">Not compatible: {app.compatibilityReasons.join("; ")}</div>{/if}
    <div class="row">
      <button class="btn primary" onclick={approve}>Approve and open</button>
      <a class="btn" href="/" use:link>Not now</a>
    </div>
  </div>
{:else if violation}
  <div class="page"><div class="notice bad">{violation}</div><p><button class="btn" onclick={launch}>Restart app</button></p></div>
{:else if launching || !frameSrc}
  <div class="page"><div class="spinner"></div></div>
{:else}
  <div class="frame-wrap">
    {#if !app.compatible}<div class="banner bad">Running an incompatible app: {app.compatibilityReasons.join("; ")}</div>{/if}
    {#if app.source === "dev"}<div class="banner warn">Dev app from {frameSrc}: runs without the production network sandbox.</div>{/if}
    {#key frameKey}
      <iframe bind:this={iframe} src={frameSrc} title={app.name} sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer"
        allow="fullscreen; clipboard-write"></iframe>
    {/key}
  </div>
{/if}

<style>
  .consent { max-width: 680px; display: flex; flex-direction: column; gap: 16px; }
  .consent h1 { margin: 0; }
  .consent p { margin: 0; }
  .frame-wrap { position: absolute; inset: 0; display: flex; flex-direction: column; }
  iframe { flex: 1; width: 100%; border: 0; background: var(--bg); }
  .banner { padding: 6px 16px; font-size: .85rem; }
  .banner.warn { background: color-mix(in srgb, var(--warning) 18%, transparent); }
  .banner.bad { background: color-mix(in srgb, var(--danger) 16%, transparent); }
</style>
