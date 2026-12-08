#!/usr/bin/env node
// Fallback snapshot of the echoes.mobi static dataset.
//
// The old /api/v2/* endpoints were retired on 2026-10-28. The app now loads
// https://echoes.mobi/data/*.json live from the browser (CORS is open), and falls
// back to this snapshot in public/data/ (same-origin; Vite copies public/ into dist/)
// if echoes.mobi is unavailable. CI refreshes the snapshot on every deploy.
//
// Usage:
//   node scripts/fetch-data.mjs              — always download fresh
//   node scripts/fetch-data.mjs --if-missing — skip if every file is already present

import { mkdir, writeFile, access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, "..", "public", "data");

// Cloudflare may answer 403 without a browser User-Agent.
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const BASE = "https://echoes.mobi/data";

// file → top-level key that must be present (null = any non-empty object)
const FILES = {
  "blueprints.json": "blueprints",
  "re-recipes.json": "recipes",
  "skills.json": "by_material_attr",
  // Reverse-engineering skills (success rate, time).
  "re-skills.json": "by_rate_attr",
  "names.en.json": "items",
  "items.json": null,
  // Structures, facility modules and corp tech (material / success-rate bonuses).
  "facilities.json": "buildings",
  // Weekly average trade prices — only a reference for the cheap-orders page.
  "prices.json": "prices",
};

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function fetchFile(file, requiredKey) {
  const res = await fetch(`${BASE}/${file}`, {
    headers: { Accept: "application/json", "User-Agent": UA },
  });
  if (!res.ok) throw new Error(`GET ${file} → HTTP ${res.status}`);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`GET ${file} → not JSON`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`GET ${file} → expected an object`);
  }
  if (requiredKey ? !(requiredKey in data) : Object.keys(data).length === 0) {
    throw new Error(`GET ${file} → missing "${requiredKey ?? "entries"}"`);
  }
  return text;
}

async function main() {
  const ifMissing = process.argv.includes("--if-missing");
  await mkdir(OUT_DIR, { recursive: true });

  if (ifMissing) {
    const present = await Promise.all(Object.keys(FILES).map((f) => exists(join(OUT_DIR, f))));
    if (present.every(Boolean)) {
      console.log("fetch-data: all files present, skipping (--if-missing)");
      return;
    }
  }

  for (const [file, key] of Object.entries(FILES)) {
    const text = await fetchFile(file, key);
    await writeFile(join(OUT_DIR, file), text);
    console.log(`fetch-data: ${file} ← ${text.length} bytes`);
  }
}

main().catch((err) => {
  console.error("fetch-data: error —", err.message);
  process.exit(1);
});
