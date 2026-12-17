import { useMemo, useState } from "react";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
} from "recharts";
import { Radio, CloudRain, History, ChevronLeft, ChevronRight } from "lucide-react";
import { useDataBundle } from "../hooks/useDataBundle.js";
import {
  Card, Badge, SegmentedControl, TypeaheadSelect, StatTile, ProbabilityGauge,
  Skeleton, COLORS, AXIS_TICK, GRID,
} from "../components/SharedUI.jsx";

const MODES = [
  { value: "live", label: "Live State", icon: Radio },
  { value: "off", label: "Off-Match / Rain", icon: CloudRain },
  { value: "replay", label: "Historical Replay", icon: History },
];

const REPLAY_STEPS = ["1st-inn powerplay", "Revised target", "2nd-inn PP wickets", "Result"];

const INFO = {
  wp: {
    title: "Win probability",
    how: "Phase 2 shows the historical final outcome in Replay mode (winner bar). The live trajectory arrives with Phase 3 /api/live polling.",
    read: "In Live state the bar is a standby placeholder until the API lands.",
  },
  duel: {
    title: "Active crease duel",
    how: "H2H trio + empirical-Bayes next-match dismissal probability for the selected bowler/batter (auto-detection of the live crease arrives with Phase 3).",
    read: "Read the probability alongside meetings/balls — sparse history shrinks toward the prior.",
  },
  pp: {
    title: "Powerplay pace gauge",
    how: "The match's 1st-innings PP SR placed on the historical Q4 inflection curve; the gold bar is the bin it falls in, labelled with that bin's historical win %.",
    read: "Compare the pace against where aggression historically pays (150+ SR → 64.6% win).",
  },
  offmatch: {
    title: "Next-fixture tactical preview",
    how: "Venue chasing bias, chase/bat-first win shares and match counts from the verified toss_venue bundle.",
    read: "Use it to pre-plan toss decisions; venues with <10 matches are flagged small-sample.",
  },
  replay: {
    title: "Historical replay scrubber",
    how: "Step-through of a D/L match narrative: 1st-innings PP → revised target → 2nd-innings PP wickets → result. Every number comes from the verified bundles (D/L sample, n=23).",
    read: "Phase 3 unlocks ball-by-ball replay for all 1,243 matches.",
  },
  radar: {
    title: "DLS & blowout radar",
    how: "Recent D/L matches (target, winner) plus the franchises most prone to blowouts (won/conceded counts, combined margin).",
    read: "League blowout rate is 47.4% — Phase 3 will flag live matches trending toward 40+ runs or 6+ wickets.",
  },
};

function Standby({ label }) {
  return (
    <div className="standby-pulse flex h-full min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#a3e635]/25">
      <Radio size={18} className="text-[#a3e635]" />
      <p className="text-xs text-[#a7f3d0]/70">{label}</p>
    </div>
  );
}

export default function LiveScreen() {
  const [mode, setMode] = useState("live");
  const [replayIdx, setReplayIdx] = useState(0);
  const [step, setStep] = useState(0);
  const [venue, setVenue] = useState("Wankhede Stadium");
  const [duelBowler, setDuelBowler] = useState("YS Chahal");
  const [duelBatter, setDuelBatter] = useState("SK Raina");

  const { data: tv, loading: tvL } = useDataBundle("toss_venue");
  const { data: dy, loading: dyL } = useDataBundle("dynamics");
  const { data: mu, loading: muL } = useDataBundle("matchups");

  const venueNames = useMemo(() => (tv ? tv.q3b_venues.map((v) => v.venue) : []), [tv]);
  const venueRow = tv?.q3b_venues.find((v) => v.venue === venue);

  const dlMatches = dy?.q5_dl.matches ?? [];
  const replayOptions = useMemo(
    () => dlMatches.map((m) => `${m.season} · ${m.venue} · #${m.id}`),
    [dy],
  );
  const replay = dlMatches[Math.min(replayIdx, Math.max(dlMatches.length - 1, 0))] ?? null;

  const ppBin = replay
    ? replay.inn1_pp_sr < 100 ? "<100"
      : replay.inn1_pp_sr < 125 ? "100-125"
        : replay.inn1_pp_sr < 150 ? "125-150" : "150+"
    : null;
  const binRow = dy && ppBin ? dy.q4_powerplay.sr_bins.find((b) => b.bin === ppBin) : null;

  const bowlerOptions = useMemo(
    () => (mu ? [...new Set(mu.pairs.map((p) => p.bowler))].sort() : []),
    [mu],
  );
  const batterOptions = useMemo(
    () => (mu ? [...new Set(mu.pairs.filter((p) => p.bowler === duelBowler).map((p) => p.batsman))] : []),
    [mu, duelBowler],
  );
  const validBatter = batterOptions.includes(duelBatter) ? duelBatter : batterOptions[0] ?? duelBatter;

  const pairMap = useMemo(() => {
    const m = new Map();
    if (mu) for (const p of mu.pairs) m.set(`${p.bowler}|${p.batsman}`, p);
    return m;
  }, [mu]);
  const pair = pairMap.get(`${duelBowler}|${validBatter}`);

  const dominanceTop = dy ? dy.q5b_blowouts.franchise_dominance.slice(0, 5) : [];
  const recentDL = dlMatches.slice(-6).reverse();

  const banner =
    mode === "live"
      ? <Badge variant="amber">Live feed requires Phase 3 /api/live — widgets run in standby or on manual context</Badge>
      : mode === "off"
        ? <Badge variant="mint">Tactical preview — venue bias + projected duel from verified bundles</Badge>
        : <Badge variant="lime">Replay context — D/L sample ({dlMatches.length} matches); Phase 3 unlocks all 1,243</Badge>;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-display text-2xl font-extrabold text-[#f7fee7]">
            <Radio size={22} className="text-[#facc15]" />
            Live Match Command Center
          </h1>
          <p className="mt-1 text-sm text-[#a7f3d0]/75">Three-state graceful switcher — live standby, off-match preview, historical replay</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <SegmentedControl options={MODES} value={mode} onChange={setMode} />
          {banner}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* Win probability */}
        <Card title="Win probability" subtitle={mode === "replay" ? "Historical final outcome (not a live trajectory)" : "Live trajectory"} info={INFO.wp}>
          {mode === "replay" && replay ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-[#d9f99d]">
                <span className="font-mono font-bold text-[#facc15]">{replay.winner}</span> defeated{" "}
                <span className="font-mono text-[#a7f3d0]">{replay.bat_first}</span>
              </p>
              <div className="h-8 overflow-hidden rounded-full border border-[#a3e635]/20 bg-[#041d12]/60">
                <div className="flex h-full items-center bg-[#34d399]/70 pl-3" style={{ width: "100%" }}>
                  <span className="truncate text-[11px] font-bold text-[#052e16]">{replay.winner}</span>
                </div>
              </div>
              <p className="text-[11px] text-[#a7f3d0]/60">
                {replay.season} · {replay.venue} · D/L match #{replay.id}
              </p>
            </div>
          ) : (
            <div className="h-40"><Standby label="Win-probability bar goes live with Phase 3 polling" /></div>
          )}
        </Card>

        {/* Active crease duel */}
        <Card
          title="Active Crease Duel"
          subtitle={mode === "live" ? "Auto-detection arrives with Phase 3 — select the crease manually" : "Projected duel from verified H2H data"}
          info={INFO.duel}
        >
          {muL || !mu ? (
            <Skeleton className="h-72" />
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <TypeaheadSelect label="Bowler" options={bowlerOptions} value={duelBowler} onChange={setDuelBowler} placeholder="Bowler…" />
                <TypeaheadSelect label="Batter" options={batterOptions} value={validBatter} onChange={setDuelBatter} placeholder="Batter…" />
              </div>
              {pair ? (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <StatTile label="Dismissals" value={pair.dismissals} />
                    <StatTile label="Meetings" value={pair.meetings} tone="mint" />
                    <StatTile label="Rate" value={pair.dismissal_rate} unit="%" tone="gold" />
                  </div>
                  <ProbabilityGauge
                    value={pair.next_match_dismissal_prob}
                    label="next-match dismissal"
                    sublabel={`EB posterior · prior p0 = ${pair.eb_prior_p0}`}
                  />
                </>
              ) : (
                <p className="text-xs text-[#a7f3d0]/60">No recorded meetings for this pair.</p>
              )}
            </div>
          )}
        </Card>

        {/* PP pace gauge */}
        <Card title="Powerplay pace gauge" subtitle="Live PP SR mapped onto the historical Q4 inflection curve" info={INFO.pp}>
          {mode === "replay" && replay && dy ? (
            <div className="flex flex-col gap-2">
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dy.q4_powerplay.sr_bins} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="bin" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                    <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} unit="%" domain={[0, 80]} />
                    <Tooltip content={<BinTip />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
                    <Bar dataKey="win_pct" name="Historical win %" radius={[6, 6, 0, 0]}>
                      {dy.q4_powerplay.sr_bins.map((b, i) => (
                        <Cell key={i} fill={b.bin === ppBin ? COLORS.gold : "rgba(163,230,53,0.45)"} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="text-[11px] text-[#a7f3d0]/70">
                This match's 1st-innings PP SR <span className="font-mono font-bold text-[#facc15]">{replay.inn1_pp_sr}</span>{" "}
                sits in the <span className="font-mono text-[#d9f99d]">{ppBin}</span> bin
                {binRow ? <> ({binRow.win_pct}% historical win)</> : null}.
              </p>
            </div>
          ) : (
            <div className="h-48"><Standby label="Live pace gauge arrives with Phase 3" /></div>
          )}
        </Card>
      </div>

      {/* Off-match venue tactical preview */}
      {mode === "off" && (
        <Card title="Next-fixture tactical preview" subtitle="Venue bias + era context from verified bundles" info={INFO.offmatch}>
          {tvL || !tv ? (
            <Skeleton className="h-40" />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_2fr]">
              <TypeaheadSelect label="Venue" options={venueNames} value={venue} onChange={setVenue} placeholder="Search venue…" />
              {venueRow && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatTile label="Matches" value={venueRow.matches} />
                  <StatTile label="Chasing bias" value={`${venueRow.chasing_bias > 0 ? "+" : ""}${venueRow.chasing_bias}`} unit="pp" tone="gold" />
                  <StatTile label="Chase win %" value={venueRow.chase_win_pct} tone="lime" />
                  <StatTile label="Bat-first win %" value={venueRow.bat_first_win_pct} tone="mint" />
                  {venueRow.small_sample && (
                    <Badge variant="amber" className="col-span-2 justify-self-start sm:col-span-4">
                      Small sample (&lt;10 matches) — interpret with caution
                    </Badge>
                  )}
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {/* Replay scrubber */}
      {mode === "replay" && (
        <Card
          title="Historical replay scrubber"
          subtitle="Step through a D/L match narrative — every number comes from the verified bundles"
          info={INFO.replay}
        >
          {dyL || !dy ? (
            <Skeleton className="h-48" />
          ) : replay ? (
            <div className="flex flex-col gap-4">
              <TypeaheadSelect
                label="Match (D/L sample)"
                options={replayOptions}
                value={replayOptions[Math.min(replayIdx, replayOptions.length - 1)]}
                onChange={(opt) => {
                  setReplayIdx(replayOptions.indexOf(opt));
                  setStep(0);
                }}
              />
              <div className="flex items-center gap-2">
                <button
                  type="button" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}
                  className="rounded-lg border border-[#a3e635]/20 p-2 text-[#a7f3d0] transition-colors hover:border-[#facc15]/40 hover:text-[#facc15] disabled:opacity-30"
                  aria-label="Previous step"
                >
                  <ChevronLeft size={14} />
                </button>
                <div className="flex flex-1 gap-1">
                  {REPLAY_STEPS.map((label, i) => (
                    <button
                      key={label} type="button" onClick={() => setStep(i)}
                      className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                        i === step
                          ? "border-[#facc15]/40 bg-[#facc15]/12 text-[#facc15]"
                          : i < step
                            ? "border-[#a3e635]/25 text-[#a3e635]"
                            : "border-[#a3e635]/12 text-[#a7f3d0]/50"
                      }`}
                    >
                      {i + 1}. {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setStep((s) => Math.min(REPLAY_STEPS.length - 1, s + 1))}
                  disabled={step === REPLAY_STEPS.length - 1}
                  className="rounded-lg border border-[#a3e635]/20 p-2 text-[#a7f3d0] transition-colors hover:border-[#facc15]/40 hover:text-[#facc15] disabled:opacity-30"
                  aria-label="Next step"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {step === 0 && (
                  <>
                    <StatTile label="1st-inn PP SR" value={replay.inn1_pp_sr} tone="gold" />
                    <StatTile label="PP balls" value={replay.inn1_pp_balls} />
                    <StatTile label="Bat-first side" value={replay.bat_first.split(" ").slice(-1)[0]} hint={replay.bat_first} tone="mint" />
                    <StatTile label="PP outcome" value={replay.inn1_team_pp_won ? "held on" : "collapsed"} tone="lime" />
                  </>
                )}
                {step === 1 && (
                  <>
                    <StatTile label="Revised target" value={replay.target_runs ?? "—"} unit=" runs" tone="gold" />
                    <StatTile label="Target overs" value={replay.target_overs ?? "—"} tone="lime" />
                    <StatTile label="Method" value="D/L" hint="reduced resources" tone="mint" />
                    <StatTile label="Season" value={replay.season} />
                  </>
                )}
                {step === 2 && (
                  <>
                    <StatTile label="2nd-inn PP wkts" value={replay.inn2_pp_wkts} tone="gold" />
                    <StatTile label="PP balls" value={replay.inn2_pp_balls} />
                    <StatTile
                      label="Chase pressure"
                      value={replay.inn2_pp_wkts === 0 ? "none" : replay.inn2_pp_wkts >= 3 ? "severe" : "building"}
                      hint="0 wkts → 80% chase win" tone="lime"
                    />
                    <StatTile label="Venue" value={replay.venue.split(" ")[0]} hint={replay.venue} tone="mint" />
                  </>
                )}
                {step === 3 && (
                  <>
                    <StatTile label="Winner" value={replay.winner.split(" ").slice(-1)[0]} hint={replay.winner} tone="gold" />
                    <StatTile label="Bat-first won?" value={replay.inn1_team_pp_won ? "Yes" : "No"} tone="lime" />
                    <StatTile label="Match" value={`#${replay.id}`} hint={replay.season} />
                    <StatTile label="Venue" value={replay.venue.split(" ")[0]} hint={replay.venue} tone="mint" />
                  </>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-[#a7f3d0]/70">No D/L matches in the bundle.</p>
          )}
        </Card>
      )}

      {/* DLS & blowout radar */}
      <Card title="DLS & blowout radar" subtitle="Recent D/L matches + most blowout-prone franchises" info={INFO.radar}>
        {dyL || !dy ? (
          <Skeleton className="h-56" />
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ul className="flex flex-col gap-2">
              {recentDL.map((m) => (
                <li
                  key={m.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#a3e635]/12 bg-[#041d12]/50 px-3 py-2 text-xs"
                >
                  <span className="font-mono text-[#a7f3d0]/70">#{m.id}</span>
                  <span className="min-w-0 flex-1 truncate text-[#d9f99d]">{m.season} · {m.venue}</span>
                  <span className="font-mono tabular-nums text-[#facc15]">{m.target_runs ?? "—"} runs</span>
                  <span className="max-w-28 truncate text-[#a7f3d0]/80">{m.winner}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-col gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#a7f3d0]/70">
                Blowout-prone franchises
              </p>
              {dominanceTop.map((t) => (
                <div
                  key={t.team}
                  className="flex items-center justify-between rounded-xl border border-[#a3e635]/12 bg-[#041d12]/50 px-3 py-2 text-xs"
                >
                  <span className="text-[#d9f99d]">{t.team}</span>
                  <span className="font-mono tabular-nums text-[#a7f3d0]">
                    <span className="text-[#a3e635]">{t.won} won</span> · <span className="text-[#34d399]">{t.conceded} conceded</span>
                  </span>
                </div>
              ))}
              <p className="mt-1 text-[11px] text-[#a7f3d0]/60">
                League blowout rate {dy.q5b_blowouts.overall_pct}% — Phase 3 will flag live matches
                trending toward 40+ runs or 6+ wickets.
              </p>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function BinTip({ active, payload, label }) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <p className="font-semibold text-[#d9f99d]">SR bin {label} · {d.innings} innings</p>
      <p className="text-[#a7f3d0]">
        Win %: <span className="font-mono tabular-nums font-semibold text-[#facc15]">{d.win_pct}%</span>
      </p>
    </div>
  );
}