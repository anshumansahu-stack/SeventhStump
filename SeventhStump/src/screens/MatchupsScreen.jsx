import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
} from "recharts";
import { Swords } from "lucide-react";
import { useDataBundle } from "../hooks/useDataBundle.js";
import {
  Card, Badge, StatTile, ProbabilityGauge, TypeaheadSelect,
  Skeleton, EmptyState, COLORS, AXIS_TICK, GRID,
} from "../components/SharedUI.jsx";

const INFO = {
  duel: {
    title: "Head-to-head duel",
    how: "Dismissals count only bowler-credited types (caught, bowled, lbw, caught & bowled, stumped); innings faced = distinct matches where the batter faced this bowler (super overs included).",
    read: "Dismissal rate = dismissals ÷ innings faced. Check the meeting count before trusting the rate.",
  },
  gauge: {
    title: "Next-match dismissal probability",
    how: "Hierarchical empirical-Bayes (Beta-Bernoulli) posterior: (pair dismissals + 4·p0) ÷ (pair meetings + 4), with p0 = clip(batter career rate × bowler wickets-per-meeting ÷ base, 0.05, 0.60).",
    read: "Higher = more likely bunny. Sparse history shrinks toward the prior (league base 21.9%) — read with the sample sizes.",
  },
  bunnies: {
    title: "Top bunnies",
    how: "The selected bowler's top-5 victims by dismissal rate, minimum 20 balls faced (EDA_Q2_Theory threshold).",
    read: "Gold #1 = most-dismissed batter; tooltip shows counts, meetings, balls and the model probability.",
  },
};

/* Fuzzy name resolution against the bundle's real name lists */
function fuzzy(list, q) {
  if (!q) return null;
  const ql = String(q).trim().toLowerCase();
  if (!ql) return null;
  if (list.includes(q)) return q;
  const exact = list.find((o) => o.toLowerCase() === ql);
  if (exact) return exact;
  const starts = list.find((o) => o.toLowerCase().startsWith(ql));
  if (starts) return starts;
  return list.find((o) => o.toLowerCase().includes(ql)) ?? null;
}

function BunnyTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <p className="font-semibold text-[#d9f99d]">{d.batsman}</p>
      <p className="text-[#a7f3d0]">
        Dismissal rate:{" "}
        <span className="font-mono tabular-nums font-semibold text-[#facc15]">{d.dismissal_rate}%</span>{" "}
        ({d.dismissals} in {d.meetings} meetings)
      </p>
      <p className="text-[#a7f3d0]">
        Next-match prob:{" "}
        <span className="font-mono tabular-nums font-semibold text-[#facc15]">
          {(d.next_match_dismissal_prob * 100).toFixed(1)}%
        </span>
      </p>
      <p className="text-[#a7f3d0]/70">{d.balls} balls faced · {d.runs} runs</p>
    </div>
  );
}

export default function MatchupsScreen() {
  const [params] = useSearchParams();
  const { data: mu, loading, error } = useDataBundle("matchups");
  const [bowler, setBowler] = useState(params.get("bowler") ?? "YS Chahal");
  const [batter, setBatter] = useState(params.get("batter") ?? "SK Raina");

  const bowlerOptions = useMemo(
    () => (mu ? [...new Set(mu.pairs.map((p) => p.bowler))].sort() : []),
    [mu],
  );

  /* Global batter list — used to resolve ?batter=/?q= params BEFORE the
     bowler-scoped list exists (the scoped list is empty until the bowler
     itself resolves, which silently dropped params like "Raina"). */
  const allBatsmen = useMemo(
    () => (mu ? [...new Set(mu.pairs.map((p) => p.batsman))].sort() : []),
    [mu],
  );

  const batterOptions = useMemo(() => {
    if (!mu) return [];
    const counts = new Map();
    for (const p of mu.pairs) {
      if (p.bowler === bowler) counts.set(p.batsman, (counts.get(p.batsman) ?? 0) + p.meetings);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  }, [mu, bowler]);

  /* Resolve URL params / free-form ⌘K query against real names (once bundle lands) */
  useEffect(() => {
    if (!mu) return undefined;
    const pB = params.get("bowler");
    const pR = params.get("batter");
    const q = (params.get("q") ?? "").trim();
    let b = pB;
    let t = pR;
    if ((!b || !t) && q) {
      const m = q.match(/(.+?)\s+(?:vs|versus)\s+(.+)/i);
      if (m) {
        b = b ?? m[1].trim();
        t = t ?? m[2].trim();
      } else {
        b = b ?? q;
      }
    }
    const fb = fuzzy(bowlerOptions, b);
    if (fb) setBowler(fb);
    const ft = fuzzy(allBatsmen, t);
    if (ft) setBatter(ft);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mu]);

  /* Keep the selected batter valid for the chosen bowler */
  useEffect(() => {
    if (mu && batterOptions.length > 0 && !batterOptions.includes(batter)) {
      setBatter(batterOptions[0]);
    }
  }, [mu, batterOptions, batter]);

  const pairMap = useMemo(() => {
    const m = new Map();
    if (mu) for (const p of mu.pairs) m.set(`${p.bowler}|${p.batsman}`, p);
    return m;
  }, [mu]);

  if (error) {
    return (
      <Card title="Dataset unavailable">
        <p className="text-sm text-[#a7f3d0]/80">
          Could not load matchups.json ({error}). Run{" "}
          <code className="font-mono text-[#facc15]">backend/precompute.py</code>.
        </p>
      </Card>
    );
  }
  if (loading || !mu) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-16" />
        <p className="text-xs text-[#a7f3d0]/60">
          Fetching matchups.json (6 MB — loaded lazily, only on this route)…
        </p>
        <Skeleton className="h-72" />
      </div>
    );
  }

  const pair = pairMap.get(`${bowler}|${batter}`);
  const bunnyList = (mu.bunnies[bowler] ?? [])
    .slice()
    .sort((a, b) => b.dismissal_rate - a.dismissal_rate);
  const mdl = mu.model;
  const lrd = mdl.lr_diagnostics ?? {};
  const basePct = ((mdl.base_rates?.meeting_dismissal ?? 0) * 100).toFixed(1);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-display text-2xl font-extrabold text-[#f7fee7]">
            <Swords size={22} className="text-[#facc15]" />
            Bowler vs Batter Matchup Engine
          </h1>
          <p className="mt-1 text-sm text-[#a7f3d0]/75">
            {mu.pairs.length.toLocaleString()} recorded pairs · Q2 head-to-head + next-match dismissal model
          </p>
        </div>
        <details className="group rounded-xl border border-[#a3e635]/20 bg-[#041d12]/60 px-3 py-2 text-xs">
          <summary className="cursor-pointer list-none font-semibold text-[#a3e635]">
            {mdl.type} <span className="text-[#a7f3d0]/60">· LR diag AUC {lrd.test_auc}</span>
          </summary>
          <div className="mt-2 flex max-w-sm flex-col gap-1.5 text-[#a7f3d0]/85">
            <p><span className="text-[#d9f99d]">Shipped prob:</span>{" "}
              <code className="font-mono text-[11px] text-[#facc15]">{mdl.shipped_probability}</code></p>
            <p><span className="text-[#d9f99d]">Prior p0:</span> {mdl.prior_p0}</p>
            <p><span className="text-[#d9f99d]">LR backend:</span> {lrd.backend}</p>
            <p><span className="text-[#d9f99d]">LR test:</span> log-loss {lrd.test_log_loss} vs base {lrd.base_rate_log_loss} ·
              Brier {lrd.test_brier} · AUC {lrd.test_auc}</p>
            <p className="text-[11px] italic text-[#a7f3d0]/60">{lrd.conclusion}</p>
          </div>
        </details>
      </header>

      <Card>
        <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_auto_1fr]">
          <TypeaheadSelect
            label="Step 1 · Select bowler"
            options={bowlerOptions}
            value={bowler}
            onChange={setBowler}
            placeholder="Search bowler…"
          />
          <div className="hidden justify-center pb-2 md:flex">
            <Badge variant="gold">VS</Badge>
          </div>
          <TypeaheadSelect
            label="Step 2 · Select faced batter"
            options={batterOptions}
            value={batter}
            onChange={setBatter}
            placeholder={`Batters faced by ${bowler}…`}
          />
        </div>
      </Card>

      {pair ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <Card title={`${bowler} vs ${batter}`} subtitle="Career head-to-head (Q2 conventions)" info={INFO.duel}>
            <div className="grid grid-cols-3 gap-3">
              <StatTile label="Dismissals" value={pair.dismissals} tone="lime" />
              <StatTile label="Innings faced" value={pair.meetings} tone="mint" />
              <StatTile label="Dismissal rate" value={pair.dismissal_rate} unit="%" tone="gold" />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <StatTile label="Balls faced" value={pair.balls} hint="incl. wides" />
              <StatTile label="Runs off bat" value={pair.runs} />
            </div>
            {pair.dismissal_rate >= 50 && pair.meetings >= 4 && (
              <p className="mt-3">
                <Badge variant="amber">High-risk matchup · {pair.meetings} meetings ≥ 4</Badge>
              </p>
            )}
          </Card>

          <Card title="Next-match dismissal probability" subtitle="Hierarchical empirical Bayes posterior" info={INFO.gauge}>
            <div className="flex flex-col items-center gap-2">
              <ProbabilityGauge
                value={pair.next_match_dismissal_prob}
                label="dismissal probability"
                sublabel={`EB posterior · prior p0 = ${pair.eb_prior_p0} · league base ${basePct}%`}
              />
              <p className="text-center text-[11px] text-[#a7f3d0]/60">
                Sparse H2H history is shrunk toward the batter×bowler prior — read it
                alongside the dismissal-rate sample size above.
              </p>
            </div>
          </Card>

          <Card
            title={`Top bunnies · ${bowler}`}
            subtitle="Ranked by dismissal rate (min 20 balls faced)"
            info={INFO.bunnies}
            right={<Badge variant="gold">{bunnyList.length} listed</Badge>}
          >
            {bunnyList.length === 0 ? (
              <EmptyState title="No qualified bunnies" hint="No batter has faced 20+ balls off this bowler yet." />
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart layout="vertical" data={bunnyList} margin={{ top: 4, right: 24, bottom: 4, left: 8 }}>
                    <CartesianGrid stroke={GRID} horizontal={false} />
                    <XAxis type="number" tick={AXIS_TICK} axisLine={false} tickLine={false} unit="%" domain={[0, 100]} />
                    <YAxis type="category" dataKey="batsman" tick={AXIS_TICK} axisLine={false} tickLine={false} width={110} />
                    <Tooltip content={<BunnyTooltip />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
                    <Bar dataKey="dismissal_rate" name="Dismissal rate" radius={[0, 6, 6, 0]}>
                      {bunnyList.map((b, i) => (
                        <Cell key={b.batsman} fill={i === 0 ? COLORS.gold : COLORS.lime} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>
        </div>
      ) : (
        <Card>
          <EmptyState
            title={`No recorded meetings between ${bowler} and ${batter}`}
            hint="Pick a batter from this bowler's faced list — Step 2 options are scoped to the selected bowler."
          />
        </Card>
      )}
    </div>
  );
}