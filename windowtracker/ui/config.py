"""Reading ~/.config/window-tracker/ui.json."""
import json
import sys
from pathlib import Path


def load_theme(path: Path) -> dict:
    """Return the config file's `theme` block, or {} if it has nothing to say.

    Deliberately dumb: the dashboard owns the palette defaults and validates
    every value it receives (see THEME_DEFAULTS / normalizeTheme in palette.js),
    so the list of knobs lives in exactly one place and this just forwards what
    the user wrote. Re-read per request rather than cached at startup — the page
    polls it alongside the day's records, so a config edit takes effect within a
    refresh interval without restarting the server or reloading the page.
    """
    try:
        raw = json.loads(path.read_text())
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        print(f"[config] ignoring {path}: {exc}", file=sys.stderr)
        return {}
    block = raw.get("theme") if isinstance(raw, dict) else None
    return block if isinstance(block, dict) else {}
