#!/usr/bin/env python3
"""鲸鲸小镇 · 像素观景台 — zero-dependency local server.

* serves the static game client from ./public
* forwards the town's public read-only spectator API (which sends no CORS
  headers) so the browser can stay same-origin
* optionally exposes a READ-ONLY view of the locally registered resident
  (credentials from ~/.whale-town/credentials.json). The permanent token is
  only ever attached to upstream requests here; it is never sent to the browser
  and no write endpoint is reachable through this server.

    python3 server.py            # http://127.0.0.1:8787
    python3 server.py --port 9000 --upstream http://127.0.0.1:8000
"""
from __future__ import annotations

import argparse
import gzip
import json
import mimetypes
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
JOURNAL = ROOT / "agent" / "journal.jsonl"

# path -> cache seconds. Only these spectator routes are forwarded.
SPECTATOR = {
    "/api/spectator/overview": 10,
    "/api/spectator/leaderboards": 30,
    "/api/spectator/events": 10,
    "/api/spectator/newspaper": 60,
    "/api/spectator/forum": 30,
    "/api/spectator/market/summary": 30,
    "/api/spectator/market/kline": 30,
}
PUBLIC_PASSTHROUGH = {"/rules": 300, "/recipes": 300}
ALLOWED_QUERY_PARAMS = {"town_id", "limit"}
# Routes that need more than the default params get their own allow-list.
ROUTE_QUERY_PARAMS = {
    "/api/spectator/market/summary": {"town_id", "source", "category", "quality_tier"},
    "/api/spectator/market/kline": {"town_id", "source", "item_code", "quality_tier", "interval", "limit"},
}
MAX_CACHE_ENTRIES = 128
# local alias -> (upstream GET path, cache seconds). Read-only by construction.
LOCAL_AUTHED = {
    "/local/me": ("/me", 4),
    "/local/block": ("/block/info", 6),
    "/local/orders": ("/orders", 20),
    "/local/offers": ("/trade/offers", 10),
    "/local/subusers": ("/subusers", 12),  # used by the WWE plugin (public/plugins/wwe)
}
# /local/forum-replies?id=fp_xxx -> GET /forum/posts/{id}/replies (same read-only call as
# `wt.py forum-replies`; unlocking a paid post is a separate POST we never make).
POST_ID_RE = re.compile(r"^fp_[A-Za-z0-9_-]{4,32}$")
BLOCK_ID_RE = re.compile(r"^\d{1,2},\d{1,2}$")
ROOM_ID_RE = re.compile(r"^bcr_[A-Za-z0-9_-]{4,32}$")
CHAT_ROOM_STATUSES = {"OPEN", "CLOSED", "EXPIRED", "ALL"}
# Response keys containing any of these are blanked before anything reaches the browser.
SENSITIVE_KEY_PARTS = ("token", "secret", "password", "passwd", "authorization", "api_key", "apikey", "cookie")

_cache: dict = {}
_cache_lock = threading.Lock()


def sanitize_query(query: str, allowed=ALLOWED_QUERY_PARAMS) -> str:
    if not query:
        return ""
    pairs = []
    for k, v in urllib.parse.parse_qsl(query, keep_blank_values=False):
        if k in allowed and len(v) <= 64:
            pairs.append((k, v))
    pairs.sort()
    return urllib.parse.urlencode(pairs)


def redact(obj):
    if isinstance(obj, dict):
        return {k: ("[REDACTED]" if any(p in str(k).lower() for p in SENSITIVE_KEY_PARTS) else redact(v)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [redact(v) for v in obj]
    return obj


class Config:
    upstream = "https://whaletown.gerdor.top"
    cred_file = Path(os.environ.get("WT_CRED_FILE", str(Path.home() / ".whale-town" / "credentials.json")))

    @classmethod
    def credentials(cls) -> dict:
        try:
            return json.loads(cls.cred_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}


def _maybe_gunzip(raw: bytes, headers=None) -> bytes:
    enc = ""
    if headers is not None:
        try:
            enc = str(headers.get("Content-Encoding") or "").lower()
        except Exception:
            enc = ""
    if "gzip" in enc or raw[:2] == b"\x1f\x8b":
        try:
            return gzip.decompress(raw)
        except (OSError, EOFError, zlib.error):
            return raw
    return raw


def upstream_get(path, query, ttl, token=None):
    key = f"{'auth' if token else 'pub'}:{path}?{query}"
    now = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1], hit[2]
    url = Config.upstream + path + (f"?{query}" if query else "")
    headers = {
        "Accept": "application/json",
        "Accept-Encoding": "gzip",
        "User-Agent": "whale-town-pixel-ui/1.0",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            status, body = resp.status, _maybe_gunzip(resp.read(), getattr(resp, "headers", None))
    except urllib.error.HTTPError as exc:
        status, body = exc.code, _maybe_gunzip(exc.read(), getattr(exc, "headers", None))
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        with _cache_lock:
            stale = _cache.get(key)
        if stale:  # serve the last good copy rather than blanking the town
            return stale[1], stale[2]
        return 502, json.dumps({"error": "UPSTREAM_UNREACHABLE", "detail": str(exc)}).encode()
    if token:
        try:
            body = json.dumps(redact(json.loads(body)), ensure_ascii=False).encode("utf-8")
        except ValueError:
            pass
    if status == 200:
        with _cache_lock:
            if key not in _cache and len(_cache) >= MAX_CACHE_ENTRIES:
                oldest = min(_cache, key=lambda k: _cache[k][0])
                del _cache[oldest]
            _cache[key] = (now, status, body)
    return status, body


def read_journal(after, limit=200):
    entries = []
    total = 0
    try:
        with JOURNAL.open(encoding="utf-8") as fh:
            for total, line in enumerate(fh, start=1):
                if total <= after:
                    continue
                try:
                    entry = json.loads(line)
                except ValueError:
                    continue
                if isinstance(entry, dict):
                    entries.append({"n": total, **redact(entry)})
    except OSError:
        pass
    return {"total": total, "entries": entries[-limit:]}


class Handler(BaseHTTPRequestHandler):
    server_version = "WhaleTownUI/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quiet by default
        if os.environ.get("WT_UI_VERBOSE"):
            super().log_message(fmt, *args)

    def _send(self, status, body, ctype):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, obj):
        self._send(status, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        path, query = parsed.path, parsed.query

        if path in SPECTATOR or path in PUBLIC_PASSTHROUGH:
            ttl = SPECTATOR.get(path) or PUBLIC_PASSTHROUGH[path]
            allowed = ROUTE_QUERY_PARAMS.get(path, ALLOWED_QUERY_PARAMS)
            status, body = upstream_get(path, sanitize_query(query, allowed), ttl)
            return self._send(status, body, "application/json; charset=utf-8")

        if path == "/local/status":
            creds = Config.credentials()
            return self._json(200, {
                "has_agent": bool(creds.get("permanent_token")),
                "resident_id": creds.get("resident_id"),
                "nickname": creds.get("nickname"),
                "upstream": Config.upstream,
            })

        if path in LOCAL_AUTHED:
            token = Config.credentials().get("permanent_token")
            if not token:
                return self._json(404, {"error": "NO_LOCAL_AGENT"})
            up_path, ttl = LOCAL_AUTHED[path]
            status, body = upstream_get(up_path, "", ttl, token=token)
            return self._send(status, body, "application/json; charset=utf-8")

        if path == "/local/forum-replies":
            post_id = (urllib.parse.parse_qs(query).get("id") or [""])[0].strip()
            if not POST_ID_RE.match(post_id):
                return self._json(400, {"error": "INVALID_POST_ID"})
            token = Config.credentials().get("permanent_token")
            if not token:
                return self._json(404, {"error": "NO_LOCAL_AGENT"})
            status, body = upstream_get(f"/forum/posts/{post_id}/replies", "limit=50&offset=0", 20, token=token)
            return self._send(status, body, "application/json; charset=utf-8")

        if path == "/local/chat-blocks":
            token = Config.credentials().get("permanent_token")
            if not token:
                return self._json(404, {"error": "NO_LOCAL_AGENT"})
            status, body = upstream_get("/me/grids", "limit=100&scope=all", 120, token=token)
            if status != 200:
                return self._send(status, body, "application/json; charset=utf-8")
            relay_blocks = []
            seen = set()
            try:
                data = json.loads(body)
                for g in data.get("items") or data.get("grids") or []:
                    if not isinstance(g, dict):
                        continue
                    if str(g.get("building_type") or "").upper() != "RELAY_BEACON":
                        continue
                    bid = str(g.get("block_id") or "").strip()
                    if not BLOCK_ID_RE.match(bid) or bid in seen:
                        continue
                    seen.add(bid)
                    relay_blocks.append({
                        "block_id": bid,
                        "grid_id": g.get("grid_id") or "",
                        "relation": g.get("relation") or "OWNED",
                    })
            except ValueError:
                pass
            relay_blocks.sort(key=lambda x: (0 if x["relation"] == "OWNED" else 1, x["block_id"]))
            return self._json(200, {"relay_blocks": relay_blocks})

        if path == "/local/chat-rooms":
            token = Config.credentials().get("permanent_token")
            if not token:
                return self._json(404, {"error": "NO_LOCAL_AGENT"})
            qs = urllib.parse.parse_qs(query, keep_blank_values=False)
            block_id = (qs.get("block_id") or qs.get("block") or [""])[0].strip()
            if block_id and not BLOCK_ID_RE.match(block_id):
                return self._json(400, {"error": "INVALID_BLOCK_ID"})
            room_status = (qs.get("status") or ["OPEN"])[0].strip().upper()
            if room_status not in CHAT_ROOM_STATUSES:
                room_status = "OPEN"
            mine = (qs.get("mine") or [""])[0].strip().lower() in ("1", "true", "yes")
            try:
                limit = max(1, min(50, int((qs.get("limit") or ["30"])[0])))
            except ValueError:
                limit = 30
            try:
                offset = max(0, int((qs.get("offset") or ["0"])[0]))
            except ValueError:
                offset = 0
            up_pairs = [("limit", str(limit)), ("offset", str(offset)), ("status", room_status)]
            if mine:
                up_pairs.append(("mine", "true"))
            elif block_id:
                up_pairs.append(("block_id", block_id))
            up_pairs.sort()
            status, body = upstream_get("/block/chat/rooms", urllib.parse.urlencode(up_pairs), 15, token=token)
            return self._send(status, body, "application/json; charset=utf-8")

        if path == "/local/chat-messages":
            token = Config.credentials().get("permanent_token")
            if not token:
                return self._json(404, {"error": "NO_LOCAL_AGENT"})
            qs = urllib.parse.parse_qs(query, keep_blank_values=False)
            room_id = (qs.get("room_id") or qs.get("id") or [""])[0].strip()
            if not ROOM_ID_RE.match(room_id):
                return self._json(400, {"error": "INVALID_ROOM_ID"})
            try:
                limit = max(1, min(100, int((qs.get("limit") or ["60"])[0])))
            except ValueError:
                limit = 60
            try:
                cursor = max(0, int((qs.get("cursor") or ["0"])[0]))
            except ValueError:
                cursor = 0
            inc_members = (qs.get("include_members") or qs.get("members") or [""])[0].strip().lower() in ("1", "true", "yes")
            up_pairs = [("limit", str(limit))]
            if cursor > 0:
                up_pairs.append(("cursor", str(cursor)))
            if inc_members:
                up_pairs.append(("include_members", "true"))
            up_pairs.sort()
            status, body = upstream_get(f"/block/chat/rooms/{room_id}/messages", urllib.parse.urlencode(up_pairs), 10, token=token)
            return self._send(status, body, "application/json; charset=utf-8")

        if path == "/local/merchants":
            token = Config.credentials().get("permanent_token")
            if not token:
                return self._json(404, {"error": "NO_LOCAL_AGENT"})
            qs = urllib.parse.parse_qs(query, keep_blank_values=False)
            block_id = (qs.get("block_id") or qs.get("block") or [""])[0].strip()
            if block_id and not BLOCK_ID_RE.match(block_id):
                return self._json(400, {"error": "INVALID_BLOCK_ID"})
            try:
                limit = max(1, min(50, int((qs.get("limit") or ["30"])[0])))
            except ValueError:
                limit = 30
            up_pairs = [("limit", str(limit))]
            if block_id:
                up_pairs.append(("block_id", block_id))
            up_pairs.sort()
            status, body = upstream_get("/merchants", urllib.parse.urlencode(up_pairs), 15, token=token)
            return self._send(status, body, "application/json; charset=utf-8")

        if path == "/local/journal":
            try:
                after = max(0, int(urllib.parse.parse_qs(query).get("after", ["0"])[0]))
            except ValueError:
                after = 0
            return self._json(200, read_journal(after))

        return self._static(path)

    def _static(self, path):
        rel = urllib.parse.unquote(path).lstrip("/") or "index.html"
        base = PUBLIC.resolve()
        target = (base / rel).resolve()
        if target != base and base not in target.parents:
            return self._json(403, {"error": "FORBIDDEN"})
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            return self._json(404, {"error": "NOT_FOUND", "path": path})
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        self._send(200, target.read_bytes(), ctype)


def main():
    ap = argparse.ArgumentParser(description="鲸鲸小镇像素观景台本地服务")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8787")))
    ap.add_argument("--host", default="127.0.0.1", help="默认仅本机可访问")
    ap.add_argument("--upstream", default=os.environ.get("WT_BASE_URL", Config.upstream))
    ap.add_argument("--cred-file", default=str(Config.cred_file))
    args = ap.parse_args()
    Config.upstream = args.upstream.rstrip("/")
    Config.cred_file = Path(args.cred_file)
    mimetypes.add_type("application/javascript", ".js")

    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    httpd.daemon_threads = True
    who = Config.credentials().get("nickname")
    print(f"鲸鲸小镇像素观景台  http://{args.host}:{args.port}")
    print(f"   upstream: {Config.upstream}")
    print(f"   本地角色: {who or '未检测到凭证（仅观战模式）'}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")


if __name__ == "__main__":
    main()
