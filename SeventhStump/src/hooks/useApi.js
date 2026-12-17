/**
 * Phase 3 API client for the SeventhStump Express backend.
 *
 * Every caller MUST handle rejection — all consumers keep a local-bundle
 * fallback, so an offline server degrades gracefully (zero-crash contract).
 * Base URL comes from VITE_API_URL (SeventhStump/.env).
 */
const API_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:5000").replace(/\/$/, "");

export const apiBase = API_URL;

export async function apiFetch(path, { timeoutMs = 4000, ...init } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_URL}${path}`, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}