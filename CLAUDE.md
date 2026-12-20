# CLAUDE.md

Guidance for agents working in this repo.

## What this is

A local activity tracker for GNOME/Wayland. No build step, no virtualenv, no
third-party packages — standard library everywhere except one module.

[window-tracker.py](window-tracker.py) and
[window-tracker-ui.py](window-tracker-ui.py) at the repo root are **thin shims**
that import and call `main()`. They stay where they are because install.sh bakes
their paths into the generated systemd unit and the launcher `pkill`s on them;
put real code in the package instead.

```
windowtracker/
  paths.py        every filesystem location, in one place
  logformat.py    the log format: render_entry (writer) + parse_log (reader)
  tracker/
    desktop.py    AT-SPI + Mutter IdleMonitor — the ONLY module importing `gi`
    daemon.py     focus/AFK state machine and the poll loop
  ui/
    server.py     routes, the mtime-keyed parse Cache, the CLI
    assets.py     static/ path resolution, content types, traversal guard
    aggregate.py  per-day totals, top apps, top windows
    config.py     reads/writes ~/.config/window-tracker/ui.json
    static/       the pages themselves — index.html, settings.html, css/, js/
```

The page is served **off disk**, so a CSS or JS edit needs a browser refresh,
not a server restart. Two pages: `index.html` (dashboard) and `settings.html`,
reached by the gear in the header.

The API is `/api/dates`, `/api/day?date=`, and `/api/settings` (GET reads
`ui.json`, POST merges top-level blocks into it). **Python knows nothing about
the settings themselves** — it moves JSON in and out and checks only that the
document is an object of objects. Every default, bound and fallback lives in
the page, one module per block: `theme` in
[js/palette.js](windowtracker/ui/static/js/palette.js) (`THEME_DEFAULTS`,
`normalizeTheme`), `dashboard` in
[js/config.js](windowtracker/ui/static/js/config.js) (`DASHBOARD_DEFAULTS`,
`normalizeDashboard`), and `colors` in
[js/colors.js](windowtracker/ui/static/js/colors.js) (`COLOR_VARS`,
`normalizeColors`). Adding a knob means touching one of those and the `FIELDS`
table in `js/settings.js` — never `ui/config.py`.

The `colors` block is the one that nests: a full set per appearance mode, since
light and dark need different values. Its defaults are the exception to
"defaults live in JS" — they are read back out of the stylesheet
(`colorDefaults`), so base.css stays the only place a default colour is
written, and a property is set on `:root` only where the config overrides one.

Supporting pieces: [install.sh](install.sh) renders the `.in` templates into a
per-user systemd unit and a desktop entry that point back at this clone —
nothing is copied into system directories, so the working tree *is* the
installation.

## Code style

**DRY.** Before adding a function, check whether an existing one covers it.
Duplicated parsing, formatting, or layout logic should be factored into a
shared helper — e.g. duration/time formatting lives in one place per module, not
inlined at each call site. Anything the daemon and the dashboard both need to
agree on belongs in `logformat.py`; that module is the contract between them.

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
  the UI; `gi` only in `tracker/desktop.py`. Keep it that way — everything else
  stays importable on a machine with no GNOME session.
- Front-end is plain ES modules loaded over `http://`, so there is no bundler
  and no transpiler. Import with explicit `./name.js` paths. The one exception
  is `js/preflight.js`, a classic blocking script that has to run before first
  paint — see its header comment before changing how it loads.
- Colours come from the custom properties in `css/base.css`; dark is the base
  and `:root[data-theme="light"]` overrides it, and the `colors` config block
  overrides *that* with inline properties on `:root`. Never hardcode a colour
  outside base.css unless it is relative to a *block's own* fill rather than the
  page (`paintBlock`'s two label colours and the `.entry` border are the
  legitimate cases) — a hardcoded page colour survives none of the three layers.
  Anything drawn at low alpha also has to tell `palette.js` which surface it
  lands on via `setSurface`, because the tint correction changes sign.
- Range inputs are drawn by `css/settings.css` from scratch, not by
  `accent-color`, so the knob, the filled track and the groove can be three
  different colours. Chromium has no `::-moz-range-progress`, so the filled part
  is a gradient stop at `--fill`, which `js/settings.js` sets from the value —
  a new slider has to set it too or it renders empty.
- Scrollbars are the same bargain in `css/base.css`: styling any one
  `::-webkit-scrollbar` part opts the whole scrollbar out of the browser's
  rendering, so the knob, the track *and* the arrow buttons all have to be drawn
  there or they vanish. The arrows are `conic-gradient` wedges because `mask` is
  ignored on those pseudo-elements and a data-URI SVG can't read a custom
  property.
- Anything that waits on the server goes through `js/loading.js`
  (`showLoading` / `showFailed` / `hideLoading`, and `activityMarker` for
  background refreshes). Mark every load, not just the slow ones: the grace
  period in `css/loading.css` is what keeps a cache hit from flashing a
  spinner. Dim with its scrim, never by animating `opacity` on the content —
  Chrome's compositor renders the palette's out-of-gamut oklch colours wrongly
  on an animated layer (the neon preset's blues turn solid yellow).
- Tunables are module-level constants near the top of each file, not literals
  buried in functions.
- Diagnostics go to stderr; the tracker also prints each logged entry to stdout
  so `journalctl` shows it.
- The UI binds `127.0.0.1` by default — keep it that way; there is no auth.
  `POST /api/settings` is the only route that writes, and it leans on that: it
  rejects a foreign `Origin` and requires a JSON content type so a page on
  another site can't quietly reach it. Any new write route needs the same.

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

`logformat.parse_log` accepts three entry shapes: current dated multi-line
blocks, legacy time-only blocks, and legacy single-line `FOCUS_END` lines. Users
have existing logs. If you change what `render_entry` writes, the parser must
keep reading the old shapes — they sit in the same module so the pair is hard to
break by accident.

## Verifying changes

There is no test suite. Exercise changes against a real log:

```bash
# Tracker — restart the service and watch it
systemctl --user restart window-tracker.service
journalctl --user -u window-tracker.service -f

# UI — HTML/CSS/JS come off disk, so a browser refresh is enough.
# Only Python changes need the server restarted:
pkill -f window-tracker-ui.py
./window-tracker-ui-launch.sh
```

When touching `logformat.py`, diff the new parser against the committed one over
a real log before committing — same entry count *and* identical contents:

```bash
git show HEAD:windowtracker/logformat.py > /tmp/old_logformat.py
python3 -c "
import importlib.util, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location('old', '/tmp/old_logformat.py')
old = importlib.util.module_from_spec(spec); spec.loader.exec_module(old)
from windowtracker import logformat as new
log = Path.home() / '.local/share/window-tracker/focus.log'
assert old.parse_log(log) == new.parse_log(log), 'parser output changed'
print('identical')
"
```

Never commit or paste the contents of `focus.log` — it is personal activity
data and is gitignored, as is `.notes/`.
