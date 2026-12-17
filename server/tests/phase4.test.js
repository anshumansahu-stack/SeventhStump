/**
 * server/tests/phase4.test.js — Phase 4 QA suite (MLOps verification).
 *
 * Run:  node --test server/tests/phase4.test.js   (from repo root)
 *
 *  1. CLI dry-run idempotency — scripts/sync_cricsheet.py --dry-run --local-zip
 *  2. Express retrain endpoints + 409 busy-guard (live server on :5011)
 *  3. Synthetic new-match ingestion — isolated; full backup/restore in finally
 *  4. Cleanliness proof — repo left byte-identical (no dirty state)
 *
 * All Python runs strictly inside seventhstump_venv. Test 3 builds a temporary
 * Cricsheet archive with one synthetic 2027 fixture (2027-03-22, MI v CSK,
 * Wankhede, 1 over of 6 balls), runs the REAL ingestion pipeline (CSV append →
 * precompute grown-mode → CHANGELOG entry), asserts end-to-end, then restores
 * every touched file byte-exactly.
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const VENV_PY = path.join(ROOT, "seventhstump_venv", "Scripts", "python.exe");
const SYNC = path.join(ROOT, "scripts", "sync_cricsheet.py");
const MATCHES_CSV = path.join(ROOT, "matches_cleaned.csv");
const DELIVERIES_CSV = path.join(ROOT, "deliveries_cleaned.csv");
const CHANGELOG = path.join(ROOT, "CHANGELOG.md");
const DATA_DIR = path.join(ROOT, "SeventhStump", "public", "data");
const STAGING = path.join(ROOT, "raw_datasets", "cricsheet_staging");
const STAGING_ZIP = path.join(STAGING, "ipl_csv2.zip");
const STAGING_ALL = path.join(STAGING, "all_matches.csv");
const TEST_PORT = 5011;
const BASE = `http://localhost:${TEST_PORT}`;
const SYNTH_MID = "2000001";
const SYNTH_ID = 9000200;
const BASELINE_MATCHES = 1243;
const BASELINE_DELIVERIES = 295732;
const DELIVERIES_HEADER = [
  "match_id", "inning", "batting_team", "bowling_team", "over", "ball",
  "batsman", "non_striker", "bowler", "is_super_over", "wide_runs",
  "bye_runs", "legbye_runs", "noball_runs", "penalty_runs", "batsman_runs",
  "extra_runs", "total_runs", "player_dismissed", "dismissal_kind", "fielder",
];

/* ── helpers ─────────────────────────────────────────────────────────── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

const csvLines = (file) =>
  fs.readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l.trim() !== "");
const rowCount = (file) => csvLines(file).length - 1;

/** Quote-aware single-line CSV parser (fields may contain quoted commas). */
function parseLine(line) {
  const out = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

const tailRows = (file, n) => csvLines(file).slice(-n).map(parseLine);

/** Run the sync script inside seventhstump_venv; parse SYNC_SUMMARY. */
function runSync(args) {
  const r = spawnSync(VENV_PY, [SYNC, ...args], {
    cwd: ROOT, encoding: "utf8", timeout: 8 * 60 * 1000, maxBuffer: 64 * 1024 * 1024,
  });
  const line = (r.stdout ?? "").split("\n").reverse().find((l) => l.startsWith("SYNC_SUMMARY "));
  return {
    status: r.status,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
    summary: line ? JSON.parse(line.slice("SYNC_SUMMARY ".length)) : null,
  };
}

/* ── server lifecycle (tests 2a–2c) + cleanliness snapshots ──────────── */
let serverProc = null;
let serverLog = "";
let changelogHashAtStart = null;
let bundleHashesAtStart = null;

before(() => {
  changelogHashAtStart = sha(fs.readFileSync(CHANGELOG));
  bundleHashesAtStart = Object.fromEntries(
    fs.readdirSync(DATA_DIR).filter((f) => f.endsWith(".json"))
      .map((f) => [f, sha(fs.readFileSync(path.join(DATA_DIR, f)))]),
  );
  serverProc = spawn(process.execPath, ["index.js"], {
    cwd: path.join(ROOT, "server"),
    env: { ...process.env, PORT: String(TEST_PORT), ENABLE_CRICSHEET_CRON: "false", MONGO_URI: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProc.stdout.on("data", (d) => { serverLog += d; });
  serverProc.stderr.on("data", (d) => { serverLog += d; });
});

after(() => {
  try { serverProc?.kill("SIGKILL"); } catch { /* already exited */ }
});

async function waitForServer(ms = 25000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* not listening yet */ }
    if (Date.now() - t0 > ms) throw new Error(`server did not start:\n${serverLog}`);
    await sleep(400);
  }
}

/* ── 1. CLI dry-run idempotency ──────────────────────────────────────── */
test("1. CLI dry-run is idempotent — 0 new matches, nothing modified", () => {
  assert.ok(fs.existsSync(VENV_PY), "seventhstump_venv python missing");
  assert.ok(fs.existsSync(STAGING_ZIP), "staging ipl_csv2.zip missing — run sync once online");
  const bundleFiles = Object.keys(bundleHashesAtStart).sort();

  const r = runSync(["--dry-run", "--local-zip", STAGING_ZIP]);
  assert.equal(r.status, 0, `sync exit ${r.status}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`);
  assert.ok(r.summary, "SYNC_SUMMARY line missing from stdout");
  assert.equal(r.summary.dry_run, true);
  assert.equal(r.summary.new_matches, 0);
  assert.equal(r.summary.new_deliveries, 0);
  assert.equal(r.summary.next_id, 9000200);
  assert.equal(r.summary.existing.matches, BASELINE_MATCHES);
  assert.equal(r.summary.existing.deliveries, BASELINE_DELIVERIES);

  // CSVs, bundles and CHANGELOG byte-identical after the dry run
  assert.equal(rowCount(MATCHES_CSV), BASELINE_MATCHES);
  assert.equal(rowCount(DELIVERIES_CSV), BASELINE_DELIVERIES);
  assert.equal(sha(fs.readFileSync(CHANGELOG)), changelogHashAtStart, "CHANGELOG modified by dry-run");
  for (const f of bundleFiles) {
    assert.equal(sha(fs.readFileSync(path.join(DATA_DIR, f))), bundleHashesAtStart[f],
      `${f} modified by dry-run`);
  }
});

/* ── 2. Express retrain endpoints + busy-guard ───────────────────────── */
const postSync = (body) =>
  fetch(`${BASE}/api/retrain/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test("2a. GET /api/retrain/status — 200, cron off, dataset counts", async () => {
  await waitForServer();
  const r = await fetch(`${BASE}/api/retrain/status`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.status, "ok");
  assert.equal(j.cronEnabled, false);
  assert.equal(j.syncRunning, false);
  assert.equal(j.datasetMatches, BASELINE_MATCHES);
  assert.equal(j.dataset.matches, BASELINE_MATCHES);
  assert.equal(j.dataset.deliveries, BASELINE_DELIVERIES);
  assert.ok(j.latestRetrain, "expected a latestRetrain entry (startup health log)");
});

test("2b. POST /api/retrain/sync {dry_run:true} — ok + parsed summary", async () => {
  await waitForServer();
  const r = await postSync({ dry_run: true });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.exitCode, 0);
  assert.equal(j.dryRun, true);
  assert.ok(j.summary && typeof j.summary === "object", "summary must be a parsed JSON object");
  assert.equal(j.summary.new_matches, 0);
  assert.ok(Array.isArray(j.summary.seasons));
});

test("2c. concurrent POST /api/retrain/sync → 409 busy-guard", async () => {
  await waitForServer();
  const first = postSync({ dry_run: true }); // long-running venv sync
  await sleep(1200);                          // let it spawn python
  const second = await postSync({ dry_run: true });
  assert.equal(second.status, 409, "second concurrent sync must be rejected");
  const j2 = await second.json();
  assert.match(j2.error, /already running/i);
  const firstRes = await first;
  assert.equal(firstRes.status, 200);
  const j1 = await firstRes.json();
  assert.equal(j1.ok, true);
});

/* ── 3. Synthetic new-match ingestion (isolated, restored) ───────────── */
test("3. synthetic ingestion — 1 match / 6 balls end-to-end, then fully restored", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ss-phase4-"));
  const backups = [];
  const backupFile = (src) => {
    const dst = path.join(tmp, `backup_${backups.length}_${path.basename(src)}`);
    fs.copyFileSync(src, dst);
    backups.push({ src, dst });
  };
  try {
    /* ---- backup every file the run can touch ---- */
    backupFile(MATCHES_CSV);
    backupFile(DELIVERIES_CSV);
    backupFile(CHANGELOG);
    for (const f of fs.readdirSync(DATA_DIR).filter((x) => x.endsWith(".json"))) {
      backupFile(path.join(DATA_DIR, f));
    }
    backupFile(STAGING_ALL); // temp-zip extraction overwrites it in staging

    /* ---- build the synthetic Cricsheet archive (real v2.4.0 column order) ---- */
    const srcDir = path.join(tmp, "src");
    fs.mkdirSync(srcDir);
    const cols = csvLines(STAGING_ALL)[0].split(",");
    const q = (v) => {
      const s = String(v ?? "");
      return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const mkRow = (obj) => cols.map((c) => q(obj[c])).join(",");

    const balls = [
      { ball: "0.1", striker: "N Wadera", non: "AT Rayudu", runs: 1, extras: 0, wides: 0, nb: 0, nbound: 0, wkt: "", pd: "", f1: "" },
      { ball: "0.2", striker: "N Wadera", non: "AT Rayudu", runs: 4, extras: 0, wides: 0, nb: 0, nbound: 4, wkt: "", pd: "", f1: "" },
      { ball: "0.3", striker: "N Wadera", non: "Tilak Verma", runs: 0, extras: 0, wides: 0, nb: 0, nbound: 0, wkt: "bowled", pd: "N Wadera", f1: "" },
      { ball: "0.4", striker: "Tilak Verma", non: "AT Rayudu", runs: 0, extras: 1, wides: 1, nb: 0, nbound: 0, wkt: "", pd: "", f1: "" },
      { ball: "0.5", striker: "Tilak Verma", non: "AT Rayudu", runs: 6, extras: 0, wides: 0, nb: 0, nbound: 6, wkt: "", pd: "", f1: "" },
      { ball: "0.6", striker: "Tilak Verma", non: "AT Rayudu", runs: 0, extras: 0, wides: 0, nb: 0, nbound: 0, wkt: "caught", pd: "AT Rayudu", f1: "RA Jadeja" },
    ];
    fs.writeFileSync(path.join(srcDir, "all_matches.csv"),
      [cols.join(","), ...balls.map((b) => mkRow({
        match_id: SYNTH_MID, season: "2027", start_date: "2027-03-22",
        venue: "Wankhede Stadium", innings: 1, ball: b.ball, actual_delivery: "",
        batting_team: "Mumbai Indians", bowling_team: "Chennai Super Kings",
        striker: b.striker, non_striker: b.non, bowler: "RA Jadeja",
        runs_off_bat: b.runs, extras: b.extras, wides: b.wides, noballs: b.nb,
        byes: 0, legbyes: 0, penalty: 0, non_boundary: b.nbound,
        wicket_type: b.wkt, player_dismissed: b.pd, other_wicket_type: "",
        other_player_dismissed: "", fielder_1: b.f1, fielder_2: "", fielder_3: "",
      }))].join("\n") + "\n");

    const info = [
      ["season", "2027"],
      ["date", "22/03/2027"], // dayfirst slash format — exercises iso_date()
      ["venue", "Wankhede Stadium"],
      ["city", "Mumbai"],
      ["team", "Mumbai Indians"],
      ["team", "Chennai Super Kings"],
      ["toss_winner", "Chennai Super Kings"],
      ["toss_decision", "field"],
      ["player_of_match", "Tilak Verma"],
      ["umpire", "NJ Llong"],
      ["umpire", "AY Dandekar"],
      ["winner", "Mumbai Indians"],
      ["winner_runs", "20"],
    ];
    fs.writeFileSync(path.join(srcDir, `${SYNTH_MID}_info.csv`),
      ["version,2.4.0", ...info.map(([k, v]) => `info,${k},${q(v)}`)].join("\n") + "\n");

    // zip it with the venv's python (no node zip dependency)
    const zipScript = path.join(tmp, "make_zip.py");
    fs.writeFileSync(zipScript,
      "import os,sys,zipfile\nsrc,dst=sys.argv[1],sys.argv[2]\n"
      + "z=zipfile.ZipFile(dst,'w',zipfile.ZIP_DEFLATED)\n"
      + "for n in sorted(os.listdir(src)): z.write(os.path.join(src,n),n)\n"
      + "z.close()\nprint('zip written')\n");
    const tmpZip = path.join(tmp, "synthetic_ipl.zip");
    const zres = spawnSync(VENV_PY, [zipScript, srcDir, tmpZip], { encoding: "utf8" });
    assert.equal(zres.status, 0, `zip build failed: ${zres.stderr}`);

    /* ---- run the REAL ingestion pipeline (no --dry-run) ---- */
    const r = runSync(["--local-zip", tmpZip]);
    assert.equal(r.status, 0, `sync exit ${r.status}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`);
    assert.ok(r.summary);
    assert.equal(r.summary.new_matches, 1);
    assert.equal(r.summary.new_deliveries, 6);
    assert.equal(r.summary.id_range, "9000200–9000200");
    assert.deepEqual(r.summary.seasons, ["2027"]);
    assert.equal(r.summary.dataset_totals.matches, BASELINE_MATCHES + 1);
    assert.equal(r.summary.dataset_totals.deliveries, BASELINE_DELIVERIES + 6);

    /* ---- matches_cleaned.csv: 1244 rows, new row exact ---- */
    assert.equal(rowCount(MATCHES_CSV), BASELINE_MATCHES + 1);
    const mLines = csvLines(MATCHES_CSV);
    const m = Object.fromEntries(
      mLines[0].split(",").map((h, i) => [h, parseLine(mLines.at(-1))[i]]),
    );
    assert.equal(Number(m.id), SYNTH_ID);
    assert.equal(m.season, "2027");
    assert.equal(m.date, "2027-03-22"); // dayfirst slash info date normalized to ISO
    assert.equal(m["date-parsed"], "2027-03-22");
    assert.equal(m.team1, "Mumbai Indians");
    assert.equal(m.team2, "Chennai Super Kings");
    assert.equal(m.venue, "Wankhede Stadium");
    assert.equal(m.city, "Mumbai");
    assert.equal(m.toss_winner, "Chennai Super Kings");
    assert.equal(m.toss_decision, "field");
    assert.equal(m.winner, "Mumbai Indians");
    assert.equal(m.result, "runs");
    assert.equal(m.result_margin, "20");
    assert.equal(m.super_over, "N");
    assert.equal(m.match_type, "League");
    assert.equal(m.player_of_match, "Tilak Verma");
    assert.equal(m.umpire1, "NJ Llong");

    /* ---- deliveries_cleaned.csv: 295,738 rows, 21-col parity, exact mapping ---- */
    assert.equal(rowCount(DELIVERIES_CSV), BASELINE_DELIVERIES + 6);
    assert.deepEqual(csvLines(DELIVERIES_CSV)[0].split(","), DELIVERIES_HEADER); // header untouched
    const newBalls = tailRows(DELIVERIES_CSV, 6);
    assert.equal(newBalls.length, 6);
    for (const row of newBalls) {
      assert.equal(row.length, 21, "every appended delivery must have exactly 21 columns");
      assert.equal(Number(row[0]), SYNTH_ID);
      assert.equal(row[1], "1"); // inning
      assert.equal(row[9], "0"); // is_super_over
    }
    const [b1, b2, b3, b4, b5, b6] = newBalls;
    assert.deepEqual(b1.slice(4, 9), ["0", "1", "N Wadera", "AT Rayudu", "RA Jadeja"]);
    assert.equal(b1[15], "1"); assert.equal(b1[17], "1");            // batsman_runs / total_runs
    assert.equal(b2[15], "4"); assert.equal(b2[17], "4");            // boundary
    assert.equal(b3[18], "N Wadera"); assert.equal(b3[19], "bowled"); // dismissal mapping
    assert.equal(b4[10], "1"); assert.equal(b4[16], "1"); assert.equal(b4[17], "1"); // wide
    assert.equal(b5[15], "6"); assert.equal(b5[17], "6");            // six
    assert.equal(b6[18], "AT Rayudu");                               // player_dismissed
    assert.equal(b6[19], "caught");                                  // dismissal_kind
    assert.equal(b6[20], "RA Jadeja");                               // fielder

    /* ---- precompute refreshed overview.json in grown mode ---- */
    const overview = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "overview.json"), "utf8"));
    assert.equal(overview.kpi.matches, BASELINE_MATCHES + 1);
    assert.equal(overview.kpi.deliveries, BASELINE_DELIVERIES + 6);

    /* ---- CHANGELOG received the automated ingestion entry ---- */
    const cl = fs.readFileSync(CHANGELOG, "utf8");
    assert.match(cl, /### Sync — Cricsheet ingestion \(\d{4}-\d{2}-\d{2}\)/);
    assert.match(cl, /1 new match\(es\)/);
    assert.match(cl, /9000200–9000200/);
  } finally {
    /* ---- restore byte-exact originals; purge synthetic staging pollution ---- */
    for (const { src, dst } of backups) fs.copyFileSync(dst, src);
    for (const f of [path.join(STAGING, `${SYNTH_MID}_info.csv`),
      path.join(STAGING, `${SYNTH_MID}.csv`)]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

/* ── 4. Cleanliness proof ────────────────────────────────────────────── */
test("4. cleanliness — repo left byte-identical after the synthetic ingestion", () => {
  assert.equal(rowCount(MATCHES_CSV), BASELINE_MATCHES);
  assert.equal(rowCount(DELIVERIES_CSV), BASELINE_DELIVERIES);
  const overview = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "overview.json"), "utf8"));
  assert.equal(overview.kpi.matches, BASELINE_MATCHES);
  assert.equal(overview.kpi.deliveries, BASELINE_DELIVERIES);
  assert.equal(sha(fs.readFileSync(CHANGELOG)), changelogHashAtStart, "CHANGELOG not restored");
  for (const [f, h] of Object.entries(bundleHashesAtStart)) {
    assert.equal(sha(fs.readFileSync(path.join(DATA_DIR, f))), h, `${f} not restored`);
  }
  assert.ok(!fs.existsSync(path.join(STAGING, `${SYNTH_MID}_info.csv`)),
    "synthetic info file left in staging");
  // NOTE: plain "9000200" legitimately appears in the Phase 4 docs section of
  // CHANGELOG ("currently 9000200+") — the auto-ingestion entry's exact id-range
  // string is the unambiguous leak marker. (The hash check above already proves
  // byte-identity; this is belt-and-braces.)
  assert.ok(!fs.readFileSync(CHANGELOG, "utf8").includes("9000200–9000200"),
    "synthetic ingestion entry leaked into CHANGELOG");
});