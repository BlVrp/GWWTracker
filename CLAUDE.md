# CLAUDE.md

Guidance for agents working in this repo.

## What this is

A local activity tracker for GNOME/Wayland. Two standard-library Python files,
no build step, no virtualenv, no third-party packages:

- [window-tracker.py](window-tracker.py) — daemon. Polls AT-SPI for the active
  window and Mutter's `IdleMonitor` D-Bus interface for idle time, appends
  multi-line blocks to `~/.local/share/window-tracker/focus.log`. Requires
  PyGObject (`gi`); this is the *only* non-stdlib dependency in the project.
- [window-tracker-ui.py](window-tracker-ui.py) — dashboard. A `http.server`
  that parses the log, aggregates per day, and serves one self-contained HTML
  page (`INDEX_HTML`, an r-string containing all CSS and JS) plus a small JSON
  API (`/api/dates`, `/api/day?date=`, `/api/theme`). `/api/theme` forwards the
  optional `~/.config/window-tracker/ui.json`; the palette's defaults and
  validation live in the page (`THEME_DEFAULTS`, `normalizeTheme`), so Python
  deliberately knows nothing about the knobs.

Supporting pieces: [install.sh](install.sh) renders the `.in` templates into a
per-user systemd unit and a desktop entry that point back at this clone —
nothing is copied into system directories, so the working tree *is* the
installation.

## Code style

**DRY.** Before adding a function, check whether an existing one covers it.
Duplicated parsing, formatting, or layout logic should be factored into a
shared helper — e.g. duration/time formatting lives in one place per file, not
inlined at each call site. If the same idea appears in both Python files, prefer
keeping the log *format* the single contract between them rather than copying
logic across.

**Comments explain why, not what.** Never restate the code:

```python
# Bad — the code already says this
# Loop over the desktop's children
for i in range(desktop.get_child_count()):
```

Do write a comment when a reader would otherwise ask "why is it done this
way?" — non-obvious ordering, workarounds for AT-SPI/Mutter behaviour,
deliberate accounting choices. The existing comments in `_check_afk_status`
(idle backdating) and `computeColumns` (overlapping-block layout) are the model
to follow: they document reasoning that is not recoverable from the code.

Docstrings: one line for anything self-evident; expand only where the contract
is subtle (`parse_log`, `parse_clock`, `_log_focus_end` are the existing
examples).

## Conventions

- Python 3.10+ syntax is in use (`str | None` unions). Standard library only in
  the UI; `gi` only in the tracker.
- Tunables are module-level constants near the top of each file, not literals
  buried in functions.
- Diagnostics go to stderr; the tracker also prints each logged entry to stdout
  so `journalctl` shows it.
- The UI binds `127.0.0.1` by default — keep it that way; there is no auth.

## Commit messages

A commit subject completes the sentence **"This commit will…"** — imperative
mood, lowercase, no trailing period, and no `fix:`/`feat:` prefixes. Describe
the change's effect, not the files touched.

```
fix overlapping afk blocks hiding each other on the timeline
log dated timestamps, backdate afk start, and auto-refresh ui
add desktop entry setup
```

Not `fixed …`, `fixes …`, `fixing …`, or `changes to window-tracker-ui.py`.
Add a body only when the *why* isn't obvious from the subject.

## Plans live in ROADMAP.md

[ROADMAP.md](ROADMAP.md) is the public statement of direction: **Now / Next /
Considering / Not planned**, no dates. Working notes and open questions stay in
the gitignored `.notes/` — don't promote them into the roadmap unasked.

When a change ships something the roadmap lists, move or delete that item in the
same commit. Don't add items to Now/Next on your own initiative; propose them
and let the user decide.

## Log format is a compatibility surface

`parse_log` accepts three entry shapes: current dated multi-line blocks, legacy
time-only blocks, and legacy single-line `FOCUS_END` lines. Users have existing
logs. If you change what the tracker writes, the parser must keep reading the
old shapes.

## Verifying changes

There is no test suite. Exercise changes against a real log:

```bash
# Tracker — restart the service and watch it
systemctl --user restart window-tracker.service
journalctl --user -u window-tracker.service -f

# UI — the HTML is baked into the process, so restart it, then hard-refresh
pkill -f window-tracker-ui.py
./window-tracker-ui-launch.sh
```

Never commit or paste the contents of `focus.log` — it is personal activity
data and is gitignored, as is `.notes/`.
