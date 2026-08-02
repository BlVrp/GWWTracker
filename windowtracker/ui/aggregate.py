"""Turning a flat list of log entries into per-day figures for the dashboard."""
from collections import defaultdict

TOP_WINDOWS_LIMIT = 30  # the side panel scrolls, but not forever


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
            for (a, w), s in sorted(windows.items(), key=lambda x: -x[1])[:TOP_WINDOWS_LIMIT]
        ],
    }
