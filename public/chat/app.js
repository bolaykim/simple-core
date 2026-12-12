/**
 * Simple Chat — Common Room Chat Application
 * Part of the Simple Series, powered by Simple Core (/api/v1/sync/simple-chat & /api/v1/apps/simple-chat).
 * Zero external dependencies.
 */

(function () {
  'use strict';

  const APP_ID = 'simple-chat';
  const POLL_INTERVAL_VISIBLE_MS = 1800;
  const POLL_INTERVAL_HIDDEN_MS = 6000;
  const QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥'];

  const STORAGE_KEYS = {
    CONFIG: 'simple_chat_config_v1',
    SETTINGS: 'simple_chat_settings_v1',
    DEVICE_ID: 'simple_chat_device_id_v1',
    CACHE: 'simple_chat_cache_v1'
  };

  const AVATAR_PALETTE = [
    '#10b981', '#0ea5e9', '#6366f1', '#8b5cf6',
    '#ec4899', '#f43f5e', '#f59e0b', '#14b8a6',
    '#3b82f6', '#d946ef'
  ];

  // --- Application State ---
  const defaultOrigin = (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol) && window.location.pathname.startsWith('/chat'))
    ? window.location.origin
    : 'http://localhost:3080';

  let config = {
    serverUrl: defaultOrigin,
    syncKey: 'simple-core-key',
    serverName: 'Simple Core',
    nickname: ''
  };

  let settings = {
    theme: 'system'
  };

  let deviceId = '';
  let inRoom = false;
  let messages = []; // Sorted ascending by createdAt
  let deletedMap = {}; // id -> deletion timestamp
  let pendingIds = new Set(); // Local messages not yet confirmed by Simple Core
  let replyTarget = null; // { id, sender, text }
  let isSyncing = false;
  let isPolling = false;
  let pollTimer = null;
  let lastSyncedAt = 0;
  let lastRenderedSignature = '';
  let unreadWhileScrolledUp = 0;
  let broadcastChannel = null;
  let toastTimer = null;

  // --- DOM Elements ---
  const entryScreen = document.getElementById('entry-screen');
  const chatScreen = document.getElementById('chat-screen');

  // Entry screen
  const joinForm = document.getElementById('join-form');
  const nicknameInput = document.getElementById('nickname-input');
  const entryAvatarPreview = document.getElementById('entry-avatar-preview');
  const entryServerDot = document.getElementById('entry-server-dot');
  const entryServerLabel = document.getElementById('entry-server-label');
  const entryServerSummary = document.getElementById('entry-server-summary');
  const btnToggleServerConfig = document.getElementById('btn-toggle-server-config');
  const entryServerFields = document.getElementById('entry-server-fields');
  const entryServerUrl = document.getElementById('entry-server-url');
  const entrySyncKey = document.getElementById('entry-sync-key');
  const btnTestConnection = document.getElementById('btn-test-connection');
  const entryTestStatus = document.getElementById('entry-test-status');
  const entryError = document.getElementById('entry-error');
  const btnJoinRoom = document.getElementById('btn-join-room');

  // Chat header
  const connectionDot = document.getElementById('connection-dot');
  const connectionText = document.getElementById('connection-text');
  const headerSubtitle = document.getElementById('header-subtitle');
  const btnParticipants = document.getElementById('btn-participants');
  const participantsCount = document.getElementById('participants-count');
  const btnNicknameChip = document.getElementById('btn-nickname-chip');
  const headerUserAvatar = document.getElementById('header-user-avatar');
  const headerUserName = document.getElementById('header-user-name');
  const btnThemeToggle = document.getElementById('btn-theme-toggle');
  const iconSun = document.getElementById('icon-sun');
  const iconMoon = document.getElementById('icon-moon');
  const btnOpenSettings = document.getElementById('btn-open-settings');

  // Feed & composer
  const messagesList = document.getElementById('messages-list');
  const btnScrollBottom = document.getElementById('btn-scroll-bottom');
  const scrollBottomLabel = document.getElementById('scroll-bottom-label');
  const replyBanner = document.getElementById('reply-banner');
  const replyBannerSender = document.getElementById('reply-banner-sender');
  const replyBannerText = document.getElementById('reply-banner-text');
  const btnCancelReply = document.getElementById('btn-cancel-reply');
  const emojiPopover = document.getElementById('emoji-popover');
  const btnEmojiPicker = document.getElementById('btn-emoji-picker');
  const messageForm = document.getElementById('message-form');
  const messageInput = document.getElementById('message-input');
  const btnSendMessage = document.getElementById('btn-send-message');

  // Modals
  const participantsModal = document.getElementById('participants-modal');
  const participantsListEl = document.getElementById('participants-list');
  const nicknameModal = document.getElementById('nickname-modal');
  const changeNicknameForm = document.getElementById('change-nickname-form');
  const newNicknameInput = document.getElementById('new-nickname-input');
  const settingsModal = document.getElementById('settings-modal');
  const settingsServerForm = document.getElementById('settings-server-form');
  const settingsServerUrl = document.getElementById('settings-server-url');
  const settingsSyncKey = document.getElementById('settings-sync-key');
  const settingsThemeSelect = document.getElementById('settings-theme-select');
  const btnCopyInvite = document.getElementById('btn-copy-invite');
  const btnSyncNow = document.getElementById('btn-sync-now');
  const btnExportChat = document.getElementById('btn-export-chat');
  const btnLeaveRoom = document.getElementById('btn-leave-room');
  const settingsSyncMeta = document.getElementById('settings-sync-meta');
  const toastEl = document.getElementById('toast');

  // ==========================================================================
  // Utilities
  // ==========================================================================

  function getOrCreateDeviceId() {
    if (deviceId) return deviceId;
    try {
      let stored = localStorage.getItem(STORAGE_KEYS.DEVICE_ID);
      if (!stored) {
        stored = 'chat_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
        localStorage.setItem(STORAGE_KEYS.DEVICE_ID, stored);
      }
      deviceId = stored;
    } catch (e) {
      deviceId = 'chat_' + Math.random().toString(36).substring(2, 10);
    }
    return deviceId;
  }

  function hashString(str) {
    let hash = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      hash = ((hash << 5) - hash) + s.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash);
  }

  function getNicknameColor(name) {
    if (!name || !name.trim()) return '#10b981';
    return AVATAR_PALETTE[hashString(name.trim().toLowerCase()) % AVATAR_PALETTE.length];
  }

  function getInitials(name) {
    const clean = String(name || '').trim();
    if (!clean) return '?';
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatTime(ts) {
    const d = new Date(Number(ts) || Date.now());
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function formatDateLabel(ts) {
    const d = new Date(Number(ts) || Date.now());
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((startOfToday - startOfMsg) / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function parsePairText(raw) {
    const str = String(raw || '').trim();
    if (!str) return null;
    if (str.startsWith('{') && str.endsWith('}')) {
      try {
        const obj = JSON.parse(str);
        if (obj && obj.url) {
          return { url: String(obj.url).trim(), key: obj.key || '', name: obj.name || '' };
        }
      } catch (e) {}
    }
    if (/^(simplechat|simpleshoppinglist|simplecore):\/\/pair/i.test(str)) {
      try {
        const qIdx = str.indexOf('?');
        if (qIdx !== -1) {
          const params = new URLSearchParams(str.slice(qIdx + 1));
          return {
            url: params.get('url') || params.get('server') || '',
            key: params.get('key') || '',
            name: params.get('name') || ''
          };
        }
      } catch (e) {}
    }
    if (/\/pair[#?]/i.test(str) || /[?&](server|url)=/i.test(str)) {
      try {
        const u = new URL(str);
        const params = new URLSearchParams(u.hash ? u.hash.slice(1) : u.search);
        const urlVal = params.get('url') || params.get('server') || u.origin;
        return {
          url: urlVal,
          key: params.get('key') || '',
          name: params.get('name') || ''
        };
      } catch (e) {}
    }
    return null;
  }

  function normalizeServerUrl(raw) {
    let url = String(raw || '').trim();
    if (!url) return '';
    const pair = parsePairText(url);
    if (pair && pair.url) {
      url = pair.url;
    }
    if (!/^https?:\/\//i.test(url)) {
      url = 'http://' + url;
    }
    return url.replace(/\/(api\/v1|pair).*$/i, '').replace(/\/+$/, '');
  }

  function showToast(msg, durationMs = 2600) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add('hidden');
    }, durationMs);
  }

  // ==========================================================================
  // Persistence & Theme
  // ==========================================================================

  function loadLocalState() {
    getOrCreateDeviceId();

    try {
      const savedCfg = localStorage.getItem(STORAGE_KEYS.CONFIG);
      if (savedCfg) {
        const parsed = JSON.parse(savedCfg);
        if (parsed && typeof parsed === 'object') {
          config = { ...config, ...parsed };
        }
      }
    } catch (e) {}

    // Support invite link params: ?server=http://...&key=...
    try {
      const params = new URLSearchParams(window.location.search);
      const urlServer = params.get('server') || params.get('url');
      const urlKey = params.get('key');
      if (urlServer) {
        config.serverUrl = normalizeServerUrl(urlServer);
      }
      if (urlKey) {
        config.syncKey = urlKey.trim();
      }
    } catch (e) {}

    try {
      const savedSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (savedSettings) {
        const parsed = JSON.parse(savedSettings);
        if (parsed && typeof parsed === 'object') {
          settings = { ...settings, ...parsed };
        }
      }
    } catch (e) {}

    try {
      const savedCache = localStorage.getItem(STORAGE_KEYS.CACHE);
      if (savedCache) {
        const parsed = JSON.parse(savedCache);
        if (Array.isArray(parsed.items)) messages = sortMessagesAsc(parsed.items);
        if (parsed.deletedMap && typeof parsed.deletedMap === 'object') deletedMap = parsed.deletedMap;
      }
    } catch (e) {}
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(config));
    } catch (e) {}
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch (e) {}
  }

  function saveCache() {
    try {
      localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify({
        items: messages.slice(-500),
        deletedMap
      }));
    } catch (e) {}
  }

  function applyTheme() {
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
    if (settings.theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else if (settings.theme === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }

    const meta = document.getElementById('theme-color-meta');
    if (meta) meta.setAttribute('content', isDark ? '#0f1115' : '#ffffff');

    if (iconSun && iconMoon) {
      iconSun.classList.toggle('hidden', !isDark);
      iconMoon.classList.toggle('hidden', isDark);
    }
    if (settingsThemeSelect) {
      settingsThemeSelect.value = settings.theme;
    }
  }

  // ==========================================================================
  // Simple Core API Client
  // ==========================================================================

  async function coreFetch(path, options = {}) {
    const baseUrl = normalizeServerUrl(config.serverUrl);
    if (!baseUrl) {
      throw new Error('Simple Core Server URL is not configured.');
    }

    const headers = {
      'Accept': 'application/json',
      ...(options.headers || {})
    };

    if (options.auth !== false && config.syncKey) {
      headers['X-Sync-Key'] = config.syncKey;
    }
    if (options.method === 'POST' || options.method === 'PUT') {
      headers['Content-Type'] = 'application/json';
    }
    headers['X-Device-Id'] = getOrCreateDeviceId();
    if (config.nickname) {
      headers['X-Device-Name'] = `Simple Chat (${config.nickname})`;
    }

    const fullUrl = `${baseUrl}${path}`;
    const bodyStr = options.body ? JSON.stringify(options.body) : '';

    // 1. Use Native Android HTTP bridge when running inside the Simple Chat APK
    //    (bypasses HTTPS->HTTP mixed-content / private-network blocks on LAN TrueNAS IPs)
    const nativeBridge = window.SimpleChatNative || window.AndroidAuth;
    if (nativeBridge && typeof nativeBridge.httpRequest === 'function') {
      const rawResp = nativeBridge.httpRequest(
        options.method || 'GET',
        fullUrl,
        JSON.stringify(headers),
        bodyStr
      );
      let parsedResp = null;
      try {
        parsedResp = JSON.parse(rawResp);
      } catch (e) {
        throw new Error('Invalid response from native HTTP bridge.');
      }
      if (!parsedResp.ok) {
        let errMsg = parsedResp.error || `Server error (${parsedResp.status || 0})`;
        if (parsedResp.body) {
          try {
            const errJson = JSON.parse(parsedResp.body);
            if (errJson && errJson.error) errMsg = errJson.error;
          } catch (e) {}
        }
        const err = new Error(errMsg);
        err.status = parsedResp.status || 0;
        throw err;
      }
      try {
        return parsedResp.body ? JSON.parse(parsedResp.body) : { ok: true };
      } catch (e) {
        return { ok: true };
      }
    }

    // 2. Standard browser fetch
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    try {
      const resp = await fetch(fullUrl, {
        method: options.method || 'GET',
        headers,
        body: options.body ? bodyStr : undefined,
        signal: controller.signal
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const msg = data.error || `Server error (${resp.status})`;
        const err = new Error(msg);
        err.status = resp.status;
        throw err;
      }
      return data;
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new Error('Connection timed out. Is Simple Core running?');
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function checkServerHealth(customUrl = null) {
    const prevUrl = config.serverUrl;
    if (customUrl) config.serverUrl = normalizeServerUrl(customUrl);
    try {
      const health = await coreFetch('/api/v1/health', { auth: false });
      return health;
    } finally {
      if (customUrl) config.serverUrl = prevUrl;
    }
  }

  function sortMessagesAsc(list) {
    return [...list].sort((a, b) => {
      const diff = (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
      if (diff !== 0) return diff;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
  }

  function mergeRemoteBucket(remoteItems, remoteDeletedMap) {
    // Merge tombstones
    const mergedDeleted = { ...deletedMap };
    if (remoteDeletedMap && typeof remoteDeletedMap === 'object') {
      for (const [id, ts] of Object.entries(remoteDeletedMap)) {
        const num = Number(ts) || 0;
        if (num > (Number(mergedDeleted[id]) || 0)) {
          mergedDeleted[id] = num;
        }
      }
    }

    const localMap = new Map(messages.map(m => [m.id, m]));
    const remoteMap = new Map((Array.isArray(remoteItems) ? remoteItems : []).map(m => [m.id, m]));
    const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);

    const merged = [];
    let newIncomingCount = 0;

    for (const id of allIds) {
      const delTs = Number(mergedDeleted[id]) || 0;
      const localItem = localMap.get(id);
      const remoteItem = remoteMap.get(id);

      let chosen = null;
      if (localItem && remoteItem) {
        chosen = (Number(remoteItem.updatedAt) || 0) >= (Number(localItem.updatedAt) || 0)
          ? remoteItem
          : localItem;
      } else if (remoteItem) {
        chosen = remoteItem;
        if (delTs <= (Number(remoteItem.updatedAt) || 0) && remoteItem.senderId !== deviceId) {
          newIncomingCount++;
        }
      } else if (localItem) {
        // Keep local item only if it is still pending upload; otherwise remote deleted/pruned it
        if (pendingIds.has(id)) {
          chosen = localItem;
        }
      }

      if (chosen && delTs <= (Number(chosen.updatedAt) || Number(chosen.createdAt) || 0)) {
        merged.push(chosen);
      }
    }

    deletedMap = mergedDeleted;
    messages = sortMessagesAsc(merged);
    saveCache();
    return newIncomingCount;
  }

  async function syncWithSimpleCore(reason = 'sync') {
    if (isSyncing) return false;
    isSyncing = true;
    setConnectionStatus('syncing', 'Syncing...');

    try {
      const payload = {
        appId: APP_ID,
        deviceId: getOrCreateDeviceId(),
        deviceName: `Simple Chat (${config.nickname || 'Guest'})`,
        items: messages,
        deletedMap
      };

      const res = await coreFetch(`/api/v1/sync/${APP_ID}`, {
        method: 'POST',
        body: payload
      });

      pendingIds.clear();
      if (res.serverName) {
        config.serverName = res.serverName;
        saveConfig();
      }

      const incomingCount = mergeRemoteBucket(res.items || [], res.deletedMap || {});
      lastSyncedAt = res.lastSyncedAt || Date.now();
      setConnectionStatus('online', 'Connected');
      updateHeaderMeta();
      renderMessages({ forceScroll: reason === 'join' || reason === 'send', newIncomingCount: incomingCount });
      notifyOtherTabs();
      return true;
    } catch (err) {
      console.warn('[Simple Chat] Sync failed:', err.message);
      setConnectionStatus('offline', err.status === 401 ? 'Invalid Key' : 'Offline');
      if (reason === 'join' || reason === 'manual') {
        throw err;
      }
      return false;
    } finally {
      isSyncing = false;
    }
  }

  async function pollSimpleCore() {
    if (!inRoom || isPolling || isSyncing) return;

    // If there are unsynced local messages, do a full POST merge instead of GET
    if (pendingIds.size > 0) {
      await syncWithSimpleCore('retry');
      return;
    }

    isPolling = true;
    try {
      const res = await coreFetch(`/api/v1/apps/${APP_ID}`, { method: 'GET' });
      const incomingCount = mergeRemoteBucket(res.items || [], res.deletedMap || {});
      lastSyncedAt = res.lastSyncedAt || lastSyncedAt;
      setConnectionStatus('online', 'Connected');
      renderMessages({ forceScroll: false, newIncomingCount: incomingCount });
    } catch (err) {
      setConnectionStatus('offline', err.status === 401 ? 'Invalid Key' : 'Reconnecting');
    } finally {
      isPolling = false;
    }
  }

  function startPolling() {
    stopPolling();
    const interval = document.hidden ? POLL_INTERVAL_HIDDEN_MS : POLL_INTERVAL_VISIBLE_MS;
    pollTimer = setInterval(pollSimpleCore, interval);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function setupBroadcastChannel() {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      broadcastChannel = new BroadcastChannel('simple_chat_room_v1');
      broadcastChannel.onmessage = (ev) => {
        if (ev.data && ev.data.type === 'refresh' && inRoom) {
          pollSimpleCore();
        }
      };
    } catch (e) {}
  }

  function notifyOtherTabs() {
    if (broadcastChannel) {
      try {
        broadcastChannel.postMessage({ type: 'refresh', ts: Date.now() });
      } catch (e) {}
    }
  }

  // ==========================================================================
  // Entry Screen Logic
  // ==========================================================================

  function updateEntryAvatar() {
    const name = nicknameInput.value.trim();
    entryAvatarPreview.textContent = getInitials(name);
    entryAvatarPreview.style.backgroundColor = getNicknameColor(name);
  }

  function updateEntryServerSummary() {
    const url = normalizeServerUrl(entryServerUrl.value || config.serverUrl) || 'http://localhost:3080';
    entryServerSummary.textContent = url;
  }

  async function probeEntryServer() {
    const url = normalizeServerUrl(entryServerUrl.value || config.serverUrl);
    entryServerDot.className = 'status-dot syncing';
    entryServerLabel.textContent = 'Checking Simple Core...';
    try {
      const health = await checkServerHealth(url);
      entryServerDot.className = 'status-dot online';
      entryServerLabel.textContent = health.serverName || 'Simple Core Online';
      config.serverName = health.serverName || config.serverName;
      return health;
    } catch (err) {
      entryServerDot.className = 'status-dot offline';
      entryServerLabel.textContent = 'Simple Core Unreachable';
      return null;
    }
  }

  function showEntryError(msg) {
    if (!msg) {
      entryError.classList.add('hidden');
      entryError.textContent = '';
      return;
    }
    entryError.textContent = msg;
    entryError.classList.remove('hidden');
  }

  async function handleJoinRoom(e) {
    e.preventDefault();
    showEntryError('');

    const nickname = nicknameInput.value.trim();
    if (!nickname) {
      showEntryError('Please choose a nickname to enter the room.');
      nicknameInput.focus();
      return;
    }

    const rawUrl = entryServerUrl.value.trim() || config.serverUrl;
    const pair = parsePairText(rawUrl);
    if (pair && pair.url) {
      entryServerUrl.value = normalizeServerUrl(pair.url);
      if (pair.key) entrySyncKey.value = pair.key;
    }

    const serverUrl = normalizeServerUrl(entryServerUrl.value.trim() || config.serverUrl);
    const syncKey = entrySyncKey.value.trim() || config.syncKey;

    if (!serverUrl) {
      showEntryError('Please enter your Simple Core Server URL.');
      entryServerFields.classList.remove('hidden');
      entryServerUrl.focus();
      return;
    }

    config.nickname = nickname;
    config.serverUrl = serverUrl;
    config.syncKey = syncKey;
    saveConfig();

    btnJoinRoom.disabled = true;
    btnJoinRoom.querySelector('span').textContent = 'Connecting...';

    try {
      // 1. Verify Simple Core is reachable
      const health = await checkServerHealth();
      if (health && health.serverName) {
        config.serverName = health.serverName;
        saveConfig();
      }

      // 2. Fetch existing room state & verify Sync Key
      const existing = await coreFetch(`/api/v1/apps/${APP_ID}`, { method: 'GET' });
      mergeRemoteBucket(existing.items || [], existing.deletedMap || {});

      // 3. Post a subtle join system event & sync
      const joinMsg = createMessageObject(`${nickname} joined the room`, 'system');
      messages.push(joinMsg);
      pendingIds.add(joinMsg.id);
      await syncWithSimpleCore('join');

      // 4. Transition into chat room
      enterChatScreen();
    } catch (err) {
      showEntryError(err.message || 'Could not connect to Simple Core. Check Server URL and Sync Key.');
      entryServerFields.classList.remove('hidden');
    } finally {
      btnJoinRoom.disabled = false;
      btnJoinRoom.querySelector('span').textContent = 'Enter Common Room';
    }
  }

  function enterChatScreen() {
    inRoom = true;
    entryScreen.classList.remove('active');
    chatScreen.classList.add('active');
    updateHeaderMeta();
    renderMessages({ forceScroll: true, newIncomingCount: 0 });
    startPolling();
    setTimeout(() => messageInput.focus(), 80);
  }

  function leaveChatRoom() {
    inRoom = false;
    stopPolling();
    closeModal('settings-modal');
    chatScreen.classList.remove('active');
    entryScreen.classList.add('active');
    nicknameInput.value = config.nickname || '';
    updateEntryAvatar();
    probeEntryServer();
    nicknameInput.focus();
  }

  // ==========================================================================
  // Messaging Actions
  // ==========================================================================

  function createMessageObject(text, kind = 'message') {
    const now = Date.now();
    const obj = {
      id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
      kind,
      sender: config.nickname,
      senderId: getOrCreateDeviceId(),
      color: getNicknameColor(config.nickname),
      text: String(text).trim(),
      reactions: {},
      createdAt: now,
      updatedAt: now
    };
    if (kind === 'message' && replyTarget) {
      obj.replyTo = {
        id: replyTarget.id,
        sender: replyTarget.sender,
        text: replyTarget.text.slice(0, 120)
      };
    }
    return obj;
  }

  async function handleSendMessage(e) {
    if (e) e.preventDefault();
    const text = messageInput.value.trim();
    if (!text) return;

    const msg = createMessageObject(text, 'message');
    messages.push(msg);
    pendingIds.add(msg.id);
    saveCache();

    messageInput.value = '';
    autoResizeTextarea();
    updateSendButtonState();
    clearReplyTarget();
    emojiPopover.classList.add('hidden');

    renderMessages({ forceScroll: true, newIncomingCount: 0 });

    await syncWithSimpleCore('send');
  }

  async function handleToggleReaction(msgId, emoji) {
    const msg = messages.find(m => m.id === msgId);
    if (!msg) return;

    if (!msg.reactions || typeof msg.reactions !== 'object') {
      msg.reactions = {};
    }
    const list = Array.isArray(msg.reactions[emoji]) ? [...msg.reactions[emoji]] : [];
    const idx = list.indexOf(deviceId);
    if (idx === -1) {
      list.push(deviceId);
    } else {
      list.splice(idx, 1);
    }

    if (list.length === 0) {
      delete msg.reactions[emoji];
    } else {
      msg.reactions[emoji] = list;
    }

    msg.updatedAt = Date.now();
    pendingIds.add(msg.id);
    saveCache();
    renderMessages({ forceScroll: false, newIncomingCount: 0 });
    await syncWithSimpleCore('reaction');
  }

  async function handleDeleteMessage(msgId) {
    const msg = messages.find(m => m.id === msgId);
    if (!msg || msg.senderId !== deviceId) return;

    const now = Date.now();
    deletedMap[msgId] = now;
    messages = messages.filter(m => m.id !== msgId);
    pendingIds.delete(msgId);
    saveCache();
    renderMessages({ forceScroll: false, newIncomingCount: 0 });
    showToast('Message deleted');
    await syncWithSimpleCore('delete');
  }

  function setReplyTarget(msg) {
    replyTarget = {
      id: msg.id,
      sender: msg.sender,
      text: msg.text
    };
    replyBannerSender.textContent = msg.sender;
    replyBannerText.textContent = msg.text;
    replyBanner.classList.remove('hidden');
    messageInput.focus();
  }

  function clearReplyTarget() {
    replyTarget = null;
    replyBanner.classList.add('hidden');
  }

  // ==========================================================================
  // Rendering
  // ==========================================================================

  function setConnectionStatus(state, label) {
    if (!connectionDot || !connectionText) return;
    connectionDot.className = `status-dot ${state}`;
    connectionText.textContent = label;
  }

  function updateHeaderMeta() {
    headerSubtitle.textContent = `${config.serverName || 'Simple Core'} · ${messages.filter(m => m.kind !== 'system').length} messages`;
    headerUserAvatar.textContent = getInitials(config.nickname);
    headerUserAvatar.style.backgroundColor = getNicknameColor(config.nickname);
    headerUserName.textContent = config.nickname;

    const participants = getParticipantsSummary();
    participantsCount.textContent = String(participants.length);

    if (settingsSyncMeta) {
      const syncedStr = lastSyncedAt ? `Last synced ${formatTime(lastSyncedAt)}` : 'Not synced yet';
      settingsSyncMeta.textContent = `Bucket: /api/v1/sync/${APP_ID} · ${syncedStr}`;
    }
  }

  function getParticipantsSummary() {
    const map = new Map();
    // Always include current user
    map.set(deviceId, {
      senderId: deviceId,
      name: config.nickname,
      color: getNicknameColor(config.nickname),
      lastSeen: Date.now(),
      count: 0,
      isMe: true
    });

    for (const msg of messages) {
      if (!msg.sender) continue;
      const key = msg.senderId || msg.sender;
      const existing = map.get(key) || {
        senderId: key,
        name: msg.sender,
        color: msg.color || getNicknameColor(msg.sender),
        lastSeen: 0,
        count: 0,
        isMe: key === deviceId
      };
      existing.name = msg.sender; // latest nickname
      existing.color = msg.color || getNicknameColor(msg.sender);
      existing.lastSeen = Math.max(existing.lastSeen, Number(msg.createdAt) || 0);
      if (msg.kind !== 'system') existing.count++;
      map.set(key, existing);
    }

    return Array.from(map.values()).sort((a, b) => b.lastSeen - a.lastSeen);
  }

  function isNearBottom() {
    const threshold = 90;
    return (messagesList.scrollHeight - messagesList.scrollTop - messagesList.clientHeight) < threshold;
  }

  function scrollToBottom(instant = false) {
    if (instant) {
      messagesList.style.scrollBehavior = 'auto';
      messagesList.scrollTop = messagesList.scrollHeight;
      messagesList.style.scrollBehavior = '';
    } else {
      messagesList.scrollTop = messagesList.scrollHeight;
    }
    unreadWhileScrolledUp = 0;
    btnScrollBottom.classList.add('hidden');
  }

  function buildRenderSignature() {
    return messages.map(m => {
      const rKey = m.reactions ? JSON.stringify(m.reactions) : '';
      const pKey = pendingIds.has(m.id) ? 'p' : 's';
      return `${m.id}:${m.updatedAt}:${pKey}:${rKey}`;
    }).join('|') + `::${config.nickname}`;
  }

  function renderMessages({ forceScroll = false, newIncomingCount = 0 } = {}) {
    updateHeaderMeta();

    const sig = buildRenderSignature();
    if (sig === lastRenderedSignature && !forceScroll) {
      return;
    }
    lastRenderedSignature = sig;

    const wasNearBottom = isNearBottom();

    if (messages.length === 0) {
      messagesList.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
            </svg>
          </div>
          <h2>Welcome to # Common Room</h2>
          <p>Say hello! Everyone connected to this Simple Core server can chat here together.</p>
        </div>
      `;
      return;
    }

    const fragment = document.createDocumentFragment();
    let lastDateLabel = '';
    let prevMsg = null;

    for (const msg of messages) {
      const dateLabel = formatDateLabel(msg.createdAt);
      if (dateLabel !== lastDateLabel) {
        const divider = document.createElement('div');
        divider.className = 'date-divider';
        divider.innerHTML = `<span>${escapeHtml(dateLabel)}</span>`;
        fragment.appendChild(divider);
        lastDateLabel = dateLabel;
        prevMsg = null;
      }

      if (msg.kind === 'system') {
        const sysEl = document.createElement('div');
        sysEl.className = 'system-event';
        sysEl.innerHTML = `<span>${escapeHtml(msg.text)} · ${escapeHtml(formatTime(msg.createdAt))}</span>`;
        fragment.appendChild(sysEl);
        prevMsg = null;
        continue;
      }

      const isOwn = msg.senderId === deviceId;
      const isGrouped = Boolean(
        prevMsg &&
        prevMsg.kind !== 'system' &&
        prevMsg.senderId === msg.senderId &&
        prevMsg.sender === msg.sender &&
        ((Number(msg.createdAt) || 0) - (Number(prevMsg.createdAt) || 0)) < 3 * 60 * 1000
      );

      const row = document.createElement('div');
      row.className = `msg-row ${isOwn ? 'own' : 'other'}${isGrouped ? ' grouped' : ''}`;
      row.dataset.id = msg.id;

      // Avatar slot (for other users only)
      if (!isOwn) {
        const avatarSlot = document.createElement('div');
        avatarSlot.className = 'msg-avatar-slot';
        if (!isGrouped) {
          const av = document.createElement('div');
          av.className = 'avatar-circle avatar-sm';
          av.style.backgroundColor = msg.color || getNicknameColor(msg.sender);
          av.textContent = getInitials(msg.sender);
          avatarSlot.appendChild(av);
        }
        row.appendChild(avatarSlot);
      }

      const col = document.createElement('div');
      col.className = 'msg-content-col';

      if (!isOwn && !isGrouped) {
        const senderEl = document.createElement('div');
        senderEl.className = 'msg-sender-name';
        senderEl.style.color = msg.color || getNicknameColor(msg.sender);
        senderEl.textContent = msg.sender;
        col.appendChild(senderEl);
      }

      const bubbleWrap = document.createElement('div');
      bubbleWrap.className = 'msg-bubble-wrap';

      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';

      if (msg.replyTo && msg.replyTo.text) {
        const quote = document.createElement('div');
        quote.className = 'msg-reply-quote';
        quote.innerHTML = `<strong>${escapeHtml(msg.replyTo.sender || 'Someone')}</strong>${escapeHtml(msg.replyTo.text)}`;
        bubble.appendChild(quote);
      }

      const textNode = document.createElement('div');
      textNode.textContent = msg.text;
      bubble.appendChild(textNode);

      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      const statusIcon = isOwn ? (pendingIds.has(msg.id) ? ' ⏳' : ' ✓') : '';
      meta.textContent = `${formatTime(msg.createdAt)}${statusIcon}`;
      bubble.appendChild(meta);

      bubbleWrap.appendChild(bubble);

      // Hover actions (Reply, Quick React, Delete own)
      const actions = document.createElement('div');
      actions.className = 'msg-actions';

      const replyBtn = document.createElement('button');
      replyBtn.type = 'button';
      replyBtn.className = 'msg-action-btn';
      replyBtn.title = 'Reply';
      replyBtn.innerHTML = '↩';
      replyBtn.addEventListener('click', () => setReplyTarget(msg));
      actions.appendChild(replyBtn);

      for (const emoji of QUICK_REACTIONS.slice(0, 2)) {
        const rBtn = document.createElement('button');
        rBtn.type = 'button';
        rBtn.className = 'msg-action-btn';
        rBtn.title = `React ${emoji}`;
        rBtn.textContent = emoji;
        rBtn.addEventListener('click', () => handleToggleReaction(msg.id, emoji));
        actions.appendChild(rBtn);
      }

      if (isOwn) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'msg-action-btn delete';
        delBtn.title = 'Delete message';
        delBtn.innerHTML = '✕';
        delBtn.addEventListener('click', () => handleDeleteMessage(msg.id));
        actions.appendChild(delBtn);
      }

      bubbleWrap.appendChild(actions);
      col.appendChild(bubbleWrap);

      // Reactions row
      if (msg.reactions && typeof msg.reactions === 'object') {
        const entries = Object.entries(msg.reactions).filter(([, arr]) => Array.isArray(arr) && arr.length > 0);
        if (entries.length > 0) {
          const reactRow = document.createElement('div');
          reactRow.className = 'msg-reactions';
          for (const [emoji, users] of entries) {
            const pill = document.createElement('button');
            pill.type = 'button';
            pill.className = `reaction-pill${users.includes(deviceId) ? ' active' : ''}`;
            pill.innerHTML = `<span>${escapeHtml(emoji)}</span><span>${users.length}</span>`;
            pill.addEventListener('click', () => handleToggleReaction(msg.id, emoji));
            reactRow.appendChild(pill);
          }
          col.appendChild(reactRow);
        }
      }

      row.appendChild(col);
      fragment.appendChild(row);
      prevMsg = msg;
    }

    messagesList.innerHTML = '';
    messagesList.appendChild(fragment);

    if (forceScroll || wasNearBottom) {
      scrollToBottom(forceScroll);
    } else if (newIncomingCount > 0) {
      unreadWhileScrolledUp += newIncomingCount;
      scrollBottomLabel.textContent = `${unreadWhileScrolledUp} new message${unreadWhileScrolledUp === 1 ? '' : 's'}`;
      btnScrollBottom.classList.remove('hidden');
    }
  }

  function renderParticipantsModal() {
    const list = getParticipantsSummary();
    participantsListEl.innerHTML = '';

    for (const p of list) {
      const li = document.createElement('li');
      li.className = 'participant-item';
      li.innerHTML = `
        <div class="participant-left">
          <div class="avatar-circle avatar-sm" style="background-color:${escapeHtml(p.color)}">${escapeHtml(getInitials(p.name))}</div>
          <span class="participant-name">${escapeHtml(p.name)}</span>
          ${p.isMe ? '<span class="participant-badge">You</span>' : ''}
        </div>
        <span class="participant-meta">${p.count} msg${p.count === 1 ? '' : 's'}</span>
      `;
      participantsListEl.appendChild(li);
    }
  }

  // ==========================================================================
  // Modals & UI Helpers
  // ==========================================================================

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function autoResizeTextarea() {
    messageInput.style.height = 'auto';
    messageInput.style.height = Math.min(messageInput.scrollHeight, 120) + 'px';
  }

  function updateSendButtonState() {
    btnSendMessage.disabled = messageInput.value.trim().length === 0;
  }

  // ==========================================================================
  // Event Listeners
  // ==========================================================================

  function bindEvents() {
    // Entry screen
    nicknameInput.addEventListener('input', updateEntryAvatar);

    btnToggleServerConfig.addEventListener('click', () => {
      const isHidden = entryServerFields.classList.toggle('hidden');
      btnToggleServerConfig.textContent = isHidden ? 'Configure' : 'Hide';
    });

    entryServerUrl.addEventListener('input', () => {
      const pair = parsePairText(entryServerUrl.value);
      if (pair && pair.url) {
        entryServerUrl.value = normalizeServerUrl(pair.url);
        if (pair.key) entrySyncKey.value = pair.key;
        showToast('Filled Simple Core server & key from pairing link');
      }
      updateEntryServerSummary();
    });

    btnTestConnection.addEventListener('click', async () => {
      entryTestStatus.className = 'test-status';
      entryTestStatus.textContent = 'Testing...';
      const url = normalizeServerUrl(entryServerUrl.value);
      const key = entrySyncKey.value.trim();
      const prevUrl = config.serverUrl;
      const prevKey = config.syncKey;
      config.serverUrl = url;
      config.syncKey = key;

      try {
        const health = await checkServerHealth();
        await coreFetch(`/api/v1/apps/${APP_ID}`, { method: 'GET' });
        entryTestStatus.className = 'test-status ok';
        entryTestStatus.textContent = `✓ Connected to ${health.serverName || 'Simple Core'}`;
        entryServerDot.className = 'status-dot online';
        entryServerLabel.textContent = health.serverName || 'Simple Core Online';
      } catch (err) {
        entryTestStatus.className = 'test-status err';
        entryTestStatus.textContent = `✕ ${err.message}`;
        entryServerDot.className = 'status-dot offline';
      } finally {
        config.serverUrl = prevUrl;
        config.syncKey = prevKey;
      }
    });

    joinForm.addEventListener('submit', handleJoinRoom);

    // Header actions
    btnParticipants.addEventListener('click', () => {
      renderParticipantsModal();
      openModal('participants-modal');
    });

    btnNicknameChip.addEventListener('click', () => {
      newNicknameInput.value = config.nickname;
      openModal('nickname-modal');
      setTimeout(() => newNicknameInput.select(), 40);
    });

    changeNicknameForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const next = newNicknameInput.value.trim();
      if (!next || next === config.nickname) {
        closeModal('nickname-modal');
        return;
      }
      const prev = config.nickname;
      config.nickname = next;
      saveConfig();
      closeModal('nickname-modal');
      updateHeaderMeta();

      const renameMsg = createMessageObject(`${prev} changed nickname to ${next}`, 'system');
      messages.push(renameMsg);
      pendingIds.add(renameMsg.id);
      renderMessages({ forceScroll: true, newIncomingCount: 0 });
      showToast(`Nickname updated to ${next}`);
      await syncWithSimpleCore('rename');
    });

    btnThemeToggle.addEventListener('click', () => {
      const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDarkNow = settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
      settings.theme = isDarkNow ? 'light' : 'dark';
      saveSettings();
      applyTheme();
    });

    btnOpenSettings.addEventListener('click', () => {
      settingsServerUrl.value = config.serverUrl;
      settingsSyncKey.value = config.syncKey;
      settingsThemeSelect.value = settings.theme;
      updateHeaderMeta();
      openModal('settings-modal');
    });

    // Settings actions
    settingsServerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nextUrl = normalizeServerUrl(settingsServerUrl.value);
      const nextKey = settingsSyncKey.value.trim();
      if (!nextUrl) {
        showToast('Enter a valid Server URL');
        return;
      }
      config.serverUrl = nextUrl;
      config.syncKey = nextKey;
      saveConfig();

      try {
        await syncWithSimpleCore('manual');
        showToast(`Connected to ${config.serverName || 'Simple Core'}`);
        closeModal('settings-modal');
      } catch (err) {
        showToast(`Connection failed: ${err.message}`);
      }
    });

    settingsThemeSelect.addEventListener('change', () => {
      settings.theme = settingsThemeSelect.value;
      saveSettings();
      applyTheme();
    });

    btnCopyInvite.addEventListener('click', async () => {
      const inviteUrl = `${window.location.origin}${window.location.pathname}?server=${encodeURIComponent(config.serverUrl)}&key=${encodeURIComponent(config.syncKey)}`;
      try {
        await navigator.clipboard.writeText(inviteUrl);
        showToast('Invite link copied! Share it so others can join directly.');
      } catch (e) {
        prompt('Copy this invite link:', inviteUrl);
      }
    });

    btnSyncNow.addEventListener('click', async () => {
      try {
        await syncWithSimpleCore('manual');
        showToast('Synced with Simple Core');
      } catch (err) {
        showToast(`Sync error: ${err.message}`);
      }
    });

    btnExportChat.addEventListener('click', () => {
      const payload = {
        app: 'Simple Chat',
        appId: APP_ID,
        exportedAt: new Date().toISOString(),
        serverUrl: config.serverUrl,
        items: messages
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `simple-chat-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Chat exported as JSON');
    });

    btnLeaveRoom.addEventListener('click', leaveChatRoom);

    // Close modals
    document.querySelectorAll('.modal-close').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // Composer & Feed
    messageForm.addEventListener('submit', handleSendMessage);

    messageInput.addEventListener('input', () => {
      autoResizeTextarea();
      updateSendButtonState();
    });

    messageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (messageInput.value.trim()) {
          handleSendMessage();
        }
      }
    });

    btnCancelReply.addEventListener('click', clearReplyTarget);

    btnEmojiPicker.addEventListener('click', (e) => {
      e.stopPropagation();
      emojiPopover.classList.toggle('hidden');
    });

    emojiPopover.querySelectorAll('.emoji-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        const emoji = btn.textContent;
        const start = messageInput.selectionStart || messageInput.value.length;
        const end = messageInput.selectionEnd || messageInput.value.length;
        messageInput.value = messageInput.value.slice(0, start) + emoji + messageInput.value.slice(end);
        messageInput.focus();
        messageInput.selectionStart = messageInput.selectionEnd = start + emoji.length;
        autoResizeTextarea();
        updateSendButtonState();
        emojiPopover.classList.add('hidden');
      });
    });

    document.addEventListener('click', (e) => {
      if (!emojiPopover.contains(e.target) && e.target !== btnEmojiPicker) {
        emojiPopover.classList.add('hidden');
      }
    });

    messagesList.addEventListener('scroll', () => {
      if (isNearBottom()) {
        unreadWhileScrolledUp = 0;
        btnScrollBottom.classList.add('hidden');
      }
    });

    btnScrollBottom.addEventListener('click', () => scrollToBottom(false));

    // Visibility-aware polling
    document.addEventListener('visibilitychange', () => {
      if (inRoom) {
        startPolling();
        if (!document.hidden) {
          pollSimpleCore();
        }
      }
    });

    // System theme change listener
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
    }
  }

  // ==========================================================================
  // Bootstrap
  // ==========================================================================

  function init() {
    loadLocalState();
    applyTheme();
    setupBroadcastChannel();
    bindEvents();

    // Populate entry form defaults
    nicknameInput.value = config.nickname || '';
    entryServerUrl.value = config.serverUrl || 'http://localhost:3080';
    entrySyncKey.value = config.syncKey || 'simple-core-key';
    updateEntryAvatar();
    updateEntryServerSummary();
    probeEntryServer();

    setTimeout(() => nicknameInput.focus(), 60);

    // Handle Simple Core QR deep links on Android (simplechat://pair?url=...&key=...)
    window.onSimpleCoreDeepLink = function (dataStr) {
      try {
        const data = typeof dataStr === 'string' ? JSON.parse(dataStr) : dataStr;
        if (!data || (!data.url && !data.key)) return;
        if (data.url) {
          config.serverUrl = normalizeServerUrl(data.url);
          entryServerUrl.value = config.serverUrl;
          settingsServerUrl.value = config.serverUrl;
        }
        if (data.key) {
          config.syncKey = String(data.key).trim();
          entrySyncKey.value = config.syncKey;
          settingsSyncKey.value = config.syncKey;
        }
        if (data.name) {
          config.serverName = String(data.name).trim();
        }
        saveConfig();
        updateEntryServerSummary();
        probeEntryServer();
        showToast(`Paired with ${config.serverName || 'Simple Core'}!`);
        if (inRoom) {
          syncWithSimpleCore('manual').catch(() => {});
        }
      } catch (e) {
        console.warn('[Simple Chat] Deep link error:', e);
      }
    };

    window.onAppResume = function () {
      if (inRoom) {
        pollSimpleCore();
      } else {
        probeEntryServer();
      }
    };

    const nativeBridge = window.SimpleChatNative || window.AndroidAuth;
    if (nativeBridge && typeof nativeBridge.consumePendingDeepLink === 'function') {
      try {
        const pending = nativeBridge.consumePendingDeepLink();
        if (pending) window.onSimpleCoreDeepLink(pending);
      } catch (e) {}
    }
  }

  init();
})();
