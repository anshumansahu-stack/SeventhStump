import { useEffect, useState } from "react";

/**
 * Route-scoped lazy bundle cache.
 *
 * Each JSON bundle produced by backend/precompute.py is fetched at most once per
 * page load and served from an in-memory Map for every subsequent visit. Home
 * only ever pulls the ~2 KB overview.json (+ the ~10 KB toss_venue.json for its
 * era snapshot); the 6 MB matchups.json is fetched exclusively when the user
 * opens the Matchup Engine.
 */
const cache = new Map();
const inflight = new Map();

function load(name) {
  if (cache.has(name)) return Promise.resolve(cache.get(name));
  if (inflight.has(name)) return inflight.get(name);
  const url = `${import.meta.env.BASE_URL}data/${name}.json`;
  const p = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${name}.json`);
      return r.json();
    })
    .then((d) => {
      cache.set(name, d);
      inflight.delete(name);
      return d;
    })
    .catch((e) => {
      inflight.delete(name);
      throw e;
    });
  inflight.set(name, p);
  return p;
}

export function useDataBundle(name) {
  const [state, setState] = useState(() =>
    cache.has(name)
      ? { data: cache.get(name), loading: false, error: null }
      : { data: null, loading: true, error: null },
  );

  useEffect(() => {
    if (cache.has(name)) {
      setState({ data: cache.get(name), loading: false, error: null });
      return undefined;
    }
    let cancelled = false;
    setState({ data: null, loading: true, error: null });
    load(name)
      .then((d) => {
        if (!cancelled) setState({ data: d, loading: false, error: null });
      })
      .catch((e) => {
        if (!cancelled) setState({ data: null, loading: false, error: e.message });
      });
    return () => {
      cancelled = true;
    };
  }, [name]);

  return state;
}