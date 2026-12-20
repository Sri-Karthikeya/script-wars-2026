'use strict';
(() => {
  /* ---------- constants & helpers ---------- */
  const PROFILE_KEY = 'cadencelock.profile.v2';
  const HISTORY_KEY = 'cadencelock.history.v2';
  const PREFS_KEY = 'cadencelock.prefs.v2';
  const MIN_LEN = 6, MAX_LEN = 48, ENROLL_RUNS = 3, ARC = 251.33;
  // Scoring model (tuned with a Monte-Carlo simulation of genuine vs impostor typing; see README).
  const MODEL = { kMad: 1.5, rel: 0.25, floorMs: 40, floorNorm: 0.12, zCap: 3.5 };
  const requiredScore = (tolerance) => 90 - 0.55 * tolerance;   // tolerance 0 -> 90%, 100 -> 35%

  const $ = (s) => document.querySelector(s);
  const read = (k, f) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? f; } catch { return f; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
  const sum = (a) => a.reduce((s, v) => s + v, 0);
  const mean = (a) => (a.length ? sum(a) / a.length : 0);
  const median = (a) => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
  const round2 = (n) => Math.round(n * 100) / 100;
  const glyph = (c) => (c === ' ' ? '\u2423' : c);
  const fmt = (n) => String(+n.toFixed(1));

  /* ---------- pure timing + scoring logic ---------- */
  // n timestamps -> n-1 gaps between consecutive key presses.
  function getIntervals(timestamps) {
    const deltas = [];
    for (let i = 1; i < timestamps.length; i++) deltas.push(timestamps[i] - timestamps[i - 1]);
    return deltas;
  }

  // Divide every gap by the attempt's own median gap, so only the shape of the rhythm remains.
  function normalize(intervals) {
    const m = median(intervals) || 1;
    return intervals.map((v) => v / m);
  }

  // Per-transition mean and "natural variation" scale from one or more enrollment runs.
  // scale = max(1.5 x mean absolute deviation, 25% of the mean, absolute floor)
  function transitionStats(rows, floor) {
    return rows[0].map((_, i) => {
      const values = rows.map((r) => r[i]);
      const m = mean(values);
      const mad = mean(values.map((v) => Math.abs(v - m)));
      return { mean: m, scale: Math.max(MODEL.kMad * mad, MODEL.rel * m, floor) };
    });
  }

  function buildCadenceProfile(samples) {
    return {
      strict: transitionStats(samples, MODEL.floorMs),
      norm: transitionStats(samples.map(normalize), MODEL.floorNorm),
    };
  }

  // z   = |actual - mean| / scale                 (how many "natural wobbles" off this gap was)
  // gap = 100 * exp(-z^2 / 2)                     (per-transition similarity, shown on the scope)
  // D   = mean(min(z, zCap))                      (scaled Manhattan distance, outlier-capped)
  // score = 100 * exp(-D^2 / 2)                   (overall similarity, 0-100)
  function calculateCadenceScore(profile, actual, normalized) {
    const stats = normalized ? profile.norm : profile.strict;
    if (!stats.length || stats.length !== actual.length) return { valid: false, score: 0, z: [], gap: [], actual };
    const a = normalized ? normalize(actual) : actual;
    const z = stats.map((s, i) => Math.abs(a[i] - s.mean) / s.scale);
    const gap = z.map((v) => 100 * Math.exp(-(v * v) / 2));
    const D = mean(z.map((v) => Math.min(v, MODEL.zCap)));
    return { valid: true, D, z, gap, actual: a, score: 100 * Math.exp(-(D * D) / 2) };
  }

  /* ---------- state ---------- */
  const validProfile = (p) => p && p.version === 2 && typeof p.passphrase === 'string' && Array.isArray(p.samples) &&
    p.samples.length === ENROLL_RUNS && p.samples.every((s) => Array.isArray(s) && s.length === p.passphrase.length - 1 && s.every((n) => Number.isFinite(n) && n > 0));

  const prefs = Object.assign({ tolerance: 50, normalized: false }, read(PREFS_KEY, {}));
  prefs.tolerance = Math.min(100, Math.max(0, Number(prefs.tolerance) || 0));

  const saved = read(PROFILE_KEY, null);
  const state = {
    mode: 'enroll',
    chars: [],            // accepted characters
    stamps: [],           // exactly one performance.now() timestamp per accepted character
    phrase: '',
    runs: [],             // interval arrays from accepted enrollment runs
    profile: validProfile(saved) ? { ...saved, model: buildCadenceProfile(saved.samples) } : null,
    history: Array.isArray(read(HISTORY_KEY, [])) ? read(HISTORY_KEY, []).slice(0, 5) : [],
    last: null,           // last unlock attempt (raw), re-scored whenever a setting changes
    tapeLen: 0,
  };
  if (state.profile) state.mode = 'unlock';

  /* ---------- elements ---------- */
  const el = {
    stage: $('#stage'), analysis: $('#analysis'), input: $('#phrase'), form: $('#form'), status: $('#status'),
    title: $('#stage-title'), step: $('#step'), pips: $('#pips'), tabE: $('#tab-enroll'), tabU: $('#tab-unlock'),
    tape: $('#tape'), scope: $('#scope'), empty: $('#empty'), gprg: $('#gprg'), greq: $('#greq'), score: $('#score'),
    verdict: $('#verdict'), detail: $('#detail'), drift: $('#drift'), tol: $('#tol'), tolval: $('#tolval'),
    mStrict: $('#m-strict'), mNorm: $('#m-norm'), mdesc: $('#mdesc'), reset: $('#reset'),
    history: $('#history'), histEmpty: $('#hist-empty'), led: $('#led'), ledtext: $('#ledtext'),
  };

  /* ---------- input capture ---------- */
  // Invariant: state.chars.length === state.stamps.length. Only addChar / popChar / clearAll change them,
  // and each changes both, so text and timestamps cannot drift apart.
  function sync() {
    el.input.value = state.chars.join('');
    const n = el.input.value.length;
    el.input.setSelectionRange(n, n);
  }

  function addChar(ch, t) {
    if (state.chars.length >= MAX_LEN) return setStatus(`Passphrases are limited to ${MAX_LEN} characters.`, 'warn');
    if (state.chars.length === 0 && state.mode === 'unlock') { state.last = null; el.stage.dataset.lock = 'closed'; }
    state.chars.push(ch);
    state.stamps.push(t);
    sync();
    render();
  }

  function popChar() {
    if (!state.chars.length) return;
    state.chars.pop();
    state.stamps.pop();   // drop the matching timestamp; intervals are rebuilt from what remains
    sync();
    render();
  }

  function clearAll() {
    state.chars.length = 0;
    state.stamps.length = 0;
    sync();
    render();
  }

  function handleKeydown(e) {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) submit(); return; }

    if (e.key === 'Backspace') {
      e.preventDefault();
      if (e.ctrlKey || e.altKey || e.metaKey) { if (!e.repeat) clearAll(); } else popChar();
      return;
    }

    // Shift, Caps Lock, Alt and friends have names longer than one character, so they are never recorded.
    // Shift + "a" arrives as the single character "A" and is recorded once.
    const printable = e.key.length === 1 && (!(e.ctrlKey || e.metaKey) || e.getModifierState('AltGraph'));
    if (!printable) return;

    e.preventDefault();            // we write the character ourselves so text and timestamp stay paired
    if (e.repeat) return;          // held-down keys do not count
    addChar(e.key, performance.now());
  }

  // Fallback for virtual keyboards that report key "Unidentified".
  function handleBeforeInput(e) {
    e.preventDefault();
    if (e.inputType === 'deleteContentBackward') popChar();
    else if (e.inputType === 'insertText' && e.data && [...e.data].length === 1) addChar(e.data, performance.now());
    else if (e.inputType && e.inputType.startsWith('insertFromPaste')) setStatus('Pasting is turned off. Type it out.', 'warn');
  }

  const block = (msg) => (e) => { e.preventDefault(); if (msg) setStatus(msg, 'warn'); };
  el.input.addEventListener('keydown', handleKeydown);
  el.input.addEventListener('beforeinput', handleBeforeInput);
  el.input.addEventListener('paste', block('Pasting is turned off. Type it out.'));
  el.input.addEventListener('drop', block('Dropping text is turned off. Type it out.'));
  ['dragover', 'cut', 'copy', 'contextmenu'].forEach((n) => el.input.addEventListener(n, block()));
  el.input.addEventListener('input', () => { if (el.input.value !== state.chars.join('')) sync(); });
  ['select', 'mouseup', 'focus', 'keyup'].forEach((n) => el.input.addEventListener(n, () => {
    const len = el.input.value.length; el.input.setSelectionRange(len, len);
  }));
  el.form.addEventListener('submit', (e) => e.preventDefault());
  el.stage.addEventListener('click', (e) => { if (!e.target.closest('button')) el.input.focus(); });

  /* ---------- flows ---------- */
  function submit() {
    const typed = state.chars.join('');
    if (state.mode === 'enroll') return submitEnroll(typed);
    if (!state.profile) return;
    if (typed.length < 2) return setStatus('Type your passphrase first, then press Enter.', 'warn');

    state.last = { typed, passOk: typed === state.profile.passphrase, actual: getIntervals(state.stamps), at: Date.now() };
    const r = evaluate();
    state.history = [{ at: state.last.at, score: r.passOk && r.valid ? round2(r.score) : null, granted: r.granted }, ...state.history].slice(0, 5);
    write(HISTORY_KEY, state.history);
    renderHistory();
    el.stage.dataset.lock = r.granted ? 'open' : 'shut';
    setStatus(r.granted ? 'Unlocked. That rhythm is yours.' : (r.passOk ? 'Denied. The text was right but the rhythm was off.' : 'Denied. That is not the enrolled passphrase.'), r.granted ? 'ok' : 'warn');
    clearAll();
  }

  function submitEnroll(typed) {
    if (typed.length < MIN_LEN) return setStatus(`Use at least ${MIN_LEN} characters so there is enough rhythm to learn.`, 'warn');
    const run = getIntervals(state.stamps);
    if (!state.runs.length) state.phrase = typed;
    else if (typed !== state.phrase) {
      shake(); clearAll();
      return setStatus('That did not match your first entry. Type the same passphrase again.', 'warn');
    }
    // Reject runs that would poison the profile: a long pause, or a pace wildly unlike the earlier runs.
    const pause = Math.max(...run);
    const pace = state.runs.length ? sum(run) / mean(state.runs.map(sum)) : 1;
    if (pause > 1500 || pace > 1.9 || pace < 0.5) {
      shake(); clearAll();
      return setStatus(pause > 1500 ? 'You paused for over 1.5 seconds mid-phrase. Try that run again at a steady pace.'
        : 'That run was much faster or slower than the earlier ones. Try again at the same pace.', 'warn');
    }
    state.runs.push(run);
    clearAll();

    if (state.runs.length < ENROLL_RUNS) {
      setStatus(`Run ${state.runs.length} saved. ${ENROLL_RUNS - state.runs.length} to go.`, 'ok');
      return render();
    }
    const record = { version: 2, passphrase: state.phrase, samples: state.runs, enrolled: true, createdAt: Date.now() };
    record.averageIntervals = record.samples[0].map((_, i) => mean(record.samples.map((s) => s[i])));
    write(PROFILE_KEY, record);
    state.profile = { ...record, model: buildCadenceProfile(record.samples) };
    state.runs = []; state.phrase = '';
    setMode('unlock');
    setStatus('Profile saved on this device. Now try to unlock it.', 'ok');
  }

  // Re-scores the last attempt with the current settings. The score depends only on the attempt and the
  // profile; the tolerance slider only moves the pass mark.
  function evaluate() {
    const l = state.last, p = state.profile;
    if (!l || !p) return null;
    const required = round2(requiredScore(prefs.tolerance));
    if (!l.passOk) return { passOk: false, valid: false, granted: false, required, score: null };
    const r = calculateCadenceScore(p.model, l.actual, prefs.normalized);
    return { ...r, passOk: true, required, granted: r.valid && round2(r.score) >= required };
  }

  function setMode(m) {
    state.mode = m; state.last = null; state.runs = []; state.phrase = '';
    el.stage.dataset.lock = 'closed';
    clearAll();
    setStatus(m === 'enroll' ? 'Three runs teach it your pace. Type naturally, and use the same pace each time.' : 'Type your passphrase at your usual pace.', 'neutral');
    el.input.focus();
  }

  /* ---------- rendering ---------- */
  function setStatus(msg, tone = 'neutral') { el.status.textContent = msg; el.status.dataset.tone = tone; }
  function shake() { el.input.classList.remove('shake'); void el.input.offsetWidth; el.input.classList.add('shake'); }
  el.input.addEventListener('animationend', () => el.input.classList.remove('shake'));

  function renderStage() {
    const enroll = state.mode === 'enroll';
    el.tabE.setAttribute('aria-pressed', enroll);
    el.tabU.setAttribute('aria-pressed', !enroll);
    el.tabU.disabled = !state.profile;
    el.pips.classList.toggle('hidden', !enroll);
    [...el.pips.children].forEach((li, i) => li.classList.toggle('on', i < state.runs.length));
    el.title.textContent = enroll ? 'Teach it your rhythm' : 'Prove it is you';
    el.input.placeholder = enroll && state.runs.length ? 'Type the same passphrase' : 'Type your passphrase';
    el.step.textContent = !enroll ? 'Type your passphrase the way you did when you enrolled, then press Enter.'
      : !state.runs.length ? `Choose a passphrase of ${MIN_LEN}+ characters, type it, then press Enter. You will repeat it ${ENROLL_RUNS} times.`
      : `Run ${state.runs.length + 1} of ${ENROLL_RUNS}. Type the same passphrase at your natural pace.`;
    el.reset.hidden = !state.profile;
    el.led.classList.toggle('on', !!state.profile);
    el.ledtext.textContent = state.profile ? 'Profile saved on this device' : 'No profile yet';
  }

  function renderTape() {
    const gaps = getIntervals(state.stamps);
    const added = state.chars.length > state.tapeLen;
    el.tape.textContent = '';
    state.chars.forEach((c, i) => {
      const cap = document.createElement('span'); cap.className = 'cap' + (added && i === state.chars.length - 1 ? ' new' : '');
      const s = document.createElement('small'); s.textContent = i ? Math.round(gaps[i - 1]) : '';
      const b = document.createElement('b'); b.textContent = glyph(c);
      cap.append(s, b); el.tape.append(cap);
    });
    state.tapeLen = state.chars.length;
    el.tape.scrollLeft = el.tape.scrollWidth;
  }

  // What the scope should show right now: your range, and the attempt (live or last submitted).
  function scopeData() {
    const p = state.profile, unlock = state.mode === 'unlock' && p;
    const runStats = state.runs.length ? buildCadenceProfile(state.runs) : null;
    const model = unlock ? p.model : runStats;
    const r = state.chars.length ? null : evaluate();
    let actual = [], text = '', colour = true, norm = !!(unlock && prefs.normalized);
    if (state.chars.length) { actual = getIntervals(state.stamps); text = unlock ? p.passphrase : (state.phrase || state.chars.join('')); }
    else if (r) { actual = state.last.actual; text = p.passphrase; colour = r.passOk && r.valid; if (!colour) norm = false; }
    else text = unlock ? p.passphrase : state.phrase;
    const stats = model ? (norm ? model.norm : model.strict) : null;
    return { stats, actual: norm && actual.length ? normalize(actual) : actual, text, colour, norm };
  }

  function renderScope() {
    const d = scopeData(), prof = d.stats || [];
    const n = Math.max(prof.length, d.actual.length);
    el.empty.hidden = n > 0;
    if (!n) { el.scope.innerHTML = ''; el.scope.setAttribute('aria-label', 'No timing data yet'); return; }

    const W = 860, H = 320, L = 58, R = 26, T = 22, B = 44, iw = W - L - R, ih = H - T - B;
    const slots = Math.max(n, 2, state.mode === 'unlock' || state.last ? 0 : 12);
    const x = (i) => L + (i / (slots - 1)) * iw;
    const ymax = Math.max(d.norm ? 2 : 300, ...prof.map((s) => s.mean + s.scale), ...d.actual) * 1.08;
    const y = (v) => T + ih - (Math.max(0, v) / ymax) * ih;
    const step = d.norm ? 0.5 : [50, 100, 200, 250, 500].find((s) => ymax / s <= 5) || 500;
    const lab = (i) => `${glyph(d.text[i] ?? '')}\u2192${glyph(d.text[i + 1] ?? '')}`;
    let s = '';
    for (let v = 0; v <= ymax; v += step) s += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="gt" x="${L - 10}" y="${y(v) + 4}">${d.norm ? v.toFixed(1) + '\u00d7' : v}</text>`;
    if (prof.length) {
      const top = prof.map((p, i) => `${x(i)},${y(p.mean + p.scale)}`);
      const bot = prof.map((p, i) => `${x(i)},${y(p.mean - p.scale)}`).reverse();
      s += `<polygon class="bandfill" points="${top.concat(bot).join(' ')}"/>`;
      s += `<polyline class="mean" points="${prof.map((p, i) => `${x(i)},${y(p.mean)}`).join(' ')}"/>`;
    }
    if (d.actual.length > 1) s += `<polyline class="trace" points="${d.actual.map((a, i) => `${x(i)},${y(a)}`).join(' ')}"/>`;
    d.actual.forEach((a, i) => {
      const p = prof[i]; let cls = 'n', tip = `${lab(i)}: ${Math.round(a)}${d.norm ? '' : ' ms'}`;
      if (p && d.colour) {
        const z = Math.abs(a - p.mean) / p.scale;
        cls = z <= 1 ? 'ok' : z <= 2 ? 'near' : 'bad';
        tip += `, expected ${d.norm ? p.mean.toFixed(2) : Math.round(p.mean) + ' ms'}, ${z.toFixed(1)}x your normal range`;
        s += `<line class="stem ${cls}" x1="${x(i)}" x2="${x(i)}" y1="${y(p.mean)}" y2="${y(a)}"/>`;
      }
      const live = state.chars.length && i === d.actual.length - 1 ? ' pop' : '';
      s += `<circle class="dot ${cls}${live}" cx="${x(i)}" cy="${y(a)}" r="5.5"><title>${tip}</title></circle>`;
    });
    const every = slots > 36 ? 3 : slots > 22 ? 2 : 1;
    for (let i = 0; i < n; i++) if (i % every === 0) s += `<text class="xt" x="${x(i)}" y="${H - 16}">${lab(i)}</text>`;
    el.scope.innerHTML = s;
    el.scope.setAttribute('aria-label', `Timing for ${d.actual.length} of ${n} key transitions against your normal range`);
  }

  // One-shot celebration; re-triggers cleanly by removing the class, forcing a reflow, and adding it again.
  let prevState = 'idle';
  function celebrate() {
    [el.stage, el.analysis].forEach((n) => { n.classList.remove('win'); void n.offsetWidth; n.classList.add('win'); });
    setTimeout(() => [el.stage, el.analysis].forEach((n) => n.classList.remove('win')), 1400);
  }

  function renderVerdict() {
    const r = evaluate(), live = state.chars.length > 0, req = round2(requiredScore(prefs.tolerance));
    let st = 'idle', score = '--', verdict = 'Waiting for an attempt', offset = ARC;
    let detail = `Unlocking needs ${fmt(req)}% similarity at this tolerance.`;
    el.drift.hidden = true;
    if (r && !live) {
      st = r.granted ? 'granted' : 'denied';
      verdict = r.granted ? 'Access granted' : 'Access denied';
      if (!r.passOk) detail = 'The text does not match the enrolled passphrase, so rhythm was not scored.';
      else if (!r.valid) detail = 'The attempt did not have the right number of keystrokes to score.';
      else {
        score = round2(r.score).toFixed(1); offset = ARC * (1 - r.score / 100);
        const need = Math.ceil((90 - r.score) / 0.55);
        detail = r.granted ? `You matched ${fmt(round2(r.score))}% and needed ${fmt(req)}%.`
          : `You matched ${fmt(round2(r.score))}% but needed ${fmt(req)}%.${need <= 100 ? ` A tolerance of ${Math.max(need, 0)} or higher would have unlocked it.` : ''}`;
        const w = r.z.indexOf(Math.max(...r.z)), txt = state.profile.passphrase;
        el.drift.textContent = `Furthest from your normal: ${glyph(txt[w])} \u2192 ${glyph(txt[w + 1])}, ${Math.round(state.last.actual[w])} ms against ${Math.round(state.profile.averageIntervals[w])} ms usual.`;
        el.drift.hidden = false;
      }
    } else if (live) { verdict = 'Listening'; detail = 'Press Enter when you are done. The scope updates as you type.'; }
    el.analysis.dataset.state = st;
    el.stage.dataset.lock = st === 'granted' ? 'open' : st === 'denied' ? 'shut' : 'closed';
    if (st === 'granted' && prevState !== 'granted') celebrate();
    prevState = st;
    el.score.textContent = score;
    el.gprg.style.strokeDashoffset = offset;
    el.verdict.textContent = verdict;
    el.detail.textContent = detail;
    const ang = Math.PI * (req / 100);
    const k = (rad) => [100 - rad * Math.cos(ang), 100 - rad * Math.sin(ang)];
    const [x1, y1] = k(70), [x2, y2] = k(94);
    el.greq.setAttribute('x1', x1); el.greq.setAttribute('y1', y1); el.greq.setAttribute('x2', x2); el.greq.setAttribute('y2', y2);
  }

  function renderSettings() {
    const req = round2(requiredScore(prefs.tolerance));
    el.tol.value = prefs.tolerance;
    el.tol.style.setProperty('--p', `${prefs.tolerance}%`);
    el.tolval.textContent = `${fmt(req)}%`;
    el.mStrict.setAttribute('aria-pressed', !prefs.normalized);
    el.mNorm.setAttribute('aria-pressed', prefs.normalized);
    el.mdesc.textContent = prefs.normalized
      ? 'Compares the shape of your rhythm. Typing faster or slower overall is forgiven.'
      : 'Compares exact milliseconds. Your overall speed has to match too.';
  }

  function renderHistory() {
    el.history.innerHTML = '';
    state.history.forEach((h) => {
      const li = document.createElement('li');
      const t = document.createElement('time'); t.textContent = new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const s = document.createElement('span'); s.className = 'sc'; s.textContent = h.score == null ? 'wrong text' : `${h.score.toFixed(1)}%`;
      const b = document.createElement('span'); b.className = `badge ${h.granted ? 'ok' : 'bad'}`; b.textContent = h.granted ? 'Granted' : 'Denied';
      li.append(t, s, b); el.history.append(li);
    });
    el.histEmpty.hidden = state.history.length > 0;
  }

  function render() { renderStage(); renderTape(); renderScope(); renderVerdict(); }

  /* ---------- controls ---------- */
  el.tabE.addEventListener('click', () => state.mode !== 'enroll' && setMode('enroll'));
  el.tabU.addEventListener('click', () => state.profile && state.mode !== 'unlock' && setMode('unlock'));
  el.tol.addEventListener('input', () => { prefs.tolerance = Number(el.tol.value); write(PREFS_KEY, prefs); renderSettings(); render(); });
  const setMethod = (n) => { prefs.normalized = n; write(PREFS_KEY, prefs); renderSettings(); render(); };
  el.mStrict.addEventListener('click', () => setMethod(false));
  el.mNorm.addEventListener('click', () => setMethod(true));
  el.reset.addEventListener('click', () => {
    if (!window.confirm('Delete your saved rhythm profile and attempt history?')) return;
    try { localStorage.removeItem(PROFILE_KEY); localStorage.removeItem(HISTORY_KEY); } catch { /* ignore */ }
    state.profile = null; state.history = [];
    renderHistory(); setMode('enroll');
    setStatus('Profile deleted. Enroll a new passphrase whenever you are ready.', 'neutral');
  });

  renderSettings(); renderHistory(); render();
  setStatus(state.profile ? 'A profile is saved. Type your passphrase to unlock.' : 'Three runs teach it your pace. Type naturally, and use the same pace each time.');
})();