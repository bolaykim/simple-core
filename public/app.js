/**
 * Simple Core (SC v1) - Web Admin Dashboard Logic
 */
(() => {
  'use strict';

  const STORAGE_KEYS = {
    SYNC_KEY: 'simple_core_admin_sync_key_v1',
    THEME: 'simple_core_admin_theme_v1',
    QR_HOST: 'simple_core_admin_qr_host_v1',
    COMPACT: 'simple_core_admin_compact_v1'
  };

  let syncKey = localStorage.getItem(STORAGE_KEYS.SYNC_KEY) || 'simple-core-key';
  let serverInfo = null;
  let shoppingItems = [];
  let hideCompleted = false;
  let compactView = localStorage.getItem(STORAGE_KEYS.COMPACT) === 'true';
  let isSearchOpen = false;
  let shoppingSearch = '';
  let showSyncKeyPlain = false;
  let editingItemId = null;
  let pairTargetApp = 'shopping-list';

  // --- DOM Elements ---
  const el = (id) => document.getElementById(id);

  // --- Theme Handling ---
  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.setAttribute('data-theme', saved);
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    const isDarkOS = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const effectiveDark = current ? current === 'dark' : isDarkOS;
    const next = effectiveDark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_KEYS.THEME, next);
    showToast(`Switched to ${next} theme`);
  }

  // --- Toast Helper ---
  let toastTimer = null;
  function showToast(msg) {
    const t = el('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  // --- API Fetch Wrapper ---
  async function apiFetch(path, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      'X-Sync-Key': syncKey,
      ...(options.headers || {})
    };
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 429) {
      showAuthLock(true);
      showToast(data.error || 'Too many failed attempts. Please wait before retrying.');
      throw new Error(data.error || 'Rate limited (429)');
    }
    if (res.status === 401) {
      showAuthLock(true);
      throw new Error('Unauthorized: Sync Key required');
    }
    showAuthLock(false);
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function showAuthLock(locked) {
    el('auth-lock-card').classList.toggle('hidden', !locked);
    el('dashboard-main').classList.toggle('hidden', locked);
  }

  // --- Load Server Info, Shopping List & Budget Data ---
  async function refreshAll() {
    try {
      const [infoData, listData, budgetData] = await Promise.all([
        apiFetch('/api/v1/info'),
        apiFetch('/api/v1/shopping-list/items'),
        apiFetch('/api/v1/budget-tracker/data')
      ]);

      serverInfo = infoData;
      shoppingItems = Array.isArray(listData.items) ? listData.items : [];

      renderHeaderAndStats();
      renderShoppingList();
      if (window.SimpleCoreBudget && typeof window.SimpleCoreBudget.updateData === 'function') {
        window.SimpleCoreBudget.updateData(budgetData);
      }
      renderConnectionDetails();
      renderAppsHub();
      renderDevicesAndLogs();
      renderSettingsForm();
      renderSettingsAppsToggles();
      applyAppEnabledStates();
    } catch (err) {
      console.warn('Dashboard refresh error:', err.message);
    }
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  function formatTimeAgo(ts) {
    if (!ts) return 'Never';
    const diff = Date.now() - ts;
    if (diff < 60000) return 'Just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return new Date(ts).toLocaleDateString();
  }

  function formatUptime(sec) {
    if (sec < 60) return `${sec}s`;
    if (sec < 3600) return `${Math.floor(sec / 60)}m`;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${h}h ${m}m`;
  }

  function renderHeaderAndStats() {
    if (!serverInfo) return;
    el('header-server-name').textContent = serverInfo.serverName || 'Simple Core';

    const totalItems = shoppingItems.length;
    if (el('tab-pill-shopping')) el('tab-pill-shopping').textContent = totalItems;

    const devices = serverInfo.devices || [];
    const apps = serverInfo.apps || [];
    const enabledApps = apps.filter(a => a.enabled !== false);
    const activeAppCount = enabledApps.filter(a =>
      (a.totalItems || 0) > 0 || devices.some(d => d.appId === a.appId)
    ).length;

    if (el('stat-active-apps')) {
      el('stat-active-apps').textContent = `${enabledApps.length} / ${Math.max(apps.length, 3)}`;
    }
    if (el('stat-active-apps-sub')) {
      el('stat-active-apps-sub').textContent = activeAppCount > 0
        ? `${activeAppCount} syncing • ${enabledApps.length} enabled`
        : `${enabledApps.length} enabled in Settings`;
    }
    if (el('tab-pill-apps')) {
      el('tab-pill-apps').textContent = enabledApps.length;
    }

    el('stat-devices-count').textContent = devices.length;
    el('tab-pill-devices').textContent = devices.length;
    el('stat-last-sync').textContent = devices.length > 0
      ? `Last sync: ${formatTimeAgo(devices[0].lastSyncAt)}`
      : 'No devices paired yet';

    const totalTombstones = apps.reduce((sum, a) => sum + (a.tombstonesCount || 0), 0);

    const chatApp = apps.find(a => a.appId === 'simple-chat');
    if (el('tab-pill-chat')) {
      el('tab-pill-chat').textContent = chatApp ? (chatApp.totalItems || 0) : 0;
    }

    el('stat-total-syncs').textContent = serverInfo.totalSyncCount || 0;
    el('stat-tombstones').textContent = `${totalTombstones} tombstone${totalTombstones === 1 ? '' : 's'} tracked`;

    el('stat-db-size').textContent = formatBytes(serverInfo.dbFileSizeBytes);
    el('stat-uptime').textContent = `Uptime: ${formatUptime(serverInfo.uptimeSeconds || 0)}`;

    // Security banner & shield telemetry
    const sec = serverInfo.security || {};
    const warnBanner = el('security-warning-banner');
    if (warnBanner) {
      warnBanner.classList.toggle('hidden', !sec.usingDefaultKey);
    }
    const shieldBadge = el('security-shield-badge');
    if (shieldBadge) {
      const blocked = sec.totalBlockedAttacks || 0;
      shieldBadge.textContent = blocked > 0
        ? `🛡️ Shield Active (${blocked} blocked)`
        : '🛡️ Shield Active';
    }
  }

  function renderShoppingList() {
    const listEl = el('shopping-items-list');
    const emptyEl = el('shopping-empty-state');
    const emptySearchEl = el('shopping-empty-search');
    const emptySearchDesc = el('shopping-empty-search-desc');
    const summaryEl = el('ssl-items-summary');
    if (!listEl) return;

    listEl.classList.toggle('compact-view', compactView);
    const compactBtn = el('btn-ssl-compact');
    if (compactBtn) compactBtn.classList.toggle('active', compactView);

    const total = shoppingItems.length;
    const completedCount = shoppingItems.filter(i => i.completed).length;
    const pendingCount = total - completedCount;

    const query = shoppingSearch.trim().toLowerCase();

    if (summaryEl) {
      if (total === 0) {
        summaryEl.textContent = '0 items';
      } else if (query) {
        const matchCount = shoppingItems.filter(i => i.text.toLowerCase().includes(query)).length;
        summaryEl.textContent = `${matchCount} / ${total}`;
      } else if (pendingCount === 0) {
        summaryEl.textContent = 'All done! 🎉';
      } else {
        summaryEl.textContent = `${pendingCount} remaining of ${total}`;
      }
    }

    const filtered = shoppingItems.filter(item => {
      if (hideCompleted && item.completed) return false;
      if (query && !item.text.toLowerCase().includes(query)) return false;
      return true;
    });

    // Sort active items first, crossed items below
    filtered.sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = '';
      listEl.classList.add('hidden');
      if (query) {
        emptyEl.classList.add('hidden');
        if (emptySearchEl) emptySearchEl.classList.remove('hidden');
        if (emptySearchDesc) emptySearchDesc.textContent = `No items match "${shoppingSearch.trim()}".`;
      } else {
        if (emptySearchEl) emptySearchEl.classList.add('hidden');
        emptyEl.classList.remove('hidden');
      }
      return;
    }

    listEl.classList.remove('hidden');
    emptyEl.classList.add('hidden');
    if (emptySearchEl) emptySearchEl.classList.add('hidden');

    listEl.innerHTML = filtered.map(item => `
      <li class="shopping-item ${item.completed ? 'completed' : ''}" data-id="${escapeHtml(item.id)}">
        <div class="shopping-item-left">
          <div class="check-circle" aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
          </div>
          <span class="shopping-item-text">${escapeHtml(item.text)}</span>
        </div>
        <div class="shopping-item-actions">
          <button type="button" class="item-btn edit" title="Edit" aria-label="Edit ${escapeHtml(item.text)}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 20h9"></path>
              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
            </svg>
          </button>
          <button type="button" class="item-btn delete" title="Delete" aria-label="Delete ${escapeHtml(item.text)}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
          </button>
        </div>
      </li>
    `).join('');
  }

  function getBaseServerUrl() {
    const savedHost = localStorage.getItem(STORAGE_KEYS.QR_HOST);
    if (savedHost && savedHost.trim()) return savedHost.trim().replace(/\/+$/, '');
    return window.location.origin;
  }

  function renderConnectionDetails() {
    const baseUrl = getBaseServerUrl();
    const endpointSel = el('quick-endpoint-app-select');
    const selectedAppId = (endpointSel && endpointSel.value) || 'shopping-list';

    if (el('quick-server-url')) el('quick-server-url').textContent = baseUrl;
    if (el('quick-sync-endpoint')) el('quick-sync-endpoint').textContent = `${baseUrl}/api/v1/sync/${selectedAppId}`;
    if (el('quick-sync-key')) el('quick-sync-key').textContent = showSyncKeyPlain ? syncKey : '•'.repeat(Math.min(16, Math.max(8, syncKey.length)));
    if (el('btn-toggle-key-vis')) el('btn-toggle-key-vis').textContent = showSyncKeyPlain ? 'Hide' : 'Show';

    if (el('api-curl-example')) {
      el('api-curl-example').textContent =
`# Sync Shopping List items with Simple Core:
curl -X POST "${baseUrl}/api/v1/sync/shopping-list" \\
  -H "Content-Type: application/json" \\
  -H "X-Sync-Key: ${syncKey}" \\
  -d '{"deviceName":"My Phone","items":[{"id":"item_1","text":"Organic Eggs","completed":false,"createdAt":${Date.now()},"updatedAt":${Date.now()}}],"deletedMap":{}}'`;
    }
  }

  const HUB_APP_META = {
    'shopping-list': {
      tabId: 'tab-shopping',
      openLabel: 'Open List',
      unitLabel: 'item',
      androidUrl: 'https://play.google.com/store/apps/details?id=com.simpleshoppinglist_v1',
      androidLabel: 'Android (Google Play)',
      iosUrl: '',
      iosLabel: 'iOS (Coming Soon)',
      tagline: 'Fast, conflict-free grocery & shopping lists shared across every device in your household.',
      features: [
        'Instant bidirectional sync between phones, tablets, and this Simple Core web dashboard',
        'Smart Last-Write-Wins conflict merging with 30-day deletion tombstones so items never resurrect',
        'One-tap check-off, compact list mode, search, and JSON backup import/export',
        '100% private and self-hosted on your own TrueNAS or Docker server'
      ]
    },
    'budget-tracker': {
      tabId: 'tab-budget',
      openLabel: 'Open Insights',
      unitLabel: 'entry',
      unitPlural: 'entries',
      androidUrl: 'https://play.google.com/store/apps/details?id=com.simplebudgettracker_v1',
      androidLabel: 'Android (Google Play)',
      iosUrl: '',
      iosLabel: 'iOS (Coming Soon)',
      tagline: 'Minimalist monthly expense & income tracker paired with deep financial analytics and multi-currency Base Savings.',
      features: [
        '12-month cashflow charts, category distribution donut, weekday patterns, and top merchants',
        'Detailed Base Savings breakdown (Cash, Bank, ETF, Stocks, Crypto, Gold, Deposits)',
        'Automatic daily FX rate conversion that recalculates foreign-currency savings in your chosen currency',
        'Full filterable transaction ledger and CSV/JSON export synced with the mobile app'
      ]
    },
    'simple-chat': {
      tabId: 'tab-chat',
      openLabel: 'Open Chat',
      unitLabel: 'message',
      androidUrl: 'https://github.com/bolaykim/simple-core/releases',
      androidLabel: 'Android (APK / Web)',
      iosUrl: '',
      iosLabel: 'iOS (Coming Soon)',
      tagline: 'Private, self-hosted family or household common chat room running right inside Simple Core.',
      features: [
        'Real-time messaging hosted entirely on your own server with zero third-party cloud accounts',
        'Accessible directly from this dashboard, full-screen browser view, or the companion Android APK',
        'Quick QR code pairing using your existing Simple Core Sync Key',
        'Isolated sync namespace (/api/v1/sync/simple-chat) backed up with your server snapshots'
      ]
    }
  };

  function isAppEnabled(appId) {
    if (!serverInfo) return true;
    const map = serverInfo.enabledApps || {};
    return map[appId] !== false;
  }

  async function setAppEnabled(appId, enabled) {
    try {
      await apiFetch('/api/v1/settings', {
        method: 'POST',
        body: JSON.stringify({ enabledApps: { [appId]: Boolean(enabled) } })
      });
      await refreshAll();
      const appObj = (serverInfo && serverInfo.apps || []).find(a => a.appId === appId);
      const label = appObj ? appObj.name : appId;
      showToast(`${label} ${enabled ? 'enabled' : 'disabled'}`);
    } catch (err) {
      showToast('Failed to update app status: ' + err.message);
    }
  }

  function renderAppsHub() {
    const container = el('apps-hub-grid');
    if (!container || !serverInfo) return;

    const devices = serverInfo.devices || [];
    const apps = [...(serverInfo.apps || [])].sort((a, b) => {
      const aEnabled = a.enabled !== false ? 1 : 0;
      const bEnabled = b.enabled !== false ? 1 : 0;
      if (aEnabled !== bEnabled) return bEnabled - aEnabled;
      const aActive = ((a.totalItems || 0) > 0 || devices.some(d => d.appId === a.appId)) ? 1 : 0;
      const bActive = ((b.totalItems || 0) > 0 || devices.some(d => d.appId === b.appId)) ? 1 : 0;
      return bActive - aActive;
    });

    container.innerHTML = apps.map(app => {
      const meta = HUB_APP_META[app.appId] || {};
      const appDevices = devices.filter(d => d.appId === app.appId);
      const count = app.totalItems || 0;
      const enabled = app.enabled !== false;
      const isActive = enabled && (count > 0 || appDevices.length > 0);
      const unit = count === 1 ? (meta.unitLabel || 'record') : (meta.unitPlural || `${meta.unitLabel || 'record'}s`);

      let statusBadge;
      if (!enabled) {
        statusBadge = `<span class="hub-status-pill disabled">Disabled</span>`;
      } else if (isActive) {
        statusBadge = `<span class="hub-status-pill active"><span class="hub-status-dot"></span>Active</span>`;
      } else {
        statusBadge = `<span class="hub-status-pill idle">Enabled • Not synced</span>`;
      }

      const statsParts = enabled
        ? [`${count} ${unit}`]
        : ['Disabled in Settings • Synced data preserved'];
      if (enabled && appDevices.length > 0) {
        statsParts.push(`${appDevices.length} device${appDevices.length === 1 ? '' : 's'}`);
      }
      if (enabled && app.lastSyncedAt) {
        statsParts.push(`Synced ${formatTimeAgo(app.lastSyncedAt)}`);
      }

      const androidLink = meta.androidUrl
        ? `<a href="${escapeHtml(meta.androidUrl)}" target="_blank" rel="noopener noreferrer" class="store-pill android">🤖 ${escapeHtml(meta.androidLabel || 'Android')}</a>`
        : `<span class="store-pill disabled">🤖 Android (Coming Soon)</span>`;

      const iosLink = meta.iosUrl
        ? `<a href="${escapeHtml(meta.iosUrl)}" target="_blank" rel="noopener noreferrer" class="store-pill ios">🍎 ${escapeHtml(meta.iosLabel || 'iOS')}</a>`
        : `<span class="store-pill disabled" title="iOS release coming soon">🍎 ${escapeHtml(meta.iosLabel || 'iOS (Coming Soon)')}</span>`;

      let actionButtons = '';
      if (!enabled) {
        actionButtons = `
          <button type="button" class="btn btn-primary btn-sm btn-hub-enable" data-enable-app="${escapeHtml(app.appId)}">Enable</button>
          ${meta.tabId ? `<button type="button" class="btn btn-ghost btn-sm btn-hub-open" data-open-tab="${escapeHtml(meta.tabId)}">About →</button>` : ''}
        `;
      } else {
        actionButtons = `
          ${meta.tabId ? `<button type="button" class="btn btn-primary btn-sm btn-hub-open" data-open-tab="${escapeHtml(meta.tabId)}">${escapeHtml(meta.openLabel || 'Open')} →</button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm btn-hub-pair" data-pair-app="${escapeHtml(app.appId)}">📱 Pair</button>
        `;
      }

      return `
        <div class="hub-app-card ${isActive ? 'is-active' : ''} ${!enabled ? 'is-disabled' : ''}">
          <div class="hub-app-header">
            <div class="hub-app-identity">
              <div class="app-hub-icon">${app.icon || '📦'}</div>
              <div class="hub-app-title-wrap">
                <div class="hub-app-title-row">
                  <h3>${escapeHtml(app.name)}</h3>
                  ${statusBadge}
                </div>
                <p class="card-subtitle">${escapeHtml(app.description || '')}</p>
              </div>
            </div>
            <div class="hub-app-actions">
              ${actionButtons}
            </div>
          </div>

          <div class="hub-app-footer">
            <div class="hub-app-telemetry">${escapeHtml(statsParts.join(' • '))}</div>
            <div class="hub-store-links">
              ${androidLink}
              ${iosLink}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderSettingsAppsToggles() {
    const container = el('settings-apps-toggles');
    if (!container || !serverInfo) return;

    const apps = serverInfo.apps || [];
    container.innerHTML = apps.map(app => {
      const enabled = app.enabled !== false;
      const meta = HUB_APP_META[app.appId] || {};
      return `
        <div class="settings-app-row">
          <div class="settings-app-info">
            <div class="app-hub-icon settings-app-icon">${app.icon || '📦'}</div>
            <div>
              <div class="device-title">${escapeHtml(app.name)}</div>
              <div class="device-sub">${escapeHtml(meta.tagline || app.description || '')}</div>
            </div>
          </div>
          <label class="toggle-switch" title="${enabled ? 'Disable' : 'Enable'} ${escapeHtml(app.name)}">
            <input type="checkbox" class="toggle-app-enabled" data-app-id="${escapeHtml(app.appId)}" ${enabled ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      `;
    }).join('');
  }

  function applyAppEnabledStates() {
    if (!serverInfo) return;
    const apps = serverInfo.apps || [];

    ['shopping-list', 'budget-tracker', 'simple-chat'].forEach(appId => {
      const enabled = isAppEnabled(appId);
      const meta = HUB_APP_META[appId] || {};
      const appObj = apps.find(a => a.appId === appId) || { name: appId, icon: '📦', description: '' };

      // Update nav tab appearance (remains clickable so users see the explainer)
      if (meta.tabId) {
        const navBtn = document.querySelector(`.nav-tab[data-tab="${meta.tabId}"]`);
        if (navBtn) {
          navBtn.classList.toggle('is-disabled-app', !enabled);
        }
      }

      const activeEl = el(`app-active-${appId}`);
      const disabledEl = el(`app-disabled-${appId}`);
      if (activeEl) activeEl.classList.toggle('hidden', !enabled);
      if (disabledEl) {
        disabledEl.classList.toggle('hidden', enabled);
        if (!enabled) {
          const featuresHtml = (meta.features || []).map(f => `<li>${escapeHtml(f)}</li>`).join('');
          const androidLink = meta.androidUrl
            ? `<a href="${escapeHtml(meta.androidUrl)}" target="_blank" rel="noopener noreferrer" class="store-pill android">🤖 ${escapeHtml(meta.androidLabel || 'Android')}</a>`
            : '';
          const iosLink = meta.iosUrl
            ? `<a href="${escapeHtml(meta.iosUrl)}" target="_blank" rel="noopener noreferrer" class="store-pill ios">🍎 ${escapeHtml(meta.iosLabel || 'iOS')}</a>`
            : `<span class="store-pill disabled">🍎 ${escapeHtml(meta.iosLabel || 'iOS (Coming Soon)')}</span>`;

          disabledEl.innerHTML = `
            <div class="card app-explainer-card">
              <div class="app-explainer-badge">Currently Disabled</div>
              <div class="app-explainer-icon">${appObj.icon || '📦'}</div>
              <h2>${escapeHtml(appObj.name)}</h2>
              <p class="app-explainer-tagline">${escapeHtml(meta.tagline || appObj.description || '')}</p>
              ${featuresHtml ? `<ul class="app-explainer-features">${featuresHtml}</ul>` : ''}
              <div class="app-explainer-actions">
                <button type="button" class="btn btn-primary btn-enable-from-explainer" data-enable-app="${escapeHtml(appId)}">
                  ✅ Enable ${escapeHtml(appObj.name)}
                </button>
                <button type="button" class="btn btn-secondary btn-jump-settings-from-explainer">
                  ⚙️ Manage in Settings
                </button>
              </div>
              <div class="app-explainer-stores">
                <span>Companion Mobile Apps:</span>
                <div class="hub-store-links">
                  ${androidLink}
                  ${iosLink}
                </div>
              </div>
            </div>
          `;
        }
      }

      // If Simple Chat is disabled, unload iframe so it uses zero resources
      if (appId === 'simple-chat' && !enabled) {
        const frame = el('simple-chat-frame');
        if (frame && frame.src) {
          frame.removeAttribute('src');
          frame.removeAttribute('data-loaded-key');
        }
      }
    });
  }

  function renderDevicesAndLogs() {
    if (!serverInfo) return;
    const devContainer = el('devices-list-container');
    const logContainer = el('sync-logs-container');

    const devices = serverInfo.devices || [];
    if (devices.length === 0) {
      devContainer.innerHTML = `<div class="empty-state"><p>No devices have synced yet. Click <strong>Pair Device</strong> or run the <strong>Simulate Phone Sync Test</strong>.</p></div>`;
    } else {
      devContainer.innerHTML = devices.map(d => `
        <div class="device-row">
          <div>
            <div class="device-title">📱 ${escapeHtml(d.deviceName)}</div>
            <div class="device-sub">App: <code>${escapeHtml(d.appId)}</code> &bull; IP: ${escapeHtml(d.ip || 'local')} &bull; Syncs: ${d.syncCount || 1} &bull; Last seen: ${formatTimeAgo(d.lastSyncAt)}</div>
          </div>
          <button type="button" class="btn btn-ghost btn-sm btn-remove-device" data-device-id="${escapeHtml(d.deviceId)}">Remove</button>
        </div>
      `).join('');
    }

    const logs = serverInfo.syncLogs || [];
    if (logs.length === 0) {
      logContainer.innerHTML = `<div class="empty-state"><p>No sync activity recorded yet.</p></div>`;
    } else {
      logContainer.innerHTML = logs.slice(0, 25).map(l => `
        <div class="log-row">
          <div>
            <div class="device-title">${escapeHtml(l.action)}</div>
            <div class="log-sub">${escapeHtml(l.deviceName)} &bull; <code>${escapeHtml(l.appId)}</code></div>
          </div>
          <span class="log-sub">${formatTimeAgo(l.timestamp)}</span>
        </div>
      `).join('');
    }
  }

  function renderSettingsForm() {
    if (!serverInfo) return;
    const nameInput = el('input-server-name');
    const keyInput = el('input-new-sync-key');
    if (document.activeElement !== nameInput) {
      nameInput.value = serverInfo.serverName || 'Simple Core (TrueNAS)';
    }
    if (document.activeElement !== keyInput) {
      keyInput.value = syncKey;
    }
    if (serverInfo.dataDir) {
      el('settings-data-dir').textContent = `${serverInfo.dataDir}/simple-core-db.json`;
    }
    const ver = serverInfo.version || '1.1.0';
    if (el('settings-version-pill')) {
      el('settings-version-pill').textContent = `v${ver}`;
    }
    if (el('settings-about-version')) {
      el('settings-about-version').textContent = `Version ${ver}`;
    }
  }

  // --- QR Code Pairing Modal ---
  function openPairModal(targetApp) {
    if (targetApp === 'budget-tracker' || targetApp === 'shopping-list' || targetApp === 'simple-chat') {
      pairTargetApp = targetApp;
    }
    const modal = el('pair-modal');
    const hostInput = el('qr-host-override');
    hostInput.value = getBaseServerUrl();
    document.querySelectorAll('.pair-app-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.app === pairTargetApp);
    });
    updateQrCodeDisplay();
    modal.classList.remove('hidden');
  }

  function updateQrCodeDisplay() {
    const hostUrl = (el('qr-host-override').value.trim() || window.location.origin).replace(/\/+$/, '');
    localStorage.setItem(STORAGE_KEYS.QR_HOST, hostUrl);
    renderConnectionDetails();

    const serverName = (serverInfo && serverInfo.serverName) || 'Simple Core';
    const qrPayload = `${hostUrl}/pair#app=${encodeURIComponent(pairTargetApp)}&url=${encodeURIComponent(hostUrl)}&key=${encodeURIComponent(syncKey)}&name=${encodeURIComponent(serverName)}`;

    el('modal-sync-key-display').textContent = syncKey;
    el('modal-endpoint-display').textContent = `${hostUrl}/api/v1/sync/${pairTargetApp}`;

    try {
      el('qr-svg-container').innerHTML = window.SimpleQR.toSVG(qrPayload);
    } catch (err) {
      el('qr-svg-container').textContent = 'URL too long for QR';
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // --- Event Listeners ---
  function setupEvents() {
    // Tabs navigation
    function switchTab(tabId) {
      document.querySelectorAll('.nav-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.tab === tabId);
      });
      document.querySelectorAll('.tab-panel').forEach(p => {
        p.classList.toggle('active', p.id === tabId);
      });
      if (tabId === 'tab-chat') {
        ensureChatFrameLoaded();
      }
    }

    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Hub app cards: Open tab, Pair app, or Enable disabled app
    const hubGrid = el('apps-hub-grid');
    if (hubGrid) {
      hubGrid.addEventListener('click', (e) => {
        const openBtn = e.target.closest('.btn-hub-open');
        const pairBtn = e.target.closest('.btn-hub-pair');
        const enableBtn = e.target.closest('.btn-hub-enable');
        if (openBtn && openBtn.dataset.openTab) {
          switchTab(openBtn.dataset.openTab);
        } else if (pairBtn && pairBtn.dataset.pairApp) {
          openPairModal(pairBtn.dataset.pairApp);
        } else if (enableBtn && enableBtn.dataset.enableApp) {
          setAppEnabled(enableBtn.dataset.enableApp, true);
        }
      });
    }

    // Settings: Enable/Disable Simple Series Apps toggles
    const settingsAppsToggles = el('settings-apps-toggles');
    if (settingsAppsToggles) {
      settingsAppsToggles.addEventListener('change', (e) => {
        const toggle = e.target.closest('.toggle-app-enabled');
        if (!toggle || !toggle.dataset.appId) return;
        setAppEnabled(toggle.dataset.appId, toggle.checked);
      });
    }

    // Disabled App Explainer views: Enable button & Manage in Settings button
    const dashMain = el('dashboard-main');
    if (dashMain) {
      dashMain.addEventListener('click', (e) => {
        const enableBtn = e.target.closest('.btn-enable-from-explainer');
        const settingsBtn = e.target.closest('.btn-jump-settings-from-explainer');
        if (enableBtn && enableBtn.dataset.enableApp) {
          setAppEnabled(enableBtn.dataset.enableApp, true);
        } else if (settingsBtn) {
          switchTab('tab-settings');
        }
      });
    }

    // Hub quick jump buttons (Devices & Log, Settings)
    document.querySelectorAll('.hub-nav-jump').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.dataset.jumpTab) switchTab(btn.dataset.jumpTab);
      });
    });

    // Hub endpoint selector
    const endpointAppSelect = el('quick-endpoint-app-select');
    if (endpointAppSelect) {
      endpointAppSelect.addEventListener('change', () => renderConnectionDetails());
    }

    function ensureChatFrameLoaded() {
      if (!isAppEnabled('simple-chat')) return;
      const frame = el('simple-chat-frame');
      const fullBtn = el('btn-open-chat-fullscreen');
      const baseUrl = window.location.origin.replace(/\/+$/, '');
      const chatUrl = `/chat/?server=${encodeURIComponent(baseUrl)}&key=${encodeURIComponent(syncKey)}`;
      if (fullBtn) fullBtn.setAttribute('href', chatUrl);
      if (frame && frame.getAttribute('data-loaded-key') !== syncKey) {
        frame.src = chatUrl;
        frame.setAttribute('data-loaded-key', syncKey);
      }
    }

    if (el('btn-pair-simple-chat')) {
      el('btn-pair-simple-chat').addEventListener('click', () => openPairModal('simple-chat'));
    }

    // Header buttons
    el('btn-toggle-theme').addEventListener('click', toggleTheme);
    el('btn-refresh-dashboard').addEventListener('click', () => {
      refreshAll();
      showToast('Refreshed Simple Core status');
    });

    const btnOneClickSecure = el('btn-oneclick-secure-key');
    if (btnOneClickSecure) {
      btnOneClickSecure.addEventListener('click', async () => {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
        const randBytes = new Uint8Array(20);
        window.crypto.getRandomValues(randBytes);
        let newKey = 'sc-';
        for (let i = 0; i < randBytes.length; i++) {
          newKey += chars.charAt(randBytes[i] % chars.length);
        }
        try {
          const res = await apiFetch('/api/v1/settings', {
            method: 'POST',
            body: JSON.stringify({
              serverName: (serverInfo && serverInfo.serverName) || 'Simple Core (TrueNAS)',
              newSyncKey: newKey
            })
          });
          syncKey = res.syncKey;
          localStorage.setItem(STORAGE_KEYS.SYNC_KEY, syncKey);
          showSyncKeyPlain = true;
          await refreshAll();
          try { await navigator.clipboard.writeText(syncKey); } catch (e) {}
          showToast('Strong Sync Key generated, saved & copied to clipboard!');
          openPairModal();
        } catch (err) {
          showToast('Failed to update Sync Key: ' + err.message);
        }
      });
    }

    // Auth unlock form
    el('auth-unlock-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = el('auth-key-input').value.trim();
      if (!val) return;
      syncKey = val;
      localStorage.setItem(STORAGE_KEYS.SYNC_KEY, syncKey);
      await refreshAll();
    });

    // Shopping List Add Item
    el('shopping-add-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = el('shopping-item-input');
      const text = input.value.trim();
      if (!text) return;
      try {
        await apiFetch('/api/v1/shopping-list/items', {
          method: 'POST',
          body: JSON.stringify({ text })
        });
        input.value = '';
        await refreshAll();
        showToast(`Added "${text}"`);
      } catch (err) {
        showToast(err.message);
      }
    });

    // App-style Search, Sync, Compact View & Eye Toggle Controls
    function toggleSslSearch(open) {
      isSearchOpen = open !== undefined ? Boolean(open) : !isSearchOpen;
      el('ssl-filter-default').classList.toggle('hidden', isSearchOpen);
      el('ssl-search-expanded').classList.toggle('hidden', !isSearchOpen);
      const sInput = el('shopping-search-input');
      if (isSearchOpen) {
        sInput.value = '';
        shoppingSearch = '';
        sInput.focus();
      } else {
        sInput.value = '';
        shoppingSearch = '';
        renderShoppingList();
      }
    }

    if (el('btn-ssl-toggle-search')) {
      el('btn-ssl-toggle-search').addEventListener('click', () => toggleSslSearch(true));
    }
    if (el('btn-ssl-close-search')) {
      el('btn-ssl-close-search').addEventListener('click', () => toggleSslSearch(false));
    }
    if (el('btn-ssl-clear-search')) {
      el('btn-ssl-clear-search').addEventListener('click', () => toggleSslSearch(false));
    }
    el('shopping-search-input').addEventListener('input', (e) => {
      shoppingSearch = e.target.value;
      renderShoppingList();
    });

    if (el('btn-ssl-sync')) {
      el('btn-ssl-sync').addEventListener('click', async () => {
        await refreshAll();
        showToast('Synced successfully! 🎉');
      });
    }

    if (el('btn-ssl-compact')) {
      el('btn-ssl-compact').addEventListener('click', () => {
        compactView = !compactView;
        localStorage.setItem(STORAGE_KEYS.COMPACT, String(compactView));
        renderShoppingList();
        showToast(compactView ? 'Compact view enabled' : 'Compact view disabled');
      });
    }

    if (el('btn-ssl-hide-completed')) {
      el('btn-ssl-hide-completed').addEventListener('click', () => {
        hideCompleted = !hideCompleted;
        el('ssl-eye-open').classList.toggle('hidden', hideCompleted);
        el('ssl-eye-closed').classList.toggle('hidden', !hideCompleted);
        el('btn-ssl-hide-completed').classList.toggle('active', hideCompleted);
        el('btn-ssl-hide-completed').title = hideCompleted ? 'Show crossed items' : 'Hide crossed items';
        renderShoppingList();
        showToast(hideCompleted ? 'Crossed items hidden' : 'Crossed items visible');
      });
    }

    // Shopping List Item Click (Toggle / Edit / Delete)
    el('shopping-items-list').addEventListener('click', async (e) => {
      const li = e.target.closest('.shopping-item');
      if (!li) return;
      const itemId = li.dataset.id;
      const item = shoppingItems.find(i => i.id === itemId);
      if (!item) return;

      if (e.target.closest('.item-btn.delete')) {
        e.stopPropagation();
        try {
          await apiFetch(`/api/v1/shopping-list/items/${encodeURIComponent(itemId)}`, {
            method: 'DELETE'
          });
          await refreshAll();
          showToast(`Deleted "${item.text}"`);
        } catch (err) {
          showToast(err.message);
        }
        return;
      }

      if (e.target.closest('.item-btn.edit')) {
        e.stopPropagation();
        editingItemId = itemId;
        el('edit-item-text').value = item.text;
        el('edit-item-modal').classList.remove('hidden');
        el('edit-item-text').focus();
        return;
      }

      // Toggle completed
      try {
        await apiFetch(`/api/v1/shopping-list/items/${encodeURIComponent(itemId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ completed: !item.completed })
        });
        await refreshAll();
      } catch (err) {
        showToast(err.message);
      }
    });

    // Edit Modal
    el('btn-close-edit-modal').addEventListener('click', () => el('edit-item-modal').classList.add('hidden'));
    el('btn-cancel-edit-item').addEventListener('click', () => el('edit-item-modal').classList.add('hidden'));
    el('edit-item-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = el('edit-item-text').value.trim();
      if (!text || !editingItemId) return;
      try {
        await apiFetch(`/api/v1/shopping-list/items/${encodeURIComponent(editingItemId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ text })
        });
        el('edit-item-modal').classList.add('hidden');
        await refreshAll();
        showToast('Item updated');
      } catch (err) {
        showToast(err.message);
      }
    });

    // Bulk Actions
    el('btn-uncheck-all').addEventListener('click', async () => {
      try {
        const res = await apiFetch('/api/v1/shopping-list/actions', {
          method: 'POST',
          body: JSON.stringify({ action: 'uncheck-all' })
        });
        await refreshAll();
        showToast(`Reset ${res.resetCount} item(s) to buy`);
      } catch (err) {
        showToast(err.message);
      }
    });

    el('btn-clear-completed').addEventListener('click', async () => {
      const count = shoppingItems.filter(i => i.completed).length;
      if (count === 0) {
        showToast('No crossed items to clear');
        return;
      }
      if (!confirm(`Remove ${count} crossed-off item${count > 1 ? 's' : ''}?`)) return;
      try {
        const res = await apiFetch('/api/v1/shopping-list/actions', {
          method: 'POST',
          body: JSON.stringify({ action: 'clear-completed' })
        });
        await refreshAll();
        showToast(`Cleared ${res.clearedCount} item(s)`);
      } catch (err) {
        showToast(err.message);
      }
    });

    if (el('btn-clear-all-items')) {
      el('btn-clear-all-items').addEventListener('click', async () => {
        if (shoppingItems.length === 0) {
          showToast('List is already empty');
          return;
        }
        if (!confirm('Are you sure you want to clear all items?')) return;
        try {
          await apiFetch('/api/v1/shopping-list/actions', {
            method: 'POST',
            body: JSON.stringify({ action: 'clear-all' })
          });
          await refreshAll();
          showToast('All items cleared');
        } catch (err) {
          showToast(err.message);
        }
      });
    }

    // Quick Connection Copy & Visibility
    el('btn-toggle-key-vis').addEventListener('click', () => {
      showSyncKeyPlain = !showSyncKeyPlain;
      renderConnectionDetails();
    });

    el('btn-copy-sync-key').addEventListener('click', () => {
      navigator.clipboard.writeText(syncKey);
      showToast('Sync Key copied to clipboard!');
    });

    document.querySelectorAll('[data-copy-target]').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetEl = el(btn.dataset.copyTarget);
        if (targetEl) {
          navigator.clipboard.writeText(targetEl.textContent);
          showToast('Copied to clipboard!');
        }
      });
    });

    // Pair Modal
    el('btn-open-pair-modal').addEventListener('click', () => openPairModal());
    el('btn-show-qr-inline').addEventListener('click', () => {
      const sel = el('quick-endpoint-app-select');
      openPairModal((sel && sel.value) || 'shopping-list');
    });
    el('btn-close-pair-modal').addEventListener('click', () => el('pair-modal').classList.add('hidden'));
    el('qr-host-override').addEventListener('input', updateQrCodeDisplay);
    document.querySelectorAll('.pair-app-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        pairTargetApp = btn.dataset.app || 'shopping-list';
        document.querySelectorAll('.pair-app-btn').forEach(b => b.classList.toggle('active', b === btn));
        updateQrCodeDisplay();
      });
    });

    // Export / Import Shopping List JSON
    el('btn-export-shopping-json').addEventListener('click', () => {
      const backup = {
        app: 'Simple Shopping List',
        version: '1.0.6',
        exportedAt: new Date().toISOString(),
        items: shoppingItems
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `shopping-list-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Shopping List JSON downloaded');
    });

    el('input-import-shopping-json').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          const res = await apiFetch('/api/v1/restore', {
            method: 'POST',
            body: JSON.stringify(parsed)
          });
          await refreshAll();
          showToast(`Imported & merged ${res.importedCount} items!`);
        } catch (err) {
          showToast('Failed to import JSON: ' + err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    // Simulate Phone Sync Test
    el('btn-simulate-phone-sync').addEventListener('click', async () => {
      const sampleGroceries = ['Avocados', 'Sourdough Bread', 'Oat Milk', 'Espresso Beans', 'Cherry Tomatoes', 'Olive Oil'];
      const pick = sampleGroceries[Math.floor(Math.random() * sampleGroceries.length)];
      const now = Date.now();
      const testPayload = {
        deviceId: 'dev_test_android_phone',
        deviceName: 'My Android Phone (Test Sync)',
        items: [
          ...shoppingItems,
          {
            id: `item_${now}_sim`,
            text: `${pick} (Synced from Phone)`,
            completed: false,
            createdAt: now,
            updatedAt: now
          }
        ],
        deletedMap: {}
      };

      try {
        const res = await apiFetch('/api/v1/sync/shopping-list', {
          method: 'POST',
          body: JSON.stringify(testPayload)
        });
        await refreshAll();
        showToast(`Phone sync succeeded! Total items: ${res.items.length}`);
      } catch (err) {
        showToast('Sync test failed: ' + err.message);
      }
    });

    // Remove Device
    el('devices-list-container').addEventListener('click', async (e) => {
      const btn = e.target.closest('.btn-remove-device');
      if (!btn) return;
      const devId = btn.dataset.deviceId;
      try {
        await apiFetch(`/api/v1/devices/${encodeURIComponent(devId)}`, { method: 'DELETE' });
        await refreshAll();
        showToast('Device removed');
      } catch (err) {
        showToast(err.message);
      }
    });

    // Server Settings Form (CSPRNG random key generation)
    el('btn-generate-random-key').addEventListener('click', () => {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
      const randBytes = new Uint8Array(20);
      window.crypto.getRandomValues(randBytes);
      let out = 'sc-';
      for (let i = 0; i < randBytes.length; i++) {
        out += chars.charAt(randBytes[i] % chars.length);
      }
      el('input-new-sync-key').value = out;
    });

    el('server-settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const serverName = el('input-server-name').value.trim();
      const newSyncKey = el('input-new-sync-key').value.trim();
      try {
        const res = await apiFetch('/api/v1/settings', {
          method: 'POST',
          body: JSON.stringify({ serverName, newSyncKey })
        });
        syncKey = res.syncKey;
        localStorage.setItem(STORAGE_KEYS.SYNC_KEY, syncKey);
        await refreshAll();
        showToast('Server settings & Sync Key saved!');
      } catch (err) {
        showToast(err.message);
      }
    });

    // Full Server Backup & Restore
    el('btn-download-full-backup').addEventListener('click', async () => {
      try {
        const snapshot = await apiFetch('/api/v1/backup');
        const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `simple-core-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('Full server snapshot downloaded');
      } catch (err) {
        showToast(err.message);
      }
    });

    el('input-restore-full-backup').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          await apiFetch('/api/v1/restore', {
            method: 'POST',
            body: JSON.stringify(parsed)
          });
          await refreshAll();
          showToast('Snapshot restored successfully!');
        } catch (err) {
          showToast('Restore failed: ' + err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });
  }

  // --- Init ---
  initTheme();
  setupEvents();
  if (window.SimpleCoreBudget && typeof window.SimpleCoreBudget.init === 'function') {
    window.SimpleCoreBudget.init({
      apiFetch,
      showToast,
      refreshAll,
      openPairModal
    });
  }
  refreshAll();
})();
