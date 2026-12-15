<script lang="ts">
  import { describePermission } from "@immich-community-apps/manifest";
  import type { AppSummary, RegistryApp } from "./api.ts";
  import { link } from "./state.svelte.ts";
  import { ago, compact, day } from "./format.ts";
  import Modal from "./Modal.svelte";
  import AppIcon from "./AppIcon.svelte";
  import PermissionList from "./PermissionList.svelte";

  let { app: r, mine, busy, onget, onupdate, onclose }: {
    app: RegistryApp; mine?: AppSummary; busy: boolean;
    onget: () => void; onupdate: (id: string) => void; onclose: () => void;
  } = $props();

  const perms = $derived((r.permissions ?? []).map(describePermission));
  const gh = $derived(`https://github.com/${r.repo}`);
  const critical = $derived(r.blocked?.severity === "critical");
</script>

<Modal label={r.name} {onclose} wide>
  <div class="sheet">
    <header class="top">
      <AppIcon name={r.name} src={mine?.iconUrl ?? r.icon ?? null} size={96} />
      <div class="who">
        <h2>{r.name}</h2>
        {#if r.author}<div class="muted">by {r.author}</div>{/if}
        <div class="row tight">
          {#if r.recommended}<span class="badge ok">Reviewed</span>{:else}<span class="badge warn">Not reviewed</span>{/if}
          {#each r.categories as c}<span class="badge info">{c}</span>{/each}
        </div>
      </div>
      <div class="cta">
        {#if mine?.updateAvailable}<button class="get" disabled={busy} onclick={() => onupdate(mine.id)}>Update</button>
        {:else if mine}<a class="get open" href={`/apps/${mine.id}`} use:link onclick={onclose}>Open</a>
        {:else if r.installedVersion}<span class="badge">installed</span>
        {:else}<button class="get" disabled={busy || critical} onclick={onget}>{busy ? "…" : "Get"}</button>{/if}
      </div>
    </header>

    <div class="facts">
      {#if r.stars !== undefined}<div><small>Stars</small><b>{compact.format(r.stars)}</b></div>{/if}
      {#if r.downloads !== undefined}<div title="Downloads of ica-app.zip across all releases"><small>Downloads</small><b>{compact.format(r.downloads)}</b></div>{/if}
      {#if r.version}<div><small>Version</small><b>{r.version}</b></div>{/if}
      {#if r.updatedAt}<div title={day.format(new Date(r.updatedAt))}><small>Updated</small><b>{ago(r.updatedAt)}</b></div>{/if}
      {#if r.license}<div><small>License</small><b>{r.license}</b></div>{/if}
    </div>

    {#if critical}<div class="notice bad small"><b>Blocked by the registry:</b> {r.blocked!.reason}</div>
    {:else if r.blocked}<div class="notice warn small"><b>Deprecated:</b> {r.blocked.reason}</div>{/if}
    {#if r.compatible === false}<div class="notice bad small">This app needs Immich <code>{r.immich}</code>, which doesn't match your server.</div>{/if}

    <section>
      <h3>About</h3>
      <p class="about">{r.description || "The developer hasn't written a description yet. The README on GitHub may tell you more."}</p>
    </section>

    <section>
      <h3>What it can access</h3>
      <PermissionList permissions={perms} network={r.network ?? []} />
      {#if !r.recommended}<p class="muted small m0">Nobody has reviewed this app yet. You approve these permissions on the next screen, and the app cannot reach anything else.</p>{/if}
    </section>

    <section>
      <h3>Information</h3>
      <dl>
        {#if r.author}<dt>Developer</dt><dd>{r.author}</dd>{/if}
        <dt>Repository</dt><dd><a href={gh} target="_blank" rel="noreferrer">github.com/{r.repo}</a></dd>
        {#if r.immich}<dt>Requires Immich</dt><dd><code>{r.immich}</code></dd>{/if}
        {#if r.publishedAt}<dt>First released</dt><dd>{day.format(new Date(r.publishedAt))}</dd>{/if}
        {#if r.updatedAt}<dt>Latest release</dt><dd>{day.format(new Date(r.updatedAt))}</dd>{/if}
        {#if mine}<dt>Installed</dt><dd>v{mine.version}</dd>{/if}
        <dt>App ID</dt><dd><code>{r.id}</code></dd>
      </dl>
      <div class="row tight links">
        <a class="btn sm" href={`${gh}#readme`} target="_blank" rel="noreferrer">Read the README</a>
        <a class="btn sm" href={`${gh}/releases`} target="_blank" rel="noreferrer">Release notes</a>
        <a class="btn sm" href={`${gh}/issues`} target="_blank" rel="noreferrer">Report a problem</a>
      </div>
    </section>
  </div>
</Modal>

<style>
  .sheet { display: flex; flex-direction: column; gap: 18px; }
  .top { display: flex; gap: 18px; align-items: flex-start; }
  .who { flex: 1; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .who h2 { margin: 0; font-size: 1.6rem; letter-spacing: -.01em; overflow-wrap: anywhere; }
  .tight { gap: 6px; }
  .cta { flex: none; margin-left: auto; padding-top: 6px; }
  .facts { display: flex; border-block: 1px solid var(--border); padding: 10px 0; overflow-x: auto; }
  .facts div { flex: 1; min-width: 84px; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 0 10px; text-align: center; }
  .facts div + div { border-left: 1px solid var(--border); }
  .facts small { color: var(--muted); font-size: .68rem; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; }
  .facts b { font-size: 1.05rem; white-space: nowrap; }
  section h3 { margin: 0 0 8px; }
  .about { margin: 0; white-space: pre-line; line-height: 1.55; overflow-wrap: anywhere; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 18px; margin: 0; font-size: .9rem; }
  dt { color: var(--muted); }
  dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .links { margin-top: 12px; }
  .m0 { margin: 0; }
  .get { display: inline-block; min-width: 88px; text-align: center; padding: 6px 18px; border-radius: 999px; border: 0; cursor: pointer;
    font: inherit; font-weight: 800; font-size: .85rem; text-transform: uppercase; letter-spacing: .03em;
    background: var(--primary); color: var(--primary-fg); transition: transform .1s, filter .1s; }
  .get:hover:not(:disabled) { text-decoration: none; filter: brightness(1.06); }
  .get:active:not(:disabled) { transform: scale(.94); }
  .get:disabled { opacity: .5; cursor: default; }
  @media (max-width: 520px) { .top { flex-direction: column; align-items: center; text-align: center; } .who { align-items: center; } .cta { margin-left: 0; padding-top: 0; } }
</style>
