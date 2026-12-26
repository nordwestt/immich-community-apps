# AGENTS.md

Instructions for AI coding agents (and humans) building this app. Read all of it before writing code.

## What this project is

An **Immich Community App (ICA app)**: a static web app (HTML/JS/CSS) plus a JSON manifest,
`public/ica-app.json`. Users install it into Immich Community Apps, a container next to their
[Immich](https://immich.app) photo server. ICA runs the app in a **sandboxed iframe**. The app reaches
Immich, storage and the host UI only through `@immich-community-apps/sdk`.

## Workflow

1. Understand what the user wants the app to do. Ask if it is unclear.
2. Edit `public/ica-app.json`. Give it a unique `id` (lowercase, digits, `-`; **never change it after the
   first release**), a `name` and a `description`, and request **only the permissions the code uses**
   (see the table below).
3. Write the app in `src/`. `src/main.ts` is a working example of every SDK area: replace it.
4. Run `npm run build` (typecheck, Vite build, `ica-app validate`) and fix every error and warning.
5. Run `npm run pack`. It produces `ica-app.zip`, exactly what gets installed.
6. Update `README.md` so it describes this app, not the template.

`npm run build` must pass before you say you are done. You can't open the app outside ICA: `connect()`
waits for the host and fails after a timeout. To try it for real, see "Testing in ICA" below.

## Hard rules: the sandbox enforces these

| Don't | Do instead |
|---|---|
| `fetch`, XHR, WebSocket, EventSource | `ctx.immich.*` / `ctx.immich.request()`. For other https origins, list them in `permissions.network` (users see a warning) |
| Load anything from a CDN (scripts, fonts, CSS, images) | `npm install` it and import it, or put files in `public/` |
| `localStorage`, `sessionStorage`, IndexedDB, cookies | `ctx.storage` (per user, per app, survives updates) |
| Build Immich URLs yourself (`/api/assets/...`) | `ctx.immich.assets.thumbnailUrl(id, "thumbnail" \| "preview" \| "fullsize")` in `<img src>` |
| `alert`, `confirm`, `prompt`, `window.open`, `target="_blank"` | `ctx.ui.toast`, `ctx.ui.confirm`, `ctx.ui.openExternal`, `ctx.ui.openInImmich` |
| Navigate the frame (`location.href = …`, plain `<a href="/x">`) | `ctx.router.navigate("/x")`. **The host kills an app whose frame navigates away** |
| Render a settings form | Declare `settings` in the manifest. The host renders the form; read values with `ctx.settings.get()` |
| Put user data into `innerHTML` | Set it with `textContent`. Photo descriptions, album names and the like are user input |

## The SDK

The full typed API, with a doc comment on every method, is in
`node_modules/@immich-community-apps/sdk/dist/index.d.ts`, and the Immich types are in `immich-types.d.ts`
next to it. Read those files when unsure; don't guess method names. Summary:

```ts
import { defineApp, connect, albumRole, IcaError, type AppContext } from "@immich-community-apps/sdk";
import "@immich-community-apps/sdk/style.css"; // Immich-like, theme-aware styles

// Vanilla: routes get (el, ctx, params); return an optional cleanup function.
defineApp({ routes: { "/": home, "/album/:id": album, "*": notFound } });
// Frameworks (React, Svelte, Vue…): const ctx = await connect(); then render as usual.

ctx.immich.search.smart({ query, size?, page? })        // CLIP search → { items, total, nextPage }   asset.read
ctx.immich.search.metadata({ city?, isFavorite?, takenAfter?, … })                            // asset.read
ctx.immich.search.places("Rome")                        // [{ name, latitude, longitude, … }]           asset.read
ctx.immich.assets.get(id)                                                                   // asset.read
ctx.immich.assets.thumbnailUrl(id, size?)               // sync string for <img src>             asset.view
ctx.immich.assets.update(id, { dateTimeOriginal?, latitude?, longitude?, description?, … })   // asset.update
ctx.immich.assets.updateMany(ids, { …same, dateTimeRelative? })                             // asset.update
ctx.immich.albums.list() / get(id)                                                          // album.read
ctx.immich.albums.create({ albumName, description?, assetIds? })                            // album.create
ctx.immich.albums.addAssets(id, ids) / removeAssets(id, ids)                                // albumAsset.create / .delete
ctx.immich.albums.update(id, { albumName?, description?, albumThumbnailAssetId? })          // album.update
ctx.immich.albums.assets(id, { page?, size?, order? })                                      // asset.read
ctx.immich.people.list()                                                                    // person.read
ctx.immich.users.me(); ctx.immich.server.version()
ctx.immich.request<T>(method, "/path-relative-to-/api", { query?, body? })   // any other endpoint

await ctx.storage.set(key, jsonValue); await ctx.storage.get<T>(key); ctx.storage.delete/keys(prefix)/clear/usage
ctx.settings.get<T>(); ctx.settings.onChange(cb)
ctx.ui.toast(msg, { type: "success" | "error" | "info" }); await ctx.ui.confirm({ title, message?, danger? })
ctx.ui.setTitle(t); await ctx.ui.openExternal(url); await ctx.ui.openInImmich("asset" | "album" | "person", id)
ctx.router.path; ctx.router.navigate(path, { replace? }); ctx.router.onChange(cb)
ctx.user // { id, name, email, isAdmin }    ctx.app // { id, name, version }    ctx.host // { immichVersion, … }
albumRole(album, ctx.user.id) // "owner" | "editor" | "viewer" | null: check before showing edit controls
```

- Every call can throw `IcaError` with a `code`: `permission_denied`, `not_found`, `immich_error`,
  `quota_exceeded`, …. Catch errors and show a readable message (`ctx.ui.toast(e.message, { type: "error" })`
  or inline text). Smart search fails with "Smart search is not enabled" when the admin turned off machine
  learning. Say so to the user.
- Immich endpoints not wrapped above: prefer those marked **Stable** in Immich's OpenAPI spec, and avoid
  `Internal` ones such as `/timeline/*`. Don't add `@immich/sdk` as a runtime dependency: it is AGPL-3.0.
- Search and album results are paginated. Use `page`/`nextPage` instead of loading a whole library.
- Only a photo's owner can change it, and search results include partners' photos: filter on
  `asset.ownerId === ctx.user.id` before `assets.update`/`updateMany`. A location can't be cleared once set, so let the
  user undo before you send it.
- Thumbnails can 404 for a few seconds right after an upload. Show a placeholder.
- Styling: use the CSS classes from `style.css` (`ica-page`, `ica-row`, `ica-btn` + `primary`/`danger`,
  `ica-input`, `ica-select`, `ica-card`, `ica-grid`, `ica-tile`, `ica-muted`, `ica-empty`, `ica-error`, `ica-spinner`) and the theme variables (`--ica-primary`,
  `--ica-bg`, `--ica-fg`, …) so the app follows Immich's light and dark themes.

## Manifest (`public/ica-app.json`)

Required fields: `id`, `name`, `version` (semver; must equal the git release tag), and `engines.ica` (`^1.0.0`).
Recommended: `engines.immich` (e.g. `>=3.0.0 <5.0.0`), `description`, `author`, `license`, `icon` (a square SVG or PNG in `public/`,
at most 48 KiB, or the App Store can't show it before install).
Optional: `navigation` (up to 10 `{label, path}` sidebar entries) and `settings` (`key`, `type`
`string|number|boolean|select`, `label`, `default`, `options`, `min`/`max`, `scope` `user|global`).
The `$schema` line gives editor completion. `ica-app validate` is the source of truth.

| Permission | Allows |
|---|---|
| `asset.read` | search, asset details, EXIF, `albums.assets()` |
| `asset.view` | thumbnails and previews (`thumbnailUrl`) |
| `asset.update` | change dates, locations, descriptions, favorites, ratings |
| `album.read`, `album.create`, `album.update` | list/get, create, rename/describe/set cover |
| `albumAsset.create`, `albumAsset.delete` | add photos to / remove photos from albums |
| `person.read`, `face.read`, `tag.read`, `memory.read`, `map.read`, `asset.statistics` | people, faces, tags, memories, map markers, stats |

Apps may not request `all` or anything touching credentials, sessions, server config or user accounts.
Every permission appears on the user's install screen, and an update that adds one makes every user approve
the app again. Ask for as few as possible.

## Testing in ICA

Optional, but do it before a release. In a clone of
[immich-community-apps](https://github.com/nordwestt/immich-community-apps), run ICA with
`ICA_DEV_MODE=true` next to a real Immich, or the bundled mock: `PORT=2283 node dev/mock-immich/server.ts`,
then log in as `admin@example.com` / `admin`. Run `npm run dev` here, then in ICA choose **App Store → Developer: register a dev
server** → `http://localhost:5173`. Dev mode relaxes the network sandbox, so also upload the `ica-app.zip`
from `npm run pack` (**App Store → Upload .zip**). A stray `fetch()` or CDN font only fails there.

## Releasing and getting listed

1. Bump `version` in `public/ica-app.json` and commit.
2. `git tag v<version> && git push --tags`. `.github/workflows/release.yml` builds the app and attaches
   `ica-app.zip` to a GitHub release.
3. Add the **`immich-community-app`** topic to the GitHub repository (once):
   `gh repo edit --add-topic immich-community-app`. Within a day, the app appears in every ICA's
   **App Store** under *Community apps*. It is listed only if the latest release's `ica-app.zip` passes
   validation.
