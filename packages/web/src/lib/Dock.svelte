<script lang="ts">
  import { api, url } from "./api.ts";
  import AppIcon from "./AppIcon.svelte";
  import { apps, layout, navigate, route, session, setDockAutoHide, setTheme, status, theme, toast, toggleFullscreen } from "./state.svelte.ts";

  const BASE = matchMedia("(max-width: 760px)").matches ? 42 : 50; // icon size at rest, px
  const MAG = 0.6; // extra scale for the icon right under the pointer
  const REACH = 130; // px from the pointer at which magnification fades out
  const ACTIVE = 1.12; // the current page's icon is a little bigger

  const path = $derived(route.path.split("?")[0]!);
  const appMatch = $derived(path.match(/^\/(?:apps|app-settings)\/([a-z0-9-]+)/));
  const usable = $derived(apps.list.filter((a) => a.enabled));
  const updates = $derived(apps.list.filter((a) => a.updateAvailable).length);
  const immichDown = $derived(!!status.immich && !status.immich.reachable);

  type Item = { key: string; label: string; href: string; active: boolean };
  const items = $derived<Item[]>([
    { key: "home", label: "Home", href: "/", active: path === "/" },
    ...usable.map((a) => ({ key: `app:${a.id}`, label: a.name, href: `/apps/${a.id}`, active: appMatch?.[1] === a.id })),
    ...(session.user?.isAdmin ? [{ key: "store", label: "App Store", href: "/store", active: path.startsWith("/store") || path === "/manage" }] : []),
  ]);

  // ------------------------------------------------------------ magnification
  const canMagnify = matchMedia("(hover: hover) and (pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  let scales = $state<Record<string, number>>({});
  let centers: Record<string, number> = {};
  let dockEl = $state<HTMLElement>();

  function measure() {
    centers = {};
    dockEl?.querySelectorAll<HTMLElement>("[data-key]").forEach((el) => {
      const r = el.getBoundingClientRect();
      centers[el.dataset.key!] = r.left + r.width / 2;
    });
  }
  function onMove(e: PointerEvent) {
    if (drag?.moved) return;
    if (!canMagnify || e.pointerType !== "mouse" || menu) return;
    if (!Object.keys(centers).length) measure();
    const next: Record<string, number> = {};
    for (const [k, c] of Object.entries(centers)) {
      const d = Math.abs(e.clientX - c) / REACH;
      next[k] = d >= 1 ? 1 : 1 + MAG * Math.cos((d * Math.PI) / 2) ** 2;
    }
    scales = next;
  }
  function onLeave() {
    scales = {};
    centers = {};
    scheduleHide();
  }
  const size = (k: string) => Math.round(BASE * (scales[k] ?? 1));
  const meSize = $derived(Math.round(size("me") * (path === "/settings" ? ACTIVE : 1)));

  // ------------------------------------------------------------ drag to move left/right
  // Press anywhere on the dock and drag sideways; a short press still clicks as usual.
  let offset = $state(Number(localStorage.getItem("ica-dock-x")) || 0);
  let drag: { id: number; x: number; from: number; moved: boolean; samples: { t: number; x: number }[] } | null = null;
  let glideFrame = 0;
  let dragging = $state(false);
  function clamp(x: number) {
    const max = Math.max(0, (innerWidth - (dockEl?.offsetWidth ?? 0)) / 2 - 10);
    return Math.round(Math.min(max, Math.max(-max, x)));
  }
  function dragStart(e: PointerEvent) {
    if (e.button !== 0 || menu) return;
    cancelAnimationFrame(glideFrame); // catching a gliding dock stops it where it is
    drag = { id: e.pointerId, x: e.clientX, from: offset, moved: false, samples: [] };
  }
  function dragMove(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved) {
      if (Math.abs(dx) < 6) return;
      drag.moved = dragging = true;
      scales = {};
      dockEl?.setPointerCapture(e.pointerId); // keep receiving moves over app iframes
    }
    offset = clamp(drag.from + dx);
    const t = performance.now();
    drag.samples.push({ t, x: e.clientX });
    while (drag.samples.length > 2 && t - drag.samples[0]!.t > 80) drag.samples.shift();
  }
  // After release, keep moving at the release speed and slow down with friction until it rests.
  function glide(v: number) {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(now - last, 50);
      last = now;
      v *= Math.pow(0.994, dt); // friction per ms (~0.91 per 60fps frame)
      const next = clamp(offset + v * dt);
      const hitEdge = next !== Math.round(offset + v * dt);
      offset = next;
      if (reduce || hitEdge || Math.abs(v) < 0.02) {
        localStorage.setItem("ica-dock-x", String(offset));
        centers = {};
        return;
      }
      glideFrame = requestAnimationFrame(step);
    };
    glideFrame = requestAnimationFrame(step);
  }
  function dragEnd(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.moved) {
      const s = drag.samples, a = s[0], b = s[s.length - 1];
      // Only fling if the pointer was still moving when released (not held still first).
      const v = a && b && b.t > a.t && performance.now() - b.t < 60 ? (b.x - a.x) / (b.t - a.t) : 0;
      localStorage.setItem("ica-dock-x", String(offset));
      centers = {};
      if (Math.abs(v) > 0.1) glide(Math.max(-4, Math.min(4, v)));
      // Swallow the click that follows the release so dragging off an icon doesn't open it.
      addEventListener("click", (c) => { c.preventDefault(); c.stopPropagation(); }, { capture: true, once: true });
      setTimeout(() => (dragging = false));
    }
    drag = null;
  }
  function onResize() {
    offset = clamp(offset);
  }

  // ------------------------------------------------------------ click, bounce, menus
  let bouncing = $state<string | null>(null);
  let menu = $state<string | null>(null);

  function open(it: Item, e: MouseEvent) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    // Clicking the app you're already in shows its pages, like a dock's window list.
    if (it.active && it.key.startsWith("app:")) {
      menu = menu === it.key ? null : it.key;
      return;
    }
    menu = null;
    if (!it.active && it.key.startsWith("app:") && canMagnify) {
      bouncing = it.key;
      setTimeout(() => (bouncing === it.key ? (bouncing = null) : null), 700);
    }
    navigate(it.href);
  }
  function context(it: Item, e: MouseEvent) {
    if (!it.key.startsWith("app:")) return;
    e.preventDefault();
    menu = menu === it.key ? null : it.key;
  }
  function go(href: string) {
    menu = null;
    navigate(href);
  }
  function onWindowPointer(e: PointerEvent) {
    if (menu && !(e.target as Element).closest?.(".menu, .tile")) menu = null;
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") menu = null;
  }

  async function logout() {
    menu = null;
    await api("POST", "/api/auth/logout").catch(() => undefined);
    session.user = null;
    apps.list = [];
    navigate("/login");
    toast("Signed out");
  }

  // ------------------------------------------------------------ auto-hide
  let peek = $state(false);
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  function show() {
    clearTimeout(hideTimer);
    peek = true;
  }
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => (peek = false), 500);
  }
  const hidden = $derived(layout.dockAutoHide && !peek && !menu);

  let avatarFailed = $state(false); // no Immich profile picture: show the initial instead
  const initial = $derived((session.user?.name ?? "?").trim().slice(0, 1).toUpperCase());
</script>

<svelte:window onpointerdown={onWindowPointer} onkeydown={onKey} onresize={onResize} />

{#snippet glyph(key: string)}
  {#if key === "home"}
    <svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor">{#each [5, 12, 19] as y}{#each [5, 12, 19] as x}<circle cx={x} cy={y} r="2.3" />{/each}{/each}</g></svg>
  {/if}
{/snippet}

{#snippet tile(it: Item, iconSrc: string | null)}
  {@const s = Math.round(size(it.key) * (it.active ? ACTIVE : 1))}
  <div class="slot" data-key={it.key}>
    <a href={it.href} class="tile" class:bounce={bouncing === it.key} aria-label={it.label} aria-current={it.active ? "page" : undefined}
       onclick={(e) => open(it, e)} oncontextmenu={(e) => context(it, e)}>
      {#if it.key.startsWith("app:")}
        <AppIcon name={it.label} src={iconSrc} size={s} />
      {:else if it.key === "store"}
        <img class="sys" src="./store-icon.svg" alt="" style="width:{s}px;height:{s}px;border-radius:{s * 0.24}px" />
      {:else}
        <span class="sys {it.key}" style="width:{s}px;height:{s}px;border-radius:{s * 0.24}px">{@render glyph(it.key)}</span>
      {/if}
      {#if it.key === "store" && updates}<span class="count">{updates}</span>{/if}
    </a>
    {#if menu !== it.key}<span class="label">{it.label}</span>{/if}
    <span class="dot" class:on={it.active}></span>
    {#if menu === it.key}
      {@const a = usable.find((x) => `app:${x.id}` === it.key)}
      {#if a}
        <div class="menu" role="menu">
          <div class="head">{a.name}<small>v{a.version}{a.author ? ` · ${a.author}` : ""}</small></div>
          {#each a.navigation.length ? a.navigation : [{ label: "Open", path: "/" }] as n}
            <button role="menuitem" onclick={() => go(`/apps/${a.id}${n.path === "/" ? "" : n.path}`)}
              class:current={appMatch?.[1] === a.id && path === `/apps/${a.id}${n.path === "/" ? "" : n.path}`}>{n.label}</button>
          {/each}
          <hr />
          <button role="menuitem" onclick={() => go(`/app-settings/${a.id}`)} class:current={path === `/app-settings/${a.id}`}>Settings & data</button>
          {#if session.user?.isAdmin}<button role="menuitem" onclick={() => go(`/store/installed?app=${a.id}`)}>Manage in App Store</button>{/if}
        </div>
      {/if}
    {/if}
  </div>
{/snippet}

{#if layout.dockAutoHide}
  <div class="hotzone" aria-hidden="true" onpointerenter={show}></div>
{/if}

<nav class="dock-wrap" class:hidden aria-label="Dock" onpointerenter={show} onpointerleave={onLeave} onfocusin={show} onfocusout={scheduleHide}>
  <div class="dock" class:dragging bind:this={dockEl} style="transform:translateX({offset}px)" role="toolbar" tabindex="-1"
    onpointermove={(e) => { dragMove(e); onMove(e); }} onpointerdown={dragStart} onpointerup={dragEnd} onpointercancel={dragEnd}
    ondragstart={(e) => e.preventDefault()}>
    {@render tile(items[0]!, null)}
    {#if usable.length}<span class="sep"></span>{/if}
    {#each usable as a (a.id)}
      {@render tile(items.find((i) => i.key === `app:${a.id}`)!, a.iconUrl)}
    {/each}
    <span class="sep"></span>
    {#each items.filter((i) => i.key === "store") as it (it.key)}
      {@render tile(it, null)}
    {/each}
    <div class="slot" data-key="me">
      <button class="tile" class:raised={path === "/settings"} aria-label="Account" aria-haspopup="menu" aria-expanded={menu === "me"} onclick={() => (menu = menu === "me" ? null : "me")}>
        <span class="avatar" style="width:{meSize}px;height:{meSize}px">
          {#if !avatarFailed}<img src={url(`/api/auth/me/avatar?u=${session.user?.id}`)} alt="" draggable="false" onerror={() => (avatarFailed = true)} />{/if}
          {initial}
        </span>
        {#if immichDown}<span class="count bad" title="Immich unreachable">!</span>{/if}
      </button>
      {#if menu !== "me"}<span class="label">{session.user?.name}{#if immichDown} · Immich unreachable{/if}</span>{/if}
      <span class="dot" class:on={path === "/settings"}></span>
      {#if menu === "me"}
        <div class="menu right" role="menu">
          <div class="head">{session.user?.name}<small>{session.user?.email}</small></div>
          <div class="seg" role="group" aria-label="Theme">
            {#each [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]] as [v, l]}
              <button class:on={theme.pref === v} onclick={() => setTheme(v as any)}>{l}</button>
            {/each}
          </div>
          <button role="menuitemcheckbox" aria-checked={layout.dockAutoHide} onclick={() => setDockAutoHide(!layout.dockAutoHide)}>
            Hide dock automatically <span class="check">{layout.dockAutoHide ? "✓" : ""}</span>
          </button>
          {#if layout.canFullscreen}
            <button role="menuitem" onclick={() => { menu = null; toggleFullscreen(); }}>{layout.fullscreen ? "Exit full screen" : "Full screen"}</button>
          {/if}
          <button role="menuitem" onclick={() => go("/settings")} class:current={path === "/settings"}>
            Settings {#if immichDown}<span class="warn">Immich unreachable</span>{/if}
          </button>
          <hr />
          <button role="menuitem" onclick={logout}>Sign out</button>
        </div>
      {/if}
    </div>
  </div>
</nav>

<style>
  .dock-wrap { position: fixed; left: 0; right: 0; bottom: 10px; z-index: 950; display: flex; justify-content: center; pointer-events: none;
    transition: transform .35s cubic-bezier(.3, 1.4, .5, 1), opacity .25s; }
  .dock-wrap.hidden { transform: translateY(calc(100% + 16px)); opacity: 0; }
  .hotzone { position: fixed; left: 0; right: 0; bottom: 0; height: 8px; z-index: 949; }
  .dock { pointer-events: auto; display: flex; align-items: flex-end; gap: 6px; padding: 7px 10px 9px; max-width: calc(100vw - 20px); overflow: visible;
    border-radius: 24px; border: 1px solid color-mix(in srgb, var(--fg) 12%, transparent);
    background: color-mix(in srgb, var(--bg) 62%, transparent); backdrop-filter: blur(22px) saturate(1.7); -webkit-backdrop-filter: blur(22px) saturate(1.7);
    box-shadow: 0 10px 40px rgb(0 0 0 / .18), inset 0 1px 0 rgb(255 255 255 / .25);
    touch-action: none; user-select: none; -webkit-user-select: none; cursor: grab; }
  .dock.dragging, .dock.dragging .tile { cursor: grabbing; }
  .dock.dragging .label { display: none; }
  .slot { position: relative; display: flex; flex-direction: column; align-items: center; }
  .tile { display: block; position: relative; padding: 0; border: 0; background: none; cursor: pointer; border-radius: 14px; line-height: 0;
    transition: transform .12s, translate .25s cubic-bezier(.3, 1.4, .5, 1); -webkit-tap-highlight-color: transparent; }
  /* The current page's icon sits a little higher than the rest. */
  .tile[aria-current="page"], .tile.raised { translate: 0 -6px; }
  .tile:hover { text-decoration: none; }
  .tile:active { transform: scale(.92); }
  .tile:focus-visible { outline: 2px solid var(--primary); outline-offset: 3px; }
  .tile :global(.app-icon), .sys, .avatar { transition: width .12s ease-out, height .12s ease-out, font-size .12s ease-out;
    box-shadow: 0 3px 10px rgb(0 0 0 / .18), inset 0 0 0 1px rgb(255 255 255 / .12); }
  .bounce { animation: bounce .7s cubic-bezier(.3, 0, .4, 1); }
  @keyframes bounce { 0%, 100% { transform: translateY(0); } 30% { transform: translateY(-22px); } 55% { transform: translateY(0); } 72% { transform: translateY(-8px); } }

  .sys { display: grid; place-items: center; color: #fff; }
  .sys svg { width: 52%; height: 52%; }
  /* Night sky: four-point sparkles and a few pinprick stars over a deep blue-black. */
  .sys.home { background:
      url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs><path id='s' fill='white' d='M0-1C.12-.12.12-.12 1 0C.12.12.12.12 0 1C-.12.12-.12.12-1 0C-.12-.12-.12-.12 0-1Z'/></defs><use href='%23s' transform='translate(26 27) scale(8.5)' opacity='1'/><use href='%23s' transform='translate(75 19) scale(4.5)' opacity='0.9'/><use href='%23s' transform='translate(77 73) scale(6.5)' opacity='1'/><use href='%23s' transform='translate(19 79) scale(3.5)' opacity='0.85'/><use href='%23s' transform='translate(57 50) scale(3)' opacity='0.75'/><circle cx='58' cy='11' r='1.3' fill='white' opacity='0.8'/><circle cx='41' cy='69' r='1.1' fill='white' opacity='0.7'/><circle cx='89' cy='45' r='1.3' fill='white' opacity='0.8'/><circle cx='10' cy='50' r='1' fill='white' opacity='0.6'/><circle cx='52' cy='90' r='1.1' fill='white' opacity='0.7'/><circle cx='36' cy='40' r='0.8' fill='white' opacity='0.5'/></svg>") center / 100% 100% no-repeat,
      radial-gradient(ellipse at 30% 20%, rgb(90 110 200 / .35), transparent 65%),
      linear-gradient(160deg, #1a1f3a, #07080f 70%); }
  .avatar { position: relative; overflow: hidden; display: grid; place-items: center; border-radius: 50%; color: #fff; font-weight: 800; font-size: 20px; line-height: 1;
    background: linear-gradient(135deg, var(--primary), color-mix(in srgb, var(--primary) 50%, #e05fd0)); }
  .avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }

  .count { position: absolute; top: -5px; right: -6px; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px; background: #ff3b30; color: #fff;
    font-size: .72rem; font-weight: 800; line-height: 20px; text-align: center; box-shadow: 0 1px 4px rgb(0 0 0 / .3); }
  .dot { width: 4px; height: 4px; margin-top: 3px; border-radius: 50%; background: transparent; }
  .dot.on { background: var(--fg); opacity: .7; }
  .sep { width: 1px; align-self: stretch; margin: 4px 4px 9px; background: color-mix(in srgb, var(--fg) 18%, transparent); }

  .label { position: absolute; bottom: calc(100% + 12px); left: 50%; transform: translate(-50%, 4px); padding: 4px 10px; border-radius: 8px; white-space: nowrap;
    background: color-mix(in srgb, var(--bg) 85%, transparent); backdrop-filter: blur(12px); border: 1px solid var(--border); color: var(--fg);
    font-size: .8rem; font-weight: 600; pointer-events: none; opacity: 0; transition: opacity .12s, transform .12s; box-shadow: 0 4px 14px rgb(0 0 0 / .12); }
  .slot:hover .label, .slot:has(.tile:focus-visible) .label { opacity: 1; transform: translate(-50%, 0); }

  .menu { position: absolute; bottom: calc(100% + 14px); left: 50%; transform: translateX(-50%); min-width: 220px; padding: 6px; border-radius: 14px;
    background: color-mix(in srgb, var(--bg) 88%, transparent); backdrop-filter: blur(20px) saturate(1.6); border: 1px solid var(--border);
    box-shadow: 0 12px 40px rgb(0 0 0 / .22); display: flex; flex-direction: column; gap: 1px; animation: pop .16s ease-out; transform-origin: bottom center; }
  .menu.right { left: auto; right: -10px; transform: none; transform-origin: bottom right; }
  @keyframes pop { from { opacity: 0; scale: .92; } }
  .menu .head { padding: 6px 10px 8px; font-weight: 700; }
  .menu .head small { display: block; font-weight: 500; color: var(--muted); font-size: .78rem; }
  .menu button { all: unset; box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 10px; border-radius: 8px;
    cursor: pointer; font-size: .9rem; color: var(--fg); }
  .menu button:hover, .menu button:focus-visible { background: var(--primary); color: var(--primary-fg); }
  .menu button.current { font-weight: 700; }
  .menu button.current::after { content: "•"; color: inherit; }
  .menu hr { border: 0; border-top: 1px solid var(--border); margin: 4px 6px; width: auto; }
  .check { font-weight: 800; }
  .menu .warn { font-size: .78rem; font-weight: 600; color: var(--danger); }
  .menu button:hover .warn, .menu button:focus-visible .warn { color: inherit; }
  .seg { display: flex; gap: 2px; margin: 2px 4px 6px; padding: 3px; background: var(--surface-2); border-radius: 10px; }
  .menu .seg button { flex: 1; justify-content: center; padding: 4px 8px; font-size: .82rem; border-radius: 7px; }
  .menu .seg button.on { background: var(--bg); color: var(--fg); font-weight: 700; box-shadow: 0 1px 3px rgb(0 0 0 / .15); }

  @media (max-width: 760px) {
    .dock-wrap { bottom: 6px; }
    .dock { gap: 4px; padding: 6px 8px 7px; }
    .label { display: none; }
    .tile[aria-current="page"], .tile.raised { translate: 0 -4px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .dock-wrap, .tile :global(.app-icon), .sys, .avatar { transition: none; }
  }
</style>
