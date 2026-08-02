#!/usr/bin/env python3
"""Window Focus Tracker for GNOME/Wayland — daemon entry point.

Kept at the repo root and kept thin: install.sh bakes this path into the
generated systemd unit, so existing installs would break if it moved. The
code lives in windowtracker/tracker/.
"""
from windowtracker.tracker.daemon import main

if __name__ == "__main__":
    main()
