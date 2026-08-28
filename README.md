# GNOME Window Tracker

A tiny, dependency-light activity tracker for **GNOME on Wayland**. It logs
which window has focus and for how long, detects when you're away from the
keyboard, and ships a local web dashboard to visualize your day.

No accounts, no cloud, no telemetry — everything stays in a plain text log on
your own machine.

![The dashboard: a vertical timeline of focus blocks beside Top Apps and Top Windows breakdowns](docs/screenshot.png)

## Why this exists

I wanted automatic time tracking on Linux, but the tools I knew —
[RescueTime](https://www.rescuetime.com/), [ActivityWatch](https://activitywatch.net/),
[Clockify](https://clockify.me/) — either don't support GNOME on Wayland properly,
lean on a cloud account, or were more setup than I felt like doing for what should
be a tiny job. So I built my own with Claude: a couple of standard-library Python
files, a per-user systemd service, and a local web dashboard. Nothing to sign up
for, nothing to keep running in the background but one small process.

It started as a personal convenience utility. Over time I figured it might be
useful to other people in the same spot, so here's the public repo. I'll keep
improving it — mostly for my own use, and partly for the fun of it. See
[ROADMAP.md](ROADMAP.md) for where it's headed.

To be clear, the tools above are mature, well-supported, and far more capable
than this little utility — if your setup works with them, or you want features
like cross-device sync, reporting, or team tracking, you'll be better served by
[ActivityWatch](https://activitywatch.net/) (open source, local-first),
[RescueTime](https://www.rescuetime.com/), or [Clockify](https://clockify.me/).
This project is for the narrow case where you just want lightweight, no-account,
GNOME/Wayland-native focus tracking and nothing more.

## Features

- **Focus logging** — records the active app + window title and the duration of
  each focus period.
- **AFK detection** — uses GNOME's Mutter idle monitor; after 3 minutes of no
  input you're marked Away From Keyboard.
- **Local web UI** — a vertical, zoomable timeline plus "Top Apps" / "Top
  Windows" breakdowns, served from `127.0.0.1` only. Light and dark themes,
  following your desktop unless you pick one.
- **Settings page** — a gear icon opens a settings page with a live preview
  against your own apps. App colours are still derived from the app name, but
  you choose the colour space they come from: a base colour, a harmony scheme,
  and how vivid it all is. The interface's own colours are yours too —
  background, text, lines, accent, AFK hatch, the controls down to the slider
  knob and its groove, and the scrollbars down to their arrows — with a separate
  set for light and dark, and a one-click revert on any single one of them.
  See [The settings page](#the-settings-page).
- **Runs as a user service** — starts on login, restarts on failure, no root
  required.

## Requirements

- A GNOME desktop running on **Wayland** (uses AT-SPI for focus detection and
  the Mutter `IdleMonitor` D-Bus interface for AFK).
- `python3` (standard library only for the UI).
- PyGObject + AT-SPI bindings for the tracker:

  | Distro          | Install command                                         |
  | --------------- | ------------------------------------------------------- |
  | Debian / Ubuntu | `sudo apt install python3-gi gir1.2-atspi-2.0`          |
  | Fedora          | `sudo dnf install python3-gobject at-spi2-core`         |
  | Arch            | `sudo pacman -S python-gobject at-spi2-core`            |

## Quick start

```bash
git clone https://github.com/<you>/gnome-window-tracker.git
cd gnome-window-tracker
./install.sh
```

`install.sh` checks your dependencies, installs a **per-user systemd service**
pointing at this folder, and starts tracking immediately. Nothing is copied
into system directories — the code runs in place from the clone.

Then open the dashboard:

```bash
./window-tracker-ui-launch.sh
```

It starts the UI server (if it isn't already running) and opens
<http://localhost:8765> in your browser.

## Usage

### Service control

```bash
systemctl --user status  window-tracker.service   # is it running?
systemctl --user restart window-tracker.service   # restart
systemctl --user stop    window-tracker.service   # pause tracking
systemctl --user disable --now window-tracker.service  # turn off entirely
journalctl --user -u window-tracker.service -f     # follow the log
```

### The dashboard

- **← / →** arrow keys move between days.
- **Ctrl + scroll**, or the `−` / `1×` / `+` buttons, zoom the timeline.
- Hover any block for the app, window title, and exact time range.
- The **gear icon**, top right, opens [the settings page](#the-settings-page).

### Running pieces manually (without the service)

```bash
python3 window-tracker.py                 # tracker in the foreground
python3 window-tracker-ui.py --port 8765  # UI server only
```

## Data & privacy

Your activity log lives at:

```
~/.local/share/window-tracker/focus.log
```

It is a human-readable text file and never leaves your machine. The UI binds to
`127.0.0.1` only. Delete the file to wipe your history. **Don't commit it** —
it's already in `.gitignore`.

## How it works

- The **tracker** polls once per second. It asks AT-SPI for the active window
  and Mutter's `IdleMonitor` for idle time, then appends a block to the log
  whenever focus changes or you cross the AFK threshold.
- The **dashboard** is a zero-dependency `http.server` that parses the log,
  aggregates per day, and serves a small static page plus a JSON API.

`window-tracker.py` and `window-tracker-ui.py` are one-line entry points; the
code lives in the `windowtracker/` package:

```
windowtracker/
  logformat.py    the log format — written by the tracker, read by the dashboard
  tracker/        desktop.py (AT-SPI + Mutter), daemon.py (focus/AFK accounting)
  ui/             server.py, aggregate.py, config.py, assets.py
    static/       index.html, css/, js/ — the dashboard, served off disk
```

### Apps AT-SPI can't see

Focus detection goes through AT-SPI, and not every app answers. Telegram
Desktop, for one, registers on the accessibility bus but publishes no windows
at all; a native Wayland client also has no X11 window property to fall back
on. Time spent in such an app is logged as **`Unknown`**, with the window title
`(no accessible window)`.

It used to be dropped instead, which left a blank stretch on the timeline that
looked exactly like the tracker having been stopped, and quietly shortened the
day's totals. A named block is not the same as knowing which app it was, but it
is visible, it adds up, and it tells you how much of your day is unaccounted
for. Where the app is known but its title isn't, the entry keeps the real app
name and shows `(no title)`.

### Note on AFK accounting

The 3-minute idle grace period is credited to the **active** window, not to AFK
— the AFK clock only starts once the threshold has already elapsed. So "Active"
time can be over-counted by up to ~3 minutes per idle episode. This is
intentional for now; see `_check_afk_status` in `window-tracker.py` if you want
to change it.

## Configuration

Edit the constants near the top of `windowtracker/tracker/daemon.py`:

| Constant                  | Default | Meaning                                    |
| ------------------------- | ------- | ------------------------------------------ |
| `AFK_THRESHOLD_MS`        | 180000  | Idle time before you're marked AFK (ms).   |
| `POLL_INTERVAL_SEC`       | 1       | How often to sample focus + idle state.    |
| `MIN_FOCUS_DURATION_SEC`  | 2       | Ignore focus blips shorter than this.      |

The UI port can be overridden: `WINDOW_TRACKER_UI_PORT=9000 ./window-tracker-ui-launch.sh`.

### The settings page

Everything below can be set from the dashboard itself — click the **gear icon**
in the top-right corner. The palette section previews against your own most
recent day, so you can see what a change does before saving it. Saved settings
reach an already-open dashboard on its next auto-refresh.

Any setting you've moved off its default grows a `↺` button at the end of its
row, which puts back that one value — the header's "Reset to defaults" is the
same thing for everything at once. For a colour, "its default" means the default
for the light/dark set you're currently editing.

Settings are stored in `~/.config/window-tracker/ui.json` (or wherever
`--config` points), which you can equally well edit by hand:

```json
{
  "theme": {
    "base": "#6ea1ff",
    "scheme": "analogous",
    "preset": "vivid",
    "seed": 323
  },
  "colors": {
    "dark": { "bg": "#101820", "accent": "#ffcc00" }
  },
  "dashboard": {
    "refreshSeconds": 60,
    "showAfk": true
  }
}
```

The file is optional and so is every key — anything missing keeps its default.
It's re-read on each auto-refresh, so a hand-edit shows up within a minute
without restarting the server.

### Dashboard palette

Each app's colour is derived from a hash of its name, so it stays the same
across days and machines without anything being stored. You don't pick the
colours; you describe the space they're drawn from.

| Key      | Default     | Meaning                                                                   |
| -------- | ----------- | ------------------------------------------------------------------------- |
| `base`   | `#6ea1ff`   | The colour the palette is built around. Any hex; `#rgb` works too.        |
| `scheme` | `rainbow`   | How it fans out — see below.                                              |
| `preset` | `vivid`     | `vivid`, `muted`, `pastel`, `earthy`, `neon`.                             |
| `spread` | `30`        | Degrees of hue wander within one family. `0` pins each family to one hue. |
| `steps`  | `16`        | Distinct hues per family.                                                 |
| `shades` | `4`         | Lightness levels, so apps sharing a hue still differ.                     |
| `seed`   | `323`       | Reshuffles which app gets which slot. Nothing else changes.               |
| `barAlpha` | `0.18`    | How solidly the Top Apps bars are filled. The left edge stays full.       |

Schemes, from tightest to widest: `monochrome`, `analogous`,
`complementary`, `split-complementary`, `triadic`, `tetradic`, `rainbow`.
The default `rainbow` uses the whole circle, which is what the dashboard did
before this was configurable — `base` barely matters there, and starts to
matter as you narrow the scheme.

Narrow schemes are the trade: `monochrome` off a single blue looks calm and
deliberate, but there are only so many distinguishable blues, so two apps will
eventually share one. Raising `steps`/`shades` buys room; changing `seed`
re-deals the whole assignment, which is usually the faster fix when it's
specifically the two apps you use most that clash.

### Interface colours

The `colors` block holds the page's own colours, as opposed to the apps'. Light
and dark carry separate sets, because a colour that reads well on near-black
rarely does on white:

```json
{
  "colors": {
    "dark":  { "bg": "#101820", "accent": "#ffcc00" },
    "light": { "bg": "#fdf6e3", "fg": "#586e75" }
  }
}
```

| Key       | Meaning                                                             |
| --------- | ------------------------------------------------------------------- |
| `bg`      | The page behind everything, and the timeline's backdrop.             |
| `panel`   | Header bar, hover cards, and the settings preview column.            |
| `border`  | Panel edges, control outlines, the timeline's hour rules.            |
| `fg`      | Primary text.                                                        |
| `muted`   | Hints, durations, hour labels — anything secondary.                  |
| `accent`  | Checkboxes, the outline on a hovered block, the Save button.         |
| `afkA`    | One half of the diagonal hatch on AFK blocks.                        |
| `afkB`    | The other half. Set both the same for a flat AFK block.              |
| `danger`  | Save failures and invalid input.                                     |

And the controls, which are their own five rather than shades of the above:

| Key            | Meaning                                                            |
| -------------- | ------------------------------------------------------------------ |
| `controlBg`    | Behind buttons, text fields and the date box.                       |
| `controlFg`    | Their text, and every arrow drawn from it: the dashboard's `‹ ›` and `− +`, a select's caret, the seed spinner. |
| `sliderKnob`   | The handle you drag.                                                |
| `sliderTrack`  | The groove behind the knob — how far along the slider is.           |
| `sliderGroove` | The rest of the groove, ahead of the knob.                          |

And the scrollbars, which the dashboard draws itself rather than leaving to the
browser — so all three parts are yours:

| Key           | Meaning                                              |
| ------------- | ---------------------------------------------------- |
| `scrollKnob`  | The handle that rides in the bar.                     |
| `scrollTrack` | The channel behind it, and behind the arrows.         |
| `scrollArrow` | The triangles at each end.                            |

The one thing that stays out of reach is the calendar icon inside the date box:
Chrome draws it as an image of its own, and only `color-scheme` moves it.
Firefox takes the knob and the track but has no way to colour scrollbar arrows.

Every key is optional, per mode: leave one out and it keeps the built-in value,
so `{"dark": {"accent": "#ffcc00"}}` recolours exactly one thing. Values are hex
(`#rgb` or `#rrggbb`); anything else is ignored, with a warning in the browser
console, and that one colour falls back to the default.

The settings page edits whichever set the page is currently wearing — the
Dark/Light switch above the fields repaints the page so you're always looking at
what you're editing. Labels on timeline blocks are the one exception to all of
this: they stay black or white, chosen against the block's own fill, because
that's the only thing that keeps them readable.

### Dashboard behaviour

The `dashboard` block holds the rest:

| Key              | Default | Meaning                                                        |
| ---------------- | ------- | -------------------------------------------------------------- |
| `mode`           | `auto`  | `auto`, `light` or `dark`. Auto follows your desktop.           |
| `refreshSeconds` | `60`    | How often the page reloads the day. `0` turns auto-refresh off. |
| `zoom`           | `3`     | Timeline pixels per minute on open; what `1×` returns to.       |
| `topApps`        | `15`    | Rows in the Top Apps list.                                      |
| `showAfk`        | `true`  | Draw AFK blocks on the timeline. Totals count them either way.  |

## Development

After `install.sh`, both the systemd service and the desktop launcher point at
your clone, so this folder is the single source of truth — edit in place and
reload the relevant piece to see your change:

**Tracker** (`windowtracker/tracker/`) — restart the service and watch its log:

```bash
systemctl --user restart window-tracker.service
journalctl --user -u window-tracker.service -f
```

**Dashboard front-end** (`windowtracker/ui/static/`) — HTML, CSS and JS are
served straight off disk, so a browser refresh picks up your edit. No restart.

**Dashboard back-end** (`windowtracker/ui/*.py`) — Python is loaded once, so
restart the server:

```bash
pkill -f window-tracker-ui.py
./window-tracker-ui-launch.sh
```

There's no build step, bundler, or virtualenv to manage: the back-end is
standard-library Python and the front-end is plain ES modules the browser loads
directly.

## Roadmap

Planned work, ideas under consideration, and deliberate non-goals live in
[ROADMAP.md](ROADMAP.md). No dates — it's a statement of direction, not a
release schedule.

## License

MIT — see [LICENSE](LICENSE).
