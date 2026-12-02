/* Nodes: a compositing graph (sources -> operations -> merges -> output), rendered by the engine with FFmpeg. */
'use strict';
(() => {
const TYPES = {
  media: { label: 'Media', ports: [], color: '#2f5fa8', params: { src: '', fill: true } },
  color: { label: 'Colour', ports: [], color: '#444b5a', params: { color: '#202838' } },
  gradient: { label: 'Gradient', ports: [], color: '#444b5a', params: { from: '#0b1020', to: '#2a3a8f', horizontal: false } },
  text: { label: 'Text', ports: [], color: '#7d3fb3', params: { text: 'Title', size: 80, color: '#ffffff', x: 0.5, y: 0.5, bold: true, shadow: true } },
  blur: { label: 'Blur', ports: ['in'], color: '#1f7a57', params: { radius: 8 } },
  grade: { label: 'Grade', ports: ['in'], color: '#1f7a57', params: { grade: { look: 'Teal & orange' } } },
  transform: { label: 'Transform', ports: ['in'], color: '#1f7a57', params: { scale: 0.5, x: 0.5, y: 0.5, rotate: 0, opacity: 1 } },
  key: { label: 'Chroma key', ports: ['in'], color: '#1f7a57', params: { color: '#00ff00', similarity: 0.3, blend: 0.08 } },
  mask: { label: 'Mask', ports: ['in'], color: '#1f7a57', params: { shape: 'ellipse', x: 0.5, y: 0.5, w: 0.6, h: 0.6, feather: 0.05, invert: false } },
  merge: { label: 'Merge', ports: ['bg', 'fg'], color: '#8a5a1d', params: { mode: 'over', opacity: 1 } },
  output: { label: 'Output', ports: ['in'], color: '#ff7a1a', params: {} },
};
const NW = 150, PORT_Y = 34;
const TEMPLATES = {
  'Green screen': (p) => ({ nodes: [nd('bg', 'media', 40, 60, { src: p.bg }), nd('fg', 'media', 40, 220, { src: p.fg }), nd('key', 'key', 240, 220), nd('mix', 'merge', 440, 120), nd('out', 'output', 640, 120)],
    wires: [w('bg', 'mix', 'bg'), w('fg', 'key'), w('key', 'mix', 'fg'), w('mix', 'out')] }),
  'Picture in picture': (p) => ({ nodes: [nd('bg', 'media', 40, 60, { src: p.bg }), nd('fg', 'media', 40, 220, { src: p.fg }), nd('tf', 'transform', 240, 220, { scale: 0.35, x: 0.78, y: 0.74 }), nd('mix', 'merge', 440, 120), nd('out', 'output', 640, 120)],
    wires: [w('bg', 'mix', 'bg'), w('fg', 'tf'), w('tf', 'mix', 'fg'), w('mix', 'out')] }),
  'Title over blurred video': (p) => ({ nodes: [nd('bg', 'media', 40, 80, { src: p.bg }), nd('bl', 'blur', 240, 40, { radius: 10 }), nd('gr', 'grade', 240, 160, { grade: { look: 'Cool night' } }), nd('tx', 'text', 240, 300, { text: 'YOUR TITLE' }), nd('mix', 'merge', 460, 160), nd('out', 'output', 660, 160)],
    wires: [w('bg', 'bl'), w('bl', 'gr'), w('gr', 'mix', 'bg'), w('tx', 'mix', 'fg'), w('mix', 'out')] }),
  'Spotlight (mask)': (p) => ({ nodes: [nd('bg', 'media', 40, 60, { src: p.bg }), nd('dk', 'grade', 240, 40, { grade: { exposure: -1.5, saturation: 0.3 } }), nd('mk', 'mask', 240, 200, { shape: 'ellipse', w: 0.45, h: 0.7, feather: 0.08 }), nd('mix', 'merge', 460, 120), nd('out', 'output', 660, 120)],
    wires: [w('bg', 'dk'), w('dk', 'mix', 'bg'), w('bg', 'mk'), w('mk', 'mix', 'fg'), w('mix', 'out')] }),
};
function nd(id, type, x, y, params = {}) { return { id, type, x, y, params: { ...deep(TYPES[type].params), ...params } }; }
function w(from, to, port = 'in') { return { from, to, port }; }

const N = {
  spec: null, sel: null, t: 0, name: 'Untitled nodes', undoS: [], redoS: [], view: null,

  mount(el) {
    this.el = el;
    const add = h('select', { title: 'Add a node', onchange: (e) => { if (e.target.value) this.addNode(e.target.value); e.target.value = ''; } }, h('option', { value: '' }, '＋ Node…'),
      Object.entries(TYPES).map(([k, v]) => h('option', { value: k }, v.label)));
    const tpl = h('select', { onchange: (e) => { if (e.target.value) this.template(e.target.value); e.target.value = ''; } }, h('option', { value: '' }, 'Templates…'), Object.keys(TEMPLATES).map((k) => h('option', { value: k }, k)));
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, 'Nodes'), UI.btn('New', () => this.reset()), UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['dpnodes'], 'Open a node graph'); if (p) Studio.open(p, 'nodes'); }),
      tpl, UI.btn('Save', () => this.save(), 'Save the graph (.dpnodes)'), UI.btn('Export', () => this.export(), 'Render MP4, GIF or a still', 'primary'), UI.sep(), add,
      UI.btn('🗑', () => this.del(), 'Delete node (Del)'), UI.btn('↶', () => this.undo()), UI.btn('↷', () => this.redo()), h('div', { class: 'grow' }),
      h('span', { class: 'hint' }, 'Length s'), this.durIn = h('input', { type: 'number', min: 0.5, step: 0.5, style: { width: '60px' }, onchange: (e) => { this.push(); this.spec.duration = Math.max(0.5, +e.target.value); this.preview(); } }),
      this.sizeSel = h('select', { onchange: (e) => { this.push(); [this.spec.width, this.spec.height] = e.target.value.split('x').map(Number); this.preview(); } }, ['1920x1080', '1280x720', '1080x1920', '1080x1080'].map((v) => h('option', { value: v }, v))),
      UI.btn('Send to Video', () => this.sendToVideo())));
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); this.svg.setAttribute('class', 'wires');
    this.canvas = h('div', { class: 'node-canvas' }, this.svg);
    this.board = h('div', { class: 'stage node-board' }, this.canvas);
    this.img = h('img', { alt: 'Node preview', style: { width: '100%', display: 'block', background: '#000', minHeight: '120px' } });
    this.scrub = h('input', { type: 'range', min: 0, max: 5, step: 0.05, value: 0, oninput: (e) => { this.t = +e.target.value; this.tlab.textContent = this.t.toFixed(2) + 's'; this.preview(); }, 'aria-label': 'Preview time' });
    this.tlab = h('span', { class: 'hint' }, '0.00s');
    this.side = h('div', { class: 'side' });
    this.previewBox = h('div', { class: 'list' }, h('h4', {}, 'Preview'), this.img, h('div', { class: 'row' }, this.scrub, this.tlab), this.prevNote = h('div', { class: 'hint' }));
    el.append(h('div', { class: 'work' }, this.board, h('div', { class: 'side', style: { width: '320px' } }, this.previewBox, this.side)));
    this.board.addEventListener('pointerdown', (e) => { if (e.target === this.board || e.target === this.canvas || e.target === this.svg) { this.sel = null; this.draw(); } });
    this.reset(true);
  },
  reset(silent) { if (!silent) this.push(); this.spec = { width: 1280, height: 720, fps: 30, duration: 5, nodes: [nd('c', 'gradient', 60, 80), nd('t', 'text', 60, 240, { text: 'Hello nodes' }), nd('m', 'merge', 300, 140), nd('out', 'output', 520, 140)],
    wires: [w('c', 'm', 'bg'), w('t', 'm', 'fg'), w('m', 'out')] }; this.sel = 'm'; this.name = 'Untitled nodes'; this.refresh(); },
  push() { this.undoS.push(JSON.stringify(this.spec)); if (this.undoS.length > 80) this.undoS.shift(); this.redoS = []; },
  undo() { if (!this.undoS.length) return; this.redoS.push(JSON.stringify(this.spec)); this.spec = JSON.parse(this.undoS.pop()); this.refresh(); },
  redo() { if (!this.redoS.length) return; this.undoS.push(JSON.stringify(this.spec)); this.spec = JSON.parse(this.redoS.pop()); this.refresh(); },
  refresh() { this.durIn.value = this.spec.duration; this.sizeSel.value = `${this.spec.width}x${this.spec.height}`; this.scrub.max = this.spec.duration; this.draw(); this.preview(); },
  node(id) { return this.spec.nodes.find((n) => n.id === id); },
  async template(k) {
    const media = Studio.shelf.filter((a) => a.kind === 'video' || a.kind === 'image');
    const bg = (media.find((a) => a.kind === 'video') || media[0] || {}).path || '', fg = (media.find((a) => a.kind === 'image' && a.path !== bg) || media[1] || {}).path || bg;
    this.push(); const g = TEMPLATES[k]({ bg, fg }); this.spec = { ...this.spec, ...g }; this.sel = g.nodes[g.nodes.length - 2].id; this.name = k; this.refresh();
    if (!bg) Studio.toast('Pick the media for the Media nodes in the panel on the right');
  },
  addNode(type, params) {
    this.push(); const id = type + '-' + uid().slice(0, 4), r = this.board.getBoundingClientRect();
    const n = nd(id, type, this.board.scrollLeft + Math.max(40, r.width / 2 - 75 + (Math.random() * 60 - 30)), this.board.scrollTop + 60 + Math.random() * 80, params);
    this.spec.nodes.push(n); this.sel = id; this.draw(); this.preview(); return n;
  },
  async accept(path, kind) { if (!['image', 'video'].includes(kind)) return Studio.toast('Nodes take pictures and videos'); this.addNode('media', { src: path }); },
  del() { if (!this.sel) return; const n = this.node(this.sel); if (!n) return; this.push(); this.spec.nodes = this.spec.nodes.filter((x) => x !== n); this.spec.wires = this.spec.wires.filter((x) => x.from !== n.id && x.to !== n.id); this.sel = null; this.draw(); this.preview(); },
  key(e) { if (e.key === 'Delete' || e.key === 'Backspace') this.del(); },
  resize() { this.drawWires(); },

  // ------------------------------------------------------------ drawing
  portPos(n, port, out) {
    const ports = TYPES[n.type].ports;
    return out ? [n.x + NW, n.y + PORT_Y] : [n.x, n.y + PORT_Y + ports.indexOf(port) * 22];
  },
  draw() {
    this.canvas.querySelectorAll('.node').forEach((x) => x.remove());
    for (const n of this.spec.nodes) {
      const T = TYPES[n.type];
      const el = h('div', { class: 'node' + (n.id === this.sel ? ' on' : ''), style: { left: n.x + 'px', top: n.y + 'px', width: NW + 'px', borderTopColor: T.color }, 'data-id': n.id, tabindex: 0, 'aria-label': T.label + ' node' },
        h('div', { class: 'node-head' }, T.label), h('div', { class: 'node-sub' }, this.summary(n)));
      T.ports.forEach((p, i) => el.append(h('div', { class: 'port in', title: p === 'in' ? 'input' : p === 'bg' ? 'background (bottom)' : 'foreground (top)', 'data-port': p, style: { top: PORT_Y + i * 22 - 7 + 'px' } }, h('span', {}, p === 'in' ? '' : p))));
      if (n.type !== 'output') el.append(h('div', { class: 'port out', title: 'output: drag to an input', style: { top: PORT_Y - 7 + 'px' } }));
      el.addEventListener('pointerdown', (e) => this.nodeDown(e, n));
      this.canvas.append(el);
    }
    const maxX = Math.max(800, ...this.spec.nodes.map((n) => n.x + NW + 80)), maxY = Math.max(500, ...this.spec.nodes.map((n) => n.y + 160));
    this.canvas.style.width = maxX + 'px'; this.canvas.style.height = maxY + 'px';
    this.drawWires(); this.panel();
  },
  summary(n) { const p = n.params; return n.type === 'media' ? (p.src ? baseName(p.src) : 'choose media…') : n.type === 'text' ? '“' + p.text + '”' : n.type === 'merge' ? p.mode : n.type === 'blur' ? p.radius + ' px' : n.type === 'grade' ? (p.grade && p.grade.look) || 'custom' : n.type === 'color' ? p.color : n.type === 'key' ? p.color : n.type === 'mask' ? p.shape : ''; },
  drawWires(temp) {
    const s = this.svg; s.setAttribute('width', this.canvas.style.width); s.setAttribute('height', this.canvas.style.height); s.innerHTML = '';
    const curve = ([x1, y1], [x2, y2]) => `M${x1},${y1} C${x1 + 60},${y1} ${x2 - 60},${y2} ${x2},${y2}`;
    this.spec.wires.forEach((wr, i) => {
      const a = this.node(wr.from), b = this.node(wr.to); if (!a || !b) return;
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', curve(this.portPos(a, null, true), this.portPos(b, wr.port, false)));
      p.setAttribute('class', 'wire'); p.addEventListener('click', () => { this.push(); this.spec.wires.splice(i, 1); this.drawWires(); this.preview(); });
      p.append(document.createElementNS('http://www.w3.org/2000/svg', 'title')); p.firstChild.textContent = 'Click to disconnect'; s.append(p);
    });
    if (temp) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', curve(temp[0], temp[1])); p.setAttribute('class', 'wire temp'); s.append(p); }
  },
  nodeDown(e, n) {
    e.stopPropagation(); const r = this.canvas.getBoundingClientRect();
    if (e.target.classList.contains('out')) {   // start a wire
      const from = this.portPos(n, null, true);
      const mv = (ev) => this.drawWires([from, [ev.clientX - r.left, ev.clientY - r.top]]);
      const up = (ev) => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
        const t = document.elementFromPoint(ev.clientX, ev.clientY), port = t && t.closest('.port.in'), target = port && port.closest('.node');
        if (port && target && target.dataset.id !== n.id) this.connect(n.id, target.dataset.id, port.dataset.port); else this.drawWires(); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); return;
    }
    if (this.sel !== n.id) { this.sel = n.id; this.draw(); this.preview(); }
    const x0 = e.clientX, y0 = e.clientY, ox = n.x, oy = n.y; let pushed = false;
    const el = this.canvas.querySelector(`.node[data-id="${n.id}"]`);
    const mv = (ev) => { if (!pushed) { this.push(); pushed = true; } n.x = Math.max(0, Math.round(ox + ev.clientX - x0)); n.y = Math.max(0, Math.round(oy + ev.clientY - y0)); el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; this.drawWires(); };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (pushed) this.draw(); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  },
  connect(from, to, port) {
    const reach = (a, b) => a === b || this.spec.wires.some((x) => x.from === a && reach(x.to, b));   // would it make a loop?
    if (reach(to, from)) return Studio.toast('That would make a loop');
    this.push(); this.spec.wires = this.spec.wires.filter((x) => !(x.to === to && x.port === port)); this.spec.wires.push({ from, to, port });
    this.drawWires(); this.preview();
  },

  // ------------------------------------------------------------ preview + inspector
  clean() { return deep(this.spec); },
  preview() {
    const id = (this._req = (this._req || 0) + 1), target = this.sel && this.node(this.sel) ? this.sel : null;
    clearTimeout(this._pt); this._pt = setTimeout(() => {
      Studio.api('nodes_preview', this.clean(), this.t, target, 480).then((u) => { if (id === this._req) { this.img.src = u; this.prevNote.textContent = target ? `Showing: ${TYPES[this.node(target).type].label} node` : 'Showing: Output'; } })
        .catch((e) => { if (id === this._req) { this.img.removeAttribute('src'); this.prevNote.textContent = String(e.message || e).replace(/^ValueError: /, ''); } });
    }, 150);
  },
  panel() {
    const s = this.side; s.innerHTML = ''; const n = this.sel && this.node(this.sel);
    if (!n) { s.append(h('h4', {}, 'Graph'), h('div', { class: 'hint' }, 'Sources (Media, Colour, Gradient, Text) feed operations (Blur, Grade, Transform, Chroma key, Mask) and Merge nodes, ending at Output. Drag from a node\'s right dot to another node\'s left dot to connect; click a wire to remove it. Drag pictures or videos from the shelf here to add Media nodes.')); return; }
    const p = n.params, set = (k, num) => (v) => { if (this._pf !== n.id + k) { this.push(); this._pf = n.id + k; } p[k] = num ? Number(v) : v; this.preview(); const sub = this.canvas.querySelector(`.node[data-id="${n.id}"] .node-sub`); if (sub) sub.textContent = this.summary(n); };
    s.append(h('h4', {}, TYPES[n.type].label));
    if (n.type === 'media') s.append(h('div', { class: 'hint' }, p.src ? baseName(p.src) : 'No media yet'), h('div', { class: 'row' }, UI.btn('Choose…', async () => { const f = await Studio.pickFromShelf(['image', 'video'], 'Media for this node'); if (f) { this.push(); p.src = f; this.draw(); this.preview(); } }),
      UI.btn(p.fill ? 'Fill frame' : 'Fit inside', () => { set('fill')(!p.fill); this.panel(); }, 'Crop to fill the frame, or fit inside it')));
    if (n.type === 'color') s.append(UI.color('Colour', p.color, set('color')));
    if (n.type === 'gradient') s.append(UI.color('From', p.from, set('from')), UI.color('To', p.to, set('to')), UI.btn(p.horizontal ? 'Horizontal' : 'Vertical', () => { set('horizontal')(!p.horizontal); this.panel(); }));
    if (n.type === 'text') s.append(UI.text('Text', p.text, set('text'), true), UI.range('Size', 10, 400, 1, p.size, set('size', true)), UI.color('Colour', p.color, set('color')),
      UI.range('Across', 0, 1, 0.01, p.x, set('x', true)), UI.range('Down', 0, 1, 0.01, p.y, set('y', true)), h('div', { class: 'row' }, UI.btn('Bold', () => { set('bold')(!p.bold); this.panel(); }, 'Bold', p.bold ? 'on' : ''), UI.btn('Shadow', () => { set('shadow')(!p.shadow); this.panel(); }, 'Shadow', p.shadow ? 'on' : '')));
    if (n.type === 'blur') s.append(UI.range('Radius', 0, 60, 0.5, p.radius, set('radius', true)));
    if (n.type === 'grade') s.append(...Grade.panel(p.grade || (p.grade = {}), (g, rebuild) => { if (this._pf !== n.id + 'g') { this.push(); this._pf = n.id + 'g'; } p.grade = g; this.preview(); if (rebuild) this.panel(); }));
    if (n.type === 'transform') s.append(UI.range('Scale', 0.05, 3, 0.01, p.scale, set('scale', true)), UI.range('Across', 0, 1, 0.01, p.x, set('x', true)), UI.range('Down', 0, 1, 0.01, p.y, set('y', true)),
      UI.range('Rotate°', -180, 180, 1, p.rotate, set('rotate', true)), UI.range('Opacity', 0, 1, 0.01, p.opacity, set('opacity', true)));
    if (n.type === 'key') s.append(UI.color('Key colour', p.color, set('color')), UI.range('Similarity', 0.01, 1, 0.01, p.similarity, set('similarity', true)), UI.range('Edge blend', 0, 1, 0.01, p.blend, set('blend', true)),
      h('div', { class: 'hint' }, 'Removes this colour (a green or blue screen) so what is behind shows through.'));
    if (n.type === 'mask') s.append(UI.select('Shape', p.shape, ['ellipse', 'rect'], set('shape')), UI.range('Centre across', 0, 1, 0.01, p.x, set('x', true)), UI.range('Centre down', 0, 1, 0.01, p.y, set('y', true)),
      UI.range('Width', 0.05, 1.5, 0.01, p.w, set('w', true)), UI.range('Height', 0.05, 1.5, 0.01, p.h, set('h', true)), UI.range('Feather', 0, 0.3, 0.01, p.feather, set('feather', true)),
      UI.btn(p.invert ? 'Inverted' : 'Invert', () => { set('invert')(!p.invert); this.panel(); }, 'Keep the outside instead', p.invert ? 'on' : ''));
    if (n.type === 'merge') s.append(UI.select('Mode', p.mode, ['over', 'add', 'multiply', 'screen', 'overlay', 'difference', 'lighten', 'darken'], set('mode')), UI.range('Opacity', 0, 1, 0.01, p.opacity, set('opacity', true)),
      h('div', { class: 'hint' }, 'bg = bottom layer, fg = top layer.'));
    s.append(h('div', { class: 'row' }, UI.btn('Preview Output', () => { this.sel = null; this.draw(); this.preview(); })));
  },

  // ------------------------------------------------------------ files
  async open(path, info) { this.spec = { width: 1280, height: 720, fps: 30, duration: 5, nodes: [], wires: [], ...info.data }; this.name = stem(path); this.sel = null; this.undoS = []; this.refresh(); },
  save() { return Studio.saveAs(this.name + '.dpnodes', (n) => Studio.api('save_json', this.spec, n.replace(/\.[^.]*$/, '') + '.dpnodes')); },
  async export() {
    const v = await Studio.ask('Export', [{ key: 'name', label: 'File name', value: this.name }, { key: 'fmt', label: 'Format', value: 'mp4', options: [{ value: 'mp4', label: 'MP4 video' }, { value: 'gif', label: 'Animated GIF' }, { value: 'png', label: 'PNG still (at the preview time)' }] }]);
    if (!v) return null; const name = v.name.replace(/\.[^.]+$/, '') + '.' + v.fmt;
    const r = await Studio.run('Rendering ' + name, () => Studio.api('render_nodes', { ...this.clean(), still_at: this.t }, name)); Studio.refreshShelf(true); Studio.toast('Rendered ' + baseName(r.path)); return r;
  },
  async sendToVideo() { const r = await Studio.run('Rendering for the video editor', () => Studio.api('render_nodes', this.clean(), this.name + '.mp4')); Studio.refreshShelf(true); Studio.sendTo(r.path, 'video'); },
};
Studio.register('nodes', N);
})();
