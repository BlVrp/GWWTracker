"""Every filesystem location the project touches, in one place.

install.sh bakes some of these into the generated systemd unit and desktop
entry, so a path that moves here has to move there too.
"""
from pathlib import Path

PACKAGE_DIR = Path(__file__).resolve().parent
REPO_DIR = PACKAGE_DIR.parent

DEFAULT_LOG = Path.home() / ".local/share/window-tracker/focus.log"
DEFAULT_CONFIG = Path.home() / ".config/window-tracker/ui.json"

STATIC_DIR = PACKAGE_DIR / "ui" / "static"

# Outside static/ because install.sh points the desktop entry's Icon= at this
# same file; the dashboard just happens to serve it too.
LOGO_FILE = REPO_DIR / "assets" / "logo.png"
