import { defineApp, type AppContext } from "@immich-community-apps/sdk";
import "@immich-community-apps/sdk/style.css";

async function home(el: HTMLElement, ctx: AppContext) {
  const { greeting } = ctx.settings.get<{ greeting: string }>();
  const visits = ((await ctx.storage.get<number>("visits")) ?? 0) + 1;
  await ctx.storage.set("visits", visits);

  el.innerHTML = `
    <div class="ica-page">
      <h1></h1>
      <p class="ica-muted">You have opened this app <b>${visits}</b> time(s). This counter lives in the app's private storage.</p>
      <h2>Your albums</h2>
      <div class="ica-grid" id="albums"><div class="ica-spinner"></div></div>
    </div>`;
  el.querySelector("h1")!.textContent = `${greeting}, ${ctx.user.name}!`;

  const grid = el.querySelector<HTMLElement>("#albums")!;
  try {
    const albums = await ctx.immich.albums.list();
    grid.replaceChildren(...albums.map((a) => {
      const card = document.createElement("div");
      card.className = "ica-card";
      if (a.albumThumbnailAssetId) {
        const img = new Image();
        img.src = ctx.immich.assets.thumbnailUrl(a.albumThumbnailAssetId);
        img.style.cssText = "width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px";
        card.append(img);
      }
      card.append(Object.assign(document.createElement("div"), { textContent: `${a.albumName} (${a.assetCount})` }));
      return card;
    }));
    if (!albums.length) grid.textContent = "No albums yet.";
  } catch (e) {
    grid.textContent = (e as Error).message;
  }
}

function about(el: HTMLElement, ctx: AppContext) {
  el.innerHTML = `<div class="ica-page"><h1>About</h1><p></p><button class="ica-btn primary">Say hi</button></div>`;
  el.querySelector("p")!.textContent = `${ctx.app.name} v${ctx.app.version} on Immich ${ctx.host.immichVersion ?? "?"}.`;
  el.querySelector("button")!.onclick = () => ctx.ui.toast("Hi from the app!", { type: "success" });
}

defineApp({ routes: { "/": home, "/about": about } });
