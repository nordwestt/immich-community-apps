# My Immich App

An [Immich Community Apps](https://github.com/immich-community-apps/ica) app.

```bash
npm install
npm run dev      # dev server on http://localhost:5173 (register it in ICA with ICA_DEV_MODE=true)
npm run build    # production build in dist/, validated
npm run pack     # build + ica-app.zip
```

Release: bump `version` in `public/ica-app.json`, commit, `git tag v0.1.0 && git push --tags`.
The workflow attaches `ica-app.zip` to the GitHub release. Users install the app by pasting this repository's URL.

See the [app developer guide](https://github.com/immich-community-apps/ica/blob/main/docs/developing-apps.md).
