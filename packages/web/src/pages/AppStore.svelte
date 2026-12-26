<script lang="ts">
  import { onMount, tick } from "svelte";
  import { api, type AppSummary, type RegistryApp, type RegistryResponse, type StagedPreview } from "../lib/api.ts";
  import { apps, confirmDialog, errorMessage, link, loadApps, navigate, route, status, toast } from "../lib/state.svelte.ts";
  import InstallPreview from "../lib/InstallPreview.svelte";
  import AppIcon from "../lib/AppIcon.svelte";
  import PermissionList from "../lib/PermissionList.svelte";
  import AppDetails from "../lib/AppDetails.svelte";
  import { ago, compact, day } from "../lib/format.ts";

  let { tab }: { tab: "discover" | "installed" | "updates" } = $props();

  // ------------------------------------------------------------ shared
  let busy = $state<string | null>(null);
  let preview = $state<StagedPreview | null>(null);
  let error = $state<{ message: string; details?: any } | null>(null);
  let errorEl = $state<HTMLElement>();
  let fileInput = $state<HTMLInputElement>();
  // The error banner is at the top, but the install forms are below the whole app list: without this a failed
  // upload looks like a button that does nothing.
  $effect(() => {
    if (error) errorEl?.scrollIntoView({ block: "center" });
  });

  const withUpdates = $derived(apps.list.filter((a) => a.updateAvailable));
  const byRepo = $derived(new Map(apps.list.filter((a) => a.repo).map((a) => [a.repo!.toLowerCase(), a])));

  async function act(id: string, fn: () => Promise<unknown>, ok?: string) {
    busy = id;
    try {
      await fn();
      if (ok) toast(ok, "success");
      await loadApps();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      busy = null;
    }
  }

  // ------------------------------------------------------------ discover
  let repo = $state("");
  let registry = $state<RegistryResponse | null>(null);
  let registryError = $state<string | null>(null);
  let devUrl = $state("http://localhost:5173");
  let query = $state("");
  let sort = $state<"stars" | "downloads" | "updated" | "newest">("stars");

  const SORTS: Record<typeof sort, (a: RegistryApp, b: RegistryApp) => number> = {
    stars: (a, b) => (b.stars ?? 0) - (a.stars ?? 0),
    downloads: (a, b) => (b.downloads ?? 0) - (a.downloads ?? 0),
    updated: (a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
    newest: (a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""),
  };
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const list = (registry?.apps ?? []).filter((a) =>
      !q || [a.name, a.description, a.author, a.repo, ...a.categories].some((s) => s?.toLowerCase().includes(q)));
    return list.sort((a, b) => SORTS[sort](a, b) || a.name.localeCompare(b.name));
  });
  const recommended = $derived(shown.filter((a) => a.recommended));
  const community = $derived(shown.filter((a) => !a.recommended));

  let details = $state<RegistryApp | null>(null);

  onMount(async () => {
    try {
      registry = await api("GET", "/api/registry");
      const want = new URLSearchParams(route.path.split("?")[1] ?? "").get("details")?.toLowerCase();
      if (want) details = registry!.apps.find((a) => a.repo.toLowerCase() === want) ?? null;
    } catch (e) {
      registryError = errorMessage(e);
    }
  });

  async function check(r = repo) {
    busy = `repo:${r}`;
    error = null;
    try {
      preview = await api<StagedPreview>("POST", "/api/admin/apps/preview", { repo: r });
    } catch (e: any) {
      error = { message: errorMessage(e), details: e.details };
    } finally {
      busy = null;
    }
  }

  // Keep the details sheet open (its Get button shows "…") while the release downloads, and only swap it for
  // the install preview once that is ready. On failure stay on the sheet and toast the error: the page's error
  // banner sits behind the modal, usually scrolled out of view.
  async function getFromDetails(r: string) {
    await check(r);
    if (preview) details = null;
    else if (error) toast(error.message, "error");
  }

  async function upload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    busy = "upload";
    error = null;
    try {
      preview = await api<StagedPreview>("POST", "/api/admin/apps/upload", undefined, { raw: f, contentType: "application/zip" });
    } catch (err: any) {
      error = { message: errorMessage(err), details: err.details };
    } finally {
      busy = null;
      input.value = "";
    }
  }

  async function registerDev() {
    busy = "dev";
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
      busy = null;
    }
  }

  // ------------------------------------------------------------ installed & updates
  let expanded = $state<string | null>(null);
  const focusId = $derived(new URLSearchParams(route.path.split("?")[1] ?? "").get("app"));
  $effect(() => {
    const id = focusId;
    if (!id || tab !== "installed") return;
    expanded = id;
    void tick().then(() => document.getElementById(`app-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  });

  const toggle = (a: AppSummary) => act(a.id, () => api("POST", `/api/admin/apps/${a.id}/${a.enabled ? "disable" : "enable"}`), `${a.name} ${a.enabled ? "disabled" : "enabled"}`);
  const checkOne = (id: string) => act(id, async () => {
    const r = await api("POST", `/api/admin/apps/${id}/check-update`);
    if (r.lastError) throw new Error(r.lastError);
    toast(r.updateAvailable ? `Update available: v${r.updateAvailable}` : "Up to date");
  });
  async function checkAll() {
    const gh = apps.list.filter((a) => a.source === "github");
    await act("all", async () => {
      const results = await Promise.allSettled(gh.map((a) => api("POST", `/api/admin/apps/${a.id}/check-update`)));
      const failed = results.filter((r) => r.status === "rejected" || r.value?.lastError).length;
      if (failed) toast(`${failed} of ${gh.length} app(s) could not be checked`, "error");
    });
    toast(withUpdates.length ? `${withUpdates.length} update(s) available` : "Everything is up to date", withUpdates.length ? "info" : "success");
  }
  const update = (id: string) => act(id, async () => (preview = await api<StagedPreview>("POST", `/api/admin/apps/${id}/update`)));
  async function rollback(a: AppSummary) {
    if (!(await confirmDialog({ title: `Roll back ${a.name} to v${a.previousVersion}?`, confirmText: "Roll back" }))) return;
    await act(a.id, () => api("POST", `/api/admin/apps/${a.id}/rollback`), `Rolled back to v${a.previousVersion}`);
  }
  async function uninstall(a: AppSummary) {
    if (!(await confirmDialog({ title: `Uninstall ${a.name}?`, message: "All users' API keys for this app are revoked and all of its stored data is deleted. This cannot be undone.", confirmText: "Uninstall", danger: true }))) return;
    await act(a.id, () => api("DELETE", `/api/admin/apps/${a.id}`), `${a.name} uninstalled`);
  }
  const date = (t?: number | null) => (t ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never");
  const sourceLabel = (a: AppSummary) => (a.repo ? `github.com/${a.repo}` : (a.devUrl ?? "uploaded bundle"));
</script>

{#snippet shelf(r: RegistryApp)}
  {@const mine = byRepo.get(r.repo.toLowerCase())}
  {@const perms = r.permissions ?? []}
  <div class="card shelf">
    <button class="hit" aria-label={`About ${r.name}`} onclick={() => (details = r)}></button>
    <AppIcon name={r.name} src={mine?.iconUrl ?? r.icon ?? null} size={64} />
    <div class="info">
      <div class="row tight"><strong>{r.name}</strong>{#if r.version}<span class="muted small">v{r.version}</span>{/if}</div>
      {#if r.author}<span class="muted small">by {r.author}</span>{/if}
      <p class="muted small m0 clamp">{r.description ?? ""}</p>
      <div class="row stats small muted">
        {#if r.stars !== undefined}<span class="stat" title="GitHub stars"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2.8 2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z" /></svg>{compact.format(r.stars)}</span>{/if}
        {#if r.downloads !== undefined}<span class="stat" title="Downloads of ica-app.zip across all releases (installs and updates)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11m-5-5 5 5 5-5M5 20h14" /></svg>{compact.format(r.downloads)}</span>{/if}
        {#if r.updatedAt}<span title={`Latest release ${day.format(new Date(r.updatedAt))}${r.publishedAt ? `, first release ${day.format(new Date(r.publishedAt))}` : ""}`}>Updated {ago(r.updatedAt)}</span>{/if}
      </div>
      {#if r.blocked || r.compatible === false || r.network?.length || perms.length || r.categories.length}
        <div class="row tight">
          {#if r.blocked}<span class="badge bad" title={r.blocked.reason}>{r.blocked.severity}</span>{/if}
          {#if r.compatible === false}<span class="badge bad" title={`Requires Immich ${r.immich}`}>Incompatible</span>{/if}
          {#if r.network?.length}<span class="badge warn" title={r.network.join("\n")}>Internet access</span>{/if}
          {#if perms.length}<span class="badge" title={perms.join("\n")}>{perms.length} permission{perms.length === 1 ? "" : "s"}</span>{/if}
          {#each r.categories as c}<span class="badge info">{c}</span>{/each}
        </div>
      {/if}
      <span class="small repo">{r.repo}</span>
    </div>
    <div class="cta">
      {#if mine?.updateAvailable}<button class="get" disabled={!!busy} onclick={() => update(mine.id)}>Update</button>
      {:else if mine}<a class="get open" href={`/apps/${mine.id}`} use:link>Open</a>
      {:else if r.installedVersion}<span class="badge">installed</span>
      {:else}<button class="get" disabled={!!busy || r.blocked?.severity === "critical"} onclick={() => check(r.repo)}>{busy === `repo:${r.repo}` ? "…" : "Get"}</button>{/if}
    </div>
  </div>
{/snippet}

<div class="page store">
  <header class="hero">
    <img class="logo" src="./store-icon.svg" alt="" width="64" height="64" />
    <div>
      <h1>App Store</h1>
      <p class="muted m0">Find community apps for your Immich library, and keep the ones you have fresh.</p>
    </div>
  </header>

  <div class="tabs" role="tablist">
    <a role="tab" href="/store" use:link aria-selected={tab === "discover"} class:on={tab === "discover"}>Discover</a>
    <a role="tab" href="/store/installed" use:link aria-selected={tab === "installed"} class:on={tab === "installed"}>Installed <span class="n">{apps.list.length}</span></a>
    <a role="tab" href="/store/updates" use:link aria-selected={tab === "updates"} class:on={tab === "updates"}>Updates {#if withUpdates.length}<span class="n hot">{withUpdates.length}</span>{/if}</a>
  </div>

  {#if error}
    <div class="notice bad small" role="alert" bind:this={errorEl}>{error.message}
      {#if Array.isArray(error.details)}<ul>{#each error.details as d}<li><code>{d.path || "(root)"}</code> {d.message ?? d}</li>{/each}</ul>{/if}</div>
  {/if}

  {#if tab === "discover"}
    <section class="stack">
      <div class="row">
        <h2>Browse apps</h2>
        <span class="spacer"></span>
        {#if registry?.apps.length}
          <input class="input search" type="search" placeholder="Search apps" bind:value={query} aria-label="Search apps" />
          <select class="input sort" bind:value={sort} aria-label="Sort apps">
            <option value="stars">Most stars</option>
            <option value="downloads">Most downloads</option>
            <option value="updated">Recently updated</option>
            <option value="newest">Newest</option>
          </select>
        {/if}
      </div>
      {#if registryError}<div class="notice warn small">{registryError}</div>
      {:else if !registry}<div class="spinner"></div>
      {:else if !registry.source}<div class="card small muted">The app registry is turned off (<code>ICA_REGISTRY_URL</code> is empty). You can still install apps straight from GitHub below.</div>
      {:else if registry.apps.length === 0}<p class="muted small">No apps are listed yet. Apps appear here automatically once their repository has the GitHub topic <code>immich-community-app</code> and a release with <code>ica-app.zip</code>.</p>
      {:else}
        {#if recommended.length}
          <h3 class="section">Recommended <span class="badge ok">Reviewed</span></h3>
          <div class="grid">{#each recommended as r (r.repo)}{@render shelf(r)}{/each}</div>
        {/if}
        {#if community.length}
          <h3 class="section">Community apps <span class="badge warn">Not reviewed</span></h3>
          <p class="muted small m0">Found automatically on GitHub. Nobody has reviewed these apps, so check who made one and what it asks for before you install it.
            The sandbox still applies: an app can only use the permissions you approve on the next screen.</p>
          <div class="grid">{#each community as r (r.repo)}{@render shelf(r)}{/each}</div>
        {/if}
        {#if !shown.length}<p class="muted small">No apps match “{query}”.</p>{/if}
        <p class="muted small m0">{registry.apps.length} app{registry.apps.length === 1 ? "" : "s"}{#if registry.generatedAt}, index updated {new Date(registry.generatedAt).toLocaleString()}{/if}.
          Building one? <a href="https://github.com/nordwestt/immich-community-apps/blob/main/docs/developing-apps.md#getting-listed" target="_blank" rel="noreferrer">How to get listed</a></p>
      {/if}
    </section>

    <section class="card stack">
      <h3>Install from GitHub</h3>
      <p class="muted small m0">Paste the repository of an Immich Community App. ICA installs its latest GitHub release containing an <code>ica-app.zip</code> asset.</p>
      <form class="row" onsubmit={(e) => { e.preventDefault(); check(); }}>
        <input class="input grow" placeholder="https://github.com/owner/repo" bind:value={repo} required />
        <button class="btn primary" disabled={!!busy}>{busy === `repo:${repo}` ? "Checking…" : "Check"}</button>
      </form>
      <div class="row small muted">or <button type="button" class="btn sm" disabled={!!busy} onclick={() => fileInput?.click()}>{busy === "upload" ? "Uploading…" : "Upload .zip"}</button>
        <input type="file" accept=".zip,application/zip" hidden bind:this={fileInput} onchange={upload} /></div>
    </section>

    {#if status.ica?.devMode}
      <section class="card stack">
        <h3>Developer: register a dev server <span class="badge warn">dev mode</span></h3>
        <p class="muted small m0">Point to a running app dev server (e.g. <code>pnpm dev</code> in the app template). It must serve <code>ica-app.json</code> with CORS enabled.</p>
        <div class="row"><input class="input grow" bind:value={devUrl} /><button class="btn" disabled={!!busy} onclick={registerDev}>Register</button></div>
      </section>
    {/if}

  {:else if tab === "installed"}
    {#if apps.immichVersion}<p class="muted small">Connected to Immich v{apps.immichVersion}. Updates are checked automatically; nothing is updated without your approval.</p>{/if}
    {#if apps.list.length === 0}
      <div class="card empty"><div class="big">🧺</div><h3>Nothing installed yet</h3><a class="btn primary" href="/store" use:link>Discover apps</a></div>
    {/if}
    <div class="stack">
      {#each apps.list as a (a.id)}
        <div class="card item" id={`app-${a.id}`} class:off={!a.enabled} class:focus={focusId === a.id}>
          <div class="row top">
            <AppIcon name={a.name} src={a.iconUrl} size={56} />
            <div class="grow">
              <div class="row tight"><strong class="name">{a.name}</strong><span class="badge">v{a.version}</span>
                {#if !a.enabled}<span class="badge">disabled</span>{/if}
                {#if a.source === "dev"}<span class="badge warn">dev</span>{:else if a.source === "upload"}<span class="badge">uploaded</span>{/if}
                {#if a.recommended}<span class="badge ok">recommended</span>{/if}
                {#if !a.compatible}<span class="badge bad" title={a.compatibilityReasons.join("; ")}>incompatible</span>{/if}
                {#if a.updateAvailable}<span class="badge info">v{a.updateAvailable} available</span>{/if}
                {#if a.blocked}<span class="badge bad" title={a.blocked.reason}>registry: {a.blocked.severity}</span>{/if}
              </div>
              <div class="small muted">{sourceLabel(a)} · updated {date(a.updatedAt)} · last check {date(a.lastCheckedAt)}</div>
              {#if a.lastError}<div class="small err">{a.lastError}</div>{/if}
            </div>
            <div class="cta">
              {#if a.updateAvailable}<button class="get" disabled={busy === a.id} onclick={() => update(a.id)}>Update</button>
              {:else if a.enabled}<a class="get open" href={`/apps/${a.id}`} use:link>Open</a>{/if}
            </div>
          </div>
          <div class="row actions">
            <button class="btn sm" disabled={busy === a.id} onclick={() => toggle(a)}>{a.enabled ? "Disable" : "Enable"}</button>
            {#if a.source === "github"}<button class="btn sm" disabled={busy === a.id} onclick={() => checkOne(a.id)}>Check for updates</button>{/if}
            {#if a.previousVersion}<button class="btn sm" disabled={busy === a.id} onclick={() => rollback(a)}>Roll back to v{a.previousVersion}</button>{/if}
            {#if a.settings.length}<a class="btn sm" href={`/app-settings/${a.id}`} use:link>Settings</a>{/if}
            <button class="btn sm ghost" aria-expanded={expanded === a.id} onclick={() => (expanded = expanded === a.id ? null : a.id)}>{expanded === a.id ? "Hide details" : "Details"}</button>
            <span class="spacer"></span>
            <button class="btn sm ghost danger-text" disabled={busy === a.id} onclick={() => uninstall(a)}>Uninstall</button>
          </div>
          {#if expanded === a.id}
            <div class="details small">
              <PermissionList permissions={a.permissions} network={a.network} />
              {#if a.sha256}<p class="muted">Bundle sha256: <code>{a.sha256}</code></p>{/if}
              {#if !a.compatible}<p class="err">{a.compatibilityReasons.join("; ")}</p>{/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>

  {:else}
    <div class="row">
      <p class="muted small m0">{withUpdates.length ? `${withUpdates.length} app${withUpdates.length > 1 ? "s have" : " has"} an update waiting for your review.` : "Updates are checked automatically, or you can check now."}</p>
      <span class="spacer"></span>
      <button class="btn sm" disabled={!!busy} onclick={checkAll}>{busy === "all" ? "Checking…" : "Check for updates"}</button>
    </div>
    {#if withUpdates.length === 0}
      <div class="card empty"><div class="big">🎉</div><h3>You're all up to date</h3><p class="muted small m0">Every installed app is on its latest release.</p></div>
    {:else}
      <div class="stack">
        {#each withUpdates as a (a.id)}
          <div class="card item">
            <div class="row top">
              <AppIcon name={a.name} src={a.iconUrl} size={56} />
              <div class="grow">
                <strong class="name">{a.name}</strong>
                <div class="small muted">v{a.version} → <b class="new">v{a.updateAvailable}</b> · {sourceLabel(a)}</div>
              </div>
              <div class="cta"><button class="get" disabled={busy === a.id} onclick={() => update(a.id)}>{busy === a.id ? "…" : "Update"}</button></div>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

{#if details}
  {@const d = details}
  <AppDetails app={d} mine={byRepo.get(d.repo.toLowerCase())} busy={busy === `repo:${d.repo}` || busy === byRepo.get(d.repo.toLowerCase())?.id}
    onget={() => getFromDetails(d.repo)} onupdate={async (id) => { await update(id); if (preview) details = null; }} onclose={() => (details = null)} />
{/if}

{#if preview}
  <InstallPreview {preview} onclose={() => (preview = null)} ondone={(id) => navigate(`/apps/${id}`)} />
{/if}

<style>
  .store { display: flex; flex-direction: column; gap: 18px; max-width: 1000px; margin: 0 auto; }
  .hero { display: flex; gap: 16px; align-items: center; padding-top: 8px; }
  .hero h1 { font-size: 2rem; margin: 0; letter-spacing: -.02em; }
  .logo { flex: none; border-radius: 15px; box-shadow: 0 8px 24px rgb(30 40 90 / .18); }
  .tabs { display: inline-flex; align-self: flex-start; gap: 2px; padding: 4px; border-radius: 999px; background: var(--glass); border: 1px solid var(--border); backdrop-filter: blur(14px); }
  .tabs a { padding: 7px 16px; border-radius: 999px; color: var(--muted); font-weight: 600; display: inline-flex; gap: 6px; align-items: center; }
  .tabs a:hover { text-decoration: none; color: var(--fg); }
  .tabs a.on { background: var(--primary); color: var(--primary-fg); box-shadow: 0 2px 8px color-mix(in srgb, var(--primary) 40%, transparent); }
  .n { font-size: .72rem; font-weight: 800; padding: 0 7px; border-radius: 999px; background: color-mix(in srgb, currentColor 18%, transparent); line-height: 18px; }
  .n.hot { background: #ff3b30; color: #fff; }
  h2 { margin: 0; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; }
  .section { margin: 10px 0 0; }
  .search { width: 220px; }
  .sort { width: auto; }
  .stats { gap: 12px; }
  .stat { display: inline-flex; align-items: center; gap: 3px; }
  .stat svg { width: 13px; height: 13px; }
  .shelf { position: relative; display: flex; gap: 14px; align-items: center; padding: 14px; transition: transform .15s, box-shadow .15s; }
  /* The whole card opens the details sheet; the Get/Open button sits above this layer. */
  .hit { position: absolute; inset: 0; border: 0; padding: 0; background: none; border-radius: inherit; cursor: pointer; z-index: 1; }
  .hit:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
  .shelf:hover { transform: translateY(-2px); box-shadow: 0 10px 26px rgb(0 0 0 / .08); }
  .info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .clamp { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .repo { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tight { gap: 6px; }
  .cta { flex: none; position: relative; z-index: 2; }
  /* App-store style pill buttons */
  .get { display: inline-block; min-width: 72px; text-align: center; padding: 5px 16px; border-radius: 999px; border: 0; cursor: pointer;
    font: inherit; font-weight: 800; font-size: .85rem; text-transform: uppercase; letter-spacing: .03em;
    background: color-mix(in srgb, var(--primary) 14%, var(--bg)); color: var(--primary); transition: transform .1s, filter .1s; }
  .get:hover:not(:disabled) { text-decoration: none; filter: brightness(.96); }
  .get:active:not(:disabled) { transform: scale(.94); }
  .get:disabled { opacity: .5; cursor: default; }
  .get.open { background: var(--primary); color: var(--primary-fg); }
  .item .top { align-items: center; flex-wrap: nowrap; }
  .item .name { font-size: 1.05rem; }
  .item.focus { outline: 2px solid var(--primary); outline-offset: 2px; }
  .actions { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border); gap: 6px; }
  .danger-text { color: var(--danger); }
  .grow { flex: 1; min-width: 0; }
  form .grow { min-width: 200px; width: auto; }
  .off { opacity: .7; }
  .err { color: var(--danger); }
  .new { color: var(--success); }
  .details { border-top: 1px solid var(--border); margin-top: 12px; padding-top: 10px; }
  .empty { text-align: center; padding: 36px 18px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .empty h3 { margin: 0; }
  .big { font-size: 2.6rem; line-height: 1; }
  .m0 { margin: 0; }
  ul { margin: 6px 0 0; padding-left: 20px; }
  @media (max-width: 600px) { .grid { grid-template-columns: 1fr; } .hero h1 { font-size: 1.6rem; } }
</style>
