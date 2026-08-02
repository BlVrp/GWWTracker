"""The focus log's on-disk format: how the tracker writes it, how the UI reads it.

Both halves live in one module on purpose. The log is the only contract between
the daemon and the dashboard, and users have logs going back months — a change
to the writer that the parser doesn't understand is a data-loss bug. Keeping
`render_entry` next to `parse_log` makes that pairing hard to miss.

Three entry shapes are readable; only the first is ever written.

    -----------------------            current — dated multi-line block
    2026-08-02 09:14:02
    Status: Active
    Window: README.md - gnome-window-tracker
    App: Code
    End: 2026-08-02 09:31:47
    Duration: 17m 45s

    -----------------------            legacy — same block, time-only stamps
    09:14:02
    ...

    [2026-08-02 09:31:47] FOCUS_END | App: Code | Window: … | Duration: 1065s
"""
import re
from datetime import datetime, timedelta
from pathlib import Path

ENTRY_SEPARATOR = "-----------------------"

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


# --- Writing ---------------------------------------------------------------

def format_dt(dt: datetime) -> str:
    """Format full date + time.

    The date is logged on every timestamp so the UI never has to guess which
    calendar day an entry belongs to.
    """
    return dt.strftime("%Y-%m-%d %H:%M:%S")


def format_duration(seconds: float) -> str:
    """Format duration in human-readable form. `parse_duration` reads this back."""
    if seconds < 60:
        return f"{seconds:.0f}s"
    elif seconds < 3600:
        mins = seconds // 60
        secs = seconds % 60
        return f"{mins:.0f}m {secs:.0f}s"
    else:
        hours = seconds // 3600
        mins = (seconds % 3600) // 60
        return f"{hours:.0f}h {mins:.0f}m"


def render_entry(status: str, window: str, app: str,
                 start_time: datetime, end_time: datetime) -> str:
    """Render one completed entry as a log block, without a trailing newline."""
    duration = (end_time - start_time).total_seconds()
    return f"""{ENTRY_SEPARATOR}
{format_dt(start_time)}
Status: {status}
Window: {window}
App: {app}
End: {format_dt(end_time)}
Duration: {format_duration(duration)}"""


# --- Reading ---------------------------------------------------------------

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
            # A dated block carries its own date and needs no running cursor.
            # Requiring one here meant a log made only of current-format blocks
            # — i.e. every log started after dates were added — parsed as empty,
            # because current_date was only ever set from inside this branch.
            # Time-only blocks still need the cursor and are still skipped
            # without it; there is nothing to date them against.
            if valid and (current_date is not None or DATETIME_RE.match(head)):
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
