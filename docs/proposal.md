# Immich Community Apps (ICA): technical proposal

_Status: draft v1, 2026-12-14. Target: Immich v3.x (v4.0 is in RC)._
Background research: [research/immich-api.md](research/immich-api.md), [research/sandbox.md](research/sandbox.md),
[research/prior-art.md](research/prior-art.md). Decisions with trade-offs: [decisions.md](decisions.md).

## 1. Summary

ICA is **one extra container** next to Immich. It serves a web UI where people:

- sign in with their Immich account;
- browse, install, update and remove **apps** (community UI extensions) from GitHub;
- open installed apps in one shared interface.

An app is a **static web bundle** (HTML, JS, CSS) plus a JSON manifest, published as a GitHub
release asset. ICA runs each app in an **opaque-origin sandboxed iframe** that has no network access
of its own. Everything an app does goes through a small **SDK**, which talks to the host over
`postMessage`. The host checks every call against what the user granted the app.

Access to Immich uses Immich's own **scoped API keys**:

- When a user authorizes an app, ICA creates an Immich API key for that user and app.
- The key carries exactly the permissions in the app's manifest.
- **Immich itself enforces the scope.**
- Users can see the key, and revoke it, in Immich's own settings.

ICA needs no Immich fork, no internal endpoints and no Immich frontend code.

```
 Browser                                   ICA container (Node 24)                 Immich
┌──────────────────────────────────────┐  ┌───────────────────────────────┐   ┌─────────────┐
│ ICA shell (Svelte, trusted)          │  │ Hono HTTP server              │   │ immich-     │
│  ├─ nav, store, settings, dialogs    │  │  ├─ /api/*   shell API        │   │ server:2283 │
│  └─ <iframe sandbox> app  ◄─ port ─► │──┤  ├─ /api/apps/:id/immich/* ───┼──►│  REST API   │
│       (opaque origin, CSP:           │  │  │    proxy w/ per-app key    │   │  (scoped    │
│        connect-src 'none')           │  │  ├─ /app-media/* thumbnails ──┼──►│  API keys)  │
│       SDK → postMessage RPC          │  │  ├─ /app-frame/:id@ver/* CSP  │   └─────────────┘
└──────────────────────────────────────┘  │  ├─ installer (GitHub)  ──────┼──► api.github.com
                                          │  └─ SQLite /data/ica.db       │
                                          └───────────────────────────────┘
```

## 2. Constraints from research

| Constraint | Consequence |
|---|---|
| Immich sends **no CORS** headers in production | Apps cannot call Immich from the browser. ICA proxies every call server-side, which also keeps credentials out of app code. |
| Immich has **scoped API keys** with about 170 permission strings | We reuse them as the app permission vocabulary, and Immich enforces them. |
| No OAuth provider / consent flow in Immich | Users sign in to ICA with Immich credentials (or an API key). ICA then creates the per-app keys. |
| Breaking majors roughly every 6–12 months (v3 in July 2026, v4 RC now) | Apps declare an Immich version range. The host checks it, and the SDK wraps the most-used Stable endpoints. |
| Endpoints carry `x-immich-state` | The SDK only wraps **Stable** endpoints. Avoid `timeline/*` (Internal). |
| Immich plugins (v3) are server-side WASM workflows with **no UI** | ICA complements them rather than competing. A future backend tier can reuse Extism/WASM. |
| `@immich/sdk` is **AGPL-3.0** | The ICA SDK stays MIT and dependency-free, with hand-written types for the wrapped endpoints (see D9). |
| A same-origin iframe is no sandbox | We use a CSP `sandbox` response header, an opaque origin, `connect-src 'none'` and an RPC bridge. Verified in Chromium. |

## 3. Technology stack

| Part | Choice | Why |
|---|---|---|
| Runtime | **Node.js 24 LTS**, TypeScript via Node's built-in type stripping | No build step for the server. Same language as apps and SDK. |
| HTTP | **Hono** (+ `@hono/node-server`) | Tiny, web-standard Request/Response, fast. |
| Database | **SQLite via built-in `node:sqlite`** | Zero native dependencies and a single file on the volume. Plenty for KV storage and metadata. |
| Archives | **fflate** | Pure JS unzip with full control over limits. |
| Versions | **semver** | Standard range semantics for compatibility. |
| Shell UI | **Svelte 5 + Vite**, static SPA served by the server | Small output; same framework family as Immich's web app. |
| SDK | TypeScript, **zero runtime dependencies**, ESM, MIT | About 5 KB, bundled into each app. |
| Tests | `node:test` (server, SDK), a mock Immich server, headless Chromium for sandbox e2e | No heavy test framework. |
| Image | `node:24-alpine`, non-root, a single `/data` volume | About 60 MB. |

No Redis, no Postgres, no job queue. Update checks run on an in-process timer.

## 4. Architecture

### 4.1 Components

1. **Shell** (trusted, same origin as the API): login, app launcher and navigation, store, manage,
   settings, and every trusted UI element (permission prompts, confirms, toasts).
2. **Server**:
   - session auth;
   - the Immich proxy;
   - the media proxy;
   - app asset serving with a per-app CSP;
   - the installer and update checker;
   - KV storage;
   - the registry client.
3. **App frame**: one sandboxed iframe per open app. The app's own code, plus the SDK.

### 4.2 Users and authentication

- Sign-in options:
  - **Immich email + password**: ICA calls `POST /api/auth/login`.
  - **An Immich API key**, for OAuth/passkey users. It needs `all`, or at least `apiKey.create` plus the
    permissions of the apps the user wants to use.
- ICA keeps the Immich token **encrypted at rest** (AES-256-GCM, key in `/data/secret` or `ICA_SECRET`) in
  a server-side session. The browser only holds an `HttpOnly; SameSite=Strict` session cookie.
- Logout deletes the session and logs the Immich session out.
- **Immich admins are ICA admins.** Only admins install, update, uninstall, enable or disable apps.
  Any user can open enabled apps.
- State-changing shell calls require the `X-ICA-Request: 1` header, as CSRF defence in depth.

### 4.3 Per-app Immich credentials (core security idea)

1. The first time a user opens an app, the shell shows a **consent screen**: the permissions from the
   manifest, in plain language.
2. When the user accepts, the server calls `POST /api/api-keys` with
   `{ name: "ICA · <App name>", permissions: manifest.permissions.immich }`, using the user's session.
   The key is stored encrypted in `app_grants`.
3. Every Immich call the app makes goes through `/api/apps/:id/immich/<path>`. The server attaches **that
   key only**. Immich rejects anything outside its scope.
4. The server also keeps a **denylist** as defence in depth:
   - Manifests may not request `all`, `apiKey.*`, `session.*`, `auth.*`, `authDevice.*`, `pinCode.*`,
     `passkey.*`, `adminAuth.*`, `systemConfig.update`, `adminConfig.update`, `serverLicense.*` or `maintenance`.
   - The proxy refuses `/auth/*`, `/api-keys*`, `/sessions*` and `/oauth/*` whatever the key would allow.
5. If an update adds permissions, users are asked again and the key is replaced. Uninstall, or revoking
   the grant, deletes the key: immediately for users with a live session, and on their next sign-in
   otherwise. The encrypted copy in ICA is wiped right away either way.

Result: an app cannot do anything the user didn't approve, **even if ICA's own checks have a bug**.

### 4.4 App execution model

- App files are served from `/app-frame/<id>@<version>/…` (immutable, cached forever). Every HTML response
  carries the CSP from [research/sandbox.md](research/sandbox.md). Every asset gets
  `Access-Control-Allow-Origin: *`, which module scripts need when loaded from an opaque origin.
- The shell mounts `<iframe sandbox="allow-scripts allow-forms" src="…/index.html">`. The CSP header
  applies `sandbox` again in case the URL is opened directly.
- **Handshake:**
  1. The SDK posts `{type:"ica:ready", protocol:1}` to its parent.
  2. If the sender is that iframe's `contentWindow` and it is the first ready message since the frame
     loaded, the shell replies with `{type:"ica:init", …context}` and a dedicated `MessagePort`.
  3. All further traffic uses the port.
  4. A later `load` event, meaning the frame navigated, revokes the port and shows an error.
- **Optional network allowance:** `permissions.network: ["https://tile.openstreetmap.org"]` adds those
  origins to `connect-src` and `img-src` for that app only, behind an explicit consent warning.
- **Trust tiers:**
  - Tier 1, frontend-only: the MVP.
  - Tier 2, backend-capable: future, see §11.

  A tier is a property of the manifest, shown at install, and gated by a separate admin setting.

### 4.5 Bridge protocol (host API v1)

JSON-RPC-like messages over the port: `{id, method, params}` returns `{id, result}` or
`{id, error:{code, message}}`. The host can also push events: `{event, data}`.

| Method | Purpose | Server endpoint |
|---|---|---|
| `immich.request` | `{method, path, query, body}`, any Immich endpoint inside the grant | `/api/apps/:id/immich/*` |
| `media.token` | Refresh the signed thumbnail token | `/api/apps/:id/media-token` |
| `storage.get/set/delete/keys/clear` | Per-user KV storage | `/api/apps/:id/storage/*` |
| `settings.get` | Settings declared in the manifest, merged with defaults | `/api/apps/:id/settings` |
| `ui.toast`, `ui.confirm`, `ui.setTitle` | Trusted host UI | (shell only) |
| `nav.set` | Sync the app's internal path to the host URL (deep links, back button) | (shell only) |

Events: `nav.change` (back/forward), `theme.change`, `settings.change`.

Images: a `<img>` cannot carry headers, and the frame has no fetch. So the host issues a **signed media
token** (HMAC over `{app, user, exp}`, 12 h). The SDK builds
`/app-media/<token>/assets/<id>/thumbnail?size=preview` URLs. On each request the server checks that the
signature is valid, that the app is still enabled and that the grant still exists. It then streams the
image from Immich using the app's key, so the key's `asset.view` scope applies. The browser can cache
the images and lazy loading works, with no base64 copies through `postMessage`.

## 5. SDK design

The manifest is **static JSON**, so ICA can validate it and show consent *without running app code*.
That is why the metadata from the illustrative `definePlugin({id, name, routes})` moves into
`ica-app.json`. The runtime API stays framework-agnostic.

```jsonc
// ica-app.json
{
  "$schema": "https://…/ica-app.schema.json",
  "id": "album-wizard",
  "name": "Album Wizard",
  "version": "1.2.0",
  "description": "Build albums with natural-language search.",
  "author": "Jane Doe",
  "repository": "https://github.com/jane/ica-album-wizard",
  "icon": "icon.svg",
  "entry": "index.html",
  "engines": { "ica": "^1.0.0", "immich": ">=3.0.0 <5.0.0" },
  "permissions": {
    "immich": ["asset.read", "asset.view", "album.read", "album.create", "albumAsset.create"],
    "network": []
  },
  "navigation": [{ "label": "Search", "path": "/" }, { "label": "History", "path": "/history" }],
  "settings": [
    { "key": "pageSize", "type": "number", "label": "Results per search", "default": 100, "min": 10, "max": 500 }
  ]
}
```

```ts
import { defineApp } from "@immich-community-apps/sdk";

export default defineApp({
  // Optional tiny router; apps may also use their own router via ctx.router.
  routes: {
    "/": (el, ctx) => renderSearch(el, ctx),
    "/history": (el, ctx) => renderHistory(el, ctx),
  },
});

async function renderSearch(el: HTMLElement, ctx: AppContext) {
  const { items } = await ctx.immich.search.smart({ query: "cat in a box", size: 50 });
  for (const a of items) {
    const img = new Image();
    img.src = ctx.immich.assets.thumbnailUrl(a.id);   // signed, cacheable
    el.append(img);
  }
  const album = await ctx.immich.albums.create({ albumName: "Cats in boxes", assetIds: items.map(a => a.id) });
  ctx.ui.toast(`Created ${album.albumName}`);
  await ctx.storage.set("lastQuery", "cat in a box");
  return () => {/* optional cleanup */};
}
```

The **lower-level API**, for React, Svelte or Vue apps: `const ctx = await connect();` returns the same
`AppContext`. `defineApp` is sugar on top: it connects, mounts the route matching `ctx.router.path`
into `#app`, and remounts on `nav.change`.

`AppContext`:

| Area | API |
|---|---|
| `ctx.app` / `ctx.user` / `ctx.host` | Manifest info, `{id, name, isAdmin}`, `{immichVersion, icaVersion, protocol}` |
| `ctx.immich` | `request(method, path, {query, body})`. Typed helpers: `search.smart`, `search.metadata`, `assets.get`, `assets.thumbnailUrl`, `albums.list/get/create/addAssets`, `people.list`, `users.me`, `server.version` |
| `ctx.storage` | `get`, `set`, `delete`, `keys(prefix?)`, `clear()`, `usage()` |
| `ctx.settings` | `get()`, `onChange(cb)` |
| `ctx.ui` | `toast(msg, {type})`, `confirm({title, message, danger})`, `setTitle()` |
| `ctx.router` | `path`, `navigate(path)`, `onChange(cb)` |
| `ctx.theme` | `{mode: "light" \| "dark", tokens}`, `onChange(cb)` |

**Design system:** the SDK ships `@immich-community-apps/sdk/style.css`. It holds CSS custom properties
(`--ica-primary`, `--ica-bg`, `--ica-fg`, radii, spacing), Immich-like defaults and a few class-light
primitives (`.ica-btn`, `.ica-input`, `.ica-card`, `.ica-grid`). The host pushes the current theme, so
apps follow light/dark automatically. A component library (web components) can come later and can be
shipped *inside* the SDK.

**Errors** are typed: `IcaError{code: "permission_denied" | "not_found" | "quota_exceeded" | "immich_error" | …, status?}`.

## 6. Storage

- Table `app_storage(app_id, scope, key, value TEXT(JSON), bytes, updated_at)`, primary key `(app_id, scope, key)`.
  - Scope `user:<immichUserId>` is the default.
  - `shared` is a later opt-in capability for app-wide data.
- Isolation is structural: `app_id` and `scope` come from the **server-side session and route**, never
  from the app.
- Quotas (env-configurable):
  - `ICA_STORAGE_QUOTA_MB` = 5 per app per user;
  - 512 KiB per value;
  - key ≤ 256 chars;
  - ≤ 10,000 keys.
- Values are JSON-serialisable. Writes are checked transactionally.
- Uninstall deletes the app's rows, after a confirm that offers to keep data. Each user gets a
  "clear data" button per app.
- **Is a DB-backed KV enough?** Yes for settings, history, quiz scores and cached derived data. It is
  *not* for large blobs: photos stay in Immich and apps store IDs. If blob storage is needed later, add
  `ctx.files` backed by `/data/app-files/<id>/<user>/` with the same quota model. Never raw filesystem access.

## 7. Distribution, installation and updates

**Publishing (developer side).** The template's GitHub Action runs on tag `v*`:

1. `pnpm build`;
2. `ica-app validate` (schema, permissions, entry file, version equals tag);
3. zip `dist/` into **`ica-app.zip`**, with `ica-app.json` at the root;
4. attach the zip to the GitHub release.

**Install (admin side):**

1. The admin pastes `https://github.com/owner/repo`, or `owner/repo`, or picks an app in *Browse*.
2. The server calls `GET api.github.com/repos/:o/:r/releases`. It picks the highest semver non-prerelease
   whose `ica-app.zip` asset exists (prereleases only if opted in). It uses `GITHUB_TOKEN` if set:
   60 requests/hour unauthenticated, 5,000 with a token.
3. It downloads the asset (≤ 25 MB) and records its SHA-256.
4. It unzips in memory with limits:
   - ≤ 2,000 files, ≤ 100 MB uncompressed;
   - paths normalised, with no `..`, absolute paths or symlinks;
   - only allowed extensions are served.
5. It validates the manifest:
   - schema;
   - `id` format and uniqueness;
   - version matches the release tag;
   - `engines.ica` satisfies the host;
   - `engines.immich` satisfies the connected server;
   - permissions are known and not denied;
   - the entry file exists.
6. **Preview and consent:** the admin sees the name, author, repo, release, the permissions in plain
   language, a trust badge (*Recommended* if listed in the curated registry, otherwise *Community: not
   reviewed*), and the third-party-code warning. The admin confirms.
7. The server moves the files to `/data/apps/<id>/<version>/` and updates the DB row. The previous version
   is kept for one-click rollback.

**Updates:**

- The server checks every 6 h (configurable) and on demand.
- Versions are compared by semver. *Update available* badges appear.
- If the update **adds** permissions it is flagged and needs admin approval; users re-consent on next open.
- Updates are never automatic in the MVP.

**Compatibility:**

- When the Immich version changes (detected at sign-in and by the periodic check), apps whose
  `engines.immich` no longer matches are marked *incompatible* and stop launching. The admin can override.
- **Dependencies:** apps bundle their npm dependencies at build time. The only runtime dependencies are
  `engines.ica` (bridge protocol) and `engines.immich`. App-to-app dependencies are deliberately out of
  scope (see D7).

**Registry:**

- `ICA_REGISTRY_URL` points at a JSON index, for example `registry.json` in a community GitHub repo:
  `{ apps: [{ repo, id, name, description, categories, recommended }] }`.
- It is maintained by pull request with a CI validator (HACS-style), and is optional and replaceable.
- Like HACS's `removed` list it also carries `blocked: [{repo, reason, severity: "critical" | "deprecated"}]`. The host warns about deprecated apps and disables critical ones.
- Arbitrary repos always remain installable, clearly labelled.

**Errors:** every step yields a structured error (`github_not_found`, `no_release_asset`, `invalid_manifest`
with a field path, `incompatible_immich`, …) that the UI shows verbatim, with remediation hints.

**Local development:**

- Set `ICA_DEV_MODE=true` to allow **dev apps**. A dev app is a manifest plus a dev-server URL
  (`http://localhost:5173`) registered from the UI.
- Dev apps run in a sandboxed iframe *without* ICA's CSP (Vite's HMR needs a websocket). The UI marks
  this clearly.
- `pnpm dev` in the template plus a local ICA (`docker compose -f dev.yml up`, or `pnpm dev`) gives a live loop.
- A built zip can also be uploaded directly (admin, any mode).

## 8. Security model (summary)

| Layer | Control |
|---|---|
| Install | Admin-only. A third-party warning on every install. Trust badge. Permissions are shown before install. SHA-256 recorded. Size and zip-slip limits. |
| Identity | ICA sessions are server-side. Immich tokens are encrypted at rest and never reach app code. |
| Authorization | Per-user, per-app **Immich scoped API key** (enforced by Immich) plus the ICA denylist plus per-route checks. |
| Execution | Opaque-origin iframe (attribute **and** CSP header). No same-origin, popups or top navigation. One port per frame load. |
| Network | `connect-src 'none'` by default. Declared origins only with consent. |
| Storage | Namespaced by server-derived `(app, user)`, with quotas. |
| Host resources | Apps are static files. No code runs server-side in Tier 1. No filesystem, env or Docker access. |
| Limitations | A malicious app can leak data it was **granted** (self-navigation, side channels), consume CPU in its own frame, or phish inside its frame. These are stated in the install warning and docs. |

## 9. Docker deployment

```yaml
# docker-compose.override.yml next to Immich's docker-compose.yml
services:
  immich-community-apps:
    image: ghcr.io/immich-community-apps/ica:latest
    container_name: immich_community_apps
    environment:
      IMMICH_URL: http://immich-server:2283     # internal URL, same compose network
      # IMMICH_PUBLIC_URL: https://photos.example.com   # optional: "open in Immich" links
      # GITHUB_TOKEN: ghp_...                           # optional: higher GitHub rate limit
    volumes:
      - ./ica-data:/data
    ports:
      - "2284:2284"
    depends_on: [immich-server]
    restart: always
```

- **Networking:** ICA reaches Immich on the compose network, and users reach ICA on port 2284 or through
  their reverse proxy (a subdomain or a sub-path via `ICA_BASE_PATH`). Outbound HTTPS to
  `api.github.com` and `github.com` (release downloads) is only needed to install and update.
- **Persistence:** everything lives in `/data`: `ica.db`, `secret`, `apps/`.
- **Upgrades:** `docker compose pull && docker compose up -d`. The DB has numbered migrations applied at
  boot, with a backup of `ica.db` taken first.
- **Configuration (env):**
  - `IMMICH_URL` (required), `IMMICH_PUBLIC_URL`, `PORT`, `ICA_BASE_PATH`, `ICA_SECRET`;
  - `ICA_REGISTRY_URL`, `GITHUB_TOKEN`, `ICA_UPDATE_CHECK_HOURS`;
  - `ICA_STORAGE_QUOTA_MB`, `ICA_DEV_MODE`, `ICA_ALLOW_PRERELEASE`, `LOG_LEVEL`.

## 10. MVP scope

**In:** milestones 1–5 as requested.

1. Container, shell, Immich sign-in, connection status, SQLite.
2. Manifest, frame serving with CSP, SDK and bridge, routing, per-app keys, KV storage, settings, toasts and dialogs.
3. GitHub install, zip upload, enable/disable, uninstall, update and rollback, compatibility checks, error reporting.
4. SDK docs, app template with release workflow, dev mode, example app.
5. **Album Wizard**: natural-language search, select results, create an album or add to an existing one, remember recent searches.

**Out of the MVP:** backend apps, per-origin isolation, signed releases, app-to-app communication, shared
storage scope, per-user install/enable, i18n, a mobile app, deep integration into Immich's own UI (Immich
has no UI extension point).

## 11. Future extensions

- **Tier 2 backend apps:**
  - In-process **Extism/WASM** modules, the same technology as Immich's own plugins.
  - Host functions are exactly the bridge methods (`immich.request` with the per-app key, `storage.*`,
    `http.fetch` restricted to declared hosts).
  - Memory and time limits, triggered by `ctx.backend.call()` or a cron schedule.
  - No filesystem, env or socket access. Gated by an admin setting with a stronger warning.
- **Per-app origins:** when the user configures a wildcard domain (`*.apps.photos.example.com`), apps get
  real distinct origins. The protocol is unchanged.
- **Release signing / provenance:** verify GitHub artifact attestations (Sigstore) for registry apps.
- **Web-component UI kit**, i18n, the `shared` storage scope, `ctx.files` blob storage, app-to-app intents
  ("open these assets in …").
- **Immich integration:** if Immich grows a UI extension point or an OAuth provider (`/auth/code` in v4 is
  a start), sign-in can move to SSO with no app changes.

## 12. Risks

| Risk | Mitigation |
|---|---|
| Immich API breaking changes | `engines.immich` gating, SDK wraps only Stable endpoints, CI against Immich RCs. |
| Some endpoints only allow `all` | Detect at consent time (a 403 from Immich) and report to the developer. Never grant `all`. |
| Many API keys in users' Immich settings | A clear naming prefix, cleanup on uninstall, and docs. |
| Sandbox bypass or browser bugs | Defence in depth: Immich-side scoping means even a full sandbox escape only gets that app's key. |
| GitHub rate limits | Caching, conditional requests (ETag), optional token. |
| Trademark: "Immich" in the project name | Check with the Immich/FUTO team before public launch. Names like "Community Apps for Immich" are safer. |
| Storing users' Immich sessions | Encrypted at rest, sessions expire, logout revokes. API-key sign-in is an alternative for cautious users. |
