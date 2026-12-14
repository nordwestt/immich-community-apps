<script lang="ts">
  import type { Perm } from "./api.ts";
  let { permissions, network = [], highlight = [] }: { permissions: Perm[]; network?: string[]; highlight?: string[] } = $props();
</script>

{#if permissions.length === 0 && network.length === 0}
  <p class="muted small">This app requests no access to your Immich data.</p>
{:else}
  <ul class="perm-list">
    {#each permissions as p}
      <li>
        <span>{p.sensitive ? "⚠️" : "•"}</span>
        <span>{p.description} <code>{p.permission}</code>
          {#if highlight.includes(p.permission)}<span class="badge info">new</span>{/if}
          {#if p.sensitive}<span class="badge warn">sensitive</span>{/if}</span>
      </li>
    {/each}
    {#each network as n}
      <li><span>🌐</span><span>Send and receive data from <b>{n}</b> <span class="badge warn">network</span>
        {#if highlight.includes(n)}<span class="badge info">new</span>{/if}</span></li>
    {/each}
  </ul>
{/if}
