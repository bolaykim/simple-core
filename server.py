#!/usr/bin/env python3
"""
Simple Core (SC v1) - Self-Hosted Data & Multi-Device Sync Hub (Python 3 Runtime)
Part of the "Simple Series"

Features:
- 100% Python Standard Library (zero pip dependencies required)
- Identical REST API & Smart Conflict-Free Merge Engine to server.js
- Runs locally on Windows (`python server.py`) or in Docker/TrueNAS (`python:3.12-alpine`)
"""

import hashlib
import json
import mimetypes
import os
import random
import re
import shutil
import string
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PORT", "3080"))
HOST = os.environ.get("HOST", "0.0.0.0")
DATA_DIR = os.environ.get("DATA_DIR", os.path.join(BASE_DIR, "data"))
DB_FILE = os.path.join(DATA_DIR, "simple-core-db.json")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
PUBLIC_DIR = os.path.join(BASE_DIR, "public")

DEFAULT_SYNC_KEY = os.environ.get("SYNC_KEY", "simple-core-key")
SERVER_NAME = os.environ.get("SERVER_NAME", "Simple Core (TrueNAS)")
TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000  # 30 days
MAX_SYNC_LOGS = 100
MAX_BACKUPS = 10
SERVER_START_TIME = int(time.time() * 1000)

KNOWN_APPS = {
    "shopping-list": {
        "id": "shopping-list",
        "name": "Simple Shopping List",
        "icon": "🛒",
        "description": "Real-time grocery & shopping list synchronization with smart conflict merging and crossed-item tracking.",
        "version": "1.0.0",
    },
    "budget-tracker": {
        "id": "budget-tracker",
        "name": "Simple Budget Tracker",
        "icon": "💰",
        "description": "Monthly expense & income ledger, category budgets, and yearly wealth position synchronization.",
        "version": "1.0.0",
    },
}

db = {}


def now_ms() -> int:
    return int(time.time() * 1000)


def rand_suffix(length: int = 5) -> str:
    return "".join(random.choices(string.ascii_lowercase + string.digits, k=length))


def ensure_directories():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(BACKUP_DIR, exist_ok=True)


def create_initial_database() -> dict:
    now = now_ms()
    return {
        "meta": {
            "schemaVersion": 1,
            "serverName": SERVER_NAME,
            "syncKey": DEFAULT_SYNC_KEY,
            "createdAt": now,
            "updatedAt": now,
            "totalSyncCount": 0,
        },
        "apps": {
            "shopping-list": {
                "appId": "shopping-list",
                "items": [
                    {
                        "id": "item_starter_1",
                        "text": "Fresh Milk",
                        "completed": False,
                        "createdAt": now - 3600000 * 3,
                        "updatedAt": now - 3600000 * 3,
                    },
                    {
                        "id": "item_starter_2",
                        "text": "Whole Wheat Bread",
                        "completed": False,
                        "createdAt": now - 3600000 * 2,
                        "updatedAt": now - 3600000 * 2,
                    },
                    {
                        "id": "item_starter_3",
                        "text": "Apples & Bananas",
                        "completed": True,
                        "createdAt": now - 3600000,
                        "updatedAt": now - 1800000,
                    },
                ],
                "deletedMap": {},
                "settings": {},
                "settingsUpdatedAt": 0,
                "lastSyncedAt": now,
                "updatedBy": "Simple Core Initializer",
            },
            "budget-tracker": {
                "appId": "budget-tracker",
                "items": [],
                "deletedMap": {},
                "settings": {},
                "settingsUpdatedAt": 0,
                "lastSyncedAt": 0,
                "updatedBy": "Simple Core Initializer",
            },
        },
        "devices": {},
        "syncLogs": [
            {
                "id": f"log_{now}",
                "timestamp": now,
                "appId": "system",
                "deviceName": "Simple Core Server",
                "action": "Server initialized and ready for device pairing",
                "itemCount": 3,
            }
        ],
    }


def prune_old_backups():
    try:
        files = [
            os.path.join(BACKUP_DIR, f)
            for f in os.listdir(BACKUP_DIR)
            if f.startswith("backup-") and f.endswith(".json")
        ]
        files.sort(key=lambda p: os.path.getmtime(p), reverse=True)
        for old_file in files[MAX_BACKUPS:]:
            os.remove(old_file)
    except Exception:
        pass


def save_database(create_rolling_backup: bool = False):
    ensure_directories()
    db.setdefault("meta", {})["updatedAt"] = now_ms()
    temp_file = f"{DB_FILE}.tmp"
    payload = json.dumps(db, indent=2, ensure_ascii=False)
    with open(temp_file, "w", encoding="utf-8") as f:
        f.write(payload)
    os.replace(temp_file, DB_FILE)

    if create_rolling_backup:
        try:
            stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H-%M-%SZ")
            backup_path = os.path.join(BACKUP_DIR, f"backup-{stamp}.json")
            with open(backup_path, "w", encoding="utf-8") as f:
                f.write(payload)
            prune_old_backups()
        except Exception:
            pass


def load_database():
    global db
    ensure_directories()
    if not os.path.exists(DB_FILE):
        db = create_initial_database()
        save_database(True)
        return db

    try:
        with open(DB_FILE, "r", encoding="utf-8") as f:
            parsed = json.load(f)
        parsed.setdefault("meta", {})
        parsed["meta"].setdefault("syncKey", DEFAULT_SYNC_KEY)
        parsed["meta"].setdefault("serverName", SERVER_NAME)
        if os.environ.get("FORCE_ENV_SYNC_KEY") == "true" and os.environ.get("SYNC_KEY"):
            parsed["meta"]["syncKey"] = os.environ["SYNC_KEY"]

        parsed.setdefault("apps", {})
        for app_key in ("shopping-list", "budget-tracker"):
            parsed["apps"].setdefault(
                app_key,
                {
                    "appId": app_key,
                    "items": [],
                    "deletedMap": {},
                    "settings": {},
                    "settingsUpdatedAt": 0,
                    "lastSyncedAt": 0,
                    "updatedBy": "",
                },
            )
        parsed.setdefault("devices", {})
        if not isinstance(parsed.get("syncLogs"), list):
            parsed["syncLogs"] = []
        db = parsed
        return db
    except Exception:
        try:
            shutil.copyfile(DB_FILE, os.path.join(BACKUP_DIR, f"corrupt-{now_ms()}.json"))
        except Exception:
            pass
        db = create_initial_database()
        save_database(True)
        return db


def add_sync_log(app_id: str, device_name: str, action: str, item_count: int = 0):
    entry = {
        "id": f"log_{now_ms()}_{rand_suffix(4)}",
        "timestamp": now_ms(),
        "appId": app_id or "shopping-list",
        "deviceName": device_name or "Unknown Device",
        "action": action,
        "itemCount": int(item_count or 0),
    }
    db.setdefault("syncLogs", []).insert(0, entry)
    del db["syncLogs"][MAX_SYNC_LOGS:]


def ensure_app_bucket(app_id: str) -> dict:
    clean_id = re.sub(r"[^a-z0-9\-_]", "", str(app_id or "shopping-list").lower()) or "shopping-list"
    if clean_id not in db["apps"]:
        db["apps"][clean_id] = {
            "appId": clean_id,
            "items": [],
            "deletedMap": {},
            "settings": {},
            "settingsUpdatedAt": 0,
            "lastSyncedAt": 0,
            "updatedBy": "",
        }
    return db["apps"][clean_id]


def sanitize_item(raw_item: dict, app_id: str):
    if not isinstance(raw_item, dict):
        return None
    now = now_ms()
    item_id = str(raw_item.get("id") or f"item_{now}_{rand_suffix(5)}").strip()
    created_at = int(raw_item.get("createdAt") or now)
    updated_at = int(raw_item.get("updatedAt") or created_at or now)

    if app_id == "shopping-list":
        text = str(raw_item.get("text") or "").strip()
        if not text:
            return None
        out = dict(raw_item)
        out.update(
            {
                "id": item_id,
                "text": text,
                "completed": bool(raw_item.get("completed", False)),
                "createdAt": created_at,
                "updatedAt": updated_at,
            }
        )
        return out

    out = dict(raw_item)
    out.update({"id": item_id, "createdAt": created_at, "updatedAt": updated_at})
    return out


def perform_smart_merge(app_id: str, client_payload: dict, client_meta: dict) -> dict:
    bucket = ensure_app_bucket(app_id)
    now = now_ms()

    incoming_raw = client_payload.get("items") if isinstance(client_payload.get("items"), list) else []
    incoming_del = client_payload.get("deletedMap") if isinstance(client_payload.get("deletedMap"), dict) else {}

    server_items = bucket.get("items") if isinstance(bucket.get("items"), list) else []
    server_del = bucket.get("deletedMap") if isinstance(bucket.get("deletedMap"), dict) else {}

    # 1. Merge deletion tombstones
    merged_deleted = dict(server_del)
    for k, v in incoming_del.items():
        try:
            num_time = int(v)
        except Exception:
            num_time = 0
        if num_time > int(merged_deleted.get(k) or 0):
            merged_deleted[k] = num_time

    # 2. Prune tombstones older than 30 days
    cutoff = now - TOMBSTONE_RETENTION_MS
    merged_deleted = {k: int(v) for k, v in merged_deleted.items() if int(v) >= cutoff}

    # 3. Merge items by ID (Last-Write-Wins via updatedAt)
    incoming_items = [x for x in (sanitize_item(i, app_id) for i in incoming_raw) if x]
    client_map = {i["id"]: i for i in incoming_items}
    server_map = {i["id"]: i for i in server_items if isinstance(i, dict) and "id" in i}
    all_ids = set(server_map.keys()) | set(client_map.keys())

    updated_count = 0
    merged_items = []

    for item_id in all_ids:
        del_time = int(merged_deleted.get(item_id) or 0)
        c_item = client_map.get(item_id)
        s_item = server_map.get(item_id)

        chosen = None
        if c_item and s_item:
            if int(c_item.get("updatedAt", 0)) > int(s_item.get("updatedAt", 0)):
                chosen = c_item
                updated_count += 1
            else:
                chosen = s_item
        elif c_item:
            chosen = c_item
            if del_time <= int(c_item.get("updatedAt", 0)):
                updated_count += 1
        elif s_item:
            chosen = s_item

        if chosen and del_time <= int(chosen.get("updatedAt", 0)):
            merged_items.append(chosen)

    merged_items.sort(key=lambda x: int(x.get("createdAt") or 0), reverse=True)

    # 4. Merge optional settings
    client_settings = client_payload.get("settings")
    if isinstance(client_settings, dict) and client_settings:
        c_set_time = int(client_payload.get("settingsUpdatedAt") or now)
        if c_set_time >= int(bucket.get("settingsUpdatedAt") or 0):
            bucket["settings"] = {**(bucket.get("settings") or {}), **client_settings}
            bucket["settingsUpdatedAt"] = c_set_time

    bucket["items"] = merged_items
    bucket["deletedMap"] = merged_deleted
    bucket["lastSyncedAt"] = now
    bucket["updatedBy"] = client_meta.get("deviceName") or client_meta.get("userAgent") or "Synced Device"

    db["meta"]["totalSyncCount"] = int(db["meta"].get("totalSyncCount") or 0) + 1

    raw_dev_id = client_meta.get("deviceId")
    if not raw_dev_id:
        digest = hashlib.md5(f"{client_meta.get('deviceName', '')}{client_meta.get('ip', '')}".encode()).hexdigest()[:10]
        raw_dev_id = f"dev_{digest}"

    existing_dev = db["devices"].get(raw_dev_id, {})
    db["devices"][raw_dev_id] = {
        "deviceId": raw_dev_id,
        "deviceName": client_meta.get("deviceName") or existing_dev.get("deviceName") or "Simple Series Device",
        "appId": app_id,
        "ip": client_meta.get("ip") or existing_dev.get("ip") or "local",
        "userAgent": client_meta.get("userAgent") or existing_dev.get("userAgent") or "",
        "firstSeenAt": existing_dev.get("firstSeenAt") or now,
        "lastSyncAt": now,
        "syncCount": int(existing_dev.get("syncCount") or 0) + 1,
    }

    add_sync_log(
        app_id,
        db["devices"][raw_dev_id]["deviceName"],
        f"Synced {len(merged_items)} item{'' if len(merged_items) == 1 else 's'} ({updated_count} updated from device)",
        len(merged_items),
    )
    save_database(False)

    completed_cnt = sum(1 for i in merged_items if i.get("completed"))
    return {
        "ok": True,
        "appId": bucket["appId"],
        "items": bucket["items"],
        "deletedMap": bucket["deletedMap"],
        "settings": bucket.get("settings", {}),
        "settingsUpdatedAt": bucket.get("settingsUpdatedAt", 0),
        "lastSyncedAt": bucket["lastSyncedAt"],
        "serverName": db["meta"]["serverName"],
        "stats": {
            "totalItems": len(merged_items),
            "completedItems": completed_cnt,
            "pendingItems": len(merged_items) - completed_cnt,
            "tombstonesCount": len(merged_deleted),
        },
    }


class SimpleCoreHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Clean concise request logs
        pass

    def _send_cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, Authorization, X-Sync-Key, X-Simple-Key, X-Device-Id, X-Device-Name",
        )
        self.send_header("Access-Control-Max-Age", "86400")

    def _send_json(self, status: int, data: dict):
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        if not raw.strip():
            return {}
        return json.loads(raw)

    def _extract_sync_key(self, query_params: dict, body: dict) -> str:
        header_key = self.headers.get("X-Sync-Key") or self.headers.get("X-Simple-Key")
        if header_key:
            return header_key.strip()
        auth = self.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        if "key" in query_params:
            return query_params["key"][0].strip()
        if "syncKey" in query_params:
            return query_params["syncKey"][0].strip()
        if isinstance(body, dict):
            return str(body.get("syncKey") or body.get("key") or "").strip()
        return ""

    def _is_authorized(self, query_params: dict, body: dict) -> bool:
        configured = str(db.get("meta", {}).get("syncKey") or "").strip()
        if not configured:
            return True
        return self._extract_sync_key(query_params, body) == configured

    def _client_meta(self, body: dict) -> dict:
        ip = (self.headers.get("X-Forwarded-For") or self.client_address[0] or "local").split(",")[0].strip()
        ua = self.headers.get("User-Agent") or ""
        dev_id = self.headers.get("X-Device-Id") or (body.get("deviceId") if isinstance(body, dict) else "") or ""
        dev_name = (
            self.headers.get("X-Device-Name")
            or (body.get("deviceName") or body.get("updatedBy") if isinstance(body, dict) else "")
            or ""
        )
        return {"ip": ip, "userAgent": ua, "deviceId": dev_id, "deviceName": dev_name}

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors()
        self.end_headers()

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_PATCH(self):
        self._dispatch("PATCH")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def _dispatch(self, method: str):
        parsed = urlparse(self.path)
        pathname = parsed.path
        query_params = parse_qs(parsed.query)

        # Public health check
        if pathname == "/api/v1/health" and method == "GET":
            self._send_json(
                200,
                {
                    "ok": True,
                    "service": "Simple Core",
                    "series": "Simple Series",
                    "version": "1.0.0",
                    "serverName": db["meta"]["serverName"],
                    "authRequired": bool(db["meta"].get("syncKey")),
                    "uptimeSeconds": max(0, (now_ms() - SERVER_START_TIME) // 1000),
                    "timestamp": now_ms(),
                },
            )
            return

        body = {}
        if pathname.startswith("/api/") and method in ("POST", "PUT", "PATCH", "DELETE"):
            try:
                body = self._read_json_body()
            except Exception as e:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON payload: {e}"})
                return

        if pathname.startswith("/api/"):
            if not self._is_authorized(query_params, body):
                self._send_json(
                    401,
                    {
                        "ok": False,
                        "error": "Unauthorized. Invalid or missing Sync Key.",
                        "serverName": db["meta"]["serverName"],
                    },
                )
                return

        # 1. Server Info
        if pathname == "/api/v1/info" and method == "GET":
            all_app_ids = list(dict.fromkeys(list(KNOWN_APPS.keys()) + list(db["apps"].keys())))
            apps_summary = []
            for app_id in all_app_ids:
                bucket = db["apps"].get(app_id, {"items": [], "deletedMap": {}, "lastSyncedAt": 0})
                known = KNOWN_APPS.get(
                    app_id,
                    {
                        "name": " ".join(w.capitalize() for w in app_id.split("-")),
                        "icon": "📦",
                        "description": "Custom Simple Series application dataset.",
                    },
                )
                items = bucket.get("items") or []
                comp = sum(1 for i in items if i.get("completed"))
                apps_summary.append(
                    {
                        "appId": app_id,
                        "name": known["name"],
                        "icon": known["icon"],
                        "description": known["description"],
                        "totalItems": len(items),
                        "completedItems": comp,
                        "pendingItems": len(items) - comp,
                        "tombstonesCount": len(bucket.get("deletedMap") or {}),
                        "lastSyncedAt": bucket.get("lastSyncedAt") or 0,
                        "updatedBy": bucket.get("updatedBy") or "",
                    }
                )

            db_size = os.path.getsize(DB_FILE) if os.path.exists(DB_FILE) else 0
            devices_sorted = sorted(
                db.get("devices", {}).values(), key=lambda d: int(d.get("lastSyncAt") or 0), reverse=True
            )
            self._send_json(
                200,
                {
                    "ok": True,
                    "serverName": db["meta"]["serverName"],
                    "version": "1.0.0",
                    "uptimeSeconds": max(0, (now_ms() - SERVER_START_TIME) // 1000),
                    "totalSyncCount": db["meta"].get("totalSyncCount", 0),
                    "dataDir": DATA_DIR,
                    "dbFileSizeBytes": db_size,
                    "apps": apps_summary,
                    "devices": devices_sorted,
                    "syncLogs": (db.get("syncLogs") or [])[:50],
                },
            )
            return

        # 2. Universal Sync Endpoint
        if (pathname == "/api/v1/sync" or pathname.startswith("/api/v1/sync/")) and method == "POST":
            parts = [p for p in pathname.split("/") if p]
            app_id = parts[3] if len(parts) > 3 else (body.get("appId") or "shopping-list")
            res_data = perform_smart_merge(app_id, body, self._client_meta(body))
            self._send_json(200, res_data)
            return

        # 3. Direct App Bucket Access
        if pathname.startswith("/api/v1/apps/"):
            parts = [p for p in pathname.split("/") if p]
            app_id = parts[3] if len(parts) > 3 else "shopping-list"
            bucket = ensure_app_bucket(app_id)
            if method == "GET":
                self._send_json(200, {"ok": True, **bucket})
                return
            if method == "PUT":
                now = now_ms()
                if isinstance(body.get("items"), list):
                    bucket["items"] = [x for x in (sanitize_item(i, app_id) for i in body["items"]) if x]
                if isinstance(body.get("deletedMap"), dict):
                    bucket["deletedMap"] = body["deletedMap"]
                if isinstance(body.get("settings"), dict):
                    bucket["settings"] = body["settings"]
                    bucket["settingsUpdatedAt"] = now
                bucket["lastSyncedAt"] = now
                bucket["updatedBy"] = body.get("deviceName") or "Web Dashboard Import"
                add_sync_log(app_id, bucket["updatedBy"], f"Replaced dataset ({len(bucket['items'])} items)", len(bucket["items"]))
                save_database(True)
                self._send_json(200, {"ok": True, **bucket})
                return

        # 4. Shopping List Granular CRUD
        if pathname == "/api/v1/shopping-list/items":
            bucket = ensure_app_bucket("shopping-list")
            if method == "GET":
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "items": bucket["items"],
                        "deletedMap": bucket["deletedMap"],
                        "lastSyncedAt": bucket["lastSyncedAt"],
                    },
                )
                return
            if method == "POST":
                text = str(body.get("text") or "").strip()
                if not text:
                    self._send_json(400, {"ok": False, "error": "Item text is required"})
                    return
                now = now_ms()
                new_item = {
                    "id": body.get("id") or f"item_{now}_{rand_suffix(5)}",
                    "text": text,
                    "completed": bool(body.get("completed", False)),
                    "createdAt": now,
                    "updatedAt": now,
                }
                bucket["items"].insert(0, new_item)
                bucket["lastSyncedAt"] = now
                bucket["updatedBy"] = body.get("deviceName") or "Simple Core Dashboard"
                add_sync_log("shopping-list", bucket["updatedBy"], f'Added "{text}"', len(bucket["items"]))
                save_database(False)
                self._send_json(201, {"ok": True, "item": new_item, "items": bucket["items"]})
                return

        if pathname.startswith("/api/v1/shopping-list/items/"):
            item_id = unquote(pathname[len("/api/v1/shopping-list/items/") :])
            bucket = ensure_app_bucket("shopping-list")
            now = now_ms()

            if method in ("PATCH", "PUT"):
                target = next((i for i in bucket["items"] if i.get("id") == item_id), None)
                if not target:
                    self._send_json(404, {"ok": False, "error": "Shopping list item not found"})
                    return
                if isinstance(body.get("text"), str) and body["text"].strip():
                    target["text"] = body["text"].strip()
                if isinstance(body.get("completed"), bool):
                    target["completed"] = body["completed"]
                target["updatedAt"] = now
                bucket["lastSyncedAt"] = now
                add_sync_log(
                    "shopping-list",
                    "Simple Core Dashboard",
                    f'Updated "{target["text"]}" ({"crossed" if target["completed"] else "active"})',
                    len(bucket["items"]),
                )
                save_database(False)
                self._send_json(200, {"ok": True, "item": target, "items": bucket["items"]})
                return

            if method == "DELETE":
                target = next((i for i in bucket["items"] if i.get("id") == item_id), None)
                removed_text = target["text"] if target else item_id
                bucket["items"] = [i for i in bucket["items"] if i.get("id") != item_id]
                bucket["deletedMap"][item_id] = now
                bucket["lastSyncedAt"] = now
                add_sync_log("shopping-list", "Simple Core Dashboard", f'Deleted "{removed_text}"', len(bucket["items"]))
                save_database(False)
                self._send_json(
                    200,
                    {"ok": True, "deletedId": item_id, "items": bucket["items"], "deletedMap": bucket["deletedMap"]},
                )
                return

        # 5. Shopping List Bulk Actions
        if pathname == "/api/v1/shopping-list/actions" and method == "POST":
            bucket = ensure_app_bucket("shopping-list")
            action = body.get("action")
            now = now_ms()

            if action == "clear-completed":
                completed = [i for i in bucket["items"] if i.get("completed")]
                for item in completed:
                    bucket["deletedMap"][item["id"]] = now
                bucket["items"] = [i for i in bucket["items"] if not i.get("completed")]
                bucket["lastSyncedAt"] = now
                add_sync_log("shopping-list", "Simple Core Dashboard", f"Cleared {len(completed)} crossed-off items", len(bucket["items"]))
                save_database(False)
                self._send_json(
                    200,
                    {"ok": True, "clearedCount": len(completed), "items": bucket["items"], "deletedMap": bucket["deletedMap"]},
                )
                return

            if action == "uncheck-all":
                cnt = 0
                for item in bucket["items"]:
                    if item.get("completed"):
                        item["completed"] = False
                        item["updatedAt"] = now
                        cnt += 1
                bucket["lastSyncedAt"] = now
                add_sync_log("shopping-list", "Simple Core Dashboard", f"Reset checks on {cnt} items", len(bucket["items"]))
                save_database(False)
                self._send_json(200, {"ok": True, "resetCount": cnt, "items": bucket["items"]})
                return

            if action == "clear-all":
                cnt = len(bucket["items"])
                for item in bucket["items"]:
                    bucket["deletedMap"][item["id"]] = now
                bucket["items"] = []
                bucket["lastSyncedAt"] = now
                add_sync_log("shopping-list", "Simple Core Dashboard", f"Cleared all {cnt} items", 0)
                save_database(True)
                self._send_json(200, {"ok": True, "clearedCount": cnt, "items": [], "deletedMap": bucket["deletedMap"]})
                return

            self._send_json(400, {"ok": False, "error": "Unknown action"})
            return

        # 6. Device Removal
        if pathname.startswith("/api/v1/devices/") and method == "DELETE":
            dev_id = unquote(pathname[len("/api/v1/devices/") :])
            if dev_id in db.get("devices", {}):
                name = db["devices"][dev_id].get("deviceName", dev_id)
                del db["devices"][dev_id]
                add_sync_log("system", "Simple Core Dashboard", f'Removed device "{name}"', 0)
                save_database(False)
            self._send_json(200, {"ok": True, "devices": list(db.get("devices", {}).values())})
            return

        # 7. Server Settings & Sync Key Rotation
        if pathname == "/api/v1/settings" and method == "POST":
            if isinstance(body.get("serverName"), str) and body["serverName"].strip():
                db["meta"]["serverName"] = body["serverName"].strip()
            if isinstance(body.get("newSyncKey"), str):
                cleaned = body["newSyncKey"].strip()
                if len(cleaned) < 4:
                    self._send_json(400, {"ok": False, "error": "Sync Key must be at least 4 characters long"})
                    return
                db["meta"]["syncKey"] = cleaned
                add_sync_log("system", "Simple Core Dashboard", "Updated server configuration / Sync Key", 0)
            save_database(True)
            self._send_json(200, {"ok": True, "serverName": db["meta"]["serverName"], "syncKey": db["meta"]["syncKey"]})
            return

        # 8. Backup & Restore
        if pathname == "/api/v1/backup" and method == "GET":
            self._send_json(
                200,
                {
                    "ok": True,
                    "backupType": "simple-core-full-snapshot",
                    "exportedAt": datetime.now(timezone.utc).isoformat(),
                    "data": db,
                },
            )
            return

        if pathname == "/api/v1/restore" and method == "POST":
            if isinstance(body, dict) and body.get("backupType") == "simple-core-full-snapshot" and isinstance(body.get("data"), dict):
                current_key = db["meta"]["syncKey"]
                db.clear()
                db.update(body["data"])
                db.setdefault("meta", {})
                if not body.get("overwriteSyncKey"):
                    db["meta"]["syncKey"] = current_key
                add_sync_log("system", "Simple Core Dashboard", "Restored full Simple Core snapshot", 0)
                save_database(True)
                self._send_json(200, {"ok": True, "mode": "full-snapshot"})
                return

            raw_items = body if isinstance(body, list) else (body.get("items") if isinstance(body, dict) else None)
            if isinstance(raw_items, list):
                target_app = (body.get("appId") if isinstance(body, dict) else None) or "shopping-list"
                res_data = perform_smart_merge(
                    target_app,
                    {
                        "items": raw_items,
                        "deletedMap": (body.get("deletedMap") if isinstance(body, dict) else None) or {},
                        "settings": (body.get("settings") if isinstance(body, dict) else None) or {},
                    },
                    {"deviceName": "JSON Backup Import", "ip": "local"},
                )
                save_database(True)
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "mode": "app-import",
                        "appId": target_app,
                        "importedCount": len(res_data["items"]),
                        "items": res_data["items"],
                    },
                )
                return

            self._send_json(400, {"ok": False, "error": "Unrecognized backup JSON format"})
            return

        if pathname.startswith("/api/"):
            self._send_json(404, {"ok": False, "error": f"API endpoint not found: {method} {pathname}"})
            return

        # Serve static files from public/
        rel_path = "index.html" if pathname == "/" else pathname.lstrip("/")
        full_path = os.path.normpath(os.path.join(PUBLIC_DIR, rel_path))
        if not full_path.startswith(PUBLIC_DIR) or not os.path.isfile(full_path):
            full_path = os.path.join(PUBLIC_DIR, "index.html")

        ctype, _ = mimetypes.guess_type(full_path)
        with open(full_path, "rb") as f:
            content = f.read()
        self.send_response(200)
        self._send_cors()
        self.send_header("Content-Type", ctype or "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)


if __name__ == "__main__":
    load_database()
    server = ThreadingHTTPServer((HOST, PORT), SimpleCoreHandler)
    print("==================================================================")
    print(" 🟢 Simple Core (SC v1) — Self-Hosted Sync Hub is running!")
    print(f" 🌐 Web Dashboard : http://localhost:{PORT}")
    print(f" 🔗 Sync Endpoint : http://localhost:{PORT}/api/v1/sync/shopping-list")
    print(f" 🔑 Sync Key      : {db['meta']['syncKey']}")
    print(f" 💾 Data Folder   : {DATA_DIR}")
    print("==================================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
