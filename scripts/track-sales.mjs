#!/usr/bin/env node
// Accumulates sales between CI runs (see sales-tracker.mjs) and writes the site's summary.
//
// The state lives in Supabase (table sales_state, one jsonb row — supabase/schema.sql) when
// SUPABASE_SERVICE_ROLE_KEY and SUPABASE_URL (or VITE_SUPABASE_URL) are set; otherwise in the
// --state file (local runs). A missing row starts a new history; a failed load is an error,
// never a reset. The site only gets the summary (public/data/sales.json).
//
// Usage:
//   node scripts/track-sales.mjs --orders <orders.json> --out public/data/sales.json \
//     [--market-dir public/data/market] [--state <state.json>]
//   <orders.json> comes from `fetch-orderbook.mjs --orders-out`.
//   Locally with Supabase: node --env-file=.env.local scripts/track-sales.mjs ...

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { advance, marketFiles, summarize } from "./sales-tracker.mjs";

function arg(name, required = true) {
  const i = process.argv.indexOf(name);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  if (!v && required) throw new Error(`missing ${name}`);
  return v;
}

/** State storage: Supabase table sales_state when the service key is set, else a local file. */
function stateStore() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    const endpoint = `${url.replace(/\/$/, "")}/rest/v1/sales_state`;
    const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    return {
      name: "Supabase sales_state",
      async load() {
        const res = await fetch(`${endpoint}?id=eq.1&select=state`, { headers });
        if (!res.ok) throw new Error(`load sales_state → HTTP ${res.status}: ${await res.text()}`);
        const rows = await res.json();
        return rows.length > 0 ? rows[0].state : null;
      },
      async save(state) {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({ id: 1, state, updated_at: new Date().toISOString() }),
        });
        if (!res.ok) throw new Error(`save sales_state → HTTP ${res.status}: ${await res.text()}`);
      },
    };
  }
  const path = arg("--state", false);
  if (!path) throw new Error("no Supabase service key and no --state file");
  return {
    name: path,
    load: () => readJson(path),
    save: (state) => writeFile(path, JSON.stringify(state)),
  };
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

/** One file per item ({type_id}.json); files of items that no longer have data are removed. */
async function writeMarketFiles(dir, files) {
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(dir)) if (name.endsWith(".json")) await rm(join(dir, name));
  for (const [type, file] of Object.entries(files)) await writeFile(join(dir, `${type}.json`), JSON.stringify(file));
}

async function main() {
  const store = stateStore();
  const now = await readJson(arg("--orders"));
  if (!now) throw new Error("orders file not found — run fetch-orderbook.mjs --orders-out first");
  const prev = await store.load();
  if (!prev) console.log(`track-sales: no previous state in ${store.name} — starting a new history`);

  const state = advance(prev, now);
  const summary = summarize(state);
  await store.save(state);
  await writeFile(arg("--out"), JSON.stringify(summary));
  const marketDir = arg("--market-dir", false);
  if (marketDir) await writeMarketFiles(marketDir, marketFiles(state));
  const days = (Date.parse(state.last_run) - Date.parse(state.started_at)) / 86_400_000;
  console.log(
    `track-sales: ${Object.keys(state.orders).length} orders tracked, ` +
      `${Object.keys(summary.items).length} items with sales, history ${days.toFixed(1)} days`,
  );
}

main().catch((err) => {
  console.error("track-sales: error —", err.message);
  // In CI the step may fail without failing the run: surface it on the run page.
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=Track sales::${err.message}`);
  process.exit(1);
});
