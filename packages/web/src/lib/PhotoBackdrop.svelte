<script lang="ts">
  import { onMount } from "svelte";
  import { api, url } from "./api.ts";

  // Where each print sits, as a share of a centred stage (not the viewport), so on wide monitors the photos
  // frame the greeting and apps instead of drifting off to the far edges. Narrow screens crop them a little.
  const SPOTS = [
    { x: "1%", y: "-6%", r: -8, w: "27%" },
    { x: "73%", y: "-3%", r: 7, w: "24%" },
    { x: "4%", y: "56%", r: 6, w: "23%" },
    { x: "71%", y: "52%", r: -6, w: "26%" },
  ];

  let photos = $state<{ src: string; ready: boolean }[]>([]);

  onMount(async () => {
    const r = await api<{ photos: string[] }>("GET", "/api/home/photos").catch(() => ({ photos: [] }));
    photos = r.photos.slice(0, SPOTS.length).map((id) => ({ src: url(`/api/home/photos/${id}`), ready: false }));
  });
</script>

<div class="backdrop" aria-hidden="true">
  <div class="stage">
  {#each photos as p, i (p.src)}
    {@const s = SPOTS[i]!}
    <img src={p.src} alt="" class:ready={p.ready} onload={() => (p.ready = true)}
      style="left:{s.x}; top:{s.y}; width:{s.w}; --r:{s.r}deg; --i:{i}" />
  {/each}
    <div class="veil"></div>
  </div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 0; overflow: hidden; pointer-events: none; }
  /* Content column (1000px) plus room for photos either side; grows with screen height so prints stay
     in proportion on big monitors, and never wider than the window. */
  .stage { position: absolute; top: 0; bottom: 0; left: 50%; width: min(100%, 1000px + 50vh); translate: -50% 0; }
  img {
    position: absolute; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 22px;
    border: 6px solid color-mix(in srgb, var(--bg) 70%, transparent);
    box-shadow: 0 24px 60px rgb(0 0 0 / .22);
    filter: blur(5px) saturate(1.05);
    opacity: 0; transform: rotate(var(--r)) scale(.96);
    transition: opacity 1.4s ease, transform 1.4s cubic-bezier(.2, .8, .2, 1);
    transition-delay: calc(var(--i) * 140ms);
  }
  img.ready { opacity: .5; transform: rotate(var(--r)) scale(1); animation: drift 38s ease-in-out calc(var(--i) * -9s) infinite alternate; }
  :global([data-theme="dark"]) img.ready { opacity: .38; }
  /* Fades the photos into the page towards the centre, so text stays easy to read. */
  .veil {
    position: absolute; inset: 0;
    background: radial-gradient(ellipse 60% 55% at 50% 42%, color-mix(in srgb, var(--bg) 78%, transparent) 0%, color-mix(in srgb, var(--bg) 35%, transparent) 70%, transparent 100%);
  }
  @keyframes drift {
    from { transform: rotate(var(--r)) translate(0, 0); }
    to { transform: rotate(calc(var(--r) * .7)) translate(10px, -14px); }
  }
  @media (max-width: 600px) { img { filter: blur(4px); } img.ready { opacity: .32; } }
  @media (prefers-reduced-motion: reduce) { img { transition: opacity .6s ease; } img.ready { animation: none; } }
</style>
