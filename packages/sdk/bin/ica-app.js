#!/usr/bin/env node
// ica-app: create, validate and package an Immich Community App.
//   ica-app init [dir]               create a new app from the template (npx @immich-community-apps/sdk init my-app)
//   ica-app validate [dir]           validate dir/ica-app.json against the files in dir (default: dist)
//   ica-app pack [dir] [--out file]  validate, then zip dir into ica-app.zip
//   ica-app check-tag <tag> [dir]    fail unless the manifest version equals the git tag (v-prefix allowed)
import fs from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";
import { validateManifest, MANIFEST_FILE } from "@immich-community-apps/manifest";

const [cmd, ...rest] = process.argv.slice(2);
const flags = {};
const args = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith("--")) flags[rest[i].slice(2)] = rest[i + 1], i++;
  else args.push(rest[i]);
}

function walk(dir, base = dir, out = new Map()) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.set(path.relative(base, full).split(path.sep).join("/"), full);
  }
  return out;
}

function validate(dir) {
  const mf = path.join(dir, MANIFEST_FILE);
  if (!fs.existsSync(mf)) fail(`${mf} not found. Put ica-app.json in your public/ folder so it is copied into the build output.`);
  let raw;
  try { raw = JSON.parse(fs.readFileSync(mf, "utf8")); } catch (e) { fail(`${mf} is not valid JSON: ${e.message}`); }
  const files = walk(dir);
  const r = validateManifest(raw, new Set(files.keys()));
  for (const w of r.warnings) console.warn(`warning  ${w.path || "(root)"}: ${w.message}`);
  for (const e of r.errors) console.error(`error    ${e.path || "(root)"}: ${e.message}`);
  if (!r.manifest) fail(`Manifest invalid (${r.errors.length} error${r.errors.length === 1 ? "" : "s"}).`);
  return { manifest: r.manifest, files };
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

function init(dirArg) {
  const dir = path.resolve(dirArg ?? "my-immich-app");
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) fail(`${dir} already exists and is not empty.`);
  const template = new URL("../template", import.meta.url).pathname;
  if (!fs.existsSync(template)) fail("The app template is missing from this SDK install. Copy templates/app-template from the ICA repository instead.");
  const id = path.basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48).replace(/^-+|-+$/g, "") || "my-immich-app";
  const name = id.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ").slice(0, 60);
  const sdkVersion = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

  fs.cpSync(template, dir, { recursive: true });
  fs.renameSync(path.join(dir, "_gitignore"), path.join(dir, ".gitignore"));
  const edit = (rel, fn) => fs.writeFileSync(path.join(dir, rel), fn(fs.readFileSync(path.join(dir, rel), "utf8")));
  edit("package.json", (s) => {
    const pkg = JSON.parse(s);
    pkg.name = id;
    pkg.dependencies["@immich-community-apps/sdk"] = `^${sdkVersion}`;
    return JSON.stringify(pkg, null, 2) + "\n";
  });
  edit("public/ica-app.json", (s) => s.replace(/"id": "[^"]*"/, `"id": "${id}"`).replace(/"name": "[^"]*"/, `"name": "${name}"`));
  edit("README.md", (s) => s.replace(/^# .*/, `# ${name}`));

  const rel = path.relative(process.cwd(), dir) || ".";
  const cd = /^[\w./-]+$/.test(rel) ? rel : JSON.stringify(rel);
  console.log(`✔ Created ${name} in ${rel}

Next:
  cd ${cd}
  npm install
  npm run build        # typecheck + build + validate

Building with a coding agent? Open ${rel} in it and describe the app you want: AGENTS.md tells it the rules.
Publishing: tag a release, then add the "immich-community-app" topic to the GitHub repo to get listed.`);
}

switch (cmd) {
  case "init":
    init(args[0]);
    break;
  case "validate": {
    const { manifest, files } = validate(args[0] ?? "dist");
    console.log(`✔ ${manifest.id}@${manifest.version} is valid (${files.size} files)`);
    break;
  }
  case "pack": {
    const dir = args[0] ?? "dist";
    const { manifest, files } = validate(dir);
    const out = flags.out ?? "ica-app.zip";
    const entries = {};
    for (const [rel, full] of files) entries[rel] = new Uint8Array(fs.readFileSync(full));
    const zip = zipSync(entries, { level: 9 });
    fs.writeFileSync(out, zip);
    console.log(`✔ Packed ${manifest.id}@${manifest.version} → ${out} (${(zip.byteLength / 1024).toFixed(1)} KiB, ${files.size} files)`);
    break;
  }
  case "check-tag": {
    const tag = args[0];
    if (!tag) fail("usage: ica-app check-tag <tag> [dir]");
    const { manifest } = validate(args[1] ?? "dist");
    if (tag.replace(/^v/i, "") !== manifest.version) fail(`Tag ${tag} does not match manifest version ${manifest.version}`);
    console.log(`✔ Tag ${tag} matches ${manifest.version}`);
    break;
  }
  default:
    console.log("Usage: ica-app <init|validate|pack|check-tag> [dir] [--out ica-app.zip]");
    process.exit(cmd ? 1 : 0);
}
