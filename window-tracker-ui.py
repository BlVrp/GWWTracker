#!/usr/bin/env python3
"""
Window Tracker UI — local web UI for visualizing the focus log.

Usage:
    python3 window-tracker-ui.py [--port 8765] [--log PATH] [--host 127.0.0.1]
                                 [--config PATH]

Then open http://localhost:8765 in your browser.
"""
import argparse
import json
import re
import sys
from collections import defaultdict
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

DEFAULT_LOG = Path.home() / ".local/share/window-tracker/focus.log"
DEFAULT_CONFIG = Path.home() / ".config/window-tracker/ui.json"
LOGO_PATH = Path(__file__).resolve().parent / "assets" / "logo.png"

_logo_bytes = None


def load_logo() -> bytes:
    """Read the logo once and cache it in memory; empty bytes if missing."""
    global _logo_bytes
    if _logo_bytes is None:
        try:
            _logo_bytes = LOGO_PATH.read_bytes()
        except OSError:
            _logo_bytes = b""
    return _logo_bytes


def load_theme(path: Path) -> dict:
    """Return the config file's `theme` block, or {} if it has nothing to say.

    Deliberately dumb: the dashboard owns the palette defaults and validates
    every value it receives (see THEME_DEFAULTS / normalizeTheme in the page),
    so the list of knobs lives in exactly one place and this just forwards what
    the user wrote. Re-read per request rather than cached at startup — the page
    polls it alongside the day's records, so a config edit takes effect within a
    refresh interval without restarting the server or reloading the page.
    """
    try:
        raw = json.loads(path.read_text())
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        print(f"[config] ignoring {path}: {exc}", file=sys.stderr)
        return {}
    block = raw.get("theme") if isinstance(raw, dict) else None
    return block if isinstance(block, dict) else {}


OLD_FORMAT_RE = re.compile(
    r"^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\] FOCUS_END\s*\| "
    r"App: (.+?) \| Window: (.+?) \| Duration: (\d+)s\s*$"
)
TIME_RE = re.compile(r"^\d{2}:\d{2}:\d{2}$")
DATETIME_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$")
DURATION_RE = re.compile(r"^(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?$")

# A backward jump in a time-only block smaller than this is an artifact, not a
# midnight crossing: AFK entries are backdated a second or two before the
# previous entry's end (see the tracker's idle-backdating logic), and counting
# each as a new day used to scatter one real day across several dates.
AFK_BACKDATE_SLOP_SEC = 120


def parse_duration(s: str) -> int:
    s = (s or "").strip()
    m = DURATION_RE.match(s)
    if not m or not s:
        return 0
    h, mi, se = m.groups()
    return int(h or 0) * 3600 + int(mi or 0) * 60 + int(se or 0)


def parse_time(s: str) -> int:
    h, m, se = s.split(":")
    return int(h) * 3600 + int(m) * 60 + int(se)


def parse_clock(s: str):
    """Parse a 'YYYY-MM-DD HH:MM:SS' or bare 'HH:MM:SS' timestamp.

    Returns (date_str_or_None, seconds_into_day). New-format entries carry an
    explicit date; legacy entries are time-only and yield None for the date.
    """
    s = s.strip()
    m = DATETIME_RE.match(s)
    if m:
        return m.group(1), parse_time(m.group(2))
    if TIME_RE.match(s):
        return None, parse_time(s)
    raise ValueError(f"unrecognized timestamp: {s!r}")


def parse_log(path: Path):
    """
    Returns list of entries:
      {date, start_sec, end_sec, status, app, window, duration_sec}

    Three entry shapes are recognised:
      * legacy single-line bracketed FOCUS_END entries (carry an explicit date)
      * dated multi-line blocks (current tracker + repaired history; the start
        and End lines carry an explicit date, so no guessing is needed)
      * legacy time-only multi-line blocks (no date) — these predate the
        date-logging fix and can only be dated heuristically.

    For time-only blocks the date is inferred by a forward pass that advances
    the day on a genuine backward time jump (a real midnight crossing is a huge
    jump; tiny AFK backdate artifacts below AFK_BACKDATE_SLOP_SEC are ignored).
    Any explicitly-dated entry resyncs current_date exactly, so this heuristic
    only ever affects the legacy time-only stretch of the log. The trailing
    mtime anchor below is a no-op once the log ends in dated entries.
    """
    entries = []
    current_date = None
    last_end_sec = -1
    silent_gaps = []  # (entry_index_after_gap, gap_seconds) where heuristic did NOT fire

    with open(path, "r", encoding="utf-8", errors="replace") as f:
        lines = f.readlines()

    n = len(lines)
    i = 0
    while i < n:
        line = lines[i].rstrip("\n")

        m = OLD_FORMAT_RE.match(line)
        if m:
            d_str, end_t, app, window, dur = m.groups()
            try:
                d_obj = datetime.strptime(d_str, "%Y-%m-%d").date()
                end_sec = parse_time(end_t)
                dur_s = int(dur)
                start_sec = max(0, end_sec - dur_s)
                entries.append({
                    "date": d_str,
                    "start_sec": start_sec,
                    "end_sec": end_sec,
                    "status": "Active",
                    "app": app.strip(),
                    "window": window.strip(),
                    "duration_sec": dur_s,
                })
                current_date = d_obj
                last_end_sec = end_sec
            except Exception:
                pass
            i += 1
            continue

        if line.startswith("-----"):
            block = []
            j = i + 1
            while j < n and len(block) < 6 and not lines[j].startswith("-----"):
                block.append(lines[j].rstrip("\n"))
                j += 1

            head = block[0].strip() if block else ""
            valid = (
                len(block) == 6
                and (TIME_RE.match(head) or DATETIME_RE.match(head))
                and block[1].startswith("Status:")
                and block[2].startswith("Window:")
                and block[3].startswith("App:")
                and block[4].startswith("End:")
                and block[5].startswith("Duration:")
            )
            if valid and current_date is not None:
                try:
                    d0, start_sec = parse_clock(block[0])
                    status = block[1].split(":", 1)[1].strip()
                    window = block[2].split(":", 1)[1].strip()
                    app = block[3].split(":", 1)[1].strip()
                    _, end_sec = parse_clock(block[4].split(":", 1)[1])
                    dur_s = parse_duration(block[5].split(":", 1)[1])

                    if d0 is not None:
                        # Explicit date — trust it and resync the cursor.
                        current_date = datetime.strptime(d0, "%Y-%m-%d").date()
                    elif start_sec < last_end_sec - AFK_BACKDATE_SLOP_SEC:
                        current_date = current_date + timedelta(days=1)
                    elif last_end_sec >= 0 and start_sec > last_end_sec:
                        silent_gaps.append((len(entries), start_sec - last_end_sec))

                    if end_sec < start_sec:
                        end_sec = 86399  # clip cross-midnight overflow

                    entries.append({
                        "date": current_date.isoformat(),
                        "start_sec": start_sec,
                        "end_sec": end_sec,
                        "status": status,
                        "app": app,
                        "window": window,
                        "duration_sec": dur_s,
                    })
                    last_end_sec = end_sec
                except Exception:
                    pass
            i = j if j > i else i + 1
            continue

        i += 1

    # Anchor end of file to mtime date, inserting rollovers in the largest gaps.
    try:
        mtime_date = datetime.fromtimestamp(path.stat().st_mtime).date()
    except OSError:
        mtime_date = None

    if mtime_date and entries:
        last_date = datetime.strptime(entries[-1]["date"], "%Y-%m-%d").date()
        delta_days = (mtime_date - last_date).days
        if delta_days > 0 and silent_gaps:
            silent_gaps.sort(key=lambda g: -g[1])
            insert_at = sorted(g[0] for g in silent_gaps[:delta_days])
            cursor = 0
            shift = 0
            for idx in range(len(entries)):
                while cursor < len(insert_at) and insert_at[cursor] <= idx:
                    shift += 1
                    cursor += 1
                if shift:
                    d = datetime.strptime(entries[idx]["date"], "%Y-%m-%d").date()
                    entries[idx]["date"] = (d + timedelta(days=shift)).isoformat()

    return entries


def aggregate_by_day(entries):
    by_day = defaultdict(list)
    for e in entries:
        by_day[e["date"]].append(e)
    for k in by_day:
        by_day[k].sort(key=lambda x: x["start_sec"])
    return dict(by_day)


def day_summary(day_entries):
    total_active = sum(e["duration_sec"] for e in day_entries if e["status"] == "Active")
    total_afk = sum(e["duration_sec"] for e in day_entries if e["status"] == "AFK")

    apps = defaultdict(int)
    windows = defaultdict(int)
    for e in day_entries:
        if e["status"] == "Active":
            apps[e["app"]] += e["duration_sec"]
            windows[(e["app"], e["window"])] += e["duration_sec"]

    return {
        "total_active": total_active,
        "total_afk": total_afk,
        "top_apps": [{"app": a, "seconds": s} for a, s in sorted(apps.items(), key=lambda x: -x[1])],
        "top_windows": [
            {"app": a, "window": w, "seconds": s}
            for (a, w), s in sorted(windows.items(), key=lambda x: -x[1])[:30]
        ],
    }


INDEX_HTML = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Window Tracker</title>
<link rel="icon" type="image/png" href="/logo.png">
<style>
:root {
  --bg: #0f1115;
  --panel: #181a20;
  --border: #25282f;
  --fg: #e6e8eb;
  --muted: #8a8f99;
  --accent: #6ea1ff;
  --afk-a: #3a3d44;
  --afk-b: #2a2d33;
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; height: 100%; }
body {
  background: var(--bg);
  color: var(--fg);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 13px;
  display: flex;
  flex-direction: column;
}
header {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 10px 18px;
  background: var(--panel);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
header h1 { font-size: 14px; margin: 0; font-weight: 600; letter-spacing: 0.02em; }
header .logo { height: 22px; width: 22px; border-radius: 5px; display: block; margin-right: -8px; }
.date-nav, .zoom-nav { display: flex; align-items: center; gap: 6px; }
.date-nav button, .date-nav input[type="date"], .zoom-nav button {
  background: var(--bg);
  color: var(--fg);
  border: 1px solid var(--border);
  padding: 5px 10px;
  border-radius: 4px;
  font: inherit;
  cursor: pointer;
  color-scheme: dark;
}
.date-nav button:hover, .zoom-nav button:hover { background: var(--border); }
.date-nav button:disabled { opacity: 0.4; cursor: not-allowed; }
.zoom-nav button { min-width: 28px; }
.stats { display: flex; gap: 20px; margin-left: auto; color: var(--muted); }
.stats strong { color: var(--fg); margin-left: 6px; font-variant-numeric: tabular-nums; }
main {
  flex: 1;
  display: grid;
  grid-template-columns: 420px 1fr;
  overflow: hidden;
  min-height: 0;
}
.timeline-panel {
  overflow: auto;
  position: relative;
  background: var(--bg);
}
.timeline {
  position: relative;
  margin: 0 12px 12px 50px;
  padding-top: 4px;
}
.hour-row {
  position: relative;
  border-top: 1px solid var(--border);
}
.hour-row:last-child { border-bottom: 1px solid var(--border); }
.hour-row .hour-label {
  position: absolute;
  left: -50px;
  top: -7px;
  width: 42px;
  text-align: right;
  color: var(--muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.entry {
  position: absolute;
  left: 0;
  right: 0;
  border-radius: 2px;
  cursor: pointer;
  font-size: 10px;
  padding: 1px 5px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: rgba(255,255,255,0.95);
  border: 1px solid rgba(0,0,0,0.25);
  line-height: 1.3;
}
.entry.afk {
  background: repeating-linear-gradient(
    45deg, var(--afk-a), var(--afk-a) 5px,
    var(--afk-b) 5px, var(--afk-b) 10px
  );
  color: var(--muted);
}
.entry:hover { outline: 2px solid var(--accent); z-index: 10; }
.side-panel {
  overflow: auto;
  padding: 14px 20px;
  border-right: 1px solid var(--border);
}
.side-panel h2 {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  margin: 0 0 8px 0;
  font-weight: 600;
}
.section { margin-bottom: 24px; }
.bar-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  padding: 1px 0;
  font-size: 12px;
}
.label-wrap {
  position: relative;
  padding: 5px 8px;
  border-radius: 3px;
  overflow: hidden;
  min-width: 0;
}
.bar {
  position: absolute;
  left: 0; top: 0; bottom: 0;
  border-radius: 3px;
  z-index: 0;
}
.label {
  position: relative;
  z-index: 1;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.duration {
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  padding-right: 4px;
}
.popup {
  position: fixed;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 5px;
  padding: 8px 12px;
  max-width: 420px;
  box-shadow: 0 6px 20px rgba(0,0,0,0.5);
  pointer-events: none;
  z-index: 100;
  font-size: 12px;
}
.popup .pp-app { font-weight: 600; }
.popup .pp-window { color: var(--muted); margin-top: 3px; word-break: break-word; white-space: normal; }
.popup .pp-time { color: var(--muted); font-variant-numeric: tabular-nums; margin-top: 5px; }
.empty { color: var(--muted); padding: 12px 0; font-size: 12px; }
</style>
</head>
<body>
<header>
  <img class="logo" src="/logo.png" alt="">
  <h1>Window Tracker</h1>
  <div class="date-nav">
    <button id="prev" title="Previous day">‹</button>
    <input type="date" id="date">
    <button id="next" title="Next day">›</button>
    <button id="latest">Latest</button>
  </div>
  <div class="zoom-nav">
    <button id="zoom-out" title="Zoom out (Ctrl+−)">−</button>
    <button id="zoom-reset" title="Reset zoom">1×</button>
    <button id="zoom-in" title="Zoom in (Ctrl++)">+</button>
  </div>
  <div class="stats">
    <div>Active <strong id="stat-active">—</strong></div>
    <div>AFK <strong id="stat-afk">—</strong></div>
    <div>Tracked <strong id="stat-tracked">—</strong></div>
  </div>
</header>
<main>
  <div class="side-panel">
    <div class="section">
      <h2>Top Apps</h2>
      <div id="top-apps"></div>
    </div>
    <div class="section">
      <h2>Top Windows</h2>
      <div id="top-windows"></div>
    </div>
  </div>
  <div class="timeline-panel">
    <div class="timeline" id="timeline"></div>
  </div>
</main>
<div id="popup" class="popup" style="display:none"></div>
<script>
let pxPerMin = 3; // 180px per hour column at default zoom
const MIN_PX_PER_MIN = 0.5;
const MAX_PX_PER_MIN = 30;
const REFRESH_MS = 60000; // auto-refresh records every minute
const SHADE_STEP = 0.05;  // oklch lightness between shades of one hue family
const TINT_LIFT = 0.10;   // bar fills are drawn at low alpha; lift them to compensate
const TEXT_FLIP_L = 0.54; // above this lightness a block takes dark label text
let lastEntries = [];
const $ = id => document.getElementById(id);

const fmtDuration = s => {
  s = Math.round(s);
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s/60) + 'm ' + (s%60) + 's';
  return Math.floor(s/3600) + 'h ' + Math.floor((s%3600)/60) + 'm';
};
const fmtTime = s => {
  const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), se = s%60;
  return String(h).padStart(2,'0') + ':' + String(m).padStart(2,'0') + ':' + String(se).padStart(2,'0');
};
const escape = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// --- Palette ---------------------------------------------------------------
// An app's colour is still derived purely from its name, so it stays stable
// across days and machines. What the config controls is not which colours
// exist but the shape of the space they're drawn from: where it's centred
// (base), how it fans out (scheme, spread), how vivid it is (preset), how
// finely it's divided (steps, shades), and how names map onto it (seed).

// Hue offsets from the base, in degrees. Each entry is one family an app can
// land in; 'rainbow' reproduces the original full-circle behaviour.
const SCHEMES = {
  'monochrome': [0],
  'analogous': [-30, 0, 30],
  'complementary': [0, 180],
  'split-complementary': [0, 150, 210],
  'triadic': [0, 120, 240],
  'tetradic': [0, 90, 180, 270],
  'rainbow': [0, 45, 90, 135, 180, 225, 270, 315],
};

// oklch lightness/chroma. oklch rather than hsl because perceived lightness
// there holds steady across the hue circle — in hsl a yellow block at 42%
// lightness burns out while a blue one at the same value goes nearly black, so
// no single pair of numbers can describe a whole palette. Each lightness below
// is set so all its shades clear 4.5:1 against the label colour TEXT_FLIP_L
// gives them; moving one means re-checking it against SHADE_STEP and the flip.
const PRESETS = {
  'vivid': { l: 0.45, c: 0.15 },
  'muted': { l: 0.46, c: 0.07 },
  'pastel': { l: 0.72, c: 0.09 },
  'earthy': { l: 0.46, c: 0.06 },
  'neon': { l: 0.70, c: 0.24 },
};

// Defaults reproduce the original full circle of hues, so the palette only
// changes for people who ask it to. steps/shades are high on purpose: coarser
// quantisation looks tidier but starts handing two apps the *same* colour, and
// this grid is where that hit zero on a 40-app log. The seed is not special —
// every value is an equally arbitrary shuffle of names onto slots — but it was
// searched for rather than guessed: it's the one that left no two apps in that
// log sharing a colour while keeping the busiest few furthest apart. The
// default seed of 0 put the two heaviest both in green, which is the one
// failure a palette can't argue its way out of.
const THEME_DEFAULTS = {
  base: '#6ea1ff', scheme: 'rainbow', preset: 'vivid',
  spread: 30, steps: 16, shades: 4, seed: 323,
};

const OKLCH = !!(window.CSS && window.CSS.supports('color', 'oklch(0.5 0.1 200)'));

function baseHue(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const s = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1];
  const lin = i => {
    const v = parseInt(s.slice(i * 2, i * 2 + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const r = lin(0), g = lin(1), b = lin(2);
  // sRGB -> OKLab (Ottosson's matrices). Worth the arithmetic: hsl and oklch
  // disagree about where a hue sits by up to ~45deg, so converting properly is
  // what makes the rendered palette actually centre on the colour the user named.
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
  return (Math.atan2(bb, a) * 180 / Math.PI + 360) % 360;
}

function normalizeTheme(raw) {
  const src = Object.assign({}, THEME_DEFAULTS, raw || {});
  const num = (v, fb, lo, hi) =>
    typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb;
  if (!SCHEMES[src.scheme]) console.warn('unknown scheme:', src.scheme);
  if (!PRESETS[src.preset]) console.warn('unknown preset:', src.preset);
  const preset = PRESETS[src.preset] || PRESETS[THEME_DEFAULTS.preset];
  const hue = baseHue(src.base);
  if (hue === null) console.warn('unparseable base colour:', src.base);
  return {
    hue: hue === null ? baseHue(THEME_DEFAULTS.base) : hue,
    anchors: SCHEMES[src.scheme] || SCHEMES[THEME_DEFAULTS.scheme],
    l: preset.l,
    c: preset.c,
    spread: num(src.spread, THEME_DEFAULTS.spread, 0, 180),
    steps: Math.round(num(src.steps, THEME_DEFAULTS.steps, 1, 24)),
    shades: Math.round(num(src.shades, THEME_DEFAULTS.shades, 1, 6)),
    seed: num(src.seed, 0, -1e9, 1e9),
  };
}

let theme = normalizeTheme(THEME_DEFAULTS);

function hash32(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  // Avalanche the accumulator (MurmurHash3's finalizer). A plain 31-multiplier
  // leaves names that differ by one character with neighbouring low bits, which
  // went unnoticed across a full hue circle but would visibly pair them up in a
  // narrow scheme where a slot is only a few degrees wide.
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function appTone(name) {
  const t = theme;
  const h = hash32(name + ' ' + t.seed);
  // Three independent choices, taken from disjoint bit ranges so they don't
  // correlate: which family, where in it, and how light.
  const family = t.anchors[h % t.anchors.length];
  const slot = (h >>> 8) % t.steps;
  const shade = (h >>> 20) % t.shades;
  // Shading is a second axis on purpose — inside a narrow family there aren't
  // enough distinguishable hues to separate a day's worth of apps on hue alone.
  const offset = t.steps > 1 ? (slot / (t.steps - 1) - 0.5) * t.spread : 0;
  return {
    h: (t.hue + family + offset + 720) % 360,
    l: t.l + (shade - (t.shades - 1) / 2) * SHADE_STEP,
    c: t.c,
  };
}

function toneCss(tone, alpha = 1) {
  const l = alpha < 1 ? tone.l + TINT_LIFT : tone.l;
  if (!OKLCH) {
    // Pre-2023 browsers: hue means something different in hsl, so this drifts
    // from the configured base. Still better than unpainted blocks.
    return `hsl(${tone.h} ${Math.round(tone.c * 380)}% ${Math.round(l * 88)}% / ${alpha})`;
  }
  return `oklch(${l.toFixed(3)} ${tone.c.toFixed(3)} ${tone.h.toFixed(1)} / ${alpha})`;
}

const appColor = (name, alpha = 1) => toneCss(appTone(name), alpha);

let availableDates = [];
let currentDate = null;

async function loadDates() {
  const r = await fetch('/api/dates');
  availableDates = (await r.json()).dates;
}

async function loadTheme() {
  try {
    theme = normalizeTheme(await (await fetch('/api/theme')).json());
  } catch (err) {
    console.warn('theme fetch failed, keeping defaults:', err);
  }
}

async function loadDay(date) {
  const r = await fetch('/api/day?date=' + encodeURIComponent(date));
  render(await r.json());
}

async function refresh() {
  // Re-fetch the date list (a new day may have appeared) and reload the
  // current day's records. Scroll and zoom are preserved across the rebuild.
  // The palette rides along so config edits land without reloading the page.
  const wasLatest = currentDate === availableDates[availableDates.length - 1];
  await Promise.all([loadTheme(), loadDates()]);
  if (!availableDates.length) return;
  if (wasLatest || !availableDates.includes(currentDate)) {
    setDate(availableDates[availableDates.length - 1]);
  } else {
    loadDay(currentDate);
  }
}

function computeColumns(entries) {
  // Greedy interval colouring: walk entries in time order, group each run of
  // mutually-overlapping entries into a cluster, and assign every entry the
  // first column whose previous entry has already ended. Returns a Map from
  // entry -> {index, count} where count is the cluster's column total.
  const layout = new Map();
  const sorted = entries.slice().sort((a, b) =>
    a.start_sec - b.start_sec || a.end_sec - b.end_sec);
  let cluster = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    if (!cluster.length) return;
    const colEnds = [];  // running end_sec per column
    for (const e of cluster) {
      let idx = colEnds.findIndex(end => end <= e.start_sec);
      if (idx === -1) idx = colEnds.length;
      colEnds[idx] = e.end_sec;
      layout.set(e, { index: idx });
    }
    for (const e of cluster) layout.get(e).count = colEnds.length;
    cluster = [];
  };
  for (const e of sorted) {
    if (e.start_sec >= clusterEnd) { flush(); clusterEnd = e.end_sec; }
    else clusterEnd = Math.max(clusterEnd, e.end_sec);
    cluster.push(e);
  }
  flush();
  return layout;
}

function buildTimeline(entries) {
  lastEntries = entries;
  const tl = $('timeline');
  tl.innerHTML = '';
  const rowHeight = 60 * pxPerMin;
  for (let h = 0; h < 24; h++) {
    const row = document.createElement('div');
    row.className = 'hour-row';
    row.style.height = rowHeight + 'px';
    const lbl = document.createElement('div');
    lbl.className = 'hour-label';
    lbl.textContent = String(h).padStart(2,'0') + ':00';
    row.appendChild(lbl);
    tl.appendChild(row);
  }
  // Entries can overlap in time — an AFK block is backdated to when input
  // stopped (now - idle_time), so it often starts before a neighbouring entry
  // ends. Absolutely-positioned blocks are painted in start order, so without
  // this a later block would cover and hide most of an earlier one (the covered
  // block only revealed its true height on hover, via the z-index bump). Lay
  // each cluster of mutually-overlapping entries out in side-by-side columns
  // like a calendar; non-overlapping entries keep the full width.
  const layout = computeColumns(entries);

  for (const e of entries) {
    const div = document.createElement('div');
    div.className = 'entry' + (e.status === 'AFK' ? ' afk' : '');
    const top = (e.start_sec / 60) * pxPerMin;
    const height = Math.max(2, ((e.end_sec - e.start_sec) / 60) * pxPerMin);
    div.style.top = top + 'px';
    div.style.height = height + 'px';
    const col = layout.get(e);
    if (col && col.count > 1) {
      div.style.left = (col.index / col.count * 100) + '%';
      div.style.width = (100 / col.count) + '%';
      div.style.right = 'auto';
    }
    if (e.status !== 'AFK') {
      const tone = appTone(e.app || '?');
      div.style.background = toneCss(tone);
      // .entry's white label only holds up on the darker half of the range,
      // which the lighter presets leave entirely.
      if (tone.l > TEXT_FLIP_L) div.style.color = 'rgba(0,0,0,0.85)';
    }
    if (height > 12) {
      div.textContent = (e.status === 'AFK' ? '⏸ AFK' : (e.app || '?'))
        + (height > 22 ? '  •  ' + (e.window || '') : '');
    }
    div.addEventListener('mouseenter', ev => showPopup(ev, e));
    div.addEventListener('mousemove', positionPopup);
    div.addEventListener('mouseleave', hidePopup);
    tl.appendChild(div);
  }
}

function setZoom(newPx, anchorClientY) {
  newPx = Math.max(MIN_PX_PER_MIN, Math.min(MAX_PX_PER_MIN, newPx));
  if (newPx === pxPerMin) return;
  const panel = document.querySelector('.timeline-panel');
  const rect = panel.getBoundingClientRect();
  const anchor = anchorClientY != null ? (anchorClientY - rect.top) : rect.height / 2;
  const minuteAtAnchor = (panel.scrollTop + anchor) / pxPerMin;
  pxPerMin = newPx;
  buildTimeline(lastEntries);
  panel.scrollTop = minuteAtAnchor * pxPerMin - anchor;
}

function showPopup(ev, e) {
  const p = $('popup');
  p.innerHTML = `
    <div class="pp-app">${e.status === 'AFK' ? '⏸ AFK' : escape(e.app || '?')}</div>
    <div class="pp-window">${escape(e.window || '')}</div>
    <div class="pp-time">${fmtTime(e.start_sec)} → ${fmtTime(e.end_sec)} • ${fmtDuration(e.duration_sec)}</div>
  `;
  p.style.display = 'block';
  positionPopup(ev);
}
function positionPopup(ev) {
  const p = $('popup');
  const w = p.offsetWidth, h = p.offsetHeight;
  p.style.left = Math.min(ev.clientX + 14, window.innerWidth - w - 8) + 'px';
  p.style.top = Math.min(ev.clientY + 14, window.innerHeight - h - 8) + 'px';
}
function hidePopup() { $('popup').style.display = 'none'; }

function buildBars(containerId, items, getLabel, getColorKey) {
  const c = $(containerId);
  c.innerHTML = '';
  if (!items.length) {
    c.innerHTML = '<div class="empty">No data</div>';
    return;
  }
  const max = items[0].seconds;
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'bar-row';
    const wrap = document.createElement('div');
    wrap.className = 'label-wrap';
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.style.width = (item.seconds / max * 100) + '%';
    const key = getColorKey(item);
    bar.style.background = appColor(key, 0.18);
    bar.style.borderLeft = '2px solid ' + appColor(key);
    const lbl = document.createElement('div');
    lbl.className = 'label';
    lbl.textContent = getLabel(item);
    lbl.title = getLabel(item);
    wrap.appendChild(bar);
    wrap.appendChild(lbl);
    const dur = document.createElement('div');
    dur.className = 'duration';
    dur.textContent = fmtDuration(item.seconds);
    row.appendChild(wrap);
    row.appendChild(dur);
    c.appendChild(row);
  }
}

function render(data) {
  const s = data.summary || {};
  $('stat-active').textContent = fmtDuration(s.total_active || 0);
  $('stat-afk').textContent = fmtDuration(s.total_afk || 0);
  $('stat-tracked').textContent = fmtDuration((s.total_active || 0) + (s.total_afk || 0));
  buildTimeline(data.entries || []);
  buildBars('top-apps', (s.top_apps || []).slice(0, 15), x => x.app, x => x.app);
  buildBars('top-windows', s.top_windows || [], x => x.window || '(no title)', x => x.app);
  updateNavButtons();
}

function updateNavButtons() {
  const idx = availableDates.indexOf(currentDate);
  $('prev').disabled = idx <= 0;
  $('next').disabled = idx === -1 || idx >= availableDates.length - 1;
}

function setDate(d) {
  if (!d) return;
  currentDate = d;
  $('date').value = d;
  loadDay(d);
}
function shiftDate(delta) {
  const idx = availableDates.indexOf(currentDate);
  if (idx === -1) return;
  const n = idx + delta;
  if (n < 0 || n >= availableDates.length) return;
  setDate(availableDates[n]);
}

document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  if (e.ctrlKey && (e.key === '=' || e.key === '+')) { e.preventDefault(); setZoom(pxPerMin * 1.25); }
  else if (e.ctrlKey && e.key === '-') { e.preventDefault(); setZoom(pxPerMin / 1.25); }
  else if (e.ctrlKey && e.key === '0') { e.preventDefault(); setZoom(3); }
  else if (e.key === 'ArrowLeft') shiftDate(-1);
  else if (e.key === 'ArrowRight') shiftDate(1);
});

(async function init() {
  await Promise.all([loadTheme(), loadDates()]);
  if (!availableDates.length) {
    $('timeline').innerHTML = '<div class="empty" style="padding:40px 20px;">No data found in log</div>';
    return;
  }
  setDate(availableDates[availableDates.length - 1]);
  $('prev').onclick = () => shiftDate(-1);
  $('next').onclick = () => shiftDate(1);
  $('latest').onclick = () => setDate(availableDates[availableDates.length - 1]);
  $('date').onchange = e => {
    if (availableDates.includes(e.target.value)) setDate(e.target.value);
    else setDate(currentDate);
  };
  $('zoom-in').onclick = () => setZoom(pxPerMin * 1.25);
  $('zoom-out').onclick = () => setZoom(pxPerMin / 1.25);
  $('zoom-reset').onclick = () => setZoom(3);

  const panel = document.querySelector('.timeline-panel');
  panel.addEventListener('wheel', e => {
    if (e.ctrlKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1/1.15;
      setZoom(pxPerMin * factor, e.clientY);
    }
  }, { passive: false });

  // Auto-scroll timeline to first entry of the day
  setTimeout(() => {
    const first = document.querySelector('.entry');
    if (first) first.scrollIntoView({block: 'center'});
  }, 100);

  setInterval(refresh, REFRESH_MS);
})();
</script>
</body>
</html>
"""


class Cache:
    def __init__(self, log_path: Path):
        self.log_path = log_path
        self.mtime = 0.0
        self.by_day: dict = {}
        self.dates: list = []

    def refresh(self):
        try:
            mt = self.log_path.stat().st_mtime
        except OSError:
            return
        if mt == self.mtime:
            return
        t0 = datetime.now()
        entries = parse_log(self.log_path)
        self.by_day = aggregate_by_day(entries)
        self.dates = sorted(self.by_day.keys())
        self.mtime = mt
        elapsed = (datetime.now() - t0).total_seconds()
        print(
            f"[parser] {len(entries)} entries across {len(self.dates)} days in {elapsed:.2f}s",
            file=sys.stderr,
        )


class Handler(BaseHTTPRequestHandler):
    cache: Cache = None
    config_path: Path = DEFAULT_CONFIG

    def _send(self, body: bytes, content_type: str, status: int = 200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_json(self, payload, status: int = 200):
        self._send(json.dumps(payload).encode("utf-8"), "application/json", status)

    def do_GET(self):
        url = urlparse(self.path)
        qs = parse_qs(url.query)

        if url.path == "/":
            self._send(INDEX_HTML.encode("utf-8"), "text/html; charset=utf-8")
            return

        if url.path == "/logo.png":
            data = load_logo()
            if not data:
                self._send(b"not found", "text/plain", 404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "max-age=86400")
            self.end_headers()
            self.wfile.write(data)
            return

        # Answered before the cache refresh — the palette doesn't depend on the
        # log, and the page polls this on every refresh tick.
        if url.path == "/api/theme":
            self._send_json(load_theme(self.config_path))
            return

        self.cache.refresh()

        if url.path == "/api/dates":
            self._send_json({"dates": self.cache.dates})
            return

        if url.path == "/api/day":
            d = (qs.get("date") or [None])[0]
            entries = self.cache.by_day.get(d, [])
            self._send_json({
                "date": d,
                "entries": entries,
                "summary": day_summary(entries),
            })
            return

        self._send(b"not found", "text/plain", 404)

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[http] {self.address_string()} - {fmt % args}\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--log", type=Path, default=DEFAULT_LOG)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    args = ap.parse_args()

    if not args.log.exists():
        print(f"Log file not found: {args.log}", file=sys.stderr)
        sys.exit(1)

    cache = Cache(args.log)
    cache.refresh()
    Handler.cache = cache
    Handler.config_path = args.config

    server = HTTPServer((args.host, args.port), Handler)
    suffix = "" if args.config.exists() else " (absent — palette defaults)"
    print(f"Window Tracker UI", file=sys.stderr)
    print(f"  Log:     {args.log}", file=sys.stderr)
    print(f"  Config:  {args.config}{suffix}", file=sys.stderr)
    print(f"  Serving: http://{args.host}:{args.port}", file=sys.stderr)
    print(f"  Ctrl+C to stop", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.", file=sys.stderr)


if __name__ == "__main__":
    main()
