# Architectural decisions

Lightweight ADRs. Each entry gives the decision, the alternatives and the trade-offs. Add new decisions
at the bottom. Never rewrite old ones: supersede them.

---

## D1. One Node.js container: Hono, `node:sqlite`, no build step for the server

**Decision.** The server is TypeScript run directly by Node 24 (built-in type stripping), with Hono for
HTTP and SQLite through the built-in `node:sqlite` module.

**Alternatives.**
- Go: smaller binary, but a different language from the SDK and the apps.
- NestJS: the same stack as Immich, but heavy.
- Postgres: reuse Immich's. Rejected because touching Immich's DB is exactly what we avoid.
- better-sqlite3: needs a native build.

**Trade-offs.**
- `node:sqlite` is newer and still flagged "release candidate".
- Type stripping forbids enums and parameter properties.
- In exchange: zero native dependencies, about 4 runtime dependencies, one language end to end, and no
  compile step to debug.

## D2. Apps are static frontend bundles in an opaque-origin iframe

**Decision.** Each app is HTML/JS/CSS served with a CSP `sandbox` header and loaded in
`<iframe sandbox="allow-scripts allow-forms">`. It has no network access (`connect-src 'none'`). All
capabilities go through an RPC bridge over `MessagePort`.

**Alternatives.**
- Same-origin web components (fast and simple, no isolation at all).
- JS realms or SES (no DOM; Grafana deprecated its same-realm sandbox in 2026).
- Per-app subdomains (strong, but needs wildcard DNS and TLS).

**Trade-offs.**
- Apps can't use `localStorage`, cookies or direct `fetch`. The SDK replaces these.
- Iframe sizing and focus need care.
- Granted data can still be leaked through self-navigation. We document this limitation.
- Developers keep any framework they like.

## D3. Static JSON manifest (`ica-app.json`), not metadata in JS

**Decision.** Identity, version, compatibility, permissions, navigation and settings live in JSON. The
runtime `defineApp`/`connect` API contains behaviour only.

**Why.** The host must validate an app and ask for consent **without executing untrusted code**, much like
Chrome's `manifest.json`.

**Trade-off.** It deviates from the illustrative `definePlugin({id, name, routes})`. Developers edit two
files, but a JSON Schema provides editor completion.

## D4. Immich permissions are enforced by Immich, through per-user per-app scoped API keys

**Decision.** App permissions use Immich's own permission strings. On consent, ICA creates one API key per
(user, app) with exactly those scopes. The proxy uses only that key for that app.

**Alternatives.**
- Proxy every call with the user's full session and keep our own endpoint→permission map. This duplicates
  Immich's metadata, drifts with every release, and one ICA bug exposes everything.

**Trade-offs.**
- Many keys appear in each user's Immich settings (mitigated by clear names and cleanup).
- Creating keys needs a session or key with `apiKey.create`.
- Revoking on uninstall needs the user's session (deferred until next sign-in if absent).
- Gain: enforcement by Immich, automatically correct for new endpoints, and visible and revocable by
  users in Immich itself.

## D5. Users sign in to ICA with their Immich account; Immich admins are ICA admins

**Decision.** Users sign in with Immich email and password, or with an API key for OAuth/passkey users. ICA
stores the Immich session token encrypted, server-side.

**Alternatives.**
- A single admin-configured API key: one user only, and every album lands in the admin's library.
- A separate ICA user database: duplicates identity.
- OIDC against the user's IdP: complex, and doesn't give us an Immich token.

**Trade-off.** ICA holds powerful tokens. Mitigations: AES-GCM at rest, expiry, revoke on logout, and
apps never see them. Revisit when Immich offers an OAuth provider; v4's `/auth/code` is a first step.

## D6. Distribution via GitHub Releases with a prebuilt `ica-app.zip` asset

**Decision.** An install resolves the highest semver release carrying an `ica-app.zip` asset. Commit-SHA or
branch installs are not supported, except dev mode and zip upload.

**Why.**
- Reproducible.
- No build tooling inside the container.
- Clear update detection.
- Matches HACS's lessons.

**Trade-off.** Developers must cut releases. The template's GitHub Action does it on `git tag`.

## D7. No app-to-app dependencies

**Decision.** Apps bundle their own npm dependencies. The only declared dependencies are `engines.ica` and
`engines.immich`.

**Why.** Dependency resolution between independently maintained, sandboxed apps adds failure modes
(diamonds, uninstall ordering) for little benefit. Shared code is distributed via npm at build time.

**Trade-off.** Some duplicate bytes per app, which is negligible for self-hosted installs. Revisit if
"intents" between apps are added.

## D8. Backend-capable apps are deferred; the future path is in-process WASM (Extism)

**Decision.** The MVP supports frontend-only apps (Tier 1). Tier 2 will run WASM modules with host functions
that mirror the bridge and its permissions.

**Alternatives.**
- Node `worker_threads` plus the Node permission model: not a security boundary.
- `isolated-vm`: a native dependency.
- A container per app: rejected by the requirements.

**Why Extism.** Immich's own plugin system already uses it, so developers learn one thing.

## D9. The SDK is MIT, has no dependencies, and does not bundle `@immich/sdk`

**Decision.** The ICA SDK hand-types the Stable endpoints it wraps. Developers who want full typing can
`import type` from `@immich/sdk` themselves.

**Why.** `@immich/sdk` is AGPL-3.0. Bundling it into every app would push AGPL onto app authors. The ICA
host itself is AGPL-3.0, matching Immich.

## D10. Server-side storage is a SQLite key-value table with quotas

**Decision.** The storage table is `(app_id, scope, key) → JSON`. The scope is derived on the server from the
session. Defaults: 5 MB per app per user, 512 KiB per value.

**Why.** It covers settings, history and small caches, has no extra moving parts, and lives in the same backup
file. Blob storage (`ctx.files`) can be added later behind the same quota model.

## D11. Shell UI in Svelte 5 + Vite, as a static SPA

**Why.**
- Small bundles.
- The same ecosystem as Immich's web app, so it is familiar to contributors.
- No SSR is needed, so no SvelteKit adapter is needed.

**Trade-off.** A hand-rolled minimal router (about 50 lines).

## D12. The container starts as root only to fix `/data` ownership, then drops to `node`

**Context.** Found during the Docker test. Bind mounts like `./ica-data` are created root-owned by Docker,
so a non-root image fails with "unable to open database file". This is the most common self-hosting
papercut.

**Decision.** The entrypoint `chown`s `/data` and then `su-exec`s to `node`. Users who set `user:` in
compose skip that step.

**Trade-off.** A tiny root window at startup, in exchange for zero-config persistence.

## D13. The app template lives outside the pnpm workspace

**Decision.** `templates/app-template` uses the published `@immich-community/sdk` version range, exactly
like a third-party app would.

**Why.** It is verified by packing the SDK and manifest packages and installing the tarballs with npm.
This catches publishing mistakes, such as `workspace:` ranges or missing `publishConfig`, that a
workspace link would hide.

## D14. Validation against a real Immich v3.4.2

**Result.** The design was checked end to end against the official Immich v3.4.2 compose stack, without
the ML container. Confirmed:

- `POST /api/api-keys` with a scoped permission list works from a password session.
- Immich returns `403 Missing required permission: …` for out-of-scope calls.
- Album creation and asset addition work through the proxy.
- Thumbnails stream (`image/webp`) through signed media URLs.
- Uninstall deletes the key.
- Smart search with ML disabled returns `400 "Smart search is not enabled"`. Apps should surface that.
- Thumbnails can 404 for a few seconds after upload, while they are generated.

## D15. npm scope `@immich-community-apps`, published from CI

**Decision.** The SDK and manifest packages are published as `@immich-community-apps/sdk` and
`@immich-community-apps/manifest`. This replaces the `@immich-community/*` names used in earlier entries.

**Why.** We aren't the Immich project. An npm org called `immich-community` could read as speaking for the
Immich community, while `immich-community-apps` matches this project's name.

**How.** `.github/workflows/publish-npm.yml` publishes a package when its `version` isn't on npm yet, with
provenance. The SDK depends on the manifest through `workspace:^`, which `pnpm pack` turns into a caret range.

## D13. App discovery: a nightly-built index of GitHub repos tagged `immich-community-app`

**Decision.** A scheduled GitHub Action (`.github/workflows/registry.yml`) runs `registry/build.ts`. It searches
GitHub for public, non-fork repos with the topic `immich-community-app`, adds the repos in
`registry/curated.json`'s `recommended` list, and keeps only those whose newest stable release has an
`ica-app.zip` with a valid manifest that matches the tag. It publishes `registry.json` (stats, dates, permissions,
the Immich range, and the `blocked` list) to GitHub Pages. ICA reads it by default; `ICA_REGISTRY_URL` overrides it,
and an empty value turns it off. The UI shows two groups: *Recommended* (curated, reviewed) and *Community apps:
not reviewed* (discovered).

**Alternatives.**
- Each ICA instance searches GitHub itself. This needs no infrastructure, but anonymous GitHub limits (10
  searches/min, 60 calls/hour) can't cover download counts. It also can't check that a release is installable
  before someone clicks Install, and every instance would show a different list.
- A purely curated list (the original plan in `proposal.md`). It is safe, but it needs a maintainer for every new app,
  which is the friction we are trying to remove.
- Code search for `ica-app.json`. It needs a token, returns template copies and forks, and is slow.

**Trade-offs.**
- New apps appear within a day, not instantly.
- Anyone can add a topic, and stars can be bought. So discovered apps are never shown as trusted. The install
  consent screen, the per-app scoped keys and the sandbox are the protection, and `blocked` still disables
  known-bad apps.
- Download counts include updates, so they measure activity, not unique installs.
- The index depends on GitHub Pages for this repository. Self-hosters can mirror `registry.json` anywhere.

## D16. Home page photo backdrop through the user's own session

**Decision.** The Home page shows four random photos from the user's library behind the app grid, rotated, blurred
and faded towards the centre. `GET /api/home/photos` calls Immich `POST /search/random` with the user's session
token (`type: IMAGE`, `visibility: timeline`, so never archived, hidden or locked-folder photos), and
`GET /api/home/photos/:assetId` proxies the `preview` thumbnail. Users can turn it off in Settings (stored per
browser).

**Why the shell's session and not a scoped key.** This is host UI, not an app: the user is looking at their own photos
in a page that already holds their session. Nothing is exposed to apps, and the proxy only accepts asset ids and
only returns image types.

**Trade-offs.** Two extra Immich requests per Home visit (cached for a day per asset in the browser). The image
response carries its own `sandbox` CSP so an SVG opened directly can't script the shell's origin. Failures return
no photos rather than an error: the backdrop is decorative.

## D17. The Immich URL can be set in the UI when `IMMICH_URL` is unset

**Decision.** `IMMICH_URL` is no longer required. Without it, the shell shows a setup screen on first run that
asks for the Immich URL. `POST /api/setup/immich-url` checks that `GET /api/server/version` answers like Immich,
stores the URL in `kv_settings` (`immich_url`) and switches the shared `ImmichClient` to it. That route needs no
session but only works while no URL is set. Afterwards, `PUT /api/settings/immich-url` (Immich admins only)
changes it after the same check, and deletes every session, because their Immich tokens belong to the old
server. Grants are kept, so the same Immich reached by a new address keeps working. When `IMMICH_URL` is set it
always wins, and both routes return `409 immich_url_from_env`.

**Why.** Setting an environment variable means editing the compose file and recreating the container, which is
a hurdle for a first try. The env var still exists for people who manage config as code, and as the way out
when a UI-set URL stops working: no admin can sign in to fix it while Immich is unreachable.

**Trade-offs.** Between start and setup, anyone who can reach ICA can choose the Immich server. A hostile server
would then receive the passwords people type into ICA's sign-in page. This is the same first-run window that
other self-hosted setup wizards have. It is documented in `security.md`, and admins see the URL in Settings. The
setup route also lets an unauthenticated visitor make ICA send a single GET request (to `/api/server/version`
on a URL they choose) until setup is done.
