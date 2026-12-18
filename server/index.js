/**
 * SeventhStump server — Phase 3 entry point.
 * Boots: JSON bundles → CSV dataset index → cache store (Mongo or memory
 * fallback) → routes → daily cron housekeeping. Zero-crash by design: a
 * missing MONGO_URI or unreachable MongoDB degrades to the in-memory cache.
 */
import "dotenv/config";
import express from "express";
import cors from "cors";
import cron from "node-cron";
import {
  connectCacheStore, getDbMode, closeCacheStore, logRetrain, pruneStale,
} from "./lib/cacheStore.js";
import { loadBundles } from "./lib/bundles.js";
import { loadDataset } from "./lib/dataset.js";
import { buildAsker } from "./lib/askParser.js";
import { runCricsheetSync, recordSync } from "./lib/retrain.js";
import { buildApiRouter } from "./routes/api.js";

const PORT = Number(process.env.PORT ?? 5000);
const startedAt = Date.now();

const app = express();

// CORS policy — comma-separated allow-list (CORS_ORIGIN) plus, in production
// only, ANY Vercel deployment/preview URL (*.vercel.app). Local dev keeps the
// strict default (http://localhost:5173) so preview URLs can't spoof origins
// off a dev machine. Disallowed origins simply receive no ACAO header.
const ALLOWED_ORIGINS = (process.env.CORS_ORIGIN ?? "http://localhost:5173")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const IS_PROD = (process.env.NODE_ENV ?? "").toLowerCase() === "production";
const VERCEL_ORIGIN = /^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.vercel\.app$/i;

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true); // no Origin: curl, health checks, same-origin
      if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
      if (IS_PROD && VERCEL_ORIGIN.test(origin)) return callback(null, true);
      return callback(null, false);
    },
  }),
);
app.use(express.json());

async function boot() {
  console.log("[boot] loading verified JSON bundles (read-only)…");
  const bundles = loadBundles();
  console.log(`[boot] bundles ready (${Object.keys(bundles).length}).`);

  console.log("[boot] indexing matches_cleaned.csv + deliveries_cleaned.csv (streaming)…");
  const dataset = await loadDataset(bundles);
  console.log(
    `[boot] dataset indexed: ${dataset.matches.length} matches · ${dataset.deliveriesCount} deliveries · ` +
    `league avg 1st inn = ${dataset.leagueAvgFirstInnings} · default thriller #${dataset.defaultMatchId}.`,
  );

  const ask = buildAsker(bundles, dataset);
  const dbMode = await connectCacheStore();

  await logRetrain({
    source: "startup",
    newMatchesIngested: 0,
    datasetTotals: {
      matches: dataset.matches.length,
      deliveries: dataset.deliveriesCount,
      defaultMatchId: dataset.defaultMatchId,
    },
    note: `server boot (dbMode=${dbMode})`,
  });

  app.use(buildApiRouter({ dataset, bundles, ask, startedAt }));
  app.get("/", (_req, res) =>
    res.json({ service: "seventhstump-server", health: "/api/health" }),
  );

  // Daily housekeeping (seeds the Phase 4 retrain loop): prune stale live-cache
  // entries and record a RetrainLog health entry.
  cron.schedule("0 3 * * *", async () => {
    try {
      const pruned = await pruneStale(24 * 3600 * 1000);
      await logRetrain({
        source: "cron:daily",
        newMatchesIngested: 0,
        datasetTotals: {
          matches: dataset.matches.length,
          deliveries: dataset.deliveriesCount,
        },
        note: `pruned ${pruned} stale cache entries`,
      });
      console.log(`[cron] daily housekeeping done (pruned ${pruned}).`);
    } catch (e) {
      console.warn("[cron] housekeeping failed:", e.message);
    }
  });

  // Phase 4: automated Cricsheet sync — DISABLED by default (set
  // ENABLE_CRICSHEET_CRON=true in server/.env during live seasons).
  // Manual trigger anytime: POST /api/retrain/sync  ({"dry_run":true} to report only).
  const syncCronEnabled = (process.env.ENABLE_CRICSHEET_CRON ?? "false").toLowerCase() === "true";
  const syncSchedule = process.env.CRICSHEET_CRON_SCHEDULE ?? "0 4 * * *";
  if (syncCronEnabled) {
    cron.schedule(syncSchedule, async () => {
      console.log("[cron] ENABLE_CRICSHEET_CRON=true — running Cricsheet sync…");
      try {
        const result = await runCricsheetSync({});
        await recordSync(result, "cron:cricsheet-sync");
        console.log(`[cron] sync done (exit ${result.exitCode}, new matches: ${result.summary?.new_matches ?? "?"}).`);
      } catch (e) {
        console.warn("[cron] sync failed:", e.message);
      }
    });
    console.log(`[cron] Cricsheet daily sync ENABLED (${syncSchedule}).`);
  } else {
    console.log("[cron] Cricsheet daily sync disabled (ENABLE_CRICSHEET_CRON=false) — trigger via POST /api/retrain/sync.");
  }

  app.listen(PORT, () => {
    console.log(`[seventhstump-server] listening on http://localhost:${PORT} (dbMode=${getDbMode()})`);
  });
}

boot().catch((err) => {
  console.error("[boot] fatal:", err);
  process.exit(1);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    console.log(`\n[seventhstump-server] ${sig} — shutting down…`);
    try {
      await closeCacheStore();
    } catch {
      /* already closed */
    }
    process.exit(0);
  });
}