"""Reading and writing ~/.config/window-tracker/ui.json.

Deliberately dumb: the dashboard owns every default and validates every value it
reads (THEME_DEFAULTS/normalizeTheme in js/palette.js, DASHBOARD_DEFAULTS/
normalizeDashboard in js/config.js), so the list of knobs lives in exactly one
place. Adding a setting should never mean touching this file.
"""
import json
import os
import sys
from pathlib import Path


def load(path: Path) -> dict:
    """Return the config document, or {} if it is missing or unreadable.

    Re-read per request rather than cached at startup — the page polls it
    alongside the day's records, so an edit (by hand or from the settings page)
    takes effect within a refresh interval without restarting the server.
    """
    try:
        raw = json.loads(path.read_text())
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        print(f"[config] ignoring {path}: {exc}", file=sys.stderr)
        return {}
    return raw if isinstance(raw, dict) else {}


def save(path: Path, blocks: dict) -> dict:
    """Merge top-level blocks into the config file; return the new document.

    Merged rather than replaced so a block this build knows nothing about — one
    added by hand, or by a newer version — survives a save from the settings
    page. Written through a temporary file in the same directory and renamed
    into place, so an interrupted write can't truncate a good config.
    """
    doc = load(path)
    doc.update(blocks)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(doc, indent=2) + "\n")
    os.replace(tmp, path)
    return doc
