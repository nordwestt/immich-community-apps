# Immich Community Apps (ICA)

**One extra container next to [Immich](https://immich.app) that lets you discover, install and use community-built
apps.** Think HACS, but for Immich, and sandboxed.

![ICA: the home screen, dock and App Store, with the Frame, Album Wizard and Minigames apps](docs/images/showcase.jpg)

- **Browse and install apps** found automatically on GitHub, with stars, downloads and release dates, reviewed apps listed first. Or paste any repository URL. You get updates, rollback and compatibility checks.
- **Least-privilege by design.** Each app gets its *own* Immich API key, scoped to exactly what it asked for and what you approved. Immich itself enforces it.
- **Sandboxed.** Apps run in an isolated iframe with no network access of their own, no access to your session and no access to the container.
- **Simple for developers.** An app is a static web app plus a JSON manifest. The SDK is about 3.5 KB gzipped. Use any framework.
- **Light.** One Node.js container, about 64 MB, with SQLite. No extra database, no container per app, no Immich fork.

> Status: **early MVP** (milestones 1–5 implemented, see below). Not affiliated with the Immich project.

## 🫵 We need YOU

Immich does a great job of keeping your photos safe. ICA is about everything you might want to *do* with them,
and the people who know what that is are you: the ones with the photo libraries.

Have you ever thought "I wish Immich could…"? That's an app. Build it, and everyone running ICA can install it
with one click. No pull request to Immich, no fork, no waiting for a roadmap.

**Some apps nobody has built yet** (take one!):

- 🗺️ **Trip recap**: pick a trip, get a map of where you went with the best photo from each stop
- 👶 **Growing up**: the same person, one photo per month, played as a timelapse
- 🧹 **Library cleanup**: find near-duplicates, screenshots and blurry shots, and archive them in bulk
- 🎂 **Birthdays**: on someone's birthday, show a "through the years" collage of them
- 🧩 **Who's that?**: a guessing game with faces from your own family photos
- 📝 **Caption helper**: go through photos without a description and add them fast, keyboard only
- 📅 **Year in review**: your year in photos, by month, ready to show at the holiday dinner

Or something only you would think of. Small and personal is perfect.

### You don't need to be a web developer

An app is a static web page plus a small JSON file, and every new project comes with an `AGENTS.md` that teaches
your coding agent (Claude Code, Codex, Cursor, Copilot, …) the rules. So making one looks like this:

```bash
npx @immich-community-apps/sdk init trip-recap && cd trip-recap && npm install
claude   # or codex, cursor, …
```

> Build an app where I pick a date range, it finds the photos taken in that time, puts the places on a map, and
> lets me make an album from the ones I select.

Then ask the agent to run `npm run pack` and upload the zip in ICA (**App Store → Upload .zip**). That's your app,
running on your own photos.

### Share it

Push it to GitHub, tag a release (the template's workflow builds the package), and add the
**`immich-community-app`** topic to the repository. It shows up in every ICA's App Store by the next morning.

Not ready to build? [Open an issue](https://github.com/nordwestt/immich-community-apps/issues) with your app idea, or
help by trying apps and reporting what breaks. Everything helps.

👉 [Build an app](#build-an-app) · [Developer guide](docs/developing-apps.md) · [Registry rules](registry/README.md)

## Install

Add the service to the compose file you use for Immich (full example: [docker-compose.example.yml](docker-compose.example.yml)):

```yaml
  immich-community-apps:
    image: ghcr.io/immich-community-apps/ica:latest   # or: build: path/to/this/repo
    environment:
      IMMICH_URL: http://immich-server:2283
    volumes:
      - ./ica-data:/data
    ports:
      - "2284:2284"
    restart: always
```

Open `http://<host>:2284` and sign in with your Immich account. Immich administrators can install apps.

`IMMICH_URL` is optional. If you leave it out, ICA asks for the Immich URL the first time you open it and stores
it in `/data`; Immich administrators can change it later in *Settings*. When `IMMICH_URL` is set, it always wins
and the URL can't be changed in the UI.

| Variable | Default | Purpose |
|---|---|---|
| `IMMICH_URL` | – (asked for in the UI) | How ICA reaches Immich (internal URL). Overrides the URL set in the UI |
| `IMMICH_PUBLIC_URL` | – | Browser URL of Immich, for "Open in Immich" links |
| `PORT` | `2284` | HTTP port |
| `ICA_BASE_PATH` | – | Serve under a sub-path, e.g. `/apps` |
| `GITHUB_TOKEN` | – | Raises the GitHub API limit (60 → 5,000 requests/hour) |
| `ICA_REGISTRY_URL` | the [public registry](registry/) | App index for the *App Store*. Set to empty to turn it off |
| `ICA_UPDATE_CHECK_HOURS` | `6` | Background update checks (`0` = off) |
| `ICA_STORAGE_QUOTA_MB` | `5` | Storage per app per user |
| `ICA_ALLOW_PRERELEASE` | `false` | Offer prerelease versions |
| `ICA_SECRET` | auto (`/data/secret`) | Key for encrypting stored tokens and signing media URLs |
| `ICA_DEV_MODE` | `false` | Allow registering app dev servers |

ICA needs outbound HTTPS to GitHub only when installing or updating apps. Read the [security model](docs/security.md) before installing third-party apps.

## Build an app

```bash
npx @immich-community-apps/sdk init my-app && cd my-app && npm install && npm run dev
```

The new project contains an `AGENTS.md`, so you can open it in a coding agent (Claude Code, Codex, Cursor, …) and
describe the app you want. To get it listed, tag a release and add the `immich-community-app` topic to the repository.

```ts
import { defineApp } from "@immich-community-apps/sdk";

defineApp({
  routes: {
    "/": async (el, ctx) => {
      const { items } = await ctx.immich.search.smart({ query: "cat in a box" });
      el.append(...items.map((a) => Object.assign(new Image(), { src: ctx.immich.assets.thumbnailUrl(a.id) })));
      await ctx.storage.set("lastQuery", "cat in a box");
    },
  },
});
```

See the **[app developer guide](docs/developing-apps.md)** and the example **[Album Wizard](examples/album-wizard)**.

## Repository layout

| Path | What |
|---|---|
| `packages/server` | Host server: Hono + `node:sqlite`, run directly by Node (no build) |
| `packages/web` | Host UI shell (Svelte 5) |
| `packages/sdk` | `@immich-community-apps/sdk`: app SDK, base styles, `ica-app` CLI (validate/pack) |
| `packages/manifest` | `@immich-community-apps/manifest`: manifest validation, permissions, JSON Schema |
| `examples/album-wizard` | Example app: natural-language search → album |
| `templates/app-template` | Starter for new apps (`ica-app init`), including the release workflow and an `AGENTS.md` for coding agents |
| `registry/` | Builds the app index nightly from GitHub, plus the hand-curated `recommended` and `blocked` lists |
| `dev/mock-immich` | Fake Immich API for tests and local development |
| `docs/` | [Proposal](docs/proposal.md), [decisions](docs/decisions.md), [research](docs/research), [security](docs/security.md) |

## Develop ICA itself

```bash
pnpm install
pnpm --filter @immich-community-apps/sdk build
PORT=2283 node dev/mock-immich/server.ts            # fake Immich: admin@example.com / admin
cp .env.example .env && pnpm --filter @ica/server dev  # API on :2284
pnpm --filter @ica/web dev                          # UI with hot reload on :5180
pnpm --filter @ica/server test                      # server tests (against the mock)
```

**Releasing the SDK.** `@immich-community-apps/sdk` and `@immich-community-apps/manifest` are published to npm by `.github/workflows/publish-npm.yml`. Bump `version` in the package's `package.json` (manifest first, if the SDK needs new manifest code) and push to `main`. Versions already on npm are skipped.

## Milestones

| # | Milestone | State |
|---|---|---|
| 1 | Core: container, web UI, Immich sign-in and status, SQLite | ✅ |
| 2 | Runtime: manifest, sandboxed frames, SDK and bridge, routing, per-app keys, storage, settings | ✅ |
| 3 | Management: GitHub install, upload, enable/disable, update and rollback, uninstall, compatibility, registry | ✅ |
| 4 | Developer experience: SDK docs, template with release workflow, dev mode, CLI, JSON Schema | ✅ |
| 5 | Album Wizard: smart search → select → create or extend album, history, settings | ✅ |

Next steps and ideas: [proposal §11](docs/proposal.md#11-future-extensions).

## License

Host: AGPL-3.0 (like Immich). SDK and manifest packages: MIT, so apps can use any license.
