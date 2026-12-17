/**
 * server/lib/askParser.js — natural-language /api/ask router.
 *
 * Parses queries ("Chahal vs Raina", "Wankhede toss bias", "death finishers",
 * "blowouts 2026") against the precomputed JSON bundles and returns
 * { route, filters, answerSummary, metrics } so the UI can both navigate and
 * display a concise stat summary. Pure functions over read-only bundles —
 * Phase 1 schemas are never modified.
 */

/* Fuzzy resolution: exact → starts-with → includes (case-insensitive). */
function fuzzy(list, q) {
  if (!q) return null;
  const ql = String(q).trim().toLowerCase();
  if (!ql) return null;
  if (list.includes(q)) return q;
  const exact = list.find((o) => o.toLowerCase() === ql);
  if (exact) return exact;
  const starts = list.find((o) => o.toLowerCase().startsWith(ql));
  if (starts) return starts;
  return list.find((o) => o.toLowerCase().includes(ql)) ?? null;
}

export function buildAsker(bundles, dataset) {
  const { overview, batting, matchups, toss_venue: tv, dynamics: dy } = bundles;

  const bowlerSet = new Set();
  const batterSet = new Set();
  for (const p of matchups.pairs) {
    bowlerSet.add(p.bowler);
    batterSet.add(p.batsman);
  }
  const bowlerNames = [...bowlerSet].sort();
  const batterNames = [...batterSet].sort();
  const pairMap = new Map(matchups.pairs.map((p) => [`${p.bowler}|${p.batsman}`, p]));
  const venueNames = tv.q3b_venues.map((v) => v.venue);

  const topDeath = Object.entries(batting.batsmen)
    .map(([name, r]) => ({
      name,
      death_sr: r.death_sr,
      death_balls: r.phases.death.balls,
      death_boundary_pct: r.death_boundary_pct,
    }))
    .filter((r) => r.death_balls >= 120 && r.death_sr != null)
    .sort((a, b) => b.death_sr - a.death_sr)
    .slice(0, 5);

  return function ask(queryRaw) {
    const q = String(queryRaw ?? "").trim();
    const base = {
      query: q, matched: false, route: "/", filters: {},
      answerSummary: null, metrics: null,
    };
    if (!q) {
      return {
        ...base,
        answerSummary: 'Empty query — try "Chahal vs Raina", "Wankhede toss bias", "death finishers" or "blowouts 2026".',
      };
    }
    const ql = q.toLowerCase();

    // 1) bowler vs batter head-to-head
    const vs = q.match(/(.+?)\s+(?:vs|versus)\s+(.+)/i);
    if (vs) {
      const b = fuzzy(bowlerNames, vs[1]);
      const t = fuzzy(batterNames, vs[2]);
      const p = b && t ? pairMap.get(`${b}|${t}`) : null;
      if (p) {
        return {
          matched: true, route: "/matchups", filters: { bowler: b, batter: t },
          answerSummary: `${b} vs ${t}: ${p.dismissals} dismissals in ${p.meetings} meetings (${p.dismissal_rate}% rate). The EB model puts the next meeting at ${(p.next_match_dismissal_prob * 100).toFixed(1)}% dismissal probability.`,
          metrics: {
            dismissals: p.dismissals, meetings: p.meetings, balls: p.balls, runs: p.runs,
            dismissal_rate: p.dismissal_rate,
            next_match_dismissal_prob: p.next_match_dismissal_prob,
            eb_prior_p0: p.eb_prior_p0,
          },
        };
      }
      return {
        ...base,
        answerSummary: `Couldn't resolve a bowler/batter pair from "${q}" (resolved: ${b ?? "—"} / ${t ?? "—"}). Try "Chahal vs Raina".`,
        metrics: { resolvedBowler: b, resolvedBatter: t },
      };
    }

    // 2) venue bias / toss intelligence
    const venueName =
      venueNames.find((vn) => ql.includes(vn.toLowerCase())) ??
      venueNames.find((vn) => {
        const key = vn.split(" ")[0].toLowerCase();
        return key.length > 3 && ql.includes(key);
      }) ?? null;
    if (venueName || /(venue|stadium|bias|toss|chase|bat.first|motera|wankhede|eden|chinnaswamy|ekana)/i.test(q)) {
      const rec = venueName ? tv.q3b_venues.find((v) => v.venue === venueName) : null;
      if (rec) {
        return {
          matched: true, route: "/venues", filters: { venue: rec.venue },
          answerSummary: `${rec.venue}: chasing bias ${rec.chasing_bias > 0 ? "+" : ""}${rec.chasing_bias}pp over ${rec.matches} matches (chase ${rec.chase_win_pct}% vs bat-first ${rec.bat_first_win_pct}%).${rec.small_sample ? " Small sample (<10 matches) — interpret with caution." : ""} League-wide, toss winners fielding-first convert 54.4%.`,
          metrics: {
            venue: rec.venue, matches: rec.matches, chasing_bias: rec.chasing_bias,
            chase_win_pct: rec.chase_win_pct, bat_first_win_pct: rec.bat_first_win_pct,
            small_sample: rec.small_sample,
          },
        };
      }
      const batRow = tv.q3a_toss.find((r) => r.toss_decision === "bat");
      const fieldRow = tv.q3a_toss.find((r) => r.toss_decision === "field");
      return {
        matched: true, route: "/venues", filters: {},
        answerSummary: `Toss intelligence: winners convert ${fieldRow.toss_win_pct}% when fielding first vs ${batRow.toss_win_pct}% batting first; overall chase-win ${tv.overall.chase_win_pct}% across ${tv.overall.matches.toLocaleString()} decided matches.`,
        metrics: { q3a: tv.q3a_toss, overall: tv.overall },
      };
    }

    // 3) death-over finishers
    if (/(death|finisher)/i.test(q)) {
      return {
        matched: true, route: "/players", filters: { phase: "Death" },
        answerSummary: `Top death-over finishers (≥120 death balls): ${topDeath.map((r) => `${r.name} ${r.death_sr}`).join(", ")}. Cohort medians: regular 120.3 vs death 165.8 — 149 of 151 qualified batters accelerate.`,
        metrics: topDeath,
      };
    }

    // 4) blowouts
    if (/blowout|one-sided|thrash/i.test(q)) {
      const yearM = q.match(/\b(20\d{2})\b/);
      const sel = yearM
        ? dy.q5b_blowouts.seasons.find(
            (s) => s.season === yearM[1] || s.season.startsWith(`${yearM[1]}/`),
          )
        : null;
      if (sel) {
        return {
          matched: true, route: "/dynamics", filters: { q: yearM[1] },
          answerSummary: `${sel.season}: ${sel.blowout_pct}% blowout rate (${sel.blowouts} of ${sel.matches} decided matches; 40+ runs or 6+ wickets) vs league ${dy.q5b_blowouts.overall_pct}%.`,
          metrics: { ...sel, league_pct: dy.q5b_blowouts.overall_pct },
        };
      }
      return {
        matched: true, route: "/dynamics", filters: {},
        answerSummary: `League blowout rate: ${dy.q5b_blowouts.overall_pct}% of ${dy.q5b_blowouts.valid_matches.toLocaleString()} decided matches (40+ runs OR 6+ wickets). Recent peak: 2026 at 57.53%.`,
        metrics: {
          overall_pct: dy.q5b_blowouts.overall_pct,
          valid_matches: dy.q5b_blowouts.valid_matches,
        },
      };
    }

    // 5) powerplay inflection
    if (/powerplay|inflection|pp sr/i.test(q)) {
      const bins = dy.q4_powerplay.sr_bins;
      return {
        matched: true, route: "/dynamics", filters: {},
        answerSummary: `Powerplay inflection (${dy.q4_powerplay.n_innings.toLocaleString()} innings): win % climbs ${bins.map((b) => `${b.bin}→${b.win_pct}%`).join(" → ")}. Break-even sits at 125–150; aggression pays at 150+.`,
        metrics: { bins, correlations: dy.q4_powerplay.correlations },
      };
    }

    // 6) batting strike-rate leaders
    if (/(strike|batting|\bsr\b|run.?scor)/i.test(q)) {
      return {
        matched: true, route: "/players", filters: {},
        answerSummary: `Top strike rates (≥120 balls): ${overview.top5_batters.map((b) => `${b.batsman} ${b.strike_rate}`).join(", ")}.`,
        metrics: overview.top5_batters,
      };
    }

    // 7) bowling economy leaders
    if (/(econom|bowling|bowl)/i.test(q)) {
      return {
        matched: true, route: "/players", filters: {},
        answerSummary: `Most economical bowlers (≥120 balls): ${overview.top5_bowlers.map((b) => `${b.bowler} ${b.economy}`).join(", ")}.`,
        metrics: overview.top5_bowlers,
      };
    }

    // 8) generic dataset facts
    if (/(match|deliver|dataset|how many)/i.test(q)) {
      return {
        matched: true, route: "/", filters: {},
        answerSummary: `Dataset: ${overview.kpi.matches.toLocaleString()} matches (${overview.kpi.seasons}), ${overview.kpi.deliveries.toLocaleString()} deliveries, ${overview.kpi.teams} franchises, ${overview.kpi.venues} venues.`,
        metrics: overview.kpi,
      };
    }

    return {
      ...base,
      answerSummary: `No intent matched "${q}". Try: "Chahal vs Raina", "Wankhede toss bias", "death finishers", "blowouts 2026", "powerplay inflection", "best strike rate".`,
    };
  };
}