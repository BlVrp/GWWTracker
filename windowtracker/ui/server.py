"""The dashboard's HTTP surface: static files, a small JSON API, and the CLI."""
import argparse
import json
import sys
from datetime import datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from ..logformat import parse_log
from ..paths import DEFAULT_CONFIG, DEFAULT_LOG, STATIC_DIR
from . import assets
from .aggregate import aggregate_by_day, day_summary
from .config import load_theme


class Cache:
    """Parsed log, reparsed only when the file's mtime moves."""

    def __init__(self, log_path: Path):
        self.log_path = log_path
        self.mtime = 0.0
        self.by_day: dict = {}
        self.dates: list = []

    def refresh(self):
        try:
            mt = self.log_path.stat().st_mtime
        except OSError:
            return
        if mt == self.mtime:
            return
        t0 = datetime.now()
        entries = parse_log(self.log_path)
        self.by_day = aggregate_by_day(entries)
        self.dates = sorted(self.by_day.keys())
        self.mtime = mt
        elapsed = (datetime.now() - t0).total_seconds()
        print(
            f"[parser] {len(entries)} entries across {len(self.dates)} days in {elapsed:.2f}s",
            file=sys.stderr,
        )


class Handler(BaseHTTPRequestHandler):
    cache: Cache = None
    config_path: Path = DEFAULT_CONFIG

    def _send(self, body: bytes, content_type: str, status: int = 200,
              cache: str = "no-store"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def _send_json(self, payload, status: int = 200):
        self._send(json.dumps(payload).encode("utf-8"), "application/json", status)

    def _not_found(self):
        self._send(b"not found", "text/plain", 404)

    def do_GET(self):
        url = urlparse(self.path)
        if url.path.startswith("/api/"):
            self._serve_api(url.path, parse_qs(url.query))
        else:
            self._serve_file(url.path)

    def _serve_api(self, path: str, qs: dict):
        # Answered before the cache refresh — the palette doesn't depend on the
        # log, and the page polls this on every refresh tick.
        if path == "/api/theme":
            self._send_json(load_theme(self.config_path))
            return

        self.cache.refresh()

        if path == "/api/dates":
            self._send_json({"dates": self.cache.dates})
            return

        if path == "/api/day":
            d = (qs.get("date") or [None])[0]
            entries = self.cache.by_day.get(d, [])
            self._send_json({
                "date": d,
                "entries": entries,
                "summary": day_summary(entries),
            })
            return

        self._not_found()

    def _serve_file(self, path: str):
        if path == "/":
            path = "/index.html"

        if path == "/logo.png":
            data = assets.load_logo()
            if not data:
                self._not_found()
                return
            self._send(data, "image/png", cache=f"max-age={assets.CACHE_SECONDS}")
            return

        file = assets.resolve(path)
        if file is None:
            self._not_found()
            return
        self._send(file.read_bytes(), assets.content_type(file),
                   cache=assets.cache_control(file))

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[http] {self.address_string()} - {fmt % args}\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--log", type=Path, default=DEFAULT_LOG)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    args = ap.parse_args()

    if not args.log.exists():
        print(f"Log file not found: {args.log}", file=sys.stderr)
        sys.exit(1)

    # The page is served off disk, so an incomplete checkout fails here rather
    # than as a blank browser tab.
    if not (STATIC_DIR / "index.html").is_file():
        print(f"Dashboard files not found under {STATIC_DIR}", file=sys.stderr)
        sys.exit(1)

    cache = Cache(args.log)
    cache.refresh()
    Handler.cache = cache
    Handler.config_path = args.config

    server = HTTPServer((args.host, args.port), Handler)
    suffix = "" if args.config.exists() else " (absent — palette defaults)"
    print(f"Window Tracker UI", file=sys.stderr)
    print(f"  Log:     {args.log}", file=sys.stderr)
    print(f"  Config:  {args.config}{suffix}", file=sys.stderr)
    print(f"  Serving: http://{args.host}:{args.port}", file=sys.stderr)
    print(f"  Ctrl+C to stop", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.", file=sys.stderr)
