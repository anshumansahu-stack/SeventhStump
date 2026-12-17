# Changelog

All notable changes to this project are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/); the project adheres to
semantic versioning once a release is cut. All Python work runs strictly inside
`seventhstump_venv` (Python 3.14.6) — the global interpreter is never modified.

## [Unreleased]

### Phase 1 — SeventhStump data layer & H2H model (2026-12-17)

#### Added — scripts
- `backend/precompute.py` — Phase 1 precompute pipeline. Reads `matches_cleaned.csv`
  (1,243 rows) + `deliveries_cleaned.csv` (295,732 rows), builds all six JSON bundles,
  writes them to `SeventhStump/public/data/`, reloads them to prove validity, and
  self-verifies 27 benchmarks from `CHART_INVENTORY.md` (exit code 1 on any failure).
  Run: `seventhstump_venv\Scripts\python.exe backend\precompute.py`.
- `backend/models/h2h_predictor.py` — Q2 "bunny" model (see ML section below).
- `CHANGELOG.md` — this file.

#### Added — ML model
- **`h2h_next_match_dismissal_predictor`** (shipped inside `matchups.json` → `model`):
  - **Type:** hierarchical empirical Bayes (Beta-Bernoulli).
  - **Shipped probability:** `next_match_dismissal_prob = (pair_dismissals + K*p0) / (pair_meetings + K)`,
    K_H2H=4, with prior `p0 = clip(bat_eb * bowl_wickets_per_meeting_eb / base_rate, 0.05, 0.60)`
    — batter career dismissal rate × bowler wicket-taking rate (both EB-smoothed, K=10/6).
  - **Signals used (per spec):** H2H dismissal rate (pair likelihood), batter career dismissal
    rate, bowler strike rate. Leak-free chronological sweep (61,429 meetings, 31,381 pairs).
  - **LR diagnostic (spec compliance):** `CalibratedClassifierCV(LogisticRegression, sigmoid, cv=3)`
    on EB-smoothed features `[h2h_eb, bat_eb, log_bpw]`, chronological 80/20 split (49,143/12,286):
    test log-loss **0.5349** vs base-rate 0.5348, Brier 0.1751, AUC **0.5149** → recorded honest
    finding: H2H-only logistic features carry weak incremental signal; EB posterior shipped instead.
    numpy IRLS + Platt fallback included for portability.
  - **Output quality:** prob range [0.033, 0.685]; bunnies (top-5 per bowler, ≥20 balls faced per
    `EDA_Q2_Theory`) generated for 257 bowlers. Sample: YS Chahal → MA Agarwal 0.6026 (7/10),
    Q de Kock 0.5587 (6/9), JM Bairstow 0.5168, A Badoni 0.5165, MK Lomror 0.5025.

#### Added — JSON outputs (`SeventhStump/public/data/`, all reload-verified)
| File | Size | Contents |
|---|---|---|
| `overview.json` | 2,177 B | hero KPIs (1,243 matches, 295,732 deliveries, 47.41% blowouts, 165.76 median death SR), top-5 batters/bowlers, season sparkline |
| `batting.json` | 1,364,529 B | per-batter: overall SR, PP/Middle/Death splits, regular-vs-death SR, boundary % (career + death), per-match SR trends |
| `bowling.json` | 1,277,188 B | per-bowler: overall economy, phase economies, wickets, per-match economy trends |
| `matchups.json` | 6,080,913 B | 31,381 H2H pairs (dismissals, meetings, balls, runs, dismissal_rate, eb_prior_p0, next_match_dismissal_prob), bunnies, model card |
| `toss_venue.json` | 9,893 B | Q3a toss conversion, all 46 venues with chasing bias + small-sample flags (18), era shifts |
| `dynamics.json` | 10,676 B | Q4 SR bins (<100/100-125/125-150/150+) + wicket drop-off (0…4+), 23 D/L scatter records, Q5b season blowouts + franchise dominance |

#### Changed — dependencies (seventhstump_venv only)
- Added `scikit-learn 1.10.0` (+ `scipy 1.18.1`, `joblib 1.6.0`, `threadpoolctl 3.8.0`).

#### Verified — 27/27 benchmark checks passed
matches=1243 · deliveries=295732 · blowout=47.41% · median death SR=165.76 · top-5 bowlers exact
(Tanvir 6.23 …) · CH Gayle SR=152.21 · ABD death SR=228.2 / boundary 33.54% · Q3a 414/188/45.41 +
820/446/54.39 · eras [54.7, 56.61, 52.9] · 28 large venues · D/L n=23 · MI 76 blowout wins ·
RCB 69 conceded · 2026 blowout 57.53% · Q4 n=2468 · Chahal 233 wickets · Chahal–Raina 4/12=33.33%.

#### Fixed / documented
- **Era-stat correction:** `EDA_Q3.ipynb`'s `pd.cut(bins=[2007,…])` open lower bound silently
  dropped the 2007/08 season (58 matches, 62.1% chase wins). Notebook era cell, findings cell and
  `CHART_INVENTORY.md` corrected to the inclusive value **54.7%**; notebook re-executed (0 errors).
- **SR convention note:** inventory's top-5 SR leaderboard used the wide/noball-only filter; the
  bundles use the strict-Q1 extras-purified filter (230.1/215.4/202.7/196.8/184.1, identical
  ordering). Both documented in `CHART_INVENTORY.md`.
- **Backup recovery (Phase 0 follow-up):** `raw_datasets/backup_2017/deliveries_cleaned.csv` had
  been clobbered with the upgraded file; regenerated faithfully from `raw_datasets/deliveries.csv`
  using the exact old cleaning rule (RPS team unification) — 150,460 rows, match_id 1–636 verified.

### Phase 0 — dataset upgrade & EDA suite (2026-12-17, earlier this session)
- Cricsheet `ipl_csv2.zip` ingested (`raw_datasets/cricsheet_staging/`); (date + canonical
  team-pair) crosswalk aligned deliveries 1:1 with `matches_cleaned`; 199 missing matches
  (2014×13, 2020/21×38, 2025×74, 2026×74) synthesized from `_info.csv` with ids ≥ 9000001.
- `matches_cleaned.csv` → 1,243 rows (2007/08–2026); `deliveries_cleaned.csv` → 295,732 balls;
  team names canonicalized (Daredevils→Capitals, KXIP→Punjab Kings, RCB→Bengaluru, RPS→Supergiants);
  old files backed up to `raw_datasets/backup_2017/`.
- Notebooks: `EDA_Q1`/`EDA_Q2` re-verified headless (savefig-before-show fix; Q2 `input()` →
  documented headless default); new `EDA_Q3.ipynb`, `EDA_Q4.ipynb`, `EDA_Q5.ipynb`,
  `EDA_Death_Overs.ipynb` executed with 16 charts across `EDA_Q3/`, `EDA_Q4/`, `EDA_Q5/`,
  `EDA_Death/`.
- `CHART_INVENTORY.md` created (master chart/metric/JSON-shape inventory).