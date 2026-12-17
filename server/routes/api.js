/**
 * server/routes/api.js — Phase 3 REST surface.
 *   GET  /api/health            → { status, dbMode, datasetMatches, … }
 *   GET  /api/live              → cached live match (CricketData.org, 60s window)
 *                                 or structured `upcoming` preview (bundles-enriched)
 *   GET  /api/replay/matches    → indexed historical match list (filters + default thriller)
 *   GET  /api/replay/:matchId   → over-by-over frames + WP overlay + venue bias + PP triggers
 *   POST /api/ask               → { query } → { route, filters, answerSummary, metrics }
 */
import { Router } from "express";
import { cacheGet, cacheSet, getDbMode, getLatestRetrain } from "../lib/cacheStore.js";
import { runCricsheetSync, recordSync, isSyncRunning } from "../lib/retrain.js";

const REFRESH_MS = 60_000; // live-feed refresh window (per spec)

export function buildApiRouter({ dataset, bundles, ask, startedAt }) {
  const router = Router();
  const q4 = bundles.dynamics.q4_powerplay;
  const q4Enrich = {
    bins: q4.sr_bins,
    inflectionBin: "125-150",
    topBin: q4.sr_bins[q4.sr_bins.length - 1],
    correlations: q4.correlations,
  };
  const pairMap = new Map(bundles.matchups.pairs.map((p) => [`${p.bowler}|${p.batsman}`, p]));

  const venueBiasFor = (venue) =>
    bundles.toss_venue.q3b_venues.find((v) => v.venue === venue) ?? null;

  /* Crease duel: teamA's top run-scorer vs teamB's top wicket-taker, resolved
     through the verified H2H + EB probability from matchups.json. */
  const creaseDuel = (teamA, teamB) => {
    const bat = dataset.teamPlayers[teamA]?.batters?.[0];
    const bowl = dataset.teamPlayers[teamB]?.bowlers?.[0];
    if (!bat || !bowl) return null;
    const p = pairMap.get(`${bowl.name}|${bat.name}`);
    if (!p) return null;
    return {
      bowler: p.bowler, batsman: p.batsman,
      dismissals: p.dismissals, meetings: p.meetings, balls: p.balls,
      dismissal_rate: p.dismissal_rate,
      next_match_dismissal_prob: p.next_match_dismissal_prob,
    };
  };

  router.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      dbMode: getDbMode(),
      datasetMatches: dataset.matches.length,
      deliveries: dataset.deliveriesCount,
      defaultReplayMatchId: dataset.defaultMatchId,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  router.get("/api/live", async (_req, res) => {
    const key = (process.env.CRICKET_API_KEY ?? "").trim();
    let note = null;

    if (key) {
      try {
        const r = await fetch(
          `https://api.cricapi.com/v1/currentMatches?apikey=${encodeURIComponent(key)}&offset=0`,
          { signal: AbortSignal.timeout(6000) },
        );
        const j = await r.json();
        const ipl = (j?.data ?? []).filter((m) =>
          /indian premier league|\bIPL\b/i.test(String(m.name ?? "")),
        );
        const active = ipl.find((m) => /in progress|live/i.test(String(m.status ?? "")));
        if (active) {
          const cacheKey = `cricapi:${active.id}`;
          const cached = await cacheGet(cacheKey);
          const fresh =
            cached && Date.now() - new Date(cached.lastFetchedAt).getTime() <= REFRESH_MS;
          if (fresh) {
            return res.json({ ...cached, source: "cache", cached: true });
          }
          const teams = Array.isArray(active.teams) ? active.teams : [];
          const scorecard = {
            source: "cricapi",
            externalId: String(active.id),
            name: active.name ?? null,
            status: active.status ?? null,
            venue: active.venue ?? null,
            date: active.date ?? null,
            score: active.score ?? null,
            teams,
          };
          const duel = teams.length === 2 ? creaseDuel(teams[0], teams[1]) : null;
          const enrichment = {
            venueBias: active.venue ? venueBiasFor(String(active.venue).split(",")[0].trim()) : null,
            q4: q4Enrich,
            creaseDuel: duel,
            topMatchup: duel, // spec-named alias (Phase 3 tests) — same verified H2H duel
          };
          const match = {
            matchId: String(active.id),
            season: null, date: active.date ?? null, venue: active.venue ?? null,
            team1: teams[0] ?? null, team2: teams[1] ?? null, status: "live",
          };
          await cacheSet(cacheKey, { status: "live", scorecard, enrichment, match, note: null });
          return res.json({
            status: "live", source: "cricapi", cached: false,
            match, scorecard, enrichment, note: null,
            lastFetchedAt: new Date().toISOString(),
          });
        }
        note = "CricketData.org reachable, but no active IPL match right now.";
      } catch (e) {
        note = `CricketData.org fetch failed: ${e.message}. Serving preview.`;
      }
    } else {
      note = "No CRICKET_API_KEY configured — structured preview from the latest dataset season.";
    }

    // Preview path: fixture stand-in = the dataset's most recent match.
    const cacheKey = "preview-latest";
    const cached = await cacheGet(cacheKey);
    if (cached) {
      return res.json({ ...cached, source: cached.source ?? "preview", cached: true });
    }
    const latest = [...dataset.matches].sort((a, b) =>
      String(b.date).localeCompare(String(a.date)),
    )[0];
    const match = {
      matchId: String(latest.id), season: latest.season, date: latest.date,
      venue: latest.venue, city: latest.city, team1: latest.team1, team2: latest.team2,
      tossWinner: latest.tossWinner, status: "upcoming",
      note: "Fixture stand-in: most recent completed match in the verified dataset (no live feed).",
    };
    const duel = creaseDuel(latest.team1, latest.team2);
    const enrichment = {
      venueBias: venueBiasFor(latest.venue),
      q4: q4Enrich,
      creaseDuel: duel,
      topMatchup: duel, // spec-named alias (Phase 3 tests) — same verified H2H duel
    };
    const payload = { status: "upcoming", scorecard: null, enrichment, match, note };
    await cacheSet(cacheKey, payload);
    res.json({ ...payload, source: "preview", cached: false, lastFetchedAt: new Date().toISOString() });
  });

  router.get("/api/replay/matches", (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 1243);
    const season = req.query.season ? String(req.query.season) : null;
    const venueQ = req.query.venue ? String(req.query.venue).toLowerCase() : null;
    const q = req.query.q ? String(req.query.q).toLowerCase() : null;
    let list = dataset.summaries;
    if (season) list = list.filter((s) => s.season === season);
    if (venueQ) list = list.filter((s) => String(s.venue).toLowerCase().includes(venueQ));
    if (q) {
      list = list.filter((s) =>
        `${s.team1} ${s.team2} ${s.venue} ${s.season}`.toLowerCase().includes(q),
      );
    }
    list = [...list].sort((a, b) => (b.totalRuns ?? 0) - (a.totalRuns ?? 0));
    res.json({
      total: dataset.summaries.length,
      returned: Math.min(limit, list.length),
      defaultMatchId: dataset.defaultMatchId,
      matches: list.slice(0, limit),
    });
  });

  router.get("/api/replay/:matchId", (req, res) => {
    const id = Number(req.params.matchId);
    const m = dataset.matchIndex.get(id);
    if (!m) {
      return res.status(404).json({
        error: `Match ${req.params.matchId} not found in the indexed dataset.`,
      });
    }
    const frames = dataset.framesByMatch.get(id) ?? [];
    res.json({
      match: dataset.summaries.find((s) => s.id === id) ?? null,
      isDefault: id === dataset.defaultMatchId,
      enrichment: {
        venueBias: venueBiasFor(m.venue),
        q4: q4Enrich,
        leagueAvgFirstInnings: dataset.leagueAvgFirstInnings,
        winProbabilityModel:
          "Heuristic overlay: sigmoid of projected score vs league-avg 1st innings (inn 1) / venue-bias-adjusted chase par (inn 2). See CHANGELOG.",
      },
      inningsSummary: m.inningsSummary ?? [],
      frames,
      frameCount: frames.length,
    });
  });

  router.post("/api/ask", (req, res) => {
    const query = req.body?.query ?? req.body?.q ?? "";
    if (!String(query).trim()) {
      return res.status(400).json({ error: "query is required" });
    }
    res.json(ask(query));
  });

  /* ── Phase 4: retrain trigger ── */
  router.get("/api/retrain/status", async (_req, res) => {
    const latest = await getLatestRetrain();
    res.json({
      status: "ok",
      syncRunning: isSyncRunning(),
      cronEnabled: (process.env.ENABLE_CRICSHEET_CRON ?? "false").toLowerCase() === "true",
      dataset: {
        matches: dataset.matches.length,
        deliveries: dataset.deliveriesCount,
        defaultMatchId: dataset.defaultMatchId,
      },
      datasetMatches: dataset.matches.length,
      latestRetrain: latest,
    });
  });

  router.post("/api/retrain/sync", async (req, res) => {
    const dryRun = Boolean(req.body?.dry_run);
    try {
      const result = await runCricsheetSync({ dryRun });
      await recordSync(result);
      res.json({
        ok: result.exitCode === 0,
        exitCode: result.exitCode,
        dryRun: result.dryRun,
        summary: result.summary,
        output: result.stdout.slice(-3000),
      });
    } catch (e) {
      res.status(e.status ?? 500).json({ ok: false, error: e.message });
    }
  });

  return router;
}