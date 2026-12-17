/**
 * server/lib/cacheStore.js — zero-crash data layer.
 *
 * Connects MongoDB when MONGO_URI is provided; when MONGO_URI is blank or the
 * connection fails, logs a clean warning and transparently falls back to an
 * in-memory Map cache so every endpoint works out of the box.
 */
import mongoose from "mongoose";
import { LiveMatchCache } from "../models/LiveMatchCache.js";
import { RetrainLog } from "../models/RetrainLog.js";

let mode = "memory";
const memory = new Map();   // key -> payload + lastFetchedAt (ISO string)
const retrainMemory = [];   // bounded RetrainLog mirror (memory mode)

export async function connectCacheStore() {
  const uri = (process.env.MONGO_URI ?? "").trim();
  if (!uri) {
    console.warn("[cacheStore] MONGO_URI is blank — using in-memory cache. All endpoints remain functional.");
    mode = "memory";
    return mode;
  }
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 3000 });
    mode = "mongodb";
    console.log("[cacheStore] connected to MongoDB — LiveMatchCache + RetrainLog persisted.");
  } catch (err) {
    console.warn(`[cacheStore] MongoDB connection failed (${err.message}) — falling back to in-memory cache.`);
    mode = "memory";
  }
  return mode;
}

export const getDbMode = () => mode;

export async function cacheGet(key) {
  if (mode === "mongodb") {
    const doc = await LiveMatchCache.findOne({ matchId: key }).lean();
    if (!doc) return null;
    return {
      status: doc.status,
      scorecard: doc.scorecard,
      enrichment: doc.enrichment,
      match: doc.match,
      note: doc.note,
      lastFetchedAt: new Date(doc.lastFetchedAt).toISOString(),
    };
  }
  const hit = memory.get(key);
  return hit ? { ...hit } : null;
}

export async function cacheSet(key, payload) {
  const now = new Date();
  const row = {
    status: payload.status ?? "upcoming",
    scorecard: payload.scorecard ?? null,
    enrichment: payload.enrichment ?? null,
    match: payload.match ?? null,
    note: payload.note ?? null,
  };
  if (mode === "mongodb") {
    await LiveMatchCache.findOneAndUpdate(
      { matchId: key },
      { $set: { ...row, lastFetchedAt: now } },
      { upsert: true, new: true },
    );
  } else {
    memory.set(key, { ...row, lastFetchedAt: now.toISOString() });
  }
  return now;
}

export async function logRetrain(entry) {
  const doc = {
    syncedAt: new Date(),
    source: entry.source ?? "cricsheet",
    newMatchesIngested: entry.newMatchesIngested ?? 0,
    datasetTotals: entry.datasetTotals ?? {},
    note: entry.note ?? null,
  };
  if (mode === "mongodb") {
    await RetrainLog.create(doc);
  } else {
    retrainMemory.push(doc);
    if (retrainMemory.length > 50) retrainMemory.shift();
  }
  return doc;
}

export const getRecentRetrainLogs = () => retrainMemory.slice(-10);

export async function getLatestRetrain() {
  if (mode === "mongodb") {
    const doc = await RetrainLog.findOne().sort({ syncedAt: -1 }).lean();
    if (!doc) return null;
    return { ...doc, syncedAt: new Date(doc.syncedAt).toISOString() };
  }
  const last = retrainMemory[retrainMemory.length - 1];
  return last ? { ...last, syncedAt: last.syncedAt.toISOString() } : null;
}

export async function pruneStale(maxAgeMs = 24 * 3600 * 1000) {
  const cutoff = new Date(Date.now() - maxAgeMs);
  if (mode === "mongodb") {
    const res = await LiveMatchCache.deleteMany({ lastFetchedAt: { $lt: cutoff } });
    return res.deletedCount ?? 0;
  }
  let n = 0;
  for (const [k, v] of memory) {
    if (new Date(v.lastFetchedAt) < cutoff) {
      memory.delete(k);
      n += 1;
    }
  }
  return n;
}

export async function closeCacheStore() {
  if (mode === "mongodb") await mongoose.connection.close();
}