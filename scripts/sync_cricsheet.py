"""
scripts/sync_cricsheet.py — Phase 4 automated post-match Cricsheet ingestion.

Downloads the latest Cricsheet IPL archive (or reuses one via --local-zip for
offline runs), finds genuinely new matches by COMPOSITE KEY — (date, sorted
canonical team pair), never the raw Cricsheet filename id — appends them to
the verified CSVs under the exact 21-column schemas, refreshes the JSON
bundles + Q2 H2H model via backend/precompute.py, and logs a dated
CHANGELOG entry whenever new matches are ingested.

Run strictly inside seventhstump_venv:
    seventhstump_venv\\Scripts\\python.exe scripts\\sync_cricsheet.py [--dry-run] [--local-zip PATH]

Conventions mirror datasets_cleaning.ipynb / the Phase 0 upgrade:
  * canonical franchise names (Daredevils→Capitals, KXIP→Punjab Kings,
    RCB→Bengaluru, RPS→Supergiants), normalized venues, ISO dates
  * 0-indexed overs, is_super_over flags, method='D/L', bowler-credited kinds
  * new ids continue the 9M synthetic block: max(existing 9M id)+1 (9000200+)
  * match_type='League' for synthesized rows (documented limitation: Cricsheet
    playoff files lack match_number; no downstream consumer uses match_type)
  * prints a machine-readable `SYNC_SUMMARY {json}` line for the server trigger
"""
import argparse
import csv
import json
import os
import subprocess
import sys
import zipfile
from collections import defaultdict
from datetime import datetime, timezone
from urllib.request import urlretrieve

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAGING = os.path.join(ROOT, "raw_datasets", "cricsheet_staging")
MATCHES_CSV = os.path.join(ROOT, "matches_cleaned.csv")
DELIVERIES_CSV = os.path.join(ROOT, "deliveries_cleaned.csv")
CHANGELOG_MD = os.path.join(ROOT, "CHANGELOG.md")
PRECOMPUTE = os.path.join(ROOT, "backend", "precompute.py")
ZIP_URL = "https://cricsheet.org/downloads/ipl_csv2.zip"
NINE_M_BLOCK = 9_000_000

MATCHES_HEADER = [
    "id", "season", "city", "date", "match_type", "player_of_match", "venue",
    "team1", "team2", "toss_winner", "toss_decision", "winner", "result",
    "result_margin", "target_runs", "target_overs", "super_over", "method",
    "umpire1", "umpire2", "date-parsed",
]
DELIVERIES_HEADER = [
    "match_id", "inning", "batting_team", "bowling_team", "over", "ball",
    "batsman", "non_striker", "bowler", "is_super_over", "wide_runs",
    "bye_runs", "legbye_runs", "noball_runs", "penalty_runs", "batsman_runs",
    "extra_runs", "total_runs", "player_dismissed", "dismissal_kind", "fielder",
]

ALIAS = {
    "Delhi Daredevils": "Delhi Capitals",
    "Kings XI Punjab": "Punjab Kings",
    "Royal Challengers Bangalore": "Royal Challengers Bengaluru",
    "Rising Pune Supergiant": "Rising Pune Supergiants",
}
VENUE_ALIAS = {
    "Punjab Cricket Association Stadium": "Punjab Cricket Association IS Bindra Stadium",
    "M. Chinnaswamy Stadium": "M Chinnaswamy Stadium",
}
CITY_ALIAS = {"Bangalore": "Bengaluru", "Bombay": "Mumbai"}

nam = lambda t: ALIAS.get(t, t)


def norm_venue(v):
    base = v.split(",")[0].strip()
    return VENUE_ALIAS.get(base, base)


def num(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return 0


def iso_date(s):
    """Cricsheet info files mix ISO (2017-04-05) and dayfirst slash (05/04/2017)
    dates — normalize both to ISO so composite-key dedup stays consistent."""
    s = (s or "").strip()
    if "/" in s:
        parts = s.split("/")
        if len(parts) == 3:
            d, mo, y = parts
            if len(y) == 2:
                y = "20" + y
            return f"{y}-{int(mo):02d}-{int(d):02d}"
    return s


def parse_info(path):
    d = defaultdict(list)
    with open(path, encoding="utf-8") as fh:
        for row in csv.reader(fh):
            if row and row[0] == "info":
                d[row[1]].append(",".join(row[2:]))
    return d


def team_key(date, t1, t2):
    a, b = sorted([nam(t1), nam(t2)])
    return (date, f"{a}|{b}")


def fetch_archive(local_zip):
    """Download the latest archive (or reuse --local-zip), extract into staging."""
    os.makedirs(STAGING, exist_ok=True)
    zp = os.path.join(STAGING, "ipl_csv2.zip")
    if local_zip:
        zp = os.path.abspath(local_zip)
        if not os.path.exists(zp):
            raise SystemExit(f"--local-zip not found: {zp}")
        print(f"[sync] using local archive: {zp}")
    else:
        try:
            print(f"[sync] downloading {ZIP_URL} …")
            urlretrieve(ZIP_URL, zp)
            print(f"[sync] downloaded {os.path.getsize(zp):,} bytes")
        except Exception as e:  # network fallback → cached staging archive
            if os.path.exists(zp):
                print(f"[sync] download failed ({e}) — reusing cached staging archive")
            else:
                raise SystemExit(f"download failed and no cached archive available: {e}")
    print("[sync] extracting …")
    with zipfile.ZipFile(zp) as z:
        z.extractall(STAGING)
    return zp


def load_existing():
    """Composite keys + row counts + max 9M-block id from the verified CSVs.
    Aborts on any header drift so the 21-column schemas can never silently break."""
    keys = set()
    n_matches = 0
    max9 = NINE_M_BLOCK
    with open(MATCHES_CSV, newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        if reader.fieldnames != MATCHES_HEADER:
            raise SystemExit(
                f"matches_cleaned.csv header drift!\n  got:      {reader.fieldnames}\n"
                f"  expected: {MATCHES_HEADER}"
            )
        for r in reader:
            n_matches += 1
            keys.add(team_key(r["date"], r["team1"], r["team2"]))
            try:
                i = int(r["id"])
            except ValueError:
                continue
            if i >= NINE_M_BLOCK:
                max9 = max(max9, i)
    with open(DELIVERIES_CSV, newline="", encoding="utf-8") as fh:
        reader = csv.reader(fh)
        if next(reader) != DELIVERIES_HEADER:
            raise SystemExit("deliveries_cleaned.csv header drift — aborting")
        n_deliveries = sum(1 for _ in reader)
    return keys, max9, n_matches, n_deliveries


def scan_meta():
    """Pass 1 — per-match meta from all_matches.csv (cheap columns only)."""
    path = os.path.join(STAGING, "all_matches.csv")
    meta = {}
    with open(path, newline="", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            mid = r["match_id"]
            m = meta.get(mid)
            if m is None:
                meta[mid] = {
                    "date": r["start_date"],
                    "season": r["season"],
                    "teams": {r["batting_team"], r["bowling_team"]},
                }
            else:
                m["teams"].add(r["batting_team"])
                m["teams"].add(r["bowling_team"])
    return meta


def find_new_matches(meta, existing_keys):
    """COMPOSITE-KEY dedup: (date, sorted canonical team pair) — the raw
    Cricsheet filename id is never used for identity. Returns {mid: {season}}."""
    new = {}
    for mid, m in meta.items():
        teams = sorted(m["teams"])
        if len(teams) != 2:
            continue
        key = team_key(m["date"], teams[0], teams[1])
        if key not in existing_keys:
            new[mid] = {"season": m["season"]}
    return new


def build_match_row(mid, inf, new_id, so_winners):
    """One matches_cleaned row (21 fields, schema order) from an _info.csv —
    exact Phase 0 standardization rules."""
    date = iso_date(inf["date"][0])  # info files mix ISO and dayfirst slash dates
    season = inf["season"][0]
    venue = norm_venue(inf["venue"][0])
    city = CITY_ALIAS.get(inf["city"][0], inf["city"][0])
    potm = inf["player_of_match"][0] if inf["player_of_match"] else ""
    ump = (inf["umpire"] + ["", ""])[:2]
    toss_w = nam(inf["toss_winner"][0])
    toss_d = inf["toss_decision"][0]
    t1, t2 = [nam(t) for t in inf["team"][:2]]
    winner = nam(inf["winner"][0]) if inf["winner"] else ""
    outcome = inf["outcome"][0] if inf["outcome"] else None
    method = "D/L" if inf["method"] else ""
    super_over = "Y" if inf["super_over"] else "N"
    t_runs = t_overs = ""
    if inf["target_runs"]:
        parts = inf["target_runs"][0].split(",")
        if parts[0] == "2":
            t_runs = parts[1]
    if inf["target_overs"]:
        parts = inf["target_overs"][0].split(",")
        if parts[0] == "2":
            t_overs = parts[1]
    if outcome:
        result = "tie" if outcome.lower() == "tie" else "no result"
        margin = ""
        if outcome.lower() == "tie" and mid in so_winners:
            winner = nam(so_winners[mid])  # super-over winner (old-file convention)
    elif winner and "winner_runs" in inf:
        result, margin = "runs", inf["winner_runs"][0]
    elif winner and "winner_wickets" in inf:
        result, margin = "wickets", inf["winner_wickets"][0]
    else:
        result, margin = "no result", ""
    # match_type='League' — documented limitation (see module docstring).
    return [new_id, season, city, date, "League", potm, venue, t1, t2, toss_w,
            toss_d, winner, result, margin, t_runs, t_overs, super_over, method,
            ump[0], ump[1], date]


def collect_new_deliveries(new_ids):
    """Pass 2 — delivery rows for the new matches only, in the exact 21-column
    schema (Phase 0 mapping: striker→batsman, wicket_type→dismissal_kind,
    fielder_1→fielder, total_runs = runs_off_bat + extras, is_super_over =
    inning >= 3, overs 0-indexed from the 'ball' column). Position 0 holds the
    Cricsheet id and is patched to the assigned id afterwards. Also derives
    super-over winners for tied fixtures."""
    path = os.path.join(STAGING, "all_matches.csv")
    rows = []
    so_totals = defaultdict(lambda: defaultdict(int))  # mid → team → runs
    with open(path, newline="", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            mid = r["match_id"]
            if mid not in new_ids:
                continue
            inning = int(r["innings"])
            over_s, ball_s = r["ball"].split(".")
            bat_runs = num(r["runs_off_bat"])
            extras = num(r["extras"])
            if inning >= 3:
                so_totals[mid][r["batting_team"]] += bat_runs + extras
            rows.append([
                mid, inning, nam(r["batting_team"]), nam(r["bowling_team"]),
                int(float(over_s)), int(float(ball_s)),
                r["striker"], r["non_striker"], r["bowler"],
                1 if inning >= 3 else 0,
                num(r["wides"]), num(r["byes"]), num(r["legbyes"]),
                num(r["noballs"]), num(r["penalty"]),
                bat_runs, extras, bat_runs + extras,
                r["player_dismissed"] or "", r["wicket_type"] or "",
                r["fielder_1"] or "",
            ])
    so_winners = {}
    for mid, teams in so_totals.items():
        items = sorted(teams.items(), key=lambda kv: -kv[1])
        if items:
            so_winners[mid] = items[0][0]
    return rows, so_winners


def append_rows(match_rows, delivery_rows):
    """Header-drift assert, then append — the 21-column schemas are preserved."""
    with open(MATCHES_CSV, newline="", encoding="utf-8") as fh:
        if next(csv.reader(fh)) != MATCHES_HEADER:
            raise SystemExit("matches_cleaned.csv header drift — aborting before any write")
    with open(DELIVERIES_CSV, newline="", encoding="utf-8") as fh:
        if next(csv.reader(fh)) != DELIVERIES_HEADER:
            raise SystemExit("deliveries_cleaned.csv header drift — aborting before any write")
    with open(MATCHES_CSV, "a", newline="", encoding="utf-8") as fh:
        csv.writer(fh).writerows(match_rows)
    with open(DELIVERIES_CSV, "a", newline="", encoding="utf-8") as fh:
        csv.writer(fh).writerows(delivery_rows)
    print(f"[sync] appended {len(match_rows)} matches + {len(delivery_rows):,} deliveries.")


def run_precompute():
    """Refresh JSON bundles + recalibrate the Q2 H2H model (unchanged script —
    the schemas it reads are preserved exactly)."""
    print("[sync] running backend/precompute.py (bundles + Q2 model refresh) …")
    env = {**os.environ, "SEVENTHSTUMP_ALLOW_GROWN": "1"}
    res = subprocess.run([sys.executable, PRECOMPUTE], cwd=ROOT, env=env,
                         capture_output=True, text=True)
    for line in (res.stdout or "").strip().splitlines()[-6:]:
        print("   ", line)
    if res.returncode != 0:
        print((res.stderr or "")[-2000:])
        raise SystemExit(
            f"precompute failed (exit {res.returncode}) — CSVs were appended; "
            "fix and re-run backend/precompute.py manually"
        )
    print("[sync] bundles + model refreshed.")


def append_changelog(summary):
    """Dated structured entry under ## [Unreleased] (mandatory Phase 4 rule)."""
    with open(CHANGELOG_MD, encoding="utf-8") as fh:
        text = fh.read()
    marker = "## [Unreleased]"
    if marker not in text:
        print("[sync] WARNING: '## [Unreleased]' marker not found — CHANGELOG entry skipped")
        return
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    entry = (
        f"\n### Sync — Cricsheet ingestion ({today})\n\n"
        f"- `scripts/sync_cricsheet.py` ingested **{summary['new_matches']} new match(es)** / "
        f"**{summary['new_deliveries']:,} deliveries** from cricsheet.org `ipl_csv2.zip`.\n"
        f"- New ids {summary['id_range']} (seasons: {', '.join(summary['seasons'])}); "
        "composite-key dedup (date + canonical team pair) — idempotent by design.\n"
        "- Appended to `matches_cleaned.csv` + `deliveries_cleaned.csv` "
        "(21-column schemas asserted unchanged before writing).\n"
        "- `backend/precompute.py` re-run: JSON bundles + Q2 H2H model recalibrated.\n"
    )
    with open(CHANGELOG_MD, "w", encoding="utf-8") as fh:
        fh.write(text.replace(marker, marker + "\n" + entry, 1))
    print("[sync] CHANGELOG entry appended under [Unreleased].")


def main():
    ap = argparse.ArgumentParser(description="Phase 4 Cricsheet ingestion sync")
    ap.add_argument("--local-zip", default=None,
                    help="reuse an existing ipl_csv2.zip (offline runs)")
    ap.add_argument("--dry-run", action="store_true",
                    help="report only — modify no CSVs, bundles or CHANGELOG")
    args = ap.parse_args()

    zip_path = fetch_archive(args.local_zip)

    existing_keys, max9, n_matches, n_deliveries = load_existing()
    meta = scan_meta()
    new = find_new_matches(meta, existing_keys)

    next_id = max9 + 1
    print(f"[sync] existing: {n_matches} matches / {n_deliveries:,} deliveries · "
          f"max 9M-block id: {max9}")

    if not new:
        print("[sync] 0 new matches found — dataset up to date with the Cricsheet archive.")
        summary = {
            "new_matches": 0, "new_deliveries": 0, "dry_run": args.dry_run,
            "seasons": [], "id_range": None, "next_id": next_id,
            "existing": {"matches": n_matches, "deliveries": n_deliveries},
            "dataset_totals": {"matches": n_matches, "deliveries": n_deliveries},
            "source_zip": zip_path,
        }
        print("SYNC_SUMMARY " + json.dumps(summary))
        return

    # sequential ids from max(existing 9M id) + 1 (chronological by cricsheet id)
    ordered = sorted(new.keys(), key=int)
    id_map = {mid: next_id + i for i, mid in enumerate(ordered)}
    new_ids = set(ordered)

    delivery_rows, so_winners = collect_new_deliveries(new_ids)
    for row in delivery_rows:
        row[0] = id_map[row[0]]  # patch cricsheet id → assigned id

    match_rows = []
    seasons = set()
    for mid in ordered:
        inf = parse_info(os.path.join(STAGING, mid + "_info.csv"))
        match_rows.append(build_match_row(mid, inf, id_map[mid], so_winners))
        seasons.add(inf["season"][0])

    summary = {
        "new_matches": len(match_rows),
        "new_deliveries": len(delivery_rows),
        "dry_run": args.dry_run,
        "seasons": sorted(seasons),
        "id_range": f"{id_map[ordered[0]]}–{id_map[ordered[-1]]}",
        "next_id": next_id + len(ordered),
        "existing": {"matches": n_matches, "deliveries": n_deliveries},
        "dataset_totals": {
            "matches": n_matches + len(match_rows),
            "deliveries": n_deliveries + len(delivery_rows),
        },
        "source_zip": zip_path,
    }

    if args.dry_run:
        print(f"[sync] DRY RUN — would add {len(match_rows)} matches / "
              f"{len(delivery_rows):,} deliveries (ids {summary['id_range']}, "
              f"seasons {', '.join(summary['seasons'])}). Nothing modified.")
        print("SYNC_SUMMARY " + json.dumps(summary))
        return

    append_rows(match_rows, delivery_rows)
    run_precompute()
    append_changelog(summary)
    print(f"[sync] DONE — {len(match_rows)} new matches / "
          f"{len(delivery_rows):,} deliveries ingested.")
    print("SYNC_SUMMARY " + json.dumps(summary))


if __name__ == "__main__":
    main()