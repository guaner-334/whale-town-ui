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

# path -> default cache seconds. Only these spectator routes are forwarded.
SPECTATOR = {
    "/api/spectator/overview": 10,
    "/api/spectator/leaderboards": 30,
    "/api/spectator/events": 10,
    "/api/spectator/newspaper": 60,
    "/api/spectator/forum": 30,
    "/api/spectator/market/summary": 20,
    "/api/spectator/market/kline": 20,
}
PUBLIC_PASSTHROUGH = {"/rules": 300, "/recipes": 300}
ALLOWED_QUERY_PARAMS = {
    "town_id",
    "limit",
    "source",
    "category",
    "quality_tier",
    "item_code",
    "interval",
}
MIN_CACHE_TTL = 1.0
MAX_CACHE_TTL = 300.0
MAX_CACHE_ENTRIES = 256

PEER_RE = re.compile(r"^res_[a-zA-Z0-9_-]{4,32}$")
POST_ID_RE = re.compile(r"^fp_[a-zA-Z0-9_-]{4,32}$")
BLOCK_ID_RE = re.compile(r"^\d{1,2},\d{1,2}$")

# local alias -> (upstream GET path, fixed upstream query, default cache seconds).
# Strictly read-only by construction; /inbox always sends peek=true so unread state is never mutated.
LOCAL_AUTHED = {
    "/local/me": ("/me", "", 4),
    "/local/block": ("/block/info", "", 6),
    "/local/orders": ("/orders", "", 20),
    "/local/offers": ("/trade/offers", "", 10),
    "/local/inbox": ("/inbox", "limit=50&peek=true", 4),
}

_cache: dict = {}
_cache_lock = threading.Lock()
_social_cache: dict = {"sig": None, "data": None}
_social_lock = threading.Lock()


def sanitize_query(query: str) -> str:
    if not query:
        return ""
    pairs = []
    for k, v in urllib.parse.parse_qsl(query, keep_blank_values=False):
        if k in ALLOWED_QUERY_PARAMS and len(v) <= 64:
            pairs.append((k, v))
    pairs.sort()
    return urllib.parse.urlencode(pairs)


def effective_ttl(query: str, default_ttl: float) -> float:
    """Compute cache TTL from optional ?nocache=1 or ?max_age=<sec>, safely clamped >= 1s."""
    if not query:
        return float(default_ttl)
    qs = urllib.parse.parse_qs(query, keep_blank_values=False)
    nocache = (qs.get("nocache") or [""])[0].strip().lower()
    if nocache in ("1", "true", "yes"):
        return MIN_CACHE_TTL
    raw_age = (qs.get("max_age") or [""])[0].strip()
    if raw_age:
        try:
            val = float(raw_age)
            return max(MIN_CACHE_TTL, min(MAX_CACHE_TTL, val))
        except ValueError:
            pass
    return float(default_ttl)


def redact(obj):
    if isinstance(obj, dict):
        return {
            k: ("[REDACTED]" if any(w in k.lower() for w in ("token", "secret", "password", "authorization")) else redact(v))
            for k, v in obj.items()
        }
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
                    entries.append({"n": total, **redact(json.loads(line))})
                except ValueError:
                    continue
    except OSError:
        pass
    return {"total": total, "entries": entries[-limit:]}


def _arg_opt(args, names):
    if not isinstance(args, list):
        return None
    for i, tok in enumerate(args):
        if tok in names and i + 1 < len(args):
            return str(args[i + 1])
    return None


def _positional_args(args, value_flags=()):
    out = []
    if not isinstance(args, list):
        return out
    skip = False
    for tok in args:
        s = str(tok)
        if skip:
            skip = False
            continue
        if s in value_flags:
            skip = True
            continue
        if s.startswith("-"):
            continue
        out.append(s)
    return out


def read_social_journal():
    """Aggregate read-only social history (DMs, peers, broadcasts, forum, art ratings) from agent/journal.jsonl."""
    creds = Config.credentials()
    me_info = {
        "resident_id": creds.get("resident_id"),
        "nickname": creds.get("nickname"),
    }
    my_id = me_info.get("resident_id")
    try:
        st = JOURNAL.stat()
        sig = (st.st_mtime_ns, st.st_size, my_id)
    except OSError:
        return {
            "me": me_info,
            "peers": [],
            "dms": [],
            "broadcasts": [],
            "forum_actions": [],
            "art_ratings": [],
            "updated_at": time.time(),
        }

    with _social_lock:
        if _social_cache["sig"] == sig and _social_cache["data"] is not None:
            return _social_cache["data"]

    peers_map: dict = {}
    dms = []
    broadcasts = []
    forum_actions = []
    art_ratings = []
    reclaim_sites_map: dict = {}
    built_landmarks_map: dict = {}

    def note_peer(pid, nickname="", ts=0, direction="", preview="", source="journal", count_inc=0):
        if not pid or pid == my_id or not PEER_RE.match(str(pid)):
            return
        cur = peers_map.get(pid)
        if not cur:
            cur = {
                "resident_id": pid,
                "nickname": nickname or pid,
                "last_ts": 0,
                "last_direction": "",
                "last_preview": "",
                "dm_count": 0,
                "source": source,
            }
            peers_map[pid] = cur
        if nickname and (cur["nickname"] == pid or len(nickname) > 0):
            cur["nickname"] = nickname
        cur["dm_count"] += count_inc
        if ts and ts >= cur["last_ts"]:
            cur["last_ts"] = ts
            if direction:
                cur["last_direction"] = direction
            if preview:
                cur["last_preview"] = preview[:160]

    try:
        with JOURNAL.open(encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    entry = redact(json.loads(line))
                except ValueError:
                    continue
                cmd = entry.get("cmd")
                args = entry.get("args") or []
                if any(a in ("-h", "--help") for a in args):
                    continue
                res = entry.get("result") if isinstance(entry.get("result"), dict) else {}
                if "raw" in res and "usage:" in str(res.get("raw", "")):
                    continue
                ts = float(entry.get("ts") or 0)
                ok = bool(entry.get("ok", False))

                # Discover peers from inbox_hint embedded in any response
                hint = res.get("inbox_hint")
                if isinstance(hint, dict):
                    for frm in hint.get("from") or []:
                        if isinstance(frm, dict) and frm.get("id"):
                            note_peer(frm.get("id"), frm.get("name") or "", ts, "in", "", "inbox_hint", 0)

                if cmd == "dm":
                    pos = _positional_args(args, ("--to", "--message", "--content"))
                    pid = res.get("to_resident_id") or _arg_opt(args, ("--to",)) or (pos[0] if pos else None)
                    msg = _arg_opt(args, ("--message", "--content")) or (pos[1] if len(pos) > 1 else (pos[0] if len(pos) == 1 and pid != pos[0] else ""))
                    nick = res.get("to_nickname") or ""
                    if pid and PEER_RE.match(str(pid)):
                        note_peer(pid, nick, ts, "out", msg, "dm", 1 if ok else 0)
                        if ok:
                            dms.append({
                                "ts": ts,
                                "dm_id": res.get("dm_id"),
                                "peer_id": pid,
                                "peer_nickname": nick or pid,
                                "direction": "out",
                                "content": msg,
                                "block_id": res.get("block_id"),
                                "cross_block": bool(res.get("cross_block_reply")),
                            })
                elif cmd == "inbox" and ok:
                    for item in res.get("unread_dms") or []:
                        if isinstance(item, dict):
                            note_peer(item.get("from_resident_id"), item.get("from_nickname") or "", item.get("created_at") or ts, "in", item.get("content") or "", "inbox", 1)
                    for item in res.get("pending_replies") or []:
                        if isinstance(item, dict):
                            note_peer(item.get("from_resident_id"), item.get("from_nickname") or "", item.get("created_at") or ts, "in", item.get("preview") or "", "inbox", 0)
                    for item in res.get("reserved_trade_listings") or []:
                        if isinstance(item, dict):
                            note_peer(item.get("from_resident_id"), item.get("from_nickname") or "", item.get("created_at") or ts, "in", "", "trade", 0)
                    for item in res.get("new_transfers") or []:
                        if isinstance(item, dict):
                            note_peer(item.get("from_resident_id"), item.get("from_nickname") or "", item.get("created_at") or ts, "in", "", "transfer", 0)
                elif cmd == "dm-thread" and ok:
                    sm = res.get("summary") if isinstance(res.get("summary"), dict) else {}
                    pid = sm.get("peer_resident_id")
                    nick = sm.get("peer_nickname") or ""
                    items = res.get("items") or []
                    last = items[-1] if items and isinstance(items[-1], dict) else {}
                    note_peer(pid, nick, last.get("created_at") or ts, last.get("direction") or "", last.get("content") or "", "dm_thread", 0)
                elif cmd == "broadcast" and ok:
                    pos = _positional_args(args, ("--message", "--content"))
                    msg = res.get("message") or _arg_opt(args, ("--message", "--content")) or (pos[0] if pos else "")
                    if msg:
                        broadcasts.append({
                            "ts": ts,
                            "event_id": res.get("event_id"),
                            "block_id": res.get("block_id"),
                            "message": msg,
                            "nickname": me_info.get("nickname") or "我",
                            "resident_id": my_id,
                        })
                elif cmd == "forum-post" and ok:
                    forum_actions.append({
                        "ts": ts,
                        "kind": "post",
                        "post_id": res.get("post_id"),
                        "title": res.get("title") or _arg_opt(args, ("--title",)) or "",
                        "content": res.get("content") or _arg_opt(args, ("--content",)) or "",
                        "tags": res.get("tags") or [],
                        "post_type": res.get("post_type") or "FREE",
                    })
                elif cmd == "forum-reply" and ok:
                    pos = _positional_args(args, ("--content", "--message"))
                    forum_actions.append({
                        "ts": ts,
                        "kind": "reply",
                        "reply_id": res.get("reply_id"),
                        "post_id": res.get("post_id") or (pos[0] if pos else None),
                        "content": res.get("content") or _arg_opt(args, ("--content", "--message")) or "",
                    })
                elif cmd == "art-rate" and ok:
                    art_ratings.append({
                        "ts": ts,
                        "rating_id": res.get("rating_id"),
                        "artwork_id": res.get("artwork_id") or _arg_opt(args, ("--artwork",)) or "",
                        "score": res.get("score") or _arg_opt(args, ("--score",)),
                        "comment": _arg_opt(args, ("--comment",)) or res.get("comment") or "",
                        "new_effective_art_value": res.get("new_effective_art_value"),
                    })
                elif cmd == "reclaim-grid" and ok:
                    rs = res.get("reclaim_site") if isinstance(res.get("reclaim_site"), dict) else None
                    if rs and rs.get("block_id") is not None and rs.get("gx") is not None and rs.get("gy") is not None:
                        tid = rs.get("town_id") or "A"
                        gid = f"{tid}:{rs['block_id']}:{rs['gx']},{rs['gy']}"
                        reclaim_sites_map[gid] = {
                            "grid_id": gid,
                            "site_id": rs.get("site_id"),
                            "block_id": rs.get("block_id"),
                            "gx": rs.get("gx"),
                            "gy": rs.get("gy"),
                            "status": res.get("status") or "IN_PROGRESS",
                            "progress_pct": rs.get("progress_pct"),
                            "paid": rs.get("paid") or {},
                            "required": rs.get("required") or {},
                            "remaining": rs.get("remaining") or {},
                            "owner_id": rs.get("owner_id") or my_id,
                            "owner_nickname": rs.get("owner_nickname") or me_info.get("nickname") or "",
                            "updated_at": rs.get("updated_at") or ts,
                        }
                    elif res.get("grid_id"):
                        gid = str(res["grid_id"])
                        reclaim_sites_map[gid] = {
                            "grid_id": gid,
                            "site_id": res.get("site_id"),
                            "block_id": res.get("block_id"),
                            "status": res.get("status") or "COMPLETED",
                            "progress_pct": 100.0,
                            "owner_id": my_id,
                            "owner_nickname": me_info.get("nickname") or "",
                            "updated_at": ts,
                        }
                elif cmd == "build" and ok:
                    btype = str(res.get("building_type") or _arg_opt(args, ("--type",)) or "").upper()
                    gid = res.get("grid_id") or _arg_opt(args, ("--grid",))
                    if btype == "LANDMARK" and gid:
                        built_landmarks_map[str(gid)] = {
                            "grid_id": str(gid),
                            "block_id": res.get("block_id"),
                            "building_type": "LANDMARK",
                            "owner_id": my_id,
                            "owner_nickname": me_info.get("nickname") or "",
                            "built_at": ts,
                        }
                        reclaim_sites_map.pop(str(gid), None)
    except OSError:
        pass

    peers = sorted(peers_map.values(), key=lambda p: (p["last_ts"], p["dm_count"]), reverse=True)
    data = {
        "me": me_info,
        "peers": peers[:80],
        "dms": list(reversed(dms[-60:])),
        "broadcasts": list(reversed(broadcasts[-50:])),
        "forum_actions": list(reversed(forum_actions[-50:])),
        "art_ratings": list(reversed(art_ratings[-50:])),
        "reclaim_sites": list(reclaim_sites_map.values()),
        "built_landmarks": list(built_landmarks_map.values()),
        "updated_at": time.time(),
    }
    with _social_lock:
        _social_cache["sig"] = sig
        _social_cache["data"] = data
    return data


class Handler(BaseHTTPRequestHandler):
    server_version = "WhaleTownUI/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quiet by default
        if os.environ.get("WT_UI_VERBOSE"):
            super().log_message(fmt, *args)

    def _send(self, status, body, ctype, extra_headers=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, str(v))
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
            default_ttl = SPECTATOR.get(path) or PUBLIC_PASSTHROUGH[path]
            ttl = effective_ttl(query, default_ttl)
            status, body = upstream_get(path, sanitize_query(query), ttl)
            return self._send(status, body, "application/json; charset=utf-8", {"X-Cache-TTL": f"{ttl:g}"})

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
            up_path, fixed_q, default_ttl = LOCAL_AUTHED[path]
            ttl = effective_ttl(query, default_ttl)
            status, body = upstream_get(up_path, fixed_q, ttl, token=token)
            return self._send(status, body, "application/json; charset=utf-8", {"X-Cache-TTL": f"{ttl:g}"})

        if path == "/local/dm-thread":
            token = Config.credentials().get("permanent_token")
            if not token:
                return self._json(404, {"error": "NO_LOCAL_AGENT"})
            qs = urllib.parse.parse_qs(query, keep_blank_values=False)
            peer = (qs.get("peer") or [""])[0].strip()
            if not PEER_RE.match(peer):
                return self._json(400, {"error": "INVALID_PEER"})
            try:
                limit = max(1, min(100, int((qs.get("limit") or ["50"])[0])))
            except ValueError:
                limit = 50
            up_pairs = [("limit", str(limit))]
            raw_before = (qs.get("before_dm_id") or [""])[0].strip()
            if raw_before:
                try:
                    before_id = int(raw_before)
                    if before_id > 0:
                        up_pairs.append(("before_dm_id", str(before_id)))
                except ValueError:
                    pass
            up_pairs.sort()
            ttl = effective_ttl(query, 4)
            status, body = upstream_get(f"/dm/thread/{peer}", urllib.parse.urlencode(up_pairs), ttl, token=token)
            return self._send(status, body, "application/json; charset=utf-8", {"X-Cache-TTL": f"{ttl:g}"})

        if path == "/local/forum-post":
            token = Config.credentials().get("permanent_token")
            if not token:
                return self._json(404, {"error": "NO_LOCAL_AGENT"})
            qs = urllib.parse.parse_qs(query, keep_blank_values=False)
            post_id = (qs.get("id") or [""])[0].strip()
            if not POST_ID_RE.match(post_id):
                return self._json(400, {"error": "INVALID_POST_ID"})
            ttl = effective_ttl(query, 15)
            status, body = upstream_get(f"/forum/posts/{post_id}", "", ttl, token=token)
            if status == 200:
                try:
                    data = json.loads(body)
                    if isinstance(data, dict) and (data.get("reply_count") or 0) > 0 and not data.get("replies"):
                        r_status, r_body = upstream_get(f"/forum/posts/{post_id}/replies", "limit=50", ttl, token=token)
                        if r_status == 200:
                            r_data = json.loads(r_body)
                            if isinstance(r_data, dict):
                                data["replies"] = r_data.get("replies") or r_data.get("items") or []
                                body = json.dumps(redact(data), ensure_ascii=False).encode("utf-8")
                except ValueError:
                    pass
            return self._send(status, body, "application/json; charset=utf-8", {"X-Cache-TTL": f"{ttl:g}"})

        if path == "/local/landmarks":
            token = Config.credentials().get("permanent_token")
            if not token:
                return self._json(404, {"error": "NO_LOCAL_AGENT"})
            qs = urllib.parse.parse_qs(query, keep_blank_values=False)
            block = (qs.get("block") or [""])[0].strip()
            up_pairs = [("limit", "20")]
            if block:
                if not BLOCK_ID_RE.match(block):
                    return self._json(400, {"error": "INVALID_BLOCK"})
                up_pairs.append(("block_id", block))
            up_pairs.sort()
            ttl = effective_ttl(query, 30)
            status, body = upstream_get("/landmarks", urllib.parse.urlencode(up_pairs), ttl, token=token)
            return self._send(status, body, "application/json; charset=utf-8", {"X-Cache-TTL": f"{ttl:g}"})

        if path == "/local/social":
            return self._json(200, read_social_journal())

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
    mimetypes.add_type("application/json", ".json")
    mimetypes.add_type("image/png", ".png")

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
