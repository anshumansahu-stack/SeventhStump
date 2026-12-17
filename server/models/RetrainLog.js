import mongoose from "mongoose";

/**
 * RetrainLog — Cricsheet sync / health history.
 * Tracks sync timestamps, newly ingested match counts and dataset totals.
 * In memory-fallback mode the last 50 entries mirror into cacheStore.
 */
const retrainLogSchema = new mongoose.Schema(
  {
    syncedAt: { type: Date, default: Date.now, index: true },
    source: { type: String, default: "cricsheet" },
    newMatchesIngested: { type: Number, default: 0 },
    datasetTotals: { type: mongoose.Schema.Types.Mixed, default: {} },
    note: { type: String, default: null },
  },
  { timestamps: true },
);

export const RetrainLog = mongoose.model("RetrainLog", retrainLogSchema);