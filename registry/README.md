# App registry

`build.ts` builds `registry.json`, the index behind ICA's **App Store**. `.github/workflows/registry.yml`
runs it nightly and publishes the result to GitHub Pages:
<https://nordwestt.github.io/immich-community-apps/registry.json> (the server's default `ICA_REGISTRY_URL`).

## What gets listed

A repository is listed if it is public, is not a fork or archived, and has the GitHub topic
**`immich-community-app`**, or if it appears in `curated.json`'s `recommended` list. Its newest stable release
must also carry an `ica-app.zip` whose `ica-app.json` passes validation and matches the release tag. The app's
icon (SVG, PNG, WebP or JPEG, at most 48 KiB) is embedded as a data URL, so the store shows it without extra requests. The build log
(on the workflow run's summary page) says why each repo was skipped.

## `curated.json`

Edited by pull request:

```json
{
  "recommended": [{ "repo": "owner/name", "categories": ["albums"] }],
  "blocked": [{ "repo": "owner/name", "reason": "Uploads photos to a third party", "severity": "critical" }]
}
```

- **`recommended`**: apps a maintainer has reviewed (code, permissions, network origins). They are shown first
  with a *Recommended* badge. Review every new release you are unsure about; a recommendation covers the repo,
  not one version.
- **`blocked`**: never listed. `critical` makes every ICA disable the app where it is installed (on its next
  update check). `deprecated` only shows a warning.

## Running locally

```bash
pnpm --filter @ica/registry test
node registry/build.ts --check                                  # validate curated.json only
GITHUB_TOKEN=$(gh auth token) node registry/build.ts --out dist/registry.json
python3 -m http.server 8765 -d dist &                            # then try it in ICA:
ICA_REGISTRY_URL=http://localhost:8765/registry.json pnpm --filter @ica/server dev
```
