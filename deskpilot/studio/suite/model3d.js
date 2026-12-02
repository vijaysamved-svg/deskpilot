/* 3D: model with shapes, extrusions and lathes; materials and lights; OBJ / STL in and out; PNG and turntable video. */
'use strict';
(() => {
const ADD = [['box', 'Box'], ['sphere', 'Sphere'], ['cylinder', 'Cylinder'], ['cone', 'Cone'], ['torus', 'Torus'], ['plane', 'Floor plane'], ['lathe', 'Lathe (vase…)']];
const MATS = { Plastic: { color: '#e8e8e8', rough: 0.45, metal: 0 }, 'Matte clay': { color: '#c9b8a6', rough: 0.95, metal: 0 }, Gold: { color: '#e6b44c', rough: 0.25, metal: 1 },
  Chrome: { color: '#e8ecf2', rough: 0.08, metal: 1 }, Copper: { color: '#d4865a', rough: 0.3, metal: 1 }, Glass: { color: '#bfe3ff', rough: 0.05, metal: 0, opacity: 0.35 },
  Rubber: { color: '#222428', rough: 0.85, metal: 0 }, 'Neon glow': { color: '#ff3d9a', rough: 0.4, metal: 0, emit: '#ff3d9a' }, Wood: { color: '#9c6b3f', rough: 0.7, metal: 0 } };
const DEF = (type) => ({ box: { w: 1, h: 1, d: 1 }, sphere: { r: 0.5, seg: 40 }, cylinder: { r: 0.5, h: 1, seg: 40 }, cone: { r: 0.5, h: 1, seg: 40 }, torus: { R: 0.4, r: 0.15, seg: 48 },
  plane: { w: 6, d: 6 }, lathe: { profile: [[0, 0], [0.32, 0], [0.38, 0.15], [0.22, 0.55], [0.18, 0.8], [0.26, 1.05], [0, 1.05]], seg: 48 } })[type] || {};

const T = {
  scene: null, sel: [], name: 'Untitled 3D', undoS: [], redoS: [], cam: { yaw: 0.7, pitch: 0.45, dist: 6, target: [0, 0.5, 0], fov: 40 },

  mount(el) {
    this.el = el;
    const add = h('select', { title: 'Add a shape', onchange: (e) => { if (e.target.value) this.add(e.target.value); e.target.value = ''; } }, h('option', { value: '' }, '＋ Shape…'), ADD.map(([k, l]) => h('option', { value: k }, l)));
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, '3D'), UI.btn('New', () => this.reset()), UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['dp3d', 'obj', 'stl'], 'Open a 3D scene or model'); if (p) Studio.open(p, 'model3d'); }),
      UI.btn('Save', () => this.save(), 'Save the scene (.dp3d)'), UI.btn('Export', () => this.export(), 'PNG render, turntable video, OBJ or STL (3D printing)', 'primary'), UI.sep(), add,
      UI.btn('Extrude a Design shape', () => this.extrudeFromDesign(), 'Turn the selected shape or text outline in the Design editor into 3D'), UI.btn('Import OBJ/STL', async () => { const p = await Studio.pickFromShelf(['obj', 'stl'], 'Import a 3D model'); if (p) this.accept(p); }),
      UI.btn('⧉', () => this.dup(), 'Duplicate (Ctrl+D)'), UI.btn('🗑', () => this.del(), 'Delete (Del)'), UI.btn('↶', () => this.undo()), UI.btn('↷', () => this.redo()), UI.sep(),
      UI.btn('Persp', () => this.view('persp'), 'Perspective view'), UI.btn('Front', () => this.view('front')), UI.btn('Side', () => this.view('side')), UI.btn('Top', () => this.view('top')),
      UI.btn('Frame', () => this.frame(), 'Zoom to the selection (F)'), h('div', { class: 'grow' }), h('span', { class: 'hint' }, 'Drag: orbit · Right-drag: pan · Wheel: zoom · Drag an object: move it on the floor (Alt: up/down)')));
    this.canvas = h('canvas', { style: { width: '100%', height: '100%', display: 'block', outline: 'none' }, tabindex: 0, 'aria-label': '3D view' });
    this.stage = h('div', { class: 'stage', style: { overflow: 'hidden' } }, this.canvas);
    this.side = h('div', { class: 'side' });
    this.t = 0; this.playBtn = UI.btn('▶', () => this.toggle(), 'Play the animation (Space)');
    this.tSlider = h('input', { type: 'range', min: 0, max: 4, step: 0.01, value: 0, style: { flex: 1 }, 'aria-label': 'Animation time', oninput: (e) => { this.t = +e.target.value; this.timeChanged(); } });
    this.tLab = h('span', { class: 'timecode', style: { minWidth: '70px' } }, '0.00 s');
    this.durIn = h('input', { type: 'number', min: 0.5, step: 0.5, value: 4, style: { width: '56px' }, 'aria-label': 'Animation length', onchange: (e) => { this.push(); this.scene.duration = Math.max(0.5, +e.target.value); this.tSlider.max = this.scene.duration; this.drawKeys(); } });
    this.keysEl = h('div', { class: 'keys3d' });
    this.camLook = UI.btn('🎥 Animated camera: off', () => { this.viewAnimCam = !this.viewAnimCam; this.camLook.textContent = '🎥 Animated camera: ' + (this.viewAnimCam ? 'on' : 'off'); this.camLook.classList.toggle('on', this.viewAnimCam); this.draw(); }, 'Look through the camera keyframes while you scrub');
    const tl = h('div', { class: 'timeline', style: { height: 'auto', minHeight: 0 } }, h('div', { class: 'tl-head', style: { flexWrap: 'wrap' } }, this.playBtn, this.tLab, h('div', { style: { flex: 1, position: 'relative', minWidth: '160px' } }, this.tSlider, this.keysEl),
      h('span', { class: 'hint' }, 'Length s'), this.durIn, UI.btn('◆ Key object', () => this.keyObject(), 'Remember the selected object\'s position, rotation and scale at this time (K)'),
      UI.btn('◆ Key camera', () => this.keyCamera(), 'Remember the current view at this time'), UI.btn('− Key', () => this.removeKey(), 'Remove the selected object\'s keyframe at this time'), this.camLook));
    el.append(h('div', { class: 'work' }, h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 } }, this.stage, tl), this.side));
    try { this.r = new G3.Renderer(this.canvas); } catch (e) { this.stage.append(h('div', { class: 'empty' }, String(e.message))); return; }
    this.r.onChange = () => this.draw(); this.r.resolveTex = (src) => (src.startsWith('file:') ? Studio.url(src.slice(5)) : src);
    this.canvas.addEventListener('pointermove', (e) => this.hover(e));
    this.canvas.addEventListener('pointerdown', (e) => this.down(e));
    this.canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.cam.dist = clamp(this.cam.dist * (e.deltaY > 0 ? 1.12 : 1 / 1.12), 0.5, 200); this.draw(); }, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    new ResizeObserver(() => this.resize()).observe(this.stage);
    this.reset(true);
  },
  reset(silent) {
    if (!silent) this.push();
    this.scene = { background: '#1b1f27', light: { dir: [0.5, 0.9, 0.6], intensity: 1.1, color: '#ffffff', sky: '#b8c8e8', ground: '#4a3f35' }, objects: [], duration: 4, camAnim: [] };
    this.sculptOff(); this.t = 0;
    this.add('box', { pos: [-0.9, 0.5, 0], mat: { color: '#3b6fd8', rough: 0.4, metal: 0 } }, true); this.add('sphere', { pos: [0.6, 0.5, 0.2], mat: { ...MATS.Gold } }, true);
    this.add('plane', { pos: [0, 0, 0], mat: { color: '#5a606e', rough: 0.9, metal: 0 }, name: 'Floor' }, true);
    this.sel = []; this.name = 'Untitled 3D'; this.cam = { yaw: 0.7, pitch: 0.45, dist: 6, target: [0, 0.5, 0], fov: 40 }; this.syncTimeline(); this.draw(); this.panel();
  },
  push() { this.undoS.push(JSON.stringify(this.scene)); const big = this.scene.objects.some((o) => o.type === 'mesh'); while (this.undoS.length > (big ? 15 : 60)) this.undoS.shift(); this.redoS = []; },
  undo() { if (!this.undoS.length) return; this.redoS.push(JSON.stringify(this.scene)); this.scene = JSON.parse(this.undoS.pop()); this.afterLoad(); },
  redo() { if (!this.redoS.length) return; this.undoS.push(JSON.stringify(this.scene)); this.scene = JSON.parse(this.redoS.pop()); this.afterLoad(); },
  afterLoad() { const keep = this.sel; this.live = {}; this.r && this.r.cache.clear(); this.sel = keep.filter((id) => this.scene.objects.some((o) => o.id === id)); this.syncTimeline(); this.draw(); this.panel(); },
  get O() { return this.scene.objects.find((o) => o.id === this.sel[0]); },
  add(type, extra = {}, silent = false) {
    if (!silent) this.push();
    const n = this.scene.objects.filter((o) => o.type === type).length + 1;
    const o = { id: uid(), name: (ADD.find((a) => a[0] === type) || [, type])[1].split(' ')[0] + ' ' + n, type, params: DEF(type), pos: [0, type === 'plane' ? 0 : 0.5, 0], rot: [0, 0, 0], scl: [1, 1, 1],
      mat: { color: '#e8e8e8', rough: 0.45, metal: 0 }, ...deep(extra) };
    if (!extra.pos && type !== 'plane') o.pos = [(Math.random() - 0.5) * 1.5, type === 'lathe' ? 0 : 0.5, (Math.random() - 0.5) * 1.5];
    this.scene.objects.push(o); if (!silent) { this.sel = [o.id]; this.draw(); this.panel(); }
    return o;
  },
  dup() { const o = this.O; if (!o) return; this.push(); const c = deep(o); c.id = uid(); c.name += ' copy'; c.pos = [c.pos[0] + 0.4, c.pos[1], c.pos[2] + 0.4]; this.scene.objects.push(c); this.sel = [c.id]; this.draw(); this.panel(); },
  del() { if (!this.sel.length) return; this.push(); this.scene.objects = this.scene.objects.filter((o) => !this.sel.includes(o.id)); this.sel = []; this.draw(); this.panel(); },
  key(e) {
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); return this.toggle(); }
    if (k === 'k') return this.keyObject();
    if (this.sculpt && this.sculpt.on && ['[', ']'].includes(k)) { this.sculpt.radius = clamp(this.sculpt.radius * (k === ']' ? 1.2 : 1 / 1.2), 0.01, 3); this.panel(); return; }
    if (k === 'delete' || k === 'backspace') this.del(); else if (e.ctrlKey && k === 'd') { e.preventDefault(); this.dup(); } else if (k === 'f') this.frame();
    else if (this.O && k.startsWith('arrow')) { e.preventDefault(); this.push(); const s = e.shiftKey ? 0.5 : 0.1, o = this.O; if (k === 'arrowleft') o.pos[0] -= s; if (k === 'arrowright') o.pos[0] += s; if (k === 'arrowup') o.pos[2] -= s; if (k === 'arrowdown') o.pos[2] += s; this.draw(); this.panel(); }
  },
  view(v) { const c = this.cam; c.ortho = v !== 'persp'; if (v === 'front') { c.yaw = 0; c.pitch = 0.0001; } if (v === 'side') { c.yaw = Math.PI / 2; c.pitch = 0.0001; } if (v === 'top') { c.yaw = 0; c.pitch = Math.PI / 2 - 0.0001; } this.draw(); },
  frame() {
    const objs = this.sel.length ? this.scene.objects.filter((o) => this.sel.includes(o.id)) : this.scene.objects.filter((o) => o.type !== 'plane');
    if (!objs.length) return; const ps = objs.flatMap((o) => G3.worldTris(o).flat());
    const lo = [0, 1, 2].map((c) => Math.min(...ps.map((p) => p[c]))), hi = [0, 1, 2].map((c) => Math.max(...ps.map((p) => p[c])));
    this.cam.target = lo.map((v, i) => (v + hi[i]) / 2); this.cam.dist = Math.max(1.5, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 1.6); this.draw();
  },
  resize() { if (!this.r) return; const b = this.stage.getBoundingClientRect(), k = Math.min(2, window.devicePixelRatio || 1); this.canvas.width = Math.max(2, Math.round(b.width * k)); this.canvas.height = Math.max(2, Math.round(b.height * k)); this.draw(); },
  opts(extra) { return { selected: this.sculpt && this.sculpt.on ? [] : this.sel, t: this.t, animCam: this.playing || !!this.viewAnimCam, brush: this.brushRing, ...extra }; },
  draw() { if (!this.r || !this.scene) return; cancelAnimationFrame(this._raf); this._raf = requestAnimationFrame(() => this.r.draw(this.scene, this.cam, this.opts())); },
  drawNow(opts) { return this.r.draw(this.scene, this.cam, opts || this.opts()); },

  // ------------------------------------------------------------ mouse: orbit, pan, pick, move
  down(e) {
    this.canvas.focus(); this.canvas.setPointerCapture(e.pointerId);
    if (this.sculpt && this.sculpt.on && e.button === 0 && !e.shiftKey && this.sculptStroke(e)) return;
    this.r.pickTime = this.t;
    const k = this.canvas.width / this.canvas.getBoundingClientRect().width, b = this.canvas.getBoundingClientRect(), px = (e.clientX - b.left) * k, py = (e.clientY - b.top) * k;
    const x0 = e.clientX, y0 = e.clientY, cam = this.cam, start = { yaw: cam.yaw, pitch: cam.pitch, target: [...cam.target] };
    const hit = e.button === 0 ? this.r.pickAt(this.scene, cam, px, py) : null;
    let mode = e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : hit && hit.type !== 'plane' ? 'move' : hit ? 'select-or-orbit' : 'orbit', moved = false, pushed = false;
    if (hit && (mode === 'move' || mode === 'select-or-orbit')) { if (!this.sel.includes(hit.id)) { this.sel = e.ctrlKey ? [...this.sel, hit.id] : [hit.id]; this.panel(); this.draw(); } if (mode === 'select-or-orbit') mode = 'orbit'; }
    const o = mode === 'move' ? hit : null;
    if (o && o.anim) { const cur = G3.evalAt(o, this.t); o.pos = [...cur.pos]; o.rot = [...cur.rot]; o.scl = [...cur.scl]; }
    const startPos = o && [...o.pos];
    const ground = (cx, cy) => { const ray = this.r.ray(cam, cx, cy), t = (startPos[1] - ray.o[1]) / (ray.d[1] || 1e-6); return G3.vec.add(ray.o, G3.vec.scale(ray.d, t)); };
    const g0 = o && ground(px, py);
    this.canvas.onpointermove = (ev) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0; if (Math.abs(dx) + Math.abs(dy) > 2) moved = true; if (!moved) return;
      if (mode === 'orbit') { cam.yaw = start.yaw - dx * 0.008; cam.pitch = clamp(start.pitch + dy * 0.008, -1.5, 1.5); cam.ortho = false; }
      else if (mode === 'pan') { const s = cam.dist * 0.0016, r = [Math.cos(cam.yaw), 0, -Math.sin(cam.yaw)], up = [0, 1, 0]; cam.target = start.target.map((v, i) => v - r[i] * dx * s + up[i] * dy * s); }
      else if (o) {
        if (!pushed) { this.push(); pushed = true; }
        if (ev.altKey) o.pos[1] = Math.round((startPos[1] - dy * cam.dist * 0.0025) * 100) / 100;
        else { const g = ground((ev.clientX - b.left) * k, (ev.clientY - b.top) * k); o.pos[0] = Math.round((startPos[0] + g[0] - g0[0]) * 100) / 100; o.pos[2] = Math.round((startPos[2] + g[2] - g0[2]) * 100) / 100; }
        this.touch(o);
      }
      this.draw();
    };
    this.canvas.onpointerup = () => { this.canvas.onpointermove = null; if (!moved && !hit && e.button === 0) { this.sel = []; this.draw(); } this.panel(); };
  },

  // ------------------------------------------------------------ inspector
  panel() {
    const s = this.side; if (!s || !this.scene) return; s.innerHTML = ''; const o = this.O;
    const set = (fn, rebuild) => (v) => { if (this._pf !== (o ? o.id : 'scene') + fn) { this.push(); this._pf = (o ? o.id : 'scene') + fn; } fn === 'x' || fn(v); this.draw(); if (rebuild) this.panel(); };
    if (!o) {
      const L = this.scene.light;
      s.append(h('h4', {}, 'Scene'), UI.color('Background', this.scene.background, set((v) => (this.scene.background = v))),
        h('h4', {}, 'Lighting'), UI.range('Sun height', 0.05, 1.5, 0.01, Math.asin(Math.min(1, G3.vec.norm(L.dir)[1])), set((v) => { const a = Math.atan2(L.dir[2], L.dir[0]); L.dir = [Math.cos(a) * Math.cos(v), Math.sin(v), Math.sin(a) * Math.cos(v)]; })),
        UI.range('Sun direction', -3.14, 3.14, 0.01, Math.atan2(L.dir[2], L.dir[0]), set((v) => { const e = Math.asin(Math.min(1, G3.vec.norm(L.dir)[1])); L.dir = [Math.cos(v) * Math.cos(e), Math.sin(e), Math.sin(v) * Math.cos(e)]; })),
        UI.range('Brightness', 0, 3, 0.05, L.intensity, set((v) => (L.intensity = v))), UI.color('Sun colour', L.color, set((v) => (L.color = v))),
        UI.color('Sky light', L.sky, set((v) => (L.sky = v))), UI.color('Ground light', L.ground, set((v) => (L.ground = v))),
        h('h4', {}, `Objects (${this.scene.objects.length})`), this.outline(),
        h('div', { class: 'hint' }, 'Click an object to edit it. Ctrl-click to pick several. 1 unit = 10 cm in STL exports for 3D printing.'));
      return;
    }
    if (o.anim) { const cur = G3.evalAt(o, this.t); o.pos = [...cur.pos]; o.rot = [...cur.rot]; o.scl = [...cur.scl]; }
    const vec = (label, arr, step, k = 1) => h('div', { class: 'row' }, h('label', {}, label), ...[0, 1, 2].map((i) => h('input', { type: 'number', step, value: Math.round(arr[i] * k * 1000) / 1000, style: { width: '56px' }, 'aria-label': label + ' ' + 'xyz'[i],
      onchange: (e) => { this.push(); arr[i] = Number(e.target.value) / k; this.touch(o); this.draw(); this.drawKeys(); } })));
    s.append(h('h4', {}, 'Object'), h('div', { class: 'row' }, h('input', { value: o.name, 'aria-label': 'Name', oninput: (e) => (o.name = e.target.value), onchange: () => this.panel() }),
      UI.btn(o.visible === false ? 'Show' : 'Hide', () => { this.push(); o.visible = o.visible === false; this.draw(); this.panel(); })),
      vec('Position', o.pos, 0.1), vec('Rotation°', o.rot, 5), vec('Scale', o.scl, 0.1),
      h('div', { class: 'row' }, UI.btn('Drop to floor', () => { this.push(); const lo = Math.min(...G3.worldTris(o).flat().map((p) => p[1])); o.pos[1] -= lo; this.draw(); this.panel(); }),
        UI.btn('Reset rotation', () => { this.push(); o.rot = [0, 0, 0]; this.draw(); this.panel(); })));
    const P = o.params || {}, pr = (label, key, min, max, step) => UI.range(label, min, max, step, P[key], set((v) => { o.params = { ...o.params, [key]: v }; }));
    s.append(h('h4', {}, 'Shape'));
    if (o.type === 'box') s.append(pr('Width', 'w', 0.05, 10, 0.05), pr('Height', 'h', 0.05, 10, 0.05), pr('Depth', 'd', 0.05, 10, 0.05));
    if (['sphere', 'cylinder', 'cone'].includes(o.type)) s.append(pr('Radius', 'r', 0.02, 5, 0.01), o.type !== 'sphere' ? pr('Height', 'h', 0.05, 10, 0.05) : '', pr('Smoothness', 'seg', 6, 96, 1));
    if (o.type === 'torus') s.append(pr('Ring radius', 'R', 0.05, 5, 0.01), pr('Tube radius', 'r', 0.01, 2, 0.01), pr('Smoothness', 'seg', 8, 128, 1));
    if (o.type === 'plane') s.append(pr('Width', 'w', 0.1, 60, 0.1), pr('Depth', 'd', 0.1, 60, 0.1));
    if (o.type === 'extrude') s.append(pr('Depth', 'depth', 0.01, 5, 0.01), h('div', { class: 'hint' }, `${P.pts.length} outline points`));
    if (o.type === 'lathe') s.append(pr('Smoothness', 'seg', 6, 128, 1), UI.text('Profile (radius, height per line)', P.profile.map((p) => p.join(', ')).join('\n'), (v) => {
      const pts = v.split('\n').map((l) => l.split(',').map(Number)).filter((p) => p.length === 2 && p.every((n) => isFinite(n))); if (pts.length >= 2) { o.params = { ...o.params, profile: pts }; this.draw(); } }, true));
    if (o.type === 'mesh') s.append(h('div', { class: 'hint' }, `${o.sculpt ? 'Sculpted' : 'Imported'} model · ${(o.params.idx.length / 3).toLocaleString()} triangles`));
    s.append(h('h4', {}, 'Sculpt'), ...this.sculptPanel(o));
    const m = o.mat || (o.mat = {});
    s.append(h('h4', {}, 'Material'), UI.select('Preset', '', [{ value: '', label: 'Choose…' }, ...Object.keys(MATS)], (v) => { if (!v) return; this.push(); o.mat = { ...MATS[v] }; this.draw(); this.panel(); }),
      UI.color('Colour', m.color || '#e8e8e8', set((v) => (m.color = v))), UI.range('Roughness', 0, 1, 0.01, m.rough ?? 0.5, set((v) => (m.rough = v))), UI.range('Metal', 0, 1, 0.01, m.metal ?? 0, set((v) => (m.metal = v))),
      UI.range('Opacity', 0.05, 1, 0.01, m.opacity ?? 1, set((v) => (m.opacity = v))),
      UI.select('Texture', m.tex && m.tex.startsWith('pattern:') ? m.tex.slice(8) : m.tex ? 'picture' : '', [{ value: '', label: 'None' }, ...G3.PATTERNS.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) })), { value: 'picture', label: m.tex && m.tex.startsWith('file:') ? 'Picture: ' + baseName(m.tex.slice(5)) : 'Picture from the shelf…' }],
        async (v) => { this.push(); if (v === 'picture') { const p = await Studio.pickFromShelf(['image'], 'Picture to wrap on the object'); if (p) m.tex = 'file:' + p; } else if (v) m.tex = 'pattern:' + v; else delete m.tex; if (m.tex && !m.texScale) m.texScale = 1; this.draw(); this.panel(); }),
      m.tex ? UI.range('Texture scale', 0.1, 10, 0.05, m.texScale || 1, set((v) => (m.texScale = v))) : '', m.tex ? h('div', { class: 'hint' }, 'Wrapped around the shape from all sides; the colour above tints it (white = original colours).') : '',
      h('div', { class: 'row' }, h('label', {}, 'Glow'), h('input', { type: 'color', value: m.emit || '#000000', 'aria-label': 'Glow colour', oninput: (e) => { m.emit = e.target.value; this.draw(); } }), UI.btn('none', () => { delete m.emit; this.draw(); })),
      h('h4', {}, 'All objects'), this.outline());
  },
  outline() {
    return h('div', { class: 'list' }, this.scene.objects.map((o) => h('div', { class: 'item' + (this.sel.includes(o.id) ? ' on' : ''), onclick: (e) => { this.sel = e.ctrlKey ? [...this.sel, o.id] : [o.id]; this.draw(); this.panel(); } },
      h('span', { class: 'name' }, o.name), h('small', { class: 'hint' }, o.type), h('button', { title: o.visible === false ? 'Show' : 'Hide', onclick: (e) => { e.stopPropagation(); this.push(); o.visible = o.visible === false; this.draw(); this.panel(); } }, o.visible === false ? '–' : '👁'))));
  },

  // ------------------------------------------------------------ sculpting
  sculptPanel(o) {
    const sc = (this.sculpt = this.sculpt || { on: false, brush: 'draw', radius: 0.15, strength: 0.5, symmetry: true });
    if (!(o.type === 'mesh' && o.sculpt) || !sc.on || this.sculptId !== o.id) {
      return [h('div', { class: 'row' }, UI.btn(o.type === 'mesh' && o.sculpt ? 'Sculpt again' : 'Sculpt this object', () => this.startSculpt(o), 'Turn the object into soft clay you can shape with brushes', 'primary')),
        h('div', { class: 'hint' }, 'Turns the object into a dense mesh (about 6,000+ points). Its exact size settings are replaced by the sculpted shape.')];
    }
    const B = [['draw', 'Draw', 'Build up the surface (Ctrl: carve in)'], ['inflate', 'Inflate', 'Puff the surface out (Ctrl: deflate)'], ['smooth', 'Smooth', 'Even out bumps'], ['flatten', 'Flatten', 'Press flat'], ['pinch', 'Pinch', 'Pull points together: sharp creases'], ['grab', 'Grab', 'Drag a region of the surface']];
    return [h('div', { class: 'row', style: { flexWrap: 'wrap' } }, B.map(([id, l, tt]) => UI.btn(l, () => { sc.brush = id; this.panel(); }, tt, sc.brush === id ? 'on' : ''))),
      UI.range('Brush size', 0.02, 1.5, 0.01, sc.radius, (v) => { sc.radius = v; }), UI.range('Strength', 0.05, 1, 0.01, sc.strength, (v) => { sc.strength = v; }),
      h('div', { class: 'row' }, UI.btn(sc.symmetry ? 'Mirror X: on' : 'Mirror X: off', () => { sc.symmetry = !sc.symmetry; this.panel(); }, 'Sculpt both sides at once', sc.symmetry ? 'on' : ''),
        UI.btn('Add detail', () => this.addDetail(o), 'Split every triangle in four for finer work'), UI.btn('Smooth all', () => this.smoothAll(o))),
      h('div', { class: 'row' }, UI.btn('Done sculpting', () => { this.sculptOff(); this.draw(); this.panel(); }, null, 'primary')),
      h('div', { class: 'hint' }, 'Drag on the object to sculpt. Ctrl = opposite (carve / deflate). [ and ] change the brush size. Drag empty space to orbit, Shift-drag to pan.')];
  },
  startSculpt(o) {
    this.push();
    if (!(o.type === 'mesh' && o.sculpt)) { const m = G3.toSculpt(o); o.type = 'mesh'; o.sculpt = true; o.params = { pos: Array.from(m.pos), nrm: Array.from(m.nrm), idx: Array.from(m.idx), v: 1 }; }
    this.sculpt = this.sculpt || { brush: 'draw', radius: 0.15, strength: 0.5, symmetry: true }; this.sculpt.on = true; this.sculptId = o.id; this.liveFor(o); this.draw(); this.panel();
    Studio.toast('Sculpt mode: drag on the object');
  },
  sculptOff() { if (this.sculpt) this.sculpt.on = false; this.brushRing = null; this.sculptId = null; },
  liveFor(o) {   // typed arrays + neighbour lists, kept while sculpting
    this.live = this.live || {};
    let L = this.live[o.id];
    if (!L || L.v !== o.params.v) { const pos = Float32Array.from(o.params.pos), idx = Uint32Array.from(o.params.idx); L = this.live[o.id] = { pos, idx, nrm: Float32Array.from(o.params.nrm), nb: G3.neighbours(idx, pos.length / 3), v: o.params.v }; }
    return L;
  },
  commit(o, L) { o.params = { pos: Array.from(L.pos), nrm: Array.from(L.nrm), idx: Array.from(L.idx), v: (o.params.v || 0) + 1 }; L.v = o.params.v; this.r.cache.delete(o.id); },
  pointer(e) { const b = this.canvas.getBoundingClientRect(), k = this.canvas.width / b.width; return [(e.clientX - b.left) * k, (e.clientY - b.top) * k]; },
  hover(e) {
    if (!(this.sculpt && this.sculpt.on) || this._stroking) return;
    const o = this.scene.objects.find((x) => x.id === this.sculptId); if (!o) return;
    const hit = this.r.hitMesh(o, this.r.ray(this.cam, ...this.pointer(e)));
    this.brushRing = hit ? { id: o.id, p: hit.p, r: this.sculpt.radius / Math.max(...o.scl.map(Math.abs)) } : null; this.draw();
  },
  sculptStroke(e) {
    const o = this.scene.objects.find((x) => x.id === this.sculptId); if (!o) return false;
    const first = this.r.hitMesh(o, this.r.ray(this.cam, ...this.pointer(e))); if (!first) return false;   // missed: let the camera orbit
    this.push(); const L = this.liveFor(o), sc = this.sculpt, rObj = sc.radius / Math.max(...o.scl.map(Math.abs)); this._stroking = true;
    const b = { type: sc.brush, radius: rObj, strength: sc.strength, symmetry: sc.symmetry, invert: e.ctrlKey };
    const refresh = () => { L.nrm = G3.normals(L.pos, L.idx); this.r.updateMesh(o, L.pos, L.nrm); this.r.draw(this.scene, this.cam, this.opts()); };
    let last = first.p, grab = null;
    if (sc.brush === 'grab') {   // remember the region and its starting shape; pull it along a plane facing the camera
      const r2 = rObj * rObj, w = new Map(), start = L.pos.slice();
      for (const [cx, tag] of [[first.p, ''], ...(sc.symmetry ? [[[-first.p[0], first.p[1], first.p[2]], 'm']] : [])]) for (let i = 0; i < L.pos.length; i += 3) { const d2 = (L.pos[i] - cx[0]) ** 2 + (L.pos[i + 1] - cx[1]) ** 2 + (L.pos[i + 2] - cx[2]) ** 2; if (d2 < r2) { const f = 1 - d2 / r2; w.set(i / 3 + tag, f * f); } }
      const I = G3.M.inv(G3.M.trs(o.pos, o.rot, o.scl)), C = this.r.camera(this.cam, this.canvas.width, this.canvas.height), nrmPlane = G3.vec.norm(G3.M.apply(I, G3.vec.sub(C.eye, this.cam.target), 0));
      grab = { w, start, I, nrmPlane };
    } else { G3.brush(L, L.nb, first.p, b); refresh(); }
    this.canvas.onpointermove = (ev) => {
      const ray = this.r.ray(this.cam, ...this.pointer(ev));
      if (grab) {
        const ro = G3.M.apply(grab.I, ray.o), rd = G3.M.apply(grab.I, ray.d, 0), den = G3.vec.dot(rd, grab.nrmPlane); if (Math.abs(den) < 1e-6) return;
        const t = G3.vec.dot(G3.vec.sub(first.p, ro), grab.nrmPlane) / den, hp = G3.vec.add(ro, G3.vec.scale(rd, t)), d = G3.vec.sub(hp, first.p);
        L.pos.set(grab.start);
        for (const [key, f] of grab.w) { const mirror = typeof key === 'string', v = mirror ? +key.slice(0, -1) : key, dd = mirror ? [-d[0], d[1], d[2]] : d; L.pos[v * 3] += dd[0] * f; L.pos[v * 3 + 1] += dd[1] * f; L.pos[v * 3 + 2] += dd[2] * f; }
        refresh(); return;
      }
      const hit = this.r.hitMesh(o, ray); if (!hit) return;
      if (Math.hypot(...G3.vec.sub(hit.p, last)) < rObj * 0.2) return;   // spacing between dabs
      last = hit.p; b.invert = ev.ctrlKey; G3.brush(L, L.nb, hit.p, b); this.brushRing = { id: o.id, p: hit.p, r: rObj }; refresh();
    };
    this.canvas.onpointerup = () => { this.canvas.onpointermove = null; this._stroking = false; this.commit(o, L); this.draw(); };
    return true;
  },
  addDetail(o) {
    const L = this.liveFor(o); if (L.pos.length / 3 > 150000) return Studio.toast('Already very detailed (this PC has little memory)');
    this.push(); const m = G3.subdivide({ pos: L.pos, idx: L.idx }); this.live[o.id] = null; o.params = { pos: Array.from(m.pos), nrm: Array.from(m.nrm), idx: Array.from(m.idx), v: (o.params.v || 0) + 1 };
    this.liveFor(o); this.r.cache.delete(o.id); this.draw(); this.panel(); Studio.toast(`${(m.idx.length / 3).toLocaleString()} triangles`);
  },
  smoothAll(o) { this.push(); const L = this.liveFor(o); const c = [0, 0, 0]; G3.brush(L, L.nb, c, { type: 'smooth', radius: 1e6, strength: 0.6 }); L.nrm = G3.normals(L.pos, L.idx); this.commit(o, L); this.draw(); },

  // ------------------------------------------------------------ animation
  syncTimeline() { const d = this.scene.duration || 4; this.scene.duration = d; this.scene.camAnim = this.scene.camAnim || []; this.durIn.value = d; this.tSlider.max = d; this.t = Math.min(this.t || 0, d); this.tSlider.value = this.t; this.tLab.textContent = this.t.toFixed(2) + ' s'; this.drawKeys(); },
  timeChanged() { this.tLab.textContent = this.t.toFixed(2) + ' s'; this.tSlider.value = this.t; this.draw(); if (!this.playing) { this.panel(); this.drawKeys(); } },
  touch(o) {   // an animated object was changed: store the change as a keyframe at the current time
    if (!o.anim) return; for (const k of ['pos', 'rot', 'scl']) if (o.anim[k] && o.anim[k].length) G3.setKey(o.anim[k], +this.t.toFixed(3), [...o[k]]);
  },
  keyObject() {
    const o = this.O; if (!o) return Studio.toast('Select an object first'); this.push();
    const cur = G3.evalAt(o, this.t); o.anim = o.anim || {};
    for (const k of ['pos', 'rot', 'scl']) o.anim[k] = G3.setKey(o.anim[k] || [], +this.t.toFixed(3), [...cur[k]]);
    this.drawKeys(); Studio.toast(`Keyframe for ${o.name} at ${this.t.toFixed(2)} s. Move the time, change the object, add another.`);
  },
  keyCamera() { this.push(); const c = this.cam; G3.setKey(this.scene.camAnim, +this.t.toFixed(3), { yaw: c.yaw, pitch: c.pitch, dist: c.dist, target: [...c.target] }); this.drawKeys(); Studio.toast(`Camera keyframe at ${this.t.toFixed(2)} s`); },
  removeKey() {
    const o = this.O, near = (keys) => keys.findIndex((k) => Math.abs(k[0] - this.t) < 0.05); let n = 0; this.push();
    if (o && o.anim) for (const k of ['pos', 'rot', 'scl']) if (o.anim[k]) { const i = near(o.anim[k]); if (i >= 0) { o.anim[k].splice(i, 1); n++; } if (!o.anim[k].length) delete o.anim[k]; }
    if (o && o.anim && !Object.keys(o.anim).length) delete o.anim;
    if (!n) { const i = near(this.scene.camAnim); if (i >= 0) { this.scene.camAnim.splice(i, 1); n++; } }
    if (!n) { this.undoS.pop(); return Studio.toast('No keyframe at this time'); } this.drawKeys(); this.draw(); this.panel();
  },
  drawKeys() {
    const el = this.keysEl; if (!el) return; el.innerHTML = ''; const d = this.scene.duration || 4, o = this.O;
    const dot = (t, cls, title) => el.append(h('div', { class: 'kf ' + cls, title, style: { left: `calc(${(t / d) * 100}% - 5px)` }, onclick: () => { this.t = t; this.timeChanged(); } }));
    for (const [t] of this.scene.camAnim || []) dot(t, 'cam', 'Camera ' + t.toFixed(2) + ' s');
    if (o && o.anim) for (const t of [...new Set(Object.values(o.anim).flatMap((k) => k.map((x) => x[0])))]) dot(t, Math.abs(t - this.t) < 0.02 ? 'on' : '', o.name + ' ' + t.toFixed(2) + ' s');
  },
  toggle() { if (this.playing) { this.playing = false; this.playBtn.textContent = '▶'; this.panel(); return; }
    this.playing = true; this.playBtn.textContent = '❚❚'; let last = performance.now(); if (this.t >= this.scene.duration - 0.01) this.t = 0;
    const tick = (now) => { if (!this.playing) return; this.t += (now - last) / 1000; last = now; if (this.t >= this.scene.duration) { this.t = this.scene.duration; this.playing = false; this.playBtn.textContent = '▶'; this.timeChanged(); return; } this.timeChanged(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick); },
  async renderAnimation(w, hh, name, fps = 24) {
    const job = await Studio.api('frames_begin'), n = Math.max(1, Math.round((this.scene.duration || 4) * fps)), keep = [this.canvas.width, this.canvas.height];
    this.canvas.width = w; this.canvas.height = hh;
    try { for (let i = 0; i < n; i++) { this.r.draw(this.scene, this.cam, { grid: false, selected: [], t: i / fps, animCam: true }); await Studio.api('frames_add', job, this.canvas.toDataURL('image/jpeg', 0.9)); }
      return await Studio.api('frames_finish', job, name, fps); } finally { this.canvas.width = keep[0]; this.canvas.height = keep[1]; this.drawNow(); }
  },

  // ------------------------------------------------------------ files
  async accept(path, kind) {
    const e = extOf(path);
    if (e === 'obj' || e === 'stl') {
      const res = await fetch(Studio.url(path)); const m = e === 'obj' ? G3.fromOBJ(await res.text()) : G3.fromSTL(await res.arrayBuffer());
      if (!m.triangles) return Studio.toast('No triangles found in ' + baseName(path));
      this.push(); const o = this.add('mesh', { params: { pos: m.pos, nrm: m.nrm, idx: m.idx }, name: stem(path), pos: [0, 0, 0], mat: { ...MATS.Plastic } }, true); this.sel = [o.id];
      this.frame(); this.panel(); Studio.toast(`Imported ${m.triangles.toLocaleString()} triangles`); return;
    }
    Studio.toast('3D takes .obj and .stl models (and .dp3d scenes)');
  },
  async open(path, info) {
    const e = extOf(path);
    if (e === 'obj' || e === 'stl') { this.reset(true); this.scene.objects = this.scene.objects.filter((o) => o.type === 'plane'); await this.accept(path); this.name = stem(path); this.undoS = []; return; }
    this.scene = { background: '#1b1f27', light: { dir: [0.5, 0.9, 0.6], intensity: 1.1, color: '#ffffff', sky: '#b8c8e8', ground: '#4a3f35' }, objects: [], ...info.data };
    this.scene.objects.forEach((o) => { o.id = o.id || uid(); o.pos = o.pos || [0, 0, 0]; o.rot = o.rot || [0, 0, 0]; o.scl = o.scl || [1, 1, 1]; o.params = o.params || DEF(o.type); o.mat = o.mat || { color: '#e8e8e8' }; });
    if (info.data.camera) this.cam = { ...this.cam, ...info.data.camera };
    this.name = stem(path); this.sel = []; this.undoS = []; this.sculptOff(); this.live = {}; this.r.cache.clear(); this.t = 0; this.syncTimeline(); this.draw(); this.panel(); if (!info.data.camera) this.frame();
  },
  save() { return Studio.saveAs(this.name + '.dp3d', (n) => Studio.api('save_json', { ...this.scene, camera: this.cam }, n.replace(/\.[^.]*$/, '') + '.dp3d')); },
  render(w, hgt) {   // a clean picture: no grid, no selection outline, at the chosen size
    const keep = [this.canvas.width, this.canvas.height]; this.canvas.width = w; this.canvas.height = hgt;
    this.r.draw(this.scene, this.cam, { grid: false, selected: [], t: this.t, animCam: !!this.viewAnimCam }); const url = this.canvas.toDataURL('image/png');
    this.canvas.width = keep[0]; this.canvas.height = keep[1]; this.drawNow(); return url;
  },
  async export() {
    const v = await Studio.ask('Export 3D', [{ key: 'name', label: 'File name', value: this.name }, { key: 'fmt', label: 'Export as', value: 'png', options: [
      { value: 'png', label: 'PNG picture (render)' }, { value: 'anim', label: 'Animation (MP4, your keyframes)' }, { value: 'mp4', label: 'Turntable video (MP4, 360° spin)' }, { value: 'stl', label: 'STL (3D printing)' }, { value: 'obj', label: 'OBJ (other 3D apps)' }] },
      { key: 'size', label: 'Picture / video size', value: '1920x1080', options: ['1920x1080', '1280x720', '1080x1080', '1080x1920'] }, { key: 'secs', label: 'Video length (s)', type: 'number', value: 6 }]);
    if (!v) return null; const base = v.name.replace(/\.[^.]+$/, ''), [w, hh] = v.size.split('x').map(Number);
    const solids = this.scene.objects.filter((o) => o.visible !== false && o.type !== 'plane');
    let r;
    if (v.fmt === 'png') r = await Studio.run('Rendering', () => Studio.api('save_data', this.render(w, hh), base + '.png'));
    else if (v.fmt === 'stl') r = await Studio.run('Writing STL', () => Studio.api('save_text', G3.toSTL(solids), base + '.stl'));
    else if (v.fmt === 'obj') r = await Studio.run('Writing OBJ', () => Studio.api('save_text', G3.toOBJ(solids), base + '.obj'));
    else if (v.fmt === 'anim') r = await Studio.run('Rendering animation', () => this.renderAnimation(w, hh, base + '.mp4'));
    else r = await Studio.run('Rendering turntable', () => this.turntable(w, hh, Math.max(1, v.secs), base + '.mp4'));
    Studio.refreshShelf(true); if (r && r.path) Studio.toast('Exported ' + baseName(r.path)); return r;
  },
  async turntable(w, hh, secs, name, fps = 24) {   // spin the camera once around the scene, frame by frame
    const job = await Studio.api('frames_begin'), yaw0 = this.cam.yaw, n = Math.round(secs * fps), keep = [this.canvas.width, this.canvas.height];
    this.canvas.width = w; this.canvas.height = hh;
    try {
      for (let i = 0; i < n; i++) { this.cam.yaw = yaw0 + (i / n) * Math.PI * 2; this.r.draw(this.scene, this.cam, { grid: false, selected: [] }); await Studio.api('frames_add', job, this.canvas.toDataURL('image/jpeg', 0.9)); }
      return await Studio.api('frames_finish', job, name, fps);
    } finally { this.cam.yaw = yaw0; this.canvas.width = keep[0]; this.canvas.height = keep[1]; this.drawNow(); }
  },
  async extrudeFromDesign() {
    const V = Studio.editors.vector, it = V && V.doc && V.sel.length && V.byId(V.sel[0]);
    if (!it) return Studio.toast('Select a closed shape in the Design editor first (it can stay open side by side)');
    const pts0 = it.type === 'path' && it.ringLens ? it.pts.slice(0, it.ringLens[0]) : it.type === 'path' ? it.pts : null;
    let pts = pts0;
    if (!pts) { const rings = (window.shapeRingsForExport || (() => null))(it); pts = rings && rings[0]; }
    if (!pts) {   // simple shapes, done here
      const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
      if (it.type === 'rect') pts = [[it.x, it.y], [it.x + it.w, it.y], [it.x + it.w, it.y + it.h], [it.x, it.y + it.h]];
      else if (it.type === 'ellipse') pts = Array.from({ length: 64 }, (_, k) => [cx + (it.w / 2) * Math.cos((k / 64) * 2 * Math.PI), cy + (it.h / 2) * Math.sin((k / 64) * 2 * Math.PI)]);
      else return Studio.toast('Use a rectangle, ellipse or closed path (stars and triangles: combine them first with Unite)');
    }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), sc = 2 / Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = Math.max(...ys);
    const flat = pts.map(([x, y]) => [+((x - cx) * sc).toFixed(4), +((cy - y) * sc).toFixed(4)]);    // page y goes down, 3D y goes up
    this.push(); const o = this.add('extrude', { params: { pts: flat, depth: 0.3 }, name: 'Extruded shape', pos: [0, 0, 0], mat: { color: it.fill && it.fill !== 'none' ? toHex(it.fill) : '#ff7a1a', rough: 0.4, metal: 0 } }, true);
    this.sel = [o.id]; this.frame(); this.panel(); Studio.show('model3d'); Studio.toast('Extruded: change the depth in the panel');
  },
};
Studio.register('model3d', T);
})();
