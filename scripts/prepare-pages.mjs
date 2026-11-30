#!/usr/bin/env node
/**
 * Finish a Vite static build for GitHub Pages:
 *  - write an empty .nojekyll so Pages does not ignore underscore-prefixed files
 *  - copy index.html to 404.html so unknown paths still boot the SPA
 */
import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const indexHtml = join(dist, "index.html");

if (!existsSync(indexHtml)) {
  console.error("[prepare-pages] dist/index.html is missing after vite build.");
  process.exit(1);
}

copyFileSync(indexHtml, join(dist, "404.html"));
writeFileSync(join(dist, ".nojekyll"), "");
console.log("[prepare-pages] GitHub Pages artifact ready in dist/ (index.html, 404.html, .nojekyll).");
