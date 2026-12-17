import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Home, Users, Swords, MapPin, Activity, Radio,
  Search, Command, ShieldCheck, Zap,
} from "lucide-react";
import { useDataBundle } from "../hooks/useDataBundle.js";
import { Badge } from "./SharedUI.jsx";

const NAV = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/players", label: "Players & Death Lab", icon: Users },
  { to: "/matchups", label: "Matchup Engine", icon: Swords },
  { to: "/venues", label: "Toss & Venues", icon: MapPin },
  { to: "/dynamics", label: "Match Dynamics", icon: Activity },
  { to: "/live", label: "Live Center", icon: Radio },
];

/* Fuzzy intent router: keyword patterns → destination screen + prefilled params */
const INTENTS = [
  { re: /\b(vs|versus|h2h|bunn?ies|matchup|duel)\b/i, to: "/matchups", label: "Matchup engine", icon: Swords },
  { re: /(venue|stadium|wankhede|chinnaswamy|eden|toss|chase|bias|era|motera|ekana)/i, to: "/venues", label: "Toss & venues", icon: MapPin },
  { re: /(powerplay|blowout|dls|dynamics|rain|inflection|wicket drop)/i, to: "/dynamics", label: "Match dynamics", icon: Activity },
  { re: /(death|finisher|strike|economy|player|batter|bowler|boundary|overs|sr\b)/i, to: "/players", label: "Players & death lab", icon: Users },
  { re: /(live|replay|next fixture|next match)/i, to: "/live", label: "Live command center", icon: Radio },
];

function extractParams(to, s) {
  const params = { q: s };
  if (to === "/matchups") {
    const m = s.match(/(.+?)\s+(?:vs|versus)\s+(.+)/i);
    if (m) {
      params.bowler = m[1].trim();
      params.batter = m[2].trim();
    }
  }
  if (to === "/players" && /death/i.test(s)) params.phase = "Death";
  return params;
}

function CommandBar() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const inputRef = useRef(null);
  const barRef = useRef(null);

  /* Portal positioning — the dropdown escapes the header's backdrop-blur
     stacking context so it can never render behind page content. */
  useEffect(() => {
    if (!open || q.trim() === "") return undefined;
    const update = () => {
      const el = barRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setPos({ top: r.bottom + 8, left: r.left, width: r.width });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, q]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
      if (e.key === "Escape") {
        setOpen(false);
        inputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const candidates = useMemo(() => {
    const s = q.trim();
    if (!s) return [];
    return INTENTS.filter((it) => it.re.test(s))
      .slice(0, 3)
      .map((it) => ({ ...it, params: extractParams(it.to, s) }));
  }, [q]);

  const go = (c) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(c.params)) if (v) sp.set(k, v);
    setOpen(false);
    setQ("");
    const search = sp.toString();
    navigate({ pathname: c.to, search: search ? `?${search}` : "" });
  };

  return (
    <div ref={barRef} className="relative w-full max-w-xl">
      <div className="flex items-center gap-2 rounded-full border border-[#a3e635]/18 bg-[#041d12]/70 px-4 py-2 transition-colors focus-within:border-[#facc15]/40">
        <Search size={15} className="shrink-0 text-[#a3e635]/70" />
        <input
          ref={inputRef}
          value={q}
          placeholder="Ask SeventhStump — “Chahal vs Raina”, “Wankhede bias”, “death finishers”…"
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && candidates.length > 0) go(candidates[0]);
          }}
          className="w-full bg-transparent text-sm text-[#f7fee7] outline-none placeholder:text-[#a7f3d0]/40"
        />
        <kbd className="flex shrink-0 items-center gap-0.5 rounded-md border border-[#a3e635]/20 bg-[#06281a]/60 px-1.5 py-0.5 font-mono text-[10px] text-[#a7f3d0]/70">
          <Command size={9} />K
        </kbd>
      </div>
      {open && q.trim() !== "" && pos && createPortal(
        <div
          style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width, zIndex: 100 }}
          className="rounded-2xl border border-[#a3e635]/35 bg-[#041d12] py-1.5 shadow-2xl"
        >
          {candidates.length === 0 ? (
            <p className="px-4 py-2.5 text-xs text-[#a7f3d0]/60">
              No screen matched — try “chahal vs raina”, “blowouts 2026” or “death finishers”.
            </p>
          ) : (
            candidates.map((c, i) => (
              <button
                key={c.to}
                type="button"
                onClick={() => go(c)}
                className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm text-[#d9f99d] transition-colors hover:bg-[#a3e635]/10 hover:text-[#facc15]"
              >
                <c.icon size={14} className="text-[#a3e635]" />
                <span className="font-medium">{c.label}</span>
                <span className="ml-auto font-mono text-[11px] text-[#a7f3d0]/60">
                  {i === 0 ? "↵ Enter" : c.to}
                </span>
              </button>
            ))
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}

export default function Layout() {
  const { data: ov } = useDataBundle("overview");
  const badge = ov
    ? `${ov.kpi.matches.toLocaleString()} Matches · ${ov.kpi.seasons}`
    : "Loading dataset…";

  return (
    <div className="flex h-screen overflow-hidden">
      {/* ── Navigation rail ── */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[#a3e635]/15 bg-[#041d12]/85 backdrop-blur-xl md:flex">
        <div className="flex items-center gap-2 px-5 py-5">
          <Zap size={20} className="text-[#facc15]" />
          <span className="font-display text-base font-extrabold tracking-wide text-[#f7fee7]">
            SEVENTH<span className="text-[#a3e635]">STUMP</span>
          </span>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive
                    ? "border border-[#facc15]/30 bg-[#a3e635]/12 text-[#facc15]"
                    : "border border-transparent text-[#a7f3d0]/80 hover:bg-[#a3e635]/8 hover:text-[#d9f99d]"
                }`
              }
            >
              <item.icon size={16} />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="px-4 py-5">
          <div className="rounded-xl border border-[#a3e635]/15 bg-[#06281a]/60 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#34d399]">
              <ShieldCheck size={12} /> Dataset verified
            </p>
            <p className="mt-1 font-mono text-[11px] tabular-nums text-[#a7f3d0]/80">{badge}</p>
          </div>
        </div>
      </aside>

      {/* ── Main column ── */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-[#a3e635]/15 bg-[#041d12]/85 px-4 py-3 backdrop-blur-xl md:px-6">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 md:hidden">
              <Zap size={18} className="text-[#facc15]" />
              <span className="font-display text-sm font-extrabold text-[#f7fee7]">7TH STUMP</span>
            </div>
            <CommandBar />
            <div className="ml-auto hidden lg:block">
              <Badge variant="mint">Phase 2 · static bundles</Badge>
            </div>
          </div>
          <nav className="mt-3 flex gap-2 overflow-x-auto md:hidden">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${
                    isActive
                      ? "border-[#facc15]/30 bg-[#a3e635]/12 text-[#facc15]"
                      : "border-[#a3e635]/15 text-[#a7f3d0]/80"
                  }`
                }
              >
                <item.icon size={12} />
                {item.label}
              </NavLink>
            ))}
          </nav>
        </header>
        <main className="flex-1 overflow-y-auto px-4 py-6 md:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}