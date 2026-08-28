# Roadmap

Where this project is headed.

It's a small utility I maintain mostly for my own use, so there are no dates or
release commitments here — this is a statement of intent, not a promise. Items
move between sections as I hit the pain points in real use. If something here
matters to you, open an issue and say so; that's the strongest signal for moving
it up.

## Now

_Being worked on._

- _(nothing in flight)_

## Next

_Intended, in roughly this order._

- **A GNOME Shell extension for focus detection** — AT-SPI can't see every app
  (Telegram Desktop publishes no accessible windows at all, so its time is
  logged as `Unknown`), and XWayland clients are often attributed to
  `mutter-x11-frames` rather than to themselves. Reading
  `global.display.focus_window` from a small extension and exposing it over
  D-Bus fixes both, with AT-SPI kept as the fallback.

## Considering

_Ideas I like but haven't committed to. Some are open questions as much as plans._

- **AFK accounting rework** — the 3-minute idle grace is currently credited to
  the active window, so "Active" time over-counts by up to ~3 minutes per idle
  episode. Intentional for now, but worth revisiting.
- **Log rotation or pruning** — the log grows forever and today the only answer
  is "delete the file". Some built-in size cap or archive-by-month would help.
- **Event-based focus tracking** — the tracker polls AT-SPI once per second and
  walks the desktop tree each time. Reacting to focus events instead would cut
  the idle cost, if AT-SPI's signals prove reliable enough.
- **Data export** — CSV/JSON export from the dashboard, for people who want to
  do their own analysis.
- **Multi-day views** — a week or month summary alongside the current per-day
  timeline.

## Not planned

_Deliberate non-goals. Listed so nobody has to guess._

- **Cloud sync, accounts, or telemetry** — everything stays on your machine.
  This is the whole point of the project.
- **Team or multi-user tracking** — use [Clockify](https://clockify.me/) or
  similar.
- **Desktops beyond GNOME/Wayland** — focus detection leans on AT-SPI and AFK
  detection on Mutter's `IdleMonitor`. X11 and KDE support would mean a second
  backend and a much larger project than this wants to be;
  [ActivityWatch](https://activitywatch.net/) already covers that ground well.
