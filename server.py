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
import hmac
import json
import mimetypes
import os
import random
import re
import shutil
import ssl
import string
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse
from urllib.request import Request, urlopen

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PORT", "3080"))
HOST = os.environ.get("HOST", "0.0.0.0")
DATA_DIR = os.environ.get("DATA_DIR", os.path.join(BASE_DIR, "data"))
DB_FILE = os.path.join(DATA_DIR, "simple-core-db.json")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
MEDIA_DIR = os.path.join(DATA_DIR, "media")
PUBLIC_DIR = os.path.join(BASE_DIR, "public")

DEFAULT_SYNC_KEY = os.environ.get("SYNC_KEY", "simple-core-key")
SERVER_NAME = os.environ.get("SERVER_NAME", "Simple Core (TrueNAS)")
TRUST_PROXY = os.environ.get("TRUST_PROXY", "false").lower() == "true"
TLS_CERT_FILE = os.environ.get("TLS_CERT_FILE", "")
TLS_KEY_FILE = os.environ.get("TLS_KEY_FILE", "")
IS_TLS_ENABLED = bool(TLS_CERT_FILE and TLS_KEY_FILE and os.path.isfile(TLS_CERT_FILE) and os.path.isfile(TLS_KEY_FILE))

MAX_BODY_BYTES = 2 * 1024 * 1024  # 2MB max payload
MAX_MEDIA_BYTES = int(os.environ.get("MAX_MEDIA_MB", "50")) * 1024 * 1024  # 50MB max media upload
MAX_AUTH_FAILURES = int(os.environ.get("MAX_AUTH_FAILURES", "5"))
AUTH_WINDOW_MS = 10 * 60 * 1000
AUTH_LOCKOUT_MS = int(os.environ.get("AUTH_LOCKOUT_MINUTES", "15")) * 60 * 1000
auth_failure_map = {}
auth_lock = threading.Lock()
TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000  # 30 days
MAX_SYNC_LOGS = 100
MAX_BACKUPS = 10
CALL_PEER_TTL_MS = 15000
call_peers = {}    # peerId -> { peerId, nickname, color, hasVideo, joinedAt, lastSeenAt }
call_signals = {}  # targetPeerId -> list of signal dicts
call_lock = threading.Lock()
SERVER_START_TIME = int(time.time() * 1000)
FX_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000  # Daily automatic FX refresh
FX_CHECK_INTERVAL_SEC = 60 * 60  # Check every hour if 24h elapsed
fx_lock = threading.Lock()

CURRENCY_SYMBOL_TO_CODE = {
    "$": "USD", "US$": "USD", "USD": "USD",
    "€": "EUR", "EUR": "EUR",
    "£": "GBP", "GBP": "GBP",
    "zł": "PLN", "PLN": "PLN",
    "₺": "TRY", "TRY": "TRY",
    "¥": "JPY", "JPY": "JPY", "CNY": "CNY",
    "₹": "INR", "INR": "INR",
    "CHF": "CHF",
    "kr": "SEK", "SEK": "SEK", "NOK": "NOK", "DKK": "DKK",
    "R$": "BRL", "BRL": "BRL",
    "CA$": "CAD", "CAD": "CAD",
    "A$": "AUD", "AUD": "AUD",
}

DEFAULT_FALLBACK_FX_RATES = {
    "USD": 1.0,
    "EUR": 0.92,
    "GBP": 0.79,
    "PLN": 3.98,
    "TRY": 34.5,
    "JPY": 152.0,
    "CNY": 7.25,
    "INR": 84.5,
    "CHF": 0.88,
    "SEK": 10.8,
    "NOK": 11.0,
    "DKK": 6.86,
    "BRL": 5.8,
    "CAD": 1.40,
    "AUD": 1.54,
}

VALID_SAVINGS_TYPES = {
    "cash", "bank", "savings", "etf", "stocks", "crypto", "gold", "deposit", "bonds", "other"
}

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
    "simple-chat": {
        "id": "simple-chat",
        "name": "Simple Chat",
        "icon": "💬",
        "description": "Self-hosted common room chat with nickname entry, replies, emoji reactions, and real-time multi-device sync.",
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
    os.makedirs(MEDIA_DIR, exist_ok=True)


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
            "simple-chat": {
                "appId": "simple-chat",
                "items": [],
                "deletedMap": {},
                "settings": {},
                "settingsUpdatedAt": 0,
                "lastSyncedAt": 0,
                "updatedBy": "Simple Core Initializer",
            },
        },
        "devices": {},
        "fxRates": {
            "base": "USD",
            "rates": dict(DEFAULT_FALLBACK_FX_RATES),
            "fetchedAt": 0,
            "date": "",
            "source": "fallback",
            "isFallback": True,
            "nextFetchAt": 0,
        },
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
        parsed["apps"].setdefault(
            "simple-chat",
            {
                "appId": "simple-chat",
                "items": [],
                "deletedMap": {},
                "settings": {},
                "settingsUpdatedAt": 0,
                "lastSyncedAt": 0,
            },
        )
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
        if not isinstance(parsed.get("fxRates"), dict) or not isinstance(parsed["fxRates"].get("rates"), dict):
            parsed["fxRates"] = {
                "base": "USD",
                "rates": dict(DEFAULT_FALLBACK_FX_RATES),
                "fetchedAt": 0,
                "date": "",
                "source": "fallback",
                "isFallback": True,
                "nextFetchAt": 0,
            }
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

    if app_id == "budget-tracker":
        entry_type = "income" if raw_item.get("type") == "income" else "expense"
        try:
            amt = float(str(raw_item.get("amount", 0)).replace(",", "."))
            if amt < 0:
                amt = 0.0
        except Exception:
            amt = 0.0
        amt = round(amt, 2)
        cat = str(raw_item.get("category") or ("salary" if entry_type == "income" else "other")).strip()
        desc = raw_item.get("description")
        description = desc.strip()[:200] if isinstance(desc, str) else ""
        dt = datetime.fromtimestamp(created_at / 1000.0)
        default_mk = f"{dt.year:04d}-{dt.month:02d}"
        mk = raw_item.get("monthKey")
        if not (isinstance(mk, str) and re.match(r"^\d{4}-\d{2}$", mk)):
            mk = default_mk
        sanitized = {
            "id": item_id,
            "type": entry_type,
            "amount": amt,
            "category": cat,
            "createdAt": created_at,
            "updatedAt": updated_at,
            "monthKey": mk,
        }
        if description:
            sanitized["description"] = description
        return sanitized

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
            if app_id == "budget-tracker":
                if isinstance(bucket["settings"].get("savingsAccounts"), list):
                    bucket["settings"]["savingsAccounts"] = sanitize_savings_accounts(
                        bucket["settings"]["savingsAccounts"],
                        currency_to_code(bucket["settings"].get("currency") or "$"),
                    )
                    recalculate_base_savings(bucket["settings"], get_fx_rates_state())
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
    result = {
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
    if app_id == "budget-tracker":
        result["fxRates"] = get_fx_rates_state()
    return result


# --- FX Rate Engine & Base Savings Breakdown Helpers ---
def currency_to_code(sym_or_code) -> str:
    raw = str(sym_or_code or "$").strip()
    if raw in CURRENCY_SYMBOL_TO_CODE:
        return CURRENCY_SYMBOL_TO_CODE[raw]
    upper = raw.upper()
    if upper in CURRENCY_SYMBOL_TO_CODE:
        return CURRENCY_SYMBOL_TO_CODE[upper]
    if re.match(r"^[A-Z]{3}$", upper):
        return upper
    return "USD"


def get_fx_rates_state() -> dict:
    if not isinstance(db.get("fxRates"), dict) or not isinstance(db["fxRates"].get("rates"), dict):
        db["fxRates"] = {
            "base": "USD",
            "rates": dict(DEFAULT_FALLBACK_FX_RATES),
            "fetchedAt": 0,
            "date": "",
            "source": "fallback",
            "isFallback": True,
            "nextFetchAt": 0,
        }
    return db["fxRates"]


def convert_currency_amount(amount, from_currency, to_currency, fx_state) -> float:
    try:
        val = float(amount)
    except Exception:
        return 0.0
    from_code = currency_to_code(from_currency)
    to_code = currency_to_code(to_currency)
    if from_code == to_code:
        return val
    rates = (fx_state or {}).get("rates") or DEFAULT_FALLBACK_FX_RATES
    try:
        from_rate = float(rates.get(from_code, 0))
        to_rate = float(rates.get(to_code, 0))
    except Exception:
        return val
    if from_rate <= 0 or to_rate <= 0:
        return val
    return val * (to_rate / from_rate)


def sanitize_savings_accounts(raw_accounts, default_currency_code: str = "USD") -> list:
    if not isinstance(raw_accounts, list):
        return []
    now = now_ms()
    seen = set()
    result = []
    for raw in raw_accounts:
        if not isinstance(raw, dict):
            continue
        name = str(raw.get("name") or "").strip()[:80]
        if not name:
            continue
        try:
            amount = float(str(raw.get("amount", 0)).replace(",", "."))
        except Exception:
            continue
        type_raw = str(raw.get("type") or "cash").strip().lower()
        acc_type = type_raw if type_raw in VALID_SAVINGS_TYPES else "other"
        currency = currency_to_code(raw.get("currency") or default_currency_code)
        note = str(raw.get("note") or "").strip()[:140]
        acc_id = str(raw.get("id") or "").strip()[:64] or f"sav_{now}_{rand_suffix()}"
        if acc_id in seen:
            acc_id = f"{acc_id}_{len(result)}"
        seen.add(acc_id)
        try:
            updated_at = int(raw.get("updatedAt") or now)
        except Exception:
            updated_at = now
        result.append(
            {
                "id": acc_id,
                "name": name,
                "type": acc_type,
                "amount": round(amount, 2),
                "currency": currency,
                "note": note,
                "updatedAt": updated_at,
            }
        )
    return result


def recalculate_base_savings(bucket_settings: dict, fx_state: dict) -> bool:
    if not isinstance(bucket_settings, dict):
        return False
    accounts = bucket_settings.get("savingsAccounts")
    if not isinstance(accounts, list) or len(accounts) == 0:
        return False
    base_code = currency_to_code(bucket_settings.get("currency") or "$")
    total = 0.0
    for acc in accounts:
        total += convert_currency_amount(acc.get("amount", 0), acc.get("currency", base_code), base_code, fx_state)
    rounded = round(total, 2)
    changed = bucket_settings.get("currentSavings") != rounded
    bucket_settings["currentSavings"] = rounded
    return changed


def fetch_daily_fx_rates(force: bool = False) -> dict:
    with fx_lock:
        current = get_fx_rates_state()
        now = now_ms()
        if (
            not force
            and current.get("fetchedAt")
            and not current.get("isFallback")
            and (now - int(current.get("fetchedAt", 0)) < FX_REFRESH_INTERVAL_MS)
        ):
            return current

        providers = [
            ("open.er-api.com", "https://open.er-api.com/v6/latest/USD"),
            ("frankfurter.app", "https://api.frankfurter.app/latest?from=USD"),
        ]
        for name, url in providers:
            try:
                req = Request(
                    url,
                    headers={
                        "User-Agent": "SimpleCore/1.2 (+https://github.com/bolaykim/simple-core)",
                        "Accept": "application/json",
                    },
                )
                with urlopen(req, timeout=10) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                raw_rates = data.get("rates") if isinstance(data, dict) else None
                if isinstance(raw_rates, dict) and len(raw_rates) > 5:
                    ts = now_ms()
                    merged_rates = dict(DEFAULT_FALLBACK_FX_RATES)
                    for k, v in raw_rates.items():
                        try:
                            merged_rates[str(k).upper()] = float(v)
                        except Exception:
                            pass
                    merged_rates["USD"] = 1.0
                    date_str = str(data.get("date") or datetime.now(timezone.utc).strftime("%Y-%m-%d"))
                    db["fxRates"] = {
                        "base": "USD",
                        "rates": merged_rates,
                        "fetchedAt": ts,
                        "date": date_str,
                        "source": name,
                        "isFallback": False,
                        "nextFetchAt": ts + FX_REFRESH_INTERVAL_MS,
                    }
                    budget_bucket = ensure_app_bucket("budget-tracker")
                    if isinstance(budget_bucket.get("settings"), dict):
                        if recalculate_base_savings(budget_bucket["settings"], db["fxRates"]):
                            budget_bucket["settingsUpdatedAt"] = ts
                            budget_bucket["lastSyncedAt"] = ts
                            add_sync_log(
                                "budget-tracker",
                                "FX Rate Engine",
                                f"Recalculated Base Savings ({budget_bucket['settings'].get('currency', '$')}{budget_bucket['settings'].get('currentSavings', 0)}) using daily FX rates",
                                len(budget_bucket.get("items", [])),
                            )
                    save_database(False)
                    print(f"[Simple Core] Daily FX rates updated from {name} ({len(merged_rates)} currencies, date: {date_str})")
                    return db["fxRates"]
            except Exception as exc:
                print(f"[Simple Core] FX provider {name} failed: {exc}")
        return get_fx_rates_state()


def start_fx_rate_scheduler():
    def _loop():
        while True:
            try:
                fetch_daily_fx_rates(False)
            except Exception as exc:
                print(f"[Simple Core] Scheduled FX fetch error: {exc}")
            time.sleep(FX_CHECK_INTERVAL_SEC)

    t = threading.Thread(target=_loop, daemon=True)
    t.start()


def prune_auth_failures_unlocked():
    now = now_ms()
    stale = [
        ip
        for ip, rec in auth_failure_map.items()
        if (rec["lockedUntil"] and rec["lockedUntil"] <= now)
        or (not rec["lockedUntil"] and (now - rec["firstFailedAt"]) > AUTH_WINDOW_MS)
    ]
    for ip in stale:
        del auth_failure_map[ip]


def check_ip_lockout(ip: str) -> int:
    with auth_lock:
        prune_auth_failures_unlocked()
        rec = auth_failure_map.get(ip)
        if not rec or not rec["lockedUntil"]:
            return 0
        rem = rec["lockedUntil"] - now_ms()
        if rem <= 0:
            del auth_failure_map[ip]
            return 0
        return max(1, (rem + 999) // 1000)


def record_auth_failure(ip: str):
    now = now_ms()
    with auth_lock:
        rec = auth_failure_map.get(ip)
        if not rec or (now - rec["firstFailedAt"]) > AUTH_WINDOW_MS:
            rec = {"count": 1, "firstFailedAt": now, "lockedUntil": 0}
        else:
            rec["count"] += 1

        if rec["count"] >= MAX_AUTH_FAILURES:
            rec["lockedUntil"] = now + AUTH_LOCKOUT_MS
            db["meta"]["blockedAttackCount"] = int(db["meta"].get("blockedAttackCount") or 0) + 1
            add_sync_log(
                "security",
                "Security Shield",
                f"Blocked IP {ip} for {AUTH_LOCKOUT_MS // 60000}m after {rec['count']} failed Sync Key attempts",
                0,
            )
            save_database(False)
        auth_failure_map[ip] = rec


def clear_auth_failures(ip: str):
    with auth_lock:
        auth_failure_map.pop(ip, None)


def timing_safe_key_match(provided: str, expected: str) -> bool:
    if not provided or not expected:
        return False
    digest_a = hashlib.sha256(provided.encode("utf-8")).digest()
    digest_b = hashlib.sha256(expected.encode("utf-8")).digest()
    return hmac.compare_digest(digest_a, digest_b)


def prune_stale_call_peers():
    cutoff = now_ms() - CALL_PEER_TTL_MS
    stale_ids = [pid for pid, p in call_peers.items() if (p.get("lastSeenAt") or 0) < cutoff]
    for pid in stale_ids:
        peer = call_peers.pop(pid, None)
        call_signals.pop(pid, None)
        for other_id, inbox in call_signals.items():
            if other_id != pid:
                inbox.append({
                    "id": f"sig_{now_ms()}_{rand_suffix(4)}",
                    "fromPeerId": pid,
                    "fromName": (peer or {}).get("nickname", "Guest"),
                    "type": "bye",
                    "payload": {},
                    "ts": now_ms(),
                })


def get_active_call_peers_list() -> list:
    prune_stale_call_peers()
    return sorted(call_peers.values(), key=lambda p: p.get("joinedAt", 0))


class SimpleCoreHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Clean concise request logs
        pass

    def _send_security_and_cors(self, is_api: bool = False):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, Authorization, X-Sync-Key, X-Simple-Key, X-Device-Id, X-Device-Name, X-File-Name",
        )
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()")
        if IS_TLS_ENABLED:
            self.send_header("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        if is_api:
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")

    def _send_json(self, status: int, data: dict, extra_headers: dict = None):
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_security_and_cors(True)
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, str(v))
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        if length > MAX_BODY_BYTES:
            raise ValueError("Payload too large (max 2MB)")
        raw = self.rfile.read(length).decode("utf-8")
        if not raw.strip():
            return {}
        return json.loads(raw)

    def _get_client_ip(self) -> str:
        if TRUST_PROXY and self.headers.get("X-Forwarded-For"):
            raw_ip = self.headers.get("X-Forwarded-For").split(",")[0].strip()
        else:
            raw_ip = self.client_address[0] or "local"
        return raw_ip[7:] if raw_ip.startswith("::ffff:") else raw_ip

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
        return timing_safe_key_match(self._extract_sync_key(query_params, body), configured)

    def _client_meta(self, body: dict) -> dict:
        ip = self._get_client_ip()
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
        self._send_security_and_cors(False)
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
                    "version": "1.2.0",
                    "serverName": db["meta"]["serverName"],
                    "authRequired": bool(db["meta"].get("syncKey")),
                    "tlsEnabled": IS_TLS_ENABLED,
                    "uptimeSeconds": max(0, (now_ms() - SERVER_START_TIME) // 1000),
                    "timestamp": now_ms(),
                },
            )
            return

        client_ip = self._get_client_ip()
        if pathname.startswith("/api/"):
            retry_sec = check_ip_lockout(client_ip)
            if retry_sec > 0:
                self._send_json(
                    429,
                    {
                        "ok": False,
                        "error": f"Too many failed Sync Key attempts. This IP is locked out for {(retry_sec + 59) // 60} minute(s).",
                        "retryAfterSeconds": retry_sec,
                    },
                    {"Retry-After": str(retry_sec)},
                )
                return

        is_media_upload = pathname == "/api/v1/media/upload" and method == "POST"
        body = {}
        if pathname.startswith("/api/") and not is_media_upload and method in ("POST", "PUT", "PATCH", "DELETE"):
            try:
                body = self._read_json_body()
            except Exception as e:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON payload: {e}"})
                return

        if pathname.startswith("/api/"):
            if not self._is_authorized(query_params, body):
                record_auth_failure(client_ip)
                locked_sec = check_ip_lockout(client_ip)
                if locked_sec > 0:
                    self._send_json(
                        429,
                        {
                            "ok": False,
                            "error": f"Too many failed Sync Key attempts. IP locked out for {(locked_sec + 59) // 60} minute(s).",
                            "retryAfterSeconds": locked_sec,
                        },
                        {"Retry-After": str(locked_sec)},
                    )
                    return
                self._send_json(
                    401,
                    {
                        "ok": False,
                        "error": "Unauthorized. Invalid or missing Sync Key.",
                        "serverName": db["meta"]["serverName"],
                    },
                )
                return
            clear_auth_failures(client_ip)

        # 0. Original-Quality Media Upload & Retrieval (Images & Audio for Simple Chat)
        if is_media_upload:
            ensure_directories()
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0:
                self._send_json(400, {"ok": False, "error": "Empty media upload"})
                return
            if length > MAX_MEDIA_BYTES:
                self._send_json(413, {"ok": False, "error": f"Media file too large (max {MAX_MEDIA_BYTES // (1024 * 1024)}MB)"})
                return
            raw_bytes = self.rfile.read(length)
            raw_mime = str(self.headers.get("Content-Type") or "application/octet-stream").split(";")[0].strip().lower()
            raw_name = unquote(str(self.headers.get("X-File-Name") or "attachment").strip())
            safe_name = re.sub(r'[\\/:*?"<>|\r\n]', "_", raw_name)[:140] or "attachment"
            if not (raw_mime.startswith("image/") or raw_mime.startswith("audio/") or raw_mime == "application/octet-stream"):
                self._send_json(415, {"ok": False, "error": "Only image and audio files are supported"})
                return
            media_id = f"med_{now_ms()}_{rand_suffix(8)}"
            bin_path = os.path.join(MEDIA_DIR, f"{media_id}.bin")
            meta_path = os.path.join(MEDIA_DIR, f"{media_id}.json")
            meta = {
                "id": media_id,
                "name": safe_name,
                "mimeType": raw_mime,
                "size": len(raw_bytes),
                "createdAt": now_ms(),
                "uploadedBy": self.headers.get("X-Device-Name") or "Simple Chat",
            }
            with open(bin_path, "wb") as f:
                f.write(raw_bytes)
            with open(meta_path, "w", encoding="utf-8") as f:
                json.dump(meta, f, indent=2, ensure_ascii=False)
            self._send_json(201, {"ok": True, **meta, "url": f"/api/v1/media/{media_id}"})
            return

        if pathname.startswith("/api/v1/media/"):
            media_id = pathname[len("/api/v1/media/"):].strip()
            if not re.match(r"^[a-zA-Z0-9_-]+$", media_id):
                self._send_json(400, {"ok": False, "error": "Invalid media ID"})
                return
            bin_path = os.path.join(MEDIA_DIR, f"{media_id}.bin")
            meta_path = os.path.join(MEDIA_DIR, f"{media_id}.json")

            if method == "DELETE":
                for p in (bin_path, meta_path):
                    try:
                        if os.path.exists(p):
                            os.remove(p)
                    except Exception:
                        pass
                self._send_json(200, {"ok": True, "deletedId": media_id})
                return

            if method == "GET":
                if not os.path.isfile(bin_path):
                    self._send_json(404, {"ok": False, "error": "Media not found"})
                    return
                meta = {"name": media_id, "mimeType": "application/octet-stream"}
                try:
                    if os.path.isfile(meta_path):
                        with open(meta_path, "r", encoding="utf-8") as f:
                            meta = json.load(f)
                except Exception:
                    pass

                total = os.path.getsize(bin_path)
                is_download = query_params.get("download", ["0"])[0] == "1"
                disp = "attachment" if is_download else "inline"
                safe_fname = re.sub(r'["\r\n]', "_", str(meta.get("name") or media_id))
                mime = meta.get("mimeType") or "application/octet-stream"

                range_hdr = self.headers.get("Range")
                if range_hdr and range_hdr.lower().startswith("bytes="):
                    parts = range_hdr[6:].split("-")
                    try:
                        start = int(parts[0])
                        end = int(parts[1]) if len(parts) > 1 and parts[1] else total - 1
                    except Exception:
                        start, end = -1, -1
                    if start < 0 or end >= total or start > end:
                        self.send_response(416)
                        self._send_security_and_cors(False)
                        self.send_header("Content-Range", f"bytes */{total}")
                        self.end_headers()
                        return
                    chunk_len = (end - start) + 1
                    with open(bin_path, "rb") as f:
                        f.seek(start)
                        data = f.read(chunk_len)
                    self.send_response(206)
                    self._send_security_and_cors(False)
                    self.send_header("Content-Type", mime)
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Cache-Control", "private, max-age=31536000, immutable")
                    self.send_header("Content-Disposition", f'{disp}; filename="{safe_fname}"')
                    self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return

                with open(bin_path, "rb") as f:
                    data = f.read()
                self.send_response(200)
                self._send_security_and_cors(False)
                self.send_header("Content-Type", mime)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Cache-Control", "private, max-age=31536000, immutable")
                self.send_header("Content-Disposition", f'{disp}; filename="{safe_fname}"')
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return

        # 0b. WebRTC Call Signaling Endpoints (In-Memory, Zero-Dependency)
        if pathname == "/api/v1/call/state" and method == "GET":
            with call_lock:
                peers = get_active_call_peers_list()
            self._send_json(200, {"ok": True, "active": len(peers) > 0, "peers": peers})
            return

        if pathname == "/api/v1/call/join" and method == "POST":
            peer_id = str(body.get("peerId") or "").strip()[:64]
            if not peer_id:
                self._send_json(400, {"ok": False, "error": "peerId is required"})
                return
            ts = now_ms()
            with call_lock:
                existing = call_peers.get(peer_id)
                call_peers[peer_id] = {
                    "peerId": peer_id,
                    "nickname": str(body.get("nickname") or "Guest").strip()[:32] or "Guest",
                    "color": str(body.get("color") or "#10b981").strip()[:20],
                    "hasVideo": bool(body.get("hasVideo")),
                    "joinedAt": existing["joinedAt"] if existing else ts,
                    "lastSeenAt": ts,
                }
                call_signals.setdefault(peer_id, [])
                peers = get_active_call_peers_list()
            self._send_json(200, {"ok": True, "active": len(peers) > 0, "peers": peers})
            return

        if pathname == "/api/v1/call/leave" and method == "POST":
            peer_id = str(body.get("peerId") or "").strip()[:64]
            with call_lock:
                if peer_id and peer_id in call_peers:
                    leaving = call_peers.pop(peer_id, None)
                    call_signals.pop(peer_id, None)
                    for other_id, inbox in call_signals.items():
                        if other_id != peer_id:
                            inbox.append({
                                "id": f"sig_{now_ms()}_{rand_suffix(4)}",
                                "fromPeerId": peer_id,
                                "fromName": (leaving or {}).get("nickname", "Guest"),
                                "type": "bye",
                                "payload": {},
                                "ts": now_ms(),
                            })
                peers = get_active_call_peers_list()
            self._send_json(200, {"ok": True, "active": len(peers) > 0, "peers": peers})
            return

        if pathname == "/api/v1/call/signal" and method == "POST":
            from_id = str(body.get("fromPeerId") or "").strip()[:64]
            to_id = str(body.get("toPeerId") or "").strip()[:64]
            sig_type = str(body.get("type") or "").strip()[:32]
            if not from_id or not to_id or not sig_type:
                self._send_json(400, {"ok": False, "error": "fromPeerId, toPeerId, and type are required"})
                return
            ts = now_ms()
            payload = body.get("payload") if isinstance(body.get("payload"), dict) else {}
            with call_lock:
                sender = call_peers.get(from_id)
                if sender:
                    sender["lastSeenAt"] = ts
                    if sig_type == "media-state" and isinstance(payload.get("hasVideo"), bool):
                        sender["hasVideo"] = payload["hasVideo"]
                sig_obj = {
                    "id": f"sig_{ts}_{rand_suffix(4)}",
                    "fromPeerId": from_id,
                    "fromName": str(body.get("fromName") or (sender or {}).get("nickname") or "Guest")[:32],
                    "type": sig_type,
                    "payload": payload,
                    "ts": ts,
                }
                if to_id == "*":
                    for pid, inbox in call_signals.items():
                        if pid != from_id:
                            inbox.append(sig_obj)
                            if len(inbox) > 200:
                                del inbox[:-200]
                else:
                    inbox = call_signals.setdefault(to_id, [])
                    inbox.append(sig_obj)
                    if len(inbox) > 200:
                        del inbox[:-200]
            self._send_json(200, {"ok": True})
            return

        if pathname == "/api/v1/call/poll" and method == "GET":
            peer_id = str((query_params.get("peerId") or [""])[0]).strip()[:64]
            with call_lock:
                if peer_id and peer_id in call_peers:
                    call_peers[peer_id]["lastSeenAt"] = now_ms()
                peers = get_active_call_peers_list()
                signals = list(call_signals.get(peer_id, []))
                if peer_id in call_signals:
                    call_signals[peer_id] = []
            self._send_json(200, {"ok": True, "active": len(peers) > 0, "peers": peers, "signals": signals})
            return

        # 1. Server Info
        if pathname == "/api/v1/info" and method == "GET":
            enabled_apps_map = db.get("meta", {}).get("enabledApps")
            if not isinstance(enabled_apps_map, dict):
                enabled_apps_map = {}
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
                        "enabled": enabled_apps_map.get(app_id, True) is not False,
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
            with auth_lock:
                prune_auth_failures_unlocked()
                active_locked = sum(1 for r in auth_failure_map.values() if r["lockedUntil"] > now_ms())

            self._send_json(
                200,
                {
                    "ok": True,
                    "serverName": db["meta"]["serverName"],
                    "version": "1.2.0",
                    "uptimeSeconds": max(0, (now_ms() - SERVER_START_TIME) // 1000),
                    "totalSyncCount": db["meta"].get("totalSyncCount", 0),
                    "dataDir": DATA_DIR,
                    "dbFileSizeBytes": db_size,
                    "security": {
                        "usingDefaultKey": db["meta"].get("syncKey") == "simple-core-key",
                        "tlsEnabled": IS_TLS_ENABLED,
                        "rateLimitMaxAttempts": MAX_AUTH_FAILURES,
                        "lockoutMinutes": AUTH_LOCKOUT_MS // 60000,
                        "activeLockedIps": active_locked,
                        "totalBlockedAttacks": int(db["meta"].get("blockedAttackCount") or 0),
                    },
                    "apps": apps_summary,
                    "enabledApps": enabled_apps_map,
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

        # 5b. Budget Tracker Granular CRUD & Settings Endpoints
        if pathname == "/api/v1/budget-tracker/data" and method == "GET":
            bucket = ensure_app_bucket("budget-tracker")
            self._send_json(
                200,
                {
                    "ok": True,
                    "items": bucket["items"],
                    "deletedMap": bucket["deletedMap"],
                    "settings": bucket.get("settings") or {},
                    "settingsUpdatedAt": bucket.get("settingsUpdatedAt") or 0,
                    "fxRates": get_fx_rates_state(),
                    "lastSyncedAt": bucket.get("lastSyncedAt") or 0,
                    "updatedBy": bucket.get("updatedBy") or "",
                },
            )
            return

        if pathname == "/api/v1/budget-tracker/items":
            bucket = ensure_app_bucket("budget-tracker")
            if method == "GET":
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "items": bucket["items"],
                        "deletedMap": bucket["deletedMap"],
                        "settings": bucket.get("settings") or {},
                        "lastSyncedAt": bucket.get("lastSyncedAt") or 0,
                    },
                )
                return
            if method == "POST":
                try:
                    amt = float(str(body.get("amount", 0)).replace(",", "."))
                except Exception:
                    amt = 0.0
                if amt <= 0:
                    self._send_json(400, {"ok": False, "error": "Valid positive amount is required"})
                    return
                now = now_ms()
                ts = int(body.get("createdAt") or now)
                dt = datetime.fromtimestamp(ts / 1000.0)
                entry_type = "income" if body.get("type") == "income" else "expense"
                cat = str(body.get("category") or ("salary" if entry_type == "income" else "other")).strip()
                desc_raw = body.get("description")
                description = desc_raw.strip()[:200] if isinstance(desc_raw, str) else ""
                mk = body.get("monthKey")
                if not (isinstance(mk, str) and re.match(r"^\d{4}-\d{2}$", mk)):
                    mk = f"{dt.year:04d}-{dt.month:02d}"
                new_item = {
                    "id": body.get("id") or f"exp_{now}_{rand_suffix(4)}",
                    "type": entry_type,
                    "amount": round(amt, 2),
                    "category": cat,
                    "createdAt": ts,
                    "updatedAt": now,
                    "monthKey": mk,
                }
                if description:
                    new_item["description"] = description
                bucket["items"].insert(0, new_item)
                bucket["items"].sort(key=lambda x: int(x.get("createdAt") or 0), reverse=True)
                bucket["lastSyncedAt"] = now
                bucket["updatedBy"] = body.get("deviceName") or "Simple Core Dashboard"
                add_sync_log("budget-tracker", bucket["updatedBy"], f"Added {entry_type} ({cat}: {new_item['amount']})", len(bucket["items"]))
                save_database(False)
                self._send_json(201, {"ok": True, "item": new_item, "items": bucket["items"]})
                return

        if pathname.startswith("/api/v1/budget-tracker/items/"):
            item_id = unquote(pathname[len("/api/v1/budget-tracker/items/") :])
            bucket = ensure_app_bucket("budget-tracker")
            now = now_ms()
            if method in ("PATCH", "PUT"):
                item = next((i for i in bucket["items"] if i.get("id") == item_id), None)
                if not item:
                    self._send_json(404, {"ok": False, "error": "Budget entry not found"})
                    return
                if body.get("type") in ("income", "expense"):
                    item["type"] = body["type"]
                if isinstance(body.get("category"), str) and body["category"].strip():
                    item["category"] = body["category"].strip()
                if isinstance(body.get("description"), str):
                    desc = body["description"].strip()[:200]
                    if desc:
                        item["description"] = desc
                    else:
                        item.pop("description", None)
                if "amount" in body:
                    try:
                        amt = float(str(body["amount"]).replace(",", "."))
                        if amt > 0:
                            item["amount"] = round(amt, 2)
                    except Exception:
                        pass
                if isinstance(body.get("createdAt"), (int, float)) and body["createdAt"] > 0:
                    item["createdAt"] = int(body["createdAt"])
                    dt = datetime.fromtimestamp(item["createdAt"] / 1000.0)
                    item["monthKey"] = f"{dt.year:04d}-{dt.month:02d}"
                item["updatedAt"] = now
                bucket["lastSyncedAt"] = now
                bucket["updatedBy"] = body.get("deviceName") or "Simple Core Dashboard"
                add_sync_log("budget-tracker", bucket["updatedBy"], f"Updated {item['category']} ({item['amount']})", len(bucket["items"]))
                save_database(False)
                self._send_json(200, {"ok": True, "item": item, "items": bucket["items"]})
                return
            if method == "DELETE":
                idx = next((idx for idx, i in enumerate(bucket["items"]) if i.get("id") == item_id), -1)
                removed = bucket["items"].pop(idx) if idx != -1 else None
                bucket["deletedMap"][item_id] = now
                bucket["lastSyncedAt"] = now
                bucket["updatedBy"] = body.get("deviceName") or "Simple Core Dashboard"
                desc = f"{removed['category']} ({removed['amount']})" if removed else item_id
                add_sync_log("budget-tracker", bucket["updatedBy"], f"Deleted {desc}", len(bucket["items"]))
                save_database(False)
                self._send_json(200, {"ok": True, "deletedId": item_id, "items": bucket["items"], "deletedMap": bucket["deletedMap"]})
                return

        if pathname == "/api/v1/budget-tracker/settings" and method == "POST":
            bucket = ensure_app_bucket("budget-tracker")
            now = now_ms()
            if not isinstance(bucket.get("settings"), dict):
                bucket["settings"] = {}
            if "monthlyBudget" in body:
                try:
                    b = float(body["monthlyBudget"])
                    if b >= 0:
                        bucket["settings"]["monthlyBudget"] = round(b, 2)
                except Exception:
                    pass
            if isinstance(body.get("currency"), str) and body["currency"].strip():
                bucket["settings"]["currency"] = body["currency"].strip()
            if isinstance(body.get("savingsAccounts"), list):
                bucket["settings"]["savingsAccounts"] = sanitize_savings_accounts(
                    body["savingsAccounts"],
                    currency_to_code(bucket["settings"].get("currency") or "$"),
                )
            if isinstance(bucket["settings"].get("savingsAccounts"), list) and len(bucket["settings"]["savingsAccounts"]) > 0:
                recalculate_base_savings(bucket["settings"], get_fx_rates_state())
            elif "currentSavings" in body:
                try:
                    bucket["settings"]["currentSavings"] = round(float(body["currentSavings"]), 2)
                except Exception:
                    pass
            if isinstance(body.get("monthlyBudgetsByMonth"), dict):
                existing = bucket["settings"].get("monthlyBudgetsByMonth") or {}
                existing.update(body["monthlyBudgetsByMonth"])
                bucket["settings"]["monthlyBudgetsByMonth"] = existing
            bucket["settingsUpdatedAt"] = now
            bucket["lastSyncedAt"] = now
            bucket["updatedBy"] = "Simple Core Dashboard"
            add_sync_log("budget-tracker", "Simple Core Dashboard", "Updated budget & savings settings", len(bucket["items"]))
            save_database(False)
            self._send_json(
                200,
                {
                    "ok": True,
                    "settings": bucket["settings"],
                    "settingsUpdatedAt": bucket["settingsUpdatedAt"],
                    "fxRates": get_fx_rates_state(),
                },
            )
            return

        # 5c. FX Rate Conversion Endpoints (Daily Automatic + On-Demand Refresh)
        if pathname == "/api/v1/fx-rates" and method == "GET":
            self._send_json(200, {"ok": True, "fxRates": get_fx_rates_state()})
            return

        if pathname == "/api/v1/fx-rates/refresh" and method == "POST":
            fx = fetch_daily_fx_rates(True)
            budget_bucket = ensure_app_bucket("budget-tracker")
            self._send_json(
                200,
                {
                    "ok": True,
                    "fxRates": fx,
                    "budgetSettings": budget_bucket.get("settings") or {},
                },
            )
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
            if isinstance(body.get("enabledApps"), dict):
                existing_enabled = db["meta"].get("enabledApps")
                if not isinstance(existing_enabled, dict):
                    existing_enabled = {}
                for k, v in body["enabledApps"].items():
                    if isinstance(k, str) and k.strip():
                        existing_enabled[k.strip()] = bool(v)
                db["meta"]["enabledApps"] = existing_enabled
                add_sync_log("system", "Simple Core Dashboard", "Updated enabled Simple Series applications", 0)
            save_database(True)
            self._send_json(
                200,
                {
                    "ok": True,
                    "serverName": db["meta"]["serverName"],
                    "syncKey": db["meta"]["syncKey"],
                    "enabledApps": db["meta"].get("enabledApps") or {},
                },
            )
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
                is_budget = (
                    (isinstance(body, dict) and (body.get("appId") == "budget-tracker" or body.get("app") == "Simple Budget Tracker"))
                    or (len(raw_items) > 0 and isinstance(raw_items[0], dict) and "amount" in raw_items[0] and "category" in raw_items[0])
                )
                target_app = (body.get("appId") if isinstance(body, dict) else None) or ("budget-tracker" if is_budget else "shopping-list")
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

        # Redirect /chat -> /chat/ so relative assets resolve cleanly
        if pathname == "/chat":
            qs = f"?{parsed.query}" if parsed.query else ""
            self.send_response(302)
            self._send_security_and_cors(False)
            self.send_header("Location", f"/chat/{qs}")
            self.end_headers()
            return

        # Serve static files from public/
        if pathname == "/":
            rel_path = "index.html"
        elif pathname == "/pair":
            rel_path = "pair.html"
        elif pathname == "/chat/":
            rel_path = os.path.join("chat", "index.html")
        else:
            rel_path = pathname.lstrip("/")
        full_path = os.path.normpath(os.path.join(PUBLIC_DIR, rel_path))
        if not full_path.startswith(PUBLIC_DIR) or not os.path.isfile(full_path):
            full_path = os.path.join(PUBLIC_DIR, "index.html")

        ctype, _ = mimetypes.guess_type(full_path)
        with open(full_path, "rb") as f:
            content = f.read()
        self.send_response(200)
        self._send_security_and_cors(False)
        self.send_header("Content-Type", ctype or "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)


if __name__ == "__main__":
    load_database()
    start_fx_rate_scheduler()
    server = ThreadingHTTPServer((HOST, PORT), SimpleCoreHandler)
    if IS_TLS_ENABLED:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(certfile=TLS_CERT_FILE, keyfile=TLS_KEY_FILE)
        server.socket = ctx.wrap_socket(server.socket, server_side=True)
    proto = "https" if IS_TLS_ENABLED else "http"
    print("==================================================================")
    print(" 🟢 Simple Core (v1.2.0) — Hardened Self-Hosted Sync Hub is running!")
    print(f" 🌐 Web Dashboard : {proto}://localhost:{PORT}")
    print(f" 🔗 Sync Endpoint : {proto}://localhost:{PORT}/api/v1/sync/shopping-list")
    print(f" 🛡️ Security      : Brute-force lockout ({MAX_AUTH_FAILURES} tries -> {AUTH_LOCKOUT_MS // 60000}m block) + SHA-256 timing-safe auth")
    if db["meta"].get("syncKey") == "simple-core-key":
        print(' ⚠️ WARNING       : Using default SYNC_KEY ("simple-core-key"). Please change it in Settings!')
    print(f" 💾 Data Folder   : {DATA_DIR}")
    print("==================================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
