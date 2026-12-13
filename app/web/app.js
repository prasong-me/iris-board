'use strict';

/* ============================================================== state */

const state = {
  board: null,
  selected: null,
  detail: null,
  chat: [],
  busy: false,
  tabs: [{ id: 'welcome', kind: 'welcome', label: 'Welcome', closable: false }],
  activeTab: 'welcome',
  openSteps: new Set(),
  view: 'explorer',
  autoRefresh: 'off',
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function svg(paths, size = 16, extra = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  s.innerHTML = paths;
  return s;
}

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { detail: text }; }
  if (!res.ok) {
    const detail = body && body.detail ? body.detail : `HTTP ${res.status}`;
    throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
  }
  return body;
}

/* ============================================================== settings */

function loadSettings() {
  try {
    const raw = localStorage.getItem('iris.settings');
    if (!raw) return;
    const s = JSON.parse(raw);
    if (s.density === 'compact') document.body.classList.add('compact');
    if (s.autoRefresh) state.autoRefresh = s.autoRefresh;
  } catch { /* ignore */ }
  $('#densitySel').value = document.body.classList.contains('compact') ? 'compact' : 'comfortable';
  $('#autoRefreshSel').value = state.autoRefresh;
}

function saveSettings() {
  localStorage.setItem('iris.settings', JSON.stringify({
    density: document.body.classList.contains('compact') ? 'compact' : 'comfortable',
    autoRefresh: state.autoRefresh,
  }));
}

$('#densitySel').addEventListener('change', (e) => {
  document.body.classList.toggle('compact', e.target.value === 'compact');
  saveSettings();
});
$('#autoRefreshSel').addEventListener('change', (e) => {
  state.autoRefresh = e.target.value;
  saveSettings();
  startAutoRefresh();
});

let refreshTimer = null;
function startAutoRefresh() {
  clearInterval(refreshTimer);
  const ms = Number(state.autoRefresh) * 1000;
  if (ms > 0) refreshTimer = setInterval(() => { loadBoard().catch(() => {}); }, ms);
}

/* ============================================================== health */

async function loadHealth() {
  const node = $('#health');
  try {
    const h = await api('/health');
    node.textContent = h.status === 'ok' ? `● ${h.db}` : `● ${h.db}`;
    node.className = 'health ' + (h.status === 'ok' ? 'ok' : 'bad');
    node.title = `Runtime ${h.status} · database ${h.db} · assistant ${h.chat}`;
    $('#chatHint').textContent = h.chat === 'configured'
      ? ''
      : 'Assistant offline — OPENAI_API_KEY is not set on the server.';
  } catch {
    node.textContent = '● offline';
    node.className = 'health bad';
  }
}

/* ============================================================== tabs */

const PANE_OF = { welcome: 'welcome', board: 'board', guide: 'guide', keys: 'keys' };

function renderTabs() {
  const wrap = $('#tabs');
  wrap.replaceChildren();
  for (const t of state.tabs) {
    const btn = el('button', 'tab' + (t.id === state.activeTab ? ' is-active' : ''));
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    const ico = svg(
      t.kind === 'work'
        ? '<path d="M3 2h6l4 4v8H3z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M9 2v4h4" fill="none" stroke="currentColor" stroke-width="1.3"/>'
        : t.kind === 'board'
          ? '<rect x="2" y="2.5" width="3.4" height="11" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="6.4" y="2.5" width="3.4" height="7" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="10.8" y="2.5" width="3.2" height="9" fill="none" stroke="currentColor" stroke-width="1.2"/>'
          : '<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 5v3.2l2 1.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
      13,
    );
    btn.append(ico, el('span', 'tab-label', t.label));
    if (t.closable) {
      const x = el('span', 'tab-close');
      x.append(svg('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>', 12));
      x.addEventListener('click', (ev) => { ev.stopPropagation(); closeTab(t.id); });
      btn.append(x);
    }
    btn.addEventListener('click', () => activateTab(t.id));
    wrap.append(btn);
  }
}

function openTab(tab) {
  const existing = state.tabs.find((t) => t.id === tab.id);
  if (existing) {
    if (tab.label) existing.label = tab.label;
  } else {
    state.tabs.push({ ...tab, closable: true });
  }
  activateTab(tab.id);
}

function activateTab(id) {
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab) return;
  state.activeTab = id;
  renderTabs();
  const pane = tab.kind === 'work' ? 'work' : (PANE_OF[tab.kind] || 'welcome');
  $$('.pane').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === pane));
  $('#ccLabel').textContent = tab.kind === 'work'
    ? `${tab.label} — IRIS Workspace`
    : `${tab.label} — IRIS Workspace`;
  if (tab.kind === 'work') loadDetail();
}

function closeTab(id) {
  const i = state.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  state.tabs.splice(i, 1);
  if (state.activeTab === id) {
    const next = state.tabs[Math.max(0, i - 1)] || state.tabs[0];
    if (next) activateTab(next.id);
  } else {
    renderTabs();
  }
}

function openWorkTab(id, title) {
  openTab({ id: 'work:' + id, kind: 'work', label: title || id, workId: id });
}

function openBoardTab() {
  openTab({ id: 'board', kind: 'board', label: 'Board' });
}

function openGuideTab() {
  openTab({ id: 'guide', kind: 'guide', label: 'Five gates' });
}

function openKeysTab() {
  openTab({ id: 'keys', kind: 'keys', label: 'Shortcuts' });
}

/* ============================================================== board */

async function loadBoard() {
  state.board = await api('/api/board');
  renderBoard();
  renderTree();
  renderWelcomeRecent();
  renderStepsView();
  renderStatus();
}

function renderBoard() {
  const { columns, counts } = state.board;
  const labels = { queued: 'Queued', running: 'Running', blocked: 'Blocked', done: 'Delivered' };
  const wrap = $('#columns');
  if (!wrap) return;
  wrap.replaceChildren();

  for (const key of ['queued', 'running', 'blocked', 'done']) {
    const col = el('section', 'col');
    const head = el('div', 'col-head');
    head.append(el('span', 'dot ' + key), el('span', null, labels[key]), el('span', 'count', String(counts[key])));
    col.append(head);

    const list = el('div', 'cards');
    if (!columns[key].length) {
      const empty = el('p', 'muted', key === 'done' ? 'Nothing delivered yet.' : 'Empty');
      empty.style.padding = '2px';
      empty.style.fontSize = '11.5px';
      list.append(empty);
    }
    for (const card of columns[key]) list.append(renderCard(card));
    col.append(list);
    wrap.append(col);
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  $('#boardSummary').textContent = total
    ? `${total} work unit${total === 1 ? '' : 's'} · ${counts.done} delivered · ${counts.blocked} blocked`
    : 'No work units yet. Create one to start the five-step flow.';
}

function renderCard(card) {
  const btn = el('button', 'card');
  btn.type = 'button';
  if (state.selected === card.id) btn.classList.add('is-selected');
  btn.append(el('div', 'card-title', card.title));

  const meta = el('div', 'card-meta');
  meta.append(el('span', 'pill', `${card.steps_passed.length}/5`));
  meta.append(el('span', 'pill', `${card.attempts} att`));
  if (card.errors) meta.append(el('span', 'pill err', `${card.errors} err`));
  btn.append(meta);

  const bars = el('div', 'bars');
  for (const s of card.steps) {
    const b = el('div', 'bar ' + s.status);
    b.title = `${s.step}. ${s.name} — ${s.status}`;
    bars.append(b);
  }
  btn.append(bars);
  btn.addEventListener('click', () => openWork(card.id, card.title));
  return btn;
}

/* ============================================================== tree */

function renderTree() {
  const tree = $('#tree');
  if (!tree) return;
  tree.replaceChildren();
  const b = state.board;
  if (!b) return;

  // Workspace root
  const root = el('button', 'tree-row is-open');
  root.type = 'button';
  root.append(el('span', 'chev'));
  root.querySelector('.chev').append(svg('<path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>', 14));
  root.append(svg('<path d="M2 4.5h4l1.2 1.5H14v7.5H2z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>', 15));
  root.append(el('span', 'label', 'IRIS-WORKSPACE'));
  tree.append(root);

  const kids = el('div', 'tree-children is-open');

  // group: work units
  const groups = [
    ['Queued', 'queued', b.columns.queued],
    ['Running', 'running', b.columns.running],
    ['Blocked', 'blocked', b.columns.blocked],
    ['Delivered', 'done', b.columns.done],
  ];

  for (const [label, key, items] of groups) {
    const g = el('button', 'tree-row');
    g.type = 'button';
    g.append(el('span', 'chev'));
    g.querySelector('.chev').append(svg('<path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>', 14));
    g.append(el('span', 'dot ' + key));
    g.append(el('span', 'label', label));
    g.append(el('span', 'badge', String(items.length)));
    const sub = el('div', 'tree-children');

    const expanded = items.length > 0;
    if (expanded) { g.classList.add('is-open'); sub.classList.add('is-open'); }

    g.addEventListener('click', (ev) => {
      ev.stopPropagation();
      g.classList.toggle('is-open');
      sub.classList.toggle('is-open');
    });

    for (const item of items) {
      const r = el('button', 'tree-row' + (state.selected === item.id ? ' is-selected' : ''));
      r.type = 'button';
      r.append(el('span', 'chev'));
      r.append(svg('<path d="M3 2h6l4 4v8H3z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>', 14));
      r.append(el('span', 'label', item.title));
      const passed = item.steps_passed.length;
      const badge = el('span', 'badge' + (item.errors ? ' err' : ''), `${passed}/5`);
      r.append(badge);
      r.title = `${item.id} · ${item.status}`;
      r.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openWork(item.id, item.title);
      });
      sub.append(r);
    }

    if (!items.length) {
      const e = el('div', 'tree-row');
      e.style.paddingLeft = '30px';
      e.style.color = '#6d6d6d';
      e.style.cursor = 'default';
      e.append(el('span', 'label', '— empty —'));
      sub.append(e);
    }

    kids.append(g, sub);
  }

  tree.append(kids);

  const total = Object.values(b.counts).reduce((a, c) => a + c, 0);
  $('#treeFoot').textContent = `${total} work unit${total === 1 ? '' : 's'} · ${b.counts.done} delivered`;
}

$('#refreshBtn').addEventListener('click', () => {
  loadBoard().catch((e) => toast(e.message, true));
});

/* ============================================================== search */

$('#searchInput').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  const box = $('#searchResults');
  box.replaceChildren();
  if (!state.board) return;
  const all = Object.values(state.board.columns).flat();
  const hits = q
    ? all.filter((w) => w.id.toLowerCase().includes(q) || w.title.toLowerCase().includes(q))
    : all;
  if (!hits.length) {
    box.append(el('p', 'hint', 'No matching work units.'));
    return;
  }
  for (const w of hits) {
    const r = el('button', 'tree-row');
    r.type = 'button';
    r.append(svg('<path d="M3 2h6l4 4v8H3z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>', 14));
    r.append(el('span', 'label', w.title));
    r.append(el('span', 'badge', `${w.steps_passed.length}/5`));
    r.addEventListener('click', () => openWork(w.id, w.title));
    box.append(r);
  }
});

/* ============================================================== steps view */

function renderStepsView() {
  const box = $('#stepsView');
  if (!box) return;
  box.replaceChildren();
  const d = state.detail;
  if (!d || !state.selected) {
    box.append(el('p', 'hint', 'Open a work unit to see its five gated steps.'));
    return;
  }
  box.append(el('p', 'hint', d.work.title));
  const lastByStep = {};
  for (const s of d.steps) lastByStep[s.step] = s;
  for (let n = 1; n <= 5; n++) {
    const run = lastByStep[n];
    const def = state.board.step_definitions[n];
    const r = el('button', 'tree-row');
    r.type = 'button';
    r.style.paddingLeft = '4px';
    r.append(el('span', 'pip ' + (run ? run.status : 'NOT_STARTED')));
    r.append(el('span', 'label', `${n}. ${def.name}`));
    r.append(el('span', 'badge', run ? run.status.replace('_', ' ') : 'not started'));
    r.addEventListener('click', () => {
      openWork(d.work.id, d.work.title);
      state.openSteps.add(n);
      renderWorkPane();
      const node = document.querySelector(`.step[data-step="${n}"]`);
      if (node) node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    box.append(r);
  }
}

/* ============================================================== work */

async function openWork(id, title) {
  state.selected = id;
  state.openSteps = new Set();
  state.chat = [];
  renderChat();
  openWorkTab(id, title);
  $('#ctxChip').textContent = `Context: ${title || id}`;
  $('#ctxChip').classList.add('has-ctx');
  renderTree();
  await loadDetail();
}

async function loadDetail() {
  const tab = state.tabs.find((t) => t.id === state.activeTab);
  if (!tab || tab.kind !== 'work') return;
  const id = tab.workId;
  state.selected = id;
  try {
    state.detail = await api(`/api/work/${encodeURIComponent(id)}`);
  } catch (err) {
    state.detail = null;
    $('#workpane').replaceChildren(el('p', 'muted', `Could not load ${id}: ${err.message}`));
    return;
  }
  renderWorkPane();
  renderStepsView();
  renderStatus();
  $('#ctxChip').textContent = `Context: ${state.detail.work.title}`;
  $('#ctxChip').classList.add('has-ctx');
}

function renderWorkPane() {
  const d = state.detail;
  const box = $('#workpane');
  if (!d) { box.replaceChildren(el('p', 'muted', 'No work unit open.')); return; }
  box.replaceChildren();

  const work = d.work;
  const crumb = el('div', 'breadcrumb');
  crumb.append(el('span', null, 'IRIS-WORKSPACE'), el('span', null, '›'), el('span', null, 'work_units'), el('span', null, '›'), el('span', null, work.id));
  box.append(crumb);

  const head = el('div', 'work-head');
  head.append(el('h1', null, work.title));
  head.append(el('div', 'work-meta',
    `${work.status} · step ${work.current_step}/5 · updated ${work.updated_at}`));
  box.append(head);

  const lastByStep = {};
  for (const s of d.steps) lastByStep[s.step] = s;

  const firstOpen = (() => {
    for (let n = 1; n <= 5; n++) {
      const r = lastByStep[n];
      if (!r || r.status !== 'PASSED') return n;
    }
    return 0;
  })();

  for (let n = 1; n <= 5; n++) {
    const run = lastByStep[n];
    const def = state.board.step_definitions[n];
    const passed = run && run.status === 'PASSED';
    const failed = run && (run.status === 'FAILED' || run.status === 'BLOCKED');
    const isOpen = state.openSteps.has(n) || (!passed && n === firstOpen);

    const card = el('div', 'step' + (passed ? ' is-passed' : failed ? ' is-failed' : n === firstOpen ? ' is-active' : '') + (isOpen ? ' is-open' : ''));
    card.dataset.step = String(n);

    const head2 = el('div', 'step-head');
    head2.append(el('span', 'step-n', String(n).padStart(2, '0')));
    head2.append(el('span', 'step-name', def.name));
    head2.append(el('span', 'step-state ' + (run ? run.status : 'NOT_STARTED'), run ? run.status.replace('_', ' ') : 'NOT STARTED'));
    head2.addEventListener('click', () => {
      card.classList.toggle('is-open');
      if (card.classList.contains('is-open')) state.openSteps.add(n); else state.openSteps.delete(n);
    });
    card.append(head2);

    const body = el('div', 'step-body');
    const io = el('div', 'io');

    const inRow = el('div');
    inRow.append(el('span', 'k', 'in  '), document.createTextNode(def.input));
    const outRow = el('div');
    outRow.append(el('span', 'k', 'out '), document.createTextNode(def.output));
    io.append(inRow, outRow);

    if (run) {
      const ex = el('div');
      ex.append(el('span', 'k', 'expected '), el('code', null, run.expected || '—'));
      const ac = el('div');
      ac.append(el('span', 'k', 'actual   '), el('code', null, run.actual || '—'));
      io.append(ex, ac);
    }
    body.append(io);

    if (work.status !== 'DELIVERED') body.append(stepForm(n, run));
    card.append(body);
    box.append(card);
  }

  if (d.errors.length) {
    const errCard = el('div', 'step is-failed is-open');
    const h = el('div', 'step-head');
    h.append(el('span', 'step-n', '!!'));
    h.append(el('span', 'step-name', `Errors retained (${d.errors.length})`));
    errCard.append(h);
    const b = el('div', 'step-body');
    const list = el('div', 'io');
    for (const e of d.errors.slice(-6)) {
      list.append(el('div', null, `#${e.id} · step ${e.step} · ${e.error_type}: ${e.message}`));
    }
    b.append(list);
    errCard.append(b);
    box.append(errCard);
  }

  if (work.status !== 'DELIVERED') {
    const verify = el('button', 'btn primary', 'Run final verification');
    verify.type = 'button';
    verify.style.marginTop = '6px';
    verify.addEventListener('click', runFinalVerify);
    box.append(verify);
  } else {
    const done = el('div', 'io');
    done.style.color = 'var(--done)';
    done.textContent = '✓ Delivered — all five steps passed and the final verification matched.';
    box.append(done);
  }
}

function stepForm(n, run) {
  const form = el('form', 'step-form');
  const row = el('div', 'row');

  const mk = (label, value) => {
    const wrap = el('label', null, label);
    const input = el('input', 'field');
    input.value = value || '';
    input.placeholder = label.toLowerCase();
    wrap.append(input);
    return { wrap, input };
  };

  const exp = mk('Expected', run ? run.expected : '');
  const act = mk('Actual', run ? run.actual : '');
  row.append(exp.wrap, act.wrap);
  form.append(row);

  const submit = el('button', 'btn', `Run step ${n}`);
  submit.type = 'submit';
  form.append(submit);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    submit.disabled = true;
    submit.textContent = 'Running…';
    try {
      const res = await api(`/api/work/${encodeURIComponent(state.selected)}/step`, {
        method: 'POST',
        body: JSON.stringify({ step: n, expected: exp.input.value, actual: act.input.value }),
      });
      submit.textContent = `PASSED · attempt ${res.attempt}`;
      await loadDetail();
      await loadBoard();
      toast(`Step ${n} passed on attempt ${res.attempt}`);
    } catch (err) {
      submit.textContent = `Run step ${n}`;
      submit.disabled = false;
      toast(err.message, true);
    }
  });
  return form;
}

async function runFinalVerify() {
  const exp = window.prompt('Final expected outcome:');
  if (exp == null) return;
  const act = window.prompt('Actual outcome:');
  if (act == null) return;
  try {
    const res = await api(`/api/work/${encodeURIComponent(state.selected)}/verify`, {
      method: 'POST',
      body: JSON.stringify({ expected: exp, actual: act }),
    });
    toast(res.status);
    await loadDetail();
    await loadBoard();
  } catch (err) {
    toast(err.message, true);
  }
}

/* ============================================================== status */

function renderStatus() {
  const b = state.board;
  if (b) {
    const total = Object.values(b.counts).reduce((a, c) => a + c, 0);
    $('#sbBoard').textContent = `${total} work unit${total === 1 ? '' : 's'}`;
    const problems = Object.values(b.columns).flat().reduce((a, c) => a + c.errors, 0);
    $('#sbProblems').textContent = `${problems} problem${problems === 1 ? '' : 's'}`;
  }
  const d = state.detail;
  $('#sbStep').textContent = d ? `step ${d.work.current_step}/5` : 'step —/5';
  $('#ccLabel').textContent = d && state.activeTab.startsWith('work:')
    ? `${d.work.title} — IRIS Workspace`
    : 'IRIS Board — workspace';
}

function tickClock() {
  const now = new Date();
  $('#sbClock').textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
tickClock();
setInterval(tickClock, 30000);

/* ============================================================== chat */

function renderChat() {
  const thread = $('#thread');
  thread.replaceChildren();
  if (!state.chat.length) {
    const intro = el('div', 'msg from-ai');
    intro.append(el('div', 'who', 'IRIS'));
    intro.append(el('div', 'bubble',
      'Ask me about the open work unit, the next step, or what would make a step pass. ' +
      'I only see the work unit you have open — I cannot advance a step for you.'));
    thread.append(intro);
    return;
  }
  for (const m of state.chat) {
    const node = el('div', 'msg ' + (m.role === 'user' ? 'from-user' : 'from-ai'));
    node.append(el('div', 'who', m.role === 'user' ? 'You' : 'IRIS'));
    node.append(el('div', 'bubble', m.content));
    thread.append(node);
  }
  thread.scrollTop = thread.scrollHeight;
}

async function sendChat() {
  if (state.busy) return;
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  state.chat.push({ role: 'user', content: text });
  state.chat.push({ role: 'assistant', content: '' });
  renderChat();
  state.busy = true;
  $('#sendBtn').disabled = true;

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: state.chat.slice(0, -1), work_id: state.selected }),
    });
    if (!res.ok || !res.body) {
      const body = await res.text();
      let msg = `HTTP ${res.status}`;
      try { msg = JSON.parse(body).detail || msg; } catch { /* keep */ }
      throw new Error(msg);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const target = state.chat[state.chat.length - 1];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const chunk = line.slice(6);
        if (chunk === '[DONE]') continue;
        try { target.content += JSON.parse(chunk).delta || ''; } catch { /* ignore */ }
        renderChat();
      }
    }
  } catch (err) {
    state.chat[state.chat.length - 1].content = `Could not reach the assistant: ${err.message}`;
    renderChat();
  } finally {
    state.busy = false;
    $('#sendBtn').disabled = false;
  }
}

$('#chatForm').addEventListener('submit', (ev) => { ev.preventDefault(); sendChat(); });
$('#chatInput').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); sendChat(); }
});
$('#clearChatBtn').addEventListener('click', () => { state.chat = []; renderChat(); });
$('#closePanelBtn').addEventListener('click', () => togglePanel(false));

/* ============================================================== chrome */

function setView(name) {
  state.view = name;
  $$('.view').forEach((v) => v.classList.toggle('is-active', v.id === 'view-' + name));
  $$('.act').forEach((a) => a.classList.toggle('is-active', a.dataset.view === name));
  const shell = $('.shell');
  if (shell.classList.contains('sidebar-hidden')) {
    shell.classList.remove('sidebar-hidden');
    shell.classList.remove('show-sidebar');
  }
  if (window.innerWidth <= 980) {
    shell.classList.toggle('show-sidebar', true);
  }
  if (name === 'search') setTimeout(() => $('#searchInput').focus(), 30);
}

$$('.act').forEach((a) => {
  a.addEventListener('click', () => {
    if (a.dataset.view === 'assistant') {
      togglePanel(true);
      $('#chatInput').focus();
      return;
    }
    setView(a.dataset.view);
  });
});

function togglePanel(force) {
  const shell = $('.shell');
  const show = force == null ? shell.classList.contains('panel-hidden') : force;
  shell.classList.toggle('panel-hidden', !show);
  shell.classList.toggle('show-panel', show);
}

function toggleSidebar() {
  const shell = $('.shell');
  shell.classList.toggle('sidebar-hidden');
  shell.classList.remove('show-sidebar');
}

/* menus — simple dropdowns mapped onto the palette */

const MENU_COMMANDS = {
  file: ['New work unit', 'Open board', 'Five gates guide'],
  edit: ['Find work unit'],
  view: ['Toggle side bar', 'Toggle assistant panel', 'Board', 'Shortcuts'],
  run: ['Run final verification'],
  help: ['How the five gates work', 'Keyboard shortcuts'],
};

$$('.menu-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    const items = MENU_COMMANDS[btn.dataset.menu] || [];
    openPalette(items.join(' ').length ? items : null);
  });
});

/* ============================================================== palette */

const COMMANDS = [
  { label: 'New work unit', key: 'Ctrl+Shift+N', run: openNewWork },
  { label: 'Open board', key: '', run: openBoardTab },
  { label: 'How the five gates work', key: '', run: openGuideTab },
  { label: 'Keyboard shortcuts', key: '', run: openKeysTab },
  { label: 'Toggle side bar', key: 'Ctrl+B', run: toggleSidebar },
  { label: 'Toggle assistant panel', key: 'Ctrl+Alt+B', run: () => togglePanel() },
  { label: 'Refresh board', key: '', run: () => loadBoard().catch((e) => toast(e.message, true)) },
  { label: 'Find work unit', key: '', run: () => setView('search') },
  { label: 'Clear assistant conversation', key: '', run: () => { state.chat = []; renderChat(); } },
  { label: 'Close tab', key: 'Ctrl+W', run: () => closeTab(state.activeTab) },
];

let paletteIndex = 0;
let paletteItems = [];

function openPalette(seed) {
  const overlay = $('#palette');
  overlay.hidden = false;
  const input = $('#paletteInput');
  input.value = seed || '';
  input.focus();
  input.select();
  renderPalette(input.value);
}

function closePalette() {
  $('#palette').hidden = true;
}

function renderPalette(q) {
  const query = (q || '').toLowerCase();
  paletteItems = COMMANDS.filter((c) => !query || c.label.toLowerCase().includes(query));
  paletteIndex = 0;
  const list = $('#paletteList');
  list.replaceChildren();
  if (!paletteItems.length) {
    list.append(el('div', 'palette-empty', 'No matching commands'));
    return;
  }
  paletteItems.forEach((c, i) => {
    const btn = el('button', 'palette-item' + (i === 0 ? ' is-active' : ''));
    btn.type = 'button';
    btn.append(el('span', null, c.label));
    if (c.key) btn.append(el('span', 'pk', c.key));
    btn.addEventListener('click', () => { closePalette(); c.run(); });
    list.append(btn);
  });
}

$('#paletteInput').addEventListener('input', (e) => renderPalette(e.target.value));
$('#paletteInput').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!paletteItems.length) return;
    paletteIndex = (paletteIndex + (e.key === 'ArrowDown' ? 1 : -1) + paletteItems.length) % paletteItems.length;
    $$('.palette-item').forEach((n, i) => n.classList.toggle('is-active', i === paletteIndex));
    const active = document.querySelector('.palette-item.is-active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const c = paletteItems[paletteIndex];
    if (c) { closePalette(); c.run(); }
  } else if (e.key === 'Escape') {
    closePalette();
  }
});
$('#palette').addEventListener('click', (e) => { if (e.target.id === 'palette') closePalette(); });
$('#commandCenter').addEventListener('click', () => openPalette());

/* ============================================================== new work */

function openNewWork() {
  $('#workId').value = '';
  $('#workTitle').value = '';
  $('#newWorkDialog').hidden = false;
  $('#workId').focus();
}

$('#cancelWork').addEventListener('click', () => { $('#newWorkDialog').hidden = true; });
$('#newWorkDialog').addEventListener('click', (e) => { if (e.target.id === 'newWorkDialog') e.currentTarget.hidden = true; });

$('#newWorkForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const work_id = $('#workId').value.trim();
  const title = $('#workTitle').value.trim();
  if (!work_id || !title) return;
  $('#createBtn').disabled = true;
  try {
    await api('/api/work', { method: 'POST', body: JSON.stringify({ work_id, title }) });
    $('#newWorkDialog').hidden = true;
    await loadBoard();
    await openWork(work_id, title);
    toast(`Created ${work_id}`);
  } catch (err) {
    toast(err.message, true);
  } finally {
    $('#createBtn').disabled = false;
  }
});

/* ============================================================== welcome */

function renderWelcomeRecent() {
  const box = $('#welcomeRecent');
  if (!box || !state.board) return;
  box.replaceChildren();
  const all = Object.values(state.board.columns).flat()
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    .slice(0, 6);
  if (!all.length) {
    box.append(el('p', 'hint', 'No work units yet.'));
    return;
  }
  for (const w of all) {
    const b = el('button', 'recent-item');
    b.type = 'button';
    b.append(svg('<path d="M3 2h6l4 4v8H3z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>', 13));
    b.append(el('span', 'recent-title', w.title));
    b.addEventListener('click', () => openWork(w.id, w.title));
    box.append(b);
  }
}

function renderGuideTable() {
  const tbody = $('#guideTable');
  if (!tbody || !state.board) return;
  tbody.replaceChildren();
  for (let n = 1; n <= 5; n++) {
    const d = state.board.step_definitions[n];
    const tr = document.createElement('tr');
    tr.append(el('td', null, String(n)), el('td', null, d.name), el('td', null, d.input), el('td', null, d.output));
    tbody.append(tr);
  }
}

$('#wNewWork').addEventListener('click', openNewWork);
$('#wOpenBoard').addEventListener('click', openBoardTab);
$('#wOpenFirst').addEventListener('click', () => {
  const all = state.board ? Object.values(state.board.columns).flat() : [];
  if (!all.length) { openNewWork(); return; }
  all.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  openWork(all[0].id, all[0].title);
});
$('#wTour').addEventListener('click', openGuideTab);
$('#wKeys').addEventListener('click', openKeysTab);
$('#wAssistant').addEventListener('click', () => { togglePanel(true); $('#chatInput').focus(); });

/* ============================================================== keys */

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); openPalette(); return; }
  if (mod && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); openNewWork(); return; }
  if (mod && e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); togglePanel(); return; }
  if (mod && !e.shiftKey && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleSidebar(); return; }
  if (mod && !e.shiftKey && e.key.toLowerCase() === 'w') {
    if (state.activeTab === 'welcome') return;
    e.preventDefault();
    closeTab(state.activeTab);
    return;
  }
  if (e.key === 'Escape') {
    if (!$('#palette').hidden) { closePalette(); return; }
    if (!$('#newWorkDialog').hidden) { $('#newWorkDialog').hidden = true; }
  }
});

/* ============================================================== toast */

let toastTimer = null;
function toast(message, bad) {
  const node = $('#toast');
  node.textContent = message;
  node.className = 'toast' + (bad ? ' bad' : '');
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 6000);
}

/* ============================================================== boot */

loadSettings();
loadHealth();
setInterval(loadHealth, 30000);
startAutoRefresh();

loadBoard()
  .then(() => {
    renderGuideTable();
    // open the board by default if there is work, otherwise the welcome page
    const total = Object.values(state.board.counts).reduce((a, c) => a + c, 0);
    if (total > 0) openBoardTab();
  })
  .catch((err) => {
    const summary = $('#boardSummary');
    if (summary) summary.textContent = `Could not load the board: ${err.message}`;
    toast(`Board unavailable: ${err.message}`, true);
  });
