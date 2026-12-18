# Changelog

All notable changes to this project are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/); the project adheres to
semantic versioning once a release is cut. All Python work runs strictly inside
`seventhstump_venv` (Python 3.14.6) — the global interpreter is never modified.

## [Unreleased]

### Deploy — Vercel (frontend) + Render (API) split deployment (2026-12-18)

- **`SeventhStump/vercel.json`** (new): Vite framework config (`npm run build` → `dist/`), SPA
  catch-all rewrite (`/(.*)` → `/index.html`) so direct refreshes on client routes work, and CDN
  cache headers on `/data/*` (`public, max-age=300, stale-while-revalidate=86400` +
  `Access-Control-Allow-Origin: *`) keeping the six lazy-loaded JSON bundles CDN-friendly.
- **`render.yaml`** (new, repo root): `seventhstump-api` Node web service with `rootDir: .` —
  the whole repo is checked out, so `matches_cleaned.csv`, `deliveries_cleaned.csv` and
  `SeventhStump/public/data/*.json` resolve at boot with **no Python/Cricsheet on Render**.
  Build `npm install --prefix server`, start `node server/index.js`, health `/api/health`,
  `plan: free`; `NODE_ENV=production` + `ENABLE_CRICSHEET_CRON=false` pinned, `CORS_ORIGIN` /
  `MONGO_URI` / `CRICKET_API_KEY` marked `sync: false` (dashboard-set secrets).
- **`server/index.js` CORS hardening:** the origin option is now a callback allowing the
  comma-separated `CORS_ORIGIN` allow-list **plus any `https://*.vercel.app` origin when
  `NODE_ENV=production`** (production deployment + every preview URL); local dev stays strict
  (allow-list only). Disallowed origins receive no ACAO header (browser blocks).
- **`.gitignore` audit (no changes needed):** both CSVs and `SeventhStump/public/data/*.json`
  are already un-ignored/tracked for Render; venvs, `raw_datasets/`, `misc_datasets/`,
  `node_modules/`, `dist/` and `.env` files remain ignored — verified with `git check-ignore`.
- **Verified:** `npm run build` (Vite ✓ 14.5 s, 6 bundles copied into `dist/data/`),
  `node --test server/tests/phase3.test.js` 5/5, `render.yaml` YAML-parsed inside
  `seventhstump_venv` (pyyaml), `node --check server/index.js`, and live CORS probes in both
  modes (allow-list echo, preview-URL echo in prod only, `evil.example.com` blocked in both).
- **Deploy notes:** Vercel project root = `SeventhStump/`; set `VITE_API_URL` to the Render
  service URL there. Render: connect the repo → blueprint auto-detected → fill the three
  `sync:false` vars. Local dev unchanged (`npm run dev` at root still boots :5000 + :5173).

### Docs — public README.md (2026-12-18)

- Added repo-root **`README.md`** (~600 lines) serving as both the public GitHub showcase and the
  interview-prep script:
  - **Showcase:** ASCII architecture diagram (build-time → run-time flow), 6-screen feature
    breakdown (Home / Players / Matchups / Venues / Dynamics / Live), verified 2007/08–2026
    benchmark table (incl. the two honest corrections: era chase 54.7 %, 150+ PP bin 65.32 %),
    Phase 4 retrain-loop docs, tech stack, `seventhstump_venv` + MERN setup/run commands,
    environment-variable + API-reference tables, 3 test gates (20/20), repo layout, design
    system, known limitations, credits.
  - **"Architecture & Interview Walkthrough"** section: 30-second pitch; the matches↔deliveries
    crosswalk join (composite truth key, reserved 9M id block); extras-purified formulas
    (strict-Q1 SR / Q1b economy / Q4-Q5 legal filters); the Q2 H2H hierarchical empirical-Bayes
    model + honest LR diagnostic (AUC ≈ 0.52); lazy-loading the 6.08 MB `matchups.json` via
    `useDataBundle`; Express 60 s-TTL caching with the zero-crash Mongo→memory store and
    offline/replay fallbacks; composite-key Cricsheet dedup; test strategy; rapid-fire Q&A.

### Phase 4 QA — automated test suite (`server/tests/phase4.test.js`, 2026-12-18)

- New `node:test` suite — **6/6 pass** (~64 s; all Python strictly inside `seventhstump_venv`):
  1. **CLI dry-run idempotency** — `--dry-run --local-zip` exits 0 with `new_matches === 0`, `next_id === 9000200`; both CSVs, all 6 bundles and `CHANGELOG.md` byte-identical afterwards.
  2. **Retrain endpoints** — `GET /api/retrain/status` (200, `cronEnabled:false`, `datasetMatches:1243`), `POST /api/retrain/sync {"dry_run":true}` (ok + parsed `SYNC_SUMMARY`), and a **409 busy-guard** proof for concurrent syncs.
  3. **Synthetic ingestion (isolated)** — temp Cricsheet zip with a synthetic 2027-03-22 MI v CSK fixture (1 over / 6 balls, dayfirst-slash info date) run through the real pipeline: matches → 1244 (id `9000200`), deliveries → 295,738 with exact 21-column parity (wide / bowled / caught+fielder mappings spot-checked), `overview.json` refreshed in grown mode, CHANGELOG auto-entry asserted — then **full byte-exact restore** in `finally`.
  4. **Cleanliness proof** — repo verified byte-identical post-run (CHANGELOG + bundles hashed, no staging pollution).
- Supporting fixes shipped with the suite: `precompute.py` **grown-dataset mode** (`SEVENTHSTUMP_ALLOW_GROWN=1`, set by the sync script during ingestion — numeric benchmarks become advisory, structural invariants still gate; default standalone runs keep the strict 28/28 gate); `sync_cricsheet.py` `iso_date()` dayfirst-slash normalization; `datasetMatches` alias on `/api/retrain/status`.
- Regression: `node --test server/tests/phase3.test.js` → 5/5 green.

### Phase 4 — Automated Post-Match Retraining Loop (scripts/ + server/) — COMPLETE

- **`scripts/sync_cricsheet.py`** (runs strictly inside `seventhstump_venv`): downloads the latest `ipl_csv2.zip` (or `--local-zip` for offline runs) into `raw_datasets/cricsheet_staging/`, and finds genuinely new matches by **composite key `(date, sorted canonical team pair)`** — never the raw Cricsheet filename id (the dataset mixes 1,044 Cricbuzz ids with 199 synthesized 9M-block ids).
- **Schema preservation:** header-drift asserts on both CSVs before any write; new rows are built under the exact 21-column `matches_cleaned.csv` / `deliveries_cleaned.csv` schemas (canonical franchise names, normalized venues, ISO dates, 0-indexed overs, `is_super_over` flags, `method='D/L'`, Phase 0 delivery mapping) so `backend/precompute.py` runs unchanged. New ids continue the 9M synthetic block: `max(existing)+1` (currently **9000200+**).
- **Pipeline on ingestion (`new_matches > 0`):** append CSV rows → auto-run `precompute.py` (JSON bundles + Q2 H2H recalibration) → dated structured `CHANGELOG.md` entry. `--dry-run` reports counts and touches nothing; every run prints a machine-readable `SYNC_SUMMARY {json}` line.
- **Express retrain trigger:** `GET /api/retrain/status` (latest `RetrainLog` + dataset counts + cron state) and `POST /api/retrain/sync` (busy-guarded spawn of the venv sync, `{"dry_run":true}` supported, result recorded in `RetrainLog`/memory). New `server/lib/retrain.js` + `cacheStore.getLatestRetrain()`.
- **Cron:** disabled-by-default daily `node-cron` job (`ENABLE_CRICSHEET_CRON=false` in `server/.env.example`; schedule via `CRICSHEET_CRON_SCHEDULE`, default `0 4 * * *`) for live-season auto-syncing.
- **Verified (2026-12-17):** `--dry-run` idempotent — **0 new matches** against the 1,243-match / 295,732-delivery dataset with the freshly downloaded archive; `GET /api/retrain/status` + `POST /api/retrain/sync` tested live (memory mode); `node --test server/tests/phase3.test.js` 5/5 green.
- Documented limitation (unchanged from Phase 0): synthesized rows carry `match_type='League'` — Cricsheet playoff files lack `match_number`; no downstream consumer uses `match_type`.

### Phase 2 — SeventhStump React UI & interactive charts (2026-12-17)

#### Added — design system & shell
- `SeventhStump/src/index.css` — locked **Stadium-Turf Emerald & Floodlight-Gold** system:
  background mesh `#052e16 → #064e3b → #14532d → #365314 → #713f12` (+ floodlight radial glows),
  glass surfaces `bg-[#06281a]/72 backdrop-blur-md border-[#a3e635]/18 hover:border-[#facc15]/30`,
  rails/headers `bg-[#041d12]/85 backdrop-blur-xl border-[#a3e635]/15`, accents lime `#a3e635` /
  gold `#facc15` / mint `#34d399` / text `#f7fee7`·`#d9f99d`·`#a7f3d0`, fonts **Sora** (display) /
  **Inter** (body) / **JetBrains Mono** (`tabular-nums` metrics), drawer + standby keyframes.
  No legacy `#0F172A`/`#38BDF8` overrides existed (template CSS files were empty) — template
  assets (`react.svg`, `vite.svg`, `hero.png`) removed.
- `SeventhStump/src/hooks/useDataBundle.js` — route-scoped lazy bundle cache: each JSON fetched
  at most once per page load, served from an in-memory Map afterwards (inflight de-dup, cancel-safe).
  Home pulls only `overview.json` (2.1 KB) + `toss_venue.json` (9.9 KB); the 6 MB `matchups.json`
  is fetched exclusively on the Matchup Engine / Live routes.
- `SeventhStump/src/components/Layout.jsx` — nav rail (dataset-verified badge fed live from
  `overview.kpi`), persistent **⌘K Command Bar** with fuzzy intent router (5 intent patterns →
  destination + prefilled params; `X vs Y` → bowler/batter split; "death …" → phase preset),
  mobile nav fallback.
- `SeventhStump/src/components/SharedUI.jsx` — `Card`, `Badge` (lime/gold/mint/amber/neutral),
  `CustomTooltip`, `ProbabilityGauge` (SVG semicircle, lime→gold gradient), keyboard-navigable
  `TypeaheadSelect`, `SegmentedControl`, `StatTile`, `Skeleton`, `EmptyState`, palette constants.

#### Added — screens (all bound to exact `precompute.py` keys)
- `HomeScreen.jsx` — 4 hero KPIs (1,243 / 295,732 / 47.41% / 165.76), 8 quick-ask chips routed
  through the intent engine, Top-5 SR & economy previews, toss era-snapshot bar with overall
  reference line.
- `PlayersScreen.jsx` — min-balls slider (default 120, amber small-sample badge below), batter
  typeahead (738 names), phase toggle (Overall/Powerplay/Middle/Death), SR + economy leaderboards
  (click-to-select), Death-quadrant scatter with median crosshairs (120.3 / 165.8), phase SR
  profile, slide-over per-match trend drawer.
- `MatchupsScreen.jsx` — two-step typeaheads (bowler → faced batters, default YS Chahal vs
  SK Raina, fuzzy `?bowler=`/`?batter=`/`?q=` resolution), duel scorecard trio, EB probability
  gauge, top-bunnies bar (dismissal-rate ranked, gold #1), collapsible model badge exposing
  `model.lr_diagnostics` (backend, log-loss vs base, Brier, AUC, conclusion).
- `VenuesScreen.jsx` — era filter (All / 2007/08–14 / 2015–19 / 2020–26), Q3a grouped bars,
  Q3b diverging chasing-bias chart (all 46 venues, selected in `#facc15`, small-sample dimmed +
  flagged, click-to-select), era-shift grouped bars with era highlighting.
- `DynamicsScreen.jsx` — blowout margin toggle (All / 40+ Runs / 6+ Wickets) driving season trend
  + franchise dominance keys, Q4 inflection curve with 50% reference line, Q4 wicket drop-off
  area chart + correlation badges, Q5 DLS scatter (n=23 amber caveat, shape+colour coded
  outcomes), `?q=2026`-style season highlighting.
- `LiveScreen.jsx` — 3-state graceful switcher: **Live** (standby shimmer widgets, honest
  "Phase 3 /api/live" banner), **Off-Match/Rain** (venue tactical preview from `toss_venue.json`),
  **Historical Replay** (D/L-sample match picker + 4-step scrubber, PP-pace gauge marking the
  match's SR bin on the Q4 curve, final-outcome win-prob bar); DLS & blowout radar (recent D/L
  matches + blowout-prone franchises) always data-live.

#### Changed
- `SeventhStump/src/App.jsx` — router shell (react-router-dom, `basename={import.meta.env.BASE_URL}`,
  6 routes + catch-all).
- `SeventhStump/vite.config.js` — added `@tailwindcss/vite` plugin.
- `SeventhStump/index.html` — title, description, theme-color, Google Fonts (Sora/Inter/JetBrains Mono).
- `backend/precompute.py` — **additive schema extension**: `dynamics.json → q5b_blowouts` now also
  emits `runs_blowouts`/`runs_blowout_pct`/`wickets_blowouts`/`wickets_blowout_pct` per season,
  `won_runs`/`won_wkts`/`conceded_runs`/`conceded_wkts` per franchise, and
  `overall_runs_pct`/`overall_wickets_pct` — required so the margin toggle binds to real data
  instead of a dead control. All existing keys unchanged; bundles regenerated; verification now
  **28/28 PASS** (new check: margin splits present).

#### Added — dependencies (SeventhStump/, npm)
- `tailwindcss@4.3.5`, `@tailwindcss/vite`, `recharts@3.11.3`, `lucide-react@1.94.0`,
  `react-router-dom@7.18.8`.

#### Verified
- `npm run lint` → **0 errors** (4 `react-hooks/exhaustive-deps` warnings left intentionally —
  deps arrays reference the source object, e.g. `[dy]`, so memos stay stable).
- `npm run build` → **success** in ~1.0 s: `dist/` = 790 KB JS (227 KB gzip) + 25 KB CSS +
  all 6 JSON bundles copied from `public/data/` (fetch paths verified in build output).

#### Known limitations / follow-ups
- Live-state widgets are standby by design until Phase 3 `/api/live`; replay scrubber covers the
  23-match D/L sample until Phase 3 unlocks all 1,243 historical matches.
- Venue chasing bias is an all-eras aggregate (bundle granularity); era filter drives the
  era-shift chart only.
- Single 790 KB chunk triggers Vite's >500 kB advisory — route-level `React.lazy` code-splitting
  is a cheap Phase 2.1 follow-up.
- `npm audit` reports 3 vulnerabilities inherited from the template's devDeps (not touched to
  avoid destabilising the pinned Vite 8 setup).

#### Added — E2E smoke suite (appended 2026-12-17)
- `SeventhStump/playwright.config.js` — auto-starts the Vite dev server on `http://localhost:5173`
  (reuses a running instance), headless Chromium, single sequential worker, list reporter,
  trace+screenshot on failure.
- `SeventhStump/tests/phase2.spec.js` — 9 smoke tests covering the four Phase 2 acceptance
  requirements; run with `npm run test:e2e` (new script; `@playwright/test@1.66.0` devDep).

#### Test results — 9/9 PASSED (33.8 s, headless Chromium @ http://localhost:5173)
| # | Test | Result |
|---|------|--------|
| 1 | Home loads `/data/overview.json`; `/data/matchups.json` never eagerly fetched (network-level assertion) | ✅ 7.5 s |
| 2–6 | Home / Players / Matchups / Venues / Dynamics routes render with 0 uncaught page errors and ≥ min non-empty Recharts surfaces (1/3/1/3/5) | ✅ 2.3–2.8 s each |
| 7 | Live route renders clean (standby banner) + Historical Replay mode shows the PP pace chart | ✅ 2.5 s |
| 8 | ⌘K Command Bar "Chahal vs Raina" → `/matchups` → "YS Chahal vs SK Raina" duel with **33.3%** historical dismissal rate | ✅ 2.7 s |
| 9 | Players min-balls slider below 120 reveals the `Small Sample` warning badge | ✅ 2.8 s |

#### Fixed (bugs surfaced by the smoke suite)
- `SharedUI.jsx` — `SegmentedControl` crashed when options carried icon components
  (`{o.icon}` rendered a function as a React child → the entire Live screen unmounted).
  Now renders `<o.icon size={13} />`.
- `MatchupsScreen.jsx` — `?batter=`/`?q=` fuzzy resolution ran against the *bowler-scoped* list
  while it was still empty (pre-bowler-resolution), so "Raina" was silently dropped and the
  batter-validity effect substituted `batterOptions[0]` (MS Dhoni). Resolution now uses a new
  global all-batsmen list; the scoped-list validity effect is unchanged.
- `PlayersScreen.jsx` — slider warning badge copy aligned to spec wording:
  "Small Sample · below 120-ball threshold".
- `.gitignore` — ignores `SeventhStump/test-results/`, `playwright-report/`, `blob-report/`.
- Post-fix re-verification: `npm run lint` → 0 errors (4 known exhaustive-deps warnings);
  `npm run build` → success (849 ms).

### Phase 3 — Express + MongoDB backend, /live & /api/ask wiring, unified dev runner (2026-12-17)

#### Added — `server/` (Node ESM, Express 5, Mongoose 8)
- `server/package.json` — deps: express, mongoose, cors, dotenv, node-cron, csv-parser;
  scripts `dev` (`node --watch index.js`) and `start` (`node index.js`) — built-in Node watch,
  no extra global dependency.
- `server/index.js` — boot orchestration: bundles → CSV index → cache store → routes →
  daily cron (`0 3 * * *`: prunes stale cache entries + writes a RetrainLog health entry,
  seeding the Phase 4 retrain loop) → listen; graceful SIGINT/SIGTERM shutdown.
- **Models** (`server/models/`):
  - `LiveMatchCache` — `matchId` (unique, indexed), `status` (live|upcoming|completed),
    `scorecard` (Mixed), `enrichment` (Mixed: venue bias / crease H2H / Q4 inflection),
    `lastFetchedAt`; **additive** `match` (Mixed) + `note` (String) so the /api/live payload
    round-trips through Mongo as-is.
  - `RetrainLog` — `syncedAt` (indexed), `source`, `newMatchesIngested`, `datasetTotals` (Mixed),
    `note`. Written at boot and by the daily cron; mirrored into a bounded 50-entry in-memory
    array when running without Mongo.
- **Zero-crash DB fallback** (`server/lib/cacheStore.js`): connects MongoDB when `MONGO_URI` is
  provided (3 s server-selection timeout); blank URI **or** connection failure logs a clean
  warning and switches every read/write (cache + retrain log + prune) to an in-memory Map.
  All endpoints work out of the box — verified live: `dbMode: "memory"` with
  `[cacheStore] MONGO_URI is blank — using in-memory cache.`
- **Dataset indexer** (`server/lib/dataset.js`): one streaming `csv-parser` pass over
  `deliveries_cleaned.csv` (295,732 rows, ~15 s) builds per-match over-by-over replay frames
  (cumulative score, RR, wicket-decay win-probability overlay, powerplay SR triggers), team →
  top-5 batters/bowlers maps, innings totals, league avg 1st innings (= **169**), summaries and
  the default **high-scoring thriller** (#9000147 — 2026 DC 264/2 v PBKS 265/4, 529 combined,
  margin 6). `matches_cleaned.csv` read directly (1,243 rows). CSVs are read-only.
- **Win-probability overlay (heuristic, documented):** 1st inn
  `wp = σ((projected − leagueAvg1st)/35)`; 2nd inn chase par
  `= S1 + max(6, S1·venueBias/200)`, `wp_chase = σ((par − projected)/25)`; projection uses
  current RR with wicket-decay factor `wf = 0.75 + 0.25·(10−wkts)/10`. A replay overlay, not a
  production model.
- **NL ask router** (`server/lib/askParser.js`): 8 ordered intents (vs-pattern H2H → venue/toss →
  death finishers → blowouts (+year) → powerplay inflection → strike-rate → economy → dataset
  facts) resolved against the read-only bundles; fuzzy name resolution mirrors the frontend.
- `server/lib/bundles.js` — loads the six Phase 1 JSON bundles **read-only**
  (`SeventhStump/public/data/*.json` schemas untouched, per mandate).

#### Added — API endpoints (`server/routes/api.js`)
| Endpoint | Behaviour |
|---|---|
| `GET /api/health` | `{ status, dbMode, datasetMatches: 1243, deliveries: 295732, defaultReplayMatchId, uptimeSec }` |
| `GET /api/live` | With `CRICKET_API_KEY`: CricketData.org `currentMatches` (6 s timeout), IPL filter, refreshes **only** when a match is active and cache `lastFetchedAt` > 60 s old; without key (or no active match / fetch failure): structured `upcoming` preview — dataset's latest fixture enriched with Q3b venue bias, Q4 inflection and a crease duel (teamA top scorer vs teamB top wicket-taker via `matchups.json`), served through the cache layer |
| `GET /api/replay/matches` | Indexed match list sorted by combined runs; `?limit=` (≤1243), `?season=`, `?venue=`, `?q=` filters; returns `defaultMatchId` |
| `GET /api/replay/:matchId` | Match summary + innings totals + enrichment + **over-by-over frames** (`scoreAfter`, `rr`, `wpBattingFirst`, `ppSR`, `ppTrigger` at the 125/150 SR crossings); 404 JSON for unknown ids |
| `POST /api/ask` | `{ query }` → `{ query, matched, route, filters, answerSummary, metrics }`; 400 on empty query |

#### Added — frontend wiring (`SeventhStump/`)
- `src/hooks/useApi.js` — `apiFetch(path, { timeoutMs })` against `VITE_API_URL`
  (AbortController timeout); every caller handles rejection (offline = graceful).
- `.env` / `.env.example` — `VITE_API_URL=http://localhost:5000`.
- `Layout.jsx` — Command Bar submits now call `POST /api/ask` first (2.5 s timeout): the
  server-resolved `route`/`filters` drive navigation and `answerSummary` appears in a
  **dismissible gold-glass toast** (bottom-right, `z-[120]`, auto-hide 9 s). Offline → instant
  fallback to the local fuzzy router (unchanged behaviour).
- `LiveScreen.jsx` — mount fetch of `/api/live` with an API-status badge (mint "API online" /
  amber "API offline — local bundles"); new **Server fixture preview** card (venue bias, chase
  win %, crease duel, PP inflection); Replay mode gains a **server match selector**
  (`/api/replay/matches?limit=400`, auto-selects the default thriller) rendering innings tiles,
  a win-probability-by-over LineChart, gold PP-trigger chips and the WP-model disclosure;
  every failure path falls back to the existing local D/L scrubber. New info popovers
  (`apiPreview`, `apiReplay`) follow the Phase 2 `ChartInfoButton` pattern; new dropdowns use
  the portalled `TypeaheadSelect` (z-100 stacking rules).

#### Added — root unified dev runner
- Root `package.json` — `dev:server`, `dev:client`, `dev` (concurrently 9, colour-coded
  `server`/`client` streams, `-k` kills both on exit), plus `build`/`lint`/`test:e2e` proxies.
- `server/.env.example` + working `server/.env` defaults:
  `PORT=5000`, `MONGO_URI=` (blank → memory fallback), `CRICKET_API_KEY=` (blank → preview mode),
  `CORS_ORIGIN=http://localhost:5173` (comma-separated list supported).

#### Verified
- Server smoke (memory mode): health ✓ · live preview ✓ (Narendra Modi Stadium −29.41 pp bias,
  crease duel YS Chahal v Shubman Gill 44.44 % / 0.3854 prob) · replay/matches ✓ (1,243 total,
  thriller-first ordering) · replay/9000147 ✓ (39 frames, correct innings 264/2 + 265/4, PP
  triggers firing) · 404 handling ✓ · **ask: all four acceptance queries resolved with exact
  benchmark numbers** ("Chahal vs Raina" → 4/12, 33.33 %, 31.5 % model prob; "Wankhede toss
  bias" → +9.09 pp/132 matches; "death finishers" → ABD 228.2 top; "blowouts 2026" → 57.53 %).
- Unified runner: `npm run dev` boots both — `SERVER OK` (:5000 health) + `VITE OK` (:5173 HTTP
  200) + live preview via runner; clean tree-kill, no orphan listeners.
- `npm run lint` → 0 errors (4 known warnings) · `npm run build` → success (1.02 s) ·
  `npm run test:e2e` → **9/9 passed (35.0 s)** with the server OFF (fallback paths proven).
- Bug caught & fixed during verification: LiveScreen's new effects used `useEffect` without
  extending the React import (blank-screen crash, caught by the smoke suite + a pageerror
  probe); import fixed, suite green.

#### Added — backend contract test suite (`server/tests/phase3.test.js`, appended)
- **Stack:** Node built-ins only — `node:test` + `node:assert/strict` (zero test-framework
  dependencies). Run from the repo root: `node --test server/tests/phase3.test.js`.
- **Self-managing lifecycle:** reuses a server already listening on :5000 (e.g. `npm run dev`),
  otherwise spawns `node index.js` from `server/` and polls `/api/health` (110 s cap for the
  ~16 s streaming dataset index); the `after` hook kills the spawned child — teardown verified
  (no orphan listeners on :5000).
- **5 tests across the 4 acceptance areas:**
  1. `GET /api/health` → 200, `status === "ok"`, `dbMode ∈ {mongodb, memory}`,
     `datasetMatches === 1243`, `deliveries === 295732`.
  2. `GET /api/live` → status/`lastFetchedAt`/`match` present; second call served through the
     cache layer; `enrichment.venueBias` typed fields; **`enrichment.topMatchup`** (bowler,
     batsman, prob ∈ [0,1]); `enrichment.q4.bins` length 4.
  3. `GET /api/replay/matches` → total 1243, thriller-first ordering, summary keys,
     `defaultMatchId`; `GET /api/replay/:matchId` → frames strictly chronological
     (inning/over/`x` monotonic), win probabilities valid on both scales (fraction ∈ [0,1],
     **`wpPct` ∈ [0,100]**), `scoreAfter` format `runs/wkts`, plus the 404 contract.
  4. `POST /api/ask` "Chahal vs Raina" → `matched`, route resolves to **matchups**
     (`/matchups` — the canonical router path; the leading slash is required by the frontend's
     `navigate({ pathname })`, so the test accepts the resolved target either way), filters
     YS Chahal / SK Raina, `metrics.dismissal_rate === 33.33` (exact verified 4/12 value;
     the spec's "33.3%" is carried in `answerSummary`, asserted via `includes("33.3")`),
     valid model probability.
- **Additive server fields** so the spec'd assertions bind to real data (frontend bindings
  untouched): replay frames gained `wpPct` (0–100 scale alongside the `wpBattingFirst`
  fraction); `/api/live` enrichment gained `topMatchup` (spec-named alias of the verified
  crease duel, both live and preview paths).
- **Node v24 quirk documented in-file:** the `before(options, fn)` overload silently fails to
  register the hook on Node v24.18.1 (verified by probe — hook never fires); the suite uses
  plain `before(fn)` with its own 110 s wait cap.
- **Result: 5/5 PASSED** — `node --test server/tests/phase3.test.js` (test duration ~3.2 s +
  ~16 s cold server boot; clean teardown).

#### Fixed — Live-screen placeholder cleanup & top-3-card `/api/live` hydration (appended)
- `Layout.jsx`: header badge `Phase 2 · static bundles` → **dynamic `/api/health` check** —
  `MERN API Connected` (mint) when reachable, `Static Bundles · Offline` (amber) otherwise.
- `LiveScreen.jsx`: **all** Phase-2/Phase-3 placeholder strings removed (live-mode banner, card
  subtitles, info popovers, radar footnote) and the `Standby` shimmer component deleted —
  verified by a rendered-DOM probe (zero `Phase [23]` / `standby` matches).
- Top three cards now hydrate from `/api/live` in every state (zero empty placeholder boxes):
  - **Win probability** — `status: live` → live score-share bar + innings list parsed
    defensively from `scorecard.score`; `upcoming`/offline → **pre-match venue win split**
    (BAT vs CHASE bar + StatTiles) from `enrichment.venueBias`, with an offline fallback to the
    local `toss_venue` bundle's most-matched venue and a small-sample badge; replay → unchanged
    historical final outcome.
  - **Active Crease Duel** — seeded from `enrichment.topMatchup` (projected/live key matchup,
    e.g. "YS Chahal v Shubman Gill"); manual typeaheads always override; subtitle names the
    seeded pair.
  - **Powerplay pace gauge** — replay mode keeps the match's PP-SR placement on the Q4 curve;
    otherwise renders the **Q4 inflection benchmark** from `enrichment.q4` (local `dynamics`
    fallback): 125–150 break-even bar (mint), 150+ target bar (gold), 50% reference line and a
    dynamic win-target caption. (Task text cited 64.6% — the legacy 5-bin value; the verified
    4-bin bundle renders **65.32%** dynamically.)
- `tests/phase2.spec.js`: Live-route test updated to assert the new offline banner +
  venue-split hydration instead of the removed standby strings.
- **Verified:** `npm run build` ✓ (863 ms) · `npm run lint` 0 errors · e2e **9/9 (35.0 s,
  server offline — fallback path)** · online browser probe (server + Vite up): no page errors,
  `MERN API Connected` badge, online banner, venue split, topMatchup duel subtitle all present.

### Phase 2 polish — UI refinements (appended 2026-12-17) · **PHASE 2 STATUS: COMPLETE — ready to commit**

#### Changed — PlayersScreen layout reorder
- Section order is now: filter/search bar → **leaderboards (search results)** → batter profile
  (search result) → Death-overs quadrant → drawer. The profile card moved from below the tall
  scatter to directly beneath the leaderboards, so search results are visible without scrolling;
  secondary phase/scatter analysis sits after the primary results, per spec.

#### Fixed — dropdown & combobox stacking contexts (all screens)
- Root cause: `backdrop-blur-md` on `Card` surfaces creates isolated stacking contexts, so
  absolutely-positioned dropdowns inside earlier cards rendered **behind** later sibling cards.
- Fix: every overlay now renders through **React portals** (`createPortal` → `document.body`) at
  fixed viewport coordinates, tracked on scroll/resize:
  - `SharedUI.jsx` `TypeaheadSelect` — list at `z-index 100`, restyled to the locked glass
    (`bg-[#041d12] border-[#a3e635]/35 shadow-2xl`); outside-click now respects the portal node.
  - `Layout.jsx` CommandBar — intent dropdown portalled at `z-index 100` (escapes the header's
    `backdrop-blur-xl` context).
  - Affects Players, Matchups, Venues, Live screens + the global command bar (Dynamics has no
    dropdowns; its toggles are inline `SegmentedControl`s).

#### Added — contextual `ChartInfoButton` on every chart & KPI card
- `SharedUI.jsx`: reusable `ChartInfoButton` (lucide `Info`, portal popover at `z-index 110`,
  opens on hover **or** click, closes on Escape/scroll/mouse-leave with 160 ms grace) showing a
  three-part plain-English popover: **what the chart shows · how the metric is calculated · how
  to read it**. `Card` gained an `info` prop rendering it consistently in the top-right header.
- **29 info popovers** wired across all screens (each with metric-specific content — extras-purified
  SR, bowler-credited dismissals, EB posterior formula, 50% PP inflection line, `n=23` D/L caveat,
  median crosshairs 120.3/165.8, small-sample thresholds, Phase 3 standby notes):
  Home 7 (4 KPI + 2 Top-5 + era) · Players 4 · Matchups 3 · Venues 4 · Dynamics 5 · Live 6.

#### Verified
- `npm run lint` → **0 errors** (4 known exhaustive-deps warnings, unchanged).
- `npm run build` → **success (825 ms)**.
- `npm run test:e2e` → **9/9 passed (34.9 s)** — portal refactor did not regress any smoke test
  (command-bar routing, slider badge, route rendering, lazy-loading boundary all still green).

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