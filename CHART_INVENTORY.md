# SeventhStump — Master Chart & Metric Inventory

**Dataset (upgraded 2026-12-17):** `matches_cleaned.csv` — 1,243 matches, seasons 2007/08 → 2026 (1,044 original Cricbuzz-id rows + 199 Cricsheet-synthesized rows with ids ≥ 9000001). `deliveries_cleaned.csv` — 295,732 balls, `match_id` ↔ `id` verified 1:1, overs 0-indexed (0–19), super-over innings flagged `is_super_over=1`.
**Conventions:** extras-purified SR/economy (Q1), bowler-credited dismissals only = caught/bowled/lbw/caught and bowled/stumped (Q2), min-120-ball thresholds for leaderboard stability.

---

## Q1 — Batter Strike Rate (`EDA_Q1.ipynb` → `EDA_Q1/batting_filtered.png`, `batting_matchwise_filtered.png`)
- **Verified:** CH Gayle career SR = **152.2** on the full dataset. Top SR (≥120 legal balls): V Suryavanshi 229.1, FH Allen 214.1, J Fraser-McGurk 198.4, Priyansh Arya 193.8, A Mhatre 184.1 — *caveat: short-innings debutants inflate SR; UI should show a balls-faced badge.* *(Convention note: leaderboard above was computed with the wide/noball-only filter; Phase 1 bundles use the strict-Q1 extras-purified filter → 230.1 / 215.4 / 202.7 / 196.8 / 184.1, identical ordering.)*
- **Chart:** horizontal bar leaderboard (Recharts `BarChart layout="vertical"`) + per-match drill-down line.
- **Columns:** `batsman, batsman_runs, wide_runs, noball_runs, bye_runs, legbye_runs, penalty_runs, match_id`.
- **JSON:** `[{ "batsman": "V Suryavanshi", "balls": 132, "runs": 302, "strike_rate": 229.08 }]`

## Q1b — Bowler Economy (`EDA_Q1.ipynb` → `filtered_bowling.png`, `filtered_bowling_matchwise.png`)
- **Verified:** most economical (≥120 balls): Sohail Tanvir **6.23**, A Chandila 6.26, FH Edwards 6.37, SM Pollock 6.50.
- **Chart:** horizontal bar (ascending economy) + per-match economy trend.
- **Columns:** `bowler, total_runs, bye_runs, legbye_runs, match_id`.
- **JSON:** `[{ "bowler": "Sohail Tanvir", "balls": 132, "runs_conceded": 137, "economy": 6.23 }]`

## Q2 — Bowler ↔ Batter Head-to-Head (`EDA_Q2.ipynb` → `EDA_Q2/*.png`)
- **Verified:** 13,462 bowler-credited dismissals total. YS Chahal: **233 wickets**; most-dismissed MA Agarwal (7), N Rana (6), Q de Kock (6). SK Raina vs Chahal: **4 dismissals in 12 matches = 33.3%** dismissal rate.
- **Chart:** horizontal bar (dismissal-rate ranking) + duel scorecard (`StatCard` trio: count / innings / rate %).
- **Columns:** `bowler, batsman, player_dismissed, dismissal_kind, match_id`.
- **JSON:** `{ "bowler": "YS Chahal", "wickets": 233, "matchups": [{ "batsman": "SK Raina", "innings_faced": 12, "dismissal_count": 4, "dismissal_rate": 33.33 }] }`

## Q3a — Toss Decision vs Outcome (`EDA_Q3.ipynb` → `EDA_Q3/Q3a_toss_decision_winrates.png`)
- **Verified:** toss winners convert **54.4% fielding-first vs 45.4% batting-first**; chase-win share ~54.5% regardless of decision.
- **Chart:** grouped bar (3 metrics × 2 decisions).
- **Columns:** `toss_winner, toss_decision, winner, team1, team2`.
- **JSON:** `[{ "toss_decision": "field", "matches": 820, "toss_win_pct": 54.39, "bat_first_win_pct": 45.61, "chase_win_pct": 54.39 }]`

## Q3b — Venue Bias + Era Shift (`EDA_Q3.ipynb` → `Q3b_venue_stacked.png`, `Q3b_venue_bias_ranking.png`, `Q3b_era_shift.png`, `Q3b_venue_era.png`)
- **Verified:** 28 venues ≥10 matches. Most batting-friendly: **Narendra Modi Stadium (−29.4pp)**; most chase-friendly: Saurashtra CA Stadium (+40.0pp, n=10 — small-sample flag). Eras: chase win % **54.7** (2008-14) → 56.6 (2015-19) → 52.9 (2020-26). *(Correction: the first era figure was 53.6 in EDA_Q3 — its `pd.cut(bins=[2007,…])` open lower bound silently dropped the 2007/08 season (58 matches, 62.1% chase wins); 54.7 is the inclusive, correct value.)*
- **Chart:** stacked horizontal bar (bat-vs-chase share), bias ranking bar, era grouped bar. Venue **heatmap deferred** to phase 2.
- **Columns:** `venue, city, season, toss_decision, toss_winner, team1, team2, winner`.
- **JSON:** `[{ "venue": "Wankhede Stadium", "matches": 132, "bat_first_win_pct": 45.5, "chase_win_pct": 54.5, "chasing_bias": 9.1 }]`

## Q4 — Powerplay Aggression vs Wins (`EDA_Q4.ipynb` → `Q4_sr_inflection.png`, `Q4_sr_boxplot.png`, `Q4_wickets_winrate.png`)
- **Verified (2,468 PP innings):** win % by SR bin — <75: **27.6%**, 75-100: 41.1%, 100-125: 48.0%, 125-150: **50.9% (inflection)**, 150+: **64.6%**. PP wickets: 0 wickets → 68.5% win, 3+ → <28%. corr(SR,win)=**0.215**, corr(wickets,win)=**−0.295**.
- **Chart:** win-rate inflection curve (bar + `ReferenceLine` at 50%), boxplot, wickets step chart. Optional scatter quadrant (pp_sr × pp_wickets, colored by won).
- **Columns:** `match_id, batting_team, over, wide_runs, noball_runs, batsman_runs, total_runs, player_dismissed, is_super_over, winner`.
- **JSON:** `[{ "sr_bin": "150+", "innings": 494, "wins": 319, "win_pct": 64.57 }]`

## Q5 — DLS Fairness (`EDA_Q5.ipynb` → `Q5_dl_scatter.png`)
- **Verified:** 23 D/L matches. Chase-win % collapses **80% → 33%** as 2nd-innings PP wickets go 0 → 4. No clean monotonic 1st-innings-PP-SR → target bias (small-n caveat shown in UI).
- **Chart:** scatter (inn1_pp_sr × target_runs, hue = batting-first won) + wicket-step bar.
- **Columns:** `method, target_runs, target_overs, toss_decision, toss_winner, team1, team2, winner` + deliveries PP aggregates.
- **JSON:** `[{ "id": 336022, "season": "2007/08", "venue": "Feroz Shah Kotla", "inn1_pp_sr": 96.4, "target_runs": 143, "target_overs": 14.0, "inn1_team_pp_won": false }]`

## Q5b — Blowout Margins (`EDA_Q5.ipynb` → `Q5b_blowout_by_season.png`, `Q5b_margin_hist.png`, `Q5b_team_dominance.png`)
- **Verified:** **47.4%** of 1,234 decided matches were blowouts (≥40 runs OR ≥6 wickets). Season range 37.8% (2012) → **57.5% (2026)**. MI most dominant (76 won); RCB most conceded (69).
- **Chart:** season bar, margin histogram (dual-series runs/wickets + threshold `ReferenceLine`), grouped dominance bar.
- **Columns:** `result, result_margin, season, winner, team1, team2`.
- **JSON:** seasons `[{ "season": "2026", "matches": 73, "blowouts": 42, "blowout_pct": 57.53 }]`; teams `[{ "team": "Mumbai Indians", "won": 76, "conceded": 61 }]`

## Death Overs (`EDA_Death_Overs.ipynb` → `EDA_Death/*.png`)
- **Verified:** 151 batsmen ≥120 death balls. Median death SR **165.8** vs regular **120.3**; **149/151** faster in the death. Top: AB de Villiers 228.2 (805 balls), RM Patidar 222.5, LS Livingstone 221.2. Boundary % leaders: RM Patidar 35.0, ABD 33.5, RR Pant 31.8.
- **Chart:** quadrant scatter (regular vs death SR, median lines), top-finishers bar, segment grouped bar (PP/Middle/Death), boundary-% bar.
- **Columns:** `batsman, over, batsman_runs, wide/noball/bye/legbye/penalty_runs, is_super_over, inning`. Segments: PP 0-5, Middle 6-14, Death 15-19.
- **JSON:** `[{ "batsman": "AB de Villiers", "segment": "Death", "balls": 805, "runs": 1837, "sr": 228.2, "boundary_pct": 33.54 }]`

---

### Known limitations (documented, not dead features)
1. Synthesized matches (199) carry `match_type='League'` — Cricsheet playoff files lack `match_number`; no EDA question consumes `match_type`.
2. Super-over balls (`is_super_over=1`) remain included in the legacy Q1/Q2 notebooks (≤0.03% of balls); Q4/Q5/Death explicitly exclude them.
3. Team names canonicalized to modern franchises (Daredevils→Capitals, KXIP→Punjab Kings, RCB→Bengaluru, RPS→Supergiants) in **both** files.
4. Old 2008–2017 files preserved in `raw_datasets/backup_2017/`; Cricsheet raw source in `raw_datasets/cricsheet_staging/`.
5. Q1/Q2 `input()` prompt in EDA_Q2 was replaced by a headless default (`bowler = "YS Chahal"`, original line kept as comment) so notebooks execute under nbclient.