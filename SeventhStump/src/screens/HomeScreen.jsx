import { useNavigate } from "react-router-dom";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, Cell, ReferenceLine,
} from "recharts";
import { Database, CircleDot, Skull, Gauge, ArrowRight } from "lucide-react";
import { useDataBundle } from "../hooks/useDataBundle.js";
import { Card, Badge, CustomTooltip, ChartInfoButton, Skeleton, COLORS, AXIS_TICK, GRID } from "../components/SharedUI.jsx";

const QUICK_ASKS = [
  { label: "Best strike rate?", to: "/players", params: { q: "strike rate" } },
  { label: "Most economical bowler?", to: "/players", params: { q: "economy" } },
  { label: "Chahal vs Raina", to: "/matchups", params: { bowler: "YS Chahal", batter: "SK Raina" } },
  { label: "Wankhede bias", to: "/venues", params: { q: "Wankhede" } },
  { label: "Powerplay inflection", to: "/dynamics", params: {} },
  { label: "Blowouts 2026", to: "/dynamics", params: { q: "2026" } },
  { label: "Death finishers", to: "/players", params: { phase: "Death" } },
  { label: "Toss stats", to: "/venues", params: { q: "toss" } },
];

const ERA_COLORS = [COLORS.lime, COLORS.mint, COLORS.gold];

const INFO = {
  kpiMatches: {
    title: "Total matches",
    how: "Every IPL match in the verified 2007/08–2026 dataset (1,044 Cricbuzz-indexed + 199 Cricsheet-synthesized rows), counted from matches_cleaned.csv after the 1:1 deliveries crosswalk.",
    read: "The denominator behind every rate on this site.",
  },
  kpiDeliveries: {
    title: "Total deliveries",
    how: "Ball-by-ball rows across all matches (deliveries_cleaned.csv); every strike rate, economy and head-to-head figure derives from these.",
    read: "Larger samples make the small-sample stats elsewhere more trustworthy.",
  },
  kpiBlowout: {
    title: "Blowout rate",
    how: "Share of decided matches won by 40+ runs OR 6+ wickets (Q5b thresholds), computed on the 1,234 matches with a recorded result.",
    read: "Nearly half the league is one-sided — modern IPL scoring is accelerating.",
  },
  kpiDeath: {
    title: "Median death SR",
    how: "Median career strike rate in overs 16–20 among batters with ≥120 legal death balls; strict-Q1 extras-purified (wides/no-balls/byes/leg-byes excluded).",
    read: "Half of qualified batters score faster than 165.76 in the death.",
  },
  topBat: {
    title: "Top batting strike rates",
    how: "Runs off the bat per 100 legal balls (strict-Q1: wides, no-balls, byes, leg-byes and penalties excluded), minimum 120 balls faced.",
    read: "Short-innings debutants can top this list — always check balls faced.",
  },
  topBowl: {
    title: "Top bowling economies",
    how: "Runs conceded per over (Q1b: byes and leg-byes excluded), minimum 120 balls bowled.",
    read: "Lower is better — sub-6.5 is elite T20 economy.",
  },
  era: {
    title: "Toss era snapshot",
    how: "Chasing win % per era (season start-year): wins by the side batting second ÷ decided matches. Gold dashed line = overall 54.46%.",
    read: "Chasing peaked 2015–19 (56.6%) and regressed after the UAE-neutral 2020/21 seasons.",
  },
};

function KpiCard({ icon: Icon, label, value, unit, hint, info }) {
  return (
    <Card className="flex items-center gap-4">
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#a3e635]/20 bg-[#a3e635]/8">
        <Icon size={22} className="text-[#a3e635]" />
      </div>
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wider text-[#a7f3d0]/70">{label}</p>
        <p className="font-mono tabular-nums text-2xl font-bold text-[#f7fee7]">
          {value}
          {unit && <span className="ml-0.5 text-sm font-medium text-[#a3e635]">{unit}</span>}
        </p>
        {hint && <p className="truncate text-[11px] text-[#a7f3d0]/60">{hint}</p>}
      </div>
      {info && (
        <span className="ml-auto self-start">
          <ChartInfoButton {...info} />
        </span>
      )}
    </Card>
  );
}

function TopFive({ title, subtitle, info, rows, valueKey, unit, scale, tone }) {
  const max = Math.max(...rows.map((r) => r[valueKey]));
  return (
    <Card title={title} subtitle={subtitle} info={info}>
      <ul className="flex flex-col gap-2.5">
        {rows.map((r, i) => {
          const name = r.batsman ?? r.bowler;
          const val = r[valueKey];
          const width = Math.max(4, Math.min(100, (scale(val) / scale(max)) * 100));
          return (
            <li key={name} className="flex items-center gap-3">
              <span className="w-5 shrink-0 text-right font-mono text-xs text-[#a7f3d0]/60">{i + 1}</span>
              <span className="w-32 shrink-0 truncate text-sm text-[#d9f99d]">{name}</span>
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#041d12]/70">
                <div className="h-full rounded-full" style={{ width: `${width}%`, background: tone }} />
              </div>
              <span className="w-16 shrink-0 text-right font-mono tabular-nums text-sm font-semibold text-[#facc15]">
                {val.toFixed(2)}
                <span className="ml-0.5 text-[10px] text-[#a7f3d0]/60">{unit}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export default function HomeScreen() {
  const navigate = useNavigate();
  const { data: ov, loading: ovLoading, error: ovError } = useDataBundle("overview");
  const { data: tv, loading: tvLoading } = useDataBundle("toss_venue");

  if (ovError) {
    return (
      <Card title="Dataset unavailable">
        <p className="text-sm text-[#a7f3d0]/80">
          Could not load overview.json ({ovError}). Run{" "}
          <code className="font-mono text-[#facc15]">backend/precompute.py</code> in seventhstump_venv.
        </p>
      </Card>
    );
  }
  if (ovLoading || tvLoading || !ov || !tv) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
        <Skeleton className="h-64 xl:col-span-2" />
        <Skeleton className="h-64 xl:col-span-2" />
        <Skeleton className="h-64 xl:col-span-2" />
      </div>
    );
  }

  const k = ov.kpi;
  const eraData = tv.era_shifts.map((e) => ({ era: e.era, chase: e.chase_win_pct }));

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="font-display text-2xl font-extrabold text-[#f7fee7]">
          Nineteen seasons of IPL intelligence<span className="text-[#a3e635]">.</span>
        </h1>
        <p className="mt-1 text-sm text-[#a7f3d0]/75">
          {k.matches.toLocaleString()} matches · {k.deliveries.toLocaleString()} deliveries ·{" "}
          {k.teams} franchises · {k.venues} venues · {k.batsmen.toLocaleString()} batters ·{" "}
          {k.bowlers.toLocaleString()} bowlers
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard icon={Database} label="Matches" value={k.matches.toLocaleString()} hint={k.seasons} info={INFO.kpiMatches} />
        <KpiCard icon={CircleDot} label="Deliveries" value={k.deliveries.toLocaleString()} hint="ball-by-ball" info={INFO.kpiDeliveries} />
        <KpiCard icon={Skull} label="Blowout rate" value={k.blowout_rate_pct} unit="%" hint="40+ runs or 6+ wickets" info={INFO.kpiBlowout} />
        <KpiCard icon={Gauge} label="Median death SR" value={k.median_death_sr} hint="≥120 death balls" info={INFO.kpiDeath} />
      </div>

      <Card title="Quick tactical prompts" subtitle="One-click questions — routed like the ⌘K intent engine">
        <div className="flex flex-wrap gap-2">
          {QUICK_ASKS.map((qa) => (
            <button
              key={qa.label}
              type="button"
              onClick={() => {
                const sp = new URLSearchParams(Object.entries(qa.params).filter(([, v]) => v));
                const s = sp.toString();
                navigate({ pathname: qa.to, search: s ? `?${s}` : "" });
              }}
              className="group flex items-center gap-1.5 rounded-full border border-[#a3e635]/20 bg-[#041d12]/60 px-3.5 py-1.5 text-xs font-medium text-[#d9f99d] transition-colors hover:border-[#facc15]/40 hover:text-[#facc15]"
            >
              {qa.label}
              <ArrowRight size={12} className="text-[#a3e635]/50 transition-transform group-hover:translate-x-0.5 group-hover:text-[#facc15]" />
            </button>
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <TopFive
          title="Top 5 batting strike rates"
          subtitle="Strict-Q1 extras-purified · ≥120 balls"
          info={INFO.topBat}
          rows={ov.top5_batters}
          valueKey="strike_rate"
          unit="SR"
          scale={(v) => v}
          tone={COLORS.lime}
        />
        <TopFive
          title="Top 5 bowling economies"
          subtitle="Q1b filter (byes/legbyes dropped) · ≥120 balls"
          info={INFO.topBowl}
          rows={ov.top5_bowlers}
          valueKey="economy"
          unit="eco"
          scale={(v) => 10 - v}
          tone={COLORS.mint}
        />
        <Card
          title="Toss era snapshot"
          subtitle={`Chasing win % by era · overall ${tv.overall.chase_win_pct}%`}
          info={INFO.era}
        >
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={eraData} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="era" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} domain={[40, 65]} unit="%" />
                <Tooltip content={<CustomTooltip unit="%" />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
                <ReferenceLine
                  y={tv.overall.chase_win_pct}
                  stroke={COLORS.gold}
                  strokeDasharray="4 4"
                  label={{ value: "overall", fill: COLORS.gold, fontSize: 10, position: "insideTopRight" }}
                />
                <Bar dataKey="chase" name="Chase win %" radius={[6, 6, 0, 0]}>
                  {eraData.map((_, i) => (
                    <Cell key={i} fill={ERA_COLORS[i % ERA_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] text-[#a7f3d0]/60">
            Chasing peaked mid-decade (2015–19) and regressed after the UAE-neutral seasons.
          </p>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="lime">Sora · Inter · JetBrains Mono</Badge>
        <Badge variant="neutral">Bundles lazy-loaded per route via useDataBundle</Badge>
      </div>
    </div>
  );
}