/* Motion graphics: keyframed layers, presets, live preview from the render engine (what you see is what renders). */
'use strict';
(() => {
const PROPS = [['x', 'X', 1], ['y', 'Y', 1], ['scale', 'Scale', 0.01], ['rotation', 'Rotation°', 1], ['opacity', 'Opacity', 0.01], ['reveal', 'Reveal (wipe)', 0.01], ['flip_y', '3D turn°', 1], ['flip_x', '3D tilt°', 1]];
const EASES = ['ease', 'linear', 'in', 'out', 'back', 'bounce', 'elastic'];
const SIZES = [{ value: '1920x1080', label: '1080p landscape' }, { value: '1280x720', label: '720p' }, { value: '1080x1920', label: 'Vertical 9:16' }, { value: '1080x1080', label: 'Square' }];
const isKeys = (v) => Array.isArray(v) && Array.isArray(v[0]);
const EASE = { linear: (u) => u, in: (u) => u ** 3, out: (u) => 1 - (1 - u) ** 3, ease: (u) => u * u * (3 - 2 * u), back: (u) => 1 + 2.70158 * (u - 1) ** 3 + 1.70158 * (u - 1) ** 2,
  bounce: (u) => 1 - Math.abs(Math.cos(u * Math.PI * 2.5)) * (1 - u) ** 2, elastic: (u) => (u >= 1 ? 1 : 1 - Math.cos(u * Math.PI * 4.5) * Math.exp(-6 * u)) };
function valueAt(v, t, ease = 'ease') {
  if (!isKeys(v)) return v;
  if (t <= v[0][0]) return v[0][1];
  for (let i = 0; i < v.length - 1; i++) { const a = v[i], b = v[i + 1]; if (t >= a[0] && t <= b[0]) { const u = (t - a[0]) / Math.max(1e-6, b[0] - a[0]); return a[1] + (b[1] - a[1]) * (EASE[b[2] || ease] || EASE.ease)(u); } }
  return v[v.length - 1][1];
}
const DEF = { x: null, y: null, scale: 1, rotation: 0, opacity: 1, reveal: null, flip_y: 0, flip_x: 0 };

const TEMPLATES = {
  'Title reveal': (W, H) => ({ duration: 5, background: ['#0b1020', '#1b2a6b'], layers: [
    { type: 'ellipse', name: 'Sun', w: H * 0.4, h: H * 0.4, color: '#ff7a1a', x: W * 0.73, y: [[0, H * 1.25], [1.2, H * 0.38, 'back']] },
    { type: 'text', name: 'Title', text: 'CORE BOLT', size: H * 0.13, color: '#ffffff', x: W * 0.4, y: H * 0.48, opacity: [[0.4, 0], [1.1, 1]], scale: [[0.4, 0.7], [1.2, 1, 'back']] },
    { type: 'rect', name: 'Line', w: W * 0.3, h: 10, color: '#ff7a1a', x: W * 0.4, y: H * 0.6, reveal: [[1, 0], [1.8, 1, 'out']] },
    { type: 'text', name: 'Subtitle', text: 'Precision you can see', size: H * 0.045, bold: false, color: '#c9d3ff', x: W * 0.4, y: H * 0.68, opacity: [[1.6, 0], [2.3, 1]] }] }),
  'Lower third': (W, H) => ({ duration: 6, background: '#202833', layers: [
    { type: 'rect', name: 'Bar', w: W * 0.36, h: H * 0.11, radius: 10, color: '#ff7a1a', x: [[0.2, -W * 0.2], [0.9, W * 0.22, 'out'], [5, W * 0.22], [5.6, -W * 0.2, 'in']], y: H * 0.8 },
    { type: 'text', name: 'Name', text: 'Alex Morgan', size: H * 0.05, color: '#1a0d02', x: [[0.35, -W * 0.2], [1.05, W * 0.22, 'out'], [5, W * 0.22], [5.6, -W * 0.2, 'in']], y: H * 0.785 },
    { type: 'text', name: 'Role', text: 'Creative Director', size: H * 0.032, bold: false, color: '#ffffff', x: W * 0.2, y: H * 0.88, opacity: [[0.9, 0], [1.4, 1], [4.8, 1], [5.2, 0]] }] }),
  'Logo sting': (W, H) => ({ duration: 4, background: '#0e0e10', layers: [
    { type: 'star', name: 'Burst', w: H * 0.5, h: H * 0.5, color: '#ff7a1a', x: W / 2, y: H / 2, rotation: [[0, -90], [1.5, 0, 'out']], scale: [[0, 0], [0.9, 1.1, 'back'], [1.4, 1]], opacity: [[3.3, 1], [3.9, 0]] },
    { type: 'text', name: 'Word', text: 'STUDIO', size: H * 0.12, color: '#ffffff', x: W / 2, y: H / 2, scale: [[0.8, 0], [1.4, 1, 'elastic']], opacity: [[3.3, 1], [3.9, 0]] }] }),
  'Social countdown': (W, H) => ({ duration: 3, background: ['#ff7a1a', '#ff3d6c'], layers: [3, 2, 1].map((n, i) => ({ type: 'text', name: String(n), text: String(n), size: H * 0.45, color: '#ffffff', x: W / 2, y: H / 2,
    start: i, end: i + 1, scale: [[i, 1.6], [i + 0.35, 1, 'back']], opacity: [[i, 0], [i + 0.15, 1], [i + 0.8, 1], [i + 1, 0]] })) }),
};

const M = {
  spec: null, sel: 0, t: 0, playing: false, name: 'Untitled motion', undoS: [], redoS: [], boxes: [],

  mount(el) {
    this.el = el;
    const tpl = h('select', { onchange: (e) => { if (e.target.value) this.template(e.target.value); e.target.value = ''; } }, h('option', { value: '' }, 'Templates…'), Object.keys(TEMPLATES).map((k) => h('option', { value: k }, k)));
    const add = h('select', { onchange: (e) => { if (e.target.value) this.addLayer(e.target.value); e.target.value = ''; } }, h('option', { value: '' }, '＋ Layer…'), ['text', 'rect', 'ellipse', 'star', 'triangle', 'line', 'image'].map((k) => h('option', { value: k }, k)));
    const pre = h('select', { title: 'Animate the selected layer from the playhead', onchange: (e) => { if (e.target.value) this.preset(e.target.value); e.target.value = ''; } }, h('option', { value: '' }, 'Animate…'),
      ['Fly in from left', 'Fly in from right', 'Fly in from top', 'Rise up', 'Pop in', 'Bounce in', 'Fade in', 'Fade out', 'Spin in', 'Wipe on', 'Pulse', 'Zoom out away', '3D flip', 'Card turn in', 'Arc across'].map((k) => h('option', { value: k }, k)));
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, 'Motion'), UI.btn('New', () => this.reset()), UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['dpmotion'], 'Open motion'); if (p) Studio.open(p, 'motion'); }), tpl,
      UI.btn('Save', () => this.save(), 'Save editable motion (.dpmotion)'), UI.btn('Export', () => this.export(), 'Render MP4, GIF or a still', 'primary'), UI.sep(), add, pre,
      UI.btn('⧉', () => this.dup(), 'Duplicate layer'), UI.btn('🗑', () => this.del(), 'Delete layer'), UI.btn('↶', () => this.undo()), UI.btn('↷', () => this.redo()), h('div', { class: 'grow' }),
      this.sizeSel = h('select', { onchange: (e) => { this.push(); const [w, hh] = e.target.value.split('x').map(Number); this.spec.width = w; this.spec.height = hh; this.refresh(); } }, SIZES.map((s) => h('option', { value: s.value }, s.label))),
      UI.btn('Send to Video', () => this.sendToVideo(), 'Render and put it on the video timeline')));
    this.img = h('img', { alt: 'Motion preview', style: { position: 'absolute', inset: 0, width: '100%', height: '100%' } });
    this.hbox = h('div', { style: { position: 'absolute', inset: 0 } });
    this.frame = h('div', { class: 'frame' }, this.img, this.hbox);
    this.screen = h('div', { class: 'screen' }, this.frame);
    this.side = h('div', { class: 'side' });
    this.tc = h('span', { class: 'timecode' }); this.playBtn = UI.btn('▶', () => this.toggle(), 'Play (Space)');
    this.durIn = h('input', { type: 'number', step: 0.5, min: 0.5, style: { width: '60px' }, onchange: (e) => { this.push(); this.spec.duration = Math.max(0.5, +e.target.value); this.refresh(); } });
    this.tlBody = h('div', { class: 'tl-body' });
    el.append(h('div', { class: 'work' }, h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 } }, this.screen,
      h('div', { class: 'timeline' }, h('div', { class: 'tl-head' }, UI.btn('⏮', () => this.seek(0)), this.playBtn, this.tc, h('span', { class: 'hint' }, 'Length s'), this.durIn, h('div', { class: 'grow' }), h('span', { class: 'hint' }, '◆ = keyframe. Drag a layer on the picture to move it; when it is animated that sets a keyframe at the playhead.')), this.tlBody)), this.side));
    this.frame.addEventListener('pointerdown', (e) => this.down(e));
    new ResizeObserver(() => this.layout()).observe(this.screen);
    this.reset(true); this.template('Title reveal', true);
  },
  reset(silent) { if (!silent) this.push(); this.spec = { width: 1920, height: 1080, fps: 30, duration: 5, background: '#101418', layers: [] }; this.sel = -1; this.t = 0; this.name = 'Untitled motion'; this.refresh(); },
  template(k, silent) {
    if (!silent) this.push(); const W = this.spec.width, H = this.spec.height, t = TEMPLATES[k](W, H);
    this.spec = { width: W, height: H, fps: 30, ...t, layers: t.layers.map((l) => ({ id: uid(), start: 0, end: t.duration, ...l })) };
    this.sel = 1 % this.spec.layers.length; this.t = Math.min(2, t.duration); this.name = k; this.refresh();
  },
  push() { this.undoS.push(JSON.stringify(this.spec)); if (this.undoS.length > 80) this.undoS.shift(); this.redoS = []; },
  undo() { if (!this.undoS.length) return; this.redoS.push(JSON.stringify(this.spec)); this.spec = JSON.parse(this.undoS.pop()); this.refresh(); },
  redo() { if (!this.redoS.length) return; this.undoS.push(JSON.stringify(this.spec)); this.spec = JSON.parse(this.redoS.pop()); this.refresh(); },
  refresh() { this.sizeSel.value = `${this.spec.width}x${this.spec.height}`; this.durIn.value = this.spec.duration; this.sel = Math.min(this.sel, this.spec.layers.length - 1); this.layout(); this.drawTL(); this.panel(); },
  get L() { return this.spec.layers[this.sel]; },
  clean() { const s = deep(this.spec); s.layers = s.layers.map(({ id, name, ...l }) => l); return s; },

  // ------------------------------------------------------------ preview
  layout() { const r = this.screen.getBoundingClientRect(); if (!r.width) return; const k = Math.min((r.width - 20) / this.spec.width, (r.height - 20) / this.spec.height); this.k = k;
    this.frame.style.width = this.spec.width * k + 'px'; this.frame.style.height = this.spec.height * k + 'px'; this.preview(); },
  preview() {   // newest request wins; frames come from the same engine that renders the video
    const id = (this._req = (this._req || 0) + 1);
    const w = Math.min(1280, Math.max(320, Math.round((this.spec.width * (this.k || 0.4)) * (window.devicePixelRatio || 1))));
    this.tc.textContent = `${fmtTime(this.t)} / ${fmtTime(this.spec.duration)}`;
    return Studio.api('motion_preview', this.clean(), this.t, this.playing ? Math.min(w, 640) : w).then((r) => {
      if (id !== this._req || !r) return;
      this.img.src = r.img; this.boxes = r.boxes; this.drawBoxes();
    }).catch((e) => { if (id === this._req) Studio.toast(String(e.message || e), true); });
  },
  drawBoxes() {
    this.hbox.innerHTML = ''; const k = this.k || 0.4;
    const L0 = this.L, pts = this.pathDraft || (L0 && L0.path);
    if (pts && pts.length) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%');
      svg.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:visible';
      svg.innerHTML = `<polyline points="${pts.map(([x, y]) => `${x * k},${y * k}`).join(' ')}" fill="none" stroke="#ff7a1a" stroke-width="2" stroke-dasharray="6 4"/>` +
        pts.map(([x, y]) => `<circle cx="${x * k}" cy="${y * k}" r="5" fill="#fff" stroke="#ff7a1a" stroke-width="2"/>`).join('');
      this.hbox.append(svg);
    }
    this.tc.textContent = `${fmtTime(this.t)} / ${fmtTime(this.spec.duration)}`;
    for (const b of this.boxes) {
      const on = b.i === this.sel;
      this.hbox.append(h('div', { class: 'handlebox', 'data-i': b.i, style: { left: b.x * k + 'px', top: b.y * k + 'px', width: b.w * k + 'px', height: b.h * k + 'px', borderColor: on ? 'var(--accent)' : 'transparent', borderStyle: on ? 'solid' : 'dashed' },
        onmouseenter: (e) => { if (!on) e.target.style.borderColor = 'rgba(90,169,255,.7)'; }, onmouseleave: (e) => { if (!on) e.target.style.borderColor = 'transparent'; } }));
    }
    if (this.ph) this.ph.style.left = 70 + this.t * this.pps + 'px';
  },
  toggle() { this.playing ? (this.playing = false, this.playBtn.textContent = '▶', this.preview()) : this.play(); },
  async play() {
    this.playing = true; this.playBtn.textContent = '❚❚'; if (this.t >= this.spec.duration - 0.05) this.t = 0;
    let last = performance.now();
    while (this.playing) {
      await this.preview(); const now = performance.now(); this.t += (now - last) / 1000; last = now;
      if (this.t >= this.spec.duration) { this.t = this.spec.duration; this.playing = false; this.playBtn.textContent = '▶'; this.preview(); }
      if (this.ph) this.ph.style.left = 70 + this.t * this.pps + 'px';
    }
  },
  seek(t) { this.t = clamp(+t.toFixed(3), 0, this.spec.duration); this.preview(); this.panel(); if (this.ph) this.ph.style.left = 70 + this.t * this.pps + 'px'; },
  resize() { this.layout(); },

  // ------------------------------------------------------------ editing values (keyframe aware)
  get(L, p) { const v = L[p]; const d = p === 'x' ? this.spec.width / 2 : p === 'y' ? this.spec.height / 2 : DEF[p]; return v == null ? d : valueAt(v, this.t - (L.relative ? L.start || 0 : 0), L.ease); },
  setVal(L, p, val, forceKey = false) {
    const t = +this.t.toFixed(3);
    if (isKeys(L[p]) || forceKey) {
      let keys = isKeys(L[p]) ? L[p] : [[0, this.get(L, p)]];
      const k = keys.find((x) => Math.abs(x[0] - t) < 0.02);
      if (k) k[1] = val; else { keys.push([t, val]); keys.sort((a, b) => a[0] - b[0]); }
      if (!isKeys(L[p]) && t === 0) keys = [[0, val]];
      L[p] = keys;
    } else L[p] = val;
  },
  down(e) {
    if (this.pathDraft) { const r = this.frame.getBoundingClientRect(), k = this.k || 0.4; this.pathDraft.push([Math.round((e.clientX - r.left) / k), Math.round((e.clientY - r.top) / k)]); this.drawBoxes(); return; }
    const hb = e.target.closest('[data-i]'); if (!hb) { this.sel = -1; this.drawBoxes(); this.panel(); this.drawTL(); return; }
    const i = +hb.dataset.i; this.sel = i; const L = this.L; this.drawBoxes(); this.panel(); this.drawTL();
    const x0 = e.clientX, y0 = e.clientY, ox = this.get(L, 'x'), oy = this.get(L, 'y'); let pushed = false;
    const mv = (ev) => { if (!pushed) { this.push(); pushed = true; } const k = this.k || 0.4; this.setVal(L, 'x', Math.round(ox + (ev.clientX - x0) / k)); this.setVal(L, 'y', Math.round(oy + (ev.clientY - y0) / k)); this.preview(); };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (pushed) { this.drawTL(); this.panel(); } };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  },
  async addLayer(type) {
    this.push(); const W = this.spec.width, H = this.spec.height;
    const L = { id: uid(), type, name: type, x: W / 2, y: H / 2, start: 0, end: this.spec.duration, color: type === 'text' ? '#ffffff' : '#ff7a1a' };
    if (type === 'text') Object.assign(L, { text: 'New text', size: Math.round(H / 10), bold: true, font: 'Segoe UI' });
    else if (type === 'image') { const p = await Studio.pickFromShelf(['image'], 'Choose an image layer'); if (!p) { this.undoS.pop(); return; } Object.assign(L, { src: p, name: baseName(p), w: Math.round(W / 4) }); }
    else Object.assign(L, { w: type === 'line' ? W / 3 : H / 4, h: type === 'line' ? 8 : H / 4 });
    this.spec.layers.push(L); this.sel = this.spec.layers.length - 1; this.refresh();
  },
  async accept(path, kind) {
    if (kind === 'audio') { this.push(); this.spec.audio = path; this.panel(); return Studio.toast('Soundtrack set'); }
    if (kind !== 'image') return Studio.toast('Motion takes images (and audio as a soundtrack)');
    this.push(); this.spec.layers.push({ id: uid(), type: 'image', name: baseName(path), src: path, w: Math.round(this.spec.width / 3), x: this.spec.width / 2, y: this.spec.height / 2, start: 0, end: this.spec.duration });
    this.sel = this.spec.layers.length - 1; this.refresh();
  },
  dup() { if (!this.L) return; this.push(); const c = deep(this.L); c.id = uid(); c.name += ' copy'; this.spec.layers.splice(this.sel + 1, 0, c); this.sel++; this.refresh(); },
  del() { if (!this.L) return; this.push(); this.spec.layers.splice(this.sel, 1); this.sel = Math.min(this.sel, this.spec.layers.length - 1); this.refresh(); },
  startPath() { if (!this.L) return Studio.toast('Select a layer first'); this.pathDraft = []; this.drawBoxes(); Studio.toast('Click points on the picture for the path, then press Enter (Esc cancels)'); },
  finishPath(keep) {
    const pts = this.pathDraft; this.pathDraft = null;
    if (keep && pts && pts.length >= 2) { this.push(); const L = this.L; L.path = pts; if (L.start == null) L.start = 0; if (L.end == null) L.end = this.spec.duration; }
    this.refresh(); this.preview();
  },
  key(e) { if (this.pathDraft && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); return this.finishPath(e.key === 'Enter'); }
    if (e.key === ' ') { e.preventDefault(); this.toggle(); } else if (e.key === 'Delete') this.del(); else if (e.key === 'ArrowRight') this.seek(this.t + (e.shiftKey ? 0.5 : 1 / 30)); else if (e.key === 'ArrowLeft') this.seek(this.t - (e.shiftKey ? 0.5 : 1 / 30)); },
  preset(name) {
    const L = this.L; if (!L) return Studio.toast('Select a layer first'); this.push();
    const t = +this.t.toFixed(2), W = this.spec.width, H = this.spec.height, x = this.get(L, 'x'), y = this.get(L, 'y');
    const P = {
      'Fly in from left': () => (L.x = [[t, -W * 0.25], [t + 0.8, x, 'out']]), 'Fly in from right': () => (L.x = [[t, W * 1.25], [t + 0.8, x, 'out']]),
      'Fly in from top': () => (L.y = [[t, -H * 0.3], [t + 0.8, y, 'out']]), 'Rise up': () => { L.y = [[t, y + H * 0.08], [t + 0.7, y, 'out']]; L.opacity = [[t, 0], [t + 0.5, 1]]; },
      'Pop in': () => (L.scale = [[t, 0], [t + 0.5, 1, 'back']]), 'Bounce in': () => (L.scale = [[t, 0], [t + 0.9, 1, 'bounce']]),
      'Fade in': () => (L.opacity = [[t, 0], [t + 0.6, 1]]), 'Fade out': () => (L.opacity = [[Math.max(0, t - 0.6), 1], [t, 0]]),
      'Spin in': () => { L.rotation = [[t, -180], [t + 0.9, 0, 'out']]; L.scale = [[t, 0], [t + 0.9, 1, 'out']]; },
      'Wipe on': () => (L.reveal = [[t, 0], [t + 0.8, 1, 'out']]), 'Pulse': () => (L.scale = [[t, 1], [t + 0.3, 1.12], [t + 0.6, 1], [t + 0.9, 1.12], [t + 1.2, 1]]),
      'Zoom out away': () => { L.scale = [[t, 1], [t + 0.6, 0, 'in']]; },
      '3D flip': () => (L.flip_y = [[t, 0], [t + 1, 360, 'ease']]),
      'Card turn in': () => { L.flip_y = [[t, 90], [t + 0.7, 0, 'out']]; },
      'Arc across': () => { L.path = [[-W * 0.1, H * 0.8], [W * 0.5, H * 0.15], [W * 1.1, H * 0.8]]; L.start = t; L.end = Math.min(this.spec.duration, t + 2); },
    };
    P[name](); this.refresh(); this.preview(); Studio.toast(`${name} added at ${t}s`);
  },

  // ------------------------------------------------------------ timeline
  pps: 120,
  drawTL() {
    const body = this.tlBody; body.innerHTML = ''; const D = this.spec.duration; this.pps = Math.max(40, ((body.clientWidth || 800) - 100) / D);
    const inner = h('div', { class: 'tl-inner', style: { width: D * this.pps + 90 + 'px' } });
    const ruler = h('div', { class: 'ruler', onpointerdown: (e) => { const r = ruler.getBoundingClientRect(); const go = (ev) => this.seek((ev.clientX - r.left) / this.pps); go(e);
      const mv = (ev) => go(ev), up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); } });
    for (let s = 0; s <= D; s += D > 12 ? 2 : D > 5 ? 1 : 0.5) ruler.append(h('span', { style: { left: s * this.pps + 'px' } }, s + 's'));
    inner.append(ruler);
    [...this.spec.layers].map((L, i) => [L, i]).reverse().forEach(([L, i]) => {
      const lane = h('div', { class: 'track-lane' });
      const bar = h('div', { class: 'block' + (i === this.sel ? ' on' : ''), style: { left: (L.start || 0) * this.pps + 'px', width: Math.max(6, ((L.end ?? D) - (L.start || 0)) * this.pps - 2) + 'px', background: 'rgba(90,169,255,.18)', borderColor: 'rgba(90,169,255,.5)' } },
        h('div', { class: 'h l' }), h('div', { class: 'h r' }));
      bar.onpointerdown = (e) => { e.stopPropagation(); this.sel = i; const edge = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'm'; const x0 = e.clientX, s0 = L.start || 0, e0 = L.end ?? D; let pushed = false;
        const mv = (ev) => { const dt = (ev.clientX - x0) / this.pps; if (Math.abs(ev.clientX - x0) < 3) return; if (!pushed) { this.push(); pushed = true; }
          if (edge === 'l') L.start = clamp(+(s0 + dt).toFixed(2), 0, e0 - 0.1); else if (edge === 'r') L.end = clamp(+(e0 + dt).toFixed(2), s0 + 0.1, D); else { const len = e0 - s0; L.start = clamp(+(s0 + dt).toFixed(2), 0, D - len); L.end = +(L.start + len).toFixed(2); }
          bar.style.left = L.start * this.pps + 'px'; bar.style.width = (L.end - L.start) * this.pps - 2 + 'px'; };
        const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); this.drawTL(); this.panel(); this.preview(); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); };
      lane.append(bar);
      const times = new Set(); for (const [p] of PROPS) if (isKeys(L[p])) L[p].forEach((k) => times.add(k[0]));
      for (const kt of times) lane.append(h('div', { class: 'kf' + (Math.abs(kt - this.t) < 0.02 && i === this.sel ? ' on' : ''), title: kt + 's', style: { left: kt * this.pps + 'px' }, onpointerdown: (e) => { e.stopPropagation(); this.sel = i; this.seek(kt); this.drawTL(); } }));
      inner.append(h('div', { class: 'track', style: { height: '30px' } }, h('div', { class: 'track-name', style: { cursor: 'pointer', color: i === this.sel ? 'var(--text)' : '' }, onclick: () => { this.sel = i; this.refresh(); } }, (L.hidden ? '◌ ' : '') + (L.name || L.type)), lane));
    });
    this.ph = h('div', { class: 'playhead', style: { left: 70 + this.t * this.pps + 'px' } }); inner.append(this.ph); body.append(inner);
  },

  // ------------------------------------------------------------ inspector
  panel() {
    const s = this.side; if (!s) return; s.innerHTML = ''; const L = this.L;
    const set = (k, num = false) => (v) => { if (this._pf !== this.sel + k) { this.push(); this._pf = this.sel + k; } L[k] = num ? Number(v) : v; this.preview(); };
    if (!L) {
      const bg = this.spec.background, grad = Array.isArray(bg);
      s.append(h('h4', {}, 'Scene'), UI.color('Background', grad ? bg[0] : (typeof bg === 'string' && bg.startsWith('#') ? bg : '#101418'), (v) => { this.spec.background = grad ? [v, bg[1]] : v; this.preview(); }),
        h('div', { class: 'row' }, h('label', {}, 'Gradient'), h('input', { type: 'color', value: grad ? bg[1] : '#000000', oninput: (e) => { this.spec.background = [grad ? this.spec.background[0] : (typeof this.spec.background === 'string' ? this.spec.background : '#101418'), e.target.value]; this.preview(); } }), UI.btn('none', () => { this.spec.background = grad ? bg[0] : bg; this.preview(); this.panel(); })),
        h('div', { class: 'row' }, UI.btn('Background image…', async () => { const p = await Studio.pickFromShelf(['image']); if (p) { this.push(); this.spec.background = p; this.preview(); } })),
        h('div', { class: 'row' }, h('label', {}, 'Soundtrack'), h('span', { class: 'hint' }, this.spec.audio ? baseName(this.spec.audio) : 'none'), UI.btn('Choose…', async () => { const p = await Studio.pickFromShelf(['audio']); if (p) { this.spec.audio = p; this.panel(); } }), this.spec.audio ? UI.btn('✕', () => { delete this.spec.audio; this.panel(); }) : ''),
        h('div', { class: 'hint' }, 'Click a layer on the picture or in the timeline to edit it.'));
      return;
    }
    s.append(h('h4', {}, 'Layer'), h('div', { class: 'row' }, h('input', { value: L.name || L.type, oninput: (e) => { L.name = e.target.value; }, onchange: () => this.drawTL(), 'aria-label': 'Layer name' }), UI.btn(L.hidden ? 'Show' : 'Hide', () => { this.push(); L.hidden = !L.hidden; this.refresh(); this.preview(); })));
    if (L.type === 'text') s.append(UI.text('Text', L.text, set('text'), true), UI.select('Font', L.font || 'Segoe UI', FONTS, set('font')), UI.range('Size', 8, 600, 1, L.size, set('size', true)),
      h('div', { class: 'row' }, UI.btn('Bold', () => { set('bold')(!L.bold); this.panel(); }, 'Bold', L.bold ? 'on' : ''), UI.btn('Shadow', () => { set('shadow')(!L.shadow); this.panel(); }, 'Shadow', L.shadow ? 'on' : '')));
    if (L.type === 'image') s.append(h('div', { class: 'hint' }, baseName(L.src)), UI.range('Width px', 10, this.spec.width * 2, 1, L.w || 400, set('w', true)));
    if (!['text', 'image'].includes(L.type)) s.append(h('div', { class: 'grid2' }, UI.num('Width', L.w, set('w', true)), UI.num('Height', L.h, set('h', true))), L.type === 'rect' ? UI.range('Corner radius', 0, 300, 1, L.radius || 0, set('radius', true)) : '');
    if (L.type !== 'image') s.append(UI.color('Colour', Array.isArray(L.color) ? L.color[0][1] : L.color || '#ffffff', set('color')));
    s.append(h('div', { class: 'grid2' }, UI.num('Starts s', L.start || 0, (v) => { set('start', true)(v); this.drawTL(); }, 0.1), UI.num('Ends s', L.end ?? this.spec.duration, (v) => { set('end', true)(v); this.drawTL(); }, 0.1)), UI.select('Easing', L.ease || 'ease', EASES, set('ease')));
    s.append(h('h4', {}, `Animation at ${this.t.toFixed(2)}s`));
    for (const [p, label, step] of PROPS) {
      const animated = isKeys(L[p]); const v = this.get(L, p) ?? (p === 'reveal' ? 1 : 0);
      s.append(h('div', { class: 'row' }, h('label', {}, label), h('input', { type: 'number', step, value: Math.round(v * 100) / 100, style: { width: '76px' }, onchange: (e) => { this.push(); this.setVal(L, p, Number(e.target.value)); this.preview(); this.drawTL(); } }),
        h('button', { class: animated ? 'on' : '', title: 'Set a keyframe here', onclick: () => { this.push(); this.setVal(L, p, v, true); this.drawTL(); this.panel(); } }, '◆'),
        animated ? h('button', { title: 'Remove the keyframe at the playhead', onclick: () => { this.push(); L[p] = L[p].filter((k) => Math.abs(k[0] - this.t) >= 0.02); if (L[p].length < 2) L[p] = L[p].length ? L[p][0][1] : DEF[p]; if (L[p] == null) delete L[p]; this.refresh(); this.preview(); } }, '−') : '',
        animated ? h('button', { title: 'Stop animating (keep the current value)', onclick: () => { this.push(); L[p] = v; this.refresh(); this.preview(); } }, '✕') : ''));
    }
    s.append(h('h4', {}, 'Motion path'), h('div', { class: 'row' }, UI.btn(L.path ? 'Redraw path' : 'Draw path', () => this.startPath(), 'Click points on the picture; the layer moves along a smooth curve through them'),
      L.path ? UI.btn('Remove path', () => { this.push(); delete L.path; delete L.orient; this.refresh(); this.preview(); }) : '',
      L.path ? UI.btn('Turn along path', () => { this.push(); L.orient = !L.orient; this.panel(); this.preview(); }, 'Point the layer in the direction it travels', L.orient ? 'on' : '') : ''),
      L.path ? h('div', { class: 'hint' }, `Follows ${L.path.length} points between ${L.start || 0}s and ${L.end ?? this.spec.duration}s (its Starts/Ends times), with the layer's easing.`) : '');
    s.append(h('div', { class: 'hint' }, 'Type a value or drag the layer: on an animated property that adds a keyframe at the playhead. ◆ starts animating a property.'),
      h('div', { class: 'row' }, UI.btn('↑ Forward', () => this.reorder(1)), UI.btn('↓ Back', () => this.reorder(-1))));
  },
  reorder(d) { const i = this.sel, j = i + d; if (j < 0 || j >= this.spec.layers.length) return; this.push(); const a = this.spec.layers; [a[i], a[j]] = [a[j], a[i]]; this.sel = j; this.refresh(); this.preview(); },

  // ------------------------------------------------------------ files
  async open(path, info) { this.spec = { width: 1920, height: 1080, fps: 30, duration: 5, layers: [], ...info.data }; this.spec.layers.forEach((l) => (l.id = l.id || uid())); this.name = stem(path); this.sel = 0; this.t = Math.min(2, this.spec.duration / 2); this.undoS = []; this.refresh(); },
  save() { return Studio.saveAs(this.name + '.dpmotion', (n) => Studio.api('save_json', this.spec, n.replace(/\.[^.]*$/, '') + '.dpmotion')); },
  async export() {
    const v = await Studio.ask('Export motion', [{ key: 'name', label: 'File name', value: this.name }, { key: 'fmt', label: 'Format', value: 'mp4', options: [{ value: 'mp4', label: 'MP4 video' }, { value: 'gif', label: 'Animated GIF' }, { value: 'png', label: 'PNG still (at the playhead)' }] }]);
    if (!v) return null; const name = v.name.replace(/\.[^.]+$/, '') + '.' + v.fmt;
    const r = await Studio.run(`Rendering ${name}`, () => Studio.api('render_motion', { ...this.clean(), still_at: this.t }, name));
    Studio.refreshShelf(true); Studio.toast('Rendered ' + baseName(r.path));
    if (v.fmt !== 'png') { const el = h(v.fmt === 'gif' ? 'img' : 'video', { src: Studio.url(r.path) + '&t=' + Date.now(), controls: true, autoplay: true, loop: true, style: { maxWidth: '80vw', maxHeight: '64vh' } }); Studio.modal('Finished: ' + baseName(r.path), el, [['Close', null]]); }
    return r;
  },
  async sendToVideo() { const r = await Studio.run('Rendering for the video editor', () => Studio.api('render_motion', this.clean(), this.name + '.mp4')); Studio.refreshShelf(true); Studio.sendTo(r.path, 'video'); },
};
Studio.register('motion', M);
})();
