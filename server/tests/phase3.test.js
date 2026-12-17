/**
 * server/tests/phase3.test.js — Phase 3 backend contract tests.
 *
 * Built-in runner (no test-framework dependency):
 *   node --test server/tests/phase3.test.js
 *
 * The suite reuses a server already listening on :5000 (e.g. `npm run dev`),
 * otherwise it spawns `node index.js` from server/ and waits for the dataset
 * index (~15 s streaming pass). MONGO_URI blank → memory mode (zero-crash
 * fallback under test implicitly). CRICKET_API_KEY blank → deterministic
 * `upcoming` preview path.
 *
 * Spec reconciliation (asserted honestly, not by bending the server):
 *  • route: the canonical router path is "/matchups" (leading slash is
 *    required by the frontend's navigate({ pathname })); tests accept the
 *    resolved target with or without the slash.
 *  • 33.3%: the exact verified H2H value is 33.33% (4/12); the answer summary
 *    text carries "33.3" and metrics.dismissal_rate === 33.33.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(__dirname, "..");
const BASE = process.env.TEST_API_URL ?? "http://localhost:5000";

let child = null;
let childExited = false;

async function isUp() {
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

async function waitForUp(timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (childExited) throw new Error(`server exited early (code ${child.exitCode})`);
    if (await isUp()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server did not become healthy within timeout");
}

/* NOTE: plain before(fn) — Node v24's before(options, fn) overload silently
   fails to register the hook (verified by probe); waitForUp carries its own
   110 s cap instead. */
before(async () => {
  if (await isUp()) return; // reuse an already-running server (npm run dev)
  child = spawn(process.execPath, ["index.js"], {
    cwd: SERVER_DIR,
    stdio: "ignore",
  });
  child.on("exit", () => {
    childExited = true;
  });
  await waitForUp(110_000);
});

after(() => {
  if (child && !childExited) child.kill();
});

/* ── 1. Health ─────────────────────────────────────────────────────────── */
test("GET /api/health returns 200 with status ok", async () => {
  const res = await fetch(`${BASE}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, "ok");
  assert.ok(["mongodb", "memory"].includes(body.dbMode), `dbMode is ${body.dbMode}`);
  assert.equal(body.datasetMatches, 1243);
  assert.equal(body.deliveries, 295732);
});

/* ── 2. Live (cached fixture / preview with enrichment) ────────────────── */
test("GET /api/live returns cached fixture data with valid enrichment", async () => {
  const res = await fetch(`${BASE}/api/live`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(["live", "upcoming"].includes(body.status), `status is ${body.status}`);
  assert.ok(body.lastFetchedAt, "lastFetchedAt present");
  assert.ok(body.match, "match fixture present");

  // second call must come back through the cache layer with the same shape
  const res2 = await fetch(`${BASE}/api/live`);
  assert.equal(res2.status, 200);
  const body2 = await res2.json();
  assert.ok(body2.lastFetchedAt);

  const enr = body.enrichment;
  assert.ok(enr, "enrichment object present");

  // venueBias — Q3b record for the fixture venue
  assert.ok(enr.venueBias, "venueBias present");
  assert.equal(typeof enr.venueBias.chasing_bias, "number");
  assert.equal(typeof enr.venueBias.chase_win_pct, "number");
  assert.equal(typeof enr.venueBias.matches, "number");

  // topMatchup — spec-named alias of the verified crease duel (matchups.json)
  assert.ok(enr.topMatchup, "topMatchup present");
  assert.equal(typeof enr.topMatchup.bowler, "string");
  assert.equal(typeof enr.topMatchup.batsman, "string");
  assert.equal(typeof enr.topMatchup.next_match_dismissal_prob, "number");
  assert.ok(
    enr.topMatchup.next_match_dismissal_prob >= 0 &&
    enr.topMatchup.next_match_dismissal_prob <= 1,
    "topMatchup prob within [0,1]",
  );

  // Q4 inflection carried alongside
  assert.equal(enr.q4?.bins?.length, 4);
});

/* ── 3. Replay index + chronological frames ────────────────────────────── */
test("GET /api/replay/matches returns indexed historical matches", async () => {
  const res = await fetch(`${BASE}/api/replay/matches?limit=5`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.total, 1243);
  assert.ok(body.returned >= 1 && body.returned <= 5);
  assert.ok(Array.isArray(body.matches) && body.matches.length > 0);
  assert.ok(body.defaultMatchId, "defaultMatchId (high-scoring thriller) present");
  const m = body.matches[0];
  for (const key of ["id", "season", "date", "venue", "team1", "team2", "totalRuns"]) {
    assert.ok(key in m, `match summary has ${key}`);
  }
  // thriller-first ordering
  for (let i = 1; i < body.matches.length; i += 1) {
    assert.ok(body.matches[i - 1].totalRuns >= body.matches[i].totalRuns);
  }
});

test("GET /api/replay/:matchId returns chronological frames, win probabilities in [0,100]", async () => {
  const list = await (await fetch(`${BASE}/api/replay/matches?limit=1`)).json();
  const id = list.defaultMatchId;

  const res = await fetch(`${BASE}/api/replay/${id}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.match.id, id);
  assert.ok(body.frameCount > 0, "frames indexed");
  assert.equal(body.frames.length, body.frameCount);
  assert.ok(body.enrichment.venueBias, "venue bias enrichment present");
  assert.ok(body.enrichment.leagueAvgFirstInnings > 0);

  let prevInning = 0;
  let prevOver = -1;
  let prevX = -1;
  for (const f of body.frames) {
    // chronological: innings never go backwards, overs strictly increase
    // within an innings, x (= inning*20 + over) strictly increases
    assert.ok(f.inning >= prevInning, "innings never go backwards");
    if (f.inning === prevInning) {
      assert.ok(f.over > prevOver, `over ${f.over} must exceed previous ${prevOver}`);
    } else {
      assert.ok(f.over >= 0, "new innings starts at a valid over");
    }
    assert.ok(f.x > prevX, "x strictly increases");
    prevX = f.x;
    prevInning = f.inning;
    prevOver = f.over;

    // win probability on both scales
    assert.ok(f.wpBattingFirst >= 0 && f.wpBattingFirst <= 1, "wp fraction within [0,1]");
    assert.ok(f.wpPct >= 0 && f.wpPct <= 100, "wp percent within [0,100]");

    // frame shape
    assert.match(f.scoreAfter, /^\d+\/\d+$/);
    assert.equal(typeof f.runsInOver, "number");
    assert.equal(typeof f.rr, "number");
  }

  // 404 contract for unknown ids
  const bad = await fetch(`${BASE}/api/replay/999999999`);
  assert.equal(bad.status, 404);
});

/* ── 4. NL ask router ──────────────────────────────────────────────────── */
test("POST /api/ask resolves 'Chahal vs Raina' to matchups with the 33.3% rate", async () => {
  const res = await fetch(`${BASE}/api/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: "Chahal vs Raina" }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.matched, true);
  assert.ok(
    ["/matchups", "matchups"].includes(body.route),
    `route resolves to matchups, got ${body.route}`,
  );
  assert.match(body.route, /matchups$/);
  assert.equal(body.filters.bowler, "YS Chahal");
  assert.equal(body.filters.batter, "SK Raina");

  // 33.3% dismissal rate in the payload (exact verified value 33.33 = 4/12;
  // the human-readable summary carries "33.3")
  assert.equal(body.metrics.dismissal_rate, 33.33);
  assert.equal(body.metrics.dismissals, 4);
  assert.equal(body.metrics.meetings, 12);
  assert.ok(body.answerSummary.includes("33.3"), "answerSummary carries the 33.3% rate");
  assert.ok(
    body.metrics.next_match_dismissal_prob > 0 &&
    body.metrics.next_match_dismissal_prob < 1,
    "model probability present and valid",
  );
});