import mongoose from "mongoose";

/**
 * LiveMatchCache — cached live/preview match state.
 * Spec fields: matchId, status (live|upcoming|completed), scorecard,
 * enrichment (venue bias / crease H2H / Q4 inflection), lastFetchedAt.
 * `match` + `note` are additive convenience fields (Phase 3, documented
 * in CHANGELOG) so the /api/live payload round-trips through Mongo as-is.
 */
const liveMatchCacheSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, unique: true, index: true },
    status: { type: String, enum: ["live", "upcoming", "completed"], default: "upcoming" },
    scorecard: { type: mongoose.Schema.Types.Mixed, default: null },
    enrichment: { type: mongoose.Schema.Types.Mixed, default: null },
    match: { type: mongoose.Schema.Types.Mixed, default: null },
    note: { type: String, default: null },
    lastFetchedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

export const LiveMatchCache = mongoose.model("LiveMatchCache", liveMatchCacheSchema);