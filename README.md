<div align="center">

# 🏏 SeventhStump

### An IPL analytics co-pilot over 19 seasons of ball-by-ball data

![Seasons](https://img.shields.io/badge/seasons-2007%2F08%E2%80%932026-a3e635?style=flat-square)
![Matches](https://img.shields.io/badge/matches-1%2C243-facc15?style=flat-square)
![Deliveries](https://img.shields.io/badge/deliveries-295%2C732-34d399?style=flat-square)
![Tests](https://img.shields.io/badge/tests-20%2F20_passing-052e16?style=flat-square)
![Stack](https://img.shields.io/badge/stack-MERN_%2B_precomputed_JSON-64748b?style=flat-square)

**MERN** (Express 5 + MongoDB/in-memory · React 19 + Vite 8) · **precomputed JSON bundles** ·
**empirical-Bayes H2H model** · **NL ask-routing** · **live + over-by-over replay** ·
**automated Cricsheet retrain loop**

</div>

---

## Table of Contents

1. [What Is This?](#what-is-this)
2. [Architecture](#architecture)
3. [Feature Breakdown — the 6 Screens](#feature-breakdown--the-6-screens)
4. [Verified Benchmarks (2007/08 – 2026)](#verified-benchmarks-200708--2026)
5. [Data Pipeline & the Phase 4 Retrain Loop](#data-pipeline--the-phase-4-retrain-loop)
6. [Tech Stack](#tech-stack)
7. [Getting Started](#getting-started)
8. [Environment Variables](#environment-variables)
9. [API Reference](#api-reference)
10. [Testing](#testing)
11. [Architecture & Interview Walkthrough](#architecture--interview-walkthrough)
12. [Repository Layout](#repository-layout)
13. [Design System](#design-system)
14. [Known Limitations](#known-limitations)
15. [Credits](#credits)

---

## What Is This?

SeventhStump turns **19 seasons (2007/08 – 2026) of IPL ball-by-ball data** — 1,243 matches,
295,732 deliveries — into a six-screen analytics workspace:

- **Descriptive labs** for batters (strict-Q1 strike rates, phase splits, boundary profile) and
  bowlers (economy, phase wickets, per-match trends) — every number mirrors the EDA notebook
  conventions exactly and is **machine-verified against 28 benchmarks** at generation time.
- A **Matchup Engine** that ranks "bunnies" per bowler using a hierarchical **empirical-Bayes
  next-match-dismissal model** (honest logistic-regression diagnostics included).
- **Toss & venue** conversion/chase-bias tables with era shifts, plus a **Dynamics** screen
  (powerplay SR inflection, D/L scatter, blowout trends).
- A **Live** screen: live scorecards (optional CricketData.org key, 60 s TTL cache) with graceful
  offline preview + full **over-by-over replay** of any indexed match (win-probability overlay,
  powerplay pace gauge), and a **natural-language ask bar** that routes questions to the right
  screen with filters and metrics attached.
- An **automated post-match retrain loop** (`scripts/sync_cricsheet.py`): composite-key
  deduplication, schema-preserving CSV appends, bundle regeneration, and a CHANGELOG entry —
  triggerable via `POST /api/retrain/sync`, a daily cron, or by hand.

Everything the UI needs is **precomputed into six static JSON bundles** — the React app is fully
functional offline; Express only adds live/replay/ask/retrain.

---

## Architecture

```
 ═══════════════════════════════ BUILD TIME (offline) ═══════════════════════════════

   Cricsheet ipl_csv2.zip ──► datasets_cleaning.ipynb ──► matches_cleaned.csv    (1,243 × 21 cols)
          │                                          ╲──► deliveries_cleaned.csv (295,732 × 21 cols)
          │                                            1:1 join via (date, canonical team-pair)
          │                                            crosswalk — never raw filename ids
   scripts/sync_cricsheet.py   ◄── POST /api/retrain/sync · daily cron (off by default)
   Phase 4 loop:  download → composite-key dedup → append CSVs → precompute → CHANGELOG
          │
          ▼
   backend/precompute.py ──► SeventhStump/public/data/*.json
          │                  6 bundles + Q2 H2H empirical-Bayes model
          │                  self-verifying: 28/28 benchmarks vs CHART_INVENTORY.md
          │
 ═══════════════════════════════ RUN TIME ═══════════════════════════════════════════
          │                                          │
          ▼                                          ▼
   static /data/*.json (Vite)                          Express 5 — :5000
   overview 2 KB · batting 1.3 MiB                     /api/live    60 s TTL cache ─► CricketData.org
   bowling 1.2 MiB · matchups 5.8 MiB                  (key optional) ─► preview fallback
   toss_venue 10 KB · dynamics 10 KB                   /api/replay  streaming CSV indexer (WP overlay)
          │                                          /api/ask     NL intent router
          │                                          /api/retrain sync trigger + RetrainLog
          │                                          Mongo ▸ in-memory zero-crash store
          ▼                                          ▼
   ┌────────────────────────────────────────────────────────────────────────┐
   │   React SPA — Vite :5173   ·   6 screens   ·   ⌘K command bar          │
   │   Home · Players · Matchups · Venues · Dynamics · Live                 │
   │   useDataBundle lazy cache — the 6.08 MB matchups.json is fetched      │
   │   only on /matchups; Home pulls ~2 KB overview + ~10 KB toss_venue     │
   └────────────────────────────────────────────────────────────────────────┘
```

---

## Feature Breakdown — the 6 Screens

### 1. Home (`/`) — the KPI wall
Dataset KPIs (matches, deliveries, seasons, franchises, venues, batters, bowlers), top-5
strike-rate and economy boards, season blowout trend, and an era chase-win snapshot.
Loads only `overview.json` (~2 KB) + `toss_venue.json` (~10 KB) — first paint never waits on
the big bundles. Carries the ⌘K command bar and the dynamic API-status badge
(`MERN API Connected` / `Static Bundles · Offline`).

### 2. Players (`/players`) — batting & bowling labs (Q1 / Q1b)
739 batters and 578 bowlers from `batting.json` (1.30 MiB) / `bowling.json` (1.22 MiB):
- **Batting:** strict-Q1 strike rate, phase splits (Powerplay 0–5 / Middle 6–14 / Death 15–19),
  boundary %, regular-vs-death SR, and per-match SR trend charts.
- **Bowling:** Q1b economy (byes/leg-byes purged), phase economies, bowler-credited wickets,
  per-match economy trends.
Every convention note is surfaced in-chart via the `ChartInfoButton` popovers.

### 3. Matchups (`/matchups`) — the H2H matchup engine (Q2)
The only screen that loads `matchups.json` (5.8 MiB / **6.08 MB**), lazily and exactly once:
- batter × bowler pair table (meetings, balls, runs, dismissals, dismissal rate),
- **`next_match_dismissal_prob`** from the hierarchical empirical-Bayes model + `eb_prior_p0`,
- per-bowler **"bunnies"** top-5 lists (min 20 balls faced),
- the honest **logistic-regression diagnostic panel** (test AUC ≈ 0.52 → why the EB posterior
  is shipped instead).

### 4. Venues (`/venues`) — toss & venue intelligence (Q3)
Toss conversion by decision (bat 414 matches / 45.41 %; field 820 / 54.39 % chase-win),
per-venue chasing bias with small-sample flags (28 large-sample venues of 46), and era shifts
(54.7 % → 56.61 % → 52.9 % chase-win across 2008–14 / 2015–19 / 2020–26).

### 5. Dynamics (`/dynamics`) — phase & match-state analysis (Q4 / Q5 / Death)
- **Powerplay SR inflection curve:** win % by PP-SR bin across 2,468 innings — break-even
  125–150, inflection 150+ (**65.32 %** win rate).
- PP wicket-dropoff table, D/L scatter records (23 matches), blowout trends by season
  (2026: 57.53 %) and franchise dominance (runs vs wickets margin splits).

### 6. Live (`/live`) — live, replay & ask
- **Live mode:** CricketData.org scorecard when `CRICKET_API_KEY` is set (60 s TTL cache);
  otherwise a bundle-enriched **upcoming preview** (fixture stand-in = latest dataset match).
- **Replay mode:** over-by-over frames for any of the 1,243 indexed matches — cumulative score,
  run rate, heuristic **win-probability overlay**, powerplay SR **triggers**, and the PP pace
  gauge placing the selected match's 1st-innings PP SR on the historical Q4 curve.
- **Ask bar:** natural-language questions (`"Chahal vs Raina"`, `"Wankhede toss bias"`,
  `"death finishers"`, `"blowouts 2026"`, `"powerplay inflection"`) → `POST /api/ask` returns
  `{ route, filters, answerSummary, metrics }` and the UI navigates + applies them.

---

## Verified Benchmarks (2007/08 – 2026)

Every number below is **recomputed and asserted at bundle-generation time** by
`backend/precompute.py` (28/28 self-verifying checks; master spec in `CHART_INVENTORY.md`).

| Metric | Value | Convention |
|---|---|---|
| Dataset | 1,243 matches · 295,732 balls · 15 franchises · 46 venues | 2008-04-18 → 2026-05-31 |
| Blowout rate | **47.41 %** | won by ≥ 40 runs OR ≥ 6 wickets, decided matches |
| Median death SR | **165.76** | batters with ≥ 120 legal death-over balls |
| Era chase-win % | **54.7 / 56.61 / 52.9** | 2008–14 / 2015–19 / 2020–26 (2007/08 incl.) |
| Toss → bat first | 414 matches, **45.41 %** converted | |
| Toss → field first | 820 matches, **54.39 %** chase-win | |
| PP inflection (150+ SR) | **65.32 %** win rate, 2,468 innings | wide/noball legal filter, super-overs excluded |
| D/L records | **23** | `method == 'D/L'` |
| Top SR (strict Q1, ≥120 balls) | V Suryavanshi **230.11** · FH Allen 215.43 · J Fraser-McGurk 202.67 · Priyansh Arya 196.75 · A Mhatre 184.10 | |
| Top economy (Q1b, ≥120 balls) | Sohail Tanvir **6.23** · A Chandila 6.26 · FH Edwards 6.37 · SM Pollock 6.50 · SMSM Senanayake 6.50 | |
| Career landmarks | CH Gayle SR **152.21** · AB de Villiers death SR **228.2** (33.54 % death boundaries) | |
| Signature matchup | YS Chahal v SK Raina **4/12 (33.33 %)** · Chahal dataset wickets **233** | EB model inputs |
| H2H model diagnostic | LR test **AUC ≈ 0.52** vs base → EB posterior shipped | hierarchical Beta-Bernoulli |

**Two honest corrections** carried in the inventory: era chase-win is **54.7 %** (not the
notebook's 53.6 % — a `pd.cut` open bound silently dropped 2007/08) and the 150+ PP bin is
**65.32 %** (not 64.6 % — a legacy 5-bin value). Bundles render the corrected figures.

---

## Data Pipeline & the Phase 4 Retrain Loop

```
Cricsheet ipl_csv2.zip ─► datasets_cleaning.ipynb ─► matches_cleaned.csv (21 cols)
                                                   ╲► deliveries_cleaned.csv (21 cols)
                                                     1:1 via (date, canonical team-pair) crosswalk
```

1. **Standardization** — canonical franchise names (Daredevils→Capitals, KXIP→Punjab Kings,
   RCB→Bengaluru, RPS→Supergiants), normalized venues, ISO dates, 0-indexed overs,
   `is_super_over` flags, `method='D/L'` handling, bowler-credited dismissal kinds.
2. **Precompute** — `backend/precompute.py` builds the 6 JSON bundles + the Q2 H2H EB model and
   **self-verifies 28/28 benchmarks** (grown-dataset mode keeps structural invariants gating).
3. **Phase 4 retrain loop** — `scripts/sync_cricsheet.py` (strictly inside `seventhstump_venv`):
   downloads the latest `ipl_csv2.zip` (or `--local-zip` offline), finds genuinely new matches by
   **composite key `(date, sorted canonical team pair)`** — never by Cricsheet filename id —
   appends under the asserted 21-column schemas with sequential ids from `max(9M)+1`
   (currently `9000200+`), re-runs precompute, and appends a dated `CHANGELOG.md` entry.
   `--dry-run` reports without touching anything; every run prints a `SYNC_SUMMARY {json}` line.
4. **Triggers** — `POST /api/retrain/sync` (busy-guarded, `{"dry_run":true}` supported, result
   recorded in `RetrainLog`), a disabled-by-default daily cron (`ENABLE_CRICSHEET_CRON=true`),
   or the CLI directly.

---

## Tech Stack

| Layer | Choices |
|---|---|
| Frontend | React 19 + Vite 8, react-router-dom 7, Recharts 3, Tailwind CSS 4, Playwright (e2e), oxlint |
| Backend | Express 5 (ESM), Mongoose 8, node-cron, `node:test` |
| Data | pandas / numpy / scikit-learn (optional) in `seventhstump_venv` (Python 3.14.6) |
| Storage | Static JSON bundles (analytics) · MongoDB *or* in-memory Map (live cache, retrain log) |
| DevEx | concurrently root runner, `.env.example`s on both sides, 3 test gates (20 tests) |

---

## Getting Started

**Prerequisites:** Node ≥ 20 (verified on v24.18.1) · Python 3.x (verified on 3.14.6) ·
optional MongoDB + CricketData.org key.

```powershell
# 1) Python environment — ALL python work happens strictly inside this venv
python -m venv seventhstump_venv
.\seventhstump_venv\Scripts\Activate.ps1
pip install pandas numpy scikit-learn     # scikit-learn optional (numpy IRLS fallback exists)

# 2) Regenerate bundles + model (optional — committed bundles are ready to serve)
python backend\precompute.py              # exits non-zero unless 28/28 benchmarks pass

# 3) JS dependencies
npm install                               # root runner (concurrently)
npm --prefix server install
npm --prefix SeventhStump install

# 4) Configure
Copy-Item server\.env.example server\.env # set MONGO_URI / CRICKET_API_KEY as needed

# 5) Run both servers together
npm run dev                               # Express :5000 + Vite :5173

# 6) Phase 4 retrain (manual)
.\seventhstump_venv\Scripts\python.exe scripts\sync_cricsheet.py --dry-run
Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/retrain/sync -ContentType 'application/json' -Body '{"dry_run":true}'
```

---

## Environment Variables

### `server/.env` (copy from `.env.example`)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `5000` | Express listen port |
| `MONGO_URI` | *(blank)* | MongoDB URI. Blank **or** unreachable → transparent in-memory fallback; every endpoint still works |
| `CRICKET_API_KEY` | *(blank)* | CricketData.org key. Blank → `/api/live` serves the bundle-enriched upcoming preview |
| `CORS_ORIGIN` | `http://localhost:5173` | Comma-separated allowed origins |
| `ENABLE_CRICSHEET_CRON` | `false` | Phase 4 daily auto-sync (off by default; enable during live seasons) |
| `CRICSHEET_CRON_SCHEDULE` | `0 4 * * *` | Cron schedule for the sync job |
| `PYTHON_BIN` | *(blank)* | Override the `seventhstump_venv` python used by the retrain spawn |

### `SeventhStump/.env` (copy from `.env.example`)

| Variable | Default | Purpose |
|---|---|---|
| `VITE_API_URL` | `http://localhost:5000` | Express base URL (UI degrades to static-bundle mode when unreachable) |

---

## API Reference

| Endpoint | Description |
|---|---|
| `GET /api/health` | Liveness, DB mode (`mongodb`/`memory`), dataset counts, uptime |
| `GET /api/live` | Live scorecard (60 s TTL cache) — or `upcoming` preview without a key; `cached` flag + failure `note` |
| `GET /api/replay/matches` | Indexed match list for the replay picker |
| `GET /api/replay/:matchId` | Over-by-over frames: cumulative score, RR, win-probability overlay, PP triggers |
| `POST /api/ask` | `{ query }` → `{ route, filters, answerSummary, metrics }` NL router |
| `GET /api/retrain/status` | Latest `RetrainLog` entry + dataset counts + `cronEnabled` + `datasetMatches` |
| `POST /api/retrain/sync` | Spawns the venv sync (busy-guarded → `409`; `{"dry_run":true}` supported); records result |

---

## Testing

Three gates, 20 tests, all green:

| Gate | Command | Coverage |
|---|---|---|
| **UI e2e** | `npm run test:e2e` | Playwright — 9/9 (all 6 screens, command bar, badges) |
| **API** | `node --test server/tests/phase3.test.js` | 5/5 (health, live fallback, replay, ask, retrain endpoints) |
| **Retrain pipeline** | `node --test server/tests/phase4.test.js` | 6/6 (dry-run idempotency, 409 busy-guard, synthetic end-to-end ingestion + byte-exact restore, cleanliness proof) |

The Phase 4 suite is the interesting one: it builds a **synthetic Cricsheet archive** (a fake
2027-03-22 MI v CSK fixture, one over of 6 balls, dayfirst-slash info date), runs the *real*
ingestion pipeline against it, asserts 1,244 matches / id `9000200` / 21-column delivery parity /
refreshed `overview.json` / automated CHANGELOG entry — then restores every touched file
byte-exactly in a `finally` block and proves cleanliness with SHA-256 hashes.

---

## Architecture & Interview Walkthrough

*Written as a 2-hour interview-prep script: each subsection is a decision you can defend —
the problem, the options considered, the choice, and the proof.*

### 0. The 30-second pitch

> "SeventhStump is a MERN analytics co-pilot over 19 seasons of IPL ball-by-ball data. The
> heavy lifting happens at build time: a pandas pipeline standardizes 1,243 matches and 295,732
> deliveries into two schema-frozen CSVs, and `precompute.py` turns them into six self-verifying
> JSON bundles plus an empirical-Bayes H2H model. The React SPA lazy-loads those bundles per
> route, so it's fully functional offline. Express adds the mutable parts — live scores behind a
> 60-second TTL cache with offline fallbacks, an over-by-over replay indexer, an NL ask-router,
> and a retrain trigger that spawns a composite-key-deduplicated Cricsheet sync. Three test
> gates — 20 tests — cover UI, API, and the ingestion pipeline, including a synthetic
> end-to-end ingestion with byte-exact restore."

### 1. The join: two ID spaces, one truth key

**The problem.** The repo inherited `matches_cleaned.csv` from a Cricbuzz-sourced build: 1,044
legacy rows with Cricbuzz ids (`335982`–`1426312`). The ball-by-ball `deliveries_cleaned.csv`
came from Cricsheet, whose match ids are a *third* space (filename ids like `1082591`…`1529312`).
There is **no shared key** — and matching on Cricsheet's filename id alone would silently
duplicate or miss matches, because the same fixture exists under different ids per source.

**The solution — a crosswalk on `(date, canonical team pair)`.**
- Canonicalize both sides first: franchise aliases (Daredevils→Capitals, KXIP→Punjab Kings,
  RCB→Bengaluru, RPS→Supergiants), venue normalization, ISO dates (info files mix `2017-04-05`
  and dayfirst `05/04/2017` — both normalize; this is `iso_date()` in the sync script).
- Key = `(date, sorted([team1, team2]))`. Sorting kills home/away ordering noise; the date
  disambiguates repeated fixtures (the same pair meets ~2–4× per season).
- 1,243 matches joined 1:1 with the deliveries; the **199 Cricsheet matches with no Cricbuzz
  row** were synthesized into `matches_cleaned.csv` with ids in a **reserved 9M block**
  (`9000001`–`9000199`) — structurally incapable of colliding with the legacy space
  (max legacy id 1,426,312 ≪ 9,000,001).

**Why it mattered.** Before the join, toss/venue features were impossible (toss data lives only
in the matches file); the join unblocked all of Q3 and the `date-parsed` column the replay
indexer sorts on.

**Interview follow-ups.**
- *Why not fuzzy team matching alone?* Same pair plays multiple times per season; only the date
  disambiguates. And renames break naive string equality — hence canonicalization *before* keys.
- *Why a reserved id block instead of renumbering everything?* Renumbering 1,044 legacy rows
  would invalidate every external reference; an append-only 9M block keeps history stable and
  makes "synthesized" rows self-describing (`id ≥ 9000000`).

### 2. Extras-purified formulas: every metric has a documented filter

Raw `deliveries` rows count wides, no-balls, byes and leg-byes. Left unfiltered they corrupt
both rate stats, so each question family has an explicit, notebook-mirrored filter:

| Metric | Filter | Why |
|---|---|---|
| **Batting SR** (Q1) | **strict-Q1**: drop any row with wide/noball/bye/legbye/penalty > 0; `SR = batsman_runs / legal balls × 100` | A wide isn't *faced*; a no-ball's extra delivery inflates the ball count; byes/leg-byes credit the team, not the batter. Super-over balls **are** included (EDA_Q1 never filtered them). |
| **Bowling economy** (Q1b) | drop bye/leg-bye rows; `eco = total_runs / pure balls × 6` | Byes aren't the bowler's fault — charging them inflates economy. Wickets count **bowler-credited kinds only** (caught, bowled, lbw, c&b, stumped) — run-outs aren't. |
| **PP SR / D-L** (Q4/Q5) | legal = no wide/noball; super-overs excluded; overs 0-indexed (PP 0–5, middle 6–14, death 15–19) | Phase stats describe *planned* cricket; super-overs are a different game state. |

**The reproducibility contract.** These conventions are identical in the EDA notebooks,
`precompute.py`, and the in-chart `ChartInfoButton` popovers — and `precompute.py` **asserts 28
benchmarks** at generation time, so a convention drift fails the build instead of shipping a
wrong chart. This is also where the two honest corrections came from (era chase-win 54.7 % vs
the notebook's 53.6 % — a `pd.cut` open bound dropped 2007/08; 150+ PP bin 65.32 % vs a legacy
5-bin 64.6 %): when the notebook and the inclusive recomputation disagreed, the recomputation
was debugged, documented in `CHART_INVENTORY.md`, and adopted.

### 3. The Q2 H2H model: why empirical Bayes beat the regression

**Goal.** For every (bowler, batter) pair: *P(bowler dismisses batter in their next meeting)* —
the "bunny" ranking on the Matchups screen.

**The naive trap.** The obvious estimator is the pair's own H2H dismissal rate. But H2H samples
are tiny — Chahal v Raina is 4 dismissals in 12 meetings = 33.3 %, whose confidence interval is
enormous. Ranking on raw rates promotes noise.

**The honest diagnostic first.** Per spec, a calibrated logistic regression (sklearn
`LogisticRegression + CalibratedClassifierCV(sigmoid, cv=3)`, with a numpy IRLS + Platt-scaling
fallback when sklearn is absent) was trained on EB-smoothed features `[h2h_eb, bat_eb, log_bpw]`
with a chronological 80/20 split. Result: **test AUC ≈ 0.52 vs the base rate** — H2H-only
features carry essentially *no* incremental predictive signal. That finding is shipped inside
`matchups.json → model.lr_diagnostics` rather than hidden: the diagnostic *is* the justification
for the shipped model.

**The shipped model — hierarchical empirical Bayes (Beta-Bernoulli).**

```
base_p    = league mean meeting-dismissal rate
bat_eb    = (batter dismissals + K_BATTER·base_p) / (batter meetings + K_BATTER)   K=10
bowl_wpm  = EB-smoothed bowler wickets-per-meeting                                 K=6
p0        = clip(bat_eb · bowl_wpm / base_p,  0.05, 0.60)        ← hierarchical prior
prob      = (pair dismissals + K_H2H · p0) / (pair meetings + K_H2H)               K=4
```

- **Interpretation:** the pair's own H2H record is the *likelihood*; `p0` is a *prior* built from
  two contextual signals (batter career vulnerability × bowler strike-rate). Small samples shrink
  toward the prior; large samples converge to the observed rate — classic James–Stein-style
  variance reduction, with the clip preventing over-confident extremes.
- **Leak-free by construction:** `_temporal_features` sweeps meetings chronologically by match
  date, so every feature at meeting *n* reflects only meetings `< n`. No lookahead, ever.
- **Noise floor:** bunnies require ≥ 20 balls faced (`MIN_BUNNIES_BALLS`, from EDA_Q2_Theory) —
  a pair with 3 balls of history never ranks.
- **Why not a fancier model?** With AUC ≈ 0.52 for the feature set, any complex learner would
  overfit noise. The EB posterior is interpretable (a recruiter can read `eb_prior_p0` vs
  `dismissal_rate` side by side in the UI), deterministic, and trains in seconds over ~300 k
  meetings. `h2h_predictor.py` documents all of this in its module docstring.

**Interview follow-ups.**
- *Why K=4/10/6?* Pseudo-count strengths chosen so a typical 10-meeting pair sits ~40/60
  between prior and observation; they're constants in one place and trivially retunable.
- *Where does calibration show up?* `model.lr_diagnostics` carries test log-loss / Brier / AUC
  for both backends — the numbers prove the weak signal instead of asserting it.

### 4. Lazy-loading a 6.08 MB bundle: `useDataBundle.js`

**The constraint.** The analytics are read-only and precomputed — there is deliberately **no
analytics API**. The bundles *are* the database: static files under `SeventhStump/public/data/`,
served by Vite in dev and by any CDN/static host in prod. That choice buys determinism (the UI
can never disagree with the server), zero infra, and offline operation.

**The problem it solves.** `matchups.json` is 5.8 MiB (6.08 MB) — per-pair stats, per-match
trends, bunnies and the model metadata. Fetched eagerly at boot, it would burn bandwidth for
users who never open the Matchup Engine and block first paint of Home.

**The mechanism** (`src/hooks/useDataBundle.js`, ~60 lines):
- A **module-level `Map` cache** + an **in-flight dedup `Map`**: each bundle is fetched at most
  once per page load; concurrent callers share one promise; every later visit is a synchronous
  memory hit (`useState` initializer reads the cache → no loading flash on navigation).
- **Route-scoped demand:** Home pulls only `overview.json` (~2 KB) + `toss_venue.json` (~10 KB);
  `/players` pulls `batting.json` (1.30 MiB) / `bowling.json` (1.22 MiB); the 6.08 MB
  `matchups.json` is fetched **exclusively** when the Matchup Engine mounts — behind a loading
  gauge, which is honest UX for a one-time cost.
- URLs are `BASE_URL`-relative, so the same build works from any sub-path deploy.

**Alternatives considered.**
- *Split matchups per bowler (578 small files):* HTTP/2 makes many small requests cheap, but the
  screen renders one global table + per-bowler views from a single nested dict; one lazy fetch is
  simpler, atomic (no half-loaded state), and the loading gauge covers the wait.
- *Serve matchups through Express:* adds a query layer, latency and a failure mode to data that
  is static by definition. Mongo is reserved for genuinely mutable state (live cache, RetrainLog).
- *Route-level `React.lazy` code-splitting:* tracked as a roadmap option (single ~790 KB chunk
  advisory) — the *data* lazy-loading above is the bigger win and is already in place.

### 5. Express + the zero-crash cache: protecting free-tier rate limits

**The threat model.** CricketData.org's free tier meters requests per day. A live screen that
polled straight through to the API would burn the quota with a handful of concurrent viewers —
and when the quota (or the network) fails, the UI must not die.

**The defense, layer by layer (`server/routes/api.js` + `server/lib/cacheStore.js`):**
1. **60-second TTL** — `REFRESH_MS = 60_000`: `/api/live` serves the cached scorecard whenever
   `lastFetchedAt` is inside the window. N concurrent clients ⇒ **at most one upstream fetch per
   minute per match**; the response carries a `cached` flag so the UI can show staleness.
2. **Graceful degradation chain** — key present → fetch → on any error, serve the preview with
   `note: "CricketData.org fetch failed: … Serving preview."`; key absent → a bundle-enriched
   `upcoming` preview (fixture stand-in = the dataset's most recent match). The preview path is
   cached too (`preview-latest`), so even preview mode is quota-free.
3. **Zero-crash store** — `MONGO_URI` blank *or* unreachable (`serverSelectionTimeoutMS: 3000`)
   ⇒ clean warning + transparent in-memory `Map` mirror with the identical API
   (`cacheGet/cacheSet/logRetrain/pruneStale`). Every endpoint works out of the box; the bounded
   RetrainLog mirror (50 entries) and a 24 h prune cron keep memory flat.
4. **Client-side resilience** — the header badge reflects `/api/health` (`MERN API Connected` /
   `Static Bundles · Offline`), and all six screens remain fully functional offline because their
   data is the static bundles. Express only *adds* live/replay/ask/retrain.
5. **Replay indexing** — `server/lib/dataset.js` builds over-by-over frames at boot from the CSVs
   (cumulative score, run rate, PP SR triggers; innings 1–2, super-overs excluded from frames).
   The win-probability overlay is a **documented heuristic** (`wf = 0.75 + 0.25·(10 − wkts)/10`
   — a replay aid, not a production model; honesty baked into the code comment).

**Interview follow-ups.**
- *Why 60 s and not 10 s?* A ball takes ~30–40 s; 60 s keeps the feed fresh enough while cutting
  upstream calls ≥ 6×. The TTL is one constant — retuning is a one-line change.
- *Why in-memory instead of just failing without Mongo?* The project must run clone-and-go on a
  free tier; the mirror makes the Mongo path an optimization, never a dependency.

### 6. Composite-key dedup: ingesting post-match updates safely

**The problem.** After a match day, Cricsheet republishes `ipl_csv2.zip` containing *every*
fixture under *its own* ids. Our `matches_cleaned.csv` mixes two id spaces (1,044 Cricbuzz legacy
+ 199 synthesized 9M-block). Matching on the Cricsheet filename id would re-ingest known matches
as "new" (duplicates) or miss them entirely.

**The solution (`scripts/sync_cricsheet.py`).**
- Identity = **`(date, sorted([team1, team2]))`** after canonicalization — the same truth key as
  the original crosswalk, applied recursively. The filename id is *never* used for identity.
- Two passes over `all_matches.csv`: pass 1 collects per-match meta (cheap columns) and computes
  keys; anything whose key isn't in the existing set is genuinely new. Pass 2 pulls deliveries
  for the new ids only.
- New rows get **sequential ids from `max(existing 9M id) + 1`** (currently `9000200+`) — the
  9M block grows append-only, never colliding with legacy ids by construction.
- **Safety rails:** both CSV headers are asserted against the frozen 21-column schemas *before*
  any write; precompute runs in **grown-dataset mode** (`SEVENTHSTUMP_ALLOW_GROWN=1`: monotonic
  count asserts, numeric benchmarks advisory, structural invariants still gate); a dated
  structured `CHANGELOG.md` entry is appended; a machine-readable `SYNC_SUMMARY {json}` line lets
  Express record the run in `RetrainLog`. `--dry-run` modifies nothing.
- **Proof of idempotency:** Phase 4 test 1 runs the dry-run against the freshly downloaded
  archive → **0 new matches** vs 1,243; test 3 ingests a synthetic fixture → exactly 1 new match
  (id 9000200) with full schema parity, then restores byte-exactly.

**Interview follow-ups.**
- *What if two different matches share date + team pair?* Impossible in a double-header-free
  league format — and if it ever happened, the key would merge them loudly at review time rather
  than silently (the sync prints every new key's range + seasons).
- *Why not upsert by Cricsheet id in a DB?* The whole analytics stack is file-based and
  reproducible-by-design; the CSVs are the source of truth, and the dedup key makes appends safe
  without a database transaction.

### 7. Test strategy: three gates, one rule

Every gate answers "did a change break a *contract*?":
- **e2e (Playwright, 9/9)** — UI contracts: all 6 screens render, command bar, status badges.
- **API (node:test, 5/5)** — endpoint contracts: health shape, live fallback chain, replay
  frames, ask routing, retrain endpoints.
- **Pipeline (node:test, 6/6)** — data contracts: idempotent dry-run, 409 busy-guard, synthetic
  end-to-end ingestion with schema-parity assertions, and a **cleanliness proof** (SHA-256
  byte-identity of every touched file after restore). The rule: a test that mutates repo state
  must prove it restored it.

### 8. Rapid-fire follow-ups

| Question | Answer |
|---|---|
| Why EB over LR/NN? | H2H-only signal is weak (AUC ≈ 0.52) — a simple, interpretable, leak-free Bayesian estimator wins; the diagnostic is shipped, not hidden. |
| Why JSON bundles instead of a DB for analytics? | Read-only + precomputed + static-hostable + deterministic; Mongo is reserved for mutable state (live cache, RetrainLog). |
| Scale to 50 seasons? | Bundles grow ~linearly (~5 MiB per 10 seasons); lazy loading keeps UX flat; precompute stays seconds-fast; split per season if a screen ever needs it. |
| Why Vite over Next? | No SEO/SSR requirement for an internal analytics tool; static output + instant dev server; deployable to any CDN. |
| Why Express 5 + Mongoose 8? | ESM-native, promise-rejection handling; Mongoose gives typed models for the two mutable collections with a zero-crash fallback. |
| How are ties / no-results / D-L handled? | `outcome` → `tie`/`no result`; super-over winners resolved in sync; `method='D/L'` preserved and given a dedicated Q5 scatter bundle (23 records). |
| Node v24 gotcha? | `before(options, fn)` overload silently fails to register hooks — the suites use plain `before(fn)` (documented in the test files). |

---

## Repository Layout

```
IPL_Data_Analyser/
├── matches_cleaned.csv          # 1,243 matches × 21 cols (schema-frozen)
├── deliveries_cleaned.csv       # 295,732 balls × 21 cols (schema-frozen)
├── datasets_cleaning.ipynb      # Cricsheet → cleaned CSVs (+ crosswalk)
├── CHART_INVENTORY.md           # master spec: verified numbers + JSON shapes
├── ROADMAP.md · CHANGELOG.md · eda.MD
├── EDA_Q*/ · EDA_Death/         # executed EDA notebooks + 25+ PNGs
├── backend/
│   ├── precompute.py            # 6 JSON bundles + 28-benchmark self-verification
│   └── models/h2h_predictor.py  # hierarchical EB "bunny" model + LR diagnostic
├── scripts/
│   └── sync_cricsheet.py        # Phase 4 retrain loop (composite-key dedup)
├── server/                      # Express 5 API (:5000)
│   ├── index.js                 # boot, cron (housekeeping + optional sync)
│   ├── routes/api.js            # health · live · replay · ask · retrain
│   ├── lib/                     # dataset indexer · cacheStore · askParser · bundles · retrain
│   ├── models/                  # LiveMatchCache · RetrainLog (Mongoose 8)
│   └── tests/phase3.test.js     # API gate (5/5)
├── SeventhStump/                # React SPA (:5173)
│   ├── public/data/*.json       # 6 precomputed bundles (do not hand-edit)
│   ├── src/screens/             # Home · Players · Matchups · Venues · Dynamics · Live
│   ├── src/components/          # Layout (⌘K, status badge) · SharedUI
│   ├── src/hooks/               # useDataBundle (lazy cache) · useApi
│   └── tests/phase2.spec.js     # Playwright e2e gate (9/9)
├── raw_datasets/cricsheet_staging/   # downloaded archives + extracted CSVs
├── seventhstump_venv/           # Python 3.14.6 — ALL python work happens here
└── package.json                 # root runner: npm run dev (concurrently)
```

---

## Design System

**Stadium-Turf Emerald & Floodlight-Gold** — deep-turf glass panels (`#052e16` / `#06281a`),
lime accent (`#a3e635`), floodlight gold (`#facc15`), mint secondary (`#34d399`);
Sora / Inter / JetBrains Mono. Every chart ships an info popover (`ChartInfoButton`) stating its
conventions, and all dropdowns/popovers render through portals (backdrop-blur cards isolate
stacking contexts).

---

## Known Limitations

- **Synthesized rows carry `match_type='League'`** — Cricsheet playoff files lack `match_number`;
  no downstream consumer uses `match_type` (documented in the sync script + inventory).
- **No `CRICKET_API_KEY`** → `/api/live` serves the preview; the live-scorecard parser is
  defensive but untested against real CricketData.org payloads (never exercised without a key).
- **No `MONGO_URI`** → in-memory mode by design (fully functional, not persisted).
- **Win-probability overlay** is a documented heuristic, not a production model.
- **Single ~790 KB JS chunk** — route-level `React.lazy` code-splitting is an open roadmap item.
- **Season labels** run `2007/08 – 2026` (Cricsheet convention) while actual dates start
  2008-04-18 — era math uses the season start-year, inclusive of 2007/08.

---

## Credits

- **Data:** [Cricsheet](https://cricsheet.org/) ball-by-ball archives (`ipl_csv2.zip`);
  legacy match ids from the original Cricbuzz-sourced build.
- **Live (optional):** CricketData.org API.
- Built with React + Vite, Express 5, Mongoose 8, pandas/scikit-learn, Playwright and
  `node:test` — no analytics data ever leaves the repo at runtime.

<sub>SeventhStump — where every chart cites its convention, and every number can be re-derived
from the CSVs in one command.</sub>