import { useEffect, useMemo, useState } from "react";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
  LineChart, Line, ReferenceLine,
} from "recharts";
import { Radio, CloudRain, History, ChevronLeft, ChevronRight } from "lucide-react";
import { useDataBundle } from "../hooks/useDataBundle.js";
import { apiFetch } from "../hooks/useApi.js";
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
    how: "Live mode renders the live score share from the /api/live scorecard. With no active match it shows the pre-match venue win split (bat-first vs chase win %) from enrichment.venueBias. Replay mode shows the historical final outcome.",
    read: "Offline, the venue split falls back to the local toss_venue bundle (most-matched venue).",
  },
  duel: {
    title: "Active crease duel",
    how: "H2H trio + empirical-Bayes next-match dismissal probability for the selected bowler/batter. Seeded from the /api/live enrichment.topMatchup key matchup when available; manual selection always overrides.",
    read: "Read the probability alongside meetings/balls — sparse history shrinks toward the prior.",
  },
  pp: {
    title: "Powerplay pace gauge",
    how: "Q4 inflection benchmark: historical win % by powerplay SR bin (125–150 break-even, 150+ inflection). In Replay mode the selected match's 1st-innings PP SR is placed on the curve with its bin highlighted in gold.",
    read: "Aggression pays above ~150 SR (gold bar); compare live pace against the 50% break-even line.",
  },
  offmatch: {
    title: "Next-fixture tactical preview",
    how: "Venue chasing bias, chase/bat-first win shares and match counts from the verified toss_venue bundle.",
    read: "Use it to pre-plan toss decisions; venues with <10 matches are flagged small-sample.",
  },
  replay: {
    title: "Historical replay scrubber",
    how: "Step-through of a D/L match narrative: 1st-innings PP → revised target → 2nd-innings PP wickets → result. Every number comes from the verified bundles (D/L sample, n=23).",
    read: "The server replay adds all 1,243 historical matches when the API is online.",
  },
  radar: {
    title: "DLS & blowout radar",
    how: "Recent D/L matches (target, winner) plus the franchises most prone to blowouts (won/conceded counts, combined margin).",
    read: "League blowout rate is 47.4% — watch for matches trending toward 40+ runs or 6+ wickets.",
  },
  apiPreview: {
    title: "Server fixture preview",
    how: "Live from GET /api/live: CricketData.org when CRICKET_API_KEY is set (60s cache window), otherwise a bundle-enriched preview of the dataset's latest fixture — venue bias from toss_venue.json, crease H2H from matchups.json, Q4 inflection.",
    read: "The amber 'API offline' badge means the Express server isn't running — local bundles still drive every widget.",
  },
  apiReplay: {
    title: "Server replay",
    how: "GET /api/replay/:matchId streams over-by-over frames indexed from deliveries_cleaned.csv, with a heuristic win-probability overlay (projected-score sigmoid vs league avg / venue-bias-adjusted chase par).",
    read: "Gold chips mark powerplay SR triggers (125 break-even, 150 inflection). Falls back to the local D/L scrubber when offline.",
  },
};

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

  /* ── Phase 3 API layer (graceful offline fallback everywhere) ── */
  const [apiOnline, setApiOnline] = useState(false);
  const [liveData, setLiveData] = useState(null);
  const [serverMatches, setServerMatches] = useState([]);
  const [serverReplayId, setServerReplayId] = useState(null);
  const [serverReplay, setServerReplay] = useState(null);
  const [serverReplayError, setServerReplayError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/live")
      .then((d) => {
        if (cancelled) return;
        setLiveData(d);
        setApiOnline(true);
      })
      .catch(() => {
        if (!cancelled) setApiOnline(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (mode !== "replay" || !apiOnline || serverMatches.length > 0) return;
    apiFetch("/api/replay/matches?limit=400")
      .then((d) => {
        setServerMatches(d.matches ?? []);
        const def = (d.matches ?? []).find((m) => m.id === d.defaultMatchId);
        if (def) setServerReplayId(def.id);
      })
      .catch(() => setServerMatches([]));
  }, [mode, apiOnline, serverMatches.length]);

  useEffect(() => {
    if (mode !== "replay" || !apiOnline || serverReplayId == null) return undefined;
    let cancelled = false;
    setServerReplay(null);
    setServerReplayError(null);
    apiFetch(`/api/replay/${serverReplayId}`)
      .then((d) => { if (!cancelled) setServerReplay(d); })
      .catch((e) => { if (!cancelled) setServerReplayError(String(e?.message ?? e)); });
    return () => { cancelled = true; };
  }, [mode, apiOnline, serverReplayId]);

  const optionFor = (m) => `${m.season} · ${m.venue} · ${m.team1} v ${m.team2} (#${m.id})`;
  const serverOptions = useMemo(() => serverMatches.map(optionFor), [serverMatches]);
  const serverOptionValue = useMemo(() => {
    const m = serverMatches.find((x) => x.id === serverReplayId);
    return m ? optionFor(m) : null;
  }, [serverMatches, serverReplayId]);
  const pickServerMatch = (opt) => {
    const id = Number(String(opt).match(/#(\d+)$/)?.[1]);
    if (id) setServerReplayId(id);
  };

  /* ── /api/live hydration for the top three cards ── */
  const topMatchup = liveData?.enrichment?.topMatchup ?? null;
  const venueBias = liveData?.enrichment?.venueBias ?? null;
  /* Offline fallback: the most-matched venue from the local toss_venue bundle. */
  const featuredVenue = venueBias ?? (tv?.q3b_venues?.length ? tv.q3b_venues[0] : null);
  const ppBins = liveData?.enrichment?.q4?.bins ?? dy?.q4_powerplay?.sr_bins ?? [];
  const breakBin = ppBins.find((b) => b.bin === "125-150") ?? null;
  const topBin = liveData?.enrichment?.q4?.topBin
    ?? (ppBins.length ? ppBins[ppBins.length - 1] : null);

  const liveScore = useMemo(() => {
    const sc = liveData?.scorecard;
    if (!sc || !Array.isArray(sc.score)) return null;
    const entries = sc.score
      .map((s) => ({
        inning: s?.inning ?? null,
        overs: s?.overs ?? null,
        runs: Number(s?.runs ?? 0),
        wickets: s?.wickets ?? null,
      }))
      .filter((s) => Number.isFinite(s.runs));
    return entries.length ? { entries, name: sc.name ?? null, venue: sc.venue ?? null } : null;
  }, [liveData]);

  /* Seed the crease duel from the API's key matchup (manual picks always override) */
  useEffect(() => {
    if (topMatchup?.bowler && topMatchup?.batsman) {
      setDuelBowler(topMatchup.bowler);
      setDuelBatter(topMatchup.batsman);
    }
  }, [topMatchup]);

  const banner =
    mode === "live"
      ? apiOnline
        ? <Badge variant="mint">Connected to /api/live — widgets hydrate from the Express backend</Badge>
        : <Badge variant="amber">API offline — widgets run on local bundles</Badge>
      : mode === "off"
        ? <Badge variant="mint">Tactical preview — venue bias + projected duel from verified bundles</Badge>
        : <Badge variant="lime">Replay context — local D/L sample ({dlMatches.length} matches){apiOnline ? " · server replay adds all 1,243" : ""}</Badge>;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-display text-2xl font-extrabold text-[#f7fee7]">
            <Radio size={22} className="text-[#facc15]" />
            Live Match Command Center
          </h1>
          <p className="mt-1 text-sm text-[#a7f3d0]/75">Three-state switcher — live hydration, off-match preview, historical replay</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <SegmentedControl options={MODES} value={mode} onChange={setMode} />
          {banner}
          {apiOnline ? (
            <Badge variant="mint">API online · localhost:5000</Badge>
          ) : (
            <Badge variant="amber">API offline — local bundles</Badge>
          )}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* Win probability — live score share / pre-match venue split / replay outcome */}
        <Card
          title="Win probability"
          subtitle={
            mode === "replay"
              ? "Historical final outcome (not a live trajectory)"
              : liveData?.status === "live" && liveScore
                ? "Live score share · /api/live scorecard"
                : featuredVenue
                  ? `Pre-match venue win split · ${featuredVenue.venue}`
                  : "Pre-match venue win split"
          }
          info={INFO.wp}
        >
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
          ) : liveData?.status === "live" && liveScore ? (
            <div className="flex flex-col gap-3">
              {liveScore.name && <p className="text-sm text-[#d9f99d]">{liveScore.name}</p>}
              <div className="flex h-8 overflow-hidden rounded-full border border-[#a3e635]/20 bg-[#041d12]/60">
                {liveScore.entries.map((s, i) => {
                  const total = liveScore.entries.reduce((a, x) => a + x.runs, 0) || 1;
                  return (
                    <div
                      key={i}
                      className="flex h-full items-center justify-center overflow-hidden"
                      style={{
                        width: `${(s.runs / total) * 100}%`,
                        background: i % 2 === 0 ? "rgba(163,230,53,0.7)" : "rgba(52,211,153,0.7)",
                      }}
                    >
                      <span className="truncate px-1 text-[10px] font-bold text-[#052e16]">
                        {s.runs}
                        {s.wickets != null ? `/${s.wickets}` : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
              <ul className="flex flex-col gap-1">
                {liveScore.entries.map((s, i) => (
                  <li key={i} className="flex items-center justify-between text-xs text-[#a7f3d0]">
                    <span>
                      {s.inning ?? `Innings ${i + 1}`}
                      {s.overs != null ? ` · ${s.overs} ov` : ""}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[#facc15]">
                      {s.runs}
                      {s.wickets != null ? `/${s.wickets}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : featuredVenue ? (
            <div className="flex flex-col gap-3">
              <div className="flex h-8 overflow-hidden rounded-full border border-[#a3e635]/20 bg-[#041d12]/60">
                <div
                  className="flex h-full items-center bg-[#34d399]/70 pl-2"
                  style={{ width: `${featuredVenue.bat_first_win_pct}%` }}
                >
                  <span className="truncate text-[10px] font-bold text-[#052e16]">
                    BAT {featuredVenue.bat_first_win_pct}%
                  </span>
                </div>
                <div
                  className="flex h-full items-center bg-[#a3e635]/70 pl-2"
                  style={{ width: `${featuredVenue.chase_win_pct}%` }}
                >
                  <span className="truncate text-[10px] font-bold text-[#052e16]">
                    CHASE {featuredVenue.chase_win_pct}%
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <StatTile
                  label="Batting first" value={featuredVenue.bat_first_win_pct} unit="%"
                  tone="mint" hint={`${featuredVenue.bat_first_wins} wins`}
                />
                <StatTile
                  label="Chasing" value={featuredVenue.chase_win_pct} unit="%"
                  tone="lime" hint={`${featuredVenue.chase_wins} wins · ${featuredVenue.matches} matches`}
                />
              </div>
              {featuredVenue.small_sample && (
                <Badge variant="amber">Small sample (&lt;10 matches) — interpret with caution</Badge>
              )}
              {!venueBias && (
                <p className="text-[11px] text-[#a7f3d0]/60">
                  Offline — local toss_venue bundle (featured: most-matched venue).
                </p>
              )}
            </div>
          ) : (
            <Skeleton className="h-40" />
          )}
        </Card>

        {/* Active crease duel */}
        <Card
          title="Active Crease Duel"
          subtitle={
            topMatchup
              ? `Key matchup from /api/live · ${topMatchup.bowler} v ${topMatchup.batsman}`
              : "Projected duel from verified H2H data — manual selection"
          }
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

        {/* PP pace gauge — replay match placement or Q4 inflection benchmark */}
        <Card
          title="Powerplay pace gauge"
          subtitle={
            mode === "replay" && replay
              ? "This match's 1st-innings PP SR on the historical Q4 curve"
              : "Q4 powerplay inflection benchmark"
          }
          info={INFO.pp}
        >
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
          ) : ppBins.length ? (
            <div className="flex flex-col gap-2">
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={ppBins} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="bin" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                    <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} unit="%" domain={[0, 80]} />
                    <Tooltip content={<BinTip />} cursor={{ fill: "rgba(163,230,53,0.06)" }} />
                    <ReferenceLine
                      y={50} stroke={COLORS.faint} strokeDasharray="4 4"
                      label={{ value: "50% win", fill: COLORS.faint, fontSize: 10, position: "insideTopRight" }}
                    />
                    <Bar dataKey="win_pct" name="Historical win %" radius={[6, 6, 0, 0]}>
                      {ppBins.map((b, i) => (
                        <Cell
                          key={i}
                          fill={b.bin === "150+" ? COLORS.gold : b.bin === "125-150" ? COLORS.mint : "rgba(163,230,53,0.45)"}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="text-[11px] text-[#a7f3d0]/70">
                Break-even sits in the <span className="text-[#34d399]">125–150 SR</span> bin
                {breakBin ? <> ({breakBin.win_pct}% win)</> : null};{" "}
                <span className="font-mono font-bold text-[#facc15]">
                  150+ SR → {topBin?.win_pct ?? "—"}%
                </span>{" "}
                historical win target. Source:{" "}
                {liveData?.enrichment?.q4 ? "/api/live enrichment" : "local dynamics bundle"}.
              </p>
            </div>
          ) : (
            <Skeleton className="h-48" />
          )}
        </Card>
      </div>

      {/* Phase 3 server fixture preview (/api/live) */}
      {mode !== "replay" && liveData && (
        <Card
          title="Server fixture preview · /api/live"
          subtitle={`status: ${liveData.status} · source: ${liveData.source}${liveData.cached ? " · cached" : ""}`}
          info={INFO.apiPreview}
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-[#d9f99d]">
              {liveData.match?.team1} vs {liveData.match?.team2}
              {liveData.match?.venue ? ` · ${liveData.match.venue}` : ""}
              {liveData.match?.season ? ` · ${liveData.match.season}` : ""}
            </p>
            {liveData.note && <p className="text-[11px] text-[#a7f3d0]/60">{liveData.note}</p>}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {liveData.enrichment?.venueBias && (
                <>
                  <StatTile
                    label="Venue bias"
                    value={`${liveData.enrichment.venueBias.chasing_bias > 0 ? "+" : ""}${liveData.enrichment.venueBias.chasing_bias}`}
                    unit="pp" tone="gold" hint={liveData.enrichment.venueBias.venue}
                  />
                  <StatTile label="Chase win %" value={liveData.enrichment.venueBias.chase_win_pct} tone="lime" />
                </>
              )}
              {liveData.enrichment?.creaseDuel && (
                <StatTile
                  label="Crease duel"
                  value={liveData.enrichment.creaseDuel.batsman.split(" ").slice(-1)[0]}
                  hint={`vs ${liveData.enrichment.creaseDuel.bowler} · ${(liveData.enrichment.creaseDuel.next_match_dismissal_prob * 100).toFixed(1)}% prob`}
                  tone="mint"
                />
              )}
              {liveData.enrichment?.q4?.topBin && (
                <StatTile
                  label="PP inflection"
                  value={liveData.enrichment.q4.topBin.win_pct}
                  unit="%" hint={`${liveData.enrichment.q4.topBin.bin} SR bin win %`} tone="lime"
                />
              )}
            </div>
          </div>
        </Card>
      )}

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

      {/* Phase 3 server replay (/api/replay) */}
      {mode === "replay" && apiOnline && (
        <Card
          title="Server replay · /api/replay"
          subtitle="Real historical matches streamed over-by-over from the Express backend"
          info={INFO.apiReplay}
        >
          <div className="flex flex-col gap-4">
            <TypeaheadSelect
              label="Match (server)"
              options={serverOptions}
              value={serverOptionValue}
              onChange={pickServerMatch}
              placeholder="Search 1,243 historical matches…"
            />
            {serverReplayError && (
              <p className="text-xs text-amber-300">
                Replay fetch failed: {serverReplayError} — the local D/L scrubber below still works.
              </p>
            )}
            {serverReplay ? (
              <div className="flex flex-col gap-4">
                <p className="text-sm text-[#d9f99d]">
                  <span className="font-mono font-bold text-[#facc15]">{serverReplay.match?.team1}</span> vs{" "}
                  <span className="font-mono font-bold text-[#facc15]">{serverReplay.match?.team2}</span>
                  {" · "}{serverReplay.match?.season} · {serverReplay.match?.venue} ·{" "}
                  {serverReplay.match?.totalRuns ?? "—"} combined runs
                  {serverReplay.match?.resultMargin != null ? ` · margin ${serverReplay.match.resultMargin}` : ""}
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(serverReplay.inningsSummary ?? []).map((inn) => (
                    <StatTile
                      key={inn.inning}
                      label={`Inn ${inn.inning} · ${inn.team.split(" ").slice(-1)[0]}`}
                      value={`${inn.runs}/${inn.wickets}`}
                      hint={`RR ${inn.rr}`} tone="mint"
                    />
                  ))}
                  {serverReplay.enrichment?.venueBias && (
                    <StatTile
                      label="Venue bias"
                      value={`${serverReplay.enrichment.venueBias.chasing_bias > 0 ? "+" : ""}${serverReplay.enrichment.venueBias.chasing_bias}`}
                      unit="pp" tone="gold"
                    />
                  )}
                  <StatTile label="League avg 1st inn" value={serverReplay.enrichment?.leagueAvgFirstInnings ?? "—"} tone="lime" />
                </div>
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#a7f3d0]/70">
                    Win probability by over (batting-first side)
                  </p>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={serverReplay.frames} margin={{ top: 8, right: 12, bottom: 4, left: -10 }}>
                        <CartesianGrid stroke={GRID} />
                        <XAxis
                          dataKey="x" type="number" domain={[0, 40]} tick={AXIS_TICK}
                          axisLine={false} tickLine={false}
                          tickFormatter={(v) => `${Math.floor(v / 20)}.${v % 20}`}
                        />
                        <YAxis
                          tick={AXIS_TICK} axisLine={false} tickLine={false} domain={[0, 1]}
                          tickFormatter={(v) => `${Math.round(v * 100)}%`}
                        />
                        <Tooltip content={<WpTip />} cursor={{ stroke: COLORS.gold, strokeDasharray: "3 3" }} />
                        <Line type="monotone" dataKey="wpBattingFirst" name="WP (bat-first)" stroke={COLORS.lime} strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                {(serverReplay.frames ?? []).some((f) => f.ppTrigger) && (
                  <div className="flex flex-wrap gap-1.5">
                    {serverReplay.frames.filter((f) => f.ppTrigger).map((f) => (
                      <Badge key={`${f.inning}-${f.over}`} variant="gold">
                        Inn {f.inning} · Ov {f.over}: {f.ppTrigger}
                      </Badge>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-[#a7f3d0]/60">
                  {serverReplay.frameCount} over-by-over frames · WP overlay: {serverReplay.enrichment?.winProbabilityModel}
                </p>
              </div>
            ) : (
              <Skeleton className="h-64" />
            )}
          </div>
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
                League blowout rate {dy.q5b_blowouts.overall_pct}% — watch for matches trending
                toward 40+ runs or 6+ wickets.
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

function WpTip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <p className="font-semibold text-[#d9f99d]">Inn {d.inning} · Over {d.over} · {d.battingTeam}</p>
      <p className="text-[#a7f3d0]">
        WP (bat-first):{" "}
        <span className="font-mono tabular-nums font-semibold text-[#facc15]">
          {Math.round(d.wpBattingFirst * 100)}%
        </span>
      </p>
      <p className="text-[#a7f3d0]/70">
        {d.scoreAfter} · {d.runsInOver} runs{d.wicketsInOver ? ` · ${d.wicketsInOver} wkt` : ""} · RR {d.rr}
      </p>
    </div>
  );
}