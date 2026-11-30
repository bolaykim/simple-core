/**
 * Simple Core (SC v1) - Budget Tracker Data Insights & Ledger Module
 * Provides rich analytics beyond the mobile app:
 * - 12-month Spending vs. Budget & Income SVG chart
 * - Interactive Category Distribution Donut + Efficiency Averages
 * - Spending by Day-of-Week pattern analysis
 * - Daily Burn Rate, Month-End Forecast & Automated Smart Insights
 * - Full CRUD Ledger (edits & tombstones sync back to Simple Budget Tracker)
 * - CSV export & Budget JSON import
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

  const ALL_CATEGORIES = [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES];
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  let items = [];
  let settings = {
    monthlyBudget: 1500,
    currentSavings: 5000,
    currency: '$',
    monthlyBudgetsByMonth: {}
  };
  let lastSyncedAt = 0;

  let selectedYear = new Date().getFullYear();
  let selectedMonth = 'all'; // 'all' or '0'..'11'
  let filterType = 'all';
  let filterCategory = 'all';
  let searchQuery = '';
  let editingEntryId = null;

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

  function getCatInfo(catId, type) {
    const list = type === 'income' ? INCOME_CATEGORIES : (type === 'expense' ? EXPENSE_CATEGORIES : ALL_CATEGORIES);
    return list.find(c => c.id === catId) ||
      ALL_CATEGORIES.find(c => c.id === catId) ||
      { id: catId || 'other', emoji: '📦', label: catId || 'Other', color: '#6b7280' };
  }

  function formatMoney(amount, compact = false) {
    const val = Number(amount) || 0;
    const sym = settings.currency || '$';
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
      monthlyBudgetsByMonth: incomingSettings.monthlyBudgetsByMonth || {}
    };
    lastSyncedAt = data.lastSyncedAt || 0;

    const pill = el('tab-pill-budget');
    if (pill) pill.textContent = items.length;

    const sub = el('budget-sync-subtitle');
    if (sub) {
      sub.textContent = lastSyncedAt
        ? `${items.length} synced entries • Last updated ${new Date(lastSyncedAt).toLocaleString()}`
        : 'No budget entries synced yet — pair Simple Budget Tracker or import a backup JSON';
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

    renderKPIsAndInsights(yearItems, scopeItems);
    renderMonthlyChart(yearItems);
    renderCategoryDonut(scopeItems);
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

    // Effective budget for scope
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

    // Previous period comparison (for trend badge)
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

    // Daily burn rate & month-end projection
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

    // Avg tx & largest expense
    const avgTx = expenses.length > 0 ? totalSpent / expenses.length : 0;
    const largestExp = expenses.reduce((max, i) => (Number(i.amount) > Number(max?.amount || 0) ? i : max), null);

    // Total Yearly Wealth Position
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
    const totalWealth = (Number(settings.currentSavings) || 0) + (yearBudget - yearSpent);

    // Update KPI cards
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
      trendEl.textContent = `${expenses.length} expense entr${expenses.length === 1 ? 'y' : 'ies'}`;
    }

    el('kpi-effective-budget').textContent = formatMoney(effectiveBudget);
    el('kpi-income-sub').textContent = `+${formatMoney(totalIncome)} income logged`;

    const netEl = el('kpi-net-position');
    netEl.textContent = `${netPos >= 0 ? '+' : '-'}${formatMoney(Math.abs(netPos))}`;
    netEl.className = `kpi-value ${netPos >= 0 ? 'positive' : 'negative'}`;
    el('kpi-savings-rate').textContent = `${savingsRate}% of budget retained`;

    el('kpi-daily-burn').textContent = `${formatMoney(dailyBurn)}/day`;
    const forecastEl = el('kpi-forecast-sub');
    if (selectedMonth !== 'all' && selectedYear === now.getFullYear() && parseInt(selectedMonth, 10) === now.getMonth()) {
      forecastEl.textContent = projectedDiff >= 0
        ? `Forecast: ${formatMoney(projectedDiff)} under budget`
        : `Forecast: ${formatMoney(Math.abs(projectedDiff))} over budget`;
      forecastEl.className = `kpi-sub ${projectedDiff >= 0 ? 'trend-down' : 'trend-up'}`;
    } else {
      forecastEl.textContent = `Across ${elapsedDays} day${elapsedDays === 1 ? '' : 's'}`;
      forecastEl.className = 'kpi-sub';
    }

    el('kpi-avg-tx').textContent = formatMoney(avgTx);
    el('kpi-tx-count').textContent = largestExp
      ? `Max: ${formatMoney(largestExp.amount)} (${getCatInfo(largestExp.category, 'expense').label})`
      : `${scopeItems.length} total entries`;

    const wealthEl = el('kpi-wealth');
    wealthEl.textContent = formatMoney(totalWealth);
    wealthEl.className = `kpi-value ${totalWealth >= 0 ? 'positive' : 'negative'}`;
    el('kpi-base-savings').textContent = `Base savings: ${formatMoney(settings.currentSavings)}`;

    // Smart Automated Insights Strip
    const strip = el('budget-smart-insights');
    if (!strip) return;
    if (expenses.length === 0) {
      strip.innerHTML = `<div class="insight-callout"><span class="insight-callout-icon">💡</span><div><strong>Ready for Insights</strong><span>Sync your Simple Budget Tracker phone app or add entries to unlock spending trends, weekday patterns, and budget forecasts.</span></div></div>`;
      return;
    }

    const insights = [];

    // 1. Top category
    const catTotals = {};
    expenses.forEach(i => { catTotals[i.category] = (catTotals[i.category] || 0) + (Number(i.amount) || 0); });
    const topCatEntry = Object.entries(catTotals).sort((a, b) => b[1] - a[1])[0];
    if (topCatEntry) {
      const cInfo = getCatInfo(topCatEntry[0], 'expense');
      const pct = totalSpent > 0 ? Math.round((topCatEntry[1] / totalSpent) * 100) : 0;
      insights.push({
        type: pct >= 45 ? 'warn' : '',
        icon: cInfo.emoji,
        title: `Top Category: ${cInfo.label} (${pct}%)`,
        text: `${formatMoney(topCatEntry[1])} spent in this category during the selected period.`
      });
    }

    // 2. Peak weekday
    const weekdaySums = [0, 0, 0, 0, 0, 0, 0];
    expenses.forEach(i => {
      const d = new Date(i.createdAt || Date.now());
      const wd = (d.getDay() + 6) % 7; // Mon=0..Sun=6
      weekdaySums[wd] += (Number(i.amount) || 0);
    });
    const maxWdIdx = weekdaySums.indexOf(Math.max(...weekdaySums));
    if (weekdaySums[maxWdIdx] > 0 && totalSpent > 0) {
      const wdPct = Math.round((weekdaySums[maxWdIdx] / totalSpent) * 100);
      insights.push({
        type: '',
        icon: '📅',
        title: `Peak Spending Day: ${WEEKDAYS[maxWdIdx]} (${wdPct}%)`,
        text: `You spend ${formatMoney(weekdaySums[maxWdIdx])} on ${WEEKDAYS[maxWdIdx]}s — your highest day of the week.`
      });
    }

    // 3. Budget pace / forecast
    if (netPos < 0) {
      insights.push({
        type: 'danger',
        icon: '🚨',
        title: `Over Budget by ${formatMoney(Math.abs(netPos))}`,
        text: `Spending (${formatMoney(totalSpent)}) exceeded the ${formatMoney(effectiveBudget)} budget.`
      });
    } else if (projectedDiff < 0 && selectedMonth !== 'all') {
      insights.push({
        type: 'warn',
        icon: '⚡',
        title: `Pace Alert: ${formatMoney(dailyBurn)}/day`,
        text: `At this daily pace, month-end spending may reach ${formatMoney(projectedTotal)} (${formatMoney(Math.abs(projectedDiff))} over budget).`
      });
    } else {
      insights.push({
        type: '',
        icon: '✅',
        title: `Healthy Budget Pace (${savingsRate}% saved)`,
        text: `${formatMoney(netPos)} remaining under your ${formatMoney(effectiveBudget)} budget.`
      });
    }

    // 4. Top Merchant / Purchase Place insight
    const merchantAgg = {};
    expenses.forEach(e => {
      const desc = typeof e.description === 'string' ? e.description.trim() : '';
      if (!desc) return;
      const key = desc.toLowerCase();
      if (!merchantAgg[key]) {
        merchantAgg[key] = { label: desc, total: 0, count: 0 };
      }
      merchantAgg[key].total += Number(e.amount) || 0;
      merchantAgg[key].count += 1;
    });
    const merchantList = Object.values(merchantAgg);
    if (merchantList.length > 0) {
      const byFreq = [...merchantList].sort((a, b) => b.count - a.count || b.total - a.total)[0];
      insights.push({
        type: '',
        icon: '🏪',
        title: `Most Frequent: ${byFreq.label} (${byFreq.count}×)`,
        text: `You spent ${formatMoney(byFreq.total)} across ${byFreq.count} purchase${byFreq.count === 1 ? '' : 's'} at ${byFreq.label}.`
      });
    }

    strip.innerHTML = insights.map(ins => `
      <div class="insight-callout ${ins.type}">
        <span class="insight-callout-icon">${ins.icon}</span>
        <div>
          <strong>${escapeHtml(ins.title)}</strong>
          <span>${escapeHtml(ins.text)}</span>
        </div>
      </div>
    `).join('');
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
    let budgetPoints = [];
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
    if (!wrap) return;
    const expenses = scopeItems.filter(i => i.type !== 'income');
    if (expenses.length === 0) {
      wrap.innerHTML = `<p class="text-muted-sm">No expense entries in this period.</p>`;
      return;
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
      sub.textContent = `${withDesc.length} of ${expenses.length} expenses include merchant/place details • Click any place to filter ledger`;
    }

    if (withDesc.length === 0) {
      container.innerHTML = '<div class="empty-state">No merchant or purchase descriptions recorded for this period yet. Add descriptions or enable Payment Auto-Capture on Android.</div>';
      return;
    }

    const groups = {};
    withDesc.forEach(e => {
      const raw = e.description.trim();
      const key = raw.toLowerCase();
      if (!groups[key]) {
        groups[key] = { label: raw, total: 0, count: 0, catCounts: {} };
      }
      const amt = Number(e.amount) || 0;
      groups[key].total += amt;
      groups[key].count += 1;
      const cid = e.category || 'other';
      groups[key].catCounts[cid] = (groups[key].catCounts[cid] || 0) + 1;
    });

    const totalDescribedSpend = withDesc.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const ranked = Object.values(groups)
      .sort((a, b) => b.total - a.total || b.count - a.count)
      .slice(0, 15);

    container.innerHTML = `
      <table class="mini-table">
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
              <tr class="merchant-report-row" data-merchant="${escapeHtml(m.label)}" style="cursor:pointer;" title="Filter ledger by ${escapeHtml(m.label)}">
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
    el('budget-setting-savings').value = Number(settings.currentSavings || 0);
    el('budget-setting-currency').value = settings.currency || '$';
    el('budget-settings-modal').classList.remove('hidden');
  }

  function init({ apiFetch, showToast, refreshAll, openPairModal }) {
    apiFetchRef = apiFetch;
    showToastRef = showToast;
    refreshAllRef = refreshAll;
    openPairModalRef = openPairModal;

    populateFilterDropdowns();

    el('btn-budget-prev-year')?.addEventListener('click', () => { selectedYear -= 1; renderAll(); });
    el('btn-budget-next-year')?.addEventListener('click', () => { selectedYear += 1; renderAll(); });
    el('budget-filter-month')?.addEventListener('change', (e) => { selectedMonth = e.target.value; renderAll(); });
    el('budget-filter-type')?.addEventListener('change', (e) => { filterType = e.target.value; renderAll(); });
    el('budget-filter-category')?.addEventListener('change', (e) => { filterCategory = e.target.value; renderAll(); });
    el('budget-search-input')?.addEventListener('input', (e) => { searchQuery = e.target.value; renderAll(); });

    el('btn-budget-add-entry')?.addEventListener('click', () => openEntryModal(null));
    el('btn-budget-edit-settings')?.addEventListener('click', openSettingsModal);
    el('btn-budget-export-csv')?.addEventListener('click', exportCsv);
    el('btn-budget-pair')?.addEventListener('click', () => openPairModalRef && openPairModalRef('budget-tracker'));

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

    el('btn-close-budget-settings')?.addEventListener('click', () => el('budget-settings-modal').classList.add('hidden'));
    el('btn-cancel-budget-settings')?.addEventListener('click', () => el('budget-settings-modal').classList.add('hidden'));
    el('budget-settings-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetchRef('/api/v1/budget-tracker/settings', {
          method: 'POST',
          body: JSON.stringify({
            monthlyBudget: parseFloat(el('budget-setting-monthly').value) || 0,
            currentSavings: parseFloat(el('budget-setting-savings').value) || 0,
            currency: el('budget-setting-currency').value || '$'
          })
        });
        el('budget-settings-modal').classList.add('hidden');
        await refreshAllRef();
        showToastRef('Budget & savings settings saved');
      } catch (err) {
        showToastRef(err.message);
      }
    });

    el('budget-merchants-report')?.addEventListener('click', (e) => {
      const row = e.target.closest('.merchant-report-row');
      if (!row) return;
      const merchant = row.dataset.merchant || '';
      const searchEl = el('budget-search-input');
      if (searchEl) {
        searchEl.value = merchant;
        searchQuery = merchant;
        renderAll();
      }
    });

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

    el('input-import-budget-json')?.addEventListener('change', (e) => {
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

    el('btn-budget-simulate')?.addEventListener('click', async () => {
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
