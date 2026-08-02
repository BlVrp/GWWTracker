"""GNOME Window Tracker — focus logging daemon and local dashboard.

Two entry points, one shared contract:

    windowtracker.tracker  — the daemon; the only part that needs `gi`
    windowtracker.ui       — the dashboard; standard library only
    windowtracker.logformat — the log format both of them speak
"""
