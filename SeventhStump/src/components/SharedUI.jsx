import { useMemo, useRef, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Check, Info, Search } from "lucide-react";

/* ── Locked palette: Stadium-Turf Emerald & Floodlight-Gold ───────────── */
export const COLORS = {
  lime: "#a3e635",
  gold: "#facc15",
  mint: "#34d399",
  text: "#f7fee7",
  sub: "#d9f99d",
  faint: "#a7f3d0",
};
export const AXIS_TICK = { fill: "#a7f3d0", fontSize: 11, fontFamily: "Inter, sans-serif" };
export const GRID = "rgba(163, 230, 53, 0.12)";

/* ── Glass surface card ───────────────────────────────────────────────── */
export function Card({ title, subtitle, right, info, children, className = "", pad = true }) {
  return (
    <section
      className={`rounded-2xl bg-[#06281a]/72 backdrop-blur-md border border-[#a3e635]/18 hover:border-[#facc15]/30 transition-colors ${pad ? "p-5" : ""} ${className}`}
    >
      {(title || right || info) && (
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            {title && (
              <h3 className="font-display text-sm font-semibold tracking-wide text-[#f7fee7]">
                {title}
              </h3>
            )}
            {subtitle && <p className="mt-0.5 text-xs text-[#a7f3d0]/70">{subtitle}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {right}
            {info && <ChartInfoButton {...info} />}
          </div>
        </header>
      )}
      {children}
    </section>
  );
}

/* ── Contextual chart-info button ─────────────────────────────────────────
   Renders a portal popover (z-110) so it can never clip behind sibling
   cards — backdrop-blur surfaces create isolated stacking contexts.
   Opens on hover or click; Escape / scroll / outside mouseleave close it. */
export function ChartInfoButton({ title, how, read }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const timer = useRef(null);

  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      setPos({
        top: r.bottom + 8,
        left: Math.max(8, Math.min(r.right - 300, window.innerWidth - 308)),
      });
    }
    setOpen(true);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 160);
  };
  const keep = () => {
    if (timer.current) clearTimeout(timer.current);
  };

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onScroll = () => setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  return (
    <span className="inline-flex">
      <button
        ref={btnRef}
        type="button"
        aria-label={`Info: ${title}`}
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        onMouseEnter={show}
        onMouseLeave={hide}
        className="rounded-full border border-[#a3e635]/25 p-1 text-[#a3e635]/70 transition-colors hover:border-[#facc15]/40 hover:text-[#facc15]"
      >
        <Info size={13} />
      </button>
      {open && pos && createPortal(
        <div
          style={{ position: "fixed", top: pos.top, left: pos.left, zIndex: 110 }}
          onMouseEnter={keep}
          onMouseLeave={hide}
          className="w-72 rounded-xl border border-[#a3e635]/35 bg-[#041d12] p-3 shadow-2xl"
        >
          <p className="font-display text-xs font-semibold text-[#facc15]">{title}</p>
          <p className="mt-1.5 text-[11px] leading-relaxed text-[#a7f3d0]">{how}</p>
          {read && <p className="mt-1.5 text-[11px] leading-relaxed text-[#a7f3d0]/65">{read}</p>}
        </div>,
        document.body,
      )}
    </span>
  );
}

/* ── Badges ───────────────────────────────────────────────────────────── */
const BADGE_VARIANTS = {
  lime: "bg-[#a3e635]/12 text-[#a3e635] border-[#a3e635]/30",
  gold: "bg-[#facc15]/12 text-[#facc15] border-[#facc15]/30",
  mint: "bg-[#34d399]/12 text-[#34d399] border-[#34d399]/30",
  amber: "bg-amber-400/12 text-amber-300 border-amber-400/30",
  neutral: "bg-[#06281a]/60 text-[#a7f3d0] border-[#a3e635]/15",
};

export function Badge({ children, variant = "neutral", className = "" }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${BADGE_VARIANTS[variant] ?? BADGE_VARIANTS.neutral} ${className}`}
    >
      {children}
    </span>
  );
}

/* ── Recharts tooltip (glass, locked palette) ─────────────────────────── */
export function CustomTooltip({ active, payload, label, labelPrefix = "", unit = "" }) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-xl border border-[#a3e635]/25 bg-[#041d12]/95 backdrop-blur-xl px-3 py-2 shadow-2xl">
      {label !== undefined && label !== null && (
        <p className="mb-1 text-xs font-semibold text-[#d9f99d]">
          {labelPrefix}
          {label}
        </p>
      )}
      {payload.map((p, i) => (
        <p key={p.dataKey ?? i} className="text-xs text-[#a7f3d0]">
          {p.name}{" "}
          <span className="font-mono tabular-nums font-semibold text-[#facc15]">
            {typeof p.value === "number" ? p.value.toLocaleString() : p.value}
            {unit}
          </span>
        </p>
      ))}
    </div>
  );
}

/* ── Loading / empty states ───────────────────────────────────────────── */
export function Skeleton({ className = "h-4 w-full" }) {
  return <div className={`animate-pulse rounded-md bg-[#a3e635]/10 ${className}`} />;
}

export function EmptyState({ title, hint }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 py-10 text-center">
      <p className="font-display text-sm font-semibold text-[#d9f99d]">{title}</p>
      {hint && <p className="max-w-sm text-xs text-[#a7f3d0]/60">{hint}</p>}
    </div>
  );
}

/* ── Small stat tile (mono metrics) ───────────────────────────────────── */
const TILE_TONES = {
  lime: "text-[#a3e635]",
  gold: "text-[#facc15]",
  mint: "text-[#34d399]",
};

export function StatTile({ label, value, unit = "", hint, tone = "lime" }) {
  return (
    <div className="rounded-xl border border-[#a3e635]/15 bg-[#041d12]/50 px-4 py-3">
      <p className="text-[11px] uppercase tracking-wider text-[#a7f3d0]/70">{label}</p>
      <p className={`font-mono tabular-nums text-2xl font-bold ${TILE_TONES[tone] ?? TILE_TONES.lime}`}>
        {value}
        <span className="text-sm font-medium">{unit}</span>
      </p>
      {hint && <p className="mt-0.5 text-[11px] text-[#a7f3d0]/60">{hint}</p>}
    </div>
  );
}

/* ── Segmented control (toggles: phase / era / margin / mode) ─────────── */
export function SegmentedControl({ options, value, onChange }) {
  return (
    <div className="inline-flex rounded-xl border border-[#a3e635]/18 bg-[#041d12]/60 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
            value === o.value
              ? "bg-[#a3e635]/15 text-[#facc15]"
              : "text-[#a7f3d0]/75 hover:text-[#d9f99d]"
          }`}
        >
          {o.icon ? <o.icon size={13} className="shrink-0" /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ── Semicircular probability gauge (lime→gold floodlight gradient) ───── */
export function ProbabilityGauge({ value, label, sublabel }) {
  const v = Math.max(0, Math.min(1, value ?? 0));
  const cx = 110;
  const cy = 104;
  const r = 86;
  const angle = Math.PI * (1 - v);
  const ex = cx + r * Math.cos(angle);
  const ey = cy - r * Math.sin(angle);
  return (
    <div className="flex flex-col items-center">
      <svg width="220" height="126" viewBox="0 0 220 126" role="img" aria-label={`${label} ${(v * 100).toFixed(1)}%`}>
        <defs>
          <linearGradient id="gaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={COLORS.lime} />
            <stop offset="100%" stopColor={COLORS.gold} />
          </linearGradient>
        </defs>
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none" stroke="rgba(163,230,53,0.15)" strokeWidth="14" strokeLinecap="round"
        />
        {v > 0.005 && (
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`}
            fill="none" stroke="url(#gaugeGrad)" strokeWidth="14" strokeLinecap="round"
          />
        )}
        <text
          x={cx} y={cy - 16} textAnchor="middle" fill={COLORS.text}
          fontSize="30" fontWeight="700" fontFamily="'JetBrains Mono', monospace"
        >
          {(v * 100).toFixed(1)}%
        </text>
        <text x={cx} y={cy + 4} textAnchor="middle" fill={COLORS.faint} fontSize="11" fontFamily="Inter, sans-serif">
          {label}
        </text>
      </svg>
      {sublabel && (
        <p className="-mt-1 text-center text-[11px] text-[#a7f3d0]/70">{sublabel}</p>
      )}
    </div>
  );
}

/* ── Searchable combobox (locked palette, keyboard navigable) ─────────── */
export function TypeaheadSelect({ options, value, onChange, placeholder = "Search…", label }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const rootRef = useRef(null);
  const popRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    const onDown = (e) => {
      if (
        rootRef.current && !rootRef.current.contains(e.target) &&
        popRef.current && !popRef.current.contains(e.target)
      ) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    setActive(0);
  }, [query, open]);

  /* Portal positioning: the list renders to document.body at fixed
     coordinates (tracked on scroll/resize) so backdrop-blur card surfaces —
     which isolate stacking contexts — can never clip it. */
  useEffect(() => {
    if (!open) return undefined;
    const update = () => {
      const el = rootRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setPos({ top: r.bottom + 6, left: r.left, width: r.width });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options.slice(0, 60);
    const starts = [];
    const contains = [];
    for (const o of options) {
      const ol = o.toLowerCase();
      if (ol.startsWith(q)) starts.push(o);
      else if (ol.includes(q)) contains.push(o);
    }
    return [...starts, ...contains].slice(0, 60);
  }, [options, query]);

  const pick = (o) => {
    onChange(o);
    setQuery("");
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKey = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && open && filtered[active]) {
      e.preventDefault();
      pick(filtered[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative w-full">
      {label && (
        <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[#a7f3d0]/80">
          {label}
        </label>
      )}
      <div
        className={`flex items-center gap-2 rounded-xl border bg-[#041d12]/70 px-3 py-2 transition-colors ${
          open ? "border-[#facc15]/40" : "border-[#a3e635]/18 hover:border-[#a3e635]/30"
        }`}
      >
        <Search size={14} className="shrink-0 text-[#a3e635]/60" />
        <input
          ref={inputRef}
          value={open ? query : value ?? ""}
          placeholder={value && !open ? value : placeholder}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKey}
          className="w-full bg-transparent text-sm text-[#f7fee7] outline-none placeholder:text-[#a7f3d0]/40"
        />
        {value && !open && <Check size={14} className="shrink-0 text-[#a3e635]" />}
      </div>
      {open && pos && createPortal(
        <ul
          ref={popRef}
          style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width, zIndex: 100 }}
          className="max-h-64 overflow-y-auto rounded-xl border border-[#a3e635]/35 bg-[#041d12] py-1 shadow-2xl"
        >
          {filtered.length === 0 && (
            <li className="px-3 py-2 text-xs text-[#a7f3d0]/60">No matches</li>
          )}
          {filtered.map((o, i) => (
            <li key={o}>
              <button
                type="button"
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(o)}
                className={`w-full px-3 py-1.5 text-left text-sm transition-colors ${
                  i === active
                    ? "bg-[#a3e635]/12 text-[#facc15]"
                    : "text-[#d9f99d] hover:bg-[#a3e635]/8"
                }`}
              >
                {o}
              </button>
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
}