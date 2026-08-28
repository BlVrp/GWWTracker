"""Focus/AFK state machine and the polling loop.

Reads the session through `desktop.Desktop` and writes through
`windowtracker.logformat`, so this module holds only the accounting decisions:
when a focus period ends, what counts as AFK, and what is too short to log.
"""
import signal
import sys
import time
from datetime import datetime, timedelta

from .. import logformat
from ..paths import DEFAULT_LOG
from .desktop import Desktop

# Configuration
AFK_THRESHOLD_MS = 180000  # 3 minutes in milliseconds
POLL_INTERVAL_SEC = 1  # How often to check for changes
MIN_FOCUS_DURATION_SEC = 2  # Minimum duration to log (ignore rapid changes)
LOG_FILE = DEFAULT_LOG

# What focus that couldn't be identified is logged as. Time under an app AT-SPI
# can't see used to be dropped on the floor: the entry was never written, the
# day's totals were short by that much, and the dashboard drew empty space that
# read as "nothing happened here" — indistinguishable from the tracker being
# stopped. Logging it under a name instead keeps the day adding up and makes
# how much is unattributed something you can actually see.
UNKNOWN_APP = "Unknown"
UNKNOWN_WINDOW = "(no accessible window)"


class WindowTracker:
    def __init__(self):
        self.current_window = None
        self.current_app = None
        self.focus_start_time = None
        self.is_afk = False
        self.afk_start_time = None
        self.running = True

        self.desktop = Desktop()

        # Ensure log directory exists
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)

        # Setup signal handlers for graceful shutdown
        signal.signal(signal.SIGINT, self._signal_handler)
        signal.signal(signal.SIGTERM, self._signal_handler)

    def _signal_handler(self, signum, frame):
        """Handle shutdown signals gracefully."""
        self.running = False
        self._log_focus_end(force=True)
        print("\nShutting down...")
        sys.exit(0)

    def _log_entry(self, status: str, window: str, app: str, start_time: datetime, end_time: datetime):
        """Log a completed entry to both stdout and file."""
        entry = logformat.render_entry(status, window, app, start_time, end_time)

        print(entry)
        with open(LOG_FILE, 'a') as f:
            f.write(entry + '\n')

    def _read_focus(self) -> tuple[str, str]:
        """The focused window and app, with what can't be identified named."""
        window, app = self.desktop.focused_window()
        if app is None:
            return UNKNOWN_WINDOW, UNKNOWN_APP
        # An app with no reachable title still gets logged under its own name;
        # the dashboard shows an empty title as "(no title)".
        return window or "", app

    def _log_focus_end(self, force: bool = False, end_time: datetime | None = None):
        """Log when current window loses focus.

        end_time defaults to now, but callers may pass an earlier moment (e.g.
        when going AFK, the active period really ended when input stopped, not
        when the idle threshold fired).
        """
        if self.current_app and self.focus_start_time:
            if end_time is None:
                end_time = datetime.now()
            duration = (end_time - self.focus_start_time).total_seconds()
            # Skip very short focus periods (likely title changes like spinners)
            # Unless force=True (e.g., on shutdown). A non-positive duration can
            # occur if the focus window only appeared after input had stopped;
            # the guard below drops it so it isn't miscounted as active time.
            if force or duration >= MIN_FOCUS_DURATION_SEC:
                self._log_entry(
                    status="Active",
                    window=self.current_window,
                    app=self.current_app,
                    start_time=self.focus_start_time,
                    end_time=end_time
                )

    def _log_afk_end(self):
        """Log when user returns from AFK."""
        if self.afk_start_time:
            self._log_entry(
                status="AFK",
                window=self.current_window or "N/A",
                app=self.current_app or "N/A",
                start_time=self.afk_start_time,
                end_time=datetime.now()
            )

    def _check_afk_status(self):
        """Check and update AFK status."""
        idle_time = self.desktop.idle_time_ms()

        if idle_time >= AFK_THRESHOLD_MS and not self.is_afk:
            # User just went AFK. The idle monitor reports how long it's been
            # since the last input, so the user actually stopped interacting
            # idle_time ago. Backdate the AFK start to that moment and end the
            # active focus period there too, so the idle gap (including the
            # threshold window) is counted as AFK instead of active time.
            afk_start = datetime.now() - timedelta(milliseconds=idle_time)
            self._log_focus_end(end_time=afk_start)
            self.is_afk = True
            self.afk_start_time = afk_start
        elif idle_time < AFK_THRESHOLD_MS and self.is_afk:
            # User returned from AFK
            self._log_afk_end()
            self.is_afk = False
            self.afk_start_time = None
            # Reset focus tracking
            self.focus_start_time = datetime.now()

    def _check_focus_change(self):
        """Check for window focus changes."""
        window, app = self._read_focus()

        if window != self.current_window or app != self.current_app:
            # Focus changed - log the previous window
            self._log_focus_end()

            self.current_window = window
            self.current_app = app
            self.focus_start_time = datetime.now()

    def run(self):
        """Main tracking loop."""
        print("Window Focus Tracker for GNOME/Wayland")
        print("=" * 40)
        print(f"Logging to: {LOG_FILE}")
        print(f"AFK threshold: {AFK_THRESHOLD_MS // 1000 // 60} minutes")
        print("Press Ctrl+C to stop\n")

        # Initialize with current window
        self.current_window, self.current_app = self._read_focus()
        self.focus_start_time = datetime.now()

        while self.running:
            try:
                self._check_afk_status()

                # Only check focus if not AFK
                if not self.is_afk:
                    self._check_focus_change()

                time.sleep(POLL_INTERVAL_SEC)
            except Exception as e:
                print(f"Error in main loop: {e}", file=sys.stderr)
                time.sleep(POLL_INTERVAL_SEC)


def main():
    tracker = WindowTracker()
    tracker.run()
