"""Serving the dashboard's files off disk.

Reading the page from static/ on every request is what lets a CSS or JS edit
show up on a browser refresh instead of a server restart — the whole reason the
page is no longer a Python string.
"""
import mimetypes
from pathlib import Path

from ..paths import LOGO_FILE, STATIC_DIR

# The page's own files are re-read per request and never cached by the browser,
# so an edit is never one stale copy away. The logo is content-addressed by
# nothing at all, but it also never changes.
NEVER_CACHE = {".html", ".css", ".js", ".json", ".map"}
CACHE_SECONDS = 86400

_logo_bytes = None


def resolve(url_path: str) -> Path | None:
    """Map a URL path to a file under static/, or None if it isn't one.

    Anything resolving outside static/ is rejected rather than served: the
    server is loopback-only and unauthenticated, so a traversal here would hand
    out any file the user can read.
    """
    root = STATIC_DIR.resolve()
    candidate = (root / url_path.lstrip("/")).resolve()
    if not candidate.is_relative_to(root) or not candidate.is_file():
        return None
    return candidate


def content_type(path: Path) -> str:
    guessed = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    if guessed.startswith("text/") or guessed.endswith(("javascript", "json")):
        guessed += "; charset=utf-8"
    return guessed


def cache_control(path: Path) -> str:
    return "no-store" if path.suffix in NEVER_CACHE else f"max-age={CACHE_SECONDS}"


def load_logo() -> bytes:
    """Read the logo once and cache it in memory; empty bytes if missing."""
    global _logo_bytes
    if _logo_bytes is None:
        try:
            _logo_bytes = LOGO_FILE.read_bytes()
        except OSError:
            _logo_bytes = b""
    return _logo_bytes
