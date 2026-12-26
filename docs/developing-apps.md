# Building Immich Community Apps

An app is a normal static web app (HTML, JS and CSS, built with any framework) plus an
`ica-app.json` manifest. ICA serves it inside a sandbox next to the user's Immich. You talk to Immich,
storage and the host UI through `@immich-community-apps/sdk`.

- [Quick start](#quick-start)
- [Building with a coding agent](#building-with-a-coding-agent)
- [How apps run](#how-apps-run): read this first, it explains the constraints
- [Manifest reference](#manifest-reference)
- [SDK reference](#sdk-reference)
- [Local development](#local-development)
- [Publishing](#publishing) and [getting listed](#getting-listed)
- [Compatibility and versioning](#compatibility-and-versioning)
- [Checklist and FAQ](#checklist-and-faq)

## Quick start

```bash
npx @immich-community-apps/sdk init my-app   # copies the app template and sets the app's id and name
cd my-app && npm install
npm run dev                                  # http://localhost:5173
```

Edit `public/ica-app.json`: pick a unique `id`, a `name`, and the Immich `permissions` you need.
Then write your app:

```ts
import { defineApp } from "@immich-community-apps/sdk";
import "@immich-community-apps/sdk/style.css";

defineApp({
  routes: {
    "/": async (el, ctx) => {
      const { items } = await ctx.immich.search.smart({ query: "sunset at the beach", size: 30 });
      for (const a of items) {
        const img = new Image();
        img.src = ctx.immich.assets.thumbnailUrl(a.id);
        el.append(img);
      }
    },
  },
});
```

Using React, Svelte, Vue or another framework? Call `connect()` instead and render however you like:

```ts
import { connect } from "@immich-community-apps/sdk";
const ctx = await connect();
createRoot(document.getElementById("app")!).render(<App ctx={ctx} />);
```

> **TypeScript version for framework apps.** The SDK is built with TypeScript 7, but some framework
> checkers don't support it yet; `svelte-check`, for one, fails on TypeScript 7. If you use one of those,
> add `"typescript": "^6.0.0"` to your app's dev dependencies. The SDK's published types work with
> TypeScript 6. ICA's own Svelte shell (`packages/web`) does the same.

## Building with a coding agent

Every project created by `init` has an `AGENTS.md` (and a `CLAUDE.md` that points to it). It gives an agent
everything it needs: the sandbox rules, the SDK API with the permission each call needs, the manifest, and the
check it must pass (`npm run build`). So the whole workflow is:

```bash
npx @immich-community-apps/sdk init trip-recap && cd trip-recap && npm install
claude   # or codex, cursor, …
```

> Build an app that lets me pick a date range and a city, finds the photos taken there with metadata
> search, shows them as a grid, and creates an album from the ones I select.

Things that help:

- **Say what data the app uses** (albums, people, places, search). The agent then requests only those permissions.
- **Ask for `npm run pack` at the end** and upload the zip to ICA (**App Store → Upload .zip**) to try the real
  thing. Agents can't run the app themselves: it only works inside ICA.
- **Keep `AGENTS.md` in the project.** It is the agent's memory of the rules when you come back to add features.

## How apps run

Your bundle is served from `/app-frame/<id>@<version>/` inside an `<iframe>`. The iframe is
sandboxed by **both** the iframe attribute and a `Content-Security-Policy` response header, so:

| You can | You cannot (use instead) |
|---|---|
| Run any JS/CSS from your bundle (ES modules, WASM, workers) | Load scripts or styles from CDNs: bundle them |
| Use the DOM, canvas, forms, `<img>`/`<video>` from your bundle, `blob:` and `data:` URLs | `fetch`/XHR/WebSocket: use `ctx.immich.request()`, or declare `permissions.network` |
| Store data with `ctx.storage` | `localStorage`, `sessionStorage`, IndexedDB, cookies (the frame has an opaque origin) |
| Show images with `ctx.immich.assets.thumbnailUrl(id)` | Hotlink Immich URLs directly (no credentials in the frame) |
| Show toasts, confirms and external links via `ctx.ui` | `alert()`/`confirm()`, `window.open`, `target=_blank` links (popups are blocked) |
| Route within your app via `ctx.router` | Navigate the frame to another page. **The host kills an app whose frame navigates away.** |

The frame fills the window above the ICA dock. Users can set the dock to hide automatically (and put the
whole browser in full screen) from the shell, so your app may get anything from a narrow phone screen to
the full display; with auto-hide on, the dock briefly overlaps the bottom of the frame while it's shown. Use a fluid layout and don't assume a fixed width. Apps don't need to do anything to support this.

Why so strict? Users install apps from arbitrary repositories. The sandbox makes sure an app can only do
what the user approved: it never sees Immich credentials, other apps' data or the ICA session, and it
cannot quietly send photos elsewhere. Details: [research/sandbox.md](research/sandbox.md).

Every Immich call is made with an **Immich API key that has only the permissions in your manifest**,
created for each user who approves your app. Immich itself rejects anything outside that scope with a
403 (`IcaError.code === "permission_denied"`).

## Manifest reference

`ica-app.json` must be at the root of your built bundle (put it in Vite's `public/` folder). The JSON
Schema in [`packages/manifest/ica-app.schema.json`](../packages/manifest/ica-app.schema.json) gives
editors autocompletion: add a `"$schema"` line pointing at it.

| Field | Required | Notes |
|---|---|---|
| `id` | ✔ | `a-z`, `0-9` and `-`, 1–48 characters. Never change it: it keys storage, grants and updates. |
| `name` | ✔ | Up to 60 characters. |
| `version` | ✔ | Semver. Must equal your release tag (`v1.2.3` or `1.2.3`). |
| `engines.ica` | ✔ | Host API range. Use `^1.0.0`. |
| `engines.immich` | recommended | Immich range you tested, e.g. `>=3.0.0 <5.0.0`. Out-of-range apps are flagged and blocked for non-admins. |
| `permissions.immich` | | Immich API key permissions (`asset.read`, `album.create`, …). See below. |
| `permissions.network` | | Extra https origins (`https://tile.openstreetmap.org`, `https://*.example.com`). Users see a warning. Avoid if you can. |
| `description`, `author`, `license`, `homepage`, `repository` | | Shown in the store. |
| `icon` | | Relative path in the bundle (SVG or PNG, square). |
| `entry` | | Default `index.html`. |
| `navigation` | | Up to 10 `{label, path}` sidebar entries for your in-app routes. |
| `settings` | | Settings the host renders a form for. Fields: `key`, `type` (`string` \| `number` \| `boolean` \| `select`), `label`, `description`, `default`, `min`/`max`, `options`, `scope` (`user` or `global`, admin-only). |

### Choosing permissions

Request the minimum. Common ones:

| Permission | Lets you |
|---|---|
| `asset.read` | Search (smart and metadata), read asset details and EXIF |
| `asset.view` | Thumbnails via `thumbnailUrl()` |
| `asset.update` | Change dates, locations, descriptions, favorites and ratings |
| `album.read` / `album.create` / `albumAsset.create` | List albums, create albums, add photos |
| `album.update` / `albumAsset.delete` | Rename, describe or set an album's cover; remove photos from an album (they stay in the library) |
| `person.read`, `face.read` | People and faces |
| `asset.statistics`, `map.read`, `tag.read`, `memory.read` | Stats, map markers, tags, memories |

Apps may **not** request `all`, or any permission touching credentials, sessions, server configuration
or user accounts (`apiKey.*`, `session.*`, `auth.*`, `systemConfig.update`, `adminUser.create`/`update`/`delete`, …).
`ica-app validate` tells you if you do. If an update adds permissions, every user has to approve the app
again before it opens.

## SDK reference

`defineApp(def)` / `connect()` give you an `AppContext`:

### `ctx.immich`

```ts
ctx.immich.request<T>(method, path, { query?, body? })  // any Immich endpoint, path relative to /api
ctx.immich.search.smart({ query, size?, page?, personIds?, takenAfter?, ... })   // CLIP search → { items, total, nextPage }
ctx.immich.search.metadata({ city?, isFavorite?, withExif?, withPeople?, ... })
ctx.immich.search.places("Rome")                                                  // Immich's place database → [{ name, latitude, longitude, admin1name }]
ctx.immich.assets.get(id)
ctx.immich.assets.thumbnailUrl(id, "thumbnail" | "preview" | "fullsize")         // sync; use in <img src>
ctx.immich.assets.update(id, { dateTimeOriginal?, latitude?, longitude?, description?, isFavorite?, rating? })
ctx.immich.assets.updateMany(ids, { ...same fields, dateTimeRelative?, timeZone? })   // same values for many photos
ctx.immich.albums.list() / get(id) / create({ albumName, assetIds? }) / addAssets(albumId, ids)
ctx.immich.albums.update(albumId, { albumName?, description?, albumThumbnailAssetId? })   // rename, describe, set cover
ctx.immich.albums.removeAssets(albumId, ids)                                     // photos stay in the library
ctx.immich.albums.assets(albumId, { page?, size?, order? })                      // one page of photos → { items, total, nextPage }
ctx.immich.people.list()
ctx.immich.users.me()
ctx.immich.server.version()
```

Before showing edit controls on a shared album, check the user's role with `albumRole(album, ctx.user.id)`
(imported from the SDK). It returns `"owner"`, `"editor"`, `"viewer"` or `null`. Owners and editors can add and
remove photos; only owners can rename, describe or change the cover.

**Changing photo metadata** (`asset.update`). Things to know before you write:

- Search results include photos that partners share with the user, and only a photo's owner may change it.
  `updateMany` fails as a whole if one photo isn't theirs, so filter on `asset.ownerId === ctx.user.id` first.
- **A location can't be cleared.** Immich accepts new coordinates but not `null`, so an app can't undo setting one.
  Offer Undo *before* you send the change.
- A photo without a date in its file still has one in Immich: the file's own date. Nothing marks it as a guess.
- Place names (`exifInfo.city`…) and the timeline date follow a few seconds later, from a background job.
- The helpers use `PATCH` on Immich 4 and `PUT` on Immich 3. If you use `request()` instead, you have to do that yourself.

The helpers wrap endpoints Immich marks **Stable**. For everything else use `request()`, and prefer
Stable endpoints (see the `x-immich-state` field in Immich's OpenAPI spec). Errors are `IcaError` with
`code` (`permission_denied`, `not_found`, `immich_error`, `consent_required`, …), `status` and `details`.

Want complete Immich types? Add `@immich/sdk` as a dev dependency and `import type` from it. It is AGPL-3.0,
so check the licensing implications before bundling its runtime code.

### `ctx.storage`: per-user, per-app key-value store

```ts
await ctx.storage.set("settings", { query: "cats in boxes" });  // any JSON value
const s = await ctx.storage.get<{ query: string }>("settings"); // undefined if missing
await ctx.storage.delete("settings");
await ctx.storage.keys("history:");                           // keys with a prefix
await ctx.storage.clear();
await ctx.storage.usage();                                    // { bytes, keys, quotaBytes }
```

- Data is isolated per app **and** per Immich user, and survives restarts and updates.
- Uninstalling the app deletes it.
- Default limits: 5 MB per app per user, 512 KB per value, 10,000 keys. Admins can change these.
  `quota_exceeded` errors tell you when you hit one.
- Store IDs, not photos.

### `ctx.settings`

`ctx.settings.get()` returns the values of the settings declared in your manifest, with defaults applied
and user values overriding global ones. `onChange(cb)` notifies you when they change. Users edit them on
the host's *Settings & data* page; your app never renders a settings form.

### `ctx.ui`

```ts
ctx.ui.toast("Album created", { type: "success" });
if (await ctx.ui.confirm({ title: "Delete history?", danger: true })) { ... }
ctx.ui.setTitle("Results for cats");
await ctx.ui.openExternal("https://example.com/help");   // asks the user first
await ctx.ui.openInImmich("album", albumId);             // opens Immich's web UI (if the admin configured its URL)
```

Dialogs and toasts are drawn by the host, outside your frame, and are labelled with your app's name.

### `ctx.router`

`ctx.router.path`, `navigate(path, { replace })` and `onChange(cb)`. Your in-app path is mirrored into
the host URL (`/apps/<id>/<path>`), so deep links and the back button work. Query strings are part of the path
(`/search?q=cats`); route patterns match the part before `?`. With `defineApp({ routes })`
this is handled for you: routes support `:params` and a `"*"` fallback.

### `ctx.theme`, `ctx.user`, `ctx.app`, `ctx.host`

- **Theme:** light/dark plus CSS tokens (`--ica-primary`, `--ica-bg`, `--ica-fg`, …), applied to `:root`
  automatically.
- **Styles:** `@immich-community-apps/sdk/style.css` gives you Immich-like defaults (`.ica-btn`, `.ica-input`,
  `.ica-card`, `.ica-grid`, `.ica-tile`, …) that follow the theme.
- **`ctx.user`:** `{ id, name, email, isAdmin }`.
- **`ctx.host`:** `{ immichVersion, icaVersion, … }`.

## Local development

1. Run ICA with dev mode on, next to Immich or the bundled mock:
   ```bash
   # in the ICA repository
   PORT=2283 node dev/mock-immich/server.ts          # fake Immich (admin@example.com / admin), or use a real one
   # MOCK_SMART_SEARCH=keyword ...                    # smart search returns only keyword matches, to test "no results"
   IMMICH_URL=http://localhost:2283 ICA_DEV_MODE=true pnpm --filter @ica/server dev
   ```
2. In your app, run `npm run dev`. The template's Vite config enables CORS, which ICA needs to read
   `ica-app.json`.
3. In ICA, go to **App Store → Developer: register a dev server**, enter `http://localhost:5173`, and click Register.
   Your app opens with hot reload.

Dev apps run **without the production network CSP**, because Vite needs a websocket. So test the real
thing before releasing: `npm run pack`, then upload the zip (**App Store → Upload .zip**). Mistakes such as
a stray `fetch()` or a CDN font only show up there.

## Publishing

1. Bump `version` in `public/ica-app.json`.
2. `git tag v1.2.3 && git push --tags`.
3. The template's GitHub Action builds, checks that the tag matches the manifest, runs `ica-app pack`, and
   attaches **`ica-app.zip`** to the GitHub release.

Users paste your repository URL into ICA, which installs the highest-semver release that has that asset.
Prereleases are skipped unless the admin allows them. Updates are offered when you publish a higher
version; ICA never auto-updates.

### Getting listed

ICA's **App Store** shows every app in the public registry ([`registry/`](../registry/)), which is rebuilt
nightly from GitHub. To be listed:

1. Publish a release as above.
2. Add the **`immich-community-app`** topic to your repository: `gh repo edit --add-topic immich-community-app`,
   or *About → ⚙ → Topics* on GitHub. The template's release workflow warns you if the topic is missing.

The repo must be public and not a fork or archived. Its newest stable release must have an `ica-app.zip` whose
`ica-app.json` passes `ica-app validate` and matches the release tag. The listing shows your stars, the total
downloads of `ica-app.zip`, the dates of your first and latest releases, and the permissions you request. Your
manifest's `icon` is shown too, if it is an SVG, PNG, WebP or JPEG of at most 48 KiB; keep it small.

New apps are listed under **Community apps: not reviewed**. To be listed as **Recommended**, open a pull
request adding your repository to `registry/curated.json`. A maintainer reviews the code and the permissions
first.

## Compatibility and versioning

- **Immich** ships breaking majors (v3 in July 2026, v4 is in RC). Keep `engines.immich` honest and test
  against new RCs. The SDK helpers only wrap Stable endpoints.
- **Host API** (`engines.ica`): the SDK and bridge protocol follow semver. `^1.0.0` keeps working on every
  1.x host.
- **App-to-app dependencies** are not supported. Bundle what you need.

## Checklist and FAQ

- [ ] `npm run build` passes `ica-app validate`.
- [ ] Only the permissions you use are requested.
- [ ] The app works from the uploaded zip, not just in dev mode.
- [ ] Errors from Immich (`permission_denied`, smart search disabled, …) are shown to the user.
- [ ] No external fonts, scripts or images (bundle them).

**Smart search returns "Smart search is not enabled".** The Immich admin disabled machine learning. Show a
helpful message.

**Thumbnails 404 right after upload.** Immich generates thumbnails asynchronously. Retry or show a placeholder.

**Can my app run code on the server?** Not yet. Backend-capable apps (sandboxed WASM) are on the roadmap;
see [proposal §11](proposal.md#11-future-extensions).
