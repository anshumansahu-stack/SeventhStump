/**
 * Loads the six precomputed JSON bundles (Phase 1 schemas — read-only,
 * never modified by the server).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "SeventhStump", "public", "data");

export function loadBundles() {
  const names = ["overview", "batting", "bowling", "matchups", "toss_venue", "dynamics"];
  const out = {};
  for (const n of names) {
    out[n] = JSON.parse(readFileSync(path.join(DATA_DIR, `${n}.json`), "utf8"));
  }
  return out;
}