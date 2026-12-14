<script lang="ts">
  import { api, type StagedPreview } from "./api.ts";
  import { errorMessage, loadApps, toast } from "./state.svelte.ts";
  import Modal from "./Modal.svelte";
  import PermissionList from "./PermissionList.svelte";

  let { preview, onclose, ondone }: { preview: StagedPreview; onclose: () => void; ondone?: (id: string) => void } = $props();
  let understood = $state(false);
  let force = $state(false);
  let busy = $state(false);
  const p = $derived(preview);
  const isUpdate = $derived(!!p.existing);
  const added = $derived([...(p.addedPermissions?.immich ?? []), ...(p.addedPermissions?.network ?? [])]);
  const critical = $derived(p.blocked?.severity === "critical");
  const canInstall = $derived(!busy && understood && (p.compatibility.compatible || force));

  async function install() {
    busy = true;
    try {
      await api("POST", "/api/admin/apps/install", { stagingId: p.stagingId, force });
      toast(`${p.manifest.name} ${p.manifest.version} ${isUpdate ? "updated" : "installed"}`, "success");
      await loadApps();
      ondone?.(p.manifest.id);
      onclose();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      busy = false;
    }
  }

  function cancel() {
    void api("DELETE", `/api/admin/staging/${p.stagingId}`).catch(() => undefined);
    onclose();
  }
</script>

<Modal title={isUpdate ? `Update ${p.manifest.name}` : `Install ${p.manifest.name}?`} onclose={cancel} wide>
  <div class="stack">
    <div class="row">
      <strong>{p.manifest.name}</strong>
      <span class="badge">v{p.manifest.version}</span>
      {#if isUpdate}<span class="muted small">currently v{p.existing!.version}</span>{/if}
      {#if p.recommended}<span class="badge ok">✓ Recommended by the community registry</span>
      {:else}<span class="badge warn">Community app: not reviewed</span>{/if}
    </div>
    {#if p.manifest.description}<p class="m0">{p.manifest.description}</p>{/if}
    <div class="small muted">
      {#if p.manifest.author}By {p.manifest.author} · {/if}
      {#if p.repo}<a href={`https://github.com/${p.repo}`} target="_blank" rel="noreferrer">github.com/{p.repo}</a>{:else}Uploaded bundle{/if}
      {#if p.release?.url} · <a href={p.release.url} target="_blank" rel="noreferrer">release {p.release.tag}</a>{/if}
      · {p.fileCount} files, {(p.totalBytes / 1024).toFixed(0)} KiB · sha256 <code title={p.sha256}>{p.sha256.slice(0, 12)}…</code>
    </div>

    {#if critical}<div class="notice bad"><b>Blocked by the registry:</b> {p.blocked!.reason}. It will be installed disabled.</div>
    {:else if p.blocked}<div class="notice warn"><b>Deprecated:</b> {p.blocked.reason}</div>{/if}

    <div class="card">
      <h3>Requested permissions</h3>
      {#if isUpdate && added.length}<div class="notice info small">This update asks for <b>new permissions</b>. Every user must approve them again before using the app.</div>{/if}
      <PermissionList permissions={p.permissions} network={p.manifest.permissions.network} highlight={added} />
    </div>

    {#if !p.compatibility.compatible}
      <div class="notice bad small"><b>Incompatible:</b> {p.compatibility.reasons.join("; ")}
        <label class="row"><input type="checkbox" bind:checked={force} /> Install anyway (the app may not work)</label></div>
    {/if}
    {#if p.warnings.length}
      <details class="small"><summary>{p.warnings.length} manifest warning(s)</summary>
        <ul>{#each p.warnings as w}<li><code>{w.path}</code> {w.message}</li>{/each}</ul></details>
    {/if}

    <div class="notice warn small">
      <b>Third-party code.</b> Apps are written by community members, not by the Immich team or this project. ICA runs each app in a sandbox
      without direct network access and lets it use Immich only through a key limited to the permissions above, but a malicious app could still
      misuse or leak data you grant it.
      <label class="row ack"><input type="checkbox" bind:checked={understood} /> I understand and trust this app</label>
    </div>
  </div>
  {#snippet footer()}
    <button class="btn" onclick={cancel}>Cancel</button>
    <button class="btn primary" disabled={!canInstall} onclick={install}>{busy ? "Installing…" : isUpdate ? "Update" : "Install"}</button>
  {/snippet}
</Modal>

<style>
  .m0 { margin: 0; }
  .ack { margin-top: 8px; font-weight: 600; }
  ul { margin: 6px 0; padding-left: 20px; }
</style>
