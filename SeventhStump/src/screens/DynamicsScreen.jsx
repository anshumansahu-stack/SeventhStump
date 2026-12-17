import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
  ReferenceLine, AreaChart, Area, ScatterChart, Scatter,
} from "recharts";
import { useDataBundle } from "../hooks/useDataBundle.js";
import {
  Card, Badge, SegmentedControl, Skeleton, COLORS, AXIS_TICK, GRID,
} from "../components/SharedUI.jsx";

const MARGIN_OPTIONS = [
  { value: "All", label: "All blowouts" },
  { value: "Runs", label: "40+ Runs" },
  { value: "Wkts", label: "6+ Wickets" },
];

const INFO = {
  q4Inflection: {
    title: "Powerplay SR inflection",
    how: "Match win % by powerplay (overs 1–6) strike-rate bin across 2,468 innings; PP SR uses legal deliveries (wides/no-balls excluded), super overs excluded. Gold line = 50% win.",
    read: "Break-even sits in the 125–150 bin; 150+ wins 64.6% (gold bar) — aggression pays above ~150.",
  },
  q4Wkts: {
    title: "Powerplay wicket drop-off",
    how: "Win % grouped by powerplay wickets lost (0 → 4+). Badges show correlations: corr(PP SR, won) = 0.215, corr(wickets, won) = −0.295.",
    read: "0 wickets → 68.5% win; 3+ wickets → below 28%. Wicket preservation beats run-scoring.",
  },
  q5: {
    title: "DLS fairness scatter",
    how: "23 D/L matches: 1st-innings PP SR (x) vs revised target (y). Mint circles = bat-first side won; lime diamonds = chasing side won.",
    read: "n=23 — anecdotal only. Bundle rule: chase-win % collapses 80% → 33% as 2nd-innings PP wickets go 0 → 4.",
  },
  q5bSeason: {
    title: "Season blowout trend",
    how: "Share of decided matches that were blowouts per season; the margin toggle switches between combined (40+ runs OR 6+ wickets), 40+ runs only, and 6+ wickets only.",
    read: "37.8% (2012) → 57.5% (2026): the modern game is getting more one-sided.",
  },
  q5bDom: {
    title: "Franchise dominance",
    how: "Top-10 franchises by blowouts won vs conceded; the margin toggle splits counts by win type.",
    read: "Mumbai Indians lead (76 won); Royal Challengers Bengaluru concede the most (69).",
  },
};

function DLTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <p className="font-semibold text-[#d9f99d]">{d.season} · {d.venue}</p>
      <p className="text-[#a7f3d0]">1st-inn PP SR: <span className="font-mono tabular-nums text-[#facc15]">{d.x}</span></p>
      <p className="text-[#a7f3d0]">
        Revised target: <span className="font-mono tabular-nums text-[#facc15]">{d.y}</span> ({d.target_overs} ov)
      </p>
      <p className="mt-0.5 text-[#a7f3d0]/70">
        {d.bat_first} batted first → {d.winner} won
        {d.inn1_team_pp_won ? " (bat-first side held on)" : ""}
      </p>
    </div>
  );
}

export default function DynamicsScreen() {
  const [params] = useSearchParams();
  const { data: dy, loading, error } = useDataBundle("dynamics");
  const [margin, setMargin] = useState("All");

  if (error) {
    return (
      <Card title="Dataset unavailable">
        <p className="text-sm text-[#a7f3d0]/80">Could not load dynamics.json ({error}). Run backend/precompute.py.</p>
      </Card>
    );
  }
  if (loading || !dy) {
    return (
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
        <Skeleton className="h-96 xl:col-span-2" />
      </div>
    );
  }

  const q4 = dy.q4_powerplay;
  const q5 = dy.q5_dl;
  const q5b = dy.q5b_blowouts;

  const metric = margin === "Runs" ? "runs_blowout_pct"
    : margin === "Wkts" ? "wickets_blowout_pct" : "blowout_pct";
  const overall = margin === "Runs" ? q5b.overall_runs_pct
    : margin === "Wkts" ? q5b.overall_wickets_pct : q5b.overall_pct;
  const domKeys = margin === "Runs" ? ["won_runs", "conceded_runs"]
    : margin === "Wkts" ? ["won_wkts", "conceded_wkts"] : ["won", "conceded"];
  const seasonData = q5b.seasons.map((s) => ({ season: s.season, pct: s[metric], matches: s.matches }));
  const domData = q5b.franchise_dominance.slice(0, 10).map((t) => ({
    team: t.team, won: t[domKeys[0]], conceded: t[domKeys[1]],
  }));

  /* "Blowouts 2026" quick-ask → highlight that season's bar in gold */
  const qParam = (params.get("q") ?? "").trim();
  const hlSeason = /^\d{4}$/.test(qParam) ? qParam : null;

  const dlWon = q5.matches.filter((m) => m.inn1_team_pp_won)
    .map((m) => ({ ...m, x: m.inn1_pp_sr, y: m.target_runs }));
  const dlLost = q5.matches.filter((m) => !m.inn1_team_pp_won)
    .map((m) => ({ ...m, x: m.inn1_pp_sr, y: m.target_runs }));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#f7fee7]">
            Match Dynamics<span className="text-[#a3e635]">.</span>
          </h1>
          <p className="mt-1 text-sm text-[#a7f3d0]/75">
            Q4 powerplay inflection · Q5 DLS fairness · Q5b blowout margins
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <SegmentedControl options={MARGIN_OPTIONS} value={margin} onChange={setMargin} />
          <Badge variant="gold">
            {margin === "All" ? "Combined" : margin === "Runs" ? "40+ runs" : "6+ wickets"}: {overall}% of {q5b.valid_matches.toLocaleString()} decided
          </Badge>
        </div>
      </header>

      {/* Q4 — powerplay inflection + wicket drop-off */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card
          title="Q4 · Powerplay SR inflection curve"
          subtitle={`${q4.n_innings.toLocaleString()} PP innings · bins <100 / 100–125 / 125–150 / 150+`}
          info={INFO.q4Inflection}
        >
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={q4.sr_bins} margin={{ top: 8, right: 8, bottom: 0, left: -14 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="bin" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} unit="%" domain={[0, 80]} />
                <Tooltip content={<CustomTooltipPct />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
                <ReferenceLine
                  y={50} stroke={COLORS.gold} strokeDasharray="4 4"
                  label={{ value: "50% win", fill: COLORS.gold, fontSize: 10, position: "insideTopRight" }}
                />
                <Bar dataKey="win_pct" name="Win %" radius={[6, 6, 0, 0]}>
                  {q4.sr_bins.map((b, i) => (
                    <Cell key={i} fill={i === q4.sr_bins.length - 1 ? COLORS.gold : COLORS.lime} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] text-[#a7f3d0]/60">
            Break-even sits in 125–150; aggression pays at 150+ (gold bar).
          </p>
        </Card>

        <Card title="Q4 · Powerplay wicket drop-off" subtitle="Win % as PP wickets lost climb (0 → 4+)" info={INFO.q4Wkts}>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={q4.wicket_dropoff} margin={{ top: 8, right: 8, bottom: 0, left: -14 }}>
                <defs>
                  <linearGradient id="wktsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={COLORS.lime} stopOpacity={0.55} />
                    <stop offset="100%" stopColor={COLORS.lime} stopOpacity={0.04} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="wickets" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} unit="%" domain={[0, 80]} />
                <Tooltip content={<CustomTooltipPct />} cursor={{ stroke: COLORS.gold, strokeDasharray: "3 3" }} />
                <Area
                  type="monotone" dataKey="win_pct" name="Win %"
                  stroke={COLORS.lime} strokeWidth={2} fill="url(#wktsGrad)"
                  dot={{ r: 3, fill: COLORS.gold, strokeWidth: 0 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Badge variant="lime">corr(PP SR, won) = {q4.correlations.pp_sr_vs_won}</Badge>
            <Badge variant="mint">corr(PP wickets, won) = {q4.correlations.pp_wickets_vs_won}</Badge>
          </div>
        </Card>
      </div>

      {/* Q5 — DLS fairness scatter */}
      <Card
        title="Q5 · DLS fairness scatter"
        subtitle="1st-innings powerplay SR vs revised target · all D/L matches"
        info={INFO.q5}
        right={<Badge variant="amber">n = {q5.n} · small sample</Badge>}
      >
        <div className="h-96">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 12, right: 24, bottom: 16, left: 4 }}>
              <CartesianGrid stroke={GRID} />
              <XAxis
                type="number" dataKey="x" name="1st-inn PP SR" tick={AXIS_TICK}
                axisLine={false} tickLine={false} domain={["dataMin - 20", "dataMax + 20"]}
                label={{ value: "1st-innings powerplay SR", fill: "#a7f3d0", fontSize: 11, position: "insideBottom", offset: -10 }}
              />
              <YAxis
                type="number" dataKey="y" name="Target" tick={AXIS_TICK}
                axisLine={false} tickLine={false} domain={["dataMin - 20", "dataMax + 20"]}
                label={{ value: "Revised target (runs)", fill: "#a7f3d0", fontSize: 11, angle: -90, position: "insideLeft" }}
              />
              <Tooltip content={<DLTooltip />} cursor={{ strokeDasharray: "3 3", stroke: COLORS.gold }} />
              <Scatter name="Bat-first side won" data={dlWon} fill={COLORS.mint} shape="circle" />
              <Scatter name="Chasing side won" data={dlLost} fill={COLORS.lime} shape="diamond" />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-2 text-[11px] text-[#a7f3d0]/60">
          Caveat: DLS sample is tiny (n=23) — treat patterns as anecdotal. Bundle rule: chase-win %
          collapses 80% → 33% as 2nd-innings PP wickets go 0 → 4.
        </p>
      </Card>

      {/* Q5b — blowout trends */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card
          title="Q5b · Season blowout trend"
          subtitle={margin === "Runs" ? "Share of decided matches won by 40+ runs"
            : margin === "Wkts" ? "Share of decided matches won by 6+ wickets"
              : "Share decided by 40+ runs OR 6+ wickets"}
          info={INFO.q5bSeason}
          right={hlSeason ? <Badge variant="gold">highlighting {hlSeason}</Badge> : undefined}
        >
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={seasonData} margin={{ top: 8, right: 8, bottom: 40, left: -14 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="season" tick={{ ...AXIS_TICK, fontSize: 9 }}
                  axisLine={false} tickLine={false} interval={1} angle={-45} textAnchor="end" height={52}
                />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} unit="%" domain={[0, 70]} />
                <Tooltip content={<CustomTooltipPct extraKey="matches" extraLabel="matches" />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
                <Bar dataKey="pct" name="Blowout %" radius={[5, 5, 0, 0]}>
                  {seasonData.map((s, i) => (
                    <Cell key={i} fill={s.season === hlSeason ? COLORS.gold : COLORS.lime} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card
          title="Q5b · Franchise dominance"
          subtitle={`Top 10 franchises · blowouts ${margin === "Runs" ? "won by 40+ runs" : margin === "Wkts" ? "won by 6+ wickets" : "won (any margin)"}`}
          info={INFO.q5bDom}
        >
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={domData} margin={{ top: 8, right: 8, bottom: 40, left: -14 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="team" tick={{ ...AXIS_TICK, fontSize: 9 }}
                  axisLine={false} tickLine={false} angle={-35} textAnchor="end" height={64}
                />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <Tooltip content={<CustomTooltipPct />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
                <Bar dataKey="won" name="Blowouts won" fill={COLORS.lime} radius={[5, 5, 0, 0]} />
                <Bar dataKey="conceded" name="Blowouts conceded" fill={COLORS.mint} radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
    </div>
  );
}

function CustomTooltipPct({ active, payload, label, extraKey, extraLabel }) {
  if (!active || !payload || payload.length === 0) return null;
  const extra = extraKey ? payload[0]?.payload?.[extraKey] : null;
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <p className="font-semibold text-[#d9f99d]">
        {label}{extra != null ? ` · ${extra} ${extraLabel}` : ""}
      </p>
      {payload.map((p, i) => (
        <p key={i} className="text-[#a7f3d0]">
          {p.name}:{" "}
          <span className="font-mono tabular-nums font-semibold text-[#facc15]">{p.value}%</span>
        </p>
      ))}
    </div>
  );
}