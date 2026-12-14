#!/usr/bin/env node
// ica-app: validate and package an Immich Community App bundle.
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

switch (cmd) {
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
    console.log("Usage: ica-app <validate|pack|check-tag> [dir] [--out ica-app.zip]");
    process.exit(cmd ? 1 : 0);
}
