/* ================================================================
   Key Lime CEO Dashboard
   Single-user dashboard. Data lives in a private GitHub repo
   (data.json) and is read/written via the GitHub Contents API.
   Falls back to localStorage-only mode when no token is set.
   ================================================================ */

'use strict';

/* ---------------- Config & constants ---------------- */

const LS_CFG = 'klwCeoDashCfg';
const LS_CACHE = 'klwCeoDashCache';

const DEFAULT_CFG = {
  owner: 'alyssa-keylimeweb',
  repo: 'ceo-dashboard-data',
  path: 'data.json',
  branch: 'main',
  token: ''
};

const ENERGY_EMOJI = ['😫', '😕', '😐', '🙂', '⚡'];

const DEFAULT_DATA = {
  version: 1,
  settings: {
    year: 2026,
    annualRevenueGoal: 25000,
    monthlyRevenueTarget: 2083,
    weeklyHoursCap: 15,
    annualTheme: '2026: Launch Site in a Suitcase & build recurring revenue',
    northStar: 'A calm, profitable studio that runs on 15 focused hours a week.'
  },
  focus: {
    quarterlyLabel: 'Q3 2026',
    quarterlyPriorities: [
      { text: 'Launch Site in a Suitcase publicly', done: false },
      { text: 'Keep custom + SEO clients on track and invoices collected', done: false },
      { text: 'Build one repeatable lead source for Site in a Suitcase', done: false }
    ],
    weeklyPriorities: []
  },
  months: [],
  weeks: [],
  projects: [],
  initiative: {
    name: 'Site in a Suitcase launch',
    milestones: [
      { text: 'Template + delivery process finalized', done: false },
      { text: 'Pricing & sales page live on siteinasuitcase.com', done: false },
      { text: 'Checkout / payment flow tested end to end', done: false },
      { text: 'Launch announcement sent (email + socials)', done: false },
      { text: 'First 3 paying customers', done: false }
    ]
  }
};

/* ---------------- State ---------------- */

let cfg = loadCfg();
let data = null;
let fileSha = null;      // sha of data.json on GitHub (null in local mode)
let syncState = 'local'; // local | ok | warn | err
let saveTimer = null;

/* ---------------- Small utilities ---------------- */

const $ = (sel, el) => (el || document).querySelector(sel);
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function fmtMoney(n) {
  if (n == null || isNaN(n)) return '—';
  return '$' + Math.round(n).toLocaleString('en-US');
}
function fmtNum(n) {
  return (n == null || isNaN(n)) ? '—' : Number(n).toLocaleString('en-US');
}
function pct(n) {
  return (n == null || isNaN(n)) ? '—' : Math.round(n * 100) + '%';
}
function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function monthId(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}
function monthLabel(id) {
  const [y, m] = id.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short', year: 'numeric' });
}
function num(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}
function sum(arr) { return arr.reduce((a, b) => a + (b || 0), 0); }

function toast(msg, ms) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms || 2200);
}

/* ---------------- Config persistence ---------------- */

function loadCfg() {
  try {
    return Object.assign({}, DEFAULT_CFG, JSON.parse(localStorage.getItem(LS_CFG) || '{}'));
  } catch (e) { return Object.assign({}, DEFAULT_CFG); }
}
function saveCfg() {
  localStorage.setItem(LS_CFG, JSON.stringify(cfg));
}

/* ---------------- GitHub sync ---------------- */

function apiUrl() {
  return 'https://api.github.com/repos/' + cfg.owner + '/' + cfg.repo +
    '/contents/' + cfg.path + '?ref=' + encodeURIComponent(cfg.branch);
}
function ghHeaders() {
  return {
    'Authorization': 'Bearer ' + cfg.token,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
}
function b64encode(str) {
  return btoa(String.fromCharCode.apply(null, new TextEncoder().encode(str)));
}
function b64decode(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function loadRemote() {
  const res = await fetch(apiUrl(), { headers: ghHeaders(), cache: 'no-store' });
  if (res.status === 404) throw new Error('data.json not found in ' + cfg.owner + '/' + cfg.repo);
  if (res.status === 401) throw new Error('Token rejected — check it in Settings.');
  if (!res.ok) throw new Error('GitHub error ' + res.status);
  const j = await res.json();
  fileSha = j.sha;
  return JSON.parse(b64decode(j.content));
}

async function saveRemote(message) {
  const body = {
    message: message || ('Dashboard update ' + todayISO()),
    content: b64encode(JSON.stringify(data, null, 2)),
    branch: cfg.branch
  };
  if (fileSha) body.sha = fileSha;
  let res = await fetch('https://api.github.com/repos/' + cfg.owner + '/' + cfg.repo + '/contents/' + cfg.path, {
    method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body)
  });
  if (res.status === 409 || res.status === 422) {
    // Stale sha — refetch and retry once (single-user, so last write wins)
    try {
      const cur = await fetch(apiUrl(), { headers: ghHeaders(), cache: 'no-store' });
      if (cur.ok) { body.sha = (await cur.json()).sha; }
      res = await fetch('https://api.github.com/repos/' + cfg.owner + '/' + cfg.repo + '/contents/' + cfg.path, {
        method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body)
      });
    } catch (e) { /* fall through */ }
  }
  if (!res.ok) throw new Error('Save failed (' + res.status + ')');
  const j = await res.json();
  fileSha = j.content.sha;
}

function setSync(state, label) {
  syncState = state;
  const el = $('#syncStatus');
  el.textContent = label;
  el.className = 'sync-status ' + (state === 'ok' ? 'ok' : state === 'err' ? 'err' : 'warn');
}

/* Persist: always cache locally; push to GitHub (debounced) when configured */
function persist(message) {
  localStorage.setItem(LS_CACHE, JSON.stringify(data));
  if (!cfg.token) { setSync('warn', 'this device only'); return; }
  setSync('warn', 'saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await saveRemote(message);
      setSync('ok', 'synced');
    } catch (e) {
      console.error(e);
      setSync('err', 'sync failed');
      toast('⚠ Sync failed: ' + e.message, 4000);
    }
  }, 600);
}

/* ---------------- Data access helpers ---------------- */

function migrate(d) {
  // Fill any missing top-level structures so older files never break the app
  const out = Object.assign({}, JSON.parse(JSON.stringify(DEFAULT_DATA)), d);
  out.settings = Object.assign({}, DEFAULT_DATA.settings, d.settings || {});
  out.focus = Object.assign({}, DEFAULT_DATA.focus, d.focus || {});
  return out;
}

function currentMonth() {
  const id = monthId();
  let m = data.months.find(x => x.id === id);
  if (!m) {
    m = {
      id: id,
      revenueRecurring: null, revenueSias: null, revenueOneOff: null,
      expenses: null, ownerPay: null, cashOnHand: null,
      arTotal: null, arOverdue: null,
      leadsNew: null, callsBooked: null, proposalsSent: null, proposalsWon: null,
      pipelineValue: null, topLeadSource: '',
      emailListSize: null, contentShipped: null, bestChannel: ''
    };
    data.months.push(m);
    data.months.sort((a, b) => a.id < b.id ? -1 : 1);
  }
  return m;
}

function monthRevenue(m) {
  if (m.revenueRecurring == null && m.revenueSias == null && m.revenueOneOff == null) return null;
  return (m.revenueRecurring || 0) + (m.revenueSias || 0) + (m.revenueOneOff || 0);
}

function ytdRevenue() {
  const yr = String(data.settings.year);
  return sum(data.months.filter(m => m.id.startsWith(yr)).map(m => monthRevenue(m) || 0));
}

function yearFraction() {
  const y = data.settings.year;
  const now = new Date();
  if (now.getFullYear() < y) return 0;
  if (now.getFullYear() > y) return 1;
  const start = new Date(y, 0, 1);
  const days = (now - start) / 86400000;
  const total = ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 366 : 365;
  return Math.min(1, days / total);
}

function closeRate() {
  // Rolling last 3 months with proposal data
  const ms = data.months.slice(-3);
  const sent = sum(ms.map(m => m.proposalsSent || 0));
  const won = sum(ms.map(m => m.proposalsWon || 0));
  if (!sent) return null;
  return won / sent;
}

function runwayMonths() {
  const m = currentMonth();
  if (m.cashOnHand == null) return null;
  const exp = data.months.filter(x => x.expenses != null && x.expenses > 0).slice(-3);
  if (!exp.length) return null;
  const avg = sum(exp.map(x => x.expenses)) / exp.length;
  if (!avg) return null;
  return m.cashOnHand / avg;
}

function light(status) {
  return '<span class="dot ' + (status || 'gray') + '"></span>';
}
function lightFor(value, goodMin, warnMin) {
  if (value == null || isNaN(value)) return 'gray';
  if (value >= goodMin) return 'green';
  if (value >= warnMin) return 'amber';
  return 'red';
}

function sparkline(values, opts) {
  opts = opts || {};
  const w = opts.w || 130, h = opts.h || 34, pad = 3;
  const vals = values.filter(v => v != null);
  if (vals.length < 2) return '';
  const min = Math.min.apply(null, vals.concat(opts.zeroBase ? [0] : []));
  const max = Math.max.apply(null, vals);
  const range = (max - min) || 1;
  const pts = values.map((v, i) => {
    if (v == null) return null;
    const x = pad + (i / (values.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / range) * (h - pad * 2);
    return [x, y];
  }).filter(Boolean);
  const path = pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  const last = pts[pts.length - 1];
  return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
    '<polyline points="' + path + '" fill="none" stroke="#65a30d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="3" fill="#65a30d"/></svg>';
}

/* ================================================================
   RENDERING
   ================================================================ */

function render() {
  $('#todayLabel').textContent = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  $('#cards').innerHTML =
    renderFocus() + renderMoney() + renderPipeline() +
    renderMarketing() + renderDelivery() + renderInitiative() + renderWeek();
  wireCardEvents();
}

/* ---- Focus ---- */
function renderFocus() {
  const s = data.settings, f = data.focus;
  const ytd = ytdRevenue();
  const goal = s.annualRevenueGoal || 0;
  const prog = goal ? Math.min(1, ytd / goal) : 0;
  const pace = yearFraction();
  const paceGap = ytd - goal * pace;

  const prioLi = (list, kind) => list.length
    ? list.map((p, i) =>
        '<li class="' + (p.done ? 'done' : '') + '" data-toggle="' + kind + ':' + i + '">' +
        '<span class="prio-check">' + (p.done ? '✓' : '') + '</span>' +
        '<span class="prio-text">' + esc(p.text) + '</span></li>').join('')
    : '<div class="prio-empty">Set these in your weekly check-in ↑</div>';

  return '<section class="card card-focus">' +
    '<div class="card-head"><h2>Focus</h2><button class="edit-btn" data-edit="focus">✎ edit</button></div>' +
    '<p class="theme-line">' + esc(s.annualTheme) + '</p>' +
    '<p class="northstar">🧭 ' + esc(s.northStar) + '</p>' +
    '<div class="goalbar-wrap">' +
      '<div class="goalbar-labels"><span><strong>' + fmtMoney(ytd) + '</strong> of ' + fmtMoney(goal) + ' (' + pct(prog) + ')</span>' +
      '<span>' + s.year + ' goal</span></div>' +
      '<div class="goalbar"><div class="goalbar-fill" style="width:' + (prog * 100).toFixed(1) + '%"></div>' +
      '<div class="goalbar-pace" style="left:' + (pace * 100).toFixed(1) + '%"></div></div>' +
      '<div class="goalbar-note">Tick = where today sits in the year. ' +
        (ytd === 0 ? 'Enter revenue in your first check-in.' :
          (paceGap >= 0 ? 'You’re ' + fmtMoney(paceGap) + ' ahead of pace. 🎉' : fmtMoney(-paceGap) + ' behind pace — pipeline card shows what to push.')) +
      '</div>' +
    '</div>' +
    '<div class="focus-cols">' +
      '<div class="focus-col"><h3>' + esc(f.quarterlyLabel || 'This quarter') + ' — top priorities</h3><ul class="prio-list">' + prioLi(f.quarterlyPriorities, 'q') + '</ul></div>' +
      '<div class="focus-col"><h3>This week — top 3</h3><ul class="prio-list">' + prioLi(f.weeklyPriorities, 'w') + '</ul></div>' +
    '</div></section>';
}

/* ---- Money ---- */
function renderMoney() {
  const s = data.settings;
  const m = currentMonth();
  const rev = monthRevenue(m);
  const target = s.monthlyRevenueTarget || Math.round((s.annualRevenueGoal || 0) / 12);
  const profit = (rev != null && m.expenses != null) ? rev - m.expenses : null;
  const run = runwayMonths();

  const revLight = lightFor(rev, target, target * 0.7);
  const profLight = profit == null ? 'gray' : (profit > 0 ? 'green' : 'red');
  const runLight = run == null ? 'gray' : lightFor(run, 3, 1.5);
  const arLight = m.arOverdue == null ? 'gray' : (m.arOverdue === 0 ? 'green' : (m.arOverdue <= 500 ? 'amber' : 'red'));

  const total = rev || 0;
  const seg = v => total ? ((v || 0) / total * 100).toFixed(1) + '%' : '0%';

  const hist = data.months.slice(-6);
  const spark = sparkline(hist.map(x => monthRevenue(x)), { zeroBase: true });

  return '<section class="card">' +
    '<div class="card-head"><h2>💰 Money — ' + monthLabel(m.id) + '</h2><button class="edit-btn" data-edit="money">✎ edit</button></div>' +
    '<div class="metric-grid">' +
      tile('Revenue', fmtMoney(rev), 'target ' + fmtMoney(target) + '/mo', revLight) +
      tile('Profit', fmtMoney(profit), m.expenses != null ? 'after ' + fmtMoney(m.expenses) + ' expenses' : 'enter expenses', profLight) +
      tile('Cash on hand', fmtMoney(m.cashOnHand), run != null ? '≈ ' + run.toFixed(1) + ' months runway' : 'runway needs expense history', runLight) +
      tile('Owed to you (A/R)', fmtMoney(m.arTotal), m.arOverdue != null ? fmtMoney(m.arOverdue) + ' overdue' : 'from Moxie', arLight) +
    '</div>' +
    (total ? (
      '<div class="split-bar">' +
        '<div class="split-recurring" style="width:' + seg(m.revenueRecurring) + '"></div>' +
        '<div class="split-sias" style="width:' + seg(m.revenueSias) + '"></div>' +
        '<div class="split-oneoff" style="width:' + seg(m.revenueOneOff) + '"></div></div>' +
      '<div class="split-legend">' +
        '<span><span class="swatch" style="background:#65a30d"></span>Recurring/SEO ' + fmtMoney(m.revenueRecurring) + '</span>' +
        '<span><span class="swatch" style="background:#a3e635"></span>Site in a Suitcase ' + fmtMoney(m.revenueSias) + '</span>' +
        '<span><span class="swatch" style="background:#d9f99d"></span>One-off/custom ' + fmtMoney(m.revenueOneOff) + '</span></div>'
    ) : '<div class="empty">No revenue entered for this month yet.</div>') +
    (spark ? '<div class="sparkline-row"><span>Revenue, last ' + hist.length + ' months</span>' + spark + '</div>' : '') +
    (m.ownerPay != null ? '<div class="sparkline-row"><span>Owner pay this month</span><strong>' + fmtMoney(m.ownerPay) + '</strong></div>' : '') +
    '</section>';
}

function tile(label, value, sub, lightStatus) {
  return '<div class="metric-tile">' +
    '<div class="metric-label">' + light(lightStatus) + esc(label) + '</div>' +
    '<div class="metric-value">' + value + '</div>' +
    (sub ? '<div class="metric-sub">' + esc(sub) + '</div>' : '') + '</div>';
}

/* ---- Pipeline ---- */
function renderPipeline() {
  const m = currentMonth();
  const cr = closeRate();
  const hist = data.months.slice(-6);
  const spark = sparkline(hist.map(x => x.leadsNew), { zeroBase: true });

  return '<section class="card">' +
    '<div class="card-head"><h2>📈 Pipeline — ' + monthLabel(m.id) + '</h2><button class="edit-btn" data-edit="pipeline">✎ edit</button></div>' +
    '<div class="metric-grid">' +
      tile('New leads', fmtNum(m.leadsNew), m.topLeadSource ? 'best source: ' + m.topLeadSource : '', m.leadsNew == null ? 'gray' : lightFor(m.leadsNew, 4, 2)) +
      tile('Calls booked', fmtNum(m.callsBooked), '', m.callsBooked == null ? 'gray' : lightFor(m.callsBooked, 2, 1)) +
      tile('Proposals sent', fmtNum(m.proposalsSent), (m.proposalsWon != null ? m.proposalsWon + ' won' : ''), 'gray') +
      tile('Close rate (3 mo)', pct(cr), '', cr == null ? 'gray' : lightFor(cr, 0.4, 0.25)) +
    '</div>' +
    '<div class="sparkline-row"><span>Pipeline value (open proposals + likely deals)</span><strong>' + fmtMoney(m.pipelineValue) + '</strong></div>' +
    (spark ? '<div class="sparkline-row"><span>Leads, last ' + hist.length + ' months</span>' + spark + '</div>' : '') +
    '</section>';
}

/* ---- Marketing ---- */
function renderMarketing() {
  const m = currentMonth();
  const prev = data.months[data.months.indexOf(m) - 1];
  let growth = '';
  if (m.emailListSize != null && prev && prev.emailListSize != null) {
    const d = m.emailListSize - prev.emailListSize;
    growth = (d >= 0 ? '+' : '') + d + ' vs last month';
  }
  return '<section class="card">' +
    '<div class="card-head"><h2>📣 Marketing — ' + monthLabel(m.id) + '</h2><button class="edit-btn" data-edit="marketing">✎ edit</button></div>' +
    '<div class="metric-grid">' +
      tile('Email list', fmtNum(m.emailListSize), growth, 'gray') +
      tile('Content shipped', fmtNum(m.contentShipped), 'posts / emails / pages', m.contentShipped == null ? 'gray' : lightFor(m.contentShipped, 4, 2)) +
    '</div>' +
    (m.bestChannel ? '<div class="sparkline-row"><span>Best channel this month</span><strong>' + esc(m.bestChannel) + '</strong></div>' : '') +
    '<div class="sparkline-row"><span style="font-style:italic">Activity ≠ outcome — leads (pipeline card) are the scoreboard.</span></div>' +
    '</section>';
}

/* ---- Delivery ---- */
function renderDelivery() {
  const label = { 'on-track': 'On track', 'at-risk': 'At risk', 'blocked': 'Blocked', 'done': 'Done' };
  const active = data.projects.filter(p => p.status !== 'done');
  const rows = active.length ? '<ul class="proj-list">' + active.map((p, i) => {
    const idx = data.projects.indexOf(p);
    const overdue = p.deadline && p.deadline < todayISO();
    return '<li data-proj="' + idx + '"><div class="proj-main">' +
      '<div class="proj-name">' + esc(p.name) + '</div>' +
      '<div class="proj-meta">' + esc(p.type || '') +
      (p.deadline ? ' · <span class="proj-deadline' + (overdue ? ' overdue' : '') + '">due ' + esc(p.deadline) + (overdue ? ' ⚠' : '') + '</span>' : '') +
      (p.renewal ? ' · renews ' + esc(p.renewal) : '') + '</div></div>' +
      '<span class="status-pill ' + p.status + '">' + label[p.status] + '</span></li>';
  }).join('') + '</ul>' : '<div class="empty">No active projects. Tap ✎ to add your client work.</div>';

  return '<section class="card">' +
    '<div class="card-head"><h2>🛠 Client work</h2><button class="edit-btn" data-edit="projects">✎ edit</button></div>' +
    rows + '</section>';
}

/* ---- Initiative (strategic horizon) ---- */
function renderInitiative() {
  const ini = data.initiative;
  const done = ini.milestones.filter(x => x.done).length;
  const total = ini.milestones.length;
  const items = ini.milestones.map((ms, i) =>
    '<li class="' + (ms.done ? 'done' : '') + '" data-toggle="m:' + i + '">' +
    '<span class="prio-check">' + (ms.done ? '✓' : '') + '</span>' +
    '<span class="prio-text">' + esc(ms.text) + '</span></li>').join('');
  return '<section class="card">' +
    '<div class="card-head"><h2>🚀 Big bet: ' + esc(ini.name) + '</h2><button class="edit-btn" data-edit="initiative">✎ edit</button></div>' +
    '<div class="milestone-progress">' + done + ' of ' + total + ' milestones</div>' +
    '<div class="goalbar"><div class="goalbar-fill" style="width:' + (total ? done / total * 100 : 0) + '%"></div></div>' +
    '<ul class="prio-list" style="margin-top:0.6rem">' + items + '</ul></section>';
}

/* ---- Week (time & energy) ---- */
function renderWeek() {
  const cap = data.settings.weeklyHoursCap || 15;
  const wk = data.weeks[data.weeks.length - 1];
  const hist = data.weeks.slice(-8);
  const hoursSpark = sparkline(hist.map(w => w.hoursWorked), { zeroBase: true });

  let body;
  if (!wk) {
    body = '<div class="empty">No check-ins yet. Hit “✓ Weekly check-in” to start the rhythm.</div>';
  } else {
    const hrs = wk.hoursWorked;
    const hoursPct = hrs != null ? Math.min(100, hrs / cap * 100) : 0;
    const hColor = hrs == null ? 'var(--line)' : hrs <= cap ? 'var(--green)' : hrs <= cap * 1.25 ? 'var(--amber)' : 'var(--red)';
    const energy = wk.energy;
    const scale = ENERGY_EMOJI.map((e, i) => '<span class="' + (energy != null && i < energy ? 'on' : '') + '">' + e + '</span>').join('');
    body =
      '<div class="week-bars">' +
      '<div><div class="hbar-label"><span>Hours worked (wk of ' + esc(wk.weekEnding) + ')</span><span><strong>' + fmtNum(hrs) + '</strong> / ' + cap + ' cap</span></div>' +
      '<div class="hbar"><div class="hbar-fill" style="width:' + hoursPct + '%;background:' + hColor + '"></div></div></div>' +
      '<div><div class="hbar-label"><span>Energy</span><span>' + (energy != null ? energy + '/5' : '—') + '</span></div>' +
      '<div class="energy-scale">' + scale + '</div></div></div>' +
      (wk.win ? '<div class="sparkline-row"><span>🏆 Win</span><span style="text-align:right">' + esc(wk.win) + '</span></div>' : '') +
      (wk.flag ? '<div class="sparkline-row"><span>🚩 Flag</span><span style="text-align:right;color:var(--red)">' + esc(wk.flag) + '</span></div>' : '') +
      (hoursSpark ? '<div class="sparkline-row"><span>Hours, last ' + hist.length + ' weeks</span>' + hoursSpark + '</div>' : '');
  }
  return '<section class="card">' +
    '<div class="card-head"><h2>⏱ Time & energy</h2><span class="hint">burnout guardrail</span></div>' +
    body + '</section>';
}

/* ---------------- Card event wiring ---------------- */

function wireCardEvents() {
  document.querySelectorAll('[data-toggle]').forEach(el => {
    el.addEventListener('click', () => {
      const [kind, i] = el.getAttribute('data-toggle').split(':');
      const list = kind === 'q' ? data.focus.quarterlyPriorities :
                   kind === 'w' ? data.focus.weeklyPriorities : data.initiative.milestones;
      list[i].done = !list[i].done;
      render();
      persist(kind === 'm' ? 'Milestone update' : 'Priority check-off');
    });
  });
  document.querySelectorAll('[data-edit]').forEach(el => {
    el.addEventListener('click', () => openEditor(el.getAttribute('data-edit')));
  });
  document.querySelectorAll('[data-proj]').forEach(el => {
    el.addEventListener('click', () => editProject(Number(el.getAttribute('data-proj'))));
  });
}

/* ================================================================
   MODALS & FORMS
   ================================================================ */

function openModal(html) {
  closeModal();
  const root = $('#modalRoot');
  root.innerHTML = '<div class="modal-backdrop"><div class="modal">' + html + '</div></div>';
  root.querySelector('.modal-backdrop').addEventListener('click', e => {
    if (e.target.classList.contains('modal-backdrop')) closeModal();
  });
  return root.querySelector('.modal');
}
function closeModal() { $('#modalRoot').innerHTML = ''; }

function fieldHtml(f, val) {
  const v = val == null ? '' : val;
  const hint = f.hint ? ' <span class="fhint">' + esc(f.hint) + '</span>' : '';
  let input;
  if (f.type === 'select') {
    input = '<select name="' + f.key + '">' + f.options.map(o =>
      '<option value="' + esc(o.value) + '"' + (o.value === v ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select>';
  } else if (f.type === 'textarea') {
    input = '<textarea name="' + f.key + '" placeholder="' + esc(f.ph || '') + '">' + esc(v) + '</textarea>';
  } else {
    input = '<input type="' + (f.type || 'text') + '" name="' + f.key + '" value="' + esc(v) + '"' +
      (f.type === 'number' ? ' inputmode="decimal" step="any"' : '') +
      ' placeholder="' + esc(f.ph || '') + '">';
  }
  return '<div class="field"><label>' + esc(f.label) + hint + '</label>' + input + '</div>';
}

function readForm(modal, fields) {
  const out = {};
  fields.forEach(f => {
    const el = modal.querySelector('[name="' + f.key + '"]');
    if (!el) return;
    out[f.key] = f.type === 'number' ? num(el.value) : el.value.trim();
  });
  return out;
}

/* Simple one-page form modal */
function formModal(title, sub, fields, values, onSave, extraHtml) {
  const m = openModal(
    '<h2>' + esc(title) + '</h2>' + (sub ? '<p class="modal-sub">' + esc(sub) + '</p>' : '') +
    (extraHtml || '') +
    fields.map(f => fieldHtml(f, values[f.key])).join('') +
    '<div class="modal-actions"><button class="btn btn-plain" data-act="cancel">Cancel</button>' +
    '<span class="spacer"></span><button class="btn btn-primary" data-act="save">Save</button></div>'
  );
  m.querySelector('[data-act="cancel"]').onclick = closeModal;
  m.querySelector('[data-act="save"]').onclick = () => { onSave(readForm(m, fields), m); };
  return m;
}

/* ---------------- Editors ---------------- */

const MONEY_FIELDS = [
  { key: 'revenueRecurring', label: 'Recurring revenue (SEO retainers, care plans)', type: 'number', ph: '0' },
  { key: 'revenueSias', label: 'Site in a Suitcase revenue', type: 'number', ph: '0' },
  { key: 'revenueOneOff', label: 'One-off / custom project revenue', type: 'number', ph: '0' },
  { key: 'expenses', label: 'Business expenses this month', type: 'number', ph: '0' },
  { key: 'ownerPay', label: 'Owner pay (what you paid yourself)', type: 'number', ph: '0' },
  { key: 'cashOnHand', label: 'Cash in business account today', type: 'number', ph: '0' },
  { key: 'arTotal', label: 'Invoiced & unpaid (A/R total)', type: 'number', ph: '0', hint: '(from Moxie)' },
  { key: 'arOverdue', label: '…of which overdue', type: 'number', ph: '0' }
];
const PIPELINE_FIELDS = [
  { key: 'leadsNew', label: 'New leads / inquiries this month', type: 'number', ph: '0' },
  { key: 'callsBooked', label: 'Discovery calls booked', type: 'number', ph: '0' },
  { key: 'proposalsSent', label: 'Proposals sent', type: 'number', ph: '0' },
  { key: 'proposalsWon', label: 'Proposals won (signed)', type: 'number', ph: '0' },
  { key: 'pipelineValue', label: 'Open pipeline value ($)', type: 'number', ph: '0', hint: 'proposals out + likely deals' },
  { key: 'topLeadSource', label: 'Where did leads come from?', type: 'text', ph: 'referral, SEO, Instagram…' }
];
const MARKETING_FIELDS = [
  { key: 'emailListSize', label: 'Email list size', type: 'number', ph: '0' },
  { key: 'contentShipped', label: 'Content shipped (posts, emails, pages)', type: 'number', ph: '0' },
  { key: 'bestChannel', label: 'Best-performing channel', type: 'text', ph: 'e.g. Instagram reels' }
];

function openEditor(kind) {
  if (kind === 'money') return editMonth('Money — ' + monthLabel(currentMonth().id), MONEY_FIELDS);
  if (kind === 'pipeline') return editMonth('Pipeline — ' + monthLabel(currentMonth().id), PIPELINE_FIELDS);
  if (kind === 'marketing') return editMonth('Marketing — ' + monthLabel(currentMonth().id), MARKETING_FIELDS);
  if (kind === 'focus') return editFocus();
  if (kind === 'projects') return editProjects();
  if (kind === 'initiative') return editInitiative();
}

function editMonth(title, fields) {
  const m = currentMonth();
  formModal(title, 'Month-to-date numbers. Update during your weekly check-in.', fields, m, vals => {
    Object.assign(m, vals);
    closeModal(); render(); persist(title);
  });
}

/* Focus editor: theme, north star, quarterly + weekly priority lists */
function editFocus() {
  const f = data.focus, s = data.settings;
  const listRows = (list, name) => list.map((p, i) =>
    '<div class="list-editor-row"><input type="text" data-list="' + name + '" value="' + esc(p.text) + '">' +
    '<button class="del" data-del="' + name + ':' + i + '">✕</button></div>').join('') +
    '<button class="btn btn-secondary" data-add="' + name + '" style="margin-bottom:0.4rem">+ add</button>';

  const m = openModal(
    '<h2>Edit focus</h2><p class="modal-sub">The top of the page = what actually matters.</p>' +
    fieldHtml({ key: 'annualTheme', label: 'Annual theme', type: 'text' }, s.annualTheme) +
    fieldHtml({ key: 'northStar', label: 'North star (one sentence)', type: 'text' }, s.northStar) +
    fieldHtml({ key: 'quarterlyLabel', label: 'Quarter label', type: 'text' }, f.quarterlyLabel) +
    '<div class="subhead">Quarterly priorities (max 3 recommended)</div><div id="qList">' + listRows(f.quarterlyPriorities, 'q') + '</div>' +
    '<div class="subhead">This week’s top 3</div><div id="wList">' + listRows(f.weeklyPriorities, 'w') + '</div>' +
    '<div class="modal-actions"><button class="btn btn-plain" data-act="cancel">Cancel</button><span class="spacer"></span>' +
    '<button class="btn btn-primary" data-act="save">Save</button></div>'
  );

  const wire = () => {
    m.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { b.parentElement.remove(); });
    m.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
      const row = document.createElement('div');
      row.className = 'list-editor-row';
      row.innerHTML = '<input type="text" data-list="' + b.getAttribute('data-add') + '"><button class="del">✕</button>';
      row.querySelector('.del').onclick = () => row.remove();
      b.before(row);
      row.querySelector('input').focus();
    });
  };
  wire();

  m.querySelector('[data-act="cancel"]').onclick = closeModal;
  m.querySelector('[data-act="save"]').onclick = () => {
    s.annualTheme = m.querySelector('[name="annualTheme"]').value.trim();
    s.northStar = m.querySelector('[name="northStar"]').value.trim();
    f.quarterlyLabel = m.querySelector('[name="quarterlyLabel"]').value.trim();
    const collect = (name, old) => Array.from(m.querySelectorAll('input[data-list="' + name + '"]'))
      .map((inp, i) => ({ text: inp.value.trim(), done: (old[i] && old[i].text === inp.value.trim()) ? old[i].done : false }))
      .filter(p => p.text);
    f.quarterlyPriorities = collect('q', f.quarterlyPriorities);
    f.weeklyPriorities = collect('w', f.weeklyPriorities);
    closeModal(); render(); persist('Edit focus');
  };
}

/* Projects list editor */
function editProjects() {
  const rows = data.projects.map((p, i) =>
    '<div class="list-editor-row"><input type="text" value="' + esc(p.name) + '" readonly data-open="' + i + '" style="background:var(--bg);cursor:pointer">' +
    '<span class="status-pill ' + p.status + '">' + p.status.replace('-', ' ') + '</span></div>').join('');
  const m = openModal(
    '<h2>Client work</h2><p class="modal-sub">Tap a project to edit it, or add a new one.</p>' +
    (rows || '<div class="empty">Nothing yet.</div>') +
    '<div class="modal-actions"><button class="btn btn-plain" data-act="cancel">Close</button><span class="spacer"></span>' +
    '<button class="btn btn-primary" data-act="add">+ New project</button></div>'
  );
  m.querySelectorAll('[data-open]').forEach(inp => inp.onclick = () => editProject(Number(inp.getAttribute('data-open'))));
  m.querySelector('[data-act="cancel"]').onclick = closeModal;
  m.querySelector('[data-act="add"]').onclick = () => editProject(-1);
}

function editProject(idx) {
  const isNew = idx < 0;
  const p = isNew ? { name: '', type: '', status: 'on-track', deadline: '', renewal: '', notes: '' } : data.projects[idx];
  const fields = [
    { key: 'name', label: 'Project / client', type: 'text', ph: 'e.g. Reef Tours — website' },
    { key: 'type', label: 'Type', type: 'select', options: [
      { value: 'Custom site', label: 'Custom site' }, { value: 'Site in a Suitcase', label: 'Site in a Suitcase' },
      { value: 'Local SEO', label: 'Local SEO (retainer)' }, { value: 'Other', label: 'Other' }] },
    { key: 'status', label: 'Status', type: 'select', options: [
      { value: 'on-track', label: '🟢 On track' }, { value: 'at-risk', label: '🟡 At risk' },
      { value: 'blocked', label: '🔴 Blocked (waiting on client?)' }, { value: 'done', label: '✓ Done / archived' }] },
    { key: 'deadline', label: 'Next deadline / launch', type: 'date' },
    { key: 'renewal', label: 'Retainer renewal date (if any)', type: 'date' },
    { key: 'notes', label: 'Notes', type: 'textarea' }
  ];
  const m = formModal(isNew ? 'New project' : 'Edit project', '', fields, p, vals => {
    if (!vals.name) { toast('Give it a name'); return; }
    if (isNew) data.projects.push(vals); else Object.assign(p, vals);
    closeModal(); render(); persist('Project update: ' + vals.name);
  });
  if (!isNew) {
    const actions = m.querySelector('.modal-actions');
    const del = document.createElement('button');
    del.className = 'btn btn-danger';
    del.textContent = 'Delete';
    del.onclick = () => { data.projects.splice(idx, 1); closeModal(); render(); persist('Project removed'); };
    actions.insertBefore(del, actions.querySelector('.spacer'));
  }
}

/* Initiative editor */
function editInitiative() {
  const ini = data.initiative;
  const rows = ini.milestones.map((ms, i) =>
    '<div class="list-editor-row"><input type="text" data-list="m" value="' + esc(ms.text) + '">' +
    '<button class="del">✕</button></div>').join('');
  const m = openModal(
    '<h2>Big bet</h2><p class="modal-sub">The #1 strategic initiative. One at a time.</p>' +
    fieldHtml({ key: 'name', label: 'Initiative name', type: 'text' }, ini.name) +
    '<div class="subhead">Milestones</div><div id="msList">' + rows + '</div>' +
    '<button class="btn btn-secondary" data-act="add">+ add milestone</button>' +
    '<div class="modal-actions"><button class="btn btn-plain" data-act="cancel">Cancel</button><span class="spacer"></span>' +
    '<button class="btn btn-primary" data-act="save">Save</button></div>'
  );
  m.querySelectorAll('.del').forEach(b => b.onclick = () => b.parentElement.remove());
  m.querySelector('[data-act="add"]').onclick = e => {
    const row = document.createElement('div');
    row.className = 'list-editor-row';
    row.innerHTML = '<input type="text" data-list="m"><button class="del">✕</button>';
    row.querySelector('.del').onclick = () => row.remove();
    $('#msList', m).appendChild(row);
    row.querySelector('input').focus();
  };
  m.querySelector('[data-act="cancel"]').onclick = closeModal;
  m.querySelector('[data-act="save"]').onclick = () => {
    const old = ini.milestones;
    ini.name = m.querySelector('[name="name"]').value.trim() || ini.name;
    ini.milestones = Array.from(m.querySelectorAll('input[data-list="m"]'))
      .map(inp => {
        const t = inp.value.trim();
        const prev = old.find(o => o.text === t);
        return { text: t, done: prev ? prev.done : false };
      }).filter(x => x.text);
    closeModal(); render(); persist('Big bet update');
  };
}

/* ================================================================
   WEEKLY CHECK-IN WIZARD
   ================================================================ */

function openCheckin() {
  const m = currentMonth();
  const prevWeek = data.weeks[data.weeks.length - 1] || {};
  const pending = {
    week: { id: 'wk-' + todayISO(), weekEnding: todayISO(), hoursWorked: null, energy: null, win: '', flag: '' },
    month: Object.assign({}, m),
    weeklyPriorities: [null, null, null].map((_, i) => '')
  };

  const steps = [
    { title: 'This week', sub: 'Two numbers, two sentences. 60 seconds.',
      render: () =>
        fieldHtml({ key: 'hoursWorked', label: 'Hours worked this week', type: 'number', ph: 'e.g. 12', hint: '(cap: ' + (data.settings.weeklyHoursCap || 15) + ')' }, pending.week.hoursWorked) +
        '<div class="field"><label>Energy this week</label><div class="seg-energy" id="segEnergy">' +
        ENERGY_EMOJI.map((e, i) => '<button type="button" data-e="' + (i + 1) + '"' + (pending.week.energy === i + 1 ? ' class="sel"' : '') + '>' + e + '</button>').join('') +
        '</div></div>' +
        fieldHtml({ key: 'win', label: '🏆 Biggest win', type: 'text', ph: 'What moved the needle?' }, pending.week.win) +
        fieldHtml({ key: 'flag', label: '🚩 Anything worrying?', type: 'text', ph: 'Leave blank if nothing' }, pending.week.flag),
      collect: modal => {
        pending.week.hoursWorked = num(modal.querySelector('[name="hoursWorked"]').value);
        pending.week.win = modal.querySelector('[name="win"]').value.trim();
        pending.week.flag = modal.querySelector('[name="flag"]').value.trim();
      },
      wire: modal => {
        modal.querySelectorAll('#segEnergy button').forEach(b => b.onclick = () => {
          pending.week.energy = Number(b.getAttribute('data-e'));
          modal.querySelectorAll('#segEnergy button').forEach(x => x.classList.remove('sel'));
          b.classList.add('sel');
        });
      } },
    { title: 'Next week’s top 3', sub: 'The single most useful part of this whole dashboard. What are the 1–3 things that matter most next week?',
      render: () => [0, 1, 2].map(i =>
        fieldHtml({ key: 'p' + i, label: 'Priority ' + (i + 1) + (i > 0 ? ' (optional)' : ''), type: 'text', ph: i === 0 ? 'The one thing' : '' },
          pending.weeklyPriorities[i] || (data.focus.weeklyPriorities[i] && !data.focus.weeklyPriorities[i].done ? data.focus.weeklyPriorities[i].text : ''))).join(''),
      collect: modal => {
        pending.weeklyPriorities = [0, 1, 2].map(i => modal.querySelector('[name="p' + i + '"]').value.trim());
      } },
    { title: 'Money snapshot', sub: 'Open Moxie + Stripe in another tab. Month-to-date for ' + monthLabel(m.id) + '.',
      render: () => MONEY_FIELDS.map(f => fieldHtml(f, pending.month[f.key])).join(''),
      collect: modal => Object.assign(pending.month, readForm(modal, MONEY_FIELDS)) },
    { title: 'Pipeline & marketing', sub: 'Leads move before revenue does — this is the early-warning block.',
      render: () => PIPELINE_FIELDS.map(f => fieldHtml(f, pending.month[f.key])).join('') +
        '<div class="subhead">Marketing</div>' + MARKETING_FIELDS.map(f => fieldHtml(f, pending.month[f.key])).join(''),
      collect: modal => {
        Object.assign(pending.month, readForm(modal, PIPELINE_FIELDS));
        Object.assign(pending.month, readForm(modal, MARKETING_FIELDS));
      } },
    { title: 'Project status', sub: 'Quick flag check — anything at risk or blocked?',
      render: () => data.projects.filter(p => p.status !== 'done').length
        ? data.projects.map((p, i) => p.status === 'done' ? '' :
            '<div class="field"><label>' + esc(p.name) + '</label><select data-pstat="' + i + '">' +
            ['on-track', 'at-risk', 'blocked', 'done'].map(s2 =>
              '<option value="' + s2 + '"' + (p.status === s2 ? ' selected' : '') + '>' +
              ({ 'on-track': '🟢 On track', 'at-risk': '🟡 At risk', 'blocked': '🔴 Blocked', 'done': '✓ Done' })[s2] + '</option>').join('') +
            '</select></div>').join('')
        : '<div class="empty">No active projects — nothing to flag. 🎉</div>',
      collect: modal => {
        modal.querySelectorAll('[data-pstat]').forEach(sel => {
          data.projects[Number(sel.getAttribute('data-pstat'))].status = sel.value;
        });
      } }
  ];

  let step = 0;
  function show() {
    const s = steps[step];
    const dots = steps.map((_, i) => '<span class="' + (i <= step ? 'on' : '') + '"></span>').join('');
    const modal = openModal(
      '<h2>Weekly check-in · ' + (step + 1) + '/' + steps.length + ' — ' + esc(s.title) + '</h2>' +
      '<div class="wizard-dots">' + dots + '</div>' +
      '<p class="modal-sub">' + s.sub + '</p>' +
      s.render() +
      '<div class="modal-actions">' +
      (step > 0 ? '<button class="btn btn-plain" data-act="back">← Back</button>' : '<button class="btn btn-plain" data-act="cancel">Cancel</button>') +
      '<span class="spacer"></span>' +
      '<button class="btn btn-primary" data-act="next">' + (step === steps.length - 1 ? '✓ Finish' : 'Next →') + '</button></div>'
    );
    if (s.wire) s.wire(modal);
    const back = modal.querySelector('[data-act="back"]');
    if (back) back.onclick = () => { s.collect(modal); step--; show(); };
    const cancel = modal.querySelector('[data-act="cancel"]');
    if (cancel) cancel.onclick = closeModal;
    modal.querySelector('[data-act="next"]').onclick = () => {
      s.collect(modal);
      if (step === steps.length - 1) finish(); else { step++; show(); }
    };
  }

  function finish() {
    // Week record: replace if a check-in already exists for the same weekEnding
    const existing = data.weeks.findIndex(w => w.weekEnding === pending.week.weekEnding);
    if (existing >= 0) data.weeks[existing] = pending.week; else data.weeks.push(pending.week);
    if (data.weeks.length > 60) data.weeks = data.weeks.slice(-60);
    // Month numbers
    Object.assign(currentMonth(), pending.month, { id: currentMonth().id });
    // Weekly priorities
    const ps = pending.weeklyPriorities.filter(t => t);
    if (ps.length) data.focus.weeklyPriorities = ps.map(t => {
      const prev = data.focus.weeklyPriorities.find(p => p.text === t);
      return { text: t, done: prev ? prev.done : false };
    });
    closeModal(); render();
    persist('Weekly check-in ' + pending.week.weekEnding);
    toast('✓ Check-in saved. See you next week, CEO.');
  }

  show();
}

/* ================================================================
   SETTINGS
   ================================================================ */

function openSettings() {
  const s = data.settings;
  const fields = [
    { key: 'annualRevenueGoal', label: 'Annual revenue goal ($)', type: 'number' },
    { key: 'monthlyRevenueTarget', label: 'Monthly revenue target ($)', type: 'number', hint: '(≈ goal ÷ 12)' },
    { key: 'weeklyHoursCap', label: 'Weekly hours cap', type: 'number' },
    { key: 'year', label: 'Dashboard year', type: 'number' }
  ];
  const ghFields = [
    { key: 'owner', label: 'GitHub username', type: 'text' },
    { key: 'repo', label: 'Data repo (private)', type: 'text' },
    { key: 'token', label: 'GitHub token', type: 'password', ph: cfg.token ? '••••••• (saved on this device)' : 'github_pat_…', hint: '(stored only on this device)' }
  ];
  const m = openModal(
    '<h2>Settings</h2>' +
    '<div class="subhead">Targets</div>' +
    fields.map(f => fieldHtml(f, s[f.key])).join('') +
    '<div class="subhead">Sync (GitHub)</div>' +
    '<div class="notice">Data lives in your private repo <strong>' + esc(cfg.owner + '/' + cfg.repo) + '</strong>. Paste a fine-grained token with <em>Contents: read & write</em> on that repo. Do this once per device (phone + laptop). See the README for the 2-minute walkthrough.</div>' +
    ghFields.map(f => fieldHtml(f, f.key === 'token' ? '' : cfg[f.key])).join('') +
    '<div class="subhead">Backup</div>' +
    '<div class="modal-actions" style="margin-top:0.3rem;justify-content:flex-start">' +
    '<button class="btn btn-secondary" data-act="export">Download JSON</button>' +
    '<button class="btn btn-secondary" data-act="reload">↻ Reload from cloud</button></div>' +
    '<div class="modal-actions"><button class="btn btn-plain" data-act="cancel">Cancel</button><span class="spacer"></span>' +
    '<button class="btn btn-primary" data-act="save">Save</button></div>'
  );
  m.querySelector('[data-act="cancel"]').onclick = closeModal;
  m.querySelector('[data-act="export"]').onclick = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ceo-dashboard-backup-' + todayISO() + '.json';
    a.click();
  };
  m.querySelector('[data-act="reload"]').onclick = async () => {
    if (!cfg.token) { toast('Add a token first'); return; }
    try { data = migrate(await loadRemote()); localStorage.setItem(LS_CACHE, JSON.stringify(data)); closeModal(); render(); setSync('ok', 'synced'); toast('Reloaded from GitHub'); }
    catch (e) { toast('⚠ ' + e.message, 4000); }
  };
  m.querySelector('[data-act="save"]').onclick = async () => {
    const v = readForm(m, fields);
    Object.assign(s, v);
    const g = readForm(m, ghFields);
    cfg.owner = g.owner || cfg.owner;
    cfg.repo = g.repo || cfg.repo;
    if (g.token) cfg.token = g.token;
    saveCfg();
    closeModal();
    if (g.token) {
      // First-time token: pull the cloud copy if it has more data than local
      try {
        const remote = migrate(await loadRemote());
        const localEmpty = !data.months.length && !data.weeks.length && !data.projects.length;
        if (localEmpty) { data = remote; localStorage.setItem(LS_CACHE, JSON.stringify(data)); }
        setSync('ok', 'synced');
        toast('✓ Connected to GitHub');
      } catch (e) { setSync('err', 'sync failed'); toast('⚠ ' + e.message, 4500); }
    }
    render(); persist('Settings update');
  };
}

/* ================================================================
   BOOT
   ================================================================ */

async function boot() {
  // 1. Instant paint from local cache (or defaults)
  try {
    const cached = localStorage.getItem(LS_CACHE);
    data = cached ? migrate(JSON.parse(cached)) : JSON.parse(JSON.stringify(DEFAULT_DATA));
  } catch (e) {
    data = JSON.parse(JSON.stringify(DEFAULT_DATA));
  }
  render();
  setSync(cfg.token ? 'warn' : 'warn', cfg.token ? 'loading…' : 'this device only');

  // 2. Refresh from GitHub if configured
  if (cfg.token) {
    try {
      data = migrate(await loadRemote());
      localStorage.setItem(LS_CACHE, JSON.stringify(data));
      render();
      setSync('ok', 'synced');
    } catch (e) {
      console.error(e);
      setSync('err', 'offline — showing last saved');
    }
  }

  $('#btnCheckin').addEventListener('click', openCheckin);
  $('#btnSettings').addEventListener('click', openSettings);
}

boot();
