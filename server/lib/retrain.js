/**
 * server/lib/retrain.js — Phase 4 retrain trigger.
 *
 * Spawns scripts/sync_cricsheet.py strictly inside seventhstump_venv, guards
 * against concurrent runs, parses the machine-readable SYNC_SUMMARY line, and
 * records the result through logRetrain() (Mongo or memory mirror).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logRetrain } from "./cacheStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const SCRIPT = path.join(ROOT, "scripts", "sync_cricsheet.py");
const SUMMARY_PREFIX = "SYNC_SUMMARY ";

let syncRunning = false;

/** venv python (PYTHON_BIN override) — the mandated execution environment. */
export function venvPython() {
  const override = (process.env.PYTHON_BIN ?? "").trim();
  if (override) return override;
  const win = path.join(ROOT, "seventhstump_venv", "Scripts", "python.exe");
  const unix = path.join(ROOT, "seventhstump_venv", "bin", "python");
  if (fs.existsSync(win)) return win;
  if (fs.existsSync(unix)) return unix;
  return null;
}

export const isSyncRunning = () => syncRunning;

export function runCricsheetSync({ dryRun = false, timeoutMs = 10 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    if (syncRunning) {
      reject(Object.assign(new Error("a Cricsheet sync is already running"), { status: 409 }));
      return;
    }
    const py = venvPython();
    if (!py || !fs.existsSync(py)) {
      reject(Object.assign(
        new Error("seventhstump_venv python not found (set PYTHON_BIN to override)"),
        { status: 500 },
      ));
      return;
    }
    syncRunning = true;
    const args = [SCRIPT];
    if (dryRun) args.push("--dry-run");
    const child = spawn(py, args, { cwd: ROOT });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => {
      clearTimeout(timer);
      syncRunning = false;
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      syncRunning = false;
      const line = out.split("\n").reverse().find((l) => l.startsWith(SUMMARY_PREFIX));
      let summary = null;
      if (line) {
        try {
          summary = JSON.parse(line.slice(SUMMARY_PREFIX.length));
        } catch {
          summary = null;
        }
      }
      resolve({ exitCode: code, dryRun, summary, stdout: out, stderr: err });
    });
  });
}

export async function recordSync(result, note = null) {
  const s = result.summary ?? {};
  return logRetrain({
    source: "api:cricsheet-sync",
    newMatchesIngested: s.new_matches ?? 0,
    datasetTotals: s.dataset_totals ?? {},
    note: note
      ?? `sync exit=${result.exitCode} dry_run=${!!result.dryRun}`
        + ` new_matches=${s.new_matches ?? "?"} new_deliveries=${s.new_deliveries ?? "?"}`,
  });
}