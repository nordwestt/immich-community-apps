<script lang="ts">
  import { api, type SettingDef } from "../lib/api.ts";
  import { errorMessage, link, session, toast } from "../lib/state.svelte.ts";

  let { id }: { id: string } = $props();
  let defs = $state<SettingDef[]>([]);
  let values = $state<Record<string, any>>({});
  let name = $state("");
  let error = $state<string | null>(null);
  let saving = $state(false);

  async function load() {
    try {
      const [s, a] = await Promise.all([api("GET", `/api/apps/${id}/settings`), api("GET", `/api/apps/${id}`)]);
      defs = s.definitions;
      values = s.values;
      name = a.name;
    } catch (e) {
      error = errorMessage(e);
    }
  }
  load();

  async function save(scope: "user" | "global") {
    saving = true;
    try {
      const subset = Object.fromEntries(defs.filter((d) => (d.scope ?? "user") === scope).map((d) => [d.key, values[d.key]]));
      values = (await api("PUT", `/api/apps/${id}/settings`, { scope, values: subset })).values;
      toast("Settings saved", "success");
    } catch (e: any) {
      toast(errorMessage(e) + (Array.isArray(e.details) ? ": " + e.details.map((d: any) => `${d.path} ${d.message}`).join(", ") : ""), "error");
    } finally {
      saving = false;
    }
  }

  async function clearData() {
    await api("DELETE", `/api/apps/${id}/data`);
    toast("Your data for this app was deleted", "success");
  }
  async function revoke() {
    await api("DELETE", `/api/apps/${id}/grant`);
    toast("Access revoked; the app's Immich API key was deleted", "success");
  }
  const groups = $derived([
    { scope: "user" as const, title: "Your settings", defs: defs.filter((d) => (d.scope ?? "user") === "user") },
    { scope: "global" as const, title: "Server-wide settings (administrators)", defs: defs.filter((d) => d.scope === "global") },
  ]);
</script>

<div class="page stack narrow">
  <a href={`/apps/${id}`} use:link class="small">← Back to {name || "app"}</a>
  <h1>{name || id} settings</h1>
  {#if error}<div class="notice bad">{error}</div>{/if}
  {#each groups as g}
    {#if g.defs.length && (g.scope === "user" || session.user?.isAdmin)}
      <form class="card stack" onsubmit={(e) => { e.preventDefault(); save(g.scope); }}>
        <h3>{g.title}</h3>
        {#each g.defs as d}
          {#if d.type === "boolean"}
            <label class="row"><input type="checkbox" bind:checked={values[d.key]} /> <b>{d.label}</b></label>
          {:else}
            <label class="field"><span>{d.label}</span>
              {#if d.type === "select"}
                <select class="input" bind:value={values[d.key]}>{#each d.options ?? [] as o}<option value={o.value}>{o.label}</option>{/each}</select>
              {:else if d.type === "number"}
                <input class="input" type="number" min={d.min} max={d.max} bind:value={values[d.key]} />
              {:else}
                <input class="input" bind:value={values[d.key]} />
              {/if}
            </label>
          {/if}
          {#if d.description}<div class="small muted">{d.description}</div>{/if}
        {/each}
        <div><button class="btn primary" disabled={saving}>Save</button></div>
      </form>
    {/if}
  {/each}
  {#if !defs.length && !error}<p class="muted">This app has no settings.</p>{/if}
  <div class="card stack">
    <h3>Your data and access</h3>
    <div class="row"><button class="btn" onclick={clearData}>Delete my data for this app</button><button class="btn" onclick={revoke}>Revoke access</button></div>
  </div>
</div>

<style>.narrow { max-width: 640px; }</style>
