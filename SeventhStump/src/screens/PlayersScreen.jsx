import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
  ScatterChart, Scatter, ReferenceLine, LineChart, Line,
} from "recharts";
import { X, ChevronRight } from "lucide-react";
import { useDataBundle } from "../hooks/useDataBundle.js";
import {
  Card, Badge, SegmentedControl, TypeaheadSelect, StatTile,
  Skeleton, COLORS, AXIS_TICK, GRID,
} from "../components/SharedUI.jsx";

const PHASE_OPTIONS = [
  { value: "Overall", label: "Overall" },
  { value: "Powerplay", label: "Powerplay" },
  { value: "Middle", label: "Middle" },
  { value: "Death", label: "Death" },
];
const PHASE_KEY = { Overall: null, Powerplay: "powerplay", Middle: "middle", Death: "death" };

/* Verified cohort medians (EDA_Death_Overs, ≥120 death balls) — crosshair constants */
const MEDIAN_REG_SR = 120.3;
const MEDIAN_DEATH_SR = 165.8;

const INFO = {
  srBoard: {
    title: "Batting strike-rate leaderboard",
    how: "Career SR = runs off the bat per 100 legal balls (strict-Q1: wides, no-balls, byes, leg-byes and penalties excluded), filtered by the min-balls slider (default 120) and the selected phase.",
    read: "Click any bar to profile that batter. Gold = selected; faded bars are small samples (<120 balls at the current filter).",
  },
  ecoBoard: {
    title: "Bowling economy leaderboard",
    how: "Runs conceded per over (Q1b: byes and leg-byes excluded), min-balls filtered; wickets shown in the tooltip.",
    read: "Ascending order — lowest economy first; sub-6.5 is elite T20 economy.",
  },
  scatter: {
    title: "Death-over quadrant",
    how: "Regular-over SR (overs 1–15) vs death-over SR (16–20) for batters with ≥120 legal death balls. Gold crosshairs = cohort medians (120.3 / 165.8).",
    read: "Top-right = death-over accelerators; 149 of 151 qualified batters score faster in the death.",
  },
  profile: {
    title: "Batter phase profile",
    how: "Powerplay (1–6) / Middle (7–15) / Death (16–20) SR on strict-Q1 legal balls; boundary % = (fours + sixes) ÷ balls faced.",
    read: "Compare phase bars to spot a batter's scoring arc; open the per-match trend drawer for game-by-game SR.",
  },
};

function TipShell({ title, children }) {
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <p className="mb-0.5 font-semibold text-[#d9f99d]">{title}</p>
      {children}
    </div>
  );
}

function LeaderTip({ active, payload, unit = "" }) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <TipShell title={d.name}>
      <p className="text-[#a7f3d0]">
        {unit}:{" "}
        <span className="font-mono tabular-nums font-semibold text-[#facc15]">{payload[0].value}</span>
      </p>
      <p className="text-[#a7f3d0]/70">
        {d.balls} balls
        {d.wickets != null ? ` · ${d.wickets} wkts` : ""}
        {d.small ? " · small sample" : ""}
      </p>
    </TipShell>
  );
}

function QuadTip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <TipShell title={d.name}>
      <p className="text-[#a7f3d0]">Regular SR: <span className="font-mono text-[#facc15]">{d.x}</span></p>
      <p className="text-[#a7f3d0]">Death SR: <span className="font-mono text-[#facc15]">{d.y}</span></p>
    </TipShell>
  );
}

function MatchTip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <TipShell title={`Match #${d.match_id}`}>
      <p className="text-[#a7f3d0]">SR: <span className="font-mono text-[#facc15]">{d.sr}</span></p>
      <p className="text-[#a7f3d0]/70">{d.runs} runs off {d.balls} balls</p>
    </TipShell>
  );
}

function LeaderChart({ data, dataKey, name, unit, color, onSelect, selectedName }) {
  return (
    <div className="h-80">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart layout="vertical" data={data} margin={{ top: 4, right: 28, bottom: 4, left: 8 }}>
          <CartesianGrid stroke={GRID} horizontal={false} />
          <XAxis type="number" tick={AXIS_TICK} axisLine={false} tickLine={false} unit={unit} domain={["auto", "auto"]} />
          <YAxis type="category" dataKey="name" tick={AXIS_TICK} axisLine={false} tickLine={false} width={140} />
          <Tooltip content={<LeaderTip unit={unit} />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
          <Bar
            dataKey={dataKey}
            name={name}
            radius={[0, 6, 6, 0]}
            onClick={(d) => {
              const nm = d?.name ?? d?.payload?.name;
              if (nm) onSelect(nm);
            }}
          >
            {data.map((d) => (
              <Cell
                key={d.name}
                fill={d.name === selectedName ? COLORS.gold : d.small ? "rgba(163,230,53,0.35)" : color}
                cursor="pointer"
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function PlayersScreen() {
  const [params] = useSearchParams();
  const { data: ba, loading: baL, error: baE } = useDataBundle("batting");
  const { data: bo, loading: boL } = useDataBundle("bowling");
  const [minBalls, setMinBalls] = useState(120);
  const initialPhase = params.get("phase");
  const [phase, setPhase] = useState(
    PHASE_OPTIONS.some((o) => o.value === initialPhase) ? initialPhase : "Overall",
  );
  const [selected, setSelected] = useState(null);
  const [drawer, setDrawer] = useState(false);

  /* Resolve ?q= (from ⌘K / quick-asks) against real batter names */
  useEffect(() => {
    const q = (params.get("q") ?? "").trim().toLowerCase();
    if (!ba || !q || selected) return;
    const names = Object.keys(ba.batsmen);
    const hit = names.find((n) => n.toLowerCase() === q)
      ?? names.find((n) => n.toLowerCase().includes(q));
    if (hit) setSelected(hit);
  }, [ba, params, selected]);

  const batterNames = useMemo(() => (ba ? Object.keys(ba.batsmen).sort() : []), [ba]);

  const batterRows = useMemo(() => {
    if (!ba) return [];
    const pk = PHASE_KEY[phase];
    const rows = [];
    for (const [name, r] of Object.entries(ba.batsmen)) {
      const balls = pk ? r.phases[pk].balls : r.balls;
      const sr = pk ? r.phases[pk].sr : r.strike_rate;
      if (balls >= minBalls && sr != null) rows.push({ name, balls, sr, small: balls < 120 });
    }
    rows.sort((a, b) => b.sr - a.sr);
    return rows;
  }, [ba, phase, minBalls]);

  const bowlerRows = useMemo(() => {
    if (!bo) return [];
    const rows = [];
    for (const [name, r] of Object.entries(bo.bowlers)) {
      if (r.balls >= minBalls) rows.push({ name, balls: r.balls, eco: r.economy, wickets: r.wickets });
    }
    rows.sort((a, b) => a.eco - b.eco);
    return rows;
  }, [bo, minBalls]);

  const scatterData = useMemo(() => {
    if (!ba) return [];
    const out = [];
    for (const [name, r] of Object.entries(ba.batsmen)) {
      if (r.phases.death.balls >= 120 && r.regular_sr != null && r.death_sr != null) {
        out.push({ name, x: r.regular_sr, y: r.death_sr });
      }
    }
    return out;
  }, [ba]);

  const sel = selected && ba ? ba.batsmen[selected] : null;
  const topBat = batterRows.slice(0, 12);
  const topBowl = bowlerRows.slice(0, 12);

  if (baE) {
    return (
      <Card title="Dataset unavailable">
        <p className="text-sm text-[#a7f3d0]/80">Could not load batting.json ({baE}). Run backend/precompute.py.</p>
      </Card>
    );
  }
  if (baL || boL || !ba || !bo) {
    return (
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Skeleton className="h-80" />
        <Skeleton className="h-80" />
        <Skeleton className="h-96 xl:col-span-2" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="font-display text-2xl font-extrabold text-[#f7fee7]">
          Players & Death Overs Lab<span className="text-[#a3e635]">.</span>
        </h1>
        <p className="mt-1 text-sm text-[#a7f3d0]/75">
          Q1 strike rates · Q1b economies · death-over acceleration — strict-Q1 extras-purified conventions
        </p>
      </header>

      {/* Controls */}
      <Card>
        <div className="flex flex-wrap items-end gap-5">
          <div className="min-w-64 flex-1">
            <TypeaheadSelect
              label="Player search (batter)"
              options={batterNames}
              value={selected}
              onChange={(v) => {
                setSelected(v);
                setDrawer(false);
              }}
              placeholder="Search any of 738 batters…"
            />
          </div>
          <div className="flex min-w-56 flex-col gap-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-[#a7f3d0]/80">
              Min balls: <span className="font-mono tabular-nums text-[#facc15]">{minBalls}</span>
            </label>
            <input
              type="range"
              min={0}
              max={500}
              step={10}
              value={minBalls}
              onChange={(e) => setMinBalls(Number(e.target.value))}
              className="accent-[#a3e635]"
            />
            {minBalls < 120 && (
              <Badge variant="amber">Small Sample · below 120-ball threshold</Badge>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#a7f3d0]/80">Phase</span>
            <SegmentedControl options={PHASE_OPTIONS} value={phase} onChange={setPhase} />
          </div>
        </div>
      </Card>

      {/* Leaderboards */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card
          title={`Batting strike rate — ${phase === "Overall" ? "career" : phase} (top 12)`}
          subtitle={`${batterRows.length} batters qualify at ≥${minBalls} balls · click a bar to profile`}
          info={INFO.srBoard}
        >
          <LeaderChart
            data={topBat}
            dataKey="sr"
            name="Strike rate"
            unit=""
            color={COLORS.lime}
            onSelect={setSelected}
            selectedName={selected}
          />
        </Card>
        <Card
          title="Bowling economy (top 12)"
          subtitle={`${bowlerRows.length} bowlers qualify at ≥${minBalls} balls`}
          info={INFO.ecoBoard}
        >
          <LeaderChart
            data={topBowl}
            dataKey="eco"
            name="Economy"
            unit=""
            color={COLORS.mint}
            onSelect={() => {}}
            selectedName={null}
          />
        </Card>
      </div>

      {/* Batter profile (search result) — directly below the leaderboards */}
      {sel ? (
        <Card
          title={selected}
          subtitle="Phase SR profile"
          info={INFO.profile}
          right={
            <div className="flex items-center gap-2">
              {sel.balls < 120 && <Badge variant="amber">Small Sample</Badge>}
              <button
                type="button"
                onClick={() => setDrawer(true)}
                className="flex items-center gap-1 rounded-full border border-[#facc15]/30 bg-[#facc15]/10 px-3 py-1 text-xs font-semibold text-[#facc15] transition-colors hover:bg-[#facc15]/20"
              >
                Per-match trend <ChevronRight size={12} />
              </button>
            </div>
          }
        >
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <StatTile label="Legal balls" value={sel.balls.toLocaleString()} />
              <StatTile label="Career SR" value={sel.strike_rate} tone="gold" />
              <StatTile label="Regular SR" value={sel.regular_sr ?? "—"} tone="mint" />
              <StatTile label="Death SR" value={sel.death_sr ?? "—"} tone="lime" />
              <StatTile label="Boundary %" value={sel.boundary_pct} unit="%" />
              <StatTile label="Death bndy %" value={sel.death_boundary_pct ?? "—"} unit="%" />
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={[
                    { phase: "Powerplay", sr: sel.phases.powerplay.sr, balls: sel.phases.powerplay.balls },
                    { phase: "Middle", sr: sel.phases.middle.sr, balls: sel.phases.middle.balls },
                    { phase: "Death", sr: sel.phases.death.sr, balls: sel.phases.death.balls },
                  ]}
                  margin={{ top: 8, right: 8, bottom: 0, left: -18 }}
                >
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="phase" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                  <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} />
                  <Tooltip content={<LeaderTip unit="SR" />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
                  <Bar dataKey="sr" name="SR" radius={[6, 6, 0, 0]}>
                    {[COLORS.lime, COLORS.mint, COLORS.gold].map((c, i) => (
                      <Cell key={i} fill={c} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </Card>
      ) : (
        <Card>
          <p className="py-4 text-center text-sm text-[#a7f3d0]/70">
            Select a batter (search, leaderboard bar, or quadrant dot) to see the phase SR profile
            and open the per-match trend drawer.
          </p>
        </Card>
      )}

      {/* Death overs quadrant — secondary analysis */}
      <Card
        title="Death Overs quadrant — regular vs death SR"
        subtitle={`≥120 death balls · ${scatterData.length} batters · gold crosshairs = cohort medians (${MEDIAN_REG_SR} / ${MEDIAN_DEATH_SR})`}
        info={INFO.scatter}
      >
        <div className="h-96">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 12, right: 24, bottom: 12, left: 4 }}>
              <CartesianGrid stroke={GRID} />
              <XAxis
                type="number" dataKey="x" name="Regular SR" tick={AXIS_TICK}
                axisLine={false} tickLine={false} domain={["dataMin - 10", "dataMax + 10"]}
                label={{ value: "Regular-over SR (overs 0–14)", fill: "#a7f3d0", fontSize: 11, position: "insideBottom", offset: -8 }}
              />
              <YAxis
                type="number" dataKey="y" name="Death SR" tick={AXIS_TICK}
                axisLine={false} tickLine={false} domain={["dataMin - 10", "dataMax + 10"]}
                label={{ value: "Death SR (overs 15–19)", fill: "#a7f3d0", fontSize: 11, angle: -90, position: "insideLeft" }}
              />
              <Tooltip content={<QuadTip />} cursor={{ strokeDasharray: "3 3", stroke: COLORS.gold }} />
              <ReferenceLine
                x={MEDIAN_REG_SR} stroke={COLORS.gold} strokeDasharray="4 4"
                label={{ value: `median reg ${MEDIAN_REG_SR}`, fill: COLORS.gold, fontSize: 10, position: "insideTopRight" }}
              />
              <ReferenceLine
                y={MEDIAN_DEATH_SR} stroke={COLORS.gold} strokeDasharray="4 4"
                label={{ value: `median death ${MEDIAN_DEATH_SR}`, fill: COLORS.gold, fontSize: 10, position: "insideBottomLeft" }}
              />
              <Scatter name="Batters" data={scatterData} onClick={(d) => d?.name && setSelected(d.name)}>
                {scatterData.map((d) => (
                  <Cell
                    key={d.name}
                    fill={d.name === selected ? COLORS.gold : COLORS.lime}
                    fillOpacity={d.name === selected ? 1 : 0.5}
                    cursor="pointer"
                  />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* Per-match trend slide-over drawer */}
      {drawer && sel && selected && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
            onClick={() => setDrawer(false)}
            aria-hidden="true"
          />
          <aside className="drawer-in fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[#a3e635]/20 bg-[#041d12]/95 backdrop-blur-xl">
            <header className="flex items-center justify-between border-b border-[#a3e635]/15 px-5 py-4">
              <div>
                <h2 className="font-display text-lg font-bold text-[#f7fee7]">{selected}</h2>
                <p className="text-xs text-[#a7f3d0]/70">
                  Per-match strike rate · {sel.per_match.length} appearances
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawer(false)}
                className="rounded-lg border border-[#a3e635]/20 p-2 text-[#a7f3d0] transition-colors hover:border-[#facc15]/40 hover:text-[#facc15]"
                aria-label="Close drawer"
              >
                <X size={16} />
              </button>
            </header>
            <div className="flex-1 overflow-y-auto px-5 py-4">
              <div className="mb-4 grid grid-cols-3 gap-2">
                <StatTile label="Balls" value={sel.balls} />
                <StatTile label="Runs" value={sel.runs} tone="mint" />
                <StatTile label="SR" value={sel.strike_rate} tone="gold" />
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={sel.per_match} margin={{ top: 8, right: 12, bottom: 4, left: -14 }}>
                    <CartesianGrid stroke={GRID} />
                    <XAxis
                      dataKey="match_id" type="number" domain={["dataMin", "dataMax"]}
                      tick={AXIS_TICK} axisLine={false} tickLine={false}
                    />
                    <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} domain={["dataMin - 20", "dataMax + 20"]} />
                    <Tooltip content={<MatchTip />} cursor={{ stroke: COLORS.gold, strokeDasharray: "3 3" }} />
                    <Line
                      type="monotone" dataKey="sr" name="Match SR"
                      stroke={COLORS.lime} strokeWidth={2}
                      dot={{ r: 2.5, fill: COLORS.gold, strokeWidth: 0 }}
                      activeDot={{ r: 5, fill: COLORS.gold }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-3 text-[11px] text-[#a7f3d0]/60">
                Each point = one match appearance (any sample size). x-axis = match_id.
              </p>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}