/* LogStream 50K: vanilla virtualized log inspector */
(() => {
  'use strict';

  /* ---------- constants ---------- */
  const ROW_HEIGHT = 28;          // must match --row-h in style.css
  const OVERSCAN = 5;
  const MAX_DOM_ROWS = 60;        // hard cap on .log-row elements
  const INITIAL_LOGS = 50000;
  const STREAM_RATE = 25;         // logs per second
  const PIN_THRESHOLD = 4;        // px from bottom that still counts as "pinned"
  const LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG'];

  const $ = (s) => document.querySelector(s);
  const el = {
    viewport: $('#viewport'), spacer: $('#spacer'), loading: $('#loading'), empty: $('#empty'),
    jump: $('#jumpLatest'), newCount: $('#newCount'),
    total: $('#statTotal'), filtered: $('#statFiltered'), dom: $('#statDom'), rate: $('#statRate'),
    toggle: $('#toggleStream'), badge: $('#streamBadge'), pulse: $('#pulse'),
    search: $('#search'), searchBox: $('#searchBox'), searchErr: $('#searchError'),
    regex: $('#regexToggle'), clear: $('#clearSearch'), matchInfo: $('#matchInfo'),
    prev: $('#prevMatch'), next: $('#nextMatch'),
    pinState: $('#pinState'), pinText: $('#pinText'), diag: $('#diag'), spark: $('#spark'),
    iEmpty: $('#inspectorEmpty'), iBody: $('#inspectorBody'),
  };

  /* ---------- state ---------- */
  const logs = [];                 // every log object, never filtered or destroyed
  const rowPool = [];              // reusable .log-row nodes, max 60
  const state = {
    filtered: [],                  // original indexes that pass the level filter
    matches: [],                   // positions inside `filtered` that match the search
    cur: -1,                       // index inside `matches`
    active: new Set(),             // selected levels, empty means all
    counts: { INFO: 0, WARN: 0, ERROR: 0, DEBUG: 0 },
    query: '', regex: false, re: null, hl: null, qv: 0,
    pinned: true, paused: false, timer: null,
    progTop: null, lastTop: 0, spacerH: -1,
    selectedId: -1, scheduled: false,
    newSince: 0, range: { start: 0, end: 0 }, renderMs: 0,
    buckets: [], lastDraw: '',
  };
  const ac = new AbortController();
  const on = (t, e, f, o = {}) => t.addEventListener(e, f, { ...o, signal: ac.signal });

  /* ---------- data engine ---------- */
  // Wire this to the starter generator.js here. If its functions are not found
  // on window, a built-in generator with the same log shape is used instead.
  const adapter = (() => {
    const G = window;
    const starterInitial = G.generateInitialLogs || G.generateLogs;
    const starterNext = G.generateLog || G.generateNextLog;

    const SOURCES = ['auth-service', 'api-gateway', 'database', 'payments', 'scheduler', 'cache', 'search-index', 'notifier'];
    const MSG = {
      INFO: ['Request completed in 42ms', 'User session created', 'Health check passed', 'Cache warmed for 1,204 keys', 'Job finished successfully', 'Deployment rolled out to 3 nodes'],
      DEBUG: ['Entering handler processPayment()', 'Pool stats active=12 idle=4', 'Token refresh scheduled', 'Query plan selected: index scan', 'Serialized payload 2.1kb'],
      WARN: ['Connection pool nearing capacity', 'Slow query detected: 1,820ms', 'Retrying upstream call (attempt 2 of 3)', 'Disk usage above 80%', 'Rate limit threshold at 90%'],
      ERROR: ['Authentication request failed: invalid token', 'database connection timeout after 30s', 'Unhandled exception in worker thread', 'Payment gateway returned 502', 'Failed to write to replica: broken pipe'],
    };
    const pick = (a) => a[(Math.random() * a.length) | 0];
    const level = () => { const r = Math.random(); return r < 0.52 ? 'INFO' : r < 0.74 ? 'DEBUG' : r < 0.9 ? 'WARN' : 'ERROR'; };
    function fallback(ts) {
      const l = level();
      let message = pick(MSG[l]);
      const x = Math.random();
      if (x < 0.0006) message = '<img src=x onerror=alert(1)> injected markup must stay text';
      else if (x < 0.02) message += ' | trace=' + Math.random().toString(16).slice(2) + ' context=' + 'request-chain '.repeat(14);
      return { timestamp: ts, level: l, source: pick(SOURCES), message };
    }
    function normalize(raw) {
      let lv = String(raw.level ?? raw.severity ?? 'INFO').toUpperCase();
      if (lv === 'WARNING') lv = 'WARN';
      if (!LEVELS.includes(lv)) lv = 'INFO';
      const t = raw.timestamp ?? raw.time ?? raw.ts;
      const ts = typeof t === 'number' ? t : Date.parse(t) || Date.now();
      return { id: 0, timestamp: ts, level: lv, source: String(raw.source ?? raw.service ?? 'app'), message: String(raw.message ?? raw.msg ?? '') };
    }
    return {
      initial(n) {
        const raw = typeof starterInitial === 'function' ? starterInitial(n) : null;
        if (Array.isArray(raw) && raw.length) return raw.map(normalize);
        const out = new Array(n), now = Date.now();
        for (let i = 0; i < n; i++) out[i] = normalize(fallback(now - (n - i) * 120));
        return out;
      },
      next() {
        const raw = typeof starterNext === 'function' ? starterNext() : fallback(Date.now());
        return normalize(raw);
      },
    };
  })();

  /* ---------- helpers ---------- */
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  const fmtTime = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
  const nf = new Intl.NumberFormat('en-US');
  function lowerBound(arr, v) {   // first index with arr[i] >= v
    let lo = 0, hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < v) lo = mid + 1; else hi = mid; }
    return lo;
  }
  const setText = (node, v) => { if (node.textContent !== v) node.textContent = v; };

  /* ---------- virtualizer ---------- */
  function createRow() {
    const row = document.createElement('div');
    row.className = 'log-row';
    row.setAttribute('role', 'row');
    const t = document.createElement('span'), l = document.createElement('span'),
      s = document.createElement('span'), m = document.createElement('span');
    t.className = 'c-time'; l.className = 'c-lvl'; s.className = 'c-src'; m.className = 'c-msg';
    row.append(t, l, s, m);
    row._c = { t, l, s, m };
    row._k = ''; row._pos = -1; row._cls = ''; row._hidden = false;
    el.spacer.append(row);
    return row;
  }

  function applySpacer() {        // spacer height follows the FILTERED count
    const h = state.filtered.length * ROW_HEIGHT;
    if (h !== state.spacerH) { el.spacer.style.height = h + 'px'; state.spacerH = h; }
    return Math.max(0, h - el.viewport.clientHeight);
  }

  function getVisibleRange(scrollTop, viewH, total) {
    const first = Math.floor(scrollTop / ROW_HEIGHT);
    const start = clamp(first - OVERSCAN, 0, Math.max(0, total - 1));
    const wanted = Math.ceil(viewH / ROW_HEIGHT) + OVERSCAN * 2;
    const count = Math.max(0, Math.min(wanted, MAX_DOM_ROWS, total - start));   // the cap
    return { start, end: start + count, count };
  }

  function paint(cell, text) {    // safe highlight: text nodes and <mark>, never innerHTML
    const re = state.hl;
    if (!re) { cell.textContent = text; return; }
    cell.textContent = '';
    const frag = document.createDocumentFragment();
    let last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      if (!m[0].length) { re.lastIndex++; continue; }
      if (m.index > last) frag.append(text.slice(last, m.index));
      const mk = document.createElement('mark');
      mk.textContent = m[0];
      frag.append(mk);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.append(text.slice(last));
    cell.append(frag);
  }

  function fillRow(row, log) {
    const c = row._c;
    c.t.textContent = fmtTime(log.timestamp);
    c.l.textContent = log.level;
    c.l.className = 'c-lvl lvl-' + log.level;
    paint(c.s, log.source);
    paint(c.m, log.message);
    row.title = log.message.length > 90 ? log.message : '';
  }

  function renderWindow() {
    state.scheduled = false;
    const t0 = performance.now();
    const total = state.filtered.length;
    const viewH = el.viewport.clientHeight;                  // layout reads happen once, up front
    const maxTop = applySpacer();
    if (state.pinned && Math.abs(el.viewport.scrollTop - maxTop) >= 1) setScroll(maxTop);
    const top = state.pinned ? maxTop : Math.min(el.viewport.scrollTop, maxTop);

    const { start, end, count } = getVisibleRange(top, viewH, total);
    while (rowPool.length < count && rowPool.length < MAX_DOM_ROWS) rowPool.push(createRow());

    const curPos = state.cur >= 0 ? state.matches[state.cur] : -1;
    for (let i = 0; i < rowPool.length; i++) {
      const row = rowPool[i];
      if (i >= count) { if (!row._hidden) { row.style.display = 'none'; row._hidden = true; } continue; }
      if (row._hidden) { row.style.display = ''; row._hidden = false; }
      const pos = start + i, idx = state.filtered[pos], log = logs[idx];
      const key = idx + '|' + state.qv;
      if (row._k !== key) { fillRow(row, log); row._k = key; row._idx = idx; }
      if (row._pos !== pos) { row.style.transform = `translateY(${pos * ROW_HEIGHT}px)`; row._pos = pos; }
      const cls = 'log-row row-' + log.level + (idx === state.selectedId ? ' is-selected' : '') + (pos === curPos ? ' is-current' : '');
      if (row._cls !== cls) { row.className = cls; row._cls = cls; }
    }

    state.range = { start, end };
    state.renderMs = performance.now() - t0;
    el.empty.hidden = total !== 0 || el.loading.hidden === false;
    updateStats(count, viewH);
    assertDomLimit();
  }

  function scheduleRender() {
    if (state.scheduled) return;
    state.scheduled = true;
    requestAnimationFrame(renderWindow);
  }

  function assertDomLimit() {
    const n = el.spacer.getElementsByClassName('log-row').length;
    console.assert(n <= MAX_DOM_ROWS, `DOM row limit exceeded: ${n}`);
    console.assert(el.spacer.style.height === `${state.filtered.length * ROW_HEIGHT}px`, 'Virtual spacer height mismatch');
  }

  /* ---------- filter engine ---------- */
  function rebuildFilteredIndices() {
    const anchorId = state.filtered[Math.floor(el.viewport.scrollTop / ROW_HEIGHT)];
    const next = [];
    if (state.active.size === 0) for (let i = 0; i < logs.length; i++) next.push(i);
    else for (let i = 0; i < logs.length; i++) if (state.active.has(logs[i].level)) next.push(i);
    state.filtered = next;
    rebuildMatches();
    const maxTop = applySpacer();
    const keep = anchorId === undefined ? 0 : lowerBound(next, anchorId) * ROW_HEIGHT;   // stay near the same log
    setScroll(state.pinned ? maxTop : Math.min(keep, maxTop));
    scheduleRender();
  }

  function applyLevelFilters(level) {
    if (level === 'ALL') state.active.clear();
    else if (state.active.has(level)) state.active.delete(level);
    else state.active.add(level);
    document.querySelectorAll('.chip').forEach((c) => {
      const lv = c.dataset.level;
      const isOn = lv === 'ALL' ? state.active.size === 0 : state.active.has(lv);
      c.classList.toggle('is-on', isOn);
      c.setAttribute('aria-pressed', String(isOn));
    });
    rebuildFilteredIndices();
  }

  /* ---------- search engine ---------- */
  function compileQuery() {
    state.re = state.hl = null;
    el.searchErr.hidden = true;
    el.searchBox.classList.remove('invalid');
    if (!state.query) return true;
    try {
      const src = state.regex ? state.query : state.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      state.re = new RegExp(src, 'i');
      state.hl = new RegExp(src, 'gi');
      return true;
    } catch {
      el.searchErr.hidden = false;
      el.searchBox.classList.add('invalid');
      return false;
    }
  }

  const hit = (re, l) => re.test(l.message) || re.test(l.source);

  function rebuildMatches() {     // match positions refer to the FILTERED list
    const m = [];
    const { re, filtered } = state;
    if (re) for (let p = 0; p < filtered.length; p++) if (hit(re, logs[filtered[p]])) m.push(p);
    state.matches = m;
    const topPos = Math.floor(el.viewport.scrollTop / ROW_HEIGHT);
    state.cur = m.length ? Math.min(lowerBound(m, topPos), m.length - 1) : -1;
    updateMatchUI();
  }

  function searchLogs() {
    state.query = el.search.value;
    state.qv++;
    compileQuery();
    el.clear.hidden = !state.query;
    rebuildMatches();
    if (state.matches.length) goToMatch(state.cur); else scheduleRender();
  }

  function goToMatch(i) {
    const n = state.matches.length;
    if (!n) return;
    state.cur = ((i % n) + n) % n;
    const pos = state.matches[state.cur];
    const maxTop = applySpacer();
    const target = clamp(pos * ROW_HEIGHT - (el.viewport.clientHeight - ROW_HEIGHT) / 2, 0, maxTop);
    setScroll(target);                                        // scrollTop = position in filtered list x row height
    setPinned(maxTop - target <= PIN_THRESHOLD);
    updateMatchUI();
    scheduleRender();
  }

  function updateMatchUI() {
    const n = state.matches.length;
    const searching = !!state.re;
    setText(el.matchInfo, !searching ? '' : n ? `${state.cur + 1} of ${nf.format(n)}` : 'No matches');
    el.matchInfo.classList.toggle('none', searching && !n);
    el.prev.disabled = el.next.disabled = !n;
  }

  /* ---------- stream engine ---------- */
  function ingest(batch) {
    const nowSec = Math.floor(Date.now() / 1000);
    let last = state.buckets[state.buckets.length - 1];
    for (const log of batch) {
      log.id = logs.length;
      logs.push(log);
      state.counts[log.level]++;
      if (!last || last.t !== nowSec) { last = { t: nowSec, n: 0, e: 0, w: 0 }; state.buckets.push(last); if (state.buckets.length > 60) state.buckets.shift(); }
      last.n++; if (log.level === 'ERROR') last.e++; else if (log.level === 'WARN') last.w++;
      if (state.active.size && !state.active.has(log.level)) continue;
      state.filtered.push(log.id);
      if (!state.pinned) state.newSince++;
      if (state.re && hit(state.re, log)) {
        state.matches.push(state.filtered.length - 1);
        if (state.cur < 0) state.cur = 0;
      }
    }
    scheduleRender();
  }

  function startStream() {
    if (state.timer) return;                                  // never two loops
    state.paused = false;
    let last = performance.now(), carry = 0;
    state.timer = setInterval(() => {
      const now = performance.now();
      carry += ((now - last) / 1000) * STREAM_RATE;
      last = now;
      const n = Math.min(Math.floor(carry), 500);
      carry -= Math.floor(carry);
      if (n > 0) { const batch = []; for (let i = 0; i < n; i++) batch.push(adapter.next()); ingest(batch); }
    }, 200);
    syncStreamUI();
  }
  function pauseStream() { clearInterval(state.timer); state.timer = null; state.paused = true; syncStreamUI(); scheduleRender(); }
  function resumeStream() { startStream(); }

  function syncStreamUI() {
    el.toggle.textContent = state.paused ? 'Resume' : 'Pause';
    el.badge.textContent = state.paused ? 'Paused' : 'Streaming';
    el.badge.classList.toggle('paused', state.paused);
    el.pulse.classList.toggle('off', state.paused);
  }

  /* ---------- sticky scroll ---------- */
  function setScroll(top) { top = Math.round(top); state.progTop = top; el.viewport.scrollTop = top; }

  function setPinned(v) {
    if (state.pinned === v) return;
    state.pinned = v;
    if (v) state.newSince = 0;
    el.jump.hidden = v;
    el.pinState.classList.toggle('free', !v);
    setText(el.pinText, v ? 'Following latest' : 'Auto-scroll paused');
  }

  function handleUserIntent() { setPinned(false); }           // wheel up, touch drag down, arrow/page keys

  function handleScroll() {
    const top = el.viewport.scrollTop;
    const ours = state.progTop !== null && Math.abs(top - state.progTop) < 2;
    if (ours) { state.progTop = null; state.lastTop = top; scheduleRender(); return; }
    if (top < state.lastTop) setPinned(false);                // fallback: scrollbar drag upward
    const dist = el.viewport.scrollHeight - el.viewport.clientHeight - top;
    if (dist <= PIN_THRESHOLD) setPinned(true);               // user reached the bottom again
    state.lastTop = top;
    scheduleRender();
  }

  function jumpToLatest() {
    setPinned(true);
    setScroll(applySpacer());
    scheduleRender();
  }

  /* ---------- stats, inspector, sparkline ---------- */
  function updateStats(domCount) {
    setText(el.total, nf.format(logs.length));
    setText(el.filtered, nf.format(state.filtered.length));
    setText(el.dom, `${domCount} / ${MAX_DOM_ROWS}`);
    const sec = Math.floor(Date.now() / 1000);
    let sum = 0;
    for (const b of state.buckets) if (b.t >= sec - 4 && b.t < sec) sum += b.n;
    setText(el.rate, state.paused ? '0/s' : `${(sum / 4).toFixed(0)}/s`);
    document.querySelectorAll('[data-count]').forEach((b) => setText(b, nf.format(state.counts[b.dataset.count])));
    setText(el.diag, `Range ${nf.format(state.range.start)} to ${nf.format(state.range.end)}, render ${state.renderMs.toFixed(1)} ms, pool ${rowPool.length} / ${MAX_DOM_ROWS}`);
    if (!state.pinned) { setText(el.newCount, state.newSince ? `(${nf.format(state.newSince)} new)` : ''); }
    drawSparkline(sec);
  }

  function drawSparkline(sec) {
    const sig = sec + ':' + state.buckets.length + ':' + (state.buckets.at(-1)?.n ?? 0);
    if (sig === state.lastDraw) return;
    state.lastDraw = sig;
    const cv = el.spark, ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    ctx.clearRect(0, 0, w, h);
    const slot = w / 60;
    const max = Math.max(3, ...state.buckets.map((b) => b.e + b.w));
    for (const b of state.buckets) {
      const x = (59 - (sec - b.t)) * slot;
      if (x < 0) continue;
      const he = (b.e / max) * (h - 2), hw = (b.w / max) * (h - 2);
      ctx.fillStyle = '#ffb54a'; ctx.fillRect(x, h - hw - he, slot - 1, hw);
      ctx.fillStyle = '#ff5d6c'; ctx.fillRect(x, h - he, slot - 1, he);
    }
  }
  function sizeSparkline() {
    const dpr = window.devicePixelRatio || 1;
    el.spark.width = Math.round(el.spark.clientWidth * dpr);
    el.spark.height = Math.round(el.spark.clientHeight * dpr);
    state.lastDraw = '';
  }

  function selectLog(id) {
    state.selectedId = id;
    const log = logs[id];
    el.iEmpty.hidden = !!log;
    el.iBody.hidden = !log;
    if (log) {
      $('#fTime').textContent = new Date(log.timestamp).toISOString();
      $('#fLevel').textContent = log.level;
      $('#fSource').textContent = log.source;
      $('#fId').textContent = String(log.id);
      $('#fMessage').textContent = log.message;
    }
    scheduleRender();
  }

  function clearAll() {
    el.search.value = '';
    searchLogs();
    applyLevelFilters('ALL');
  }

  /* ---------- init and cleanup ---------- */
  function bindEvents() {
    on(el.viewport, 'scroll', handleScroll, { passive: true });
    on(el.viewport, 'wheel', (e) => { if (e.deltaY < 0) handleUserIntent(); }, { passive: true });
    let touchY = 0;
    on(el.viewport, 'touchstart', (e) => { touchY = e.touches[0].clientY; }, { passive: true });
    on(el.viewport, 'touchmove', (e) => { if (e.touches[0].clientY > touchY + 2) handleUserIntent(); }, { passive: true });
    on(el.viewport, 'keydown', (e) => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) handleUserIntent(); });
    on(el.spacer, 'click', (e) => { const r = e.target.closest('.log-row'); if (r) selectLog(r._idx); });

    on(el.jump, 'click', jumpToLatest);
    on(el.toggle, 'click', () => (state.paused ? resumeStream() : pauseStream()));
    document.querySelectorAll('.chip').forEach((c) => on(c, 'click', () => applyLevelFilters(c.dataset.level)));

    let debounce;
    on(el.search, 'input', () => { clearTimeout(debounce); debounce = setTimeout(searchLogs, 120); });
    on(el.search, 'keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); goToMatch(state.cur + (e.shiftKey ? -1 : 1)); }
      if (e.key === 'Escape') { el.search.value = ''; searchLogs(); }
    });
    on(el.regex, 'click', () => { state.regex = !state.regex; el.regex.setAttribute('aria-pressed', String(state.regex)); searchLogs(); });
    on(el.clear, 'click', () => { el.search.value = ''; searchLogs(); el.search.focus(); });
    on(el.next, 'click', () => goToMatch(state.cur + 1));
    on(el.prev, 'click', () => goToMatch(state.cur - 1));
    on(el.empty.querySelector('#clearAll'), 'click', clearAll);
    on($('#copyLog'), 'click', () => { const l = logs[state.selectedId]; if (l) navigator.clipboard?.writeText(JSON.stringify(l, null, 2)); });
    on(document, 'keydown', (e) => {
      if (e.key === '/' && document.activeElement !== el.search) { e.preventDefault(); el.search.focus(); }
    });
    on(window, 'beforeunload', destroyApp);
    state.ro = new ResizeObserver(() => { sizeSparkline(); scheduleRender(); });
    state.ro.observe(el.viewport);
  }

  function loadInitialLogs() {
    const initial = adapter.initial(INITIAL_LOGS);
    for (let i = 0; i < initial.length; i++) { initial[i].id = i; logs.push(initial[i]); state.counts[initial[i].level]++; }
    state.filtered = Array.from({ length: logs.length }, (_, i) => i);
  }

  function initApp() {
    bindEvents();
    sizeSparkline();
    requestAnimationFrame(() => {                              // let the loading state paint first
      loadInitialLogs();
      el.loading.hidden = true;
      setScroll(applySpacer());
      scheduleRender();
      startStream();
    });
  }

  function destroyApp() {
    clearInterval(state.timer);
    state.timer = null;
    state.ro?.disconnect();
    ac.abort();
  }

  initApp();
})();