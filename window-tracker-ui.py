#!/usr/bin/env python3
"""Window Tracker UI — dashboard entry point.

Usage:
    python3 window-tracker-ui.py [--port 8765] [--log PATH] [--host 127.0.0.1]
                                 [--config PATH]

Then open http://localhost:8765 in your browser.

Kept at the repo root and kept thin: window-tracker-ui-launch.sh starts this
path and `pkill -f` matches on it. The code lives in windowtracker/ui/.
"""
from windowtracker.ui.server import main

if __name__ == "__main__":
    main()
