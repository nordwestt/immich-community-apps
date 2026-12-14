import { defineApp, IcaError, type AppContext, type Asset, type Album } from "@immich-community-apps/sdk";
import "@immich-community-apps/sdk/style.css";
import "./app.css";

interface HistoryEntry { query: string; total: number; at: number }
type Settings = { pageSize: number; tileSize: "small" | "medium" | "large"; historyLimit: number };

const TILE = { small: "120px", medium: "180px", large: "260px" };

/** Tiny DOM helper: h("div", { class: "x", onclick }, child, "text") */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...children: (Node | string | null | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== "list") (el as any)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== false) el.append(c);
  return el;
}

function describeError(e: unknown): string {
  if (e instanceof IcaError) {
    if (e.status === 400 && /smart search/i.test(e.message)) return "Smart search is disabled on this Immich server (Administration → Settings → Machine Learning).";
    if (e.code === "permission_denied") return `Permission denied: ${e.message}`;
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

async function addToHistory(ctx: AppContext, query: string, total: number) {
  const { historyLimit } = ctx.settings.get<Settings>();
  if (!historyLimit) return;
  const history = ((await ctx.storage.get<HistoryEntry[]>("history")) ?? []).filter((e) => e.query.toLowerCase() !== query.toLowerCase());
  history.unshift({ query, total, at: Date.now() });
  await ctx.storage.set("history", history.slice(0, historyLimit));
}

// --------------------------------------------------------------------------- search page

function searchPage(root: HTMLElement, ctx: AppContext) {
  let query = "";
  let results: Asset[] = [];
  let total = 0;
  let nextPage: string | null = null;
  let loading = false;
  let error: string | null = null;
  let lastClicked = -1;
  const selected = new Set<string>();
  let albums: Album[] | null = null;
  let disposed = false;

  const input = h("input", { class: "ica-input search", type: "search", placeholder: "Describe the photos, e.g. “cat in a box” or “people sleeping on a sofa”", autofocus: true });
  const form = h("form", { class: "ica-row searchbar", onsubmit: (e: Event) => { e.preventDefault(); void search(input.value); } },
    input, h("button", { class: "ica-btn primary", type: "submit" }, "Search"));
  const status = h("div", { class: "ica-row status" });
  const grid = h("div", { class: "ica-grid" });
  const more = h("div", { class: "more" });
  const bar = h("div", { class: "actionbar" });
  root.append(h("div", { class: "ica-page" },
    h("h1", {}, "Album Wizard"),
    h("p", { class: "ica-muted intro" }, "Search your library in plain language, pick the photos you like and turn them into an album."),
    form, status, grid, more), bar);

  const applyTileSize = () => root.style.setProperty("--ica-grid-min", TILE[ctx.settings.get<Settings>().tileSize] ?? TILE.medium);
  applyTileSize();
  const offSettings = ctx.settings.onChange(applyTileSize);

  async function search(q: string, append = false) {
    q = q.trim();
    if (!q || loading) return;
    loading = true;
    error = null;
    if (!append) {
      query = q;
      results = [];
      selected.clear();
      lastClicked = -1;
      nextPage = null;
      grid.replaceChildren();
    }
    render();
    try {
      const { pageSize } = ctx.settings.get<Settings>();
      const page = append && nextPage ? Number(nextPage) : 1;
      const r = await ctx.immich.search.smart({ query: q, size: pageSize, page });
      if (disposed) return;
      results = append ? [...results, ...r.items] : r.items;
      total = r.total;
      nextPage = r.nextPage;
      for (const [i, a] of r.items.entries()) grid.append(tile(a, results.length - r.items.length + i));
      if (!append) {
        void addToHistory(ctx, q, r.total);
        void ctx.storage.set("last", q);
      }
    } catch (e) {
      error = describeError(e);
    } finally {
      loading = false;
      render();
    }
  }

  function tile(a: Asset, index: number) {
    const label = (a.exifInfo?.description as string) || a.originalFileName;
    const t = h("button", { class: "ica-tile", type: "button", title: label, "aria-pressed": "false", "data-id": a.id },
      h("img", { src: ctx.immich.assets.thumbnailUrl(a.id, "thumbnail"), alt: label, loading: "lazy", decoding: "async" }),
      h("span", { class: "check" }, "✓"));
    t.addEventListener("click", (e) => {
      if ((e as MouseEvent).shiftKey && lastClicked >= 0) {
        const [from, to] = [Math.min(lastClicked, index), Math.max(lastClicked, index)];
        const on = !selected.has(a.id);
        for (const r of results.slice(from, to + 1)) on ? selected.add(r.id) : selected.delete(r.id);
      } else if (selected.has(a.id)) selected.delete(a.id);
      else selected.add(a.id);
      lastClicked = index;
      syncTiles();
      renderBar();
    });
    return t;
  }

  function syncTiles() {
    for (const el of grid.children) {
      const id = (el as HTMLElement).dataset.id!;
      el.setAttribute("aria-pressed", String(selected.has(id)));
    }
  }

  function render() {
    status.replaceChildren();
    if (loading && !results.length) status.append(h("div", { class: "ica-spinner" }), h("span", { class: "ica-muted" }, `Searching for “${query}”…`));
    else if (error) status.append(h("div", { class: "ica-error inline" }, error));
    else if (query && !results.length) status.append(h("span", { class: "ica-muted" }, `No photos match “${query}”.`));
    else if (results.length) {
      status.append(
        h("span", {}, h("b", {}, String(results.length)), ` of ${total || results.length} matches for “${query}”`),
        h("span", { class: "grow" }),
        h("button", { class: "ica-btn", onclick: () => { results.forEach((r) => selected.add(r.id)); syncTiles(); renderBar(); } }, "Select all"),
        h("button", { class: "ica-btn", disabled: !selected.size, onclick: () => { selected.clear(); syncTiles(); renderBar(); } }, "Clear selection"),
      );
    }
    more.replaceChildren();
    if (nextPage && results.length) more.append(h("button", { class: "ica-btn", disabled: loading, onclick: () => void search(query, true) }, loading ? "Loading…" : "Load more"));
    renderBar();
  }

  function renderBar() {
    bar.classList.toggle("open", selected.size > 0);
    if (!selected.size) return bar.replaceChildren();
    const defaultName = query ? query.charAt(0).toUpperCase() + query.slice(1) : "New album";
    const name = h("input", { class: "ica-input", value: bar.querySelector<HTMLInputElement>("input.name")?.value || defaultName, "aria-label": "Album name" });
    name.classList.add("name");
    const existing = h("select", { class: "ica-select", "aria-label": "Existing album" }, h("option", { value: "" }, albums ? "Add to existing album…" : "Loading albums…"));
    for (const a of albums ?? []) existing.append(h("option", { value: a.id }, `${a.albumName} (${a.assetCount})`));
    if (!albums) void loadAlbums();
    const ids = () => [...selected];
    bar.replaceChildren(h("div", { class: "ica-row inner" },
      h("b", {}, `${selected.size} selected`),
      h("span", { class: "grow" }),
      name,
      h("button", { class: "ica-btn primary", onclick: () => void createAlbum(name.value.trim() || defaultName, ids()) }, "Create album"),
      h("span", { class: "ica-muted" }, "or"),
      existing,
      h("button", { class: "ica-btn", onclick: () => existing.value && void addToAlbum(existing.value, ids()) }, "Add"),
    ));
  }

  async function loadAlbums() {
    try {
      albums = (await ctx.immich.albums.list()).sort((a, b) => a.albumName.localeCompare(b.albumName));
    } catch {
      albums = [];
    }
    if (!disposed) renderBar();
  }

  async function createAlbum(albumName: string, assetIds: string[]) {
    try {
      const album = await ctx.immich.albums.create({ albumName, description: `Created with Album Wizard from the search “${query}”`, assetIds });
      albums = null;
      selected.clear();
      syncTiles();
      renderBar();
      ctx.ui.toast(`Created “${album.albumName}” with ${assetIds.length} photo${assetIds.length === 1 ? "" : "s"}`, { type: "success" });
      if (ctx.host.immichPublicUrl && (await ctx.ui.confirm({ title: "Album created", message: `Open “${album.albumName}” in Immich?`, confirmText: "Open in Immich", cancelText: "Stay here" }))) {
        await ctx.ui.openInImmich("album", album.id);
      }
    } catch (e) {
      ctx.ui.toast(describeError(e), { type: "error" });
    }
  }

  async function addToAlbum(albumId: string, assetIds: string[]) {
    try {
      const res = await ctx.immich.albums.addAssets(albumId, assetIds);
      const added = res.filter((r) => r.success).length;
      const dupes = res.filter((r) => !r.success && r.error === "duplicate").length;
      const name = albums?.find((a) => a.id === albumId)?.albumName ?? "album";
      albums = null;
      selected.clear();
      syncTiles();
      renderBar();
      ctx.ui.toast(`Added ${added} to “${name}”${dupes ? ` (${dupes} already there)` : ""}`, { type: "success" });
    } catch (e) {
      ctx.ui.toast(describeError(e), { type: "error" });
    }
  }

  // Restore the last (or a requested) search.
  void ctx.storage.get<string>("last").then((q) => {
    if (q && !disposed) {
      input.value = q;
      void search(q);
    }
  });

  return () => {
    disposed = true;
    offSettings();
    bar.remove();
  };
}

// --------------------------------------------------------------------------- history page

async function historyPage(root: HTMLElement, ctx: AppContext) {
  const page = h("div", { class: "ica-page" }, h("h1", {}, "Recent searches"));
  root.append(page);
  const history = (await ctx.storage.get<HistoryEntry[]>("history")) ?? [];
  if (!history.length) {
    page.append(h("p", { class: "ica-muted" }, "Nothing yet. Your searches will show up here."));
    return;
  }
  const list = h("div", { class: "history" });
  for (const e of history) {
    list.append(h("div", { class: "ica-card ica-row" },
      h("div", { class: "grow" }, h("b", {}, e.query), h("div", { class: "ica-muted small" }, `${e.total} matches · ${new Date(e.at).toLocaleString()}`)),
      h("button", { class: "ica-btn primary", onclick: async () => { await ctx.storage.set("last", e.query); ctx.router.navigate("/"); } }, "Search again")));
  }
  page.append(list, h("p", {}, h("button", {
    class: "ica-btn danger",
    onclick: async () => {
      if (await ctx.ui.confirm({ title: "Clear search history?", confirmText: "Clear", danger: true })) {
        await ctx.storage.delete("history");
        ctx.ui.toast("History cleared");
        ctx.router.navigate("/history", { replace: true });
        root.replaceChildren();
        void historyPage(root, ctx);
      }
    },
  }, "Clear history")));
}

defineApp({
  routes: {
    "/": searchPage,
    "/history": historyPage,
  },
});
