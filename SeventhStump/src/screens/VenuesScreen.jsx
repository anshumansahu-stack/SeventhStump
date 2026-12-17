import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell, ReferenceLine,
} from "recharts";
import { useDataBundle } from "../hooks/useDataBundle.js";
import {
  Card, Badge, SegmentedControl, TypeaheadSelect, StatTile,
  Skeleton, COLORS, AXIS_TICK, GRID,
} from "../components/SharedUI.jsx";

const ERA_OPTIONS = [
  { value: "All", label: "All" },
  { value: "2007/08–14", label: "2007/08–14", key: "2008-2014" },
  { value: "2015–19", label: "2015–19", key: "2015-2019" },
  { value: "2020–26", label: "2020–26", key: "2020-2026" },
];

const INFO = {
  q3a: {
    title: "Toss decision win rates",
    how: "For decided matches: conversion = toss winner == match winner, split by the toss winner's choice (bat/field); innings win shares derived from which side batted first.",
    read: "Fielding-first converts better (54.4% vs 45.4%) — the decision matters more than winning the toss.",
  },
  venueSel: {
    title: "Selected venue",
    how: "Matches played, chasing bias = chase win % − bat-first win % (percentage points), and both win shares from decided matches at this venue.",
    read: "Venues with <10 matches carry an amber small-sample flag — interpret with caution.",
  },
  q3b: {
    title: "Venue chasing bias",
    how: "Diverging bars of chasing bias across all 46 venues (all-eras aggregate). Lime = favours chasing, mint = favours batting first, gold = selected, dimmed = small sample (<10).",
    read: "Narendra Modi Stadium is most batting-friendly (−29.4pp); click any bar to select that venue.",
  },
  era: {
    title: "Era shift",
    how: "Chase vs bat-first win % per era (2008–14 / 2015–19 / 2020–26 by season start-year). The era filter above highlights one era.",
    read: "Chasing peaked mid-decade (56.6%) — dew and flat tracks; 2020–26 regressed to 52.9%.",
  },
};

function VenueTip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <p className="font-semibold text-[#d9f99d]">{d.venue}</p>
      <p className="text-[#a7f3d0]">
        Chasing bias:{" "}
        <span className="font-mono tabular-nums font-semibold text-[#facc15]">
          {d.chasing_bias > 0 ? "+" : ""}{d.chasing_bias}pp
        </span>
      </p>
      <p className="text-[#a7f3d0]/70">
        {d.matches} matches · chase {d.chase_win_pct}% vs bat-first {d.bat_first_win_pct}%
      </p>
      {d.small_sample && <p className="mt-0.5 font-semibold text-amber-300">Small sample (&lt;10 matches)</p>}
    </div>
  );
}

export default function VenuesScreen() {
  const [params] = useSearchParams();
  const { data: tv, loading, error } = useDataBundle("toss_venue");
  const [era, setEra] = useState("All");
  const [venue, setVenue] = useState(params.get("venue") ?? "Wankhede Stadium");

  const venueNames = useMemo(
    () => (tv ? tv.q3b_venues.map((v) => v.venue) : []),
    [tv],
  );

  /* Resolve ?venue= / ?q= (⌘K "Wankhede bias") against real venue names */
  useEffect(() => {
    if (!tv) return;
    const q = (params.get("venue") ?? params.get("q") ?? "").trim().toLowerCase();
    if (!q) return;
    const hit = venueNames.find((v) => v.toLowerCase() === q)
      ?? venueNames.find((v) => v.toLowerCase().includes(q));
    if (hit) setVenue(hit);
  }, [tv, params, venueNames]);

  if (error) {
    return (
      <Card title="Dataset unavailable">
        <p className="text-sm text-[#a7f3d0]/80">Could not load toss_venue.json ({error}). Run backend/precompute.py.</p>
      </Card>
    );
  }
  if (loading || !tv) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-16" />
        <Skeleton className="h-64" />
        <Skeleton className="h-96" />
      </div>
    );
  }

  const q3a = tv.q3a_toss.map((r) => ({
    decision: r.toss_decision === "bat" ? "Chose to bat" : "Chose to field",
    toss: r.toss_win_pct,
    bat: r.bat_first_win_pct,
    chase: r.chase_win_pct,
    matches: r.matches,
  }));

  const biasData = tv.q3b_venues
    .slice()
    .sort((a, b) => b.chasing_bias - a.chasing_bias)
    .map((v) => ({
      ...v,
      color: v.venue === venue
        ? COLORS.gold
        : v.small_sample
          ? "rgba(167,243,208,0.28)"
          : v.chasing_bias >= 0 ? COLORS.lime : COLORS.mint,
    }));

  const selVenue = tv.q3b_venues.find((v) => v.venue === venue);
  const eraKey = ERA_OPTIONS.find((o) => o.value === era)?.key ?? null;
  const selEra = eraKey ? tv.era_shifts.find((e) => e.era === eraKey) : null;
  const eraChartData = tv.era_shifts.map((e) => ({
    era: e.era,
    chase: e.chase_win_pct,
    bat: Number((100 - e.chase_win_pct).toFixed(2)),
    matches: e.matches,
    dim: eraKey != null && e.era !== eraKey,
  }));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#f7fee7]">
            Toss, Venues & Eras<span className="text-[#a3e635]">.</span>
          </h1>
          <p className="mt-1 text-sm text-[#a7f3d0]/75">
            Q3a toss conversion · Q3b venue chasing bias · era shifts — {tv.overall.matches.toLocaleString()} decided matches, overall chase win {tv.overall.chase_win_pct}%
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <SegmentedControl options={ERA_OPTIONS.map(({ value, label }) => ({ value, label }))} value={era} onChange={setEra} />
          {selEra && (
            <Badge variant="gold">
              {selEra.era}: chase {selEra.chase_win_pct}% · {selEra.matches} matches
            </Badge>
          )}
        </div>
      </header>

      <Card title="Q3a · Toss decision win rates" subtitle="Grouped by the toss winner's choice" info={INFO.q3a}>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={q3a} margin={{ top: 8, right: 8, bottom: 0, left: -14 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="decision" tick={AXIS_TICK} axisLine={false} tickLine={false} />
              <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} unit="%" domain={[0, 70]} />
              <Tooltip content={<CustomTooltipShim />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
              <Bar dataKey="toss" name="Toss winner converted %" fill={COLORS.lime} radius={[6, 6, 0, 0]} />
              <Bar dataKey="bat" name="Batting-first win %" fill={COLORS.mint} radius={[6, 6, 0, 0]} />
              <Bar dataKey="chase" name="Chasing win %" fill={COLORS.gold} radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card
        title="Selected venue"
        subtitle="Search any of the 46 stadiums"
        info={INFO.venueSel}
        right={selVenue?.small_sample ? <Badge variant="amber">Small sample &lt;10</Badge> : <Badge variant="lime">Qualified ≥10</Badge>}
      >
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_2fr]">
          <TypeaheadSelect label="Venue" options={venueNames} value={venue} onChange={setVenue} placeholder="Search venue…" />
          {selVenue && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile label="Matches" value={selVenue.matches} />
              <StatTile label="Chasing bias" value={`${selVenue.chasing_bias > 0 ? "+" : ""}${selVenue.chasing_bias}`} unit="pp" tone="gold" />
              <StatTile label="Chase win %" value={selVenue.chase_win_pct} tone="lime" />
              <StatTile label="Bat-first win %" value={selVenue.bat_first_win_pct} tone="mint" />
            </div>
          )}
        </div>
      </Card>

      <Card
        title="Q3b · Venue chasing bias (diverging)"
        subtitle="Positive = favours chasing (lime) · negative = favours batting first (mint) · selected venue in gold · dimmed = small sample · click a bar to select"
        info={INFO.q3b}
      >
        <div className="h-[1150px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart layout="vertical" data={biasData} margin={{ top: 4, right: 32, bottom: 4, left: 8 }}>
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis type="number" tick={AXIS_TICK} axisLine={false} tickLine={false} unit="pp" domain={["dataMin - 6", "dataMax + 6"]} />
              <YAxis type="category" dataKey="venue" tick={{ ...AXIS_TICK, fontSize: 10 }} axisLine={false} tickLine={false} width={210} />
              <Tooltip content={<VenueTip />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
              <ReferenceLine x={0} stroke={COLORS.gold} strokeWidth={1.5} />
              <Bar
                dataKey="chasing_bias"
                name="Chasing bias"
                radius={[0, 4, 4, 0]}
                onClick={(d) => {
                  const nm = d?.venue ?? d?.payload?.venue;
                  if (nm) setVenue(nm);
                }}
              >
                {biasData.map((v) => (
                  <Cell key={v.venue} fill={v.color} cursor="pointer" />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-2 text-[11px] text-[#a7f3d0]/60">
          Venue bias aggregates all eras (Q3b bundle granularity); the era filter above drives the era-shift chart.
        </p>
      </Card>

      <Card title="Era shift · chasing win %" subtitle="Season start-year eras — highlight follows the era filter" info={INFO.era}>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={eraChartData} margin={{ top: 8, right: 8, bottom: 0, left: -14 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="era" tick={AXIS_TICK} axisLine={false} tickLine={false} />
              <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} unit="%" domain={[35, 65]} />
              <Tooltip content={<EraTip />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
              <ReferenceLine y={50} stroke={COLORS.faint} strokeDasharray="4 4" />
              <Bar dataKey="chase" name="Chase win %" radius={[6, 6, 0, 0]}>
                {eraChartData.map((e, i) => (
                  <Cell key={i} fill={COLORS.lime} fillOpacity={e.dim ? 0.35 : 1} />
                ))}
              </Bar>
              <Bar dataKey="bat" name="Bat-first win %" radius={[6, 6, 0, 0]}>
                {eraChartData.map((e, i) => (
                  <Cell key={i} fill={COLORS.mint} fillOpacity={e.dim ? 0.35 : 1} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}

function EraTip({ active, payload, label }) {
  if (!active || !payload || payload.length === 0) return null;
  const matches = payload[0]?.payload?.matches;
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <p className="font-semibold text-[#d9f99d]">{label} · {matches} matches</p>
      {payload.map((p, i) => (
        <p key={i} className="text-[#a7f3d0]">
          {p.name}:{" "}
          <span className="font-mono tabular-nums font-semibold text-[#facc15]">{p.value}%</span>
        </p>
      ))}
    </div>
  );
}

function CustomTooltipShim({ active, payload, label }) {
  if (!active || !payload || payload.length === 0) return null;
  const matches = payload[0]?.payload?.matches;
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <p className="font-semibold text-[#d9f99d]">{label} · {matches} matches</p>
      {payload.map((p, i) => (
        <p key={i} className="text-[#a7f3d0]">
          {p.name}:{" "}
          <span className="font-mono tabular-nums font-semibold text-[#facc15]">{p.value}%</span>
        </p>
      ))}
    </div>
  );
}