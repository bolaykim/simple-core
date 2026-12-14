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
    nickname: '',
    autoJoin: true
  };

  let settings = {
    theme: 'system',
    turnUrl: '',
    turnUser: '',
    turnPass: ''
  };

  let deviceId = '';
  let inRoom = false;
  let messages = []; // Sorted ascending by createdAt
  let deletedMap = {}; // id -> deletion timestamp
  let pendingIds = new Set(); // Local messages not yet confirmed by Simple Core
  let replyTarget = null; // { id, sender, text }
  let pendingAttachment = null; // { file, type: 'image'|'audio', previewUrl }
  let mediaRecorder = null;
  let recordingChunks = [];
  let recordingStream = null;
  let recordingStartMs = 0;
  let recordingTimerId = null;
  let isUploadingMedia = false;

  // --- Voice / Video Call (WebRTC) State ---
  let inCall = false;
  let callMinimized = false;
  let callPeerId = '';
  let localStream = null;
  let callHasVideo = false;
  let callMicMuted = false;
  let currentFacingMode = 'user';
  let callStartTime = 0;
  let callDurationTimer = null;
  let callPollTimer = null;
  let isCallPolling = false;
  let activeRoomCallPeers = [];
  const peerConnections = new Map(); // remotePeerId -> RTCPeerConnection
  const remoteStreams = new Map();   // remotePeerId -> MediaStream
  const remotePeerMeta = new Map();  // remotePeerId -> { peerId, nickname, color, hasVideo }
  const pendingIceMap = new Map();   // remotePeerId -> RTCIceCandidateInit[]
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
  const attachmentBanner = document.getElementById('attachment-banner');
  const attachmentThumb = document.getElementById('attachment-thumb');
  const attachmentAudioIcon = document.getElementById('attachment-audio-icon');
  const attachmentName = document.getElementById('attachment-name');
  const attachmentMeta = document.getElementById('attachment-meta');
  const btnCancelAttachment = document.getElementById('btn-cancel-attachment');
  const recordingBar = document.getElementById('recording-bar');
  const recordingTimerEl = document.getElementById('recording-timer');
  const btnCancelRecording = document.getElementById('btn-cancel-recording');
  const btnSendRecording = document.getElementById('btn-send-recording');
  const mediaFileInput = document.getElementById('media-file-input');
  const btnAttachMedia = document.getElementById('btn-attach-media');
  const btnRecordAudio = document.getElementById('btn-record-audio');
  const emojiPopover = document.getElementById('emoji-popover');
  const btnEmojiPicker = document.getElementById('btn-emoji-picker');
  const messageForm = document.getElementById('message-form');
  const messageInput = document.getElementById('message-input');
  const btnSendMessage = document.getElementById('btn-send-message');
  const lightboxImage = document.getElementById('lightbox-image');
  const lightboxFilename = document.getElementById('lightbox-filename');
  const lightboxDownload = document.getElementById('lightbox-download');

  // Call UI elements
  const btnStartVoiceCall = document.getElementById('btn-start-voice-call');
  const btnStartVideoCall = document.getElementById('btn-start-video-call');
  const activeCallBanner = document.getElementById('active-call-banner');
  const activeCallText = document.getElementById('active-call-text');
  const activeCallJoinActions = document.getElementById('active-call-join-actions');
  const activeCallReturnActions = document.getElementById('active-call-return-actions');
  const btnBannerJoinVoice = document.getElementById('btn-banner-join-voice');
  const btnBannerJoinVideo = document.getElementById('btn-banner-join-video');
  const btnBannerReturnCall = document.getElementById('btn-banner-return-call');
  const btnBannerHangup = document.getElementById('btn-banner-hangup');
  const callOverlay = document.getElementById('call-overlay');
  const callSubtitle = document.getElementById('call-subtitle');
  const callGrid = document.getElementById('call-grid');
  const btnMinimizeCall = document.getElementById('btn-minimize-call');
  const btnCallMute = document.getElementById('btn-call-mute');
  const callIconMicOn = document.getElementById('call-icon-mic-on');
  const callIconMicOff = document.getElementById('call-icon-mic-off');
  const callMuteLabel = document.getElementById('call-mute-label');
  const btnCallVideo = document.getElementById('btn-call-video');
  const callVideoLabel = document.getElementById('call-video-label');
  const btnCallFlip = document.getElementById('btn-call-flip');
  const btnCallHangup = document.getElementById('btn-call-hangup');
  const settingsTurnUrl = document.getElementById('settings-turn-url');
  const settingsTurnUser = document.getElementById('settings-turn-user');
  const settingsTurnPass = document.getElementById('settings-turn-pass');
  const btnSaveTurn = document.getElementById('btn-save-turn');

  // Modals
  const participantsModal = document.getElementById('participants-modal');
  const participantsListEl = document.getElementById('participants-list');
  const nicknameModal = document.getElementById('nickname-modal');
  const changeNicknameForm = document.getElementById('change-nickname-form');
  const newNicknameInput = document.getElementById('new-nickname-input');
  const settingsModal = document.getElementById('settings-modal');
  const settingsServerForm = document.getElementById('settings-server-form');
  const settingsNickname = document.getElementById('settings-nickname');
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

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function getMediaUrl(mediaId, download = false) {
    const baseUrl = normalizeServerUrl(config.serverUrl);
    const params = new URLSearchParams();
    if (config.syncKey) params.set('key', config.syncKey);
    if (download) params.set('download', '1');
    const directUrl = `${baseUrl}/api/v1/media/${encodeURIComponent(mediaId)}?${params.toString()}`;

    // Inside Android APK WebView (https://appassets.androidplatform.net), route media through
    // the native same-origin HTTPS proxy so LAN http:// images & audio never get blocked by mixed-content rules.
    const nativeBridge = window.SimpleChatNative || window.AndroidAuth;
    if (nativeBridge && typeof nativeBridge.isNative === 'function' && window.location.hostname === 'appassets.androidplatform.net') {
      return `https://appassets.androidplatform.net/media-proxy?url=${encodeURIComponent(directUrl)}`;
    }
    return directUrl;
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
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

  async function uploadMediaFile(file) {
    const baseUrl = normalizeServerUrl(config.serverUrl);
    if (!baseUrl) throw new Error('Simple Core Server URL is not configured.');

    const fullUrl = `${baseUrl}/api/v1/media/upload`;
    const mimeType = file.type || (file.name && /\.(mp3|wav|ogg|m4a|flac|aac|opus|webm)$/i.test(file.name) ? 'audio/mpeg' : 'image/jpeg');
    const fileName = file.name || (mimeType.startsWith('audio/') ? `voice-${Date.now()}.webm` : `image-${Date.now()}.jpg`);

    const headers = {
      'Content-Type': mimeType,
      'X-File-Name': encodeURIComponent(fileName),
      'X-Device-Id': getOrCreateDeviceId(),
      'X-Device-Name': `Simple Chat (${config.nickname || 'Guest'})`
    };
    if (config.syncKey) {
      headers['X-Sync-Key'] = config.syncKey;
    }

    // Use native Android binary upload bridge if available (bypasses HTTPS->HTTP mixed content on LAN)
    const nativeBridge = window.SimpleChatNative || window.AndroidAuth;
    if (nativeBridge && typeof nativeBridge.uploadMedia === 'function') {
      const buf = await file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      const rawResp = nativeBridge.uploadMedia(fullUrl, JSON.stringify(headers), b64);
      const parsedResp = JSON.parse(rawResp);
      if (!parsedResp.ok) {
        let errMsg = parsedResp.error || `Upload failed (${parsedResp.status || 0})`;
        if (parsedResp.body) {
          try {
            const j = JSON.parse(parsedResp.body);
            if (j && j.error) errMsg = j.error;
          } catch (e) {}
        }
        throw new Error(errMsg);
      }
      return JSON.parse(parsedResp.body);
    }

    // Direct raw binary upload (zero recompression, 100% original quality)
    const resp = await fetch(fullUrl, {
      method: 'POST',
      headers,
      body: file
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `Upload failed (${resp.status})`);
    }
    return data;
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

      if (!inCall) {
        coreFetch('/api/v1/call/state', { method: 'GET' })
          .then(cs => {
            if (cs && cs.ok) {
              activeRoomCallPeers = Array.isArray(cs.peers) ? cs.peers : [];
              updateActiveCallBanner();
            }
          })
          .catch(() => {});
      }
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
    config.autoJoin = true;
    saveConfig();
    entryScreen.classList.remove('active');
    chatScreen.classList.add('active');
    updateHeaderMeta();
    renderMessages({ forceScroll: true, newIncomingCount: 0 });
    startPolling();
    setTimeout(() => messageInput.focus(), 80);
  }

  function leaveChatRoom() {
    if (inCall) leaveCall();
    inRoom = false;
    config.autoJoin = false;
    saveConfig();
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

  function createMessageObject(text, kind = 'message', attachment = null) {
    const now = Date.now();
    const obj = {
      id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
      kind,
      sender: config.nickname,
      senderId: getOrCreateDeviceId(),
      color: getNicknameColor(config.nickname),
      text: String(text || '').trim(),
      reactions: {},
      createdAt: now,
      updatedAt: now
    };
    if (attachment) {
      obj.attachment = attachment;
    }
    if (kind === 'message' && replyTarget) {
      obj.replyTo = {
        id: replyTarget.id,
        sender: replyTarget.sender,
        text: replyTarget.text.slice(0, 120)
      };
    }
    return obj;
  }

  function setPendingAttachment(file) {
    if (!file) return;
    const isImage = (file.type && file.type.startsWith('image/')) || /\.(png|jpe?g|gif|webp|bmp|heic|heif|avif|svg)$/i.test(file.name || '');
    const isAudio = (file.type && file.type.startsWith('audio/')) || /\.(mp3|wav|ogg|m4a|flac|aac|opus|webm)$/i.test(file.name || '');
    if (!isImage && !isAudio) {
      showToast('Please select an image or audio file.');
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      showToast('File is larger than 50 MB limit.');
      return;
    }

    clearPendingAttachment();
    const type = isImage ? 'image' : 'audio';
    const previewUrl = isImage ? URL.createObjectURL(file) : null;
    pendingAttachment = { file, type, previewUrl };

    if (isImage) {
      attachmentThumb.src = previewUrl;
      attachmentThumb.classList.remove('hidden');
      attachmentAudioIcon.classList.add('hidden');
    } else {
      attachmentThumb.classList.add('hidden');
      attachmentAudioIcon.classList.remove('hidden');
    }

    attachmentName.textContent = file.name || (isImage ? 'Picture' : 'Audio');
    attachmentMeta.textContent = `${formatBytes(file.size)} · Original Quality`;
    attachmentBanner.classList.remove('hidden');
    updateSendButtonState();
    messageInput.focus();
  }

  function clearPendingAttachment() {
    if (pendingAttachment && pendingAttachment.previewUrl) {
      URL.revokeObjectURL(pendingAttachment.previewUrl);
    }
    pendingAttachment = null;
    if (attachmentBanner) attachmentBanner.classList.add('hidden');
    if (attachmentThumb) {
      attachmentThumb.src = '';
      attachmentThumb.classList.add('hidden');
    }
    if (attachmentAudioIcon) attachmentAudioIcon.classList.add('hidden');
    if (mediaFileInput) mediaFileInput.value = '';
    updateSendButtonState();
  }

  async function startVoiceRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Voice recording is not supported in this browser. You can still attach an audio file.');
      return;
    }
    try {
      recordingStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
      const chosenType = (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported)
        ? preferredTypes.find(t => MediaRecorder.isTypeSupported(t)) || ''
        : '';

      const opts = chosenType ? { mimeType: chosenType, audioBitsPerSecond: 192000 } : { audioBitsPerSecond: 192000 };
      mediaRecorder = new MediaRecorder(recordingStream, opts);
      recordingChunks = [];
      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordingChunks.push(ev.data);
      };
      mediaRecorder.start(250);

      recordingStartMs = Date.now();
      recordingTimerEl.textContent = '0:00';
      recordingBar.classList.remove('hidden');
      clearInterval(recordingTimerId);
      recordingTimerId = setInterval(() => {
        const sec = Math.floor((Date.now() - recordingStartMs) / 1000);
        const m = Math.floor(sec / 60);
        const s = String(sec % 60).padStart(2, '0');
        recordingTimerEl.textContent = `${m}:${s}`;
      }, 250);
    } catch (err) {
      showToast('Microphone permission denied or unavailable.');
    }
  }

  function cleanupRecordingStream() {
    clearInterval(recordingTimerId);
    recordingTimerId = null;
    recordingBar.classList.add('hidden');
    if (recordingStream) {
      recordingStream.getTracks().forEach(t => t.stop());
      recordingStream = null;
    }
    mediaRecorder = null;
  }

  function cancelVoiceRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.onstop = null;
      try { mediaRecorder.stop(); } catch (e) {}
    }
    recordingChunks = [];
    cleanupRecordingStream();
  }

  function sendVoiceRecording() {
    if (!mediaRecorder || mediaRecorder.state === 'inactive') {
      cleanupRecordingStream();
      return;
    }
    const mime = mediaRecorder.mimeType || 'audio/webm';
    const ext = mime.includes('mp4') ? 'm4a' : (mime.includes('ogg') ? 'ogg' : 'webm');

    mediaRecorder.onstop = async () => {
      const blob = new Blob(recordingChunks, { type: mime });
      recordingChunks = [];
      cleanupRecordingStream();
      if (blob.size < 100) {
        showToast('Recording was too short.');
        return;
      }
      const voiceFile = new File([blob], `voice-${new Date().toISOString().replace(/[:.]/g, '-')}.${ext}`, { type: mime });
      await sendMediaDirectly(voiceFile, 'audio', '');
    };
    mediaRecorder.stop();
  }

  async function sendMediaDirectly(file, type, captionText) {
    if (isUploadingMedia) return;
    isUploadingMedia = true;
    btnSendMessage.disabled = true;
    showToast(`Uploading ${type === 'image' ? 'picture' : 'audio'} (${formatBytes(file.size)})...`, 4000);

    try {
      const uploaded = await uploadMediaFile(file);
      const attachment = {
        id: uploaded.id,
        type,
        mimeType: uploaded.mimeType || file.type,
        name: uploaded.name || file.name,
        size: uploaded.size || file.size
      };

      const msg = createMessageObject(captionText, 'message', attachment);
      messages.push(msg);
      pendingIds.add(msg.id);
      saveCache();

      clearReplyTarget();
      renderMessages({ forceScroll: true, newIncomingCount: 0 });
      await syncWithSimpleCore('send');
      showToast(type === 'image' ? 'Picture sent (original quality)' : 'Audio sent (original quality)');
    } catch (err) {
      showToast(`Upload failed: ${err.message}`, 3500);
    } finally {
      isUploadingMedia = false;
      updateSendButtonState();
    }
  }

  async function handleSendMessage(e) {
    if (e) e.preventDefault();
    if (isUploadingMedia) return;

    const text = messageInput.value.trim();
    if (!text && !pendingAttachment) return;

    if (pendingAttachment) {
      const { file, type } = pendingAttachment;
      clearPendingAttachment();
      messageInput.value = '';
      autoResizeTextarea();
      emojiPopover.classList.add('hidden');
      await sendMediaDirectly(file, type, text);
      return;
    }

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

    const mediaIdToDelete = msg.attachment && msg.attachment.id ? msg.attachment.id : null;
    const now = Date.now();
    deletedMap[msgId] = now;
    messages = messages.filter(m => m.id !== msgId);
    pendingIds.delete(msgId);
    saveCache();
    renderMessages({ forceScroll: false, newIncomingCount: 0 });
    showToast('Message deleted');
    await syncWithSimpleCore('delete');
    if (mediaIdToDelete) {
      coreFetch(`/api/v1/media/${encodeURIComponent(mediaIdToDelete)}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  function setReplyTarget(msg) {
    const fallbackText = msg.attachment
      ? (msg.attachment.type === 'image' ? `📷 ${msg.attachment.name || 'Picture'}` : `🎵 ${msg.attachment.name || 'Audio'}`)
      : '';
    replyTarget = {
      id: msg.id,
      sender: msg.sender,
      text: msg.text || fallbackText
    };
    replyBannerSender.textContent = msg.sender;
    replyBannerText.textContent = replyTarget.text;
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
    if (connectionDot) {
      connectionDot.className = `logo-status-dot ${state}`;
      connectionDot.title = label;
    }
    if (connectionText) {
      connectionText.textContent = label;
    }
  }

  function updateHeaderMeta() {
    if (headerSubtitle) {
      headerSubtitle.textContent = `${config.serverName || 'Simple Core'} · ${messages.filter(m => m.kind !== 'system').length} messages`;
    }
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
      const attKey = m.attachment && m.attachment.id ? m.attachment.id : '';
      return `${m.id}:${m.updatedAt}:${pKey}:${rKey}:${attKey}`;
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

      if (msg.attachment && msg.attachment.id) {
        const att = msg.attachment;
        const viewUrl = getMediaUrl(att.id, false);
        const dlUrl = getMediaUrl(att.id, true);

        if (att.type === 'image') {
          const imgWrap = document.createElement('div');
          imgWrap.className = 'msg-media-image-wrap';

          const imgEl = document.createElement('img');
          imgEl.className = 'msg-media-image';
          imgEl.src = viewUrl;
          imgEl.alt = att.name || 'Shared picture';
          imgEl.loading = 'lazy';
          imgEl.addEventListener('click', () => {
            lightboxImage.src = viewUrl;
            lightboxFilename.textContent = `${att.name || 'Picture'} (${formatBytes(att.size)})`;
            lightboxDownload.href = dlUrl;
            lightboxDownload.setAttribute('download', att.name || 'image');
            openModal('lightbox-modal');
          });
          imgWrap.appendChild(imgEl);

          const capBar = document.createElement('div');
          capBar.className = 'msg-media-caption-bar';
          capBar.innerHTML = `<span>Original · ${escapeHtml(formatBytes(att.size))}</span><a class="msg-media-download" href="${escapeHtml(dlUrl)}" download="${escapeHtml(att.name || 'image')}">Download</a>`;
          imgWrap.appendChild(capBar);
          bubble.appendChild(imgWrap);
        } else if (att.type === 'audio') {
          const audWrap = document.createElement('div');
          audWrap.className = 'msg-media-audio-wrap';

          const audioEl = document.createElement('audio');
          audioEl.className = 'msg-media-audio';
          audioEl.controls = true;
          audioEl.preload = 'metadata';
          audioEl.src = viewUrl;
          audWrap.appendChild(audioEl);

          const capBar = document.createElement('div');
          capBar.className = 'msg-media-caption-bar';
          capBar.innerHTML = `<span>🎵 ${escapeHtml(att.name || 'Audio')} (${escapeHtml(formatBytes(att.size))})</span><a class="msg-media-download" href="${escapeHtml(dlUrl)}" download="${escapeHtml(att.name || 'audio')}">Download</a>`;
          audWrap.appendChild(capBar);
          bubble.appendChild(audWrap);
        }
      }

      if (msg.text) {
        const textNode = document.createElement('div');
        textNode.textContent = msg.text;
        bubble.appendChild(textNode);
      }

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
    const nextHeight = Math.min(messageInput.scrollHeight, 120);
    messageInput.style.height = nextHeight + 'px';
    messageInput.style.overflowY = messageInput.scrollHeight > 120 ? 'auto' : 'hidden';
  }

  function updateSendButtonState() {
    btnSendMessage.disabled = isUploadingMedia || (messageInput.value.trim().length === 0 && !pendingAttachment);
  }

  // ==========================================================================
  // Voice & Video Call (WebRTC Mesh via Simple Core Signaling)
  // ==========================================================================

  function getIceServers() {
    const servers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ];
    if (settings.turnUrl && settings.turnUrl.trim()) {
      const turnEntry = { urls: settings.turnUrl.trim() };
      if (settings.turnUser && settings.turnUser.trim()) turnEntry.username = settings.turnUser.trim();
      if (settings.turnPass && settings.turnPass.trim()) turnEntry.credential = settings.turnPass.trim();
      servers.push(turnEntry);
    }
    return servers;
  }

  function formatCallDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = String(totalSec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function updateActiveCallBanner() {
    if (!activeCallBanner) return;
    if (inCall && callMinimized) {
      activeCallBanner.classList.remove('hidden');
      activeCallJoinActions.classList.add('hidden');
      activeCallReturnActions.classList.remove('hidden');
      const count = 1 + remotePeerMeta.size;
      const dur = formatCallDuration(Date.now() - callStartTime);
      activeCallText.textContent = `In Call (${count}) · ${dur}`;
      return;
    }

    if (!inCall && activeRoomCallPeers.length > 0) {
      activeCallBanner.classList.remove('hidden');
      activeCallJoinActions.classList.remove('hidden');
      activeCallReturnActions.classList.add('hidden');
      const names = activeRoomCallPeers.map(p => p.nickname).slice(0, 3).join(', ');
      const extra = activeRoomCallPeers.length > 3 ? ` +${activeRoomCallPeers.length - 3}` : '';
      activeCallText.textContent = `Call in progress (${activeRoomCallPeers.length}): ${names}${extra}`;
      return;
    }

    activeCallBanner.classList.add('hidden');
  }

  function updateCallControlsUI() {
    if (callIconMicOn && callIconMicOff) {
      callIconMicOn.classList.toggle('hidden', callMicMuted);
      callIconMicOff.classList.toggle('hidden', !callMicMuted);
    }
    if (callMuteLabel) callMuteLabel.textContent = callMicMuted ? 'Unmute' : 'Mute';
    if (btnCallMute) btnCallMute.classList.toggle('active-off', callMicMuted);

    if (callVideoLabel) callVideoLabel.textContent = callHasVideo ? 'Cam Off' : 'Cam On';
    if (btnCallVideo) btnCallVideo.classList.toggle('active-off', !callHasVideo);
    if (btnCallFlip) btnCallFlip.classList.toggle('hidden', !callHasVideo);

    const totalParticipants = 1 + remotePeerMeta.size;
    const dur = formatCallDuration(Date.now() - callStartTime);
    if (callSubtitle) {
      callSubtitle.textContent = `${totalParticipants} in call · ${dur}`;
    }
    if (callMinimized) updateActiveCallBanner();
  }

  function renderCallGrid() {
    if (!callGrid) return;
    callGrid.innerHTML = '';

    // 1. Local tile
    const localTile = document.createElement('div');
    localTile.className = 'call-tile local';
    const hasLiveLocalVideo = Boolean(
      callHasVideo &&
      localStream &&
      localStream.getVideoTracks().some(t => t.enabled && t.readyState === 'live')
    );

    if (hasLiveLocalVideo) {
      const vid = document.createElement('video');
      vid.autoplay = true;
      vid.playsInline = true;
      vid.muted = true;
      if (currentFacingMode === 'user') vid.className = 'mirrored';
      vid.srcObject = localStream;
      localTile.appendChild(vid);
    } else {
      const avWrap = document.createElement('div');
      avWrap.className = 'call-tile-avatar';
      avWrap.innerHTML = `<div class="avatar-circle" style="background-color:${escapeHtml(getNicknameColor(config.nickname))}">${escapeHtml(getInitials(config.nickname))}</div>`;
      localTile.appendChild(avWrap);
    }

    const localLabel = document.createElement('span');
    localLabel.className = 'call-tile-label';
    localLabel.textContent = `${config.nickname} (You)${callMicMuted ? ' · Muted' : ''}`;
    localTile.appendChild(localLabel);
    callGrid.appendChild(localTile);

    // 2. Remote peer tiles
    for (const [remoteId, meta] of remotePeerMeta.entries()) {
      const tile = document.createElement('div');
      tile.className = 'call-tile remote';
      const stream = remoteStreams.get(remoteId);
      const hasLiveRemoteVideo = Boolean(
        meta.hasVideo &&
        stream &&
        stream.getVideoTracks().some(t => t.readyState === 'live')
      );

      if (stream) {
        const mediaEl = document.createElement(hasLiveRemoteVideo ? 'video' : 'audio');
        mediaEl.autoplay = true;
        mediaEl.playsInline = true;
        mediaEl.srcObject = stream;
        if (!hasLiveRemoteVideo) {
          mediaEl.className = 'hidden';
        }
        tile.appendChild(mediaEl);
        mediaEl.play().catch(() => {});
      }

      if (!hasLiveRemoteVideo) {
        const avWrap = document.createElement('div');
        avWrap.className = 'call-tile-avatar';
        avWrap.innerHTML = `<div class="avatar-circle" style="background-color:${escapeHtml(meta.color || getNicknameColor(meta.nickname))}">${escapeHtml(getInitials(meta.nickname))}</div>`;
        tile.appendChild(avWrap);
      }

      const label = document.createElement('span');
      label.className = 'call-tile-label';
      label.textContent = meta.nickname || 'Guest';
      tile.appendChild(label);
      callGrid.appendChild(tile);
    }

    updateCallControlsUI();
  }

  async function sendCallSignal(toPeerId, type, payload = {}) {
    if (!inCall || !callPeerId) return;
    try {
      await coreFetch('/api/v1/call/signal', {
        method: 'POST',
        body: {
          fromPeerId: callPeerId,
          fromName: config.nickname,
          toPeerId,
          type,
          payload
        }
      });
    } catch (e) {}
  }

  function closePeerConnection(remoteId) {
    const pc = peerConnections.get(remoteId);
    if (pc) {
      try { pc.onicecandidate = null; pc.ontrack = null; pc.close(); } catch (e) {}
      peerConnections.delete(remoteId);
    }
    remoteStreams.delete(remoteId);
    remotePeerMeta.delete(remoteId);
    pendingIceMap.delete(remoteId);
  }

  function ensurePeerConnection(remoteId) {
    if (peerConnections.has(remoteId)) return peerConnections.get(remoteId);

    const pc = new RTCPeerConnection({ iceServers: getIceServers() });
    peerConnections.set(remoteId, pc);

    if (localStream) {
      for (const track of localStream.getTracks()) {
        pc.addTrack(track, localStream);
      }
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendCallSignal(remoteId, 'ice', { candidate: ev.candidate.toJSON() });
      }
    };

    pc.ontrack = (ev) => {
      let stream = ev.streams && ev.streams[0];
      if (!stream) {
        stream = remoteStreams.get(remoteId) || new MediaStream();
        stream.addTrack(ev.track);
      }
      remoteStreams.set(remoteId, stream);
      ev.track.onmute = () => renderCallGrid();
      ev.track.onunmute = () => renderCallGrid();
      renderCallGrid();
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (remotePeerMeta.has(remoteId) && pc.connectionState === 'failed') {
          try { pc.restartIce(); } catch (e) {}
        }
      }
    };

    return pc;
  }

  async function createAndSendOffer(remoteId) {
    const pc = ensurePeerConnection(remoteId);
    const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
    await pc.setLocalDescription(offer);
    await sendCallSignal(remoteId, 'offer', { sdp: pc.localDescription.toJSON() });
  }

  async function handleIncomingCallSignal(sig) {
    if (!inCall || !sig || !sig.fromPeerId || sig.fromPeerId === callPeerId) return;
    const remoteId = sig.fromPeerId;

    if (sig.type === 'bye') {
      closePeerConnection(remoteId);
      renderCallGrid();
      return;
    }

    if (sig.type === 'media-state') {
      const meta = remotePeerMeta.get(remoteId);
      if (meta && sig.payload && typeof sig.payload.hasVideo === 'boolean') {
        meta.hasVideo = sig.payload.hasVideo;
        renderCallGrid();
      }
      return;
    }

    const pc = ensurePeerConnection(remoteId);

    if (sig.type === 'offer' && sig.payload && sig.payload.sdp) {
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sig.payload.sdp));
        const queued = pendingIceMap.get(remoteId) || [];
        pendingIceMap.delete(remoteId);
        for (const c of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sendCallSignal(remoteId, 'answer', { sdp: pc.localDescription.toJSON() });
      } catch (err) {
        console.warn('[Simple Call] Offer error:', err);
      }
      return;
    }

    if (sig.type === 'answer' && sig.payload && sig.payload.sdp) {
      try {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(sig.payload.sdp));
          const queued = pendingIceMap.get(remoteId) || [];
          pendingIceMap.delete(remoteId);
          for (const c of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
        }
      } catch (err) {
        console.warn('[Simple Call] Answer error:', err);
      }
      return;
    }

    if (sig.type === 'ice' && sig.payload && sig.payload.candidate) {
      if (pc.remoteDescription && pc.remoteDescription.type) {
        await pc.addIceCandidate(new RTCIceCandidate(sig.payload.candidate)).catch(() => {});
      } else {
        const list = pendingIceMap.get(remoteId) || [];
        list.push(sig.payload.candidate);
        pendingIceMap.set(remoteId, list);
      }
    }
  }

  async function pollCallSignaling() {
    if (!inCall || isCallPolling) return;
    isCallPolling = true;
    try {
      const res = await coreFetch(`/api/v1/call/poll?peerId=${encodeURIComponent(callPeerId)}`, { method: 'GET' });
      if (!res || !res.ok) return;

      const serverPeers = Array.isArray(res.peers) ? res.peers : [];
      activeRoomCallPeers = serverPeers;
      const serverIds = new Set(serverPeers.map(p => p.peerId));

      // Remove departed peers
      let gridChanged = false;
      for (const existingId of Array.from(remotePeerMeta.keys())) {
        if (!serverIds.has(existingId)) {
          closePeerConnection(existingId);
          gridChanged = true;
        }
      }

      // Add new peers & initiate offer deterministically (smaller peerId offers)
      for (const p of serverPeers) {
        if (p.peerId === callPeerId) continue;
        const isNew = !remotePeerMeta.has(p.peerId);
        const prevVideo = remotePeerMeta.get(p.peerId)?.hasVideo;
        remotePeerMeta.set(p.peerId, p);
        if (isNew || prevVideo !== p.hasVideo) gridChanged = true;

        if (!peerConnections.has(p.peerId)) {
          ensurePeerConnection(p.peerId);
          if (callPeerId < p.peerId) {
            await createAndSendOffer(p.peerId);
          }
        }
      }

      // Process incoming signals
      const signals = Array.isArray(res.signals) ? res.signals : [];
      for (const sig of signals) {
        await handleIncomingCallSignal(sig);
      }

      if (gridChanged) renderCallGrid();
    } catch (err) {
      // transient network hiccup; next poll retries
    } finally {
      isCallPolling = false;
    }
  }

  async function startOrJoinCall(withVideo = false) {
    if (inCall) {
      callMinimized = false;
      callOverlay.classList.remove('hidden');
      updateActiveCallBanner();
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      showToast('Voice/Video calls require HTTPS (or the Android APK) with WebRTC support.', 4000);
      return;
    }

    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: withVideo ? { facingMode: currentFacingMode, width: { ideal: 1280 }, height: { ideal: 720 } } : false
      });
    } catch (err) {
      showToast(`Could not access ${withVideo ? 'camera/microphone' : 'microphone'}: ${err.message}`, 4000);
      return;
    }

    inCall = true;
    callMinimized = false;
    callHasVideo = withVideo;
    callMicMuted = false;
    callStartTime = Date.now();
    callPeerId = `peer_${getOrCreateDeviceId()}_${Date.now().toString(36)}`;

    callOverlay.classList.remove('hidden');
    updateActiveCallBanner();
    renderCallGrid();

    try {
      await coreFetch('/api/v1/call/join', {
        method: 'POST',
        body: {
          peerId: callPeerId,
          nickname: config.nickname,
          color: getNicknameColor(config.nickname),
          hasVideo: callHasVideo
        }
      });
    } catch (err) {
      showToast(`Failed to join call: ${err.message}`);
      leaveCall();
      return;
    }

    clearInterval(callDurationTimer);
    callDurationTimer = setInterval(updateCallControlsUI, 1000);

    clearInterval(callPollTimer);
    callPollTimer = setInterval(pollCallSignaling, 650);
    pollCallSignaling();
  }

  function toggleCallMute() {
    if (!localStream) return;
    callMicMuted = !callMicMuted;
    localStream.getAudioTracks().forEach(t => { t.enabled = !callMicMuted; });
    renderCallGrid();
  }

  async function toggleCallVideo() {
    if (!inCall || !localStream) return;

    const existingVideoTracks = localStream.getVideoTracks();
    if (callHasVideo) {
      callHasVideo = false;
      existingVideoTracks.forEach(t => { t.enabled = false; });
      await sendCallSignal('*', 'media-state', { hasVideo: false });
      renderCallGrid();
      return;
    }

    // Turning camera ON
    if (existingVideoTracks.length > 0 && existingVideoTracks[0].readyState === 'live') {
      callHasVideo = true;
      existingVideoTracks.forEach(t => { t.enabled = true; });
      await sendCallSignal('*', 'media-state', { hasVideo: true });
      renderCallGrid();
      return;
    }

    // Started voice-only: acquire camera track now and renegotiate
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: currentFacingMode, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      const newVideoTrack = camStream.getVideoTracks()[0];
      if (!newVideoTrack) return;
      localStream.addTrack(newVideoTrack);
      callHasVideo = true;

      for (const [remoteId, pc] of peerConnections.entries()) {
        const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) {
          await sender.replaceTrack(newVideoTrack);
        } else {
          pc.addTrack(newVideoTrack, localStream);
          await createAndSendOffer(remoteId);
        }
      }

      await sendCallSignal('*', 'media-state', { hasVideo: true });
      renderCallGrid();
    } catch (err) {
      showToast(`Camera unavailable: ${err.message}`);
    }
  }

  async function flipCallCamera() {
    if (!inCall || !callHasVideo || !localStream) return;
    const nextMode = currentFacingMode === 'user' ? 'environment' : 'user';
    try {
      const oldTracks = localStream.getVideoTracks();
      oldTracks.forEach(t => t.stop());

      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextMode, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      const newTrack = newStream.getVideoTracks()[0];
      if (!newTrack) return;

      oldTracks.forEach(t => localStream.removeTrack(t));
      localStream.addTrack(newTrack);
      currentFacingMode = nextMode;

      for (const pc of peerConnections.values()) {
        const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) {
          await sender.replaceTrack(newTrack);
        }
      }
      renderCallGrid();
    } catch (err) {
      showToast('Could not switch camera.');
    }
  }

  function leaveCall() {
    const leavingPeerId = callPeerId;
    inCall = false;
    callMinimized = false;
    callPeerId = '';
    clearInterval(callPollTimer);
    callPollTimer = null;
    clearInterval(callDurationTimer);
    callDurationTimer = null;

    for (const remoteId of Array.from(peerConnections.keys())) {
      closePeerConnection(remoteId);
    }

    if (localStream) {
      localStream.getTracks().forEach(t => t.stop());
      localStream = null;
    }

    callOverlay.classList.add('hidden');
    if (callGrid) callGrid.innerHTML = '';

    if (leavingPeerId) {
      coreFetch('/api/v1/call/leave', {
        method: 'POST',
        body: { peerId: leavingPeerId }
      })
        .then(res => {
          if (res && res.ok) {
            activeRoomCallPeers = Array.isArray(res.peers) ? res.peers : [];
            updateActiveCallBanner();
          }
        })
        .catch(() => {});
    }
    updateActiveCallBanner();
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
      if (settingsNickname) settingsNickname.value = config.nickname || '';
      settingsServerUrl.value = config.serverUrl;
      settingsSyncKey.value = config.syncKey;
      settingsThemeSelect.value = settings.theme;
      if (settingsTurnUrl) settingsTurnUrl.value = settings.turnUrl || '';
      if (settingsTurnUser) settingsTurnUser.value = settings.turnUser || '';
      if (settingsTurnPass) settingsTurnPass.value = settings.turnPass || '';
      updateHeaderMeta();
      openModal('settings-modal');
    });

    if (btnSaveTurn) {
      btnSaveTurn.addEventListener('click', () => {
        settings.turnUrl = (settingsTurnUrl.value || '').trim();
        settings.turnUser = (settingsTurnUser.value || '').trim();
        settings.turnPass = (settingsTurnPass.value || '').trim();
        saveSettings();
        showToast(settings.turnUrl ? 'TURN server saved for calls' : 'TURN cleared (using default STUN)');
      });
    }

    // Call controls
    if (btnStartVoiceCall) btnStartVoiceCall.addEventListener('click', () => startOrJoinCall(false));
    if (btnStartVideoCall) btnStartVideoCall.addEventListener('click', () => startOrJoinCall(true));
    if (btnBannerJoinVoice) btnBannerJoinVoice.addEventListener('click', () => startOrJoinCall(false));
    if (btnBannerJoinVideo) btnBannerJoinVideo.addEventListener('click', () => startOrJoinCall(true));
    if (btnBannerReturnCall) {
      btnBannerReturnCall.addEventListener('click', () => {
        callMinimized = false;
        callOverlay.classList.remove('hidden');
        updateActiveCallBanner();
      });
    }
    if (btnBannerHangup) btnBannerHangup.addEventListener('click', leaveCall);
    if (btnMinimizeCall) {
      btnMinimizeCall.addEventListener('click', () => {
        callMinimized = true;
        callOverlay.classList.add('hidden');
        updateActiveCallBanner();
      });
    }
    if (btnCallMute) btnCallMute.addEventListener('click', toggleCallMute);
    if (btnCallVideo) btnCallVideo.addEventListener('click', toggleCallVideo);
    if (btnCallFlip) btnCallFlip.addEventListener('click', flipCallCamera);
    if (btnCallHangup) btnCallHangup.addEventListener('click', leaveCall);

    window.addEventListener('beforeunload', () => {
      if (inCall && callPeerId) {
        const baseUrl = normalizeServerUrl(config.serverUrl);
        if (baseUrl) {
          try {
            fetch(`${baseUrl}/api/v1/call/leave?key=${encodeURIComponent(config.syncKey || '')}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ peerId: callPeerId }),
              keepalive: true
            });
          } catch (e) {}
        }
      }
    });

    // Settings actions
    settingsServerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nextNick = settingsNickname ? settingsNickname.value.trim() : config.nickname;
      const nextUrl = normalizeServerUrl(settingsServerUrl.value);
      const nextKey = settingsSyncKey.value.trim();
      if (!nextNick) {
        showToast('Enter a nickname');
        return;
      }
      if (!nextUrl) {
        showToast('Enter a valid Server URL');
        return;
      }
      const prevNick = config.nickname;
      config.nickname = nextNick;
      config.serverUrl = nextUrl;
      config.syncKey = nextKey;
      config.autoJoin = true;
      saveConfig();
      updateHeaderMeta();

      if (prevNick && nextNick !== prevNick) {
        const renameMsg = createMessageObject(`${prevNick} changed nickname to ${nextNick}`, 'system');
        messages.push(renameMsg);
        pendingIds.add(renameMsg.id);
        renderMessages({ forceScroll: true, newIncomingCount: 0 });
      }

      try {
        await syncWithSimpleCore('manual');
        showToast(`Saved & connected to ${config.serverName || 'Simple Core'}`);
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
        if (messageInput.value.trim() || pendingAttachment) {
          handleSendMessage();
        }
      }
    });

    btnCancelReply.addEventListener('click', clearReplyTarget);
    btnCancelAttachment.addEventListener('click', clearPendingAttachment);

    btnAttachMedia.addEventListener('click', () => {
      mediaFileInput.click();
    });

    mediaFileInput.addEventListener('change', () => {
      if (mediaFileInput.files && mediaFileInput.files[0]) {
        setPendingAttachment(mediaFileInput.files[0]);
      }
    });

    btnRecordAudio.addEventListener('click', () => {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        sendVoiceRecording();
      } else {
        startVoiceRecording();
      }
    });

    btnCancelRecording.addEventListener('click', cancelVoiceRecording);
    btnSendRecording.addEventListener('click', sendVoiceRecording);

    // Paste original-quality image from clipboard
    messageInput.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.type && (item.type.startsWith('image/') || item.type.startsWith('audio/'))) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            setPendingAttachment(file);
            return;
          }
        }
      }
    });

    // Drag & drop original-quality image or audio into chat room
    chatScreen.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    chatScreen.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        setPendingAttachment(e.dataTransfer.files[0]);
      }
    });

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

    // Returning user with saved nickname & server: jump straight into # Common Room!
    if (config.nickname && config.serverUrl && config.autoJoin !== false) {
      enterChatScreen();
      pollSimpleCore();
    } else {
      probeEntryServer();
      setTimeout(() => nicknameInput.focus(), 60);
    }
  }

  init();
})();
