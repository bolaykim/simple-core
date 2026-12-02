/**
 * Simple Core (SC v1) - Budget Tracker Data Insights, Base Savings & Ledger Module
 * Features:
 * - Clean 4-section sub-navigation: Overview, Base Savings, Patterns & Merchants, Ledger
 * - Detailed Base Savings breakdown (Cash, Bank, ETF, Stocks, Crypto, Gold, Deposits, Bonds)
 * - Automatic daily FX rate conversion against chosen currency
 * - 12-month Cashflow chart, Category Donut, Weekday pattern, Top Merchants & Full CRUD Ledger
 */
(() => {
  'use strict';

  const EXPENSE_CATEGORIES = [
    { id: 'food', emoji: '🍔', label: 'Food & Dining', color: '#f97316' },
    { id: 'groceries', emoji: '🛒', label: 'Groceries', color: '#10b981' },
    { id: 'transport', emoji: '🚗', label: 'Transport', color: '#3b82f6' },
    { id: 'bills', emoji: '💡', label: 'Bills & Utilities', color: '#eab308' },
    { id: 'housing', emoji: '🏠', label: 'Rent & Housing', color: '#8b5cf6' },
    { id: 'shopping', emoji: '🛍️', label: 'Shopping', color: '#ec4899' },
    { id: 'health', emoji: '🏥', label: 'Health & Medical', color: '#ef4444' },
    { id: 'entertainment', emoji: '🎬', label: 'Entertainment', color: '#06b6d4' },
    { id: 'other', emoji: '📦', label: 'Other', color: '#6b7280' }
  ];

  const INCOME_CATEGORIES = [
    { id: 'salary', emoji: '💼', label: 'Salary', color: '#10b981' },
    { id: 'freelance', emoji: '💻', label: 'Freelance', color: '#14b8a6' },
    { id: 'investments', emoji: '📈', label: 'Investments', color: '#22c55e' },
    { id: 'bonus', emoji: '🎁', label: 'Bonus & Gift', color: '#84cc16' },
    { id: 'rental', emoji: '🏠', label: 'Rental Income', color: '#059669' },
    { id: 'refund', emoji: '🔄', label: 'Refund', color: '#0ea5e9' },
    { id: 'other_income', emoji: '💰', label: 'Other Income', color: '#64748b' }
  ];

  const SAVINGS_TYPES = {
    cash: { id: 'cash', emoji: '💵', label: 'Cash', color: '#10b981' },
    bank: { id: 'bank', emoji: '🏦', label: 'Bank Account', color: '#3b82f6' },
    savings: { id: 'savings', emoji: '🐷', label: 'Savings', color: '#14b8a6' },
    etf: { id: 'etf', emoji: '📈', label: 'ETF / Index', color: '#8b5cf6' },
    stocks: { id: 'stocks', emoji: '📊', label: 'Stocks', color: '#6366f1' },
    crypto: { id: 'crypto', emoji: '🪙', label: 'Crypto', color: '#f59e0b' },
    gold: { id: 'gold', emoji: '🥇', label: 'Gold / Metals', color: '#eab308' },
    deposit: { id: 'deposit', emoji: '🔒', label: 'Term Deposit', color: '#0ea5e9' },
    bonds: { id: 'bonds', emoji: '📜', label: 'Bonds', color: '#06b6d4' },
    other: { id: 'other', emoji: '📦', label: 'Other', color: '#64748b' }
  };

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

  const CODE_TO_SYMBOL = {
    USD: '$', EUR: '€', GBP: '£', PLN: 'zł', TRY: '₺',
    JPY: '¥', CNY: '¥', INR: '₹', CHF: 'CHF ', SEK: 'kr',
    NOK: 'kr', DKK: 'kr', BRL: 'R$', CAD: 'CA$', AUD: 'A$'
  };

  const DEFAULT_FX_RATES = {
    USD: 1, EUR: 0.92, GBP: 0.79, PLN: 3.98, TRY: 34.5,
    JPY: 152, CNY: 7.25, INR: 84.5, CHF: 0.88, SEK: 10.8,
    NOK: 11.0, DKK: 6.86, BRL: 5.8, CAD: 1.40, AUD: 1.54
  };

  const ALL_CATEGORIES = [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES];
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  let items = [];
  let settings = {
    monthlyBudget: 1500,
    currentSavings: 5000,
    currency: '$',
    monthlyBudgetsByMonth: {},
    savingsAccounts: []
  };
  let fxRates = {
    base: 'USD',
    rates: { ...DEFAULT_FX_RATES },
    fetchedAt: 0,
    date: '',
    source: 'fallback',
    isFallback: true
  };
  let lastSyncedAt = 0;

  let activeSubtab = 'overview'; // 'overview' | 'savings' | 'analytics' | 'ledger'
  let selectedYear = new Date().getFullYear();
  let selectedMonth = 'all'; // 'all' or '0'..'11'
  let filterType = 'all';
  let filterCategory = 'all';
  let searchQuery = '';
  let editingEntryId = null;
  let editingSavingsAccountId = null;

  let apiFetchRef = null;
  let showToastRef = null;
  let refreshAllRef = null;
  let openPairModalRef = null;

  const el = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function currencyToCode(symOrCode) {
    const raw = String(symOrCode || '$').trim();
    if (CURRENCY_SYMBOL_TO_CODE[raw]) return CURRENCY_SYMBOL_TO_CODE[raw];
    const upper = raw.toUpperCase();
    if (CURRENCY_SYMBOL_TO_CODE[upper]) return CURRENCY_SYMBOL_TO_CODE[upper];
    if (/^[A-Z]{3}$/.test(upper)) return upper;
    return 'USD';
  }

  function getBaseCurrencyCode() {
    return currencyToCode(settings.currency || '$');
  }

  function getFxRate(fromCode, toCode) {
    const f = currencyToCode(fromCode);
    const t = currencyToCode(toCode);
    if (f === t) return 1;
    const rates = (fxRates && fxRates.rates) || DEFAULT_FX_RATES;
    const rf = Number(rates[f]);
    const rt = Number(rates[t]);
    if (!Number.isFinite(rf) || rf <= 0 || !Number.isFinite(rt) || rt <= 0) return 1;
    return rt / rf;
  }

  function convertToBaseCurrency(amount, fromCurrency) {
    const val = Number(amount) || 0;
    return val * getFxRate(fromCurrency, getBaseCurrencyCode());
  }

  function getSavingsTypeInfo(typeId) {
    return SAVINGS_TYPES[typeId] || SAVINGS_TYPES.other;
  }

  function getCatInfo(catId, type) {
    const list = type === 'income' ? INCOME_CATEGORIES : (type === 'expense' ? EXPENSE_CATEGORIES : ALL_CATEGORIES);
    return list.find(c => c.id === catId) ||
      ALL_CATEGORIES.find(c => c.id === catId) ||
      { id: catId || 'other', emoji: '📦', label: catId || 'Other', color: '#6b7280' };
  }

  function formatMoneyWithSymbol(amount, sym, compact = false) {
    const val = Number(amount) || 0;
    const neg = val < 0;
    const absVal = Math.abs(val);
    let numStr;
    if (compact && absVal >= 1000) {
      numStr = (absVal / 1000).toFixed(absVal >= 10000 ? 0 : 1) + 'k';
    } else {
      numStr = absVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    const suffixCurrencies = ['zł', 'kr'];
    const combined = suffixCurrencies.includes(sym) ? `${numStr} ${sym}` : `${sym}${numStr}`;
    return neg ? `-${combined}` : combined;
  }

  function formatMoney(amount, compact = false) {
    return formatMoneyWithSymbol(amount, settings.currency || '$', compact);
  }

  function formatNativeCurrency(amount, code) {
    const c = currencyToCode(code);
    const sym = CODE_TO_SYMBOL[c] || `${c} `;
    if (['SEK', 'NOK', 'DKK'].includes(c)) {
      return `${formatMoneyWithSymbol(amount, 'kr', false)} (${c})`;
    }
    return formatMoneyWithSymbol(amount, sym, false);
  }

  function getCalculatedBaseSavings() {
    if (Array.isArray(settings.savingsAccounts) && settings.savingsAccounts.length > 0) {
      const total = settings.savingsAccounts.reduce(
        (sum, acc) => sum + convertToBaseCurrency(acc.amount, acc.currency),
        0
      );
      return Math.round(total * 100) / 100;
    }
    return Number(settings.currentSavings) || 0;
  }

  function toMonthKey(year, monthIndex) {
    return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  }

  function getItemMonthParts(item) {
    if (item.monthKey && /^\d{4}-\d{2}$/.test(item.monthKey)) {
      const [y, m] = item.monthKey.split('-').map(n => parseInt(n, 10));
      return { year: y, month: m - 1 };
    }
    const d = new Date(item.createdAt || Date.now());
    return { year: d.getFullYear(), month: d.getMonth() };
  }

  function getBudgetForMonth(year, monthIndex) {
    const key = toMonthKey(year, monthIndex);
    if (settings.monthlyBudgetsByMonth && typeof settings.monthlyBudgetsByMonth[key] === 'number') {
      return settings.monthlyBudgetsByMonth[key];
    }
    return Number(settings.monthlyBudget) || 1500;
  }

  function switchSubtab(subtabId) {
    activeSubtab = subtabId;
    document.querySelectorAll('.budget-subtab').forEach(btn => {
      const active = btn.dataset.subtab === subtabId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('.budget-subpanel').forEach(panel => {
      panel.classList.toggle('active', panel.id === `budget-subtab-${subtabId}`);
    });
  }

  function populateFilterDropdowns() {
    const monthSel = el('budget-filter-month');
    if (monthSel && monthSel.options.length <= 1) {
      MONTH_FULL.forEach((name, idx) => {
        const opt = document.createElement('option');
        opt.value = String(idx);
        opt.textContent = name;
        monthSel.appendChild(opt);
      });
    }
    const catSel = el('budget-filter-category');
    if (catSel && catSel.options.length <= 1) {
      ALL_CATEGORIES.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = `${c.emoji} ${c.label}`;
        catSel.appendChild(opt);
      });
    }
  }

  function populateModalCategories(type, selectedId) {
    const sel = el('budget-entry-category');
    if (!sel) return;
    const list = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    sel.innerHTML = list.map(c => `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}>${c.emoji} ${escapeHtml(c.label)}</option>`).join('');
  }

  function updateData(data) {
    items = Array.isArray(data.items) ? data.items : [];
    const incomingSettings = (data.settings && typeof data.settings === 'object') ? data.settings : {};
    settings = {
      monthlyBudget: typeof incomingSettings.monthlyBudget === 'number' ? incomingSettings.monthlyBudget : 1500,
      currentSavings: typeof incomingSettings.currentSavings === 'number' ? incomingSettings.currentSavings : 5000,
      currency: incomingSettings.currency || '$',
      monthlyBudgetsByMonth: incomingSettings.monthlyBudgetsByMonth || {},
      savingsAccounts: Array.isArray(incomingSettings.savingsAccounts) ? incomingSettings.savingsAccounts : []
    };
    if (data.fxRates && typeof data.fxRates === 'object' && data.fxRates.rates) {
      fxRates = data.fxRates;
    }
    lastSyncedAt = data.lastSyncedAt || 0;

    const pill = el('tab-pill-budget');
    if (pill) pill.textContent = items.length;

    const sub = el('budget-sync-subtitle');
    if (sub) {
      sub.textContent = lastSyncedAt
        ? `${items.length} entries • Synced ${new Date(lastSyncedAt).toLocaleString()}`
        : 'Pair Simple Budget Tracker or add entries to begin';
    }

    renderAll();
  }

  function getYearItems(year) {
    return items.filter(i => getItemMonthParts(i).year === year);
  }

  function getScopeItems() {
    const yearItems = getYearItems(selectedYear);
    if (selectedMonth === 'all') return yearItems;
    const mIdx = parseInt(selectedMonth, 10);
    return yearItems.filter(i => getItemMonthParts(i).month === mIdx);
  }

  function getFilteredItems() {
    const q = searchQuery.trim().toLowerCase();
    return getScopeItems().filter(i => {
      const isInc = i.type === 'income';
      if (filterType === 'expense' && isInc) return false;
      if (filterType === 'income' && !isInc) return false;
      if (filterCategory !== 'all' && i.category !== filterCategory) return false;
      if (q) {
        const cat = getCatInfo(i.category, i.type);
        const descMatch = (i.description || '').toLowerCase().includes(q);
        const match = cat.label.toLowerCase().includes(q) ||
          descMatch ||
          String(i.amount).includes(q) ||
          formatMoney(i.amount).toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    }).sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  }

  function renderAll() {
    if (!el('budget-active-year')) return;
    el('budget-active-year').textContent = String(selectedYear);

    const yearItems = getYearItems(selectedYear);
    const scopeItems = getScopeItems();
    const filteredItems = getFilteredItems();

    const savBadge = el('subtab-badge-savings');
    if (savBadge) savBadge.textContent = String(settings.savingsAccounts.length);
    const ledgerBadge = el('subtab-badge-ledger');
    if (ledgerBadge) ledgerBadge.textContent = String(filteredItems.length);

    const clearBtn = el('btn-ledger-clear-filters');
    if (clearBtn) {
      const hasFilters = filterType !== 'all' || filterCategory !== 'all' || searchQuery.trim().length > 0;
      clearBtn.classList.toggle('hidden', !hasFilters);
    }

    renderKPIsAndInsights(yearItems, scopeItems);
    renderMonthlyChart(yearItems);
    renderCategoryDonut(scopeItems);
    renderBaseSavingsView();
    renderWeekdayChart(scopeItems);
    renderCategoryEfficiency(scopeItems);
    renderMerchantReport(scopeItems);
    renderLedger(filteredItems);
  }

  function renderKPIsAndInsights(yearItems, scopeItems) {
    const now = new Date();
    const expenses = scopeItems.filter(i => i.type !== 'income');
    const incomes = scopeItems.filter(i => i.type === 'income');

    const totalSpent = expenses.reduce((s, i) => s + (Number(i.amount) || 0), 0);
    const totalIncome = incomes.reduce((s, i) => s + (Number(i.amount) || 0), 0);

    let baseBudget = 0;
    let activeMonths = 0;
    if (selectedMonth === 'all') {
      for (let m = 0; m < 12; m++) {
        const has = yearItems.some(i => getItemMonthParts(i).month === m);
        if (has) {
          baseBudget += getBudgetForMonth(selectedYear, m);
          activeMonths++;
        }
      }
      if (activeMonths === 0) baseBudget = getBudgetForMonth(selectedYear, now.getMonth());
    } else {
      baseBudget = getBudgetForMonth(selectedYear, parseInt(selectedMonth, 10));
      activeMonths = 1;
    }
    const effectiveBudget = baseBudget + totalIncome;
    const netPos = effectiveBudget - totalSpent;
    const savingsRate = effectiveBudget > 0 ? Math.round((netPos / effectiveBudget) * 100) : 0;

    // Prior period comparison
    let prevSpent = 0;
    if (selectedMonth === 'all') {
      prevSpent = getYearItems(selectedYear - 1)
        .filter(i => i.type !== 'income')
        .reduce((s, i) => s + (Number(i.amount) || 0), 0);
    } else {
      let pm = parseInt(selectedMonth, 10) - 1;
      let py = selectedYear;
      if (pm < 0) { pm = 11; py -= 1; }
      prevSpent = items
        .filter(i => {
          const p = getItemMonthParts(i);
          return p.year === py && p.month === pm && i.type !== 'income';
        })
        .reduce((s, i) => s + (Number(i.amount) || 0), 0);
    }

    // Daily burn & projection
    let elapsedDays = 1;
    let totalPeriodDays = 30;
    if (selectedMonth !== 'all') {
      const mIdx = parseInt(selectedMonth, 10);
      totalPeriodDays = new Date(selectedYear, mIdx + 1, 0).getDate();
      if (selectedYear === now.getFullYear() && mIdx === now.getMonth()) {
        elapsedDays = Math.max(1, now.getDate());
      } else {
        elapsedDays = totalPeriodDays;
      }
    } else {
      const uniqueDays = new Set(expenses.map(i => new Date(i.createdAt || Date.now()).toISOString().slice(0, 10)));
      elapsedDays = Math.max(1, activeMonths * 30, uniqueDays.size);
      totalPeriodDays = Math.max(elapsedDays, activeMonths * 30);
    }
    const dailyBurn = totalSpent / elapsedDays;
    const projectedTotal = dailyBurn * totalPeriodDays;
    const projectedDiff = effectiveBudget - projectedTotal;

    // Total Yearly Wealth Position using calculated Base Savings
    let yearBudget = 0;
    let yearSpent = 0;
    for (let m = 0; m < 12; m++) {
      const mItems = yearItems.filter(i => getItemMonthParts(i).month === m);
      if (mItems.length > 0) {
        const mInc = mItems.filter(i => i.type === 'income').reduce((s, i) => s + (Number(i.amount) || 0), 0);
        const mSp = mItems.filter(i => i.type !== 'income').reduce((s, i) => s + (Number(i.amount) || 0), 0);
        yearBudget += getBudgetForMonth(selectedYear, m) + mInc;
        yearSpent += mSp;
      }
    }
    const baseSavingsTotal = getCalculatedBaseSavings();
    const totalWealth = baseSavingsTotal + (yearBudget - yearSpent);

    // Update 4 primary KPI cards
    el('kpi-total-spent').textContent = formatMoney(totalSpent);
    const trendEl = el('kpi-spent-trend');
    trendEl.className = 'kpi-sub';
    if (prevSpent > 0) {
      const pctDiff = Math.round(((totalSpent - prevSpent) / prevSpent) * 100);
      if (pctDiff > 0) {
        trendEl.textContent = `▲ +${pctDiff}% vs prior period`;
        trendEl.classList.add('trend-up');
      } else if (pctDiff < 0) {
        trendEl.textContent = `▼ ${pctDiff}% vs prior period`;
        trendEl.classList.add('trend-down');
      } else {
        trendEl.textContent = 'Same as prior period';
      }
    } else {
      trendEl.textContent = `${expenses.length} expense${expenses.length === 1 ? '' : 's'}`;
    }

    const netEl = el('kpi-net-position');
    netEl.textContent = `${netPos >= 0 ? '+' : '-'}${formatMoney(Math.abs(netPos))}`;
    netEl.className = `kpi-value ${netPos >= 0 ? 'positive' : 'negative'}`;
    el('kpi-savings-rate').textContent = `${savingsRate}% saved • Budget ${formatMoney(effectiveBudget, true)}`;

    el('kpi-daily-burn').textContent = `${formatMoney(dailyBurn)}/day`;
    const forecastEl = el('kpi-forecast-sub');
    if (selectedMonth !== 'all' && selectedYear === now.getFullYear() && parseInt(selectedMonth, 10) === now.getMonth()) {
      forecastEl.textContent = projectedDiff >= 0
        ? `On track (${formatMoney(projectedDiff, true)} under)`
        : `Projected ${formatMoney(Math.abs(projectedDiff), true)} over`;
      forecastEl.className = `kpi-sub ${projectedDiff >= 0 ? 'trend-down' : 'trend-up'}`;
    } else {
      forecastEl.textContent = `Across ${elapsedDays} day${elapsedDays === 1 ? '' : 's'}`;
      forecastEl.className = 'kpi-sub';
    }

    const wealthEl = el('kpi-wealth');
    wealthEl.textContent = formatMoney(totalWealth);
    wealthEl.className = `kpi-value ${totalWealth >= 0 ? 'positive' : 'negative'}`;
    const accCount = settings.savingsAccounts.length;
    el('kpi-base-savings').textContent = accCount > 0
      ? `Base: ${formatMoney(baseSavingsTotal, true)} (${accCount} account${accCount === 1 ? '' : 's'})`
      : `Base savings: ${formatMoney(baseSavingsTotal, true)}`;

    // Concise Highlights Strip (max 3 clean cards)
    const strip = el('budget-smart-insights');
    if (!strip) return;
    if (expenses.length === 0) {
      strip.innerHTML = `<div class="insight-callout"><span class="insight-callout-icon">💡</span><div><strong>Ready for Insights</strong><span>Add or sync expenses to see spending pace, top categories, and trends.</span></div></div>`;
      return;
    }

    const insights = [];

    // 1. Budget pace
    if (netPos < 0) {
      insights.push({
        type: 'danger',
        icon: '🚨',
        title: `Over Budget by ${formatMoney(Math.abs(netPos))}`,
        text: `Spent ${formatMoney(totalSpent)} of ${formatMoney(effectiveBudget)} budget.`
      });
    } else if (projectedDiff < 0 && selectedMonth !== 'all') {
      insights.push({
        type: 'warn',
        icon: '⚡',
        title: `Pace Alert (${formatMoney(dailyBurn)}/day)`,
        text: `Projected ${formatMoney(Math.abs(projectedDiff))} over budget by month-end.`
      });
    } else {
      insights.push({
        type: '',
        icon: '✅',
        title: `Healthy Pace (${savingsRate}% saved)`,
        text: `${formatMoney(netPos)} remaining under budget.`
      });
    }

    // 2. Top category
    const catTotals = {};
    expenses.forEach(i => { catTotals[i.category] = (catTotals[i.category] || 0) + (Number(i.amount) || 0); });
    const topCatEntry = Object.entries(catTotals).sort((a, b) => b[1] - a[1])[0];
    if (topCatEntry) {
      const cInfo = getCatInfo(topCatEntry[0], 'expense');
      const pct = totalSpent > 0 ? Math.round((topCatEntry[1] / totalSpent) * 100) : 0;
      insights.push({
        type: pct >= 45 ? 'warn' : '',
        icon: cInfo.emoji,
        title: `Top Spend: ${cInfo.label} (${pct}%)`,
        text: `${formatMoney(topCatEntry[1])} in this period.`
      });
    }

    // 3. Peak weekday OR top merchant
    const weekdaySums = [0, 0, 0, 0, 0, 0, 0];
    expenses.forEach(i => {
      const wd = (new Date(i.createdAt || Date.now()).getDay() + 6) % 7;
      weekdaySums[wd] += (Number(i.amount) || 0);
    });
    const maxWdIdx = weekdaySums.indexOf(Math.max(...weekdaySums));
    if (weekdaySums[maxWdIdx] > 0 && totalSpent > 0) {
      const wdPct = Math.round((weekdaySums[maxWdIdx] / totalSpent) * 100);
      insights.push({
        type: '',
        icon: '📅',
        title: `Peak Day: ${WEEKDAYS[maxWdIdx]} (${wdPct}%)`,
        text: `${formatMoney(weekdaySums[maxWdIdx])} spent on ${WEEKDAYS[maxWdIdx]}s.`
      });
    }

    strip.innerHTML = insights.slice(0, 3).map(ins => `
      <div class="insight-callout ${ins.type}">
        <span class="insight-callout-icon">${ins.icon}</span>
        <div>
          <strong>${escapeHtml(ins.title)}</strong>
          <span>${escapeHtml(ins.text)}</span>
        </div>
      </div>
    `).join('');
  }

  function renderBaseSavingsView() {
    const totalEl = el('savings-total-display');
    const subEl = el('savings-total-subtitle');
    const fxTextEl = el('fx-status-text');
    const allocWrap = el('savings-allocation-wrap');
    const allocBar = el('savings-allocation-bar');
    const allocLegend = el('savings-allocation-legend');
    const container = el('savings-accounts-container');
    if (!totalEl || !container) return;

    const baseCode = getBaseCurrencyCode();
    const accounts = Array.isArray(settings.savingsAccounts) ? settings.savingsAccounts : [];
    const totalBase = getCalculatedBaseSavings();

    totalEl.textContent = formatMoney(totalBase);

    if (fxTextEl) {
      if (fxRates && fxRates.fetchedAt && !fxRates.isFallback) {
        fxTextEl.textContent = `FX updated ${fxRates.date || new Date(fxRates.fetchedAt).toLocaleDateString()} • Daily auto`;
      } else {
        fxTextEl.textContent = `FX: Offline fallback rates`;
      }
    }

    if (accounts.length === 0) {
      if (subEl) {
        subEl.textContent = Number(settings.currentSavings) > 0
          ? `Currently using a single manual balance (${formatMoney(settings.currentSavings)}). Add accounts below to track Cash, ETFs, and multi-currency assets.`
          : 'Add cash accounts, ETFs, or investments to calculate your Base Savings automatically.';
      }
      if (allocWrap) allocWrap.classList.add('hidden');

      const migrateHtml = Number(settings.currentSavings) > 0
        ? `<button type="button" id="btn-migrate-legacy-savings" class="btn btn-secondary btn-sm" style="margin-top:10px;">Convert ${escapeHtml(formatMoney(settings.currentSavings))} into a Cash Account</button>`
        : '';

      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🏦</div>
          <p><strong>No savings breakdown accounts yet</strong></p>
          <p class="text-muted-sm" style="max-width:440px; margin:6px auto 12px;">
            Track your Cash, Bank accounts, ETFs, Stocks, Gold, or Crypto in any currency. Simple Core fetches FX rates once a day and calculates your total Base Savings in <strong>${escapeHtml(baseCode)}</strong>.
          </p>
          <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">
            <button type="button" id="btn-empty-add-savings" class="btn btn-primary btn-sm">+ Add First Account</button>
            ${migrateHtml}
          </div>
        </div>
      `;
      return;
    }

    // Enrich accounts with converted amounts
    const enriched = accounts.map(acc => {
      const accCode = currencyToCode(acc.currency);
      const rate = getFxRate(accCode, baseCode);
      const converted = convertToBaseCurrency(acc.amount, accCode);
      return { ...acc, code: accCode, rate, converted, isForeign: accCode !== baseCode };
    }).sort((a, b) => b.converted - a.converted);

    const foreignCount = enriched.filter(a => a.isForeign).length;
    if (subEl) {
      subEl.textContent = `Calculated from ${accounts.length} account${accounts.length === 1 ? '' : 's'} in ${baseCode}` +
        (foreignCount > 0 ? ` (${foreignCount} foreign-currency converted automatically)` : '');
    }

    // Allocation bar grouped by type
    const positiveTotal = enriched.reduce((s, a) => s + Math.max(0, a.converted), 0);
    if (allocWrap && allocBar && allocLegend && positiveTotal > 0) {
      const byType = {};
      enriched.forEach(a => {
        if (a.converted <= 0) return;
        byType[a.type] = (byType[a.type] || 0) + a.converted;
      });
      const typeRows = Object.entries(byType)
        .map(([typeId, val]) => ({ info: getSavingsTypeInfo(typeId), val, pct: (val / positiveTotal) * 100 }))
        .sort((a, b) => b.val - a.val);

      allocBar.innerHTML = typeRows.map(r => `
        <div class="alloc-segment" style="width:${Math.max(2, r.pct).toFixed(2)}%; background:${r.info.color};" title="${escapeHtml(r.info.label)}: ${escapeHtml(formatMoney(r.val))} (${Math.round(r.pct)}%)"></div>
      `).join('');

      allocLegend.innerHTML = typeRows.map(r => `
        <span class="alloc-legend-item">
          <span class="cat-color-dot" style="background:${r.info.color};"></span>
          <span>${r.info.emoji} ${escapeHtml(r.info.label)}</span>
          <strong>${Math.round(r.pct)}%</strong>
        </span>
      `).join('');
      allocWrap.classList.remove('hidden');
    } else if (allocWrap) {
      allocWrap.classList.add('hidden');
    }

    // Render accounts table
    container.innerHTML = `
      <table class="ledger-table">
        <thead>
          <tr>
            <th>Account / Asset</th>
            <th>Type</th>
            <th class="num-col">Original Balance</th>
            <th class="num-col">In ${escapeHtml(baseCode)}</th>
            <th class="num-col">Share</th>
            <th class="actions-col">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${enriched.map(acc => {
            const tInfo = getSavingsTypeInfo(acc.type);
            const share = positiveTotal > 0 && acc.converted > 0
              ? `${Math.round((acc.converted / positiveTotal) * 100)}%`
              : '—';
            const fxSub = acc.isForeign
              ? `<div class="fx-rate-sub">1 ${escapeHtml(acc.code)} = ${acc.rate.toFixed(4)} ${escapeHtml(baseCode)}</div>`
              : '';
            const noteHtml = acc.note
              ? `<div class="savings-acc-note">${escapeHtml(acc.note)}</div>`
              : '';
            return `
              <tr data-acc-id="${escapeHtml(acc.id)}">
                <td>
                  <strong>${tInfo.emoji} ${escapeHtml(acc.name)}</strong>
                  ${noteHtml}
                </td>
                <td><span class="savings-type-pill" style="border-color:${tInfo.color}33; color:${tInfo.color};">${escapeHtml(tInfo.label)}</span></td>
                <td class="num-col">
                  ${escapeHtml(formatNativeCurrency(acc.amount, acc.code))}
                  <div class="fx-rate-sub">${escapeHtml(acc.code)}</div>
                </td>
                <td class="num-col">
                  <strong>${escapeHtml(formatMoney(acc.converted))}</strong>
                  ${fxSub}
                </td>
                <td class="num-col" style="color:var(--text-secondary); font-weight:600;">${share}</td>
                <td class="actions-col">
                  <button type="button" class="btn btn-ghost btn-sm btn-savings-edit" data-id="${escapeHtml(acc.id)}">Edit</button>
                  <button type="button" class="btn btn-ghost btn-sm btn-savings-delete" data-id="${escapeHtml(acc.id)}" style="color:var(--danger-color);">Delete</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;
  }

  function renderMonthlyChart(yearItems) {
    const container = el('budget-monthly-chart');
    if (!container) return;

    const data = MONTH_NAMES.map((label, m) => {
      const mItems = yearItems.filter(i => getItemMonthParts(i).month === m);
      const spent = mItems.filter(i => i.type !== 'income').reduce((s, i) => s + (Number(i.amount) || 0), 0);
      const income = mItems.filter(i => i.type === 'income').reduce((s, i) => s + (Number(i.amount) || 0), 0);
      const budget = getBudgetForMonth(selectedYear, m) + income;
      return { label, spent, income, budget };
    });

    const maxVal = Math.max(100, ...data.map(d => Math.max(d.spent, d.income, d.budget)));
    const W = 560, H = 210, padL = 44, padR = 12, padT = 16, padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const step = plotW / 12;

    const yFor = (v) => padT + plotH - (v / maxVal) * plotH;

    let gridLines = '';
    for (let i = 0; i <= 4; i++) {
      const v = (maxVal / 4) * i;
      const y = yFor(v);
      gridLines += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--border-color)" stroke-dasharray="3,3" stroke-width="1" />`;
      gridLines += `<text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${escapeHtml(formatMoney(v, true))}</text>`;
    }

    let bars = '';
    const budgetPoints = [];
    data.forEach((d, idx) => {
      const cx = padL + idx * step + step / 2;
      const barW = Math.min(13, step * 0.34);
      const isSelected = selectedMonth !== 'all' && parseInt(selectedMonth, 10) === idx;

      if (isSelected) {
        bars += `<rect x="${padL + idx * step + 2}" y="${padT}" width="${step - 4}" height="${plotH}" rx="4" fill="var(--accent-light)" opacity="0.65" />`;
      }

      const spH = Math.max(0, (d.spent / maxVal) * plotH);
      const inH = Math.max(0, (d.income / maxVal) * plotH);

      bars += `<rect x="${cx - barW - 1}" y="${padT + plotH - spH}" width="${barW}" height="${spH}" rx="3" fill="${d.spent > d.budget ? '#ef4444' : '#f87171'}"><title>${d.label}: Spent ${formatMoney(d.spent)}</title></rect>`;
      bars += `<rect x="${cx + 1}" y="${padT + plotH - inH}" width="${barW}" height="${inH}" rx="3" fill="#10b981"><title>${d.label}: Income ${formatMoney(d.income)}</title></rect>`;
      bars += `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="10.5" font-weight="${isSelected ? '700' : '500'}" fill="${isSelected ? 'var(--accent-color)' : 'var(--text-secondary)'}">${d.label}</text>`;

      budgetPoints.push(`${cx},${yFor(d.budget)}`);
    });

    const budgetLine = `<polyline fill="none" stroke="#f59e0b" stroke-width="2" stroke-dasharray="5,3" points="${budgetPoints.join(' ')}" />`;
    container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly spending vs budget chart">${gridLines}${bars}${budgetLine}</svg>`;
  }

  function renderCategoryDonut(scopeItems) {
    const donutWrap = el('budget-category-donut');
    const listWrap = el('budget-category-breakdown');
    if (!donutWrap || !listWrap) return;

    const expenses = scopeItems.filter(i => i.type !== 'income');
    const total = expenses.reduce((s, i) => s + (Number(i.amount) || 0), 0);

    if (total <= 0) {
      donutWrap.innerHTML = `<div class="empty-state" style="padding:36px 8px;"><p>No expenses</p></div>`;
      listWrap.innerHTML = `<p class="text-muted-sm">Add or sync expenses to see category distribution.</p>`;
      return;
    }

    const totalsMap = {};
    expenses.forEach(i => {
      totalsMap[i.category] = (totalsMap[i.category] || 0) + (Number(i.amount) || 0);
    });
    const sorted = Object.entries(totalsMap).sort((a, b) => b[1] - a[1]);

    const R = 64, CX = 85, CY = 85, C = 2 * Math.PI * R;
    let offset = 0;
    const slices = sorted.map(([catId, amt]) => {
      const cat = getCatInfo(catId, 'expense');
      const frac = amt / total;
      const dash = frac * C;
      const circle = `<circle cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="${cat.color}" stroke-width="22" stroke-dasharray="${dash} ${C - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${CX} ${CY})"><title>${escapeHtml(cat.label)}: ${formatMoney(amt)} (${Math.round(frac * 100)}%)</title></circle>`;
      offset += dash;
      return circle;
    }).join('');

    donutWrap.innerHTML = `
      <svg viewBox="0 0 170 170" role="img" aria-label="Category distribution donut">
        <circle cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="var(--bg-subtle)" stroke-width="22" />
        ${slices}
        <text x="${CX}" y="${CY - 3}" text-anchor="middle" font-size="11" fill="var(--text-muted)" font-weight="600">Total</text>
        <text x="${CX}" y="${CY + 14}" text-anchor="middle" font-size="13.5" fill="var(--text-primary)" font-weight="800">${escapeHtml(formatMoney(total, true))}</text>
      </svg>
    `;

    listWrap.innerHTML = sorted.map(([catId, amt]) => {
      const cat = getCatInfo(catId, 'expense');
      const pct = Math.round((amt / total) * 100);
      return `
        <div class="cat-break-row">
          <div class="cat-break-left">
            <span class="cat-color-dot" style="background:${cat.color};"></span>
            <span>${cat.emoji} ${escapeHtml(cat.label)}</span>
          </div>
          <div class="cat-break-right">
            ${escapeHtml(formatMoney(amt))}<span class="cat-break-pct">(${pct}%)</span>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderWeekdayChart(scopeItems) {
    const container = el('budget-weekday-chart');
    if (!container) return;

    const expenses = scopeItems.filter(i => i.type !== 'income');
    const sums = [0, 0, 0, 0, 0, 0, 0];
    const counts = [0, 0, 0, 0, 0, 0, 0];
    expenses.forEach(i => {
      const wd = (new Date(i.createdAt || Date.now()).getDay() + 6) % 7;
      sums[wd] += Number(i.amount) || 0;
      counts[wd] += 1;
    });

    const maxVal = Math.max(10, ...sums);
    const W = 460, H = 195, padL = 44, padR = 12, padT = 18, padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const step = plotW / 7;

    let bars = '';
    const peakIdx = sums.indexOf(Math.max(...sums));
    sums.forEach((val, idx) => {
      const cx = padL + idx * step + step / 2;
      const barW = Math.min(34, step * 0.56);
      const h = Math.max(2, (val / maxVal) * plotH);
      const isPeak = val > 0 && idx === peakIdx;
      const fill = isPeak ? '#f97316' : '#10b981';
      bars += `<rect x="${cx - barW / 2}" y="${padT + plotH - h}" width="${barW}" height="${h}" rx="5" fill="${fill}" opacity="${val > 0 ? '0.9' : '0.2'}"><title>${WEEKDAYS[idx]}: ${formatMoney(val)} (${counts[idx]} tx)</title></rect>`;
      if (val > 0) {
        bars += `<text x="${cx}" y="${padT + plotH - h - 5}" text-anchor="middle" font-size="9.5" fill="var(--text-secondary)" font-weight="600">${escapeHtml(formatMoney(val, true))}</text>`;
      }
      bars += `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="11" font-weight="${isPeak ? '700' : '500'}" fill="${isPeak ? '#f97316' : 'var(--text-secondary)'}">${WEEKDAYS[idx]}</text>`;
    });

    container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Spending by day of week">${bars}</svg>`;
  }

  function renderCategoryEfficiency(scopeItems) {
    const wrap = el('budget-category-stats-table');
    const sub = el('analytics-avg-subtitle');
    if (!wrap) return;
    const expenses = scopeItems.filter(i => i.type !== 'income');
    if (expenses.length === 0) {
      if (sub) sub.textContent = 'Average ticket size and frequency per category';
      wrap.innerHTML = `<p class="text-muted-sm">No expense entries in this period.</p>`;
      return;
    }

    const totalSpent = expenses.reduce((s, i) => s + (Number(i.amount) || 0), 0);
    if (sub) {
      sub.textContent = `Overall avg: ${formatMoney(totalSpent / expenses.length)} across ${expenses.length} transactions`;
    }

    const stats = {};
    expenses.forEach(i => {
      if (!stats[i.category]) stats[i.category] = { sum: 0, count: 0 };
      stats[i.category].sum += Number(i.amount) || 0;
      stats[i.category].count += 1;
    });

    const rows = Object.entries(stats)
      .map(([catId, s]) => ({ cat: getCatInfo(catId, 'expense'), sum: s.sum, count: s.count, avg: s.sum / s.count }))
      .sort((a, b) => b.sum - a.sum);

    wrap.innerHTML = `
      <div class="mini-stat-row header">
        <span>Category</span><span>Count</span><span style="text-align:right;">Avg / Tx</span><span style="text-align:right;">Total</span>
      </div>
      ${rows.map(r => `
        <div class="mini-stat-row">
          <span>${r.cat.emoji} ${escapeHtml(r.cat.label)}</span>
          <span>${r.count}×</span>
          <span style="text-align:right; font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(r.avg))}</span>
          <span style="text-align:right; font-weight:700; font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(r.sum))}</span>
        </div>
      `).join('')}
    `;
  }

  function renderMerchantReport(scopeItems) {
    const container = el('budget-merchants-report');
    const sub = el('budget-merchants-subtitle');
    if (!container) return;

    const expenses = scopeItems.filter(i => i.type !== 'income');
    const withDesc = expenses.filter(i => typeof i.description === 'string' && i.description.trim().length > 0);

    if (sub) {
      sub.textContent = `${withDesc.length} of ${expenses.length} expenses include merchant details • Click any row to filter Ledger`;
    }

    if (withDesc.length === 0) {
      container.innerHTML = '<div class="empty-state">No merchant descriptions recorded for this period yet.</div>';
      return;
    }

    const groups = {};
    withDesc.forEach(e => {
      const raw = e.description.trim();
      const key = raw.toLowerCase();
      if (!groups[key]) {
        groups[key] = { label: raw, total: 0, count: 0, catCounts: {} };
      }
      groups[key].total += Number(e.amount) || 0;
      groups[key].count += 1;
      const cid = e.category || 'other';
      groups[key].catCounts[cid] = (groups[key].catCounts[cid] || 0) + 1;
    });

    const totalDescribedSpend = withDesc.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const ranked = Object.values(groups)
      .sort((a, b) => b.total - a.total || b.count - a.count)
      .slice(0, 15);

    container.innerHTML = `
      <table class="ledger-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Place / Merchant</th>
            <th>Category</th>
            <th class="num-col">Visits</th>
            <th class="num-col">Avg Ticket</th>
            <th class="num-col">Total Spend</th>
          </tr>
        </thead>
        <tbody>
          ${ranked.map((m, idx) => {
            const topCatId = Object.entries(m.catCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';
            const cat = getCatInfo(topCatId, 'expense');
            const avg = m.count > 0 ? m.total / m.count : 0;
            const share = totalDescribedSpend > 0 ? Math.round((m.total / totalDescribedSpend) * 100) : 0;
            return `
              <tr class="merchant-report-row" data-merchant="${escapeHtml(m.label)}" style="cursor:pointer;" title="View in Ledger">
                <td><strong>${idx + 1}</strong></td>
                <td><strong>${escapeHtml(m.label)}</strong></td>
                <td>${cat.emoji} ${escapeHtml(cat.label)}</td>
                <td class="num-col">${m.count}×</td>
                <td class="num-col">${escapeHtml(formatMoney(avg))}</td>
                <td class="num-col"><strong>${escapeHtml(formatMoney(m.total))}</strong> <span style="color:var(--text-muted); font-size:0.78rem;">(${share}%)</span></td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;
  }

  function renderLedger(filteredItems) {
    const tbody = el('budget-ledger-tbody');
    const sub = el('budget-ledger-subtitle');
    if (!tbody) return;

    if (sub) {
      sub.textContent = `${filteredItems.length} entr${filteredItems.length === 1 ? 'y' : 'ies'} shown • Edits and deletions sync back to your devices`;
    }

    if (filteredItems.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:26px; color:var(--text-muted);">No matching transactions for this period.</td></tr>`;
      return;
    }

    tbody.innerHTML = filteredItems.slice(0, 200).map(item => {
      const isInc = item.type === 'income';
      const cat = getCatInfo(item.category, item.type);
      const dateStr = new Date(item.createdAt || Date.now()).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
      const amtStr = isInc ? `+${formatMoney(item.amount)}` : formatMoney(item.amount);
      const desc = typeof item.description === 'string' && item.description.trim()
        ? escapeHtml(item.description.trim())
        : '<span style="color:var(--text-muted);">—</span>';
      return `
        <tr data-id="${escapeHtml(item.id)}">
          <td>${escapeHtml(dateStr)}</td>
          <td>${cat.emoji} <strong>${escapeHtml(cat.label)}</strong></td>
          <td>${desc}</td>
          <td><span class="type-pill ${isInc ? 'income' : 'expense'}">${isInc ? 'Income' : 'Expense'}</span></td>
          <td class="num-col ${isInc ? 'amt-income' : 'amt-expense'}">${escapeHtml(amtStr)}</td>
          <td class="actions-col">
            <button type="button" class="btn btn-ghost btn-sm btn-budget-edit" data-id="${escapeHtml(item.id)}">Edit</button>
            <button type="button" class="btn btn-ghost btn-sm btn-budget-delete" data-id="${escapeHtml(item.id)}" style="color:var(--danger-color);">Delete</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  function exportCsv() {
    const rows = getFilteredItems();
    if (rows.length === 0) {
      showToastRef('No entries to export');
      return;
    }
    const header = ['Date', 'Month', 'Type', 'Category', 'Description', 'Amount', 'Currency'];
    const csvLines = [
      header.join(','),
      ...rows.map(r => {
        const d = new Date(r.createdAt || Date.now()).toISOString().slice(0, 10);
        const cat = getCatInfo(r.category, r.type).label;
        const desc = typeof r.description === 'string' ? r.description.trim() : '';
        return [d, r.monthKey || d.slice(0, 7), r.type || 'expense', `"${cat.replace(/"/g, '""')}"`, `"${desc.replace(/"/g, '""')}"`, Number(r.amount || 0).toFixed(2), `"${settings.currency || '$'}"`].join(',');
      })
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `simple-budget-insights-${selectedYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToastRef(`Exported ${rows.length} entries to CSV`);
  }

  function openEntryModal(entry = null) {
    editingEntryId = entry ? entry.id : null;
    el('budget-entry-modal-title').textContent = entry ? 'Edit Budget Entry' : 'Add Budget Entry';
    const type = entry && entry.type === 'income' ? 'income' : 'expense';
    el('budget-entry-type').value = type;
    populateModalCategories(type, entry ? entry.category : (type === 'income' ? 'salary' : 'food'));
    el('budget-entry-amount').value = entry ? Number(entry.amount || 0).toFixed(2) : '';
    if (el('budget-entry-description')) {
      el('budget-entry-description').value = entry && entry.description ? entry.description : '';
    }
    const d = new Date(entry ? (entry.createdAt || Date.now()) : Date.now());
    el('budget-entry-date').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    el('budget-entry-modal').classList.remove('hidden');
    el('budget-entry-amount').focus();
  }

  function openSettingsModal() {
    el('budget-setting-monthly').value = Number(settings.monthlyBudget || 1500);
    el('budget-setting-currency').value = settings.currency || '$';
    const savInput = el('budget-setting-savings');
    const savHint = el('budget-setting-savings-hint');
    const hasBreakdown = Array.isArray(settings.savingsAccounts) && settings.savingsAccounts.length > 0;
    savInput.value = getCalculatedBaseSavings();
    savInput.readOnly = hasBreakdown;
    savInput.style.opacity = hasBreakdown ? '0.75' : '1';
    if (savHint) {
      savHint.textContent = hasBreakdown
        ? `Auto-calculated from ${settings.savingsAccounts.length} account(s). Edit accounts in the Base Savings tab.`
        : 'Enter manually or add accounts in the Base Savings tab for automatic calculation.';
    }
    el('budget-settings-modal').classList.remove('hidden');
  }

  function updateSavingsAccountFxPreview() {
    const previewEl = el('savings-acc-fx-preview');
    if (!previewEl) return;
    const amt = parseFloat(el('savings-acc-amount').value);
    const accCode = currencyToCode(el('savings-acc-currency').value);
    const baseCode = getBaseCurrencyCode();
    if (!Number.isFinite(amt) || accCode === baseCode) {
      previewEl.classList.add('hidden');
      return;
    }
    const rate = getFxRate(accCode, baseCode);
    const converted = amt * rate;
    previewEl.textContent = `≈ ${formatMoney(converted)} (1 ${accCode} = ${rate.toFixed(4)} ${baseCode})`;
    previewEl.classList.remove('hidden');
  }

  function openSavingsAccountModal(account = null) {
    editingSavingsAccountId = account ? account.id : null;
    el('savings-account-modal-title').textContent = account ? 'Edit Savings Account' : 'Add Savings Account';
    el('savings-acc-name').value = account ? account.name : '';
    el('savings-acc-type').value = account ? account.type : 'cash';
    el('savings-acc-currency').value = account ? currencyToCode(account.currency) : getBaseCurrencyCode();
    el('savings-acc-amount').value = account ? Number(account.amount || 0).toFixed(2) : '';
    el('savings-acc-note').value = account && account.note ? account.note : '';
    updateSavingsAccountFxPreview();
    el('savings-account-modal').classList.remove('hidden');
    el('savings-acc-name').focus();
  }

  async function saveSavingsAccountsList(nextAccounts, toastMessage) {
    const payload = {
      monthlyBudget: Number(settings.monthlyBudget || 1500),
      currency: settings.currency || '$',
      savingsAccounts: nextAccounts
    };
    if (nextAccounts.length === 0) {
      payload.currentSavings = 0;
    }
    await apiFetchRef('/api/v1/budget-tracker/settings', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    await refreshAllRef();
    if (toastMessage) showToastRef(toastMessage);
  }

  function init({ apiFetch, showToast, refreshAll, openPairModal }) {
    apiFetchRef = apiFetch;
    showToastRef = showToast;
    refreshAllRef = refreshAll;
    openPairModalRef = openPairModal;

    populateFilterDropdowns();

    // Sub-tab switching
    document.querySelectorAll('.budget-subtab').forEach(btn => {
      btn.addEventListener('click', () => switchSubtab(btn.dataset.subtab));
    });

    // Clicking Wealth KPI jumps straight to Base Savings tab
    const wealthCard = el('kpi-wealth-card');
    if (wealthCard) {
      wealthCard.addEventListener('click', () => switchSubtab('savings'));
      wealthCard.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          switchSubtab('savings');
        }
      });
    }

    // More tools dropdown menu
    const moreBtn = el('btn-budget-more');
    const moreMenu = el('budget-more-menu');
    if (moreBtn && moreMenu) {
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = !moreMenu.classList.contains('hidden');
        moreMenu.classList.toggle('hidden', isOpen);
        moreBtn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
      });
      document.addEventListener('click', (e) => {
        if (!moreMenu.classList.contains('hidden') && !e.target.closest('.budget-more-wrap')) {
          moreMenu.classList.add('hidden');
          moreBtn.setAttribute('aria-expanded', 'false');
        }
      });
    }

    const closeMoreMenu = () => {
      if (moreMenu) moreMenu.classList.add('hidden');
      if (moreBtn) moreBtn.setAttribute('aria-expanded', 'false');
    };

    // Period & Ledger filters
    el('btn-budget-prev-year')?.addEventListener('click', () => { selectedYear -= 1; renderAll(); });
    el('btn-budget-next-year')?.addEventListener('click', () => { selectedYear += 1; renderAll(); });
    el('budget-filter-month')?.addEventListener('change', (e) => { selectedMonth = e.target.value; renderAll(); });
    el('budget-filter-type')?.addEventListener('change', (e) => { filterType = e.target.value; renderAll(); });
    el('budget-filter-category')?.addEventListener('change', (e) => { filterCategory = e.target.value; renderAll(); });
    el('budget-search-input')?.addEventListener('input', (e) => { searchQuery = e.target.value; renderAll(); });
    el('btn-ledger-clear-filters')?.addEventListener('click', () => {
      filterType = 'all';
      filterCategory = 'all';
      searchQuery = '';
      if (el('budget-filter-type')) el('budget-filter-type').value = 'all';
      if (el('budget-filter-category')) el('budget-filter-category').value = 'all';
      if (el('budget-search-input')) el('budget-search-input').value = '';
      renderAll();
    });

    // Header actions
    el('btn-budget-add-entry')?.addEventListener('click', () => openEntryModal(null));
    el('btn-budget-edit-settings')?.addEventListener('click', openSettingsModal);
    el('btn-budget-export-csv')?.addEventListener('click', () => { closeMoreMenu(); exportCsv(); });
    el('btn-budget-pair')?.addEventListener('click', () => { closeMoreMenu(); openPairModalRef && openPairModalRef('budget-tracker'); });

    // Base Savings actions
    el('btn-add-savings-account')?.addEventListener('click', () => openSavingsAccountModal(null));
    el('btn-refresh-fx')?.addEventListener('click', async () => {
      const btn = el('btn-refresh-fx');
      if (btn) btn.classList.add('spinning');
      try {
        await apiFetchRef('/api/v1/fx-rates/refresh', { method: 'POST', body: '{}' });
        await refreshAllRef();
        showToastRef('FX rates refreshed & Base Savings recalculated');
      } catch (err) {
        showToastRef('FX refresh failed: ' + err.message);
      } finally {
        if (btn) btn.classList.remove('spinning');
      }
    });

    el('btn-open-savings-from-settings')?.addEventListener('click', () => {
      el('budget-settings-modal').classList.add('hidden');
      switchSubtab('savings');
    });

    // Savings accounts container delegated clicks (Edit, Delete, Empty state Add, Migrate legacy)
    el('savings-accounts-container')?.addEventListener('click', async (e) => {
      if (e.target.closest('#btn-empty-add-savings')) {
        openSavingsAccountModal(null);
        return;
      }
      if (e.target.closest('#btn-migrate-legacy-savings')) {
        const legacyAmt = Number(settings.currentSavings) || 0;
        const migrated = [{
          id: `sav_${Date.now()}_cash`,
          name: 'Main Cash / Savings',
          type: 'cash',
          amount: legacyAmt,
          currency: getBaseCurrencyCode(),
          note: 'Migrated from previous Base Savings balance',
          updatedAt: Date.now()
        }];
        try {
          await saveSavingsAccountsList(migrated, 'Converted existing balance into a Cash account');
        } catch (err) {
          showToastRef(err.message);
        }
        return;
      }
      const editBtn = e.target.closest('.btn-savings-edit');
      const delBtn = e.target.closest('.btn-savings-delete');
      if (editBtn) {
        const acc = settings.savingsAccounts.find(a => a.id === editBtn.dataset.id);
        if (acc) openSavingsAccountModal(acc);
      } else if (delBtn) {
        if (!confirm('Remove this account from your Base Savings breakdown?')) return;
        const next = settings.savingsAccounts.filter(a => a.id !== delBtn.dataset.id);
        try {
          await saveSavingsAccountsList(next, 'Savings account removed');
        } catch (err) {
          showToastRef(err.message);
        }
      }
    });

    // Add / Edit Savings Account modal
    el('btn-close-savings-account')?.addEventListener('click', () => el('savings-account-modal').classList.add('hidden'));
    el('btn-cancel-savings-account')?.addEventListener('click', () => el('savings-account-modal').classList.add('hidden'));
    el('savings-acc-amount')?.addEventListener('input', updateSavingsAccountFxPreview);
    el('savings-acc-currency')?.addEventListener('change', updateSavingsAccountFxPreview);

    el('savings-account-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = el('savings-acc-name').value.trim();
      const type = el('savings-acc-type').value;
      const currency = currencyToCode(el('savings-acc-currency').value);
      const amount = parseFloat(el('savings-acc-amount').value);
      const note = el('savings-acc-note').value.trim();
      if (!name || !Number.isFinite(amount)) return;

      const now = Date.now();
      let nextAccounts;
      if (editingSavingsAccountId) {
        nextAccounts = settings.savingsAccounts.map(a =>
          a.id === editingSavingsAccountId
            ? { ...a, name, type, currency, amount: Math.round(amount * 100) / 100, note, updatedAt: now }
            : a
        );
      } else {
        nextAccounts = [
          ...settings.savingsAccounts,
          {
            id: `sav_${now}_${Math.random().toString(36).slice(2, 6)}`,
            name,
            type,
            currency,
            amount: Math.round(amount * 100) / 100,
            note,
            updatedAt: now
          }
        ];
      }

      try {
        el('savings-account-modal').classList.add('hidden');
        await saveSavingsAccountsList(
          nextAccounts,
          editingSavingsAccountId ? 'Savings account updated' : 'Savings account added'
        );
      } catch (err) {
        showToastRef(err.message);
      }
    });

    // Entry modal
    el('btn-close-budget-entry')?.addEventListener('click', () => el('budget-entry-modal').classList.add('hidden'));
    el('btn-cancel-budget-entry')?.addEventListener('click', () => el('budget-entry-modal').classList.add('hidden'));
    el('budget-entry-type')?.addEventListener('change', (e) => populateModalCategories(e.target.value, null));

    el('budget-entry-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const type = el('budget-entry-type').value;
      const category = el('budget-entry-category').value;
      const amount = parseFloat(el('budget-entry-amount').value);
      const description = el('budget-entry-description') ? el('budget-entry-description').value.trim() : '';
      const dateVal = el('budget-entry-date').value;
      const ts = dateVal ? new Date(dateVal + 'T12:00:00').getTime() : Date.now();

      try {
        if (editingEntryId) {
          await apiFetchRef(`/api/v1/budget-tracker/items/${encodeURIComponent(editingEntryId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ type, category, amount, description, createdAt: ts })
          });
          showToastRef('Budget entry updated');
        } else {
          await apiFetchRef('/api/v1/budget-tracker/items', {
            method: 'POST',
            body: JSON.stringify({ type, category, amount, description, createdAt: ts })
          });
          showToastRef('Budget entry added');
        }
        el('budget-entry-modal').classList.add('hidden');
        await refreshAllRef();
      } catch (err) {
        showToastRef(err.message);
      }
    });

    // Settings modal
    el('btn-close-budget-settings')?.addEventListener('click', () => el('budget-settings-modal').classList.add('hidden'));
    el('btn-cancel-budget-settings')?.addEventListener('click', () => el('budget-settings-modal').classList.add('hidden'));
    el('budget-settings-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const body = {
          monthlyBudget: parseFloat(el('budget-setting-monthly').value) || 0,
          currency: el('budget-setting-currency').value || '$'
        };
        if (!Array.isArray(settings.savingsAccounts) || settings.savingsAccounts.length === 0) {
          body.currentSavings = parseFloat(el('budget-setting-savings').value) || 0;
        }
        await apiFetchRef('/api/v1/budget-tracker/settings', {
          method: 'POST',
          body: JSON.stringify(body)
        });
        el('budget-settings-modal').classList.add('hidden');
        await refreshAllRef();
        showToastRef('Budget & currency settings saved');
      } catch (err) {
        showToastRef(err.message);
      }
    });

    // Merchant click -> switch to Ledger filtered by merchant
    el('budget-merchants-report')?.addEventListener('click', (e) => {
      const row = e.target.closest('.merchant-report-row');
      if (!row) return;
      const merchant = row.dataset.merchant || '';
      const searchEl = el('budget-search-input');
      if (searchEl) {
        searchEl.value = merchant;
        searchQuery = merchant;
        renderAll();
        switchSubtab('ledger');
      }
    });

    // Ledger actions
    el('budget-ledger-tbody')?.addEventListener('click', async (e) => {
      const editBtn = e.target.closest('.btn-budget-edit');
      const delBtn = e.target.closest('.btn-budget-delete');
      if (editBtn) {
        const entry = items.find(i => i.id === editBtn.dataset.id);
        if (entry) openEntryModal(entry);
      } else if (delBtn) {
        if (!confirm('Delete this budget entry? It will also be removed from synced devices.')) return;
        try {
          await apiFetchRef(`/api/v1/budget-tracker/items/${encodeURIComponent(delBtn.dataset.id)}`, { method: 'DELETE' });
          await refreshAllRef();
          showToastRef('Budget entry deleted');
        } catch (err) {
          showToastRef(err.message);
        }
      }
    });

    // Import JSON
    el('input-import-budget-json')?.addEventListener('change', (e) => {
      closeMoreMenu();
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          const payload = Array.isArray(parsed)
            ? { appId: 'budget-tracker', items: parsed }
            : { ...parsed, appId: 'budget-tracker' };
          const res = await apiFetchRef('/api/v1/restore', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          await refreshAllRef();
          showToastRef(`Imported & merged ${res.importedCount} budget entries!`);
        } catch (err) {
          showToastRef('Budget import failed: ' + err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    // Test Sync
    el('btn-budget-simulate')?.addEventListener('click', async () => {
      closeMoreMenu();
      const cats = ['food', 'groceries', 'transport', 'shopping', 'entertainment'];
      const cat = cats[Math.floor(Math.random() * cats.length)];
      const amt = Math.round((8 + Math.random() * 65) * 100) / 100;
      const now = Date.now();
      const d = new Date(now);
      try {
        const res = await apiFetchRef('/api/v1/sync/budget-tracker', {
          method: 'POST',
          body: JSON.stringify({
            deviceId: 'dev_test_budget_phone',
            deviceName: 'My Phone (Budget Test)',
            items: [
              ...items,
              {
                id: `exp_${now}_sim`,
                type: 'expense',
                amount: amt,
                category: cat,
                createdAt: now,
                updatedAt: now,
                monthKey: toMonthKey(d.getFullYear(), d.getMonth())
              }
            ],
            deletedMap: {}
          })
        });
        await refreshAllRef();
        showToastRef(`Budget sync test succeeded! (${res.items.length} entries)`);
      } catch (err) {
        showToastRef('Budget sync test failed: ' + err.message);
      }
    });
  }

  window.SimpleCoreBudget = {
    init,
    updateData
  };
})();
