# ⚡ SeventhStump — Complete Product, ML & Engineering Roadmap

> **Mission:** Transform 19 seasons of IPL ball-by-ball data (`2007/08–2026`) into an interactive analytical co-pilot that answers tactical cricket questions, predicts bowler-vs-batter matchups, and contextualizes live IPL matches in real time.

---

## 1. Current Baseline & Verified Assets (Completed ✅)

### 1.1 Dataset Architecture (`2007/08 → 2026`)
- **`matches_cleaned.csv`**: **1,243 matches** across all IPL seasons (1,044 original Cricbuzz-indexed rows + 199 Cricsheet-synthesized rows with `id >= 9000001`).
- **`deliveries_cleaned.csv`**: **295,732 deliveries**, verified **1:1 `match_id` ↔ `id` join**, `0`-indexed overs (`0–19`), and super-over deliveries explicitly flagged (`is_super_over = 1`).
- **Standardization Rules Enforced**:
  - Canonicalized franchise names across both files (`Delhi Daredevils → Delhi Capitals`, `Kings XI Punjab → Punjab Kings`, `Royal Challengers Bangalore → Royal Challengers Bengaluru`, `Rising Pune Supergiant/s → Rising Pune Supergiants`).
  - Normalized venue names (28 venues with `≥10` matches) and ISO-formatted dates (`date-parsed`).
  - Extras-purified batting strike rates (excluding wides, no-balls, byes, leg-byes, penalties) and bowler-credited dismissal filtering (`caught`, `bowled`, `lbw`, `caught and bowled`, `stumped`).

### 1.2 Completed Analytical Notebooks (`seventhstump_venv`)

| Question ID | Notebook | Key Verified Benchmark |
| :--- | :--- | :--- |
| **Q1** | `EDA_Q1.ipynb` | CH Gayle career SR **152.2**; top qualified (`≥120` balls) led by V Suryavanshi (**229.1**), FH Allen (**214.1**). |
| **Q1b** | `EDA_Q1.ipynb` | Lowest qualified economy (`≥120` balls): Sohail Tanvir (**6.23**), A Chandila (**6.26**), SM Pollock (**6.50**). |
| **Q2** | `EDA_Q2.ipynb` | **13,462** bowler dismissals; YS Chahal (**233** wickets) dismisses SK Raina at a **33.3%** rate (`4/12` innings). |
| **Q3a & Q3b** | `EDA_Q3.ipynb` | Toss winners convert **54.4%** fielding-first vs **45.4%** batting-first; Narendra Modi Stadium favors batting first (**−29.4pp**). |
| **Q4** | `EDA_Q4.ipynb` | Powerplay SR breaks even (`50.9%` win) in the **125–150** bin and jumps to **64.6%** at **150+**; `0` PP wickets yields **68.5%** wins. |
| **Q5 & Q5b** | `EDA_Q5.ipynb` | `23` D/L matches (chase win % drops `80% → 33%` from `0 → 4` PP wickets); **47.4%** of decided matches are blowouts (`57.5%` in 2026). |
| **Death Overs** | `EDA_Death_Overs.ipynb` | Median death SR (**165.8**) vs regular (**120.3**); **149/151** batters accelerate in overs `15–19` (AB de Villiers top at **228.2**). |

---

## 2. System Architecture (MERN + Python ML Layer)

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                        FRONTEND (React 19 + Vite 8)                     │
│  Tailwind v4 · Recharts · Lucide Icons · React Router · Persistent Q&A  │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │ Static JSON Bundles (Fast Load)         │ REST API (Live / Dynamic)
                ▼                                         ▼
┌───────────────────────────────┐         ┌───────────────────────────────┐
│   SeventhStump/public/data/   │         │   MERN API (Express + Mongo)  │
│  overview, batting, bowling,  │         │  • /api/live (60s poll cache) │
│  matchups, toss_venue,        │         │  • /api/ask (intent parser)   │
│  dynamics (.json)             │         │  • /api/replay/:matchId       │
└───────────────▲───────────────┘         └───────────────▲───────────────┘
                │                                         │
                └────────────────────┬────────────────────┘
                                     │
                 ┌───────────────────┴───────────────────┐
                 │  PYTHON ML & INGESTION ENGINE         │
                 │  Environment: seventhstump_venv       │
                 │  • backend/precompute.py              │
                 │  • backend/models/h2h_predictor.py    │
                 │  • backend/ingest_cricsheet.py (Cron) │
                 └───────────────────────────────────────┘
```

### Environment & Governance Rules
- **Virtual Environment**: All Python scripts, model training, and package installs run strictly inside **`seventhstump_venv`**.
- **Changelog Discipline**: Every phase, schema change, model update, and UI feature is logged in **`CHANGELOG.md`** at the repository root.

---

## 3. UI & Visualization Blueprint (6 Core Screens)

### Persistent Global Shell
- **Top Q&A Command Bar**: Fuzzy intent + entity parser (`"Chahal vs Raina"`, `"Wankhede bias"`, `"death finishers"`, `"blowouts 2026"`) that navigates directly to the target screen and pre-fills filters.
- **Left Navigation Rail**: Links to all 6 views + dataset status badge (`1,243 Matches · 2008–2026`).

### Screen 1: Home & Q&A Hub (`/`)
- **4 Hero KPI Cards**: Total Matches (`1,243`), Deliveries (`295,732`), Blowout Rate (`47.4%`), Median Death SR (`165.8`).
- **Quick-Ask Question Chips**: One-click prompts mapped directly to Q1–Q5b + Death Overs.
- **Top-5 Leaderboard Previews**: Side-by-side Batting SR and Bowling Economy preview cards.

### Screen 2: Live Match Command Center (`/live`) — *Graceful Real-Time Layer*
Designed to contextualize live IPL action without exhausting free-tier API quotas:
- **Live Win Probability & Explainability Bar**: Combines live score/wickets/overs with **Q3b Venue Bias** and **Q4 Powerplay Inflection** rules, displaying *why* win probability shifted.
- **Active Crease Duel Card (Live Q2)**: Auto-detects the striker, non-striker, and current bowler from the live scorecard and surfaces their **H2H dismissal rate**, **next-match dismissal probability**, and **Death-Over SR**.
- **Live Powerplay Pace Gauge (Live Q4)**: Maps overs `0–5` live SR and wickets lost directly onto the `125–150` / `150+` win-rate inflection curve.
- **DLS Par-Score & Blowout Radar (Live Q5 & Q5b)**: Monitors rain-affected par targets and flags if the match is trending toward a `40+ run` or `6+ wicket` blowout.
- **3-State Graceful Fallback**:
  1. **Live State**: Polls Express `/api/live` (backed by a shared 60–90s MongoDB cache of CricketData.org / Cricsheet live feeds).
  2. **Off-Match / Rain Delay State**: Automatically displays *Next Fixture Tactical Preview* (venue toss bias + projected player matchups).
  3. **Historical Replay Simulator**: Scrub through any of the `1,243` historical matches ball-by-ball as if it were live.

### Screen 3: Players & Death Overs Lab (`/players`) — *Q1, Q1b, Death Overs*
- **Controls**: Minimum-balls slider (default `120`, displays an amber *"Small Sample"* badge below `120`), Player Typeahead, Phase Toggle (`Overall` / `Powerplay` / `Middle` / `Death`).
- **Charts**:
  1. Batter Strike Rate Horizontal Bar Leaderboard (`BarChart layout="vertical"`).
  2. Bowler Economy Horizontal Bar Leaderboard.
  3. Per-Match Trend Line Drawer (`match_id` SR/economy sparkline on player click).
  4. **Death Overs Quadrant Scatter Plot**: Regular SR (`x`) vs. Death SR (`y`) with median crosshairs at `120.3` and `165.8`.
  5. Phase Comparison Grouped Bar (`PP` vs `Middle` vs `Death` SR & Boundary %).

### Screen 4: Bowler vs. Batter Matchup Engine (`/matchups`) — *Q2*
- **Controls**: Dual Searchable Typeaheads (**Bowler** vs. **Batter**).
- **Widgets & Charts**:
  1. **Duel Scorecard Trio**: Dismissals Count, Innings Faced, Historical Dismissal Rate %.
  2. **Next-Match Dismissal Probability Gauge**: Output from a calibrated Logistic Regression / Empirical Bayes model trained on H2H dismissal history, batter career dismissal rate, and bowler strike rate.
  3. **"Top Bunnies" Horizontal Bar Chart**: Ranks the selected bowler's highest dismissal-rate victims.

### Screen 5: Toss, Venues & Eras (`/venues`) — *Q3a & Q3b*
- **Controls**: Minimum-matches venue filter (default `≥10` across `28` stadiums) and Season Era filter (`2008–14`, `2015–19`, `2020–26`).
- **Charts**:
  1. Toss Decision Win Rates Grouped Bar (`45.4%` bat-first vs `54.4%` field-first).
  2. **Venue Chasing Bias Diverging Bar Chart**: Centers at `0%` bias (Narendra Modi Stadium `−29.4pp` left vs. Saurashtra CA `+40.0pp` right, with small-sample `n=10` badges).
  3. Era Shift Comparison Grouped Bar (`53.6%` → `56.6%` → `52.9%`).

### Screen 6: Match Dynamics (`/match-dynamics`) — *Q4, Q5, Q5b*
- **Controls**: Blowout threshold toggles (`40+ Runs` / `6+ Wickets`) and Season selector.
- **Charts**:
  1. **Powerplay SR Inflection Curve**: Bar chart across SR bins with a `50%` win-rate horizontal `ReferenceLine`.
  2. **Powerplay Wickets Step Chart**: Win % drop-off from `0` wickets (`68.5%`) to `3+` wickets (`<28%`).
  3. **DLS Fairness Scatter Plot (`n=23`)**: 1st-innings PP SR vs. Revised Target Runs colored by outcome, paired with a small-sample caveat banner.
  4. **Season Blowout Trend & Team Dominance**: Dual bar charts tracking season blowout % (`37.8%` in 2012 → `57.5%` in 2026) and franchise dominance (`MI: 76` won vs `RCB: 69` conceded).

---

## 4. Phased Execution Timeline

### Phase 1: Precompute Pipeline & ML Calibration (`backend/`)
- [ ] Build `backend/precompute.py` (in `seventhstump_venv`) to export `overview.json`, `batting.json`, `bowling.json`, `matchups.json`, `toss_venue.json`, and `dynamics.json` into `SeventhStump/public/data/`.
- [ ] Train and serialize the **Q2 Next-Match Dismissal Probability** model (`calibrated Logistic Regression` + empirical Bayes smoothing for low-ball pairs).
- [ ] Update `CHANGELOG.md` with precompute schema and ML model metrics.

### Phase 2: SeventhStump React UI & Interactive Charts (`SeventhStump/`)
- [ ] Install `tailwindcss` (v4), `recharts`, `lucide-react`, and `react-router-dom`.
- [ ] Build the persistent layout shell + fuzzy **Q&A Command Bar**.
• Implement Home.jsx, Players.jsx, Matchups.jsx, Venues.jsx, and Dynamics.jsx wired to the precomputed JSON layer.
• Verify clean npm run build and update CHANGELOG.md.

Phase 3: MERN Live Backend & Graceful Caching (server/)

• Set up Express + MongoDB schemas (LiveMatchCache, MatchReplay, RetrainLog).
• Implement /api/live with a shared 60–90 second polling lock (preventing rate-limit exhaustion on CricketData.org / public live endpoints) and /api/replay/:matchId for historical match scrubbing.
• Build LiveMatch.jsx (/live) with Live, Off-Match Preview, and Historical Replay modes.

Phase 4: Automated Post-Match Retraining Loop (scripts/) — COMPLETE

- [x] Create scripts/sync_cricsheet.py (runs strictly inside seventhstump_venv):
      downloads the latest ipl_csv2.zip (or --local-zip for offline runs) into
      raw_datasets/cricsheet_staging/; identifies new matches by COMPOSITE KEY
      (date + canonical team pair — never the Cricsheet filename id); applies
      datasets_cleaning.ipynb normalization (canonical teams/venues, ISO dates,
      0-indexed overs, is_super_over flags, method='D/L'); appends under the
      exact 21-column schemas with sequential 9M-block ids (max+1 → 9000200+);
      --dry-run reports without modifying anything.
- [x] On ingestion (new_matches > 0): auto-runs backend/precompute.py (JSON
      bundles + Q2 H2H model recalibration) and appends a dated structured
      CHANGELOG.md entry; prints a machine-readable SYNC_SUMMARY line.
- [x] Express wiring: GET /api/retrain/status (latest RetrainLog + dataset
      counts + cron state) and POST /api/retrain/sync (busy-guarded spawn of
      the venv sync; {"dry_run":true} supported; recorded in RetrainLog);
      disabled-by-default daily node-cron job (ENABLE_CRICSHEET_CRON=false,
      CRICSHEET_CRON_SCHEDULE default 0 4 * * *).
- [x] Verified: dry-run idempotent (0 new matches vs the 1,243-match dataset,
      latest archive downloaded 2026-12-17); both endpoints tested live;
      node --test server/tests/phase3.test.js 5/5 regression green.
