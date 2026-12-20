'use strict';
(() => {
  /* ---------- constants ---------- */
  const SIZE = 16, CELLS = SIZE * SIZE, KEY = 'pixelreplay-project', VERSION = 1;
  const PALETTE = ['#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179',
                   '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#7a4a2a'];
  const HEX = /^#[0-9a-f]{6}$/;
  const TOOLS = ['pencil', 'eraser', 'fill', 'picker'];
  const CELL_DELAY = { 1: 40, 2: 20, 4: 10 };        // ms per painted cell
  const STROKE_GAP = { 1: 280, 2: 160, 4: 90 };      // pause between strokes
  const SPEED_NOTE = { 1: 'Slow and detailed', 2: 'Balanced', 4: 'Fast reconstruction' };

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const el = {
    grid: $('#grid'), stage: $('#stage'), msg: $('#msg'), coords: $('#coords'), pill: $('#pill'), saved: $('#saved'),
    undo: $('#undo'), redo: $('#redo'), clear: $('#clear'), play: $('#play'), playlbl: $('#playlbl'),
    bar: $('#bar'), track: $('#track'), plabel: $('#plabel'), ptime: $('#ptime'), snote: $('#snote'),
    sound: $('#sound'), gl: $('#gl'), color: $('#color'), hexout: $('#hexout'), preview: $('#preview'),
    palette: $('#palette'), painted: $('#painted'), ucount: $('#ucount'), rcount: $('#rcount'), exp: $('#export'),
  };

  /* ---------- state ---------- */
  let pixels = new Array(CELLS).fill(null);   // the artwork: null = empty, otherwise '#rrggbb'
  let undoStack = [];                         // applied transactions, oldest first
  let redoStack = [];                         // undone transactions, next redo is the LAST item
  let tool = 'pencil', color = '#ef7d57', speed = 1;
  let stroke = null;                          // the transaction being drawn right now
  let replay = null;                          // the active replay session, or null
  let replayToken = 0;                        // bumped on every cancel/finish so stale timers can detect it
  let hoverIdx = -1, kbIdx = 119, sound = false;
  const cells = [];
  const locked = () => replay !== null;
  // Replay only covers what was drawn after the most recent Clear Board. A clear starts a fresh canvas,
  // so strokes from before it are not replayed (undo the clear and they come back).
  function replayTxs() {
    let k = undoStack.length;
    while (k > 0 && undoStack[k - 1].type !== 'clear') k--;
    return undoStack.slice(k);
  }

  /* ---------- grid ---------- */
  (function buildGrid() {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < CELLS; i++) {
      const c = document.createElement('div');
      c.className = 'cell' + ((((i % SIZE) + Math.floor(i / SIZE)) & 1) ? ' alt' : '');
      c.dataset.index = i;
      cells.push(c); frag.append(c);
    }
    el.grid.append(frag);
    cells[kbIdx].classList.add('kb');
  })();

  function paintDom(i, c, anim) {
    const n = cells[i];
    if (c) { n.style.setProperty('--c', c); } else { n.style.removeProperty('--c'); }
    if (anim) { n.classList.remove('pop'); void n.offsetWidth; n.classList.add('pop'); }
  }
  const renderAll = () => pixels.forEach((c, i) => paintDom(i, c, false));
  // Remove one-shot animation classes (and any fill-ripple delay) when they finish.
  el.grid.addEventListener('animationend', (e) => { e.target.classList.remove('pop'); e.target.style.animationDelay = ''; });

  /* ---------- small UI helpers ---------- */
  const msg = (t) => { el.msg.textContent = t; };
  function setPill(text, tone) { el.pill.textContent = text; el.pill.dataset.tone = tone; }
  const readyPill = () => setPill('Ready', 'ready');
  function flashSaved() { el.saved.classList.remove('flash'); void el.saved.offsetWidth; el.saved.classList.add('flash'); }
  const fmtTime = (ms) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

  function updateUI() {
    const n = pixels.reduce((a, v) => a + (v ? 1 : 0), 0);
    el.painted.textContent = n; el.ucount.textContent = undoStack.length; el.rcount.textContent = redoStack.length;
    el.undo.disabled = locked() || !undoStack.length;
    el.redo.disabled = locked() || !redoStack.length;
    const rn = replayTxs().length;
    el.play.disabled = !replay && !rn;
    el.exp.disabled = n === 0;
    if (!replay && !el.stage.classList.contains('done')) {
      el.plabel.textContent = rn ? `${rn} stroke${rn > 1 ? 's' : ''} ready to replay` : 'Paint something to unlock replay';
    }
  }

  function applyLock() {
    const L = locked();
    $$('.tool, .sw').forEach((b) => { b.disabled = L; });
    el.color.disabled = L;
    el.grid.dataset.locked = L;
    document.body.dataset.mode = L ? 'replay' : 'edit';
    el.play.dataset.state = L ? 'playing' : 'idle';
    el.playlbl.textContent = L ? 'Stop' : 'Replay';
    updateUI();
  }

  function setTool(t) {
    if (locked() || stroke) return;
    tool = t;
    $$('.tool').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === t));
    el.grid.dataset.tool = t;
    msg({ pencil: 'Pencil: click or drag to paint.', eraser: 'Eraser: click or drag to erase.', fill: 'Fill: click an area to fill it in one go.', picker: 'Picker: click a painted cell to copy its color.' }[t]);
    save();
  }

  function setColor(c) {
    color = c.toLowerCase();
    document.documentElement.style.setProperty('--live', color);
    el.preview.style.background = color;
    el.hexout.textContent = color.toUpperCase();
    el.color.value = color;
    $$('.sw').forEach((b) => b.setAttribute('aria-pressed', b.dataset.color === color));
  }

  function setSpeed(s, quiet) {
    speed = s;
    $$('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.speed) === s));
    el.snote.textContent = SPEED_NOTE[s];
    if (replay) schedule(CELL_DELAY[s]);        // the very next cell already uses the new speed
    if (!quiet) save();
  }

  PALETTE.forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'sw'; b.dataset.color = c; b.style.setProperty('--c', c);
    b.setAttribute('aria-label', `Color ${c}`); b.setAttribute('aria-pressed', 'false');
    el.palette.append(b);
  });

  /* ---------- sound (off by default) ---------- */
  let ac = null, lastBlip = 0;
  function tone(f, d = 0.07, v = 0.045) {
    if (!sound || !ac) return;
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d);
  }
  function blip(f) { const n = performance.now(); if (n - lastBlip < 28) return; lastBlip = n; tone(f); }

  /* ---------- painting (pointer events, delegated on the grid) ---------- */
  // The grid owns pointer capture, so moves outside it still arrive. Cells are found by coordinates.
  function cellAt(e) {
    const r = el.grid.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (x < 0 || y < 0 || x >= r.width || y >= r.height) return -1;
    return Math.floor((y / r.height) * SIZE) * SIZE + Math.floor((x / r.width) * SIZE);
  }

  // Cells between a and b (Bresenham), excluding a, so fast drags leave no gaps.
  function line(a, b) {
    let x0 = a % SIZE, y0 = Math.floor(a / SIZE); const x1 = b % SIZE, y1 = Math.floor(b / SIZE);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy; const out = [];
    while (x0 !== x1 || y0 !== y1) {
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
      out.push(y0 * SIZE + x0);
    }
    return out;
  }

  function beginStroke() {
    stroke = { type: 'stroke', tool, color, changes: [], seen: new Set(), last: -1 };
    setPill('Painting', 'paint');
  }

  function strokeTo(i) {
    if (!stroke) return;
    if (i < 0) { stroke.last = -1; return; }          // pointer left the grid: pause, but the stroke stays open
    const from = stroke.last; stroke.last = i;
    if (from < 0 || from === i) return touch(i);
    line(from, i).forEach(touch);
  }

  // The first time a cell is touched in a stroke we record its original color and paint it.
  // Touching it again is ignored, so `before` can never be overwritten by our own paint.
  function touch(i) {
    if (stroke.seen.has(i)) return;
    stroke.seen.add(i);
    const before = pixels[i], after = stroke.tool === 'eraser' ? null : stroke.color;
    if (before === after) return;
    stroke.changes.push({ index: i, before, after });
    pixels[i] = after; paintDom(i, after, true);
    blip(300 + Math.min(stroke.changes.length, 30) * 14);
  }

  function endStroke() {
    if (!stroke) return;
    const s = stroke; stroke = null;
    if (s.changes.length) commit({ type: 'stroke', tool: s.tool, changes: s.changes });
    else updateUI();
    if (!replay) readyPill();
  }

  function commit(tx) {
    undoStack.push(tx);
    redoStack = [];                                   // a new edit throws away the redo branch
    save(); updateUI();
    el.stage.classList.remove('done');
    const n = tx.changes.length;
    msg(tx.type === 'fill' ? `Filled ${n} cell${n > 1 ? 's' : ''}.` : tx.type === 'clear' ? 'Board cleared. Undo brings it back.' : `Stroke ${undoStack.length}: ${n} pixel${n > 1 ? 's' : ''} ${tx.tool === 'eraser' ? 'erased' : 'painted'}.`);
  }

  function fillAt(i) {
    const target = pixels[i];
    if (target === color) return msg('That area is already this color.');
    const order = [i], seen = new Set([i]);
    for (let h = 0; h < order.length; h++) {
      const p = order[h], x = p % SIZE;
      for (const q of [x > 0 ? p - 1 : -1, x < SIZE - 1 ? p + 1 : -1, p - SIZE, p + SIZE]) {
        if (q < 0 || q >= CELLS || seen.has(q) || pixels[q] !== target) continue;
        seen.add(q); order.push(q);
      }
    }
    const changes = order.map((index) => ({ index, before: target, after: color }));
    changes.forEach((c, k) => { pixels[c.index] = color; paintDom(c.index, color, true); cells[c.index].style.animationDelay = `${Math.min(k * 5, 420)}ms`; });
    commit({ type: 'fill', tool: 'fill', changes });
    tone(392, 0.12); tone(587, 0.16);
  }

  function pickAt(i) {
    if (!pixels[i]) return msg('That cell is empty. Pick from a painted one.');
    setColor(pixels[i]); save(); setTool('pencil');
    msg(`Picked ${pixels[i].toUpperCase()}. Back to the pencil.`);
  }

  el.grid.addEventListener('pointerdown', (e) => {
    if (locked() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const i = cellAt(e); if (i < 0) return;
    e.preventDefault();
    try { el.grid.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    kbMove(i);
    if (tool === 'fill') return fillAt(i);
    if (tool === 'picker') return pickAt(i);
    beginStroke(); strokeTo(i);
  });
  el.grid.addEventListener('pointermove', (e) => {
    hover(cellAt(e));
    if (!stroke) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    (evs.length ? evs : [e]).forEach((ev) => strokeTo(cellAt(ev)));
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => el.grid.addEventListener(t, endStroke));
  el.grid.addEventListener('pointerleave', () => { if (!stroke) hover(-1); });
  el.grid.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('blur', endStroke);

  function hover(i) {
    if (i === hoverIdx) return;
    if (hoverIdx >= 0) cells[hoverIdx].classList.remove('ghost');
    hoverIdx = i;
    if (i >= 0 && !locked() && tool !== 'picker') {
      cells[i].style.setProperty('--g', tool === 'eraser' ? 'transparent' : color);
      cells[i].classList.add('ghost');
    }
    el.coords.textContent = i < 0 ? '--' : `R${Math.floor(i / SIZE) + 1} C${(i % SIZE) + 1}`;
  }

  /* keyboard painting: arrows move, Space or Enter paints */
  function kbMove(i) { cells[kbIdx].classList.remove('kb'); kbIdx = i; cells[i].classList.add('kb'); }
  el.grid.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (d) {
      e.preventDefault();
      const x = Math.min(SIZE - 1, Math.max(0, (kbIdx % SIZE) + d[0])), y = Math.min(SIZE - 1, Math.max(0, Math.floor(kbIdx / SIZE) + d[1]));
      kbMove(y * SIZE + x); el.coords.textContent = `R${y + 1} C${x + 1}`;
    } else if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      if (locked()) return;
      if (tool === 'fill') fillAt(kbIdx); else if (tool === 'picker') pickAt(kbIdx);
      else { beginStroke(); strokeTo(kbIdx); endStroke(); }
    }
  });

  /* ---------- history: undo / redo ---------- */
  function applyTx(tx, undoing) {
    const list = undoing ? [...tx.changes].reverse() : tx.changes;
    list.forEach((c) => { const v = undoing ? c.before : c.after; pixels[c.index] = v; paintDom(c.index, v, true); });
  }
  function undo() {
    if (locked() || stroke || !undoStack.length) return;
    const tx = undoStack.pop(); applyTx(tx, true); redoStack.push(tx);
    save(); updateUI(); msg(`Undid ${tx.type === 'stroke' ? 'stroke' : tx.type}. ${undoStack.length} left to undo.`); tone(330, 0.08);
  }
  function redo() {
    if (locked() || stroke || !redoStack.length) return;
    const tx = redoStack.pop(); applyTx(tx, false); undoStack.push(tx);
    save(); updateUI(); msg(`Redid ${tx.type === 'stroke' ? 'stroke' : tx.type}. ${redoStack.length} more to redo.`); tone(494, 0.08);
  }

  function clearBoard() {
    if (stroke) endStroke();
    if (replay) cancelReplay(true);                   // stop the replay first, deterministically
    const changes = [];
    pixels.forEach((v, i) => { if (v) changes.push({ index: i, before: v, after: null }); });
    if (!changes.length) return msg('The board is already empty.');
    changes.forEach((c) => { pixels[c.index] = null; paintDom(c.index, null, false); });
    el.grid.classList.remove('wipe'); void el.grid.offsetWidth; el.grid.classList.add('wipe');
    setTimeout(() => el.grid.classList.remove('wipe'), 400);
    commit({ type: 'clear', tool: 'clear', changes });
    readyPill();
  }

  /* ---------- time-lapse replay ---------- */
  // Replay reads a frozen COPY of the applied transactions. It never touches undoStack, redoStack or `pixels`;
  // it only draws on the DOM, so cancelling is always safe and the real artwork is untouched.
  function startReplay() {
    if (replay) return cancelReplay();
    if (stroke) endStroke();
    const txs = replayTxs();
    if (!txs.length) return msg('Nothing to replay yet. Paint something first.');
    const log = txs.map((tx) => ({ type: tx.type, changes: tx.changes.map((c) => ({ index: c.index, after: c.after })) }));
    const total = log.reduce((n, tx) => n + (tx.type === 'clear' ? 1 : tx.changes.length), 0);
    const token = ++replayToken;
    replay = { token, timer: 0, log, total, ti: 0, ci: 0, cur: 0, done: 0, live: [], t0: performance.now(), step: () => step(token) };
    el.stage.classList.remove('done');
    renderBlank(); buildTicks(log, total); setBar(0); applyLock();
    setPill(`Replaying ${speed}×`, 'replay'); msg('Replaying your artwork stroke by stroke.');
    schedule(260);
  }

  const renderBlank = () => { for (let i = 0; i < CELLS; i++) paintDom(i, null, false); };
  function schedule(ms) { if (!replay) return; clearTimeout(replay.timer); replay.timer = setTimeout(replay.step, ms); }
  function clearLive() { replay.live.forEach((i) => cells[i].classList.remove('live')); replay.live = []; }

  function step(token) {
    if (!replay || replay.token !== token) return;    // stale callback from a cancelled session: do nothing
    const r = replay, tx = r.log[r.ti];
    if (!tx) return finishReplay(token);
    if (r.ci === 0) { clearLive(); r.cur = r.ti; }
    // Big fills reveal several cells per tick so one stroke never drags on.
    let n = tx.type === 'clear' ? tx.changes.length : Math.max(1, Math.ceil(tx.changes.length / 24));
    for (; n > 0 && r.ci < tx.changes.length; n--) {
      const c = tx.changes[r.ci++];
      paintDom(c.index, c.after, true);
      if (c.after && tx.type !== 'clear') { cells[c.index].classList.add('live'); r.live.push(c.index); }
      if (tx.type !== 'clear') r.done++;
    }
    const end = r.ci >= tx.changes.length;
    if (end) { if (tx.type === 'clear') r.done++; r.ti++; r.ci = 0; }
    updateProgress(); blip(260 + 520 * (r.done / r.total));
    schedule(end ? STROKE_GAP[speed] : CELL_DELAY[speed]);   // speed is read here, at scheduling time
  }

  function updateProgress() {
    const r = replay; if (!r) return;
    setBar(r.total ? r.done / r.total : 0);
    el.plabel.textContent = `Stroke ${Math.min(r.cur + 1, r.log.length)} of ${r.log.length}`;
    el.ptime.textContent = fmtTime(performance.now() - r.t0);
  }
  const setBar = (f) => { el.bar.style.transform = `scaleX(${f})`; };
  function buildTicks(log, total) {
    el.track.querySelectorAll('i').forEach((n) => n.remove());
    let cum = 0;
    log.slice(0, -1).forEach((tx) => {
      cum += tx.type === 'clear' ? 1 : tx.changes.length;
      const t = document.createElement('i'); t.style.left = `${(cum / total) * 100}%`; el.track.append(t);
    });
  }
  const clearTicks = () => el.track.querySelectorAll('i').forEach((n) => n.remove());

  function endSession() {
    replayToken++; clearTimeout(replay.timer); clearLive(); replay = null;
    renderAll(); applyLock();                          // the DOM goes back to the real artwork
  }

  function cancelReplay(quiet) {
    if (!replay) return;
    endSession(); setBar(0); clearTicks(); el.ptime.textContent = '00:00'; readyPill(); updateUI();
    if (!quiet) msg('Replay stopped. Your artwork is back.');
  }

  function finishReplay(token) {
    if (!replay || replay.token !== token) return;
    const time = performance.now() - replay.t0, n = replay.log.length;
    endSession(); setBar(1);
    el.plabel.textContent = `All ${n} stroke${n > 1 ? 's' : ''} replayed`; el.ptime.textContent = fmtTime(time);
    setPill('Complete', 'done'); msg('Replay complete. This is exactly your current artwork.');
    el.stage.classList.add('done'); setTimeout(() => el.stage.classList.remove('done'), 1500);
    [523, 659, 784, 1047].forEach((f, k) => setTimeout(() => tone(f, 0.18, 0.05), k * 95));
  }

  /* ---------- persistence ---------- */
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ version: VERSION, undoStack, redoStack, tool, color, speed }));
      flashSaved();
    } catch { msg('Could not autosave: browser storage is unavailable.'); }
  }

  // Replays a stack onto a board and checks every `before` really matches. Returns null if anything is off.
  function simulate(board, txs) {
    for (const tx of txs) {
      if (!tx || !['stroke', 'fill', 'clear'].includes(tx.type) || !Array.isArray(tx.changes) || !tx.changes.length || tx.changes.length > CELLS) return null;
      for (const c of tx.changes) {
        const okIdx = Number.isInteger(c.index) && c.index >= 0 && c.index < CELLS;
        const okCol = (v) => v === null || (typeof v === 'string' && HEX.test(v));
        if (!okIdx || !okCol(c.before) || !okCol(c.after) || c.before === c.after || board[c.index] !== c.before) return null;
        board[c.index] = c.after;
      }
    }
    return board;
  }

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch { return; }
    if (!raw) return;
    try {
      const d = JSON.parse(raw);
      if (!d || d.version !== VERSION || !Array.isArray(d.undoStack) || !Array.isArray(d.redoStack)) throw new Error('shape');
      const board = simulate(new Array(CELLS).fill(null), d.undoStack);
      if (!board || !simulate([...board], [...d.redoStack].reverse())) throw new Error('history');
      pixels = board; undoStack = d.undoStack; redoStack = d.redoStack;
      if (TOOLS.includes(d.tool)) tool = d.tool;
      if (HEX.test(d.color)) color = d.color;
      if (CELL_DELAY[d.speed]) speed = d.speed;
      if (undoStack.length) msg('Welcome back. Your artwork and history were restored.');
    } catch {
      try { localStorage.removeItem(KEY); } catch { /* ignore */ }
      msg('Saved data was damaged, so PixelReplay started a fresh canvas.');
    }
  }

  /* ---------- export ---------- */
  function exportPng() {
    if (!pixels.some(Boolean)) return msg('Nothing to export yet. Paint something first.');
    const S = 32, c = document.createElement('canvas'); c.width = c.height = SIZE * S;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
    pixels.forEach((p, i) => { if (p) { x.fillStyle = p; x.fillRect((i % SIZE) * S, Math.floor(i / SIZE) * S, S, S); } });
    c.toBlob((b) => {
      const a = document.createElement('a'), d = new Date(), p2 = (n) => String(n).padStart(2, '0');
      a.href = URL.createObjectURL(b);
      a.download = `pixelreplay-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.png`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      msg('Exported a crisp 512 × 512 PNG with a transparent background.');
    }, 'image/png');
  }

  /* ---------- controls ---------- */
  $$('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  el.palette.addEventListener('click', (e) => { const b = e.target.closest('.sw'); if (b && !locked()) { setColor(b.dataset.color); save(); if (tool === 'eraser' || tool === 'picker') setTool('pencil'); } });
  el.color.addEventListener('input', () => { if (!locked()) { setColor(el.color.value); if (tool === 'eraser' || tool === 'picker') setTool('pencil'); } });
  el.color.addEventListener('change', save);
  $$('[data-speed]').forEach((b) => b.addEventListener('click', () => setSpeed(Number(b.dataset.speed))));
  el.undo.addEventListener('click', undo);
  el.redo.addEventListener('click', redo);
  el.clear.addEventListener('click', clearBoard);
  el.play.addEventListener('click', startReplay);
  el.exp.addEventListener('click', exportPng);
  el.gl.addEventListener('click', () => { const on = el.grid.classList.toggle('nolines') === false; el.gl.setAttribute('aria-pressed', on); });
  el.sound.addEventListener('click', () => {
    sound = !sound;
    if (sound && !ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { sound = false; } }
    if (ac && ac.state === 'suspended') ac.resume();
    el.sound.setAttribute('aria-pressed', sound); el.sound.textContent = sound ? 'Sound on' : 'Sound off';
    if (sound) tone(660, 0.1);
  });

  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if (mod && k === 'y') { e.preventDefault(); return redo(); }
    if (mod || e.altKey || e.repeat || e.target.closest('input, textarea')) return;
    const t = { p: 'pencil', b: 'pencil', e: 'eraser', f: 'fill', i: 'picker' }[k];
    if (t) setTool(t);
    else if (k === 'r') startReplay();
    else if (k === 'g') el.gl.click();
    else if (['1', '2', '4'].includes(k)) setSpeed(Number(k));
  });

  /* ---------- init ---------- */
  load();
  setColor(color); setSpeed(speed, true);
  $$('.tool').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === tool));
  el.grid.dataset.tool = tool;
  renderAll(); applyLock();
})();