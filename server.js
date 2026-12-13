/**
 * Simple Core (SC v1) - Self-Hosted Data & Multi-Device Sync Hub
 * Part of the "Simple Series"
 *
 * Features:
 * - Zero external npm dependencies (100% built-in Node.js modules for instant startup & rock-solid TrueNAS deployment)
 * - Smart CRDT-style Last-Write-Wins (LWW) item merge + 30-day deletion tombstones (deletedMap)
 * - Native support for Simple Shopping List ("shopping-list"), Simple Budget Tracker ("budget-tracker"),
 *   and any future Simple Series application
 * - Sync Key / Passcode authentication (via Header, Query, or Bearer token) + Admin session support
 * - Automatic atomic JSON persistence with rolling backups in /data
 * - Full CORS support so Android WebViews, PWAs, and browsers can sync from anywhere on LAN / Tailscale / reverse proxy
 */

'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

// --- Configuration ---
const PORT = parseInt(process.env.PORT || '3080', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'simple-core-db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const PUBLIC_DIR = path.join(__dirname, 'public');

const DEFAULT_SYNC_KEY = process.env.SYNC_KEY || 'simple-core-key';
const SERVER_NAME = process.env.SERVER_NAME || 'Simple Core (TrueNAS)';
const TRUST_PROXY = process.env.TRUST_PROXY === 'true';
const TLS_CERT_FILE = process.env.TLS_CERT_FILE || '';
const TLS_KEY_FILE = process.env.TLS_KEY_FILE || '';

// Security & Rate-Limiting Constants
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2MB max JSON payload
const MAX_MEDIA_BYTES = parseInt(process.env.MAX_MEDIA_MB || '50', 10) * 1024 * 1024; // 50MB max original-quality media upload
const MAX_AUTH_FAILURES = parseInt(process.env.MAX_AUTH_FAILURES || '5', 10);
const AUTH_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const AUTH_LOCKOUT_MS = parseInt(process.env.AUTH_LOCKOUT_MINUTES || '15', 10) * 60 * 1000; // 15 minutes
const authFailureMap = new Map(); // ip -> { count, firstFailedAt, lockedUntil }
const TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_SYNC_LOGS = 100;
const MAX_BACKUPS = 10;
const CALL_PEER_TTL_MS = 15000;
const callPeers = new Map();   // peerId -> { peerId, nickname, color, hasVideo, joinedAt, lastSeenAt }
const callSignals = new Map(); // targetPeerId -> [{ id, fromPeerId, fromName, type, payload, ts }]
const SERVER_START_TIME = Date.now();
const FX_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000; // Daily automatic FX refresh
const FX_CHECK_INTERVAL_MS = 60 * 60 * 1000; // Check every hour if 24h elapsed

const CURRENCY_SYMBOL_TO_CODE = {
  '$': 'USD', 'US$': 'USD', 'USD': 'USD',
  '€': 'EUR', 'EUR': 'EUR',
  '£': 'GBP', 'GBP': 'GBP',
  'zł': 'PLN', 'PLN': 'PLN',
  '₺': 'TRY', 'TRY': 'TRY',
  '¥': 'JPY', 'JPY': 'JPY', 'CNY': 'CNY',
  '₹': 'INR', 'INR': 'INR',
  'CHF': 'CHF',
  'kr': 'SEK', 'SEK': 'SEK', 'NOK': 'NOK', 'DKK': 'DKK',
  'R$': 'BRL', 'BRL': 'BRL',
  'CA$': 'CAD', 'CAD': 'CAD',
  'A$': 'AUD', 'AUD': 'AUD'
};

const DEFAULT_FALLBACK_FX_RATES = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  PLN: 3.98,
  TRY: 34.5,
  JPY: 152.0,
  CNY: 7.25,
  INR: 84.5,
  CHF: 0.88,
  SEK: 10.8,
  NOK: 11.0,
  DKK: 6.86,
  BRL: 5.8,
  CAD: 1.40,
  AUD: 1.54
};

const VALID_SAVINGS_TYPES = new Set([
  'cash', 'bank', 'savings', 'etf', 'stocks', 'crypto', 'gold', 'deposit', 'bonds', 'other'
]);

// Known Simple Series App Registry
const KNOWN_APPS = {
  'shopping-list': {
    id: 'shopping-list',
    name: 'Simple Shopping List',
    icon: '🛒',
    description: 'Real-time grocery & shopping list synchronization with smart conflict merging and crossed-item tracking.',
    version: '1.0.0'
  },
  'budget-tracker': {
    id: 'budget-tracker',
    name: 'Simple Budget Tracker',
    icon: '💰',
    description: 'Monthly expense & income ledger, category budgets, and yearly wealth position synchronization.',
    version: '1.0.0'
  },
  'simple-chat': {
    id: 'simple-chat',
    name: 'Simple Chat',
    icon: '💬',
    description: 'Self-hosted common room chat with nickname entry, replies, emoji reactions, and real-time multi-device sync.',
    version: '1.0.0'
  }
};

// --- Database Initialization & Persistence ---
function ensureDirectories() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
  if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
  }
}

function createInitialDatabase() {
  const now = Date.now();
  return {
    meta: {
      schemaVersion: 1,
      serverName: SERVER_NAME,
      syncKey: DEFAULT_SYNC_KEY,
      createdAt: now,
      updatedAt: now,
      totalSyncCount: 0
    },
    apps: {
      'shopping-list': {
        appId: 'shopping-list',
        items: [
          {
            id: 'item_starter_1',
            text: 'Fresh Milk',
            completed: false,
            createdAt: now - 3600000 * 3,
            updatedAt: now - 3600000 * 3
          },
          {
            id: 'item_starter_2',
            text: 'Whole Wheat Bread',
            completed: false,
            createdAt: now - 3600000 * 2,
            updatedAt: now - 3600000 * 2
          },
          {
            id: 'item_starter_3',
            text: 'Apples & Bananas',
            completed: true,
            createdAt: now - 3600000,
            updatedAt: now - 1800000
          }
        ],
        deletedMap: {},
        settings: {},
        settingsUpdatedAt: 0,
        lastSyncedAt: now,
        updatedBy: 'Simple Core Initializer'
      },
      'budget-tracker': {
        appId: 'budget-tracker',
        items: [],
        deletedMap: {},
        settings: {},
        settingsUpdatedAt: 0,
        lastSyncedAt: 0,
        updatedBy: 'Simple Core Initializer'
      },
      'simple-chat': {
        appId: 'simple-chat',
        items: [],
        deletedMap: {},
        settings: {},
        settingsUpdatedAt: 0,
        lastSyncedAt: 0,
        updatedBy: 'Simple Core Initializer'
      }
    },
    devices: {},
    fxRates: {
      base: 'USD',
      rates: { ...DEFAULT_FALLBACK_FX_RATES },
      fetchedAt: 0,
      date: '',
      source: 'fallback',
      isFallback: true,
      nextFetchAt: 0
    },
    syncLogs: [
      {
        id: 'log_' + now,
        timestamp: now,
        appId: 'system',
        deviceName: 'Simple Core Server',
        action: 'Server initialized and ready for device pairing',
        itemCount: 3
      }
    ]
  };
}

let db = null;

function loadDatabase() {
  ensureDirectories();
  if (!fs.existsSync(DB_FILE)) {
    db = createInitialDatabase();
    saveDatabase(true);
    return db;
  }

  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);

    // Ensure required top-level structures exist
    if (!parsed.meta) parsed.meta = {};
    if (!parsed.meta.syncKey) parsed.meta.syncKey = DEFAULT_SYNC_KEY;
    if (!parsed.meta.serverName) parsed.meta.serverName = SERVER_NAME;
    // If SYNC_KEY env variable was explicitly changed and differs, only override if FORCE_ENV_SYNC_KEY=true
    if (process.env.FORCE_ENV_SYNC_KEY === 'true' && process.env.SYNC_KEY) {
      parsed.meta.syncKey = process.env.SYNC_KEY;
    }

    if (!parsed.apps) parsed.apps = {};
    if (!parsed.apps['shopping-list']) {
      parsed.apps['shopping-list'] = {
        appId: 'shopping-list',
        items: [],
        deletedMap: {},
        settings: {},
        settingsUpdatedAt: 0,
        lastSyncedAt: 0
      };
    }
    if (!parsed.apps['budget-tracker']) {
      parsed.apps['budget-tracker'] = {
        appId: 'budget-tracker',
        items: [],
        deletedMap: {},
        settings: {},
        settingsUpdatedAt: 0,
        lastSyncedAt: 0
      };
    }
    if (!parsed.apps['simple-chat']) {
      parsed.apps['simple-chat'] = {
        appId: 'simple-chat',
        items: [],
        deletedMap: {},
        settings: {},
        settingsUpdatedAt: 0,
        lastSyncedAt: 0
      };
    }
    if (!parsed.devices) parsed.devices = {};
    if (!parsed.fxRates || typeof parsed.fxRates !== 'object' || !parsed.fxRates.rates) {
      parsed.fxRates = {
        base: 'USD',
        rates: { ...DEFAULT_FALLBACK_FX_RATES },
        fetchedAt: 0,
        date: '',
        source: 'fallback',
        isFallback: true,
        nextFetchAt: 0
      };
    }
    if (!Array.isArray(parsed.syncLogs)) parsed.syncLogs = [];

    db = parsed;
    return db;
  } catch (err) {
    console.error('[Simple Core] Error loading DB file, creating backup of corrupted file and reinitializing:', err);
    try {
      const corruptBackup = path.join(BACKUP_DIR, `corrupt-${Date.now()}.json`);
      fs.copyFileSync(DB_FILE, corruptBackup);
    } catch (e) {}
    db = createInitialDatabase();
    saveDatabase(true);
    return db;
  }
}

function saveDatabase(createRollingBackup = false) {
  ensureDirectories();
  db.meta.updatedAt = Date.now();
  const tempFile = `${DB_FILE}.tmp`;
  const jsonStr = JSON.stringify(db, null, 2);

  fs.writeFileSync(tempFile, jsonStr, 'utf8');
  fs.renameSync(tempFile, DB_FILE);

  if (createRollingBackup) {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupFile = path.join(BACKUP_DIR, `backup-${stamp}.json`);
      fs.writeFileSync(backupFile, jsonStr, 'utf8');
      pruneOldBackups();
    } catch (err) {
      console.warn('[Simple Core] Warning: Failed to write rolling backup:', err.message);
    }
  }
}

function pruneOldBackups() {
  try {
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('backup-') && f.endsWith('.json'))
      .map(f => ({
        name: f,
        fullPath: path.join(BACKUP_DIR, f),
        mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs
      }))
      .sort((a, b) => b.mtime - a.mtime);

    if (files.length > MAX_BACKUPS) {
      for (const file of files.slice(MAX_BACKUPS)) {
        fs.unlinkSync(file.fullPath);
      }
    }
  } catch (e) {}
}

function addSyncLog(appId, deviceName, action, itemCount) {
  const entry = {
    id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    timestamp: Date.now(),
    appId: appId || 'shopping-list',
    deviceName: deviceName || 'Unknown Device',
    action,
    itemCount: typeof itemCount === 'number' ? itemCount : 0
  };
  db.syncLogs.unshift(entry);
  if (db.syncLogs.length > MAX_SYNC_LOGS) {
    db.syncLogs = db.syncLogs.slice(0, MAX_SYNC_LOGS);
  }
}

// --- Smart Conflict-Free Merge Engine ---
function ensureAppBucket(appId) {
  const cleanId = String(appId || 'shopping-list').toLowerCase().replace(/[^a-z0-9-_]/g, '');
  if (!db.apps[cleanId]) {
    db.apps[cleanId] = {
      appId: cleanId,
      items: [],
      deletedMap: {},
      settings: {},
      settingsUpdatedAt: 0,
      lastSyncedAt: 0,
      updatedBy: ''
    };
  }
  return db.apps[cleanId];
}

function sanitizeItem(rawItem, appId) {
  if (!rawItem || typeof rawItem !== 'object') return null;
  const now = Date.now();
  const id = String(rawItem.id || ('item_' + now + '_' + Math.random().toString(36).substring(2, 7))).trim();
  const createdAt = Number(rawItem.createdAt) || now;
  const updatedAt = Number(rawItem.updatedAt) || createdAt || now;

  if (appId === 'shopping-list') {
    const text = typeof rawItem.text === 'string' ? rawItem.text.trim() : '';
    if (!text) return null;
    return {
      ...rawItem,
      id,
      text,
      completed: Boolean(rawItem.completed),
      createdAt,
      updatedAt
    };
  }

  if (appId === 'budget-tracker') {
    const type = rawItem.type === 'income' ? 'income' : 'expense';
    const rawAmt = typeof rawItem.amount === 'number'
      ? rawItem.amount
      : parseFloat(String(rawItem.amount || '0').replace(/,/g, '.').replace(/[^0-9.-]/g, ''));
    const amount = Number.isFinite(rawAmt) && rawAmt >= 0 ? Math.round(rawAmt * 100) / 100 : 0;
    const category = String(rawItem.category || (type === 'income' ? 'salary' : 'other')).trim();
    const description = typeof rawItem.description === 'string' ? rawItem.description.trim().slice(0, 200) : '';
    const d = new Date(createdAt);
    const defaultMonthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const monthKey = (typeof rawItem.monthKey === 'string' && /^\d{4}-\d{2}$/.test(rawItem.monthKey))
      ? rawItem.monthKey
      : defaultMonthKey;
    const sanitized = {
      id,
      type,
      amount,
      category,
      createdAt,
      updatedAt,
      monthKey
    };
    if (description) {
      sanitized.description = description;
    }
    return sanitized;
  }

  // Generic item preservation
  return {
    ...rawItem,
    id,
    createdAt,
    updatedAt
  };
}

/**
 * Merges incoming client state (items, deletedMap, settings) with the server's state
 * using the exact timestamp-based Last-Write-Wins (LWW) + tombstone algorithm from Simple Shopping List.
 */
function performSmartMerge(appId, clientPayload, clientMeta = {}) {
  const bucket = ensureAppBucket(appId);
  const now = Date.now();

  const incomingItemsRaw = Array.isArray(clientPayload.items) ? clientPayload.items : [];
  const incomingDeletedMap = (clientPayload.deletedMap && typeof clientPayload.deletedMap === 'object')
    ? clientPayload.deletedMap
    : {};

  const serverItems = Array.isArray(bucket.items) ? bucket.items : [];
  const serverDeletedMap = (bucket.deletedMap && typeof bucket.deletedMap === 'object')
    ? bucket.deletedMap
    : {};

  // 1. Merge deletion tombstones (keep latest deletion timestamp for each item ID)
  const mergedDeletedMap = { ...serverDeletedMap };
  for (const [id, delTime] of Object.entries(incomingDeletedMap)) {
    const numTime = Number(delTime) || 0;
    if (numTime > 0 && (!mergedDeletedMap[id] || numTime > Number(mergedDeletedMap[id]))) {
      mergedDeletedMap[id] = numTime;
    }
  }

  // 2. Prune deletion tombstones older than 30 days
  const cutoff = now - TOMBSTONE_RETENTION_MS;
  for (const [id, delTime] of Object.entries(mergedDeletedMap)) {
    if (Number(delTime) < cutoff) {
      delete mergedDeletedMap[id];
    }
  }

  // 3. Sanitize and index items by ID
  const incomingItems = incomingItemsRaw
    .map(i => sanitizeItem(i, appId))
    .filter(Boolean);

  const clientMap = new Map(incomingItems.map(i => [i.id, i]));
  const serverMap = new Map(serverItems.map(i => [i.id, i]));
  const allIds = new Set([...serverMap.keys(), ...clientMap.keys()]);

  let addedOrUpdatedCount = 0;
  const mergedItems = [];

  for (const id of allIds) {
    const delTime = Number(mergedDeletedMap[id]) || 0;
    const clientItem = clientMap.get(id);
    const serverItem = serverMap.get(id);

    let chosen = null;
    if (clientItem && serverItem) {
      if (clientItem.updatedAt > serverItem.updatedAt) {
        chosen = clientItem;
        addedOrUpdatedCount++;
      } else {
        chosen = serverItem;
      }
    } else if (clientItem) {
      chosen = clientItem;
      if (delTime <= clientItem.updatedAt) {
        addedOrUpdatedCount++;
      }
    } else if (serverItem) {
      chosen = serverItem;
    }

    if (chosen) {
      // If item was deleted after its latest update, tombstone wins
      if (delTime > chosen.updatedAt) {
        // Excluded because deleted
      } else {
        mergedItems.push(chosen);
      }
    }
  }

  // 4. Sort items descending by createdAt (matches Simple Shopping List order)
  mergedItems.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));

  // 5. Merge optional app settings if client provided newer settings
  if (clientPayload.settings && typeof clientPayload.settings === 'object' && Object.keys(clientPayload.settings).length > 0) {
    const clientSettingsTime = Number(clientPayload.settingsUpdatedAt) || now;
    if (clientSettingsTime >= (bucket.settingsUpdatedAt || 0)) {
      bucket.settings = { ...bucket.settings, ...clientPayload.settings };
      if (appId === 'budget-tracker') {
        if (Array.isArray(bucket.settings.savingsAccounts)) {
          bucket.settings.savingsAccounts = sanitizeSavingsAccounts(
            bucket.settings.savingsAccounts,
            currencyToCode(bucket.settings.currency || '$')
          );
          recalculateBaseSavings(bucket.settings, getFxRatesState());
        }
      }
      bucket.settingsUpdatedAt = clientSettingsTime;
    }
  }

  // 6. Save merged state into bucket
  bucket.items = mergedItems;
  bucket.deletedMap = mergedDeletedMap;
  bucket.lastSyncedAt = now;
  bucket.updatedBy = clientMeta.deviceName || clientMeta.userAgent || 'Synced Device';

  // 7. Update device registry & statistics
  db.meta.totalSyncCount = (db.meta.totalSyncCount || 0) + 1;

  const deviceId = clientMeta.deviceId || ('dev_' + crypto.createHash('md5').update((clientMeta.deviceName || '') + (clientMeta.ip || '')).digest('hex').substring(0, 10));
  const existingDevice = db.devices[deviceId] || {};
  db.devices[deviceId] = {
    deviceId,
    deviceName: clientMeta.deviceName || existingDevice.deviceName || 'Simple Series Device',
    appId,
    ip: clientMeta.ip || existingDevice.ip || 'local',
    userAgent: clientMeta.userAgent || existingDevice.userAgent || '',
    firstSeenAt: existingDevice.firstSeenAt || now,
    lastSyncAt: now,
    syncCount: (existingDevice.syncCount || 0) + 1
  };

  addSyncLog(
    appId,
    db.devices[deviceId].deviceName,
    `Synced ${mergedItems.length} item${mergedItems.length === 1 ? '' : 's'} (${addedOrUpdatedCount} updated from device)`,
    mergedItems.length
  );

  saveDatabase(false);

  return {
    ok: true,
    appId: bucket.appId,
    items: bucket.items,
    deletedMap: bucket.deletedMap,
    settings: bucket.settings,
    settingsUpdatedAt: bucket.settingsUpdatedAt,
    fxRates: appId === 'budget-tracker' ? getFxRatesState() : undefined,
    lastSyncedAt: bucket.lastSyncedAt,
    serverName: db.meta.serverName,
    stats: {
      totalItems: bucket.items.length,
      completedItems: bucket.items.filter(i => i.completed).length,
      pendingItems: bucket.items.filter(i => !i.completed).length,
      tombstonesCount: Object.keys(bucket.deletedMap).length
    }
  };
}

// --- FX Rate Engine & Base Savings Breakdown Helpers ---
function currencyToCode(symOrCode) {
  const raw = String(symOrCode || '$').trim();
  if (CURRENCY_SYMBOL_TO_CODE[raw]) return CURRENCY_SYMBOL_TO_CODE[raw];
  const upper = raw.toUpperCase();
  if (CURRENCY_SYMBOL_TO_CODE[upper]) return CURRENCY_SYMBOL_TO_CODE[upper];
  if (/^[A-Z]{3}$/.test(upper)) return upper;
  return 'USD';
}

function getFxRatesState() {
  if (!db) {
    return {
      base: 'USD',
      rates: { ...DEFAULT_FALLBACK_FX_RATES },
      fetchedAt: 0,
      date: '',
      source: 'fallback',
      isFallback: true,
      nextFetchAt: 0
    };
  }
  if (!db.fxRates || typeof db.fxRates !== 'object' || !db.fxRates.rates) {
    db.fxRates = {
      base: 'USD',
      rates: { ...DEFAULT_FALLBACK_FX_RATES },
      fetchedAt: 0,
      date: '',
      source: 'fallback',
      isFallback: true,
      nextFetchAt: 0
    };
  }
  return db.fxRates;
}

function convertCurrencyAmount(amount, fromCurrency, toCurrency, fxState) {
  const val = Number(amount);
  if (!Number.isFinite(val)) return 0;
  const fromCode = currencyToCode(fromCurrency);
  const toCode = currencyToCode(toCurrency);
  if (fromCode === toCode) return val;
  const rates = (fxState && fxState.rates) || DEFAULT_FALLBACK_FX_RATES;
  const fromRate = Number(rates[fromCode]);
  const toRate = Number(rates[toCode]);
  if (!Number.isFinite(fromRate) || fromRate <= 0 || !Number.isFinite(toRate) || toRate <= 0) {
    return val;
  }
  return val * (toRate / fromRate);
}

function sanitizeSavingsAccounts(rawAccounts, defaultCurrencyCode = 'USD') {
  if (!Array.isArray(rawAccounts)) return [];
  const now = Date.now();
  const seen = new Set();
  const result = [];
  for (const raw of rawAccounts) {
    if (!raw || typeof raw !== 'object') continue;
    const name = String(raw.name || '').trim().slice(0, 80);
    if (!name) continue;
    const amount = parseFloat(String(raw.amount ?? '0').replace(/,/g, '.'));
    if (!Number.isFinite(amount)) continue;
    const typeRaw = String(raw.type || 'cash').trim().toLowerCase();
    const type = VALID_SAVINGS_TYPES.has(typeRaw) ? typeRaw : 'other';
    const currency = currencyToCode(raw.currency || defaultCurrencyCode);
    const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 140) : '';
    let id = typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim().slice(0, 64)
      : `sav_${now}_${Math.random().toString(36).slice(2, 7)}`;
    if (seen.has(id)) {
      id = `${id}_${result.length}`;
    }
    seen.add(id);
    result.push({
      id,
      name,
      type,
      amount: Math.round(amount * 100) / 100,
      currency,
      note,
      updatedAt: Number(raw.updatedAt) || now
    });
  }
  return result;
}

function recalculateBaseSavings(bucketSettings, fxState) {
  if (!bucketSettings || typeof bucketSettings !== 'object') return false;
  if (!Array.isArray(bucketSettings.savingsAccounts) || bucketSettings.savingsAccounts.length === 0) {
    return false;
  }
  const baseCode = currencyToCode(bucketSettings.currency || '$');
  let total = 0;
  for (const acc of bucketSettings.savingsAccounts) {
    total += convertCurrencyAmount(acc.amount, acc.currency, baseCode, fxState);
  }
  const rounded = Math.round(total * 100) / 100;
  const changed = Number(bucketSettings.currentSavings) !== rounded;
  bucketSettings.currentSavings = rounded;
  return changed;
}

function httpGetJson(urlStr, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    try {
      const parsed = new URL(urlStr);
      const client = parsed.protocol === 'https:' ? https : http;
      const req = client.get(
        urlStr,
        {
          headers: {
            'User-Agent': 'SimpleCore/1.2 (+https://github.com/bolaykim/simple-core)',
            'Accept': 'application/json'
          },
          timeout: timeoutMs
        },
        (res) => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            res.resume();
            return reject(new Error(`HTTP ${res.statusCode} from ${parsed.hostname}`));
          }
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            try {
              const json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              resolve(json);
            } catch (e) {
              reject(new Error(`Invalid JSON from ${parsed.hostname}`));
            }
          });
        }
      );
      req.on('timeout', () => {
        req.destroy(new Error(`Timeout fetching ${parsed.hostname}`));
      });
      req.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

let fxFetchInFlight = null;

async function fetchDailyFxRates(force = false) {
  if (fxFetchInFlight) return fxFetchInFlight;
  const current = getFxRatesState();
  const now = Date.now();
  if (!force && current.fetchedAt && !current.isFallback && (now - current.fetchedAt < FX_REFRESH_INTERVAL_MS)) {
    return current;
  }

  fxFetchInFlight = (async () => {
    const providers = [
      {
        name: 'open.er-api.com',
        url: 'https://open.er-api.com/v6/latest/USD',
        parse: (data) => {
          if (data && data.result === 'success' && data.rates && typeof data.rates === 'object') {
            return {
              rates: { USD: 1, ...data.rates },
              date: new Date().toISOString().slice(0, 10)
            };
          }
          return null;
        }
      },
      {
        name: 'frankfurter.app',
        url: 'https://api.frankfurter.app/latest?from=USD',
        parse: (data) => {
          if (data && data.rates && typeof data.rates === 'object') {
            return {
              rates: { USD: 1, ...data.rates },
              date: data.date || new Date().toISOString().slice(0, 10)
            };
          }
          return null;
        }
      }
    ];

    for (const provider of providers) {
      try {
        const raw = await httpGetJson(provider.url, 10000);
        const parsed = provider.parse(raw);
        if (parsed && parsed.rates && Object.keys(parsed.rates).length > 5) {
          const ts = Date.now();
          const mergedRates = { ...DEFAULT_FALLBACK_FX_RATES, ...parsed.rates, USD: 1 };
          db.fxRates = {
            base: 'USD',
            rates: mergedRates,
            fetchedAt: ts,
            date: parsed.date,
            source: provider.name,
            isFallback: false,
            nextFetchAt: ts + FX_REFRESH_INTERVAL_MS
          };

          // Automatically recalculate foreign-currency Base Savings against chosen currency
          const budgetBucket = ensureAppBucket('budget-tracker');
          if (budgetBucket && budgetBucket.settings) {
            const changed = recalculateBaseSavings(budgetBucket.settings, db.fxRates);
            if (changed) {
              budgetBucket.settingsUpdatedAt = ts;
              budgetBucket.lastSyncedAt = ts;
              addSyncLog(
                'budget-tracker',
                'FX Rate Engine',
                `Recalculated Base Savings (${budgetBucket.settings.currency || '$'}${budgetBucket.settings.currentSavings}) using daily FX rates`,
                budgetBucket.items.length
              );
            }
          }

          saveDatabase(false);
          console.log(`[Simple Core] Daily FX rates updated from ${provider.name} (${Object.keys(mergedRates).length} currencies, date: ${parsed.date})`);
          return db.fxRates;
        }
      } catch (err) {
        console.warn(`[Simple Core] FX provider ${provider.name} failed:`, err.message);
      }
    }

    return getFxRatesState();
  })().finally(() => {
    fxFetchInFlight = null;
  });

  return fxFetchInFlight;
}

function startFxRateScheduler() {
  // Initial check shortly after boot (non-blocking)
  fetchDailyFxRates(false).catch((err) => {
    console.warn('[Simple Core] Initial FX fetch error:', err.message);
  });
  // Hourly check triggers fetch once every 24h
  const timer = setInterval(() => {
    fetchDailyFxRates(false).catch((err) => {
      console.warn('[Simple Core] Scheduled FX fetch error:', err.message);
    });
  }, FX_CHECK_INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();
}

// --- HTTP & Security Helpers ---
const IS_TLS_ENABLED = Boolean(TLS_CERT_FILE && TLS_KEY_FILE && fs.existsSync(TLS_CERT_FILE) && fs.existsSync(TLS_KEY_FILE));

function setSecurityAndCorsHeaders(res, isApi = false) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Sync-Key, X-Simple-Key, X-Device-Id, X-Device-Name, X-File-Name');
  res.setHeader('Access-Control-Max-Age', '86400');

  // Hardening headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  if (IS_TLS_ENABLED) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (isApi) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  }
}

function sendJson(res, statusCode, data, extraHeaders = {}) {
  setSecurityAndCorsHeaders(res, true);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

function readRawBody(req, maxBytes = MAX_MEDIA_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let byteLen = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      byteLen += chunk.length;
      if (byteLen > maxBytes) {
        settled = true;
        reject(new Error(`Media file too large (max ${Math.round(maxBytes / (1024 * 1024))}MB)`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let byteLen = 0;
    req.on('data', chunk => {
      byteLen += chunk.length;
      if (byteLen > MAX_BODY_BYTES) {
        reject(new Error('Payload too large (max 2MB)'));
        req.destroy();
        return;
      }
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function getClientIp(req) {
  let rawIp = '';
  if (TRUST_PROXY && req.headers['x-forwarded-for']) {
    rawIp = String(req.headers['x-forwarded-for']).split(',')[0].trim();
  } else {
    rawIp = req.socket.remoteAddress || 'unknown';
  }
  return rawIp.replace(/^::ffff:/, '');
}

function pruneAuthFailures() {
  const now = Date.now();
  for (const [ip, rec] of authFailureMap.entries()) {
    if (rec.lockedUntil && rec.lockedUntil <= now) {
      authFailureMap.delete(ip);
    } else if (!rec.lockedUntil && (now - rec.firstFailedAt) > AUTH_WINDOW_MS) {
      authFailureMap.delete(ip);
    }
  }
}

function checkIpLockout(ip) {
  pruneAuthFailures();
  const rec = authFailureMap.get(ip);
  if (!rec || !rec.lockedUntil) return 0;
  const remainingMs = rec.lockedUntil - Date.now();
  if (remainingMs <= 0) {
    authFailureMap.delete(ip);
    return 0;
  }
  return Math.ceil(remainingMs / 1000);
}

function recordAuthFailure(ip) {
  const now = Date.now();
  let rec = authFailureMap.get(ip);
  if (!rec || (now - rec.firstFailedAt) > AUTH_WINDOW_MS) {
    rec = { count: 1, firstFailedAt: now, lockedUntil: 0 };
  } else {
    rec.count += 1;
  }

  if (rec.count >= MAX_AUTH_FAILURES) {
    rec.lockedUntil = now + AUTH_LOCKOUT_MS;
    db.meta.blockedAttackCount = (db.meta.blockedAttackCount || 0) + 1;
    addSyncLog(
      'security',
      'Security Shield',
      `Blocked IP ${ip} for ${Math.round(AUTH_LOCKOUT_MS / 60000)}m after ${rec.count} failed Sync Key attempts`,
      0
    );
    saveDatabase(false);
  }
  authFailureMap.set(ip, rec);
}

function clearAuthFailures(ip) {
  if (authFailureMap.has(ip)) {
    authFailureMap.delete(ip);
  }
}

function timingSafeKeyMatch(provided, expected) {
  if (!provided || !expected) return false;
  // Hash both values with SHA-256 first so buffers are fixed 32-byte length (prevents key-length timing side-channel)
  const digestA = crypto.createHash('sha256').update(String(provided), 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(String(expected), 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function extractSyncKey(req, parsedUrl, bodyObj = null) {
  // 1. Check custom headers
  const headerKey = req.headers['x-sync-key'] || req.headers['x-simple-key'];
  if (headerKey) return String(headerKey).trim();

  // 2. Check Authorization: Bearer <key>
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }

  // 3. Check query parameter ?key=... or ?syncKey=...
  const queryKey = parsedUrl.searchParams.get('key') || parsedUrl.searchParams.get('syncKey');
  if (queryKey) return String(queryKey).trim();

  // 4. Check JSON body
  if (bodyObj && (bodyObj.syncKey || bodyObj.key)) {
    return String(bodyObj.syncKey || bodyObj.key).trim();
  }

  return '';
}

function isAuthorized(req, parsedUrl, bodyObj = null) {
  const configuredKey = (db && db.meta && db.meta.syncKey) ? String(db.meta.syncKey).trim() : '';
  if (!configuredKey) return true; // If user explicitly cleared key for open LAN mode
  const providedKey = extractSyncKey(req, parsedUrl, bodyObj);
  return timingSafeKeyMatch(providedKey, configuredKey);
}

function getClientMeta(req, bodyObj = {}) {
  const ip = getClientIp(req);
  const userAgent = req.headers['user-agent'] || '';
  const deviceId = req.headers['x-device-id'] || bodyObj.deviceId || '';
  const deviceName = req.headers['x-device-name'] || bodyObj.deviceName || bodyObj.updatedBy || '';
  return { ip, userAgent, deviceId, deviceName };
}

// --- Static File Serving ---
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function serveStaticFile(req, res, pathname) {
  if (pathname === '/chat') {
    const queryIdx = req.url.indexOf('?');
    const qs = queryIdx !== -1 ? req.url.slice(queryIdx) : '';
    setSecurityAndCorsHeaders(res, false);
    res.writeHead(302, { Location: `/chat/${qs}` });
    res.end();
    return;
  }
  let safePath = pathname === '/'
    ? '/index.html'
    : (pathname === '/pair'
      ? '/pair.html'
      : (pathname === '/chat/' ? '/chat/index.html' : pathname));
  safePath = path.normalize(safePath).replace(/^(\.\.[\/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden' });
    return;
  }

  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      // SPA fallback to index.html for non-API routes
      const indexFile = path.join(PUBLIC_DIR, 'index.html');
      if (fs.existsSync(indexFile)) {
        setSecurityAndCorsHeaders(res, false);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(indexFile).pipe(res);
      } else {
        sendJson(res, 404, { ok: false, error: 'Not found' });
      }
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    setSecurityAndCorsHeaders(res, false);
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(fullPath).pipe(res);
  });
}

function pruneStaleCallPeers() {
  const cutoff = Date.now() - CALL_PEER_TTL_MS;
  for (const [pid, peer] of callPeers.entries()) {
    if ((peer.lastSeenAt || 0) < cutoff) {
      callPeers.delete(pid);
      callSignals.delete(pid);
      for (const [otherId, inbox] of callSignals.entries()) {
        if (otherId !== pid) {
          inbox.push({
            id: `sig_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            fromPeerId: pid,
            fromName: peer.nickname || 'Guest',
            type: 'bye',
            payload: {},
            ts: Date.now()
          });
        }
      }
    }
  }
}

function getActiveCallPeersList() {
  pruneStaleCallPeers();
  return Array.from(callPeers.values()).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
}

// --- Request Router ---
async function handleRequest(req, res) {
  setSecurityAndCorsHeaders(res, false);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;
  const clientIp = getClientIp(req);

  // 1. Public Health & Discovery Endpoint (No auth required so devices can test connection)
  if (pathname === '/api/v1/health' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      service: 'Simple Core',
      series: 'Simple Series',
      version: '1.2.0',
      serverName: db.meta.serverName,
      authRequired: Boolean(db.meta.syncKey),
      tlsEnabled: IS_TLS_ENABLED,
      uptimeSeconds: Math.floor((Date.now() - SERVER_START_TIME) / 1000),
      timestamp: Date.now()
    });
    return;
  }

  // Enforce Brute-Force IP Lockout BEFORE reading request body on protected API routes
  if (pathname.startsWith('/api/')) {
    const retryAfterSec = checkIpLockout(clientIp);
    if (retryAfterSec > 0) {
      sendJson(
        res,
        429,
        {
          ok: false,
          error: `Too many failed Sync Key attempts. This IP is locked out for ${Math.ceil(retryAfterSec / 60)} minute(s).`,
          retryAfterSeconds: retryAfterSec
        },
        { 'Retry-After': String(retryAfterSec) }
      );
      return;
    }
  }

  // Parse JSON body early for POST/PUT/PATCH/DELETE on API routes (skip binary media upload)
  const isMediaUpload = pathname === '/api/v1/media/upload' && req.method === 'POST';
  let body = {};
  if (pathname.startsWith('/api/') && !isMediaUpload && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
      return;
    }
  }

  // All other /api/* endpoints require valid Sync Key (constant-time check + failure tracking)
  if (pathname.startsWith('/api/')) {
    if (!isAuthorized(req, parsedUrl, body)) {
      recordAuthFailure(clientIp);
      const lockedSec = checkIpLockout(clientIp);
      if (lockedSec > 0) {
        sendJson(
          res,
          429,
          {
            ok: false,
            error: `Too many failed Sync Key attempts. IP locked out for ${Math.ceil(lockedSec / 60)} minute(s).`,
            retryAfterSeconds: lockedSec
          },
          { 'Retry-After': String(lockedSec) }
        );
        return;
      }
      sendJson(res, 401, {
        ok: false,
        error: 'Unauthorized. Invalid or missing Sync Key (pass via X-Sync-Key header, Authorization: Bearer <key>, or ?key=).',
        serverName: db.meta.serverName
      });
      return;
    }
    clearAuthFailures(clientIp);
  }

  try {
    // 1b. Original-Quality Media Upload & Retrieval (Images & Audio for Simple Chat)
    if (isMediaUpload) {
      ensureDirectories();
      let buf;
      try {
        buf = await readRawBody(req, MAX_MEDIA_BYTES);
      } catch (err) {
        sendJson(res, 413, { ok: false, error: err.message });
        return;
      }
      if (!buf || buf.length === 0) {
        sendJson(res, 400, { ok: false, error: 'Empty media upload' });
        return;
      }
      const rawMime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase();
      let rawName = String(req.headers['x-file-name'] || 'attachment').trim();
      try { rawName = decodeURIComponent(rawName); } catch (e) {}
      const safeName = rawName.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 140) || 'attachment';
      const isAllowedMime = rawMime.startsWith('image/') || rawMime.startsWith('audio/') || rawMime === 'application/octet-stream';
      if (!isAllowedMime) {
        sendJson(res, 415, { ok: false, error: 'Only image and audio files are supported' });
        return;
      }
      const mediaId = `med_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const binPath = path.join(MEDIA_DIR, `${mediaId}.bin`);
      const metaPath = path.join(MEDIA_DIR, `${mediaId}.json`);
      const meta = {
        id: mediaId,
        name: safeName,
        mimeType: rawMime,
        size: buf.length,
        createdAt: Date.now(),
        uploadedBy: req.headers['x-device-name'] || 'Simple Chat'
      };
      fs.writeFileSync(binPath, buf);
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
      sendJson(res, 201, {
        ok: true,
        ...meta,
        url: `/api/v1/media/${mediaId}`
      });
      return;
    }

    if (pathname.startsWith('/api/v1/media/')) {
      const mediaId = pathname.slice('/api/v1/media/'.length).trim();
      if (!/^[a-zA-Z0-9_-]+$/.test(mediaId)) {
        sendJson(res, 400, { ok: false, error: 'Invalid media ID' });
        return;
      }
      const binPath = path.join(MEDIA_DIR, `${mediaId}.bin`);
      const metaPath = path.join(MEDIA_DIR, `${mediaId}.json`);

      if (req.method === 'DELETE') {
        try { if (fs.existsSync(binPath)) fs.unlinkSync(binPath); } catch (e) {}
        try { if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath); } catch (e) {}
        sendJson(res, 200, { ok: true, deletedId: mediaId });
        return;
      }

      if (req.method === 'GET') {
        if (!fs.existsSync(binPath)) {
          sendJson(res, 404, { ok: false, error: 'Media not found' });
          return;
        }
        let meta = { name: mediaId, mimeType: 'application/octet-stream' };
        try {
          if (fs.existsSync(metaPath)) {
            meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          }
        } catch (e) {}

        const stat = fs.statSync(binPath);
        const total = stat.size;
        const isDownload = parsedUrl.searchParams.get('download') === '1';
        const dispType = isDownload ? 'attachment' : 'inline';
        const safeFilename = String(meta.name || mediaId).replace(/["\r\n]/g, '_');

        setSecurityAndCorsHeaders(res, false);
        const commonHeaders = {
          'Content-Type': meta.mimeType || 'application/octet-stream',
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, max-age=31536000, immutable',
          'Content-Disposition': `${dispType}; filename="${safeFilename}"`
        };

        const rangeHeader = req.headers.range;
        if (rangeHeader && /^bytes=/i.test(rangeHeader)) {
          const parts = rangeHeader.replace(/bytes=/i, '').split('-');
          const start = parseInt(parts[0], 10);
          const end = parts[1] ? parseInt(parts[1], 10) : total - 1;
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end >= total || start > end) {
            res.writeHead(416, { ...commonHeaders, 'Content-Range': `bytes */${total}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            ...commonHeaders,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': (end - start) + 1
          });
          fs.createReadStream(binPath, { start, end }).pipe(res);
          return;
        }

        res.writeHead(200, { ...commonHeaders, 'Content-Length': total });
        fs.createReadStream(binPath).pipe(res);
        return;
      }
    }

    // 1c. WebRTC Call Signaling Endpoints (In-Memory, Zero-Dependency)
    if (pathname === '/api/v1/call/state' && req.method === 'GET') {
      const peers = getActiveCallPeersList();
      sendJson(res, 200, { ok: true, active: peers.length > 0, peers });
      return;
    }

    if (pathname === '/api/v1/call/join' && req.method === 'POST') {
      const peerId = String(body.peerId || '').trim().slice(0, 64);
      if (!peerId) {
        sendJson(res, 400, { ok: false, error: 'peerId is required' });
        return;
      }
      const now = Date.now();
      const existing = callPeers.get(peerId);
      callPeers.set(peerId, {
        peerId,
        nickname: String(body.nickname || 'Guest').trim().slice(0, 32) || 'Guest',
        color: String(body.color || '#10b981').trim().slice(0, 20),
        hasVideo: Boolean(body.hasVideo),
        joinedAt: existing ? existing.joinedAt : now,
        lastSeenAt: now
      });
      if (!callSignals.has(peerId)) {
        callSignals.set(peerId, []);
      }
      const peers = getActiveCallPeersList();
      sendJson(res, 200, { ok: true, active: peers.length > 0, peers });
      return;
    }

    if (pathname === '/api/v1/call/leave' && req.method === 'POST') {
      const peerId = String(body.peerId || '').trim().slice(0, 64);
      if (peerId && callPeers.has(peerId)) {
        const leaving = callPeers.get(peerId);
        callPeers.delete(peerId);
        callSignals.delete(peerId);
        for (const [otherId, inbox] of callSignals.entries()) {
          if (otherId !== peerId) {
            inbox.push({
              id: `sig_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              fromPeerId: peerId,
              fromName: (leaving && leaving.nickname) || 'Guest',
              type: 'bye',
              payload: {},
              ts: Date.now()
            });
          }
        }
      }
      const peers = getActiveCallPeersList();
      sendJson(res, 200, { ok: true, active: peers.length > 0, peers });
      return;
    }

    if (pathname === '/api/v1/call/signal' && req.method === 'POST') {
      const fromPeerId = String(body.fromPeerId || '').trim().slice(0, 64);
      const toPeerId = String(body.toPeerId || '').trim().slice(0, 64);
      const type = String(body.type || '').trim().slice(0, 32);
      if (!fromPeerId || !toPeerId || !type) {
        sendJson(res, 400, { ok: false, error: 'fromPeerId, toPeerId, and type are required' });
        return;
      }
      const now = Date.now();
      const senderPeer = callPeers.get(fromPeerId);
      if (senderPeer) {
        senderPeer.lastSeenAt = now;
        if (type === 'media-state' && body.payload && typeof body.payload.hasVideo === 'boolean') {
          senderPeer.hasVideo = body.payload.hasVideo;
        }
      }
      const sigObj = {
        id: `sig_${now}_${Math.random().toString(36).slice(2, 6)}`,
        fromPeerId,
        fromName: String(body.fromName || (senderPeer && senderPeer.nickname) || 'Guest').slice(0, 32),
        type,
        payload: body.payload || {},
        ts: now
      };
      if (toPeerId === '*') {
        for (const [pid, inbox] of callSignals.entries()) {
          if (pid !== fromPeerId) {
            inbox.push(sigObj);
            if (inbox.length > 200) inbox.splice(0, inbox.length - 200);
          }
        }
      } else {
        if (!callSignals.has(toPeerId)) callSignals.set(toPeerId, []);
        const inbox = callSignals.get(toPeerId);
        inbox.push(sigObj);
        if (inbox.length > 200) inbox.splice(0, inbox.length - 200);
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname === '/api/v1/call/poll' && req.method === 'GET') {
      const peerId = String(parsedUrl.searchParams.get('peerId') || '').trim().slice(0, 64);
      if (peerId && callPeers.has(peerId)) {
        callPeers.get(peerId).lastSeenAt = Date.now();
      }
      const peers = getActiveCallPeersList();
      const signals = peerId && callSignals.has(peerId) ? callSignals.get(peerId).splice(0) : [];
      sendJson(res, 200, { ok: true, active: peers.length > 0, peers, signals });
      return;
    }

    // 2. Server Overview / Info Endpoint
    if (pathname === '/api/v1/info' && req.method === 'GET') {
      const enabledAppsMap = (db.meta && db.meta.enabledApps && typeof db.meta.enabledApps === 'object')
        ? db.meta.enabledApps
        : {};
      const appsSummary = Object.keys({ ...KNOWN_APPS, ...db.apps }).map(appId => {
        const bucket = db.apps[appId] || { items: [], deletedMap: {}, lastSyncedAt: 0 };
        const known = KNOWN_APPS[appId] || {
          id: appId,
          name: appId.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
          icon: '📦',
          description: 'Custom Simple Series application dataset.'
        };
        const items = Array.isArray(bucket.items) ? bucket.items : [];
        return {
          appId,
          name: known.name,
          icon: known.icon,
          description: known.description,
          enabled: enabledAppsMap[appId] !== false,
          totalItems: items.length,
          completedItems: items.filter(i => i.completed).length,
          pendingItems: items.filter(i => !i.completed).length,
          tombstonesCount: Object.keys(bucket.deletedMap || {}).length,
          lastSyncedAt: bucket.lastSyncedAt || 0,
          updatedBy: bucket.updatedBy || ''
        };
      });

      let dbFileSize = 0;
      try {
        if (fs.existsSync(DB_FILE)) {
          dbFileSize = fs.statSync(DB_FILE).size;
        }
      } catch (e) {}

      pruneAuthFailures();
      let activeLockedIps = 0;
      for (const rec of authFailureMap.values()) {
        if (rec.lockedUntil && rec.lockedUntil > Date.now()) activeLockedIps++;
      }

      sendJson(res, 200, {
        ok: true,
        serverName: db.meta.serverName,
        version: '1.2.0',
        uptimeSeconds: Math.floor((Date.now() - SERVER_START_TIME) / 1000),
        totalSyncCount: db.meta.totalSyncCount || 0,
        dataDir: DATA_DIR,
        dbFileSizeBytes: dbFileSize,
        security: {
          usingDefaultKey: db.meta.syncKey === 'simple-core-key',
          tlsEnabled: IS_TLS_ENABLED,
          rateLimitMaxAttempts: MAX_AUTH_FAILURES,
          lockoutMinutes: Math.round(AUTH_LOCKOUT_MS / 60000),
          activeLockedIps,
          totalBlockedAttacks: db.meta.blockedAttackCount || 0
        },
        apps: appsSummary,
        enabledApps: enabledAppsMap,
        devices: Object.values(db.devices).sort((a, b) => (b.lastSyncAt || 0) - (a.lastSyncAt || 0)),
        syncLogs: db.syncLogs.slice(0, 50)
      });
      return;
    }

    // 3. Universal Sync Endpoint: POST /api/v1/sync or POST /api/v1/sync/:appId
    if ((pathname === '/api/v1/sync' || pathname.startsWith('/api/v1/sync/')) && req.method === 'POST') {
      const pathParts = pathname.split('/').filter(Boolean); // ['api', 'v1', 'sync', ':appId?']
      const appId = pathParts[3] || body.appId || 'shopping-list';
      const clientMeta = getClientMeta(req, body);
      const result = performSmartMerge(appId, body, clientMeta);
      sendJson(res, 200, result);
      return;
    }

    // 4. App Data Direct Get / Replace: /api/v1/apps/:appId
    if (pathname.startsWith('/api/v1/apps/')) {
      const pathParts = pathname.split('/').filter(Boolean); // ['api', 'v1', 'apps', ':appId']
      const appId = pathParts[3] || 'shopping-list';
      const bucket = ensureAppBucket(appId);

      if (req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          appId: bucket.appId,
          items: bucket.items,
          deletedMap: bucket.deletedMap,
          settings: bucket.settings,
          settingsUpdatedAt: bucket.settingsUpdatedAt,
          lastSyncedAt: bucket.lastSyncedAt,
          updatedBy: bucket.updatedBy
        });
        return;
      }

      if (req.method === 'PUT') {
        const now = Date.now();
        if (Array.isArray(body.items)) {
          bucket.items = body.items.map(i => sanitizeItem(i, appId)).filter(Boolean);
        }
        if (body.deletedMap && typeof body.deletedMap === 'object') {
          bucket.deletedMap = body.deletedMap;
        }
        if (body.settings && typeof body.settings === 'object') {
          bucket.settings = body.settings;
          bucket.settingsUpdatedAt = now;
        }
        bucket.lastSyncedAt = now;
        bucket.updatedBy = body.deviceName || 'Web Dashboard Import';
        addSyncLog(appId, bucket.updatedBy, `Replaced dataset (${bucket.items.length} items)`, bucket.items.length);
        saveDatabase(true);

        sendJson(res, 200, {
          ok: true,
          appId: bucket.appId,
          items: bucket.items,
          deletedMap: bucket.deletedMap,
          settings: bucket.settings,
          lastSyncedAt: bucket.lastSyncedAt
        });
        return;
      }
    }

    // 5. Shopping List Granular CRUD Endpoints (for Web Dashboard, Shortcuts, Home Assistant, etc.)
    if (pathname === '/api/v1/shopping-list/items') {
      const bucket = ensureAppBucket('shopping-list');

      if (req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          items: bucket.items,
          deletedMap: bucket.deletedMap,
          lastSyncedAt: bucket.lastSyncedAt
        });
        return;
      }

      if (req.method === 'POST') {
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) {
          sendJson(res, 400, { ok: false, error: 'Item text is required' });
          return;
        }
        const now = Date.now();
        const newItem = {
          id: body.id || ('item_' + now + '_' + Math.random().toString(36).substring(2, 7)),
          text,
          completed: Boolean(body.completed),
          createdAt: now,
          updatedAt: now
        };
        bucket.items.unshift(newItem);
        bucket.lastSyncedAt = now;
        bucket.updatedBy = body.deviceName || 'Simple Core Dashboard';
        addSyncLog('shopping-list', bucket.updatedBy, `Added "${text}"`, bucket.items.length);
        saveDatabase(false);

        sendJson(res, 201, { ok: true, item: newItem, items: bucket.items });
        return;
      }
    }

    if (pathname.startsWith('/api/v1/shopping-list/items/')) {
      const itemId = decodeURIComponent(pathname.slice('/api/v1/shopping-list/items/'.length));
      const bucket = ensureAppBucket('shopping-list');
      const now = Date.now();

      if (req.method === 'PATCH' || req.method === 'PUT') {
        const item = bucket.items.find(i => i.id === itemId);
        if (!item) {
          sendJson(res, 404, { ok: false, error: 'Shopping list item not found' });
          return;
        }
        if (typeof body.text === 'string' && body.text.trim()) {
          item.text = body.text.trim();
        }
        if (typeof body.completed === 'boolean') {
          item.completed = body.completed;
        }
        item.updatedAt = now;
        bucket.lastSyncedAt = now;
        bucket.updatedBy = body.deviceName || 'Simple Core Dashboard';
        addSyncLog('shopping-list', bucket.updatedBy, `Updated "${item.text}" (${item.completed ? 'crossed' : 'active'})`, bucket.items.length);
        saveDatabase(false);

        sendJson(res, 200, { ok: true, item, items: bucket.items });
        return;
      }

      if (req.method === 'DELETE') {
        const idx = bucket.items.findIndex(i => i.id === itemId);
        const removedText = idx !== -1 ? bucket.items[idx].text : itemId;
        if (idx !== -1) {
          bucket.items.splice(idx, 1);
        }
        // Record deletion tombstone so synced mobile devices also delete it!
        bucket.deletedMap[itemId] = now;
        bucket.lastSyncedAt = now;
        bucket.updatedBy = body.deviceName || 'Simple Core Dashboard';
        addSyncLog('shopping-list', bucket.updatedBy, `Deleted "${removedText}"`, bucket.items.length);
        saveDatabase(false);

        sendJson(res, 200, { ok: true, deletedId: itemId, items: bucket.items, deletedMap: bucket.deletedMap });
        return;
      }
    }

    // 6. Shopping List Bulk Actions (clear-completed, uncheck-all, clear-all)
    if (pathname === '/api/v1/shopping-list/actions' && req.method === 'POST') {
      const bucket = ensureAppBucket('shopping-list');
      const action = body.action;
      const now = Date.now();

      if (action === 'clear-completed') {
        const completed = bucket.items.filter(i => i.completed);
        for (const item of completed) {
          bucket.deletedMap[item.id] = now;
        }
        bucket.items = bucket.items.filter(i => !i.completed);
        bucket.lastSyncedAt = now;
        addSyncLog('shopping-list', 'Simple Core Dashboard', `Cleared ${completed.length} crossed-off items`, bucket.items.length);
        saveDatabase(false);
        sendJson(res, 200, { ok: true, clearedCount: completed.length, items: bucket.items, deletedMap: bucket.deletedMap });
        return;
      }

      if (action === 'uncheck-all') {
        let count = 0;
        for (const item of bucket.items) {
          if (item.completed) {
            item.completed = false;
            item.updatedAt = now;
            count++;
          }
        }
        bucket.lastSyncedAt = now;
        addSyncLog('shopping-list', 'Simple Core Dashboard', `Reset checks on ${count} items`, bucket.items.length);
        saveDatabase(false);
        sendJson(res, 200, { ok: true, resetCount: count, items: bucket.items });
        return;
      }

      if (action === 'clear-all') {
        const count = bucket.items.length;
        for (const item of bucket.items) {
          bucket.deletedMap[item.id] = now;
        }
        bucket.items = [];
        bucket.lastSyncedAt = now;
        addSyncLog('shopping-list', 'Simple Core Dashboard', `Cleared all ${count} items`, 0);
        saveDatabase(true);
        sendJson(res, 200, { ok: true, clearedCount: count, items: bucket.items, deletedMap: bucket.deletedMap });
        return;
      }

      sendJson(res, 400, { ok: false, error: 'Unknown action. Use clear-completed, uncheck-all, or clear-all.' });
      return;
    }

    // 6b. Budget Tracker Granular CRUD & Settings Endpoints
    if (pathname === '/api/v1/budget-tracker/data' && req.method === 'GET') {
      const bucket = ensureAppBucket('budget-tracker');
      sendJson(res, 200, {
        ok: true,
        items: bucket.items,
        deletedMap: bucket.deletedMap,
        settings: bucket.settings || {},
        settingsUpdatedAt: bucket.settingsUpdatedAt || 0,
        fxRates: getFxRatesState(),
        lastSyncedAt: bucket.lastSyncedAt || 0,
        updatedBy: bucket.updatedBy || ''
      });
      return;
    }

    if (pathname === '/api/v1/budget-tracker/items') {
      const bucket = ensureAppBucket('budget-tracker');

      if (req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          items: bucket.items,
          deletedMap: bucket.deletedMap,
          settings: bucket.settings || {},
          lastSyncedAt: bucket.lastSyncedAt
        });
        return;
      }

      if (req.method === 'POST') {
        const amount = parseFloat(String(body.amount || '0').replace(/,/g, '.'));
        if (!Number.isFinite(amount) || amount <= 0) {
          sendJson(res, 400, { ok: false, error: 'Valid positive amount is required' });
          return;
        }
        const now = Date.now();
        const ts = Number(body.createdAt) || now;
        const d = new Date(ts);
        const type = body.type === 'income' ? 'income' : 'expense';
        const category = String(body.category || (type === 'income' ? 'salary' : 'other')).trim();
        const description = typeof body.description === 'string' ? body.description.trim().slice(0, 200) : '';
        const monthKey = (typeof body.monthKey === 'string' && /^\d{4}-\d{2}$/.test(body.monthKey))
          ? body.monthKey
          : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

        const newItem = {
          id: body.id || ('exp_' + now + '_' + Math.random().toString(36).substring(2, 6)),
          type,
          amount: Math.round(amount * 100) / 100,
          category,
          createdAt: ts,
          updatedAt: now,
          monthKey
        };
        if (description) {
          newItem.description = description;
        }
        bucket.items.unshift(newItem);
        bucket.items.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
        bucket.lastSyncedAt = now;
        bucket.updatedBy = body.deviceName || 'Simple Core Dashboard';
        addSyncLog('budget-tracker', bucket.updatedBy, `Added ${type} (${category}: ${newItem.amount})`, bucket.items.length);
        saveDatabase(false);

        sendJson(res, 201, { ok: true, item: newItem, items: bucket.items });
        return;
      }
    }

    if (pathname.startsWith('/api/v1/budget-tracker/items/')) {
      const itemId = decodeURIComponent(pathname.slice('/api/v1/budget-tracker/items/'.length));
      const bucket = ensureAppBucket('budget-tracker');
      const now = Date.now();

      if (req.method === 'PATCH' || req.method === 'PUT') {
        const item = bucket.items.find(i => i.id === itemId);
        if (!item) {
          sendJson(res, 404, { ok: false, error: 'Budget entry not found' });
          return;
        }
        if (body.type === 'income' || body.type === 'expense') {
          item.type = body.type;
        }
        if (typeof body.category === 'string' && body.category.trim()) {
          item.category = body.category.trim();
        }
        if (typeof body.description === 'string') {
          const desc = body.description.trim().slice(0, 200);
          if (desc) {
            item.description = desc;
          } else {
            delete item.description;
          }
        }
        if (typeof body.amount !== 'undefined') {
          const amt = parseFloat(String(body.amount).replace(/,/g, '.'));
          if (Number.isFinite(amt) && amt > 0) {
            item.amount = Math.round(amt * 100) / 100;
          }
        }
        if (typeof body.createdAt === 'number' && body.createdAt > 0) {
          item.createdAt = body.createdAt;
          const d = new Date(item.createdAt);
          item.monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        }
        item.updatedAt = now;
        bucket.lastSyncedAt = now;
        bucket.updatedBy = body.deviceName || 'Simple Core Dashboard';
        addSyncLog('budget-tracker', bucket.updatedBy, `Updated ${item.category} (${item.amount})`, bucket.items.length);
        saveDatabase(false);

        sendJson(res, 200, { ok: true, item, items: bucket.items });
        return;
      }

      if (req.method === 'DELETE') {
        const idx = bucket.items.findIndex(i => i.id === itemId);
        const removed = idx !== -1 ? bucket.items[idx] : null;
        if (idx !== -1) {
          bucket.items.splice(idx, 1);
        }
        bucket.deletedMap[itemId] = now;
        bucket.lastSyncedAt = now;
        bucket.updatedBy = body.deviceName || 'Simple Core Dashboard';
        addSyncLog('budget-tracker', bucket.updatedBy, `Deleted ${removed ? `${removed.category} (${removed.amount})` : itemId}`, bucket.items.length);
        saveDatabase(false);

        sendJson(res, 200, { ok: true, deletedId: itemId, items: bucket.items, deletedMap: bucket.deletedMap });
        return;
      }
    }

    if (pathname === '/api/v1/budget-tracker/settings' && req.method === 'POST') {
      const bucket = ensureAppBucket('budget-tracker');
      const now = Date.now();
      if (!bucket.settings || typeof bucket.settings !== 'object') {
        bucket.settings = {};
      }
      if (typeof body.monthlyBudget !== 'undefined') {
        const b = parseFloat(body.monthlyBudget);
        if (Number.isFinite(b) && b >= 0) bucket.settings.monthlyBudget = Math.round(b * 100) / 100;
      }
      if (typeof body.currency === 'string' && body.currency.trim()) {
        bucket.settings.currency = body.currency.trim();
      }
      if (Array.isArray(body.savingsAccounts)) {
        bucket.settings.savingsAccounts = sanitizeSavingsAccounts(
          body.savingsAccounts,
          currencyToCode(bucket.settings.currency || '$')
        );
      }
      if (Array.isArray(bucket.settings.savingsAccounts) && bucket.settings.savingsAccounts.length > 0) {
        recalculateBaseSavings(bucket.settings, getFxRatesState());
      } else if (typeof body.currentSavings !== 'undefined') {
        const s = parseFloat(body.currentSavings);
        if (Number.isFinite(s)) bucket.settings.currentSavings = Math.round(s * 100) / 100;
      }
      if (body.monthlyBudgetsByMonth && typeof body.monthlyBudgetsByMonth === 'object') {
        bucket.settings.monthlyBudgetsByMonth = {
          ...(bucket.settings.monthlyBudgetsByMonth || {}),
          ...body.monthlyBudgetsByMonth
        };
      }
      bucket.settingsUpdatedAt = now;
      bucket.lastSyncedAt = now;
      bucket.updatedBy = 'Simple Core Dashboard';
      addSyncLog('budget-tracker', 'Simple Core Dashboard', 'Updated budget & savings settings', bucket.items.length);
      saveDatabase(false);
      sendJson(res, 200, {
        ok: true,
        settings: bucket.settings,
        settingsUpdatedAt: bucket.settingsUpdatedAt,
        fxRates: getFxRatesState()
      });
      return;
    }

    // 6c. FX Rate Conversion Endpoints (Daily Automatic + On-Demand Refresh)
    if (pathname === '/api/v1/fx-rates' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        fxRates: getFxRatesState()
      });
      return;
    }

    if (pathname === '/api/v1/fx-rates/refresh' && req.method === 'POST') {
      const fx = await fetchDailyFxRates(true);
      const budgetBucket = ensureAppBucket('budget-tracker');
      sendJson(res, 200, {
        ok: true,
        fxRates: fx,
        budgetSettings: budgetBucket.settings || {}
      });
      return;
    }

    // 7. Device Management (Remove a device from registry)
    if (pathname.startsWith('/api/v1/devices/') && req.method === 'DELETE') {
      const deviceId = decodeURIComponent(pathname.slice('/api/v1/devices/'.length));
      if (db.devices[deviceId]) {
        const name = db.devices[deviceId].deviceName;
        delete db.devices[deviceId];
        addSyncLog('system', 'Simple Core Dashboard', `Removed device "${name}"`, 0);
        saveDatabase(false);
      }
      sendJson(res, 200, { ok: true, devices: Object.values(db.devices) });
      return;
    }

    // 8. Server Settings & Sync Key Rotation
    if (pathname === '/api/v1/settings' && req.method === 'POST') {
      if (typeof body.serverName === 'string' && body.serverName.trim()) {
        db.meta.serverName = body.serverName.trim();
      }
      if (typeof body.newSyncKey === 'string') {
        const cleanedKey = body.newSyncKey.trim();
        if (cleanedKey.length < 4) {
          sendJson(res, 400, { ok: false, error: 'Sync Key must be at least 4 characters long' });
          return;
        }
        db.meta.syncKey = cleanedKey;
        addSyncLog('system', 'Simple Core Dashboard', 'Updated server configuration / Sync Key', 0);
      }
      if (body.enabledApps && typeof body.enabledApps === 'object') {
        if (!db.meta.enabledApps || typeof db.meta.enabledApps !== 'object') {
          db.meta.enabledApps = {};
        }
        for (const [appId, val] of Object.entries(body.enabledApps)) {
          if (typeof appId === 'string' && appId.trim()) {
            db.meta.enabledApps[appId.trim()] = Boolean(val);
          }
        }
        addSyncLog('system', 'Simple Core Dashboard', 'Updated enabled Simple Series applications', 0);
      }
      saveDatabase(true);
      sendJson(res, 200, {
        ok: true,
        serverName: db.meta.serverName,
        syncKey: db.meta.syncKey,
        enabledApps: db.meta.enabledApps || {}
      });
      return;
    }

    // 9. Full Server Backup & Restore
    if (pathname === '/api/v1/backup' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        backupType: 'simple-core-full-snapshot',
        exportedAt: new Date().toISOString(),
        data: db
      });
      return;
    }

    if (pathname === '/api/v1/restore' && req.method === 'POST') {
      // Accepts either a full Simple Core snapshot OR a Simple Shopping List backup JSON
      if (body.backupType === 'simple-core-full-snapshot' && body.data && body.data.apps) {
        const currentKey = db.meta.syncKey;
        db = body.data;
        if (!db.meta) db.meta = {};
        // Preserve current syncKey unless explicitly told to overwrite
        if (!body.overwriteSyncKey) {
          db.meta.syncKey = currentKey;
        }
        addSyncLog('system', 'Simple Core Dashboard', 'Restored full Simple Core snapshot', 0);
        saveDatabase(true);
        sendJson(res, 200, { ok: true, mode: 'full-snapshot', message: 'Full Simple Core database restored' });
        return;
      }

      // Check if it's a Simple Shopping List or Simple Budget Tracker export JSON ({ items: [...] } or [...])
      const rawItems = Array.isArray(body) ? body : (Array.isArray(body.items) ? body.items : null);
      if (rawItems) {
        const isBudgetBackup =
          body.appId === 'budget-tracker' ||
          body.app === 'Simple Budget Tracker' ||
          (rawItems.length > 0 && typeof rawItems[0].amount !== 'undefined' && typeof rawItems[0].category === 'string');
        const targetApp = body.appId || (isBudgetBackup ? 'budget-tracker' : 'shopping-list');
        const result = performSmartMerge(targetApp, {
          items: rawItems,
          deletedMap: body.deletedMap || {},
          settings: body.settings || {}
        }, {
          deviceName: 'JSON Backup Import',
          ip: 'local'
        });
        saveDatabase(true);
        sendJson(res, 200, {
          ok: true,
          mode: 'app-import',
          appId: targetApp,
          importedCount: result.items.length,
          items: result.items
        });
        return;
      }

      sendJson(res, 400, { ok: false, error: 'Unrecognized backup JSON format' });
      return;
    }

    // Unknown API endpoint
    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { ok: false, error: `API endpoint not found: ${req.method} ${pathname}` });
      return;
    }

    // Serve Web Admin Dashboard static files
    serveStaticFile(req, res, pathname);
  } catch (err) {
    console.error('[Simple Core] Internal error:', err);
    sendJson(res, 500, { ok: false, error: 'Internal server error' });
  }
}

// --- Bootstrap Server ---
loadDatabase();
startFxRateScheduler();

const server = IS_TLS_ENABLED
  ? https.createServer({
      cert: fs.readFileSync(TLS_CERT_FILE),
      key: fs.readFileSync(TLS_KEY_FILE)
    }, handleRequest)
  : http.createServer(handleRequest);

// Mitigate Slowloris / hanging socket attacks
server.headersTimeout = 15000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;

const proto = IS_TLS_ENABLED ? 'https' : 'http';
server.listen(PORT, HOST, () => {
  console.log('==================================================================');
  console.log(` 🟢 Simple Core (v1.2.0) — Hardened Self-Hosted Sync Hub is running!`);
  console.log(` 🌐 Web Dashboard : ${proto}://localhost:${PORT}`);
  console.log(` 🔗 Sync Endpoint : ${proto}://localhost:${PORT}/api/v1/sync/shopping-list`);
  console.log(` 🛡️ Security      : Brute-force lockout (${MAX_AUTH_FAILURES} tries -> ${Math.round(AUTH_LOCKOUT_MS / 60000)}m block) + SHA-256 timing-safe auth`);
  if (db.meta.syncKey === 'simple-core-key') {
    console.log(` ⚠️ WARNING       : Using default SYNC_KEY ("simple-core-key"). Please change it in Settings!`);
  }
  console.log(` 💾 Data Folder   : ${DATA_DIR}`);
  console.log('==================================================================');
});
