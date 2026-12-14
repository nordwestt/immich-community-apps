# @immich-community-apps/sdk

SDK for building [Immich Community Apps](https://github.com/nordwestt/immich-community-apps): sandboxed web apps that run next to [Immich](https://immich.app) inside the ICA container. Not affiliated with the Immich project.

```bash
npm install @immich-community-apps/sdk
```

```ts
import { defineApp } from "@immich-community-apps/sdk";
import "@immich-community-apps/sdk/style.css";

defineApp({
  routes: {
    "/": async (el, ctx) => {
      const { items } = await ctx.immich.search.smart({ query: "cat in a box" });
      el.append(...items.map((a) => Object.assign(new Image(), { src: ctx.immich.assets.thumbnailUrl(a.id) })));
    },
  },
});
```

It also includes the `ica-app` CLI: `ica-app validate dist`, `ica-app pack dist --out ica-app.zip` and `ica-app check-tag v1.2.3 dist`.

The easiest start is the [app template](https://github.com/nordwestt/immich-community-apps/tree/main/templates/app-template). The full reference is the [app developer guide](https://github.com/nordwestt/immich-community-apps/blob/main/docs/developing-apps.md).

License: MIT
