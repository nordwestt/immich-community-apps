<script lang="ts">
  import { api, type StagedPreview } from "../lib/api.ts";
  import { apps, confirmDialog, errorMessage, link, loadApps, toast } from "../lib/state.svelte.ts";
  import InstallPreview from "../lib/InstallPreview.svelte";
  import AppIcon from "../lib/AppIcon.svelte";
  import PermissionList from "../lib/PermissionList.svelte";

  let busy = $state<string | null>(null);
  let preview = $state<StagedPreview | null>(null);
  let expanded = $state<string | null>(null);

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

  const toggle = (id: string, enabled: boolean) => act(id, () => api("POST", `/api/admin/apps/${id}/${enabled ? "disable" : "enable"}`), enabled ? "Disabled" : "Enabled");
  const check = (id: string) => act(id, async () => {
    const r = await api("POST", `/api/admin/apps/${id}/check-update`);
    if (r.lastError) throw new Error(r.lastError);
    toast(r.updateAvailable ? `Update available: v${r.updateAvailable}` : "Up to date");
  });
  const update = (id: string) => act(id, async () => (preview = await api<StagedPreview>("POST", `/api/admin/apps/${id}/update`)));
  async function rollback(id: string, v: string) {
    if (!(await confirmDialog({ title: `Roll back to v${v}?`, confirmText: "Roll back" }))) return;
    await act(id, () => api("POST", `/api/admin/apps/${id}/rollback`), `Rolled back to v${v}`);
  }
  async function uninstall(id: string, name: string) {
    if (!(await confirmDialog({ title: `Uninstall ${name}?`, message: "All users' API keys for this app are revoked and all of its stored data is deleted. This cannot be undone.", confirmText: "Uninstall", danger: true }))) return;
    await act(id, () => api("DELETE", `/api/admin/apps/${id}`), `${name} uninstalled`);
  }
  const date = (t?: number | null) => (t ? new Date(t).toLocaleString() : "never");
</script>

<div class="page stack">
  <div class="row"><h1>Manage apps</h1><span class="spacer"></span><a class="btn primary" href="/store" use:link>＋ Add apps</a></div>
  {#if apps.immichVersion}<p class="muted small">Connected to Immich v{apps.immichVersion}. Updates are checked automatically; nothing is updated without your approval.</p>{/if}
  {#if apps.list.length === 0}<p class="muted">No apps installed.</p>{/if}
  {#each apps.list as a (a.id)}
    <div class="card stack" class:off={!a.enabled}>
      <div class="row">
        <AppIcon name={a.name} src={a.iconUrl} />
        <div class="grow">
          <div class="row"><strong>{a.name}</strong><span class="badge">v{a.version}</span>
            {#if !a.enabled}<span class="badge">disabled</span>{/if}
            {#if a.source === "dev"}<span class="badge warn">dev</span>{:else if a.source === "upload"}<span class="badge">uploaded</span>{/if}
            {#if a.recommended}<span class="badge ok">recommended</span>{/if}
            {#if !a.compatible}<span class="badge bad" title={a.compatibilityReasons.join("; ")}>incompatible</span>{/if}
            {#if a.updateAvailable}<span class="badge info">v{a.updateAvailable} available</span>{/if}
            {#if a.blocked}<span class="badge bad" title={a.blocked.reason}>registry: {a.blocked.severity}</span>{/if}
          </div>
          <div class="small muted">{a.repo ? `github.com/${a.repo}` : a.devUrl ?? "uploaded bundle"} · updated {date(a.updatedAt)} · last check {date(a.lastCheckedAt)}</div>
          {#if a.lastError}<div class="small err">{a.lastError}</div>{/if}
        </div>
      </div>
      <div class="row">
        <button class="btn sm" disabled={busy === a.id} onclick={() => toggle(a.id, a.enabled)}>{a.enabled ? "Disable" : "Enable"}</button>
        {#if a.source === "github"}
          <button class="btn sm" disabled={busy === a.id} onclick={() => check(a.id)}>Check for updates</button>
          {#if a.updateAvailable}<button class="btn sm primary" disabled={busy === a.id} onclick={() => update(a.id)}>Review update</button>{/if}
        {/if}
        {#if a.previousVersion}<button class="btn sm" disabled={busy === a.id} onclick={() => rollback(a.id, a.previousVersion!)}>Roll back to v{a.previousVersion}</button>{/if}
        {#if a.settings.length}<a class="btn sm" href={`/app-settings/${a.id}`} use:link>Settings</a>{/if}
        <button class="btn sm ghost" onclick={() => (expanded = expanded === a.id ? null : a.id)}>{expanded === a.id ? "Hide" : "Details"}</button>
        <span class="spacer"></span>
        <button class="btn sm danger" disabled={busy === a.id} onclick={() => uninstall(a.id, a.name)}>Uninstall</button>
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

{#if preview}<InstallPreview {preview} onclose={() => (preview = null)} />{/if}

<style>
  .grow { flex: 1; min-width: 200px; }
  .off { opacity: .7; }
  .err { color: var(--danger); }
  .details { border-top: 1px solid var(--border); padding-top: 10px; }
</style>
