// Regenerate ica-app.schema.json from the validator's permission data: node scripts/gen-schema.ts
import fs from "node:fs";
import { KNOWN_IMMICH_PERMISSIONS, isDeniedPermission } from "../src/index.ts";

const perms = [...KNOWN_IMMICH_PERMISSIONS].filter((p) => !isDeniedPermission(p)).sort();
const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://raw.githubusercontent.com/nordwestt/immich-community-apps/main/packages/manifest/ica-app.schema.json",
  title: "Immich Community App manifest (ica-app.json)",
  type: "object",
  required: ["id", "name", "version", "engines"],
  properties: {
    $schema: { type: "string" },
    id: { type: "string", pattern: "^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$", description: "Unique, stable app id. Lowercase letters, digits and dashes." },
    name: { type: "string", minLength: 1, maxLength: 60 },
    version: { type: "string", description: "Semver version. Must equal the GitHub release tag (a leading v is allowed in the tag)." },
    description: { type: "string", maxLength: 300 },
    author: { type: "string", maxLength: 100 },
    repository: { type: "string", pattern: "^https://" },
    homepage: { type: "string", pattern: "^https://" },
    license: { type: "string", maxLength: 60 },
    icon: { type: "string", description: "Relative path to an icon file in the bundle (SVG or PNG)." },
    entry: { type: "string", default: "index.html", description: "Relative path to the HTML entry point." },
    engines: {
      type: "object",
      required: ["ica"],
      properties: {
        ica: { type: "string", description: "Semver range of the ICA host API, e.g. ^1.0.0" },
        immich: { type: "string", description: "Semver range of supported Immich server versions, e.g. >=3.0.0 <5.0.0" },
      },
    },
    permissions: {
      type: "object",
      additionalProperties: false,
      properties: {
        immich: {
          type: "array",
          uniqueItems: true,
          description: "Immich API key permissions. ICA creates a key with exactly these for each user who approves the app.",
          items: { anyOf: [{ enum: perms }, { type: "string", pattern: "^[a-zA-Z]+(\\.[a-zA-Z]+)+$" }] },
        },
        network: {
          type: "array",
          uniqueItems: true,
          description: "Extra https origins the app may connect to and load images/media from. Shown to users as a warning.",
          items: { type: "string", pattern: "^https://(\\*\\.)?[a-z0-9-]+(\\.[a-z0-9-]+)+(:\\d{1,5})?$" },
        },
      },
    },
    navigation: {
      type: "array",
      maxItems: 10,
      items: { type: "object", required: ["label", "path"], properties: { label: { type: "string", maxLength: 40 }, path: { type: "string", pattern: "^/" } } },
    },
    settings: {
      type: "array",
      maxItems: 50,
      items: {
        type: "object",
        required: ["key", "type", "label"],
        properties: {
          key: { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_]{0,63}$" },
          type: { enum: ["string", "number", "boolean", "select"] },
          label: { type: "string" },
          description: { type: "string" },
          default: { type: ["string", "number", "boolean"] },
          min: { type: "number" },
          max: { type: "number" },
          scope: { enum: ["user", "global"], default: "user", description: "user: each user sets their own value. global: only admins set it." },
          options: { type: "array", items: { type: "object", required: ["value"], properties: { value: { type: "string" }, label: { type: "string" } } } },
        },
      },
    },
  },
};
fs.writeFileSync(new URL("../ica-app.schema.json", import.meta.url), JSON.stringify(schema, null, 2) + "\n");
console.log(`ica-app.schema.json written (${perms.length} allowed Immich permissions)`);
