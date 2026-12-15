// Copies templates/app-template into this package as template/, for `ica-app init`.
// npm drops .gitignore from published packages, so it ships as _gitignore and init renames it back.
import fs from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const src = path.resolve(here, "../../../templates/app-template");
const dest = path.resolve(here, "../template");
const SKIP = new Set(["node_modules", "dist", "ica-app.zip", "package-lock.json"]);

fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true, filter: (p) => !SKIP.has(path.basename(p)) });
fs.renameSync(path.join(dest, ".gitignore"), path.join(dest, "_gitignore"));
console.log(`Copied ${path.relative(process.cwd(), src)} → ${path.relative(process.cwd(), dest)}`);
