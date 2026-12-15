# My Immich App

An [Immich Community Apps](https://github.com/nordwestt/immich-community-apps) app.

```bash
npm install
npm run dev      # dev server on http://localhost:5173 (register it in ICA with ICA_DEV_MODE=true)
npm run build    # production build in dist/, validated
npm run pack     # build + ica-app.zip
```

**Building with a coding agent?** Open this folder in Claude Code, Codex, Cursor or similar and describe the app you
want. The agent picks up [AGENTS.md](AGENTS.md), which covers the sandbox rules, the SDK and how to check its work.

**Release:** bump `version` in `public/ica-app.json`, commit, `git tag v0.1.0 && git push --tags`. The workflow attaches
`ica-app.zip` to the GitHub release.

**Get listed:** add the `immich-community-app` topic to the repository (`gh repo edit --add-topic immich-community-app`).
Within a day the app shows up on the *App Store* of every ICA. Users can also install it by pasting this repository's URL.

See the [app developer guide](https://github.com/nordwestt/immich-community-apps/blob/main/docs/developing-apps.md).
