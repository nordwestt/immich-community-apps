<script lang="ts">
  import { onMount } from "svelte";
  import { api, url } from "./api.ts";
  import { session } from "./state.svelte.ts";

  // Nine prints on a strip that rises forever. The strip holds three identical copies of the layout, starts
  // one copy above the viewport (so prints overhanging a copy's edge are always there) and scrolls up by
  // exactly one copy, so the loop has no visible seam. Positions are shares of a centred
  // stage (x, width) and of one copy's height (y): two lanes at the sides, one print behind the content.
  const SPOTS = [
    { x: "2%", y: "0%", w: "25%", r: -7 },
    { x: "73%", y: "12%", w: "24%", r: 6 },
    { x: "5%", y: "25%", w: "22%", r: 5 },
    { x: "71%", y: "37%", w: "26%", r: -5 },
    { x: "40%", y: "44%", w: "18%", r: -3 },
    { x: "1%", y: "50%", w: "26%", r: -4 },
    { x: "74%", y: "62%", w: "23%", r: 7 },
    { x: "6%", y: "75%", w: "23%", r: -6 },
    { x: "72%", y: "87%", w: "25%", r: 4 },
  ];
  const LOOP_SECONDS = 200;
  const CACHE_KEY = "ica-home-photo-ids";

  let ids = $state<string[]>([]);
  let ready = $state<Record<string, boolean>>({});
  // Carry on from where the strip would be, so leaving Home and coming back doesn't restart it.
  const phase = -((Date.now() / 1000) % LOOP_SECONDS);

  // The same photos for the whole browser session: one request for the list, and the images come
  // from the HTTP cache after the first load. Keyed by user so a different sign-in gets their own.
  async function load(): Promise<string[]> {
    const user = session.user?.id ?? "";
    try {
      const c = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "null") as { user: string; ids: string[] } | null;
      if (c?.user === user && Array.isArray(c.ids) && c.ids.length) return c.ids;
    } catch { /* ignore a bad cache entry */ }
    const r = await api<{ photos: string[] }>("GET", "/api/home/photos").catch(() => ({ photos: [] as string[] }));
    if (r.photos.length) sessionStorage.setItem(CACHE_KEY, JSON.stringify({ user, ids: r.photos }));
    return r.photos;
  }

  onMount(async () => {
    const got = await load();
    // A small library still fills every spot, by repeating what there is.
    ids = got.length ? SPOTS.map((_, i) => got[i % got.length]!) : [];
  });
</script>

<div class="backdrop" aria-hidden="true">
  <div class="stage">
    {#if ids.length}
      <div class="strip" style="--loop:{LOOP_SECONDS}s; --phase:{phase}s">
        {#each [0, 1, 2] as copy}
          <div class="copy">
            {#each ids as id, i (i)}
              {@const s = SPOTS[i]!}
              <img src={url(`/api/home/photos/${id}`)} alt="" class:ready={ready[id]} onload={() => (ready[id] = true)}
                style="left:{s.x}; top:{s.y}; width:{s.w}; --r:{s.r}deg; --i:{i + copy * 9}" />
            {/each}
          </div>
        {/each}
      </div>
    {/if}
    <div class="veil"></div>
  </div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 0; overflow: hidden; pointer-events: none; }
  /* Content column (1000px) plus room for photos either side; grows with screen height so prints stay
     in proportion on big monitors, and never wider than the window. */
  .stage { position: absolute; top: 0; bottom: 0; left: 50%; width: min(100%, 1000px + 50vh); translate: -50% 0; }
  .strip { position: absolute; top: -200vh; left: 0; right: 0; will-change: transform; animation: rise var(--loop) linear var(--phase) infinite; }
  .copy { position: relative; height: 200vh; }
  @keyframes rise { to { transform: translateY(-200vh); } }
  img {
    position: absolute; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 22px;
    border: 6px solid color-mix(in srgb, var(--bg) 70%, transparent);
    box-shadow: 0 24px 60px rgb(0 0 0 / .22);
    filter: blur(5px) saturate(1.05);
    opacity: 0; transform: rotate(var(--r)) scale(.96);
    transition: opacity 1.4s ease, transform 1.4s cubic-bezier(.2, .8, .2, 1);
    transition-delay: calc(var(--i) * 90ms);
  }
  img.ready { opacity: .5; transform: rotate(var(--r)) scale(1); animation: sway 24s ease-in-out calc(var(--i) * -5s) infinite alternate; }
  :global([data-theme="dark"]) img.ready { opacity: .38; }
  /* Fades the photos into the page towards the centre, so text stays easy to read. */
  .veil {
    position: absolute; inset: 0;
    background: radial-gradient(ellipse 60% 55% at 50% 42%, color-mix(in srgb, var(--bg) 78%, transparent) 0%, color-mix(in srgb, var(--bg) 35%, transparent) 70%, transparent 100%);
  }
  @keyframes sway {
    from { transform: rotate(var(--r)) translateX(0); }
    to { transform: rotate(calc(var(--r) * .6)) translateX(12px); }
  }
  @media (max-width: 600px) { img { filter: blur(4px); } img.ready { opacity: .32; } }
  @media (prefers-reduced-motion: reduce) { .strip, img.ready { animation: none; } img { transition: opacity .6s ease; } }
</style>
