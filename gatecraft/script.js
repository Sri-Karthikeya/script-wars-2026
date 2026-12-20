/* GateCraft: digital logic simulator (vanilla JS, SVG) */
(() => {
  'use strict';

  /* ============ 01. CONFIGURATION ============ */
  const GRID = 20, BOARD = { w: 1600, h: 1000 };
  const STORE_KEY = 'gatecraft:workspace:v1', FORMAT = 'gatecraft-circuit', VERSION = 1;
  const NS = 'http://www.w3.org/2000/svg';
  const MAX_NODES = 1000, MAX_HISTORY = 60, HIST_LEN = 90;

  /* ============ 02. COMPONENT DEFINITIONS ============ */
  // ins / outs are pin positions inside the component box (single source of truth for renderer + wiring)
  const DEFS = {
    AND:    { name: 'AND',    w: 100, h: 80, ins: [[0, 20], [0, 60]], outs: [[100, 40]], gate: true },
    OR:     { name: 'OR',     w: 100, h: 80, ins: [[0, 20], [0, 60]], outs: [[100, 40]], gate: true },
    NOT:    { name: 'NOT',    w: 100, h: 80, ins: [[0, 40]],          outs: [[100, 40]], gate: true },
    XOR:    { name: 'XOR',    w: 100, h: 80, ins: [[0, 20], [0, 60]], outs: [[100, 40]], gate: true },
    NAND:   { name: 'NAND',   w: 100, h: 80, ins: [[0, 20], [0, 60]], outs: [[100, 40]], gate: true },
    NOR:    { name: 'NOR',    w: 100, h: 80, ins: [[0, 20], [0, 60]], outs: [[100, 40]], gate: true },
    TOGGLE: { name: 'Input',  w: 100, h: 60, ins: [],                 outs: [[100, 30]] },
    CLOCK:  { name: 'Clock',  w: 100, h: 60, ins: [],                 outs: [[100, 30]] },
    LED:    { name: 'LED',    w: 80,  h: 60, ins: [[0, 30]],          outs: [] },
  };
  const ORDER = ['AND', 'OR', 'NOT', 'XOR', 'NAND', 'NOR', 'TOGGLE', 'LED', 'CLOCK'];
  const SHAPE = {
    AND:  'M0,0 H50 A50,40 0 0 1 50,80 H0 Z',
    OR:   'M0,0 H30 C65,0 88,20 100,40 C88,60 65,80 30,80 H0 C16,55 16,25 0,0 Z',
    XOR:  'M0,0 H30 C65,0 88,20 100,40 C88,60 65,80 30,80 H0 C16,55 16,25 0,0 Z',
    NOT:  'M0,10 L80,40 L0,70 Z',
    NAND: 'M0,0 H44 A44,40 0 0 1 44,80 H0 Z',
    NOR:  'M0,0 H27 C58,0 78,20 88,40 C78,60 58,80 27,80 H0 C14,55 14,25 0,0 Z',
  };
  const BUBBLE = { NOT: 86, NAND: 94, NOR: 94 };

  /* ============ 03. ID GENERATION ============ */
  const rnd = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(16).slice(2) + Date.now().toString(16)).replace(/-/g, '').slice(0, 10);
  const isUniqueId = (g, id) => !g.nodes.has(id) && !g.pins.has(id) && !g.wires.has(id);
  function createId(g, prefix) { let id; do { id = `${prefix}-${rnd()}`; } while (!isUniqueId(g, id)); return id; }

  /* ============ 04. GRAPH (source of truth) ============ */
  const newGraph = () => ({ nodes: new Map(), pins: new Map(), wires: new Map() });
  let circuit = newGraph();
  let circuitName = 'Untitled circuit';

  const nextLabel = (g, type) => {
    const n = [...g.nodes.values()].filter((x) => x.type === type).length;
    if (type === 'TOGGLE') return String.fromCharCode(65 + (n % 26));
    if (type === 'LED') return `Out ${n + 1}`;
    if (type === 'CLOCK') return 'CLK';
    return '';
  };

  function createNode(g, type, x, y, opts = {}) {
    const def = DEFS[type];
    const node = { id: createId(g, 'node'), type, x, y, label: opts.label ?? nextLabel(g, type), value: opts.value ? 1 : 0, period: opts.period || 4, inputs: [], outputs: [] };
    def.ins.forEach((_, i) => { const p = { id: createId(g, 'pin'), nodeId: node.id, direction: 'input', index: i }; g.pins.set(p.id, p); node.inputs.push(p.id); });
    def.outs.forEach((_, i) => { const p = { id: createId(g, 'pin'), nodeId: node.id, direction: 'output', index: i }; g.pins.set(p.id, p); node.outputs.push(p.id); });
    g.nodes.set(node.id, node);
    return node;
  }

  function pinPos(g, pinId) {
    const pin = g.pins.get(pinId), node = g.nodes.get(pin.nodeId), def = DEFS[node.type];
    const [px, py] = (pin.direction === 'input' ? def.ins : def.outs)[pin.index];
    return { x: node.x + px, y: node.y + py };
  }

  function validateConnection(g, fromId, toId) {
    const a = g.pins.get(fromId), b = g.pins.get(toId);
    if (!a || !b) return { error: 'That pin no longer exists.' };
    if (a.direction !== 'output') return { error: 'Start a wire from an output pin.' };
    if (b.direction !== 'input') return { error: 'A wire must end on an input pin.' };
    for (const w of g.wires.values()) {
      if (w.toPin === toId) return { error: w.fromPin === fromId ? 'These pins are already connected.' : 'An input pin accepts only one wire.' };
    }
    return {};
  }

  function addWire(g, fromId, toId) {
    const v = validateConnection(g, fromId, toId);
    if (v.error) return v;
    const wire = { id: createId(g, 'wire'), fromPin: fromId, toPin: toId };
    g.wires.set(wire.id, wire);
    return { wire };
  }

  // graph-level removal: returns what was removed so the scene can clean up the same things
  function removeNodeFromGraph(g, nodeId) {
    const node = g.nodes.get(nodeId);
    if (!node) return null;
    const pinIds = new Set([...node.inputs, ...node.outputs]);
    const wireIds = [];
    for (const w of g.wires.values()) if (pinIds.has(w.fromPin) || pinIds.has(w.toPin)) wireIds.push(w.id);
    wireIds.forEach((id) => g.wires.delete(id));
    pinIds.forEach((id) => g.pins.delete(id));
    g.nodes.delete(nodeId);
    return { wireIds, pinIds: [...pinIds] };
  }

  /* ============ 05. LOGIC EVALUATION ============ */
  function evaluateGate(type, inp) {
    const a = inp[0] | 0, b = inp[1] | 0;
    switch (type) {
      case 'AND': return a & b;
      case 'OR': return a | b;
      case 'NOT': return a ? 0 : 1;
      case 'XOR': return a ^ b;
      case 'NAND': return (a & b) ? 0 : 1;
      case 'NOR': return (a | b) ? 0 : 1;
      default: return 0;
    }
  }

  /* ============ 06. TICK SIMULATION (double-buffered) ============ */
  const newSim = () => ({ outValues: new Map(), wireValues: new Map(), inVals: new Map(), ledValues: new Map(), hist: new Map(), tick: 0, running: false, speed: 4, timer: null });
  const sim = newSim();

  function deriveSignals(g, s) {
    s.wireValues.clear(); s.inVals.clear(); s.ledValues.clear();
    for (const w of g.wires.values()) {
      const v = s.outValues.get(w.fromPin) | 0;
      s.wireValues.set(w.id, v);
      s.inVals.set(w.toPin, v);
    }
    for (const n of g.nodes.values()) if (n.type === 'LED') s.ledValues.set(n.id, s.inVals.get(n.inputs[0]) | 0);
  }

  function seedSimulation(g, s) {
    s.outValues = new Map();
    for (const n of g.nodes.values()) n.outputs.forEach((p) => s.outValues.set(p, n.type === 'TOGGLE' ? n.value : 0));
    deriveSignals(g, s);
  }

  function setToggle(g, s, node, v) {   // external source: takes effect on its wire immediately, gates see it next tick
    node.value = v ? 1 : 0;
    s.outValues.set(node.outputs[0], node.value);
    deriveSignals(g, s);
  }

  function recordHistory(g, s) {
    for (const n of g.nodes.values()) {
      if (n.type !== 'TOGGLE' && n.type !== 'CLOCK' && n.type !== 'LED') continue;
      const v = n.type === 'LED' ? s.ledValues.get(n.id) | 0 : s.outValues.get(n.outputs[0]) | 0;
      let arr = s.hist.get(n.id);
      if (!arr) { arr = []; s.hist.set(n.id, arr); }
      arr.push(v); if (arr.length > HIST_LEN) arr.shift();
    }
  }

  function stepSimulation(g, s) {
    const previousOutValues = new Map(s.outValues);        // read-only snapshot of tick N
    const nextOutValues = new Map();                       // write buffer for tick N+1
    const driverOf = new Map();
    for (const w of g.wires.values()) driverOf.set(w.toPin, w);
    for (const node of g.nodes.values()) {
      const inputs = node.inputs.map((pinId) => { const w = driverOf.get(pinId); return w ? previousOutValues.get(w.fromPin) | 0 : 0; });
      let out;
      if (node.type === 'TOGGLE') out = node.value;
      else if (node.type === 'CLOCK') out = Math.floor((s.tick + 1) / node.period) % 2;
      else if (node.type === 'LED') out = null;
      else out = evaluateGate(node.type, inputs);
      if (out !== null) nextOutValues.set(node.outputs[0], out);
    }
    s.outValues = nextOutValues;                           // commit everything at once
    s.tick += 1;
    deriveSignals(g, s);
    recordHistory(g, s);
  }

  function startSimulation() {
    if (sim.timer) return;                                 // never a second loop
    sim.running = true;
    sim.timer = setInterval(() => { stepSimulation(circuit, sim); scheduleRender(); }, 1000 / sim.speed);
    syncSimUI();
  }
  function pauseSimulation() { clearInterval(sim.timer); sim.timer = null; sim.running = false; syncSimUI(); }
  function setTickSpeed(v) { sim.speed = v; if (sim.running) { clearInterval(sim.timer); sim.timer = null; startSimulation(); } syncSimUI(); }
  function singleStep() { if (sim.running) return; stepSimulation(circuit, sim); scheduleRender(); }

  /* ============ 07. PERSISTENCE ============ */
  function exportCircuit(g = circuit, name = circuitName) {
    const nodes = [...g.nodes.values()].map((n) => ({ id: n.id, type: n.type, x: n.x, y: n.y, label: n.label, value: n.value, period: n.period, inputs: [...n.inputs], outputs: [...n.outputs] }));
    const inputs = {}; nodes.forEach((n) => { if (n.type === 'TOGGLE') inputs[n.id] = n.value; });
    return { format: FORMAT, version: VERSION, metadata: { name, createdAt: new Date().toISOString() }, nodes, wires: [...g.wires.values()].map((w) => ({ id: w.id, fromPin: w.fromPin, toPin: w.toPin })), inputs };
  }

  function parseCircuit(data) {     // validates everything into a TEMP graph; nothing global is touched
    try {
      if (!data || typeof data !== 'object') throw new Error('File is not a circuit object.');
      if (data.format !== FORMAT) throw new Error('Not a GateCraft circuit file.');
      if (!Number.isInteger(data.version) || data.version < 1 || data.version > VERSION) throw new Error(`Unsupported version: ${data.version}.`);
      if (!Array.isArray(data.nodes) || !Array.isArray(data.wires)) throw new Error('nodes and wires must be arrays.');
      if (data.nodes.length > MAX_NODES) throw new Error('Too many components.');
      const g = newGraph();
      for (const n of data.nodes) {
        const def = DEFS[n && n.type];
        if (!def) throw new Error(`Unknown component type: ${n && n.type}.`);
        if (typeof n.id !== 'string' || !n.id || n.id.length > 80) throw new Error('A component has an invalid id.');
        if (!isUniqueId(g, n.id)) throw new Error(`Duplicate id: ${n.id}.`);
        if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) throw new Error(`${n.id} has an invalid position.`);
        if (!Array.isArray(n.inputs) || !Array.isArray(n.outputs) || n.inputs.length !== def.ins.length || n.outputs.length !== def.outs.length) throw new Error(`${n.id} has the wrong number of pins.`);
        if (n.value !== undefined && n.value !== 0 && n.value !== 1) throw new Error(`${n.id} has an invalid value.`);
        const node = { id: n.id, type: n.type, x: clamp(snap(n.x), 0, BOARD.w - def.w), y: clamp(snap(n.y), 0, BOARD.h - def.h), label: String(n.label ?? '').slice(0, 24), value: n.value | 0, period: clamp(Math.round(n.period) || 4, 1, 60), inputs: [], outputs: [] };
        g.nodes.set(node.id, node);
        [['input', n.inputs, node.inputs], ['output', n.outputs, node.outputs]].forEach(([dir, ids, list]) => ids.forEach((pid, i) => {
          if (typeof pid !== 'string' || !pid || !isUniqueId(g, pid)) throw new Error(`Invalid or duplicate pin id on ${n.id}.`);
          g.pins.set(pid, { id: pid, nodeId: node.id, direction: dir, index: i }); list.push(pid);
        }));
      }
      for (const w of data.wires) {
        if (!w || typeof w.id !== 'string' || !isUniqueId(g, w.id)) throw new Error('A wire has an invalid or duplicate id.');
        const v = validateConnection(g, w.fromPin, w.toPin);
        if (v.error) throw new Error(`Wire ${w.id}: ${v.error}`);
        g.wires.set(w.id, { id: w.id, fromPin: w.fromPin, toPin: w.toPin });
      }
      return { graph: g, name: String(data.metadata?.name ?? 'Imported circuit').slice(0, 40) };
    } catch (e) { return { error: e.message }; }
  }

  let saveTimer = null;
  function scheduleAutosave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(exportCircuit())); }
      catch (e) { toast('Autosave failed: storage is unavailable or full.', 'err'); }
    }, 300);
  }
  function restoreAutosave() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return false;
      const r = parseCircuit(JSON.parse(raw));
      if (r.error) { toast(`Saved board ignored: ${r.error}`, 'err'); return false; }
      replaceCircuit(r.graph, r.name, false);
      return true;
    } catch { return false; }
  }

  /* ============ 08. PRESETS (same graph functions as manual building) ============ */
  // node: [type, x, y, label, value, period]   wire: [fromNodeIdx, toNodeIdx, toInputIdx]
  const PRESETS = {
    halfAdder: { name: 'Half adder', nodes: [['TOGGLE', 120, 200, 'A', 1], ['TOGGLE', 120, 360, 'B', 0], ['XOR', 440, 160, ''], ['AND', 440, 360, ''], ['LED', 760, 180, 'Sum'], ['LED', 760, 380, 'Carry']], wires: [[0, 2, 0], [1, 2, 1], [0, 3, 0], [1, 3, 1], [2, 4, 0], [3, 5, 0]] },
    srLatch: { name: 'SR latch (NOR)', nodes: [['TOGGLE', 120, 140, 'R', 0], ['TOGGLE', 120, 420, 'S', 1], ['NOR', 440, 140, ''], ['NOR', 440, 420, ''], ['LED', 780, 160, 'Q'], ['LED', 780, 440, 'Q\u0305']], wires: [[0, 2, 0], [1, 3, 1], [2, 3, 0], [3, 2, 1], [2, 4, 0], [3, 5, 0]] },
    oscillator: { name: 'Feedback oscillator', nodes: [['NOT', 300, 200, ''], ['LED', 560, 220, 'Blink'], ['CLOCK', 120, 520, 'CLK', 0, 3], ['LED', 400, 540, 'Tick']], wires: [[0, 0, 0], [0, 1, 0], [2, 3, 0]] },
  };
  function graphFromSpec(spec) {
    const g = newGraph();
    const ns = spec.nodes.map(([type, x, y, label, value, period]) => createNode(g, type, x, y, { label, value, period }));
    for (const [a, b, i] of spec.wires) { const r = addWire(g, ns[a].outputs[0], ns[b].inputs[i]); if (r.error) throw new Error(r.error); }
    return g;
  }
  function loadPreset(key) { checkpoint(); const p = PRESETS[key]; replaceCircuit(graphFromSpec(p), p.name, true); toast(`Loaded ${p.name}. Ctrl+Z restores your previous board.`, 'ok'); }

  /* ============ 09. DOM, SCENE STATE ============ */
  const $ = (s) => document.querySelector(s);
  const svg = $('#board');
  const layers = { wires: $('#wiresLayer'), nodes: $('#nodesLayer'), preview: $('#previewLayer') };
  const ui = { selected: null, armed: null, wiring: null, drag: null, ghost: null, previewEl: null };
  const nodeEls = new Map(), wireEls = new Map();
  const ac = new AbortController();
  const on = (t, e, f, o) => t.addEventListener(e, f, { ...o, signal: ac.signal });
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const snap = (v) => Math.round(v / GRID) * GRID;
  const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.append(e); return e; };

  function toast(msg, kind = '') {
    const t = $('#toast'); t.textContent = msg; t.className = `toast ${kind}`; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3200);
  }
  function svgPoint(e) { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const m = svg.getScreenCTM(); return m ? p.matrixTransform(m.inverse()) : { x: 0, y: 0 }; }

  /* ============ 10. SVG RENDERING ============ */
  function drawBody(type, parent, refs = {}) {
    const def = DEFS[type];
    if (SHAPE[type]) {
      el('path', { class: 'shape', d: SHAPE[type] }, parent);
      if (type === 'XOR') el('path', { class: 'extra', d: 'M-12,0 C4,25 4,55 -12,80' }, parent);
      if (BUBBLE[type]) el('circle', { class: 'bubble', cx: BUBBLE[type], cy: 40, r: 6 }, parent);
      if (type !== 'NOT') el('text', { class: 'gtext', x: 38, y: 44 }, parent).textContent = type;
    } else if (type === 'TOGGLE') {
      el('rect', { class: 'shape', width: def.w, height: def.h, rx: 10 }, parent);
      el('rect', { class: 'track', x: 18, y: 18, width: 64, height: 20, rx: 10 }, parent);
      refs.knob = el('circle', { class: 'knob', cx: 32, cy: 28, r: 8 }, parent);
      refs.val = el('text', { class: 'vtext', x: 50, y: 52 }, parent);
    } else if (type === 'CLOCK') {
      el('rect', { class: 'shape', width: def.w, height: def.h, rx: 10 }, parent);
      el('polyline', { class: 'wave', points: '14,42 14,20 32,20 32,42 50,42 50,20 68,20 68,42 84,42' }, parent);
    } else if (type === 'LED') {
      el('rect', { class: 'shape', width: def.w, height: def.h, rx: 10 }, parent);
      refs.led = el('circle', { class: 'led', cx: 40, cy: 30, r: 15 }, parent);
    }
    return refs;
  }

  function renderNode(n) {
    const def = DEFS[n.type];
    const g = el('g', { class: 'node entering', 'data-node': n.id, transform: `translate(${n.x},${n.y})` }, layers.nodes);
    const refs = { g, pins: new Map() };
    drawBody(n.type, el('g', {}, g), refs);
    refs.label = el('text', { class: 'nlabel', x: def.w / 2, y: def.h + 17, 'text-anchor': 'middle' }, g);
    refs.label.textContent = n.label;
    [...n.inputs, ...n.outputs].forEach((pid) => {
      const pin = circuit.pins.get(pid), [px, py] = (pin.direction === 'input' ? def.ins : def.outs)[pin.index];
      const pg = el('g', { class: 'pin', 'data-pin': pid, transform: `translate(${px},${py})` }, g);
      el('circle', { class: 'hit', r: 13 }, pg); el('circle', { class: 'dot', r: 5.5 }, pg);
      refs.pins.set(pid, pg);
    });
    nodeEls.set(n.id, refs);
  }

  const laneOf = (id) => (parseInt(id.slice(-2), 16) % 3) * 8;
  function wirePath(a, b, lane = 0) {
    const dx = b.x - a.x;
    if (dx >= 48) { const mx = Math.round((a.x + dx / 2) / 4) * 4 + lane; return `M${a.x},${a.y} H${mx} V${b.y} H${b.x}`; }
    const o = a.x + 26 + lane, i = b.x - 26 - lane;
    const my = Math.abs(a.y - b.y) < 56 ? Math.max(a.y, b.y) + 64 + lane : (a.y + b.y) / 2 + lane;
    return `M${a.x},${a.y} H${o} V${my} H${i} V${b.y} H${b.x}`;
  }
  function renderWire(w) {
    const g = el('g', { class: 'wire', 'data-wire': w.id }, layers.wires);
    const d = wirePath(pinPos(circuit, w.fromPin), pinPos(circuit, w.toPin), laneOf(w.id));
    const hit = el('path', { class: 'hit', d }, g), vis = el('path', { class: 'vis', d }, g);
    wireEls.set(w.id, { g, hit, vis, v: undefined, f: false });
  }
  function updateWirePaths(nodeId) {
    const n = circuit.nodes.get(nodeId), pins = new Set([...n.inputs, ...n.outputs]);
    for (const w of circuit.wires.values()) {
      if (!pins.has(w.fromPin) && !pins.has(w.toPin)) continue;
      const d = wirePath(pinPos(circuit, w.fromPin), pinPos(circuit, w.toPin), laneOf(w.id)), r = wireEls.get(w.id);
      r.hit.setAttribute('d', d); r.vis.setAttribute('d', d);
    }
  }
  function rebuildScene() {
    layers.wires.replaceChildren(); layers.nodes.replaceChildren(); nodeEls.clear(); wireEls.clear();
    for (const n of circuit.nodes.values()) renderNode(n);
    for (const w of circuit.wires.values()) renderWire(w);
    $('#emptyHint').hidden = circuit.nodes.size > 0;
  }

  let renderQueued = false;
  function scheduleRender() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(() => { renderQueued = false; renderSignals(); }); }

  function renderSignals() {
    for (const [id, r] of wireEls) {
      const v = sim.wireValues.get(id) | 0;
      if (r.v === v) continue;
      r.g.classList.toggle('hi', !!v);
      if (r.v !== undefined) { r.f = !r.f; r.g.classList.toggle('flashA', r.f); r.g.classList.toggle('flashB', !r.f); }
      r.v = v;
    }
    for (const [id, r] of nodeEls) {
      const n = circuit.nodes.get(id); if (!n) continue;
      for (const [pid, pg] of r.pins) {
        const pin = circuit.pins.get(pid);
        pg.classList.toggle('hi', !!(pin.direction === 'input' ? sim.inVals.get(pid) : sim.outValues.get(pid)));
      }
      let lit = 0;
      if (n.type === 'LED') lit = sim.ledValues.get(id) | 0;
      else if (n.type === 'TOGGLE') { lit = n.value; r.knob.setAttribute('cx', lit ? 68 : 32); r.val.textContent = lit; }
      else if (n.type === 'CLOCK') lit = sim.outValues.get(n.outputs[0]) | 0;
      r.g.classList.toggle('on', !!lit);
      r.g.classList.toggle('selected', ui.selected?.id === id);
    }
    $('#tickNum').textContent = String(sim.tick).padStart(4, '0');
    renderInspector(); drawTiming();
  }

  /* ============ 11. INSPECTOR ============ */
  function row(parent, k, v, cls) { const r = document.createElement('div'); r.className = 'row'; const a = document.createElement('span'); a.className = 'k'; a.textContent = k; const b = document.createElement('span'); b.className = 'v ' + (cls || ''); b.textContent = v; r.append(a, b); parent.append(r); }
  let inspKey = '';
  function renderInspector() {
    const box = $('#inspectorBody'), sel = ui.selected;
    const node = sel && circuit.nodes.get(sel.id);
    const key = node ? `n:${node.id}:${node.label}:${node.period}` : 'none';
    const live = () => {
      if (!node) return;
      box.querySelectorAll('[data-live]').forEach((s) => { const pid = s.dataset.live, pin = circuit.pins.get(pid); const v = (pin.direction === 'input' ? sim.inVals.get(pid) : sim.outValues.get(pid)) | 0; s.textContent = v; s.className = 'v ' + (v ? 'hi' : 'lo'); });
    };
    if (key === inspKey) { live(); if (!node) { const s = box.querySelector('[data-stat]'); if (s) s.textContent = `${circuit.nodes.size} parts, ${circuit.wires.size} wires, tick ${sim.tick}`; } return; }
    inspKey = key; box.replaceChildren();
    if (!node) {
      const c = document.createElement('div'); c.className = 'card';
      const t = document.createElement('div'); t.className = 'ititle'; t.textContent = 'Circuit'; c.append(t);
      row(c, 'Name', circuitName); const s = document.createElement('div'); s.className = 'row'; s.innerHTML = ''; const k = document.createElement('span'); k.className = 'k'; k.textContent = 'Stats'; const v = document.createElement('span'); v.className = 'v'; v.dataset.stat = '1'; v.textContent = `${circuit.nodes.size} parts, ${circuit.wires.size} wires, tick ${sim.tick}`; s.append(k, v); c.append(s);
      const h = document.createElement('div'); h.className = 'card help';
      h.append('Click a part to select it. ', 'Drag to move. ', 'Click a wire to delete it. ', document.createElement('br'));
      [['Del', ' removes a part'], ['Space', ' play / pause'], ['.', ' single step'], ['Esc', ' cancel']].forEach(([a, b]) => { const kb = document.createElement('kbd'); kb.textContent = a; h.append(kb, b, document.createElement('br')); });
      box.append(c, h); return;
    }
    const c = document.createElement('div'); c.className = 'card';
    const t = document.createElement('div'); t.className = 'ititle'; t.textContent = DEFS[node.type].name; c.append(t);
    row(c, 'Id', node.id.slice(0, 13)); row(c, 'Position', `${node.x}, ${node.y}`);
    const lab = document.createElement('input'); lab.className = 'tinput'; lab.value = node.label; lab.placeholder = 'Label'; lab.maxLength = 24; lab.setAttribute('aria-label', 'Label');
    on(lab, 'input', () => { node.label = lab.value; nodeEls.get(node.id).label.textContent = node.label; inspKey = `n:${node.id}:${node.label}:${node.period}`; scheduleAutosave(); });
    c.append(lab); box.append(c);
    const pc = document.createElement('div'); pc.className = 'card';
    node.inputs.forEach((p, i) => { const r = document.createElement('div'); r.className = 'row'; const a = document.createElement('span'); a.className = 'k'; a.textContent = `Input ${i + 1}`; const b = document.createElement('span'); b.dataset.live = p; r.append(a, b); pc.append(r); });
    node.outputs.forEach((p) => { const r = document.createElement('div'); r.className = 'row'; const a = document.createElement('span'); a.className = 'k'; a.textContent = 'Output'; const b = document.createElement('span'); b.dataset.live = p; r.append(a, b); pc.append(r); });
    if (pc.children.length) box.append(pc);
    if (node.type === 'CLOCK') {
      const cc = document.createElement('div'); cc.className = 'card'; const r = document.createElement('div'); r.className = 'row'; const a = document.createElement('span'); a.className = 'k'; a.textContent = 'Half period (ticks)';
      const inp = document.createElement('input'); inp.type = 'number'; inp.min = 1; inp.max = 60; inp.value = node.period; inp.className = 'tinput'; inp.style.width = '70px';
      on(inp, 'change', () => { node.period = clamp(Math.round(inp.value) || 4, 1, 60); inp.value = node.period; inspKey = `n:${node.id}:${node.label}:${node.period}`; scheduleAutosave(); });
      r.append(a, inp); cc.append(r); box.append(cc);
    }
    const del = document.createElement('button'); del.className = 'btn'; del.textContent = 'Delete part'; on(del, 'click', () => deleteNode(node.id)); box.append(del);
    live();
  }

  /* ============ 12. TIMING DIAGRAM ============ */
  function drawTiming() {
    const cv = $('#timing'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const rows = [...circuit.nodes.values()].filter((n) => sim.hist.has(n.id) && n.type !== undefined).slice(0, 7);
    if (!rows.length) { ctx.fillStyle = '#7385ad'; ctx.font = '12px "Space Grotesk",sans-serif'; ctx.fillText('Timing diagram: run the simulation to record inputs, clocks and LEDs.', 10, 22); return; }
    const rh = Math.min(24, (h - 6) / rows.length), left = 72, step = (w - left - 8) / HIST_LEN;
    rows.forEach((n, i) => {
      const arr = sim.hist.get(n.id), y0 = 4 + i * rh, hi = y0 + 4, lo = y0 + rh - 5;
      ctx.fillStyle = '#7385ad'; ctx.font = '11px "JetBrains Mono",monospace'; ctx.fillText((n.label || DEFS[n.type].name).slice(0, 9), 6, y0 + rh / 2 + 4);
      ctx.beginPath(); const off = HIST_LEN - arr.length;
      arr.forEach((v, j) => { const x = left + (off + j) * step, y = v ? hi : lo; if (j === 0) ctx.moveTo(x, y); else { ctx.lineTo(x, ctx._py); ctx.lineTo(x, y); } ctx.lineTo(x + step, y); ctx._py = y; });
      ctx.strokeStyle = '#43f5b4'; ctx.lineWidth = 1.6; ctx.stroke();
    });
  }

  /* ============ 13. WORKSPACE INTERACTION ============ */
  let undoStack = [], redoStack = [];
  const snapshot = () => JSON.stringify(exportCircuit());
  function checkpoint() { undoStack.push(snapshot()); if (undoStack.length > MAX_HISTORY) undoStack.shift(); redoStack = []; syncUndo(); }
  function restore(json) { const r = parseCircuit(JSON.parse(json)); if (!r.error) replaceCircuit(r.graph, r.name, false, true); }
  function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); syncUndo(); }
  function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); syncUndo(); }
  function syncUndo() { $('#btnUndo').disabled = !undoStack.length; $('#btnRedo').disabled = !redoStack.length; }

  function clearTransient() {
    ui.wiring = null; ui.armed = null; ui.previewEl?.remove(); ui.previewEl = null; ui.ghost?.remove(); ui.ghost = null;
    document.querySelectorAll('.part.armed').forEach((p) => p.classList.remove('armed'));
    document.querySelectorAll('.pin.pending').forEach((p) => p.classList.remove('pending'));
    setMode('');
  }
  function replaceCircuit(g, name, resetSim, keepTick) {
    clearTransient(); ui.selected = null; inspKey = '';
    circuit = g; circuitName = name; $('#circuitName').value = name;
    if (!keepTick) { sim.tick = 0; sim.hist.clear(); }
    if (resetSim) { sim.tick = 0; sim.hist.clear(); }
    seedSimulation(circuit, sim);
    rebuildScene(); scheduleRender(); scheduleAutosave();
  }
  function selectNode(id) { ui.selected = id ? { kind: 'node', id } : null; scheduleRender(); }

  function placeNode(type, pt) {
    const def = DEFS[type];
    checkpoint();
    const n = createNode(circuit, type, clamp(snap(pt.x - def.w / 2), 0, BOARD.w - def.w), clamp(snap(pt.y - def.h / 2), 0, BOARD.h - def.h));
    n.outputs.forEach((p) => sim.outValues.set(p, n.type === 'TOGGLE' ? n.value : 0));
    deriveSignals(circuit, sim);
    renderNode(n); $('#emptyHint').hidden = true; selectNode(n.id); scheduleAutosave();
  }

  function deleteNode(nodeId) {        // the one central deletion path
    if (!circuit.nodes.has(nodeId)) return;
    checkpoint();
    const removed = removeNodeFromGraph(circuit, nodeId);
    removed.wireIds.forEach((id) => { wireEls.get(id)?.g.remove(); wireEls.delete(id); });
    nodeEls.get(nodeId)?.g.remove(); nodeEls.delete(nodeId);
    removed.pinIds.forEach((p) => { sim.outValues.delete(p); sim.inVals.delete(p); });
    sim.hist.delete(nodeId); sim.ledValues.delete(nodeId);
    if (ui.selected?.id === nodeId) ui.selected = null;
    if (ui.wiring) { const w = circuit.pins.get(ui.wiring.pin); if (!w) clearTransient(); }
    deriveSignals(circuit, sim); inspKey = '';
    $('#emptyHint').hidden = circuit.nodes.size > 0;
    scheduleRender(); scheduleAutosave();
  }
  function deleteWire(id) {
    if (!circuit.wires.has(id)) return;
    checkpoint(); circuit.wires.delete(id);
    wireEls.get(id)?.g.remove(); wireEls.delete(id);
    deriveSignals(circuit, sim); scheduleRender(); scheduleAutosave();
    toast('Wire removed. Ctrl+Z to undo.');
  }

  function startWire(pinId) {
    const pin = circuit.pins.get(pinId);
    if (pin.direction !== 'output') { toast('Start a wire from an output pin (right side of a part).', 'err'); return; }
    ui.wiring = { pin: pinId };
    nodeEls.get(pin.nodeId).pins.get(pinId).classList.add('pending');
    ui.previewEl = el('path', { class: 'preview', d: '' }, layers.preview);
    setMode('Wiring: click an input pin to finish, or anywhere else to cancel');
  }
  function completeWire(pinId) {
    const r = addWire(circuit, ui.wiring.pin, pinId);
    if (r.error) { toast(r.error, 'err'); clearTransient(); return; }
    // addWire already mutated the graph; undo snapshot must be the state before it
    const wire = r.wire; circuit.wires.delete(wire.id); checkpoint(); circuit.wires.set(wire.id, wire);
    renderWire(wire); deriveSignals(circuit, sim); clearTransient(); scheduleRender(); scheduleAutosave();
  }
  function setMode(t) { $('#modeText').textContent = t || 'Ready'; }

  function armPart(type) {
    clearTransient(); ui.armed = type;
    document.querySelector(`.part[data-type="${type}"]`)?.classList.add('armed');
    const def = DEFS[type]; ui.ghost = el('g', { class: 'ghost' }, layers.preview);
    el('rect', { width: def.w, height: def.h, rx: 8 }, ui.ghost); ui.ghost.setAttribute('transform', 'translate(-999,-999)');
    setMode(`Placing ${def.name}: click the board (Shift keeps placing, Esc cancels)`);
  }

  function onPointerDown(e) {
    if (e.button === 2) return;
    const pt = svgPoint(e), t = e.target;
    const pinEl = t.closest('[data-pin]');
    if (pinEl) {
      e.preventDefault();
      if (ui.armed) clearTransient();
      const id = pinEl.dataset.pin;
      if (ui.wiring) completeWire(id); else startWire(id);
      return;
    }
    const nodeEl = t.closest('[data-node]');
    if (nodeEl && !ui.armed) {
      if (ui.wiring) clearTransient();
      const n = circuit.nodes.get(nodeEl.dataset.node);
      selectNode(n.id);
      ui.drag = { id: n.id, dx: pt.x - n.x, dy: pt.y - n.y, moved: false, start: pt };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    const wireEl = t.closest('[data-wire]');
    if (wireEl && !ui.armed) { if (ui.wiring) clearTransient(); else deleteWire(wireEl.dataset.wire); return; }
    if (ui.armed) { placeNode(ui.armed, pt); if (!e.shiftKey) clearTransient(); return; }
    if (ui.wiring) clearTransient();
    selectNode(null);
  }
  function onPointerMove(e) {
    const pt = svgPoint(e);
    if (ui.drag) {
      const d = ui.drag, n = circuit.nodes.get(d.id), def = DEFS[n.type];
      if (!d.moved && Math.hypot(pt.x - d.start.x, pt.y - d.start.y) < 4) return;
      if (!d.moved) { d.moved = true; checkpoint(); }
      n.x = clamp(snap(pt.x - d.dx), 0, BOARD.w - def.w); n.y = clamp(snap(pt.y - d.dy), 0, BOARD.h - def.h);
      nodeEls.get(n.id).g.setAttribute('transform', `translate(${n.x},${n.y})`); updateWirePaths(n.id);
    }
    if (ui.ghost) { const def = DEFS[ui.armed]; ui.ghost.setAttribute('transform', `translate(${clamp(snap(pt.x - def.w / 2), 0, BOARD.w - def.w)},${clamp(snap(pt.y - def.h / 2), 0, BOARD.h - def.h)})`); }
    if (ui.wiring && ui.previewEl) ui.previewEl.setAttribute('d', wirePath(pinPos(circuit, ui.wiring.pin), pt));
  }
  function onPointerUp() {
    const d = ui.drag; ui.drag = null; if (!d) return;
    const n = circuit.nodes.get(d.id); if (!n) return;
    if (!d.moved && n.type === 'TOGGLE') { setToggle(circuit, sim, n, n.value ? 0 : 1); scheduleRender(); }
    scheduleAutosave(); inspKey = '';
  }
  function onKey(e) {
    const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
    if ((e.ctrlKey || e.metaKey) && !typing) {
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); } else if (k === 'y') { e.preventDefault(); redo(); }
      return;
    }
    if (typing) return;
    if (e.key === 'Escape') { clearTransient(); selectNode(null); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { if (ui.selected) { e.preventDefault(); deleteNode(ui.selected.id); } }
    else if (e.key === ' ') { e.preventDefault(); sim.running ? pauseSimulation() : startSimulation(); }
    else if (e.key === '.') singleStep();
    else if (/^[1-9]$/.test(e.key)) armPart(ORDER[+e.key - 1]);
  }

  /* ============ 14. CONTROLS ============ */
  function syncSimUI() {
    $('#btnPlay').textContent = sim.running ? 'Pause' : 'Play';
    $('#btnPlay').dataset.state = sim.running ? 'run' : 'idle';
    $('#btnStep').disabled = sim.running;
    const p = $('#simState'); p.textContent = sim.running ? 'Running' : 'Paused'; p.classList.toggle('run', sim.running);
    $('#speedVal').textContent = `${sim.speed}/s`;
  }
  function buildPalette() {
    const list = $('#paletteList');
    ORDER.forEach((type, i) => {
      const b = document.createElement('button'); b.className = 'part'; b.type = 'button'; b.dataset.type = type; b.title = `${DEFS[type].name} (${i + 1})`;
      const s = el('svg', { viewBox: '-14 -4 128 88' }); drawBody(type, s);
      const l = document.createElement('span'); l.textContent = DEFS[type].name;
      b.append(s, l); on(b, 'click', () => (ui.armed === type ? clearTransient() : armPart(type))); list.append(b);
    });
  }
  function downloadJson() {
    const blob = new Blob([JSON.stringify(exportCircuit(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${circuitName.replace(/[^\w-]+/g, '_') || 'circuit'}.gatecraft.json`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 500);
  }
  async function importFile(file) {
    try {
      const r = parseCircuit(JSON.parse(await file.text()));
      if (r.error) { toast(`Import failed: ${r.error} Your board is unchanged.`, 'err'); return; }
      checkpoint(); replaceCircuit(r.graph, r.name, true); toast(`Imported ${r.name}.`, 'ok');
    } catch { toast('Import failed: that file is not valid JSON. Your board is unchanged.', 'err'); }
  }
  function bind() {
    on(svg, 'pointerdown', onPointerDown); on(svg, 'pointermove', onPointerMove); on(svg, 'pointerup', onPointerUp); on(svg, 'pointercancel', onPointerUp);
    on(svg, 'contextmenu', (e) => { const n = e.target.closest('[data-node]'); if (n) { e.preventDefault(); deleteNode(n.dataset.node); } });
    on(document, 'keydown', onKey);
    on($('#btnPlay'), 'click', () => (sim.running ? pauseSimulation() : startSimulation()));
    on($('#btnStep'), 'click', singleStep);
    on($('#speed'), 'input', (e) => setTickSpeed(+e.target.value));
    on($('#btnUndo'), 'click', undo); on($('#btnRedo'), 'click', redo);
    on($('#btnExport'), 'click', downloadJson);
    on($('#btnImport'), 'click', () => $('#fileInput').click());
    on($('#fileInput'), 'change', (e) => { const f = e.target.files[0]; if (f) importFile(f); e.target.value = ''; });
    document.querySelectorAll('[data-preset]').forEach((b) => on(b, 'click', () => loadPreset(b.dataset.preset)));
    on($('#circuitName'), 'input', (e) => { circuitName = e.target.value; scheduleAutosave(); });
    on(window, 'resize', () => scheduleRender());
    on(window, 'beforeunload', destroyApp);
  }

  /* ============ 15. SELF TEST (truth tables, SR latch, feedback) ============ */
  function selfTest() {
    let pass = 0, total = 0;
    const t = (ok, msg) => { total++; if (ok) pass++; else console.error('Self-test failed:', msg); };
    const tt = { AND: [0, 0, 0, 1], OR: [0, 1, 1, 1], XOR: [0, 1, 1, 0], NAND: [1, 1, 1, 0], NOR: [1, 0, 0, 0] };
    for (const type in tt) for (let i = 0; i < 4; i++) t(evaluateGate(type, [i >> 1, i & 1]) === tt[type][i], `${type} ${i}`);
    t(evaluateGate('NOT', [0]) === 1 && evaluateGate('NOT', [1]) === 0, 'NOT');
    const g = graphFromSpec(PRESETS.srLatch), s = newSim(), by = (l) => [...g.nodes.values()].find((n) => n.label === l);
    seedSimulation(g, s); const S = by('S'), R = by('R'), Q = by('Q'), Qb = by('Q\u0305');
    const run = (n) => { for (let i = 0; i < n; i++) stepSimulation(g, s); };
    run(2); t(s.ledValues.get(Q.id) === 1 && s.ledValues.get(Qb.id) === 0, 'latch set');
    setToggle(g, s, S, 0); run(4); t(s.ledValues.get(Q.id) === 1 && s.ledValues.get(Qb.id) === 0, 'latch holds after S=0');
    setToggle(g, s, R, 1); run(3); t(s.ledValues.get(Q.id) === 0 && s.ledValues.get(Qb.id) === 1, 'latch reset');
    setToggle(g, s, R, 0); run(4); t(s.ledValues.get(Q.id) === 0 && s.ledValues.get(Qb.id) === 1, 'latch holds after R=0');
    const g2 = graphFromSpec(PRESETS.oscillator), s2 = newSim(); seedSimulation(g2, s2);
    const seq = []; for (let i = 0; i < 4; i++) { stepSimulation(g2, s2); seq.push(s2.outValues.get([...g2.nodes.values()][0].outputs[0])); }
    t(seq.join('') === '1010', `NOT feedback alternates (${seq})`);
    let ok = true; try { for (let i = 0; i < 5000; i++) stepSimulation(g2, s2); } catch { ok = false; } t(ok, '5000 ticks, no stack overflow');
    const re = parseCircuit(JSON.parse(JSON.stringify(exportCircuit(g, 'x')))); t(!re.error && re.graph.wires.size === g.wires.size, 'export then import round trip');
    t(!!parseCircuit({ format: 'nope' }).error, 'invalid file rejected');
    const out = $('#selfTest'); out.textContent = `Engine self-test ${pass}/${total} ${pass === total ? '\u2713' : '\u2717'}`; out.className = pass === total ? 'ok' : 'bad';
  }

  /* ============ 16. INIT / CLEANUP ============ */
  function initApp() {
    buildPalette(); bind(); syncUndo(); syncSimUI(); setMode('');
    if (!restoreAutosave()) { replaceCircuit(graphFromSpec(PRESETS.halfAdder), PRESETS.halfAdder.name, true); }
    selfTest(); startSimulation(); scheduleRender();
  }
  function destroyApp() { clearInterval(sim.timer); sim.timer = null; clearTimeout(saveTimer); ac.abort(); }
  window.GateCraft = { get circuit() { return circuit; }, sim, stepSimulation: () => stepSimulation(circuit, sim), evaluateGate, exportCircuit, parseCircuit, selfTest, destroyApp };
  initApp();
})();
