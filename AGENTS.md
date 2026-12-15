# AGENTS.md

Guidance for AI coding agents (and humans) working on **Immich Community Apps (ICA)**: a single container,
running next to Immich, that installs sandboxed community UI apps from GitHub. Read `README.md` for the
overview and `docs/proposal.md` for the architecture.

## Layout

| Path | What | Notes |
|---|---|---|
| `packages/server` | Host server: Hono + `node:sqlite` | TypeScript run **directly by Node**; there is no build step |
| `packages/web` | Host UI shell: Svelte 5 + Vite SPA | Built to `packages/web/dist`, served by the server |
| `packages/sdk` | `@immich-community-apps/sdk` (MIT): app runtime, `style.css`, `ica-app` CLI | Published package; built with `tsc` |
| `packages/manifest` | `@immich-community-apps/manifest` (MIT): manifest validation, Immich permission list, JSON Schema | Shared by the server and the CLI. Workspace exports `src/*.ts`; `publishConfig` exports `dist` |
| `examples/album-wizard` | Reference app | Vanilla TS + Vite |
| `templates/app-template` | Starter for third-party apps | **Not in the pnpm workspace**: it uses published version ranges, like a real app would. `pnpm pack` (prepack) copies it into `packages/sdk/template/` for `ica-app init`. Its `AGENTS.md` is the guide coding agents use to build apps: keep it in sync with the SDK |
| `registry/` | App index builder (`build.ts`) and the curated `recommended`/`blocked` lists | Run nightly by `.github/workflows/registry.yml` and published to GitHub Pages; the server's default `ICA_REGISTRY_URL` |
| `dev/mock-immich` | Fake Immich API | Enforces scoped API key permissions like real Immich. Users: `admin@example.com`/`admin`, `user@example.com`/`user` |
| `docs/` | Proposal, decisions, research, developer guide, security model | |

## Commands

```bash
pnpm install
pnpm --filter @immich-community-apps/manifest build && pnpm --filter @immich-community-apps/sdk build   # needed before web/examples
pnpm -r typecheck
pnpm -r --workspace-concurrency=1 test      # server tests use the mock Immich; SDK has unit tests
pnpm -r build
docker build -t ica:dev .
```

To run locally, start two processes. The UI dev server proxies `/api`, `/app-frame` and `/app-media` to
`:2284`.

```bash
cp .env.example .env                       # set IMMICH_URL (a real Immich, or the mock below)
PORT=2283 node dev/mock-immich/server.ts   # optional fake Immich
pnpm --filter @ica/server dev              # API on :2284, reads ../../.env
pnpm --filter @ica/web dev                 # UI on :5180
```

- Run a single server test file: `cd packages/server && node --test test/flow.test.ts`.
- Regenerate the manifest JSON Schema after changing permissions: `node packages/manifest/scripts/gen-schema.ts`.
- Publishing to npm happens in CI (`.github/workflows/publish-npm.yml`) when a package's `version` changes on `main`. The SDK depends on the manifest via `workspace:^`, so publish a manifest bump before or together with an SDK release that needs it.

## Code conventions

- **Server code must be "erasable" TypeScript.** Node's type stripping rejects `enum`, `namespace`,
  parameter properties (`constructor(private x)`) and other TS-only runtime syntax. Import with explicit
  `.ts` extensions. `tsconfig.base.json` sets `erasableSyntaxOnly` so `tsc` catches mistakes.
- Keep dependencies minimal. Server runtime dependencies are `hono`, `@hono/node-server`, `fflate` and
  `semver`. The SDK runtime has **zero** dependencies and must stay small (about 3.5 KB gzipped). Justify any
  new dependency.
- Errors cross the API as `HttpError(status, code, message, details?)` and become
  `{ error: { code, message, details } }`. `code` is stable and shown to users and app developers.
- State-changing requests from the shell must send `x-ica-request: 1`; `requireSession` enforces this.
- DB schema changes go in a **new** entry appended to `MIGRATIONS` in `packages/server/src/db.ts`. Never
  edit an existing migration.
- The web shell uses Svelte 5 runes. Shared state lives in `src/lib/state.svelte.ts`, and API calls go
  through `src/lib/api.ts` (it prefixes the base path). `svelte-check` must report 0 errors and 0 warnings.
  `packages/web` stays on TypeScript 6 because `svelte-check` doesn't support TypeScript 7 yet; don't bump it.
- Changes to `packages/sdk/src/protocol.ts` change the host API. Keep them backward compatible within
  `HOST_API_VERSION` 1.x (`packages/server/src/services.ts`) and update `docs/developing-apps.md`.

## Security invariants: do not break these

The sandbox and permission model is the product. Any change that touches the following needs a test and a
note in `docs/decisions.md`:

1. **App files are served with the CSP from `appCsp()`** (`packages/server/src/apps/frame.ts`), including
   `sandbox allow-scripts allow-forms` as a **response header** and `connect-src 'none'`. That applies to every
   file type (an SVG could otherwise script the host origin). Never add `allow-same-origin`,
   `allow-popups` or `allow-top-navigation`.
2. **Apps never see credentials.** Immich calls from apps go through `/api/apps/:id/immich/*` with that app's
   **per-user scoped Immich API key** (`apps/grants.ts`), never the user's session token.
3. **Manifests may not request denied permissions** (`isDeniedPermission`), and the proxy refuses
   `isDeniedPath` endpoints (auth, API keys, sessions, OAuth).
4. **Storage scope is derived on the server** from the session (`user:<id>`), never taken from the app.
5. **The bridge hands out one `MessagePort` per frame load**, authenticated by
   `event.source === iframe.contentWindow`. A second `load` event tears the app down
   (`packages/web/src/lib/bridge.ts`).
6. **Host UI that an app can trigger (dialogs, toasts, external links) is drawn by the shell and labelled
   with the app's name.** Apps get no direct `window.open`.
7. **Installs stay admin-only and two-phase**: preview/stage first, then an explicit install. If an update
   adds permissions, users must approve again (`needsConsent`).
8. **Zip extraction keeps its limits** and rejects unsafe paths (`apps/installer.ts`).

Dev mode (`ICA_DEV_MODE`) deliberately relaxes the shell CSP and runs dev apps without the app CSP. Keep
every relaxation behind `config.devMode`.

## Immich integration rules

- Use only public Immich API endpoints, preferring those marked **Stable** (`x-immich-state` in Immich's
  OpenAPI spec). Avoid `Internal` ones such as `/timeline/*`.
- Do not depend on `@immich/sdk` at runtime in MIT packages: it is AGPL-3.0. Hand-type what the SDK wraps
  (`packages/sdk/src/immich-types.ts`).
- `KNOWN_IMMICH_PERMISSIONS` mirrors Immich v3.4.2's `Permission` enum. When Immich adds permissions,
  update the list and regenerate the schema.
- Immich has no CORS headers in production, and thumbnails can 404 briefly after upload. Smart search
  returns `400 "Smart search is not enabled"` when machine learning is off.
- When you add mock Immich behaviour, mirror real Immich, including its 403
  `Missing required permission: <perm>` responses.

## Testing expectations

- New server routes or behaviour need tests in `packages/server/test/` (helpers: `setup()`, `Client`,
  `bundle()`, `manifest()`; GitHub is faked in `helpers.ts`).
- UI changes should be checked in a real browser. Note that the Claude desktop app's browser pane blocks
  iframe navigation, so app frames will not load there. Use headless Chromium via the DevTools protocol, or a
  normal browser.
- Template or SDK packaging changes: `pnpm pack` the manifest and SDK packages, then `npm install` the
  tarballs into a copy of `templates/app-template` and run `npm run pack`.

## Docs to keep in sync

- `docs/decisions.md`: append a new `D<n>` entry for architectural decisions. Supersede old entries; don't
  rewrite them.
- `docs/developing-apps.md` **and `templates/app-template/AGENTS.md`**: SDK, manifest or app-constraint changes.
- `docs/security.md`: anything that changes what apps can or cannot do.
- `README.md`: environment variables, setup steps, milestone status.

## Gotchas

- Node 26 images have no `corepack`; the Dockerfile installs pnpm with npm.
- The container entrypoint runs as root only to `chown /data`, then drops to `node` via `su-exec`.
- The server injects `<base href>` into the shell's `index.html` (for `ICA_BASE_PATH`); the Vite dev
  plugin does the same in dev. Shell links and fetches must go through `url()` / `basePath`.
- Paths like `ICA_DATA_DIR=./data` resolve relative to the package being run (`packages/server`).
