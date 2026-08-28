"""Queries against the running GNOME session: AT-SPI focus, Mutter idle time.

The only module in the project that imports `gi`. Everything else — including
the daemon's own state machine — can therefore be imported and read without a
GNOME session present.
"""
import sys

import gi

gi.require_version('Atspi', '2.0')
gi.require_version('Gio', '2.0')
from gi.repository import Atspi, Gio, GLib


class Desktop:
    """Live view of the session's focus and idle state."""

    def __init__(self):
        Atspi.init()
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)

    def idle_time_ms(self) -> int:
        """Get current idle time in milliseconds from Mutter IdleMonitor."""
        try:
            result = self.bus.call_sync(
                'org.gnome.Mutter.IdleMonitor',
                '/org/gnome/Mutter/IdleMonitor/Core',
                'org.gnome.Mutter.IdleMonitor',
                'GetIdletime',
                None,
                GLib.VariantType.new('(t)'),
                Gio.DBusCallFlags.NONE,
                -1,
                None
            )
            return result.unpack()[0]
        except Exception as e:
            print(f"Error getting idle time: {e}", file=sys.stderr)
            return 0

    def focused_window(self) -> tuple[str | None, str | None]:
        """Get the currently focused window name and application.

        (None, None) means nothing here could be identified — not that nothing
        is focused. An app is invisible to this walk if it publishes no
        accessible windows at all, which is how Telegram Desktop appears: it
        registers on the bus, reports a child count of zero, and its time would
        otherwise vanish. The daemon decides what to do with that.

        A named window always wins over an unnamed one, even in a later app:
        Chrome keeps several unnamed frames alongside the real one, and
        returning the first unnamed match would throw away a title that was
        there for the asking. An unnamed window is still worth returning last —
        the app name alone is enough to account for the time.
        """
        desktop = Atspi.get_desktop(0)
        unnamed = None

        for i in range(desktop.get_child_count()):
            app = desktop.get_child_at_index(i)
            if not app:
                continue

            app_name = app.get_name()

            for j in range(app.get_child_count()):
                win = app.get_child_at_index(j)
                if not win:
                    continue

                try:
                    states = win.get_state_set()
                    if not (states and states.contains(Atspi.StateType.ACTIVE)):
                        continue
                    win_name = win.get_name()
                    if win_name:
                        return win_name, app_name
                    if unnamed is None:
                        unnamed = ("", app_name)
                except Exception:
                    continue

        return unnamed if unnamed else (None, None)
