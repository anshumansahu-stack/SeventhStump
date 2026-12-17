/**
 * server/lib/dataset.js — startup indexing of the verified CSVs.
 *
 * Streams deliveries_cleaned.csv (295,732 rows) exactly once and builds:
 *   • per-match over-by-over replay frames (cumulative score, run rate,
 *     heuristic win probability, powerplay SR triggers) — innings 1–2 only
 *   • team → top batters/bowlers map (crease-duel enrichment)
 *   • league avg first-innings score, combined totals, summaries, and a
 *     default "high-scoring thriller" replay match
 * matches_cleaned.csv (1,243 rows) is small and read directly.
 *
 * Win-probability overlay (heuristic, documented in CHANGELOG):
 *   1st inn: wp = sigmoid((projected score − league avg 1st inn) / 35)
 *   2nd inn: chase par = S1 + max(6, S1·venueBias/200);
 *            wp_chase = sigmoid((chasePar − projected) / 25)
 *   Projection uses current RR with a wicket-decay factor
 *   wf = 0.75 + 0.25·(10 − wkts)/10. A replay overlay, not a production model.
 */
import { createReadStream } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import csvParser from "csv-parser";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const BOWLER_CREDIT = new Set(["caught", "bowled", "lbw", "caught and bowled", "stumped"]);

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const sigmoid = (x) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));
const round2 = (v) => Math.round(v * 100) / 100;

function streamCsv(file) {
  return createReadStream(path.join(ROOT, file)).pipe(csvParser());
}

async function readMatchesCsv() {
  const rows = [];
  await new Promise((resolve, reject) => {
    streamCsv("matches_cleaned.csv")
      .on("data", (r) => rows.push(r))
      .on("end", resolve)
      .on("error", reject);
  });
  return rows;
}

export async function loadDataset(bundles) {
  const raw = await readMatchesCsv();
  const matches = raw.map((m) => ({
    id: Number(m.id),
    season: m.season,
    date: m.date,
    city: m.city,
    venue: m.venue,
    team1: m.team1,
    team2: m.team2,
    tossWinner: m.toss_winner || null,
    tossDecision: m.toss_decision || null,
    winner: m.winner || null,
    result: m.result || null,
    resultMargin: m.result_margin != null && m.result_margin !== "" ? Number(m.result_margin) : null,
    targetOvers: m.target_overs != null && m.target_overs !== "" ? Number(m.target_overs) : null,
    method: m.method || null,
    totalRuns: null,
    inningsSummary: [],
  }));
  const matchIndex = new Map(matches.map((m) => [m.id, m]));

  // ── single streaming pass over deliveries ──────────────────────────────
  const frameAgg = new Map();      // `${id}|${inning}|${over}` → aggregate
  const inningsTotals = new Map(); // id → { 1: {team,runs,wkts,balls}, 2: {...} }
  const teamBat = new Map();       // team → Map(batsman → {runs,balls})
  const teamBowl = new Map();      // team → Map(bowler → {wickets,balls})
  let deliveriesCount = 0;

  await new Promise((resolve, reject) => {
    streamCsv("deliveries_cleaned.csv")
      .on("data", (r) => {
        deliveriesCount += 1;
        const id = Number(r.match_id);
        const inning = Number(r.inning);
        const isSuperOver = r.is_super_over === "1" || inning > 2;
        if (isSuperOver) return; // frames + team maps cover innings 1–2 only
        const runs = num(r.total_runs);
        const batRuns = num(r.batsman_runs);
        const legal = r.wide_runs === "0" && r.noball_runs === "0";
        const dismissed = Boolean(r.player_dismissed);

        // team → player aggregates (Q1b / bowler-credited conventions)
        let tb = teamBat.get(r.batting_team);
        if (!tb) { tb = new Map(); teamBat.set(r.batting_team, tb); }
        const be = tb.get(r.batsman) ?? { runs: 0, balls: 0 };
        be.runs += batRuns;
        be.balls += 1;
        tb.set(r.batsman, be);

        let tw = teamBowl.get(r.bowling_team);
        if (!tw) { tw = new Map(); teamBowl.set(r.bowling_team, tw); }
        const we = tw.get(r.bowler) ?? { wickets: 0, balls: 0 };
        we.balls += 1;
        if (BOWLER_CREDIT.has(r.dismissal_kind)) we.wickets += 1;
        tw.set(r.bowler, we);

        // innings totals
        let it = inningsTotals.get(id);
        if (!it) { it = {}; inningsTotals.set(id, it); }
        let ii = it[inning];
        if (!ii) { ii = { team: r.batting_team, runs: 0, wkts: 0, balls: 0 }; it[inning] = ii; }
        ii.runs += runs;
        if (legal) ii.balls += 1;
        if (dismissed) ii.wkts += 1;

        // over-by-over frame aggregate
        const key = `${id}|${inning}|${r.over}`;
        let a = frameAgg.get(key);
        if (!a) {
          a = {
            id, inning, over: Number(r.over),
            battingTeam: r.batting_team, bowlingTeam: r.bowling_team, bowler: r.bowler,
            runs: 0, wkts: 0, legalBalls: 0, batRuns: 0,
          };
          frameAgg.set(key, a);
        }
        a.runs += runs;
        if (dismissed) a.wkts += 1;
        if (legal) a.legalBalls += 1;
        a.batRuns += batRuns;
      })
      .on("end", resolve)
      .on("error", reject);
  });

  // ── league avg 1st-innings score (before frame finalization) ───────────
  const firstInnings = [];
  for (const m of matches) {
    const it = inningsTotals.get(m.id);
    const s1 = it?.[1]?.runs ?? null;
    const s2 = it?.[2]?.runs ?? null;
    if (s1 != null && s2 != null) {
      firstInnings.push(s1);
      m.totalRuns = s1 + s2;
    }
  }
  const leagueAvgFirstInnings = firstInnings.length
    ? Math.round(firstInnings.reduce((a, b) => a + b, 0) / firstInnings.length)
    : 165;

  // ── finalize frames per match (cumulative score, RR, WP, PP triggers) ──
  const byMatch = new Map();
  for (const a of frameAgg.values()) {
    let arr = byMatch.get(a.id);
    if (!arr) { arr = []; byMatch.set(a.id, arr); }
    arr.push(a);
  }
  const venueBiasOf = (venue) => {
    const rec = bundles?.toss_venue?.q3b_venues?.find((v) => v.venue === venue);
    return rec ? rec.chasing_bias : 0;
  };

  const framesByMatch = new Map();
  for (const m of matches) {
    const agg = (byMatch.get(m.id) ?? []).sort(
      (a, b) => a.inning - b.inning || a.over - b.over,
    );
    const it = inningsTotals.get(m.id);
    const s1 = it?.[1]?.runs ?? null;
    const targetOvers = m.targetOvers ?? 20;
    const bias = venueBiasOf(m.venue);
    m.inningsSummary = it
      ? [1, 2].filter((i) => it[i]).map((i) => ({
          inning: i,
          team: it[i].team,
          runs: it[i].runs,
          wickets: it[i].wkts,
          rr: it[i].balls > 0 ? round2((it[i].runs * 6) / it[i].balls) : 0,
        }))
      : [];

    let prevInning = null;
    let cum = 0, cumW = 0, ballsCum = 0;
    let ppBalls = 0, ppRuns = 0, c125 = false, c150 = false;
    const frames = [];
    for (const a of agg) {
      if (a.inning !== prevInning) {
        cum = 0; cumW = 0; ballsCum = 0;
        ppBalls = 0; ppRuns = 0; c125 = false; c150 = false;
        prevInning = a.inning;
      }
      cum += a.runs;
      cumW += a.wkts;
      ballsCum += a.legalBalls;
      const ballsLeft = Math.max(0, targetOvers * 6 - ballsCum);
      const rr = ballsCum > 0 ? (cum * 6) / ballsCum : 0;
      const wf = 0.75 + (0.25 * (10 - cumW)) / 10;
      const proj = cum + ((rr * ballsLeft) / 6) * wf;

      let wpBat;
      if (a.inning === 1) {
        wpBat = sigmoid((proj - leagueAvgFirstInnings) / 35);
      } else {
        const base = s1 ?? leagueAvgFirstInnings;
        const chasePar = base + Math.max(6, (base * bias) / 200);
        wpBat = 1 - sigmoid((chasePar - proj) / 25);
      }

      let ppSR = null;
      let ppTrigger = null;
      if (a.inning === 1 && a.over <= 5) {
        ppBalls += a.legalBalls;
        ppRuns += a.batRuns;
        if (ppBalls > 0) {
          ppSR = round2((ppRuns / ppBalls) * 100);
          if (!c150 && ppSR >= 150) {
            c150 = true; c125 = true;
            ppTrigger = "PP SR crossed 150 — inflection bin (64.6% historical win)";
          } else if (!c125 && ppSR >= 125) {
            c125 = true;
            ppTrigger = "PP SR crossed 125 — break-even bin (50.9% historical win)";
          }
        }
      }

      frames.push({
        x: a.inning * 20 + a.over,
        inning: a.inning,
        over: a.over,
        battingTeam: a.battingTeam,
        bowlingTeam: a.bowlingTeam,
        bowler: a.bowler,
        runsInOver: a.runs,
        wicketsInOver: a.wkts,
        scoreAfter: `${cum}/${cumW}`,
        rr: round2(rr),
        wpBattingFirst: Math.round(wpBat * 1000) / 1000,
        wpPct: Math.round(wpBat * 1000) / 10, // 0–100 scale (Phase 3 tests + UI convenience)
        ppSR,
        ppTrigger,
      });
    }
    framesByMatch.set(m.id, frames);
  }

  // ── team → top players (crease-duel enrichment) ─────────────────────────
  const teamPlayers = {};
  for (const team of new Set([...teamBat.keys(), ...teamBowl.keys()])) {
    const batters = [...(teamBat.get(team) ?? new Map()).entries()]
      .map(([name, e]) => ({ name, runs: e.runs, balls: e.balls }))
      .sort((a, b) => b.runs - a.runs)
      .slice(0, 5);
    const bowlers = [...(teamBowl.get(team) ?? new Map()).entries()]
      .map(([name, e]) => ({ name, wickets: e.wickets, balls: e.balls }))
      .sort((a, b) => b.wickets - a.wickets)
      .slice(0, 5);
    teamPlayers[team] = { batters, bowlers };
  }

  // ── summaries + default "high-scoring thriller" ─────────────────────────
  const summaries = matches.map((m) => ({
    id: m.id, season: m.season, date: m.date, venue: m.venue, city: m.city,
    team1: m.team1, team2: m.team2, winner: m.winner, result: m.result,
    resultMargin: m.resultMargin, totalRuns: m.totalRuns,
  }));
  const byTotal = summaries
    .filter((s) => s.totalRuns != null)
    .sort((a, b) => b.totalRuns - a.totalRuns);
  const thriller =
    byTotal.find((s) => s.resultMargin == null || Math.abs(s.resultMargin) <= 20)
    ?? byTotal[0]
    ?? null;

  return {
    matches,
    matchIndex,
    framesByMatch,
    teamPlayers,
    leagueAvgFirstInnings,
    defaultMatchId: thriller?.id ?? matches[0]?.id ?? null,
    summaries,
    deliveriesCount,
  };
}