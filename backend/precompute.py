"""
backend/precompute.py — SeventhStump Phase 1 data layer.

Reads   : matches_cleaned.csv (1,243 rows) + deliveries_cleaned.csv (295,732 rows), repo root.
Writes  : SeventhStump/public/data/{overview,batting,bowling,matchups,toss_venue,dynamics}.json
Verifies: every bundle against the verified benchmarks in CHART_INVENTORY.md.

Conventions (mirroring the EDA notebooks — documented per bundle in each JSON's meta):
  * batting SR   : strict Q1 filter — wide/noball/bye/legbye/penalty rows dropped (EDA_Q1);
                   super-over balls INCLUDED (EDA_Q1 never filtered them).
  * bowling eco  : Q1b filter — bye/legbye rows dropped (EDA_Q1).
  * Q4/Q5 PP SR  : wide/noball legal-delivery filter, super overs excluded (EDA_Q4/EDA_Q5).
  * dismissals   : bowler-credited kinds only (caught, bowled, lbw, caught and bowled, stumped).
  * overs 0-indexed: Powerplay 0-5, Middle 6-14, Death 15-19.

Run     : seventhstump_venv\\Scripts\\python.exe backend\\precompute.py
Grown   : SEVENTHSTUMP_ALLOW_GROWN=1 (set by scripts/sync_cricsheet.py during
          real ingestion) — dataset-size asserts become monotonic (>= baseline)
          and the numeric CHART_INVENTORY benchmarks turn advisory; the
          structural invariants (model prob ranges, bunny ordering, schema
          additions) still gate the exit code. Default standalone runs keep
          the strict frozen-dataset gate (exact 1243/295732 + all 28 checks).
"""
import json
import os
import sys
from datetime import datetime, timezone

import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_OUT = os.path.join(ROOT, "SeventhStump", "public", "data")
sys.path.insert(0, os.path.join(ROOT, "backend"))

from models.h2h_predictor import build_h2h_predictions, MIN_BUNNIES_BALLS  # noqa: E402

BOWLER_CREDIT = ["caught", "bowled", "lbw", "caught and bowled", "stumped"]
PP, MID, DEATH = range(0, 6), range(6, 15), range(15, 20)
REG = list(PP) + list(MID)
MIN_BALLS_LEADER = 120
GENERATED = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
GROWN = os.environ.get("SEVENTHSTUMP_ALLOW_GROWN", "") == "1"


def load_data():
    m = pd.read_csv(os.path.join(ROOT, "matches_cleaned.csv"))
    d = pd.read_csv(os.path.join(ROOT, "deliveries_cleaned.csv"))
    if GROWN:
        # Ingestion mode (sync_cricsheet.py): dataset has grown past the verified
        # baseline — monotonicity sanity only; numeric benchmarks go advisory.
        assert len(m) >= 1243, f"matches regressed: {len(m)} < 1243"
        assert len(d) >= 295732, f"deliveries regressed: {len(d)} < 295732"
        print(f"[precompute] GROWN-DATASET mode: {len(m)} matches / {len(d):,} deliveries "
              f"(verified baseline 1243 / 295,732) — numeric benchmarks advisory.")
    else:
        assert len(m) == 1243, f"matches expected 1243, got {len(m)}"
        assert len(d) == 295732, f"deliveries expected 295732, got {len(d)}"
    return m, d


def legal_strict(d):
    """Q1 convention: deliveries where the batter truly faced the ball."""
    return d[(d.wide_runs == 0) & (d.noball_runs == 0) & (d.bye_runs == 0) &
             (d.legbye_runs == 0) & (d.penalty_runs == 0)]


def legal_q4(d):
    """Q4/Q5 convention: legal deliveries (no wide/noball)."""
    return d[(d.wide_runs == 0) & (d.noball_runs == 0)]


def pure_bowl(d):
    """Q1b convention: no byes/leg-byes counted against economy."""
    return d[(d.bye_runs == 0) & (d.legbye_runs == 0)]


def bat_seg(legal, overs):
    s = legal[legal.over.isin(overs)]
    g = s.groupby("batsman").agg(balls=("batsman_runs", "size"), runs=("batsman_runs", "sum"))
    if len(g):
        g["sr"] = g.runs / g.balls * 100
    return g


def seg_rec(g, name):
    if name in g.index:
        r = g.loc[name]
        return {"balls": int(r.balls), "runs": int(r.runs), "sr": round(float(r.sr), 2)}
    return {"balls": 0, "runs": 0, "sr": None}


def build_overview(m, d):
    legal = legal_strict(d)
    sr = legal.groupby("batsman").agg(balls=("batsman_runs", "size"), runs=("batsman_runs", "sum"))
    sr["sr"] = sr.runs / sr.balls * 100
    sr = sr[sr.balls >= MIN_BALLS_LEADER].sort_values("sr", ascending=False, kind="stable")
    top5_bat = [{"batsman": i, "balls": int(r.balls), "runs": int(r.runs),
                 "strike_rate": round(float(r.sr), 2)} for i, r in sr.head(5).iterrows()]

    ec = pure_bowl(d).groupby("bowler").agg(balls=("total_runs", "size"), runs=("total_runs", "sum"))
    ec["eco"] = ec.runs / ec.balls * 6
    ec = ec[ec.balls >= MIN_BALLS_LEADER].sort_values("eco", kind="stable")
    top5_bowl = [{"bowler": i, "balls": int(r.balls), "runs_conceded": int(r.runs),
                  "economy": round(float(r.eco), 2)} for i, r in ec.head(5).iterrows()]

    valid = m[m.winner.notna() & m.result.notna()]
    blow = ((valid.result == "runs") & (valid.result_margin >= 40)) | \
           ((valid.result == "wickets") & (valid.result_margin >= 6))
    blowout_pct = round(float(blow.mean()) * 100, 2)

    death = legal[legal.over.isin(DEATH)]
    dsr = death.groupby("batsman").agg(balls=("batsman_runs", "size"), runs=("batsman_runs", "sum"))
    dsr["sr"] = dsr.runs / dsr.balls * 100
    cohort = dsr[dsr.balls >= MIN_BALLS_LEADER]
    med_death = round(float(cohort.sr.median()), 2)

    seasons = [{"season": str(s), "matches": int(n)} for s, n in m.groupby("season").size().items()]
    return {
        "kpi": {
            "matches": int(len(m)),
            "deliveries": int(len(d)),
            "seasons": f"{m.season.min()} - {m.season.max()}",
            "teams": int(len(set(m.team1) | set(m.team2))),
            "venues": int(m.venue.nunique()),
            "batsmen": int(d.batsman.nunique()),
            "bowlers": int(d.bowler.nunique()),
            "blowout_rate_pct": blowout_pct,
            "median_death_sr": med_death,
            "date_range": [str(m["date"].min()), str(m["date"].max())],
        },
        "top5_batters": top5_bat,
        "top5_bowlers": top5_bowl,
        "seasons": seasons,
        "meta": {
            "generated_at": GENERATED,
            "sources": ["matches_cleaned.csv", "deliveries_cleaned.csv"],
            "conventions": {
                "strike_rate": "strict Q1 filter (wide/noball/bye/legbye/penalty dropped), min 120 balls",
                "economy": "Q1b filter (bye/legbye dropped), min 120 balls",
                "blowout": "won by >=40 runs OR >=6 wickets, decided matches only",
                "median_death_sr": "batsmen with >=120 legal death-over balls (overs 15-19)",
            },
        },
    }


def build_batting(d):
    """Q1 bundle: overall SR, phase splits, regular-vs-death, boundary %, per-match trends."""
    legal = legal_strict(d)
    overall = legal.groupby("batsman").agg(balls=("batsman_runs", "size"), runs=("batsman_runs", "sum"))
    overall["sr"] = overall.runs / overall.balls * 100

    lb = legal.assign(four=(legal.batsman_runs == 4).astype("int8"),
                      six=(legal.batsman_runs == 6).astype("int8"))
    bnd = lb.groupby("batsman").agg(fours=("four", "sum"), sixes=("six", "sum"))
    dl = lb[lb.over.isin(DEATH)]
    dbnd = dl.groupby("batsman").agg(fours=("four", "sum"), sixes=("six", "sum"))

    pp_g, mid_g, death_g, reg_g = (bat_seg(legal, PP), bat_seg(legal, MID),
                                   bat_seg(legal, DEATH), bat_seg(legal, REG))

    pm = legal.groupby(["batsman", "match_id"]).agg(balls=("batsman_runs", "size"),
                                                    runs=("batsman_runs", "sum"))
    pm["sr"] = pm.runs / pm.balls * 100
    pm_by = {name: g for name, g in pm.reset_index().groupby("batsman")}

    batsmen = {}
    for name, row in overall.iterrows():
        fours, sixes = (int(bnd.loc[name, "fours"]), int(bnd.loc[name, "sixes"])) if name in bnd.index else (0, 0)
        d4, d6 = (int(dbnd.loc[name, "fours"]), int(dbnd.loc[name, "sixes"])) if name in dbnd.index else (0, 0)
        d_balls = int(death_g.loc[name, "balls"]) if name in death_g.index else 0
        rec = {
            "balls": int(row.balls),
            "runs": int(row.runs),
            "strike_rate": round(float(row.sr), 2),
            "boundary_pct": round((fours + sixes) / row.balls * 100, 2),
            "death_boundary_pct": round((d4 + d6) / d_balls * 100, 2) if d_balls else None,
            "regular_sr": round(float(reg_g.loc[name, "sr"]), 2) if name in reg_g.index else None,
            "death_sr": round(float(death_g.loc[name, "sr"]), 2) if name in death_g.index else None,
            "phases": {
                "powerplay": seg_rec(pp_g, name),
                "middle": seg_rec(mid_g, name),
                "death": seg_rec(death_g, name),
            },
            "per_match": [
                {"match_id": int(r.match_id), "balls": int(r.balls), "runs": int(r.runs),
                 "sr": round(float(r.sr), 2)}
                for r in pm_by[name].itertuples(index=False)
            ] if name in pm_by else [],
        }
        batsmen[name] = rec
    return {
        "batsmen": batsmen,
        "meta": {
            "generated_at": GENERATED,
            "sources": ["deliveries_cleaned.csv"],
            "conventions": {
                "strike_rate": "strict Q1 filter (wide/noball/bye/legbye/penalty dropped); super overs included (EDA_Q1 convention)",
                "segments": "Powerplay overs 0-5, Middle 6-14, Death 15-19 (overs 0-indexed)",
                "regular_sr": "overs 0-14 combined",
                "boundary_pct": "(fours + sixes) / legal balls faced; death_boundary_pct uses death-over balls only",
                "per_match": "SR per match_id for every batter with any legal delivery",
            },
        },
    }


def bowl_rec(g, w, name):
    if name in g.index:
        r = g.loc[name]
        return {"balls": int(r.balls), "runs_conceded": int(r.runs),
                "economy": round(float(r.economy), 2), "wickets": int(w.get(name, 0))}
    return {"balls": 0, "runs_conceded": 0, "economy": None, "wickets": 0}


def build_bowling(d):
    """Q1b bundle: overall economy, phase economies, wickets, per-match trends."""
    pure = pure_bowl(d)
    wick = d[d.dismissal_kind.isin(BOWLER_CREDIT)]
    overall = pure.groupby("bowler").agg(balls=("total_runs", "size"), runs=("total_runs", "sum"))
    overall["economy"] = overall.runs / overall.balls * 6
    wk_all = wick.groupby("bowler").size()

    def bowl_seg(overs):
        s = pure[pure.over.isin(overs)]
        g = s.groupby("bowler").agg(balls=("total_runs", "size"), runs=("total_runs", "sum"))
        if len(g):
            g["economy"] = g.runs / g.balls * 6
        w = wick[wick.over.isin(overs)].groupby("bowler").size()
        return g, w

    pp_g, pp_w = bowl_seg(PP)
    mid_g, mid_w = bowl_seg(MID)
    death_g, death_w = bowl_seg(DEATH)

    pm = pure.groupby(["bowler", "match_id"]).agg(balls=("total_runs", "size"), runs=("total_runs", "sum"))
    pm["economy"] = pm.runs / pm.balls * 6
    pm_by = {name: g for name, g in pm.reset_index().groupby("bowler")}

    bowlers = {}
    for name, row in overall.iterrows():
        bowlers[name] = {
            "balls": int(row.balls),
            "runs_conceded": int(row.runs),
            "economy": round(float(row.economy), 2),
            "wickets": int(wk_all.get(name, 0)),
            "phases": {
                "powerplay": bowl_rec(pp_g, pp_w, name),
                "middle": bowl_rec(mid_g, mid_w, name),
                "death": bowl_rec(death_g, death_w, name),
            },
            "per_match": [
                {"match_id": int(r.match_id), "balls": int(r.balls), "runs_conceded": int(r.runs),
                 "economy": round(float(r.economy), 2)}
                for r in pm_by[name].itertuples(index=False)
            ] if name in pm_by else [],
        }
    return {
        "bowlers": bowlers,
        "meta": {
            "generated_at": GENERATED,
            "sources": ["deliveries_cleaned.csv"],
            "conventions": {
                "economy": "Q1b filter (bye/legbye dropped); runs = total_runs; super overs included (EDA_Q1 convention)",
                "wickets": "bowler-credited dismissals only (caught, bowled, lbw, caught and bowled, stumped)",
                "segments": "Powerplay overs 0-5, Middle 6-14, Death 15-19 (overs 0-indexed)",
                "per_match": "economy per match_id for every bowler with any pure-bowling delivery",
            },
        },
    }


def _bat_first(row):
    return row.toss_winner if row.toss_decision == "bat" else (row.team2 if row.toss_winner == row.team1 else row.team1)


def build_toss_venue(m):
    """Q3a/Q3b bundle: toss conversion, venue chasing bias (all venues + small-sample flags), era shifts."""
    valid = m[m.winner.notna() & m.toss_winner.notna()].copy()
    valid["bat_first"] = valid.apply(_bat_first, axis=1)
    valid["toss_converted"] = valid.toss_winner == valid.winner
    valid["chase_won"] = valid.winner != valid.bat_first

    q3a = []
    for dec, g in valid.groupby("toss_decision"):
        n = len(g)
        conv = int(g.toss_converted.sum())
        chase = int(g.chase_won.sum())
        q3a.append({"toss_decision": dec, "matches": n, "toss_converted": conv,
                    "toss_win_pct": round(conv / n * 100, 2),
                    "bat_first_win_pct": round((n - chase) / n * 100, 2),
                    "chase_win_pct": round(chase / n * 100, 2)})

    venues = []
    for v, g in valid.groupby("venue"):
        n = len(g)
        cw = int(g.chase_won.sum())
        venues.append({"venue": v, "matches": n, "chase_wins": cw, "bat_first_wins": n - cw,
                       "bat_first_win_pct": round((n - cw) / n * 100, 2),
                       "chase_win_pct": round(cw / n * 100, 2),
                       "chasing_bias": round((2 * cw - n) / n * 100, 2),
                       "small_sample": bool(n < 10)})
    venues.sort(key=lambda x: (-x["matches"], x["venue"]))

    def era_of(s):
        y = int(str(s)[:4])
        return "2008-2014" if y <= 2014 else ("2015-2019" if y <= 2019 else "2020-2026")

    valid["era"] = valid.season.map(era_of)
    eras = []
    for e in ["2008-2014", "2015-2019", "2020-2026"]:
        g = valid[valid.era == e]
        eras.append({"era": e, "matches": int(len(g)),
                     "chase_win_pct": round(float(g.chase_won.mean()) * 100, 2)})

    return {
        "q3a_toss": q3a,
        "q3b_venues": venues,
        "era_shifts": eras,
        "overall": {"matches": int(len(valid)),
                    "chase_win_pct": round(float(valid.chase_won.mean()) * 100, 2)},
        "meta": {
            "generated_at": GENERATED,
            "sources": ["matches_cleaned.csv"],
            "conventions": {
                "valid_matches": "toss winner AND match winner recorded (no-results excluded)",
                "chasing_bias": "chase_win_pct - bat_first_win_pct, in percentage points",
                "small_sample": "venues with fewer than 10 valid matches",
                "eras": "season start year: 2008-2014 / 2015-2019 / 2020-2026",
            },
        },
    }


def build_dynamics(d, m):
    """Q4/Q5/Q5b bundle: powerplay inflection, D-L scatter records, blowout trends."""
    winner_map = m.set_index("id")["winner"]
    base = d[(d.is_super_over == 0) & (d.inning <= 2)]

    # ---- Q4: powerplay (wide/noball legal filter, super overs excluded — EDA_Q4)
    pp = base[base.over.isin(PP)]
    legal = legal_q4(pp)
    balls = legal.groupby(["match_id", "batting_team"]).size().rename("pp_balls")
    bat_runs = legal.groupby(["match_id", "batting_team"])["batsman_runs"].sum().rename("pp_bat_runs")
    tot = pp.groupby(["match_id", "batting_team"])["total_runs"].sum().rename("pp_total_runs")
    wk = pp[pp.player_dismissed.notna()].groupby(["match_id", "batting_team"]).size().rename("pp_wickets")
    t = pd.concat([balls, bat_runs, tot, wk], axis=1)
    t["pp_wickets"] = t.pp_wickets.fillna(0)
    t = t.reset_index()
    t["pp_sr"] = t.pp_bat_runs / t.pp_balls * 100
    t["match_winner"] = t.match_id.map(winner_map)
    t = t[t.match_winner.notna()]
    t["won"] = t.batting_team == t.match_winner

    labels = ["<100", "100-125", "125-150", "150+"]
    t["sr_bin"] = pd.cut(t.pp_sr, bins=[0, 100, 125, 150, 400], labels=labels)
    curve = t.groupby("sr_bin", observed=True).agg(innings=("won", "size"), wins=("won", "sum"))
    curve["win_pct"] = (curve.wins / curve.innings * 100).round(2)
    q4_bins = [{"bin": str(i), "innings": int(r.innings), "wins": int(r.wins),
                "win_pct": float(r.win_pct)} for i, r in curve.iterrows()]

    wlabels = {0: "0", 1: "1", 2: "2", 3: "3", 4: "4+"}
    t["w_bin"] = t.pp_wickets.clip(upper=4).astype(int)
    wkc = t.groupby("w_bin").agg(innings=("won", "size"), wins=("won", "sum"))
    wkc["win_pct"] = (wkc.wins / wkc.innings * 100).round(2)
    q4_wkts = [{"wickets": wlabels[int(i)], "innings": int(r.innings), "wins": int(r.wins),
                "win_pct": float(r.win_pct)} for i, r in wkc.iterrows()]

    # ---- Q5: D/L scatter records (EDA_Q5 conventions)
    dl = m[m.method == "D/L"].copy()
    dl["bat_first"] = dl.apply(_bat_first, axis=1)
    ppd = base[base.over.isin(PP)]
    legal1 = legal_q4(ppd[ppd.inning == 1])
    sr1 = (legal1.groupby("match_id")["batsman_runs"].mean() * 100).rename("inn1_pp_sr")
    balls1 = legal1.groupby("match_id").size().rename("inn1_pp_balls")
    inn2 = ppd[ppd.inning == 2]
    wk2 = inn2[inn2.player_dismissed.notna()].groupby("match_id").size().rename("inn2_pp_wkts")
    balls2 = legal_q4(inn2).groupby("match_id").size().rename("inn2_pp_balls")
    tbl = dl.set_index("id").join([sr1, balls1, wk2, balls2])
    tbl["inn2_pp_wkts"] = tbl.inn2_pp_wkts.fillna(0)
    tbl["chase_won"] = tbl.winner != tbl.bat_first
    q5 = []
    for mid_, r in tbl.iterrows():
        q5.append({
            "id": int(mid_), "season": r.season, "venue": r.venue,
            "bat_first": r.bat_first, "winner": r.winner,
            "target_runs": None if pd.isna(r.target_runs) else float(r.target_runs),
            "target_overs": None if pd.isna(r.target_overs) else float(r.target_overs),
            "inn1_pp_sr": round(float(r.inn1_pp_sr), 2), "inn1_pp_balls": int(r.inn1_pp_balls),
            "inn2_pp_wkts": int(r.inn2_pp_wkts), "inn2_pp_balls": int(r.inn2_pp_balls),
            "inn1_team_pp_won": bool(r.bat_first == r.winner),
        })
    wk_rate = [{"inn2_pp_wkts": int(k), "matches": int(len(g)), "chase_wins": int(g.chase_won.sum()),
                "chase_win_pct": round(float(g.chase_won.mean()) * 100, 2)}
               for k, g in tbl.groupby("inn2_pp_wkts")]

    # ---- Q5b: blowouts (combined + margin-type splits for the UI toggle)
    valid = m[m.winner.notna() & m.result.notna()].copy()
    valid["blowout_runs"] = (valid.result == "runs") & (valid.result_margin >= 40)
    valid["blowout_wkts"] = (valid.result == "wickets") & (valid.result_margin >= 6)
    valid["blowout"] = valid.blowout_runs | valid.blowout_wkts
    seasons = []
    for s, g in valid.groupby("season"):
        n = len(g)
        b = int(g.blowout.sum())
        br = int(g.blowout_runs.sum())
        bw = int(g.blowout_wkts.sum())
        seasons.append({"season": str(s), "matches": n, "blowouts": b,
                        "blowout_pct": round(b / n * 100, 2),
                        "runs_blowouts": br, "runs_blowout_pct": round(br / n * 100, 2),
                        "wickets_blowouts": bw, "wickets_blowout_pct": round(bw / n * 100, 2)})
    dom = {tn: {"team": tn, "won": 0, "conceded": 0,
                "won_runs": 0, "won_wkts": 0, "conceded_runs": 0, "conceded_wkts": 0}
           for tn in set(m.team1) | set(m.team2)}
    for _, r in valid[valid.blowout].iterrows():
        loser = r.team2 if r.winner == r.team1 else r.team1
        dom[r.winner]["won"] += 1
        dom[r.winner]["won_runs" if r.blowout_runs else "won_wkts"] += 1
        dom[loser]["conceded"] += 1
        dom[loser]["conceded_runs" if r.blowout_runs else "conceded_wkts"] += 1
    dominance = sorted(dom.values(), key=lambda x: (-x["won"], x["team"]))

    return {
        "q4_powerplay": {
            "sr_bins": q4_bins,
            "wicket_dropoff": q4_wkts,
            "correlations": {"pp_sr_vs_won": round(float(t.pp_sr.corr(t.won.astype(int))), 3),
                             "pp_wickets_vs_won": round(float(t.pp_wickets.corr(t.won.astype(int))), 3)},
            "n_innings": int(len(t)),
        },
        "q5_dl": {"matches": q5, "chase_win_by_pp_wkts": wk_rate, "n": len(q5)},
        "q5b_blowouts": {
            "overall_pct": round(float(valid.blowout.mean()) * 100, 2),
            "overall_runs_pct": round(float(valid.blowout_runs.mean()) * 100, 2),
            "overall_wickets_pct": round(float(valid.blowout_wkts.mean()) * 100, 2),
            "valid_matches": int(len(valid)),
            "seasons": seasons,
            "franchise_dominance": dominance,
        },
        "meta": {
            "generated_at": GENERATED,
            "sources": ["matches_cleaned.csv", "deliveries_cleaned.csv"],
            "conventions": {
                "q4": "powerplay overs 0-5, super overs excluded, wide/noball legal filter (EDA_Q4); bins <100/100-125/125-150/150+",
                "q5": "method == 'D/L'; 1st-innings PP SR wide/noball filter; 2nd-innings PP wickets = bowling-side dismissals (EDA_Q5)",
                "q5b": "blowout = won by >=40 runs OR >=6 wickets; decided matches only; "
                       "runs/wickets margin splits included per season & franchise (Phase 2 addition)",
            },
        },
    }


def build_matchups(d, m):
    """Q2 bundle: H2H stats + EB-logistic next-match dismissal model (backend/models/h2h_predictor.py)."""
    res = build_h2h_predictions(d, m)
    res["meta"] = {
        "generated_at": GENERATED,
        "sources": ["deliveries_cleaned.csv", "matches_cleaned.csv"],
        "conventions": {
            "dismissals": "bowler-credited kinds only (caught, bowled, lbw, caught and bowled, stumped)",
            "meetings": "unique (match_id) where the batter faced this bowler; super overs included (EDA_Q2 convention)",
            "balls": "deliveries faced (incl. wides); runs = batsman_runs off this bowler",
            "dismissal_rate": "dismissals / meetings * 100",
            "bunnies": f"top-5 per bowler by next_match_dismissal_prob, min {MIN_BUNNIES_BALLS} balls faced (EDA_Q2_Theory)",
        },
    }
    return res


def verify(bundles):
    """Assert every bundle against the verified CHART_INVENTORY.md benchmarks.

    In GROWN mode the dataset-dependent numeric benchmarks become advisory
    (printed, non-gating) — baseline drift after ingestion is expected — while
    the structural invariants below still gate the exit code.
    """
    checks = []

    # Structural invariants that must hold in ANY dataset state.
    grown_gating = {
        "model probs within [0,1]",
        "model probs discriminative (max > 0.30)",
        "bunnies cover >= 100 bowlers",
        "Chahal bunnies sorted by prob desc",
        "model metadata present (lr_diagnostics)",
        "Q5b margin splits present (Phase 2 schema addition)",
    }

    def ck(name, cond, detail=""):
        ok = bool(cond)
        if GROWN and name not in grown_gating:
            tag = "PASS" if ok else "ADVISORY"
            note = "" if ok else "  (baseline drift expected in grown-dataset mode)"
            print(f"[{tag}] {name}" + (f" — {detail}" if detail else "") + note)
            return
        checks.append(ok)
        print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))

    kpi = bundles["overview"]["kpi"]
    ck("matches == 1243", kpi["matches"] == 1243)
    ck("deliveries == 295732", kpi["deliveries"] == 295732)
    ck("blowout rate == 47.41", abs(kpi["blowout_rate_pct"] - 47.41) < 0.05, str(kpi["blowout_rate_pct"]))
    ck("median death SR == 165.76", abs(kpi["median_death_sr"] - 165.76) < 0.1, str(kpi["median_death_sr"]))

    tb = bundles["overview"]["top5_batters"]
    exp_names = ["V Suryavanshi", "FH Allen", "J Fraser-McGurk", "Priyansh Arya", "A Mhatre"]
    ck("top5 batters (names, strict-Q1 SR order)", [b["batsman"] for b in tb] == exp_names,
       str([(b["batsman"], b["strike_rate"]) for b in tb]))
    # inventory top-5 was computed with the wide/noball-only filter; the bundle uses the
    # strict-Q1 extras-purified filter (inventory's own "Conventions" line), so values sit
    # slightly higher — ordering/names are the substantive benchmark, values within ±5.0.
    ck("top5 batters SR within ±5.0 of inventory",
       all(abs(b["strike_rate"] - e) <= 5.0 for b, e in zip(tb, [229.08, 214.11, 198.43, 193.82, 184.10])))

    tw = bundles["overview"]["top5_bowlers"]
    exp_bowl = [("Sohail Tanvir", 6.23), ("A Chandila", 6.26), ("FH Edwards", 6.37),
                ("SM Pollock", 6.50), ("SMSM Senanayake", 6.50)]
    ck("top5 bowlers exact", [(b["bowler"], b["economy"]) for b in tw] == exp_bowl,
       str([(b["bowler"], b["economy"]) for b in tw]))

    bat = bundles["batting"]["batsmen"]
    ck("CH Gayle SR == 152.21", bat["CH Gayle"]["strike_rate"] == 152.21, str(bat["CH Gayle"]["strike_rate"]))
    abd = bat["AB de Villiers"]
    ck("AB de Villiers death SR == 228.2", abs(abd["death_sr"] - 228.2) < 0.15, str(abd["death_sr"]))
    ck("AB de Villiers death boundary % == 33.54", abs(abd["death_boundary_pct"] - 33.54) < 0.05,
       str(abd["death_boundary_pct"]))

    tv = bundles["toss_venue"]
    q3a = {r["toss_decision"]: r for r in tv["q3a_toss"]}
    ck("Q3a bat row == 414/188/45.41",
       (q3a["bat"]["matches"], q3a["bat"]["toss_converted"], q3a["bat"]["toss_win_pct"]) == (414, 188, 45.41))
    ck("Q3a field row == 820/446/54.39",
       (q3a["field"]["matches"], q3a["field"]["toss_converted"], q3a["field"]["chase_win_pct"]) == (820, 446, 54.39))
    eras = [e["chase_win_pct"] for e in tv["era_shifts"]]
    # NOTE: 54.7 (not EDA_Q3's 53.63) — the notebook's pd.cut(bins=[2007,...]) silently
    # dropped the 2007/08 season (year 2007 falls on the open lower bound). Inclusive
    # computation is correct; CHART_INVENTORY.md carries the correction note.
    ck("era chase % == [54.7, 56.61, 52.9] (2007/08 incl., corrects EDA_Q3 edge-effect)",
       eras == [54.7, 56.61, 52.9], str(eras))
    big = sum(1 for v in tv["q3b_venues"] if not v["small_sample"])
    ck("venues >=10 matches == 28", big == 28, f"{big} large, {len(tv['q3b_venues']) - big} small-sample flagged")

    dy = bundles["dynamics"]
    ck("Q5 D/L records == 23", dy["q5_dl"]["n"] == 23)
    ck("Q5b overall == 47.41", abs(dy["q5b_blowouts"]["overall_pct"] - 47.41) < 0.05)
    dom = {x["team"]: x for x in dy["q5b_blowouts"]["franchise_dominance"]}
    ck("MI blowout wins == 76", dom["Mumbai Indians"]["won"] == 76)
    ck("RCB blowouts conceded == 69", dom["Royal Challengers Bengaluru"]["conceded"] == 69)
    s26 = next(s for s in dy["q5b_blowouts"]["seasons"] if s["season"] == "2026")
    ck("2026 blowout pct == 57.53", s26["blowout_pct"] == 57.53)
    ck("Q5b margin splits present (Phase 2 schema addition)",
       "runs_blowouts" in dy["q5b_blowouts"]["seasons"][0]
       and "won_runs" in dy["q5b_blowouts"]["franchise_dominance"][0]
       and "overall_runs_pct" in dy["q5b_blowouts"])
    ck("Q4 n_innings == 2468", dy["q4_powerplay"]["n_innings"] == 2468, str(dy["q4_powerplay"]["n_innings"]))

    mu = bundles["matchups"]
    ch = [p for p in mu["pairs"] if p["bowler"] == "YS Chahal" and p["batsman"] == "SK Raina"]
    ck("Chahal-Raina == 4/12 (33.33%)",
       len(ch) == 1 and ch[0]["dismissals"] == 4 and ch[0]["meetings"] == 12 and ch[0]["dismissal_rate"] == 33.33)
    ch_w = sum(p["dismissals"] for p in mu["pairs"] if p["bowler"] == "YS Chahal")
    ck("Chahal wickets == 233", ch_w == 233, str(ch_w))
    probs = [p["next_match_dismissal_prob"] for p in mu["pairs"]]
    ck("model probs within [0,1]", min(probs) >= 0.0 and max(probs) <= 1.0,
       f"range [{min(probs):.3f}, {max(probs):.3f}], {len(probs)} pairs")
    ck("model probs discriminative (max > 0.30)", max(probs) > 0.30, f"max {max(probs):.3f}")
    ck("bunnies cover >= 100 bowlers", len(mu["bunnies"]) >= 100, f"{len(mu['bunnies'])} bowlers")
    ch_bun = mu["bunnies"].get("YS Chahal", [])
    ck("Chahal bunnies sorted by prob desc",
       len(ch_bun) > 0 and all(ch_bun[i]["next_match_dismissal_prob"] >= ch_bun[i + 1]["next_match_dismissal_prob"]
                               for i in range(len(ch_bun) - 1)))
    ck("model metadata present (lr_diagnostics)", "lr_diagnostics" in mu["model"],
       mu["model"].get("lr_diagnostics", {}).get("backend", "?"))
    return all(checks)


def main():
    m, d = load_data()
    os.makedirs(DATA_OUT, exist_ok=True)
    print("building overview..."); bundles = {"overview": build_overview(m, d)}
    print("building batting..."); bundles["batting"] = build_batting(d)
    print("building bowling..."); bundles["bowling"] = build_bowling(d)
    print("training h2h model + building matchups..."); bundles["matchups"] = build_matchups(d, m)
    print("building toss_venue..."); bundles["toss_venue"] = build_toss_venue(m)
    print("building dynamics..."); bundles["dynamics"] = build_dynamics(d, m)

    print("\nwriting JSON bundles...")
    for name, bundle in bundles.items():
        path = os.path.join(DATA_OUT, f"{name}.json")
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(bundle, fh)
        print(f"  {name}.json — {os.path.getsize(path):,} bytes")

    print("\nreloading + verifying JSON validity...")
    for name in bundles:
        path = os.path.join(DATA_OUT, f"{name}.json")
        with open(path, encoding="utf-8") as fh:
            reloaded = json.load(fh)
        assert reloaded and os.path.getsize(path) > 0, f"{name}.json empty!"
    print("all 6 bundles reload cleanly.")

    print("\n===== BENCHMARK VERIFICATION (CHART_INVENTORY.md) =====")
    ok = verify(bundles)
    print("\n" + ("PHASE 1 COMPLETE — ALL CHECKS PASSED." if ok else "PHASE 1 FAILED — SEE FAILURES ABOVE.")
          + ("  [grown-dataset mode: numeric benchmarks advisory]" if GROWN else ""))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()