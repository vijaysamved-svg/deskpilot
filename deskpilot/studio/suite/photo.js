/* Photo editor: layered raster editing on canvas. */
'use strict';
(() => {
const ADJ0 = { brightness: 100, contrast: 100, saturate: 100, hue: 0, blur: 0, grayscale: 0, sepia: 0, invert: 0 };
const PRESETS = {
  None: ADJ0, Auto: { ...ADJ0, brightness: 104, contrast: 112, saturate: 115 }, Vivid: { ...ADJ0, contrast: 118, saturate: 145 },
  Mono: { ...ADJ0, grayscale: 100, contrast: 115 }, Warm: { ...ADJ0, sepia: 25, saturate: 115, hue: -8 }, Cool: { ...ADJ0, hue: 12, saturate: 95, brightness: 102 },
  Vintage: { ...ADJ0, sepia: 45, contrast: 90, brightness: 105, saturate: 80 }, Fade: { ...ADJ0, contrast: 80, brightness: 110, saturate: 75 },
  Drama: { ...ADJ0, contrast: 140, saturate: 85, brightness: 92 },
};
const BLENDS = ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
const TOOLS = [
  ['move', '✥', 'Move layer (V)', 'v', 'Select'], ['select', '⬚', 'Rectangle select (M)', 'm', 'Select'], ['esel', '◌', 'Ellipse select', '', 'Select'],
  ['lasso', '➰', 'Lasso: draw a selection freehand (L)', 'l', 'Select'], ['plasso', '⬠', 'Polygon lasso: click corners, double-click to close', '', 'Select'],
  ['wand', '✧', 'Erase similar colour (W)', 'w', 'Select'], ['crop', '⌗', 'Crop (C)', 'c', 'Select'],
  ['brush', '✎', 'Brush (B)', 'b', 'Paint'], ['pencil', '✏', 'Pencil: hard pixel edges (P)', 'p', 'Paint'], ['eraser', '⌫', 'Eraser (E)', 'e', 'Paint'],
  ['fill', '◧', 'Fill selection or layer (G)', 'g', 'Paint'], ['gradient', '▤', 'Gradient: drag a line (D)', 'd', 'Paint'],
  ['clone', '⎘', 'Clone stamp: Alt-click a source, then paint (S)', 's', 'Retouch'], ['heal', '✚', 'Spot healing: paint over blemishes (J)', 'j', 'Retouch'],
  ['dodge', '◔', 'Dodge: lighten (O)', 'o', 'Retouch'], ['burn', '◕', 'Burn: darken', '', 'Retouch'], ['blur', '≋', 'Blur brush', '', 'Retouch'],
  ['sharpen', '△', 'Sharpen brush', '', 'Retouch'], ['smudge', '☝', 'Smudge: push colours around', '', 'Retouch'],
  ['text', 'T', 'Text (T)', 't', 'Add'], ['rect', '▭', 'Rectangle (U)', 'u', 'Add'], ['ellipse', '◯', 'Ellipse', '', 'Add'], ['line', '╱', 'Line (Shift = straight angles)', '', 'Add'],
  ['picker', '⊙', 'Pick colour (I)', 'i', 'View'], ['zoom', '🔍', 'Zoom: click to zoom in, Alt-click out (Z)', 'z', 'View'], ['hand', '✋', 'Hand: drag to scroll (H)', 'h', 'View']];
const PAINTERS = ['brush', 'eraser', 'pencil', 'clone', 'heal', 'dodge', 'burn', 'blur', 'sharpen', 'smudge'];

const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const cloneCanvas = (src) => { const c = newCanvas(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0); return c; };
const loadImg = async (url) => {
  const i = new Image();
  await new Promise((ok, bad) => { i.onload = ok; i.onerror = () => bad(new Error('could not load image')); i.src = url; });
  if (i.decode) await Promise.race([i.decode().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
  return i;
};
const filterOf = (a) => `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturate}%) hue-rotate(${a.hue}deg) blur(${a.blur}px) grayscale(${a.grayscale}%) sepia(${a.sepia}%) invert(${a.invert}%)`;
const isPlain = (a) => Object.keys(ADJ0).every((k) => a[k] === ADJ0[k]);

const P = {
  doc: null, sel: 0, tool: 'move', zoom: 1, color: '#ff7a1a', color2: '#ffffff', size: 24, hardness: 0.8, flow: 1, tol: 32,
  undoS: [], redoS: [], marquee: null, path: null, name: 'Untitled',

  mount(el) {
    this.el = el;
    const bar = h('div', { class: 'bar' },
      h('span', { class: 'title' }, 'Photo'),
      UI.btn('New', () => this.newDoc()), UI.btn('Open', () => this.openFromShelf()), UI.btn('Add image', () => this.addImageFromShelf(), 'Add an image from the shelf as a new layer'),
      UI.btn('Save', () => this.save(), 'Save layered project (.dpphoto)'), UI.btn('Export', () => this.export(), 'Export PNG / JPG / PDF to the project', 'primary'), UI.sep(),
      UI.btn('↶', () => this.undo(), 'Undo (Ctrl+Z)'), UI.btn('↷', () => this.redo(), 'Redo (Ctrl+Y)'), UI.sep(),
      UI.btn('⟲', () => this.rotateDoc(-90), 'Rotate image left'), UI.btn('⟳', () => this.rotateDoc(90), 'Rotate image right'),
      UI.btn('⇋', () => this.flipDoc(true), 'Flip horizontal'), UI.btn('⇵', () => this.flipDoc(false), 'Flip vertical'),
      UI.btn('Resize…', () => this.resizeDoc()), UI.btn('Canvas…', () => this.canvasSize()), UI.sep(),
      UI.btn('−', () => this.setZoom(this.zoom / 1.25), 'Zoom out'), this.zoomLbl = h('span', { class: 'hint' }, '100%'), UI.btn('+', () => this.setZoom(this.zoom * 1.25), 'Zoom in'),
      UI.btn('Fit', () => this.fit()), h('div', { class: 'grow' }), this.info = h('span', { class: 'hint' }, ''), UI.btn('Send to…', (e) => this.sendMenu(e), 'Use this image in another tool'));
    this.toolsEl = h('div', { class: 'tools' }, TOOLS.map(([id, ic, tt, , grp], i) => [i && TOOLS[i - 1][4] !== grp ? h('hr', { style: { margin: '3px 2px' } }) : '',
      h('button', { 'data-tool': id, title: tt, 'aria-label': tt, onclick: () => this.setTool(id) }, ic)]),
      h('hr'), this.sw1 = h('input', { type: 'color', value: this.color, title: 'Main colour', oninput: (e) => (this.color = e.target.value) }),
      this.sw2 = h('input', { type: 'color', value: this.color2, title: 'Second colour', oninput: (e) => (this.color2 = e.target.value) }),
      h('button', { title: 'Swap colours (X)', onclick: () => this.swapColors() }, '⇄'));
    this.canvas = h('canvas', { class: 'checker', style: { display: 'block', imageRendering: 'auto' } });
    this.over = h('canvas', { style: { position: 'absolute', left: 0, top: 0, pointerEvents: 'none' } });
    this.textEdit = null;
    this.wrap = h('div', { style: { position: 'relative', margin: '30px auto', width: 'max-content' } }, this.canvas, this.over);
    this.stage = h('div', { class: 'stage' }, this.wrap);
    this.side = h('div', { class: 'side' });
    el.append(bar, h('div', { class: 'work' }, this.toolsEl, this.stage, this.side));
    this.canvas.addEventListener('pointerdown', (e) => this.down(e));
    this.canvas.addEventListener('pointermove', (e) => this.moveEv(e));
    this.canvas.addEventListener('pointermove', (e) => this.showInfo(e));
    this.canvas.addEventListener('pointerup', (e) => this.up(e));
    this.canvas.addEventListener('dblclick', (e) => this.dbl(e));
    this.stage.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
    this.blank(1600, 1000, '#ffffff');
    this.setTool('brush');
  },

  // ------------------------------------------------------------- document
  blank(w, h, bg) {
    const c = newCanvas(w, h);
    if (bg && bg !== 'transparent') { const x = c.getContext('2d'); x.fillStyle = bg; x.fillRect(0, 0, w, h); }
    this.doc = { w, h, layers: [this.layer('Background', c)] };
    this.sel = 0; this.undoS = []; this.redoS = []; this.marquee = null; this.name = 'Untitled';
    this.fit(); this.panel();
  },
  layer(name, cv, extra = {}) { return { id: uid(), name, kind: 'pixel', cv, x: 0, y: 0, opacity: 1, blend: 'source-over', visible: true, adj: { ...ADJ0 }, ...extra }; },
  get L() { return this.doc.layers[this.sel]; },
  async newDoc() {
    const v = await Studio.ask('New image', [{ key: 'preset', label: 'Size', value: '1920x1080', options: [
      { value: '1920x1080', label: 'Full HD 1920 × 1080' }, { value: '1080x1080', label: 'Square post 1080 × 1080' }, { value: '1080x1350', label: 'Portrait post 1080 × 1350' },
      { value: '1080x1920', label: 'Story 1080 × 1920' }, { value: '1240x1754', label: 'A4 poster (150 dpi) 1240 × 1754' }, { value: '1280x720', label: 'Thumbnail 1280 × 720' }, { value: 'custom', label: 'Custom…' }] },
      { key: 'w', label: 'Custom width', type: 'number', value: 1600 }, { key: 'h', label: 'Custom height', type: 'number', value: 1000 },
      { key: 'bg', label: 'Background', value: '#ffffff', options: [{ value: '#ffffff', label: 'White' }, { value: '#000000', label: 'Black' }, { value: 'transparent', label: 'Transparent' }] }]);
    if (!v) return;
    const [w, hh] = v.preset === 'custom' ? [v.w, v.h] : v.preset.split('x').map(Number);
    this.blank(clamp(w, 16, 12000), clamp(hh, 16, 12000), v.bg);
  },
  async open(path, info) {
    if (extOf(path) === 'dpphoto') return this.loadProject(info.data, path);
    if (info.kind === 'raw') return this.develop(path, info);
    const img = await loadImg(Studio.url(path));
    const c = newCanvas(img.naturalWidth, img.naturalHeight); c.getContext('2d').drawImage(img, 0, 0);
    this.doc = { w: c.width, h: c.height, layers: [this.layer(baseName(path), c)] };
    this.sel = 0; this.undoS = []; this.redoS = []; this.marquee = null; this.name = stem(path);
    this.fit(); this.panel();
  },
  async develop(path, info) {   // camera RAW: develop with a live preview, then edit the result as a normal picture
    const s = { exposure: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0, contrast: 0, saturation: 1, sharpen: 0.2, wb: 'camera' };
    const img = h('img', { src: info.preview, alt: 'RAW preview', style: { maxWidth: '62vw', maxHeight: '56vh', display: 'block', background: '#000' } });
    let pending = 0, req = 0;
    const prev = () => { clearTimeout(pending); pending = setTimeout(() => { const id = ++req; Studio.api('raw_preview', path, s, 900).then((u) => { if (id === req) img.src = u; }).catch((e) => Studio.toast(String(e.message || e), true)); }, 120); };
    const set = (k) => (v) => { s[k] = v; prev(); };
    const body = h('div', { style: { display: 'flex', gap: '14px', alignItems: 'flex-start' } }, img, h('div', { class: 'list', style: { width: '260px', gap: '4px' } },
      h('div', { class: 'hint' }, `${baseName(path)} · ${info.width} × ${info.height} · ${info.colors}`),
      UI.select('White balance', s.wb, [{ value: 'camera', label: 'As shot (camera)' }, { value: 'auto', label: 'Auto' }], set('wb')),
      UI.range('Temperature', -1, 1, 0.01, 0, set('temperature')), UI.range('Tint', -1, 1, 0.01, 0, set('tint')), UI.range('Exposure', -3, 3, 0.05, 0, set('exposure')),
      UI.range('Highlights', 0, 1, 0.01, 0, set('highlights')), UI.range('Shadows', -1, 1, 0.01, 0, set('shadows')), UI.range('Contrast', -1, 1, 0.01, 0, set('contrast')),
      UI.range('Saturation', 0, 2, 0.01, 1, set('saturation')), UI.range('Sharpen', 0, 1, 0.01, 0.2, set('sharpen')),
      h('div', { class: 'hint' }, 'The preview is half size for speed. Open develops at full quality.')));
    const v = await Studio.modal('Develop RAW', body, [['Cancel', null], ['Save 16-bit TIFF', 'tif'], ['Open in Photo', 'png']]);
    if (!v) return;
    const r = await Studio.run('Developing at full quality', () => Studio.api('raw_export', path, s, stem(path) + '-developed.' + v));
    Studio.refreshShelf(true);
    if (v === 'tif') return Studio.toast('Saved ' + baseName(r.path) + ' (16-bit, for printing or archiving)');
    await this.open(r.path, { kind: 'image' }); this.name = stem(path); Studio.toast('Developed ' + baseName(path) + ': edit away');
  },
  async openFromShelf() { const p = await Studio.pickFromShelf(['image', 'raw', 'dpphoto'], 'Open an image or camera RAW'); if (p) Studio.open(p, 'photo'); },
  async addImageFromShelf() { const p = await Studio.pickFromShelf(['image'], 'Add an image as a layer'); if (p) this.accept(p, 'image'); },
  async accept(path, kind) {
    if (kind !== 'image') return Studio.toast('The photo editor takes images');
    const img = await loadImg(Studio.url(path));
    this.push();
    let w = img.naturalWidth, hh = img.naturalHeight;
    const k = Math.min(1, (this.doc.w * 0.9) / w, (this.doc.h * 0.9) / hh); w *= k; hh *= k;
    const c = newCanvas(w, hh); c.getContext('2d').drawImage(img, 0, 0, w, hh);
    const L = this.layer(baseName(path), c, { x: Math.round((this.doc.w - w) / 2), y: Math.round((this.doc.h - hh) / 2) });
    this.doc.layers.splice(this.sel + 1, 0, L); this.sel++;
    this.render(); this.panel(); this.setTool('move');
  },
  async loadProject(data, path) {
    const layers = [];
    for (const l of data.layers) {
      const img = await loadImg(l.data); const c = newCanvas(img.naturalWidth, img.naturalHeight); c.getContext('2d').drawImage(img, 0, 0);
      let mask = null;
      if (l.mask) { const mi = await loadImg(l.mask); mask = newCanvas(mi.naturalWidth, mi.naturalHeight); mask.getContext('2d').drawImage(mi, 0, 0); }
      const { data: _, mask: __, ...meta } = l; layers.push({ ...meta, cv: c, mask, adj: { ...ADJ0, ...(l.adj || {}) } });
    }
    this.doc = { w: data.w, h: data.h, layers }; this.sel = layers.length - 1; this.undoS = []; this.redoS = []; this.name = stem(path);
    this.fit(); this.panel();
  },
  projectJSON() {
    return { w: this.doc.w, h: this.doc.h, layers: this.doc.layers.map(({ cv, mask, ...m }) => ({ ...m, data: cv.toDataURL('image/png'), mask: mask ? mask.toDataURL('image/png') : null })) };
  },
  save() { return Studio.saveAs(this.name + '.dpphoto', (n) => Studio.api('save_json', this.projectJSON(), n.endsWith('.dpphoto') ? n : n + '.dpphoto')); },
  async export(fmtName) {
    const v = await Studio.ask('Export image', [{ key: 'name', label: 'File name', value: fmtName || this.name + '.png' },
      { key: 'fmt', label: 'Format', value: 'png', options: ['png', 'jpg', 'webp', 'pdf'] }]);
    if (!v) return null;
    const name = v.name.replace(/\.[^.]+$/, '') + '.' + v.fmt;
    const r = await Studio.run('Exporting ' + name, () => Studio.api('save_data', this.flatten().toDataURL('image/png'), name));
    Studio._bust = Date.now(); Studio.refreshShelf(true); Studio.toast('Exported ' + baseName(r.path));
    return r;
  },
  async sendMenu(e) {
    const go = async (ed) => {
      const r = await Studio.run('Exporting', () => Studio.api('save_data', this.flatten().toDataURL('image/png'), (this.name || 'image') + '-edit.png'));
      Studio.refreshShelf(true); await Studio.sendTo(r.path, ed);
    };
    Studio.menu(e.clientX, e.clientY + 10, [{ label: 'Export as PNG and add to…' }, ...['video', 'vector', 'motion', 'pdf', 'docs'].map((k) => ({ label: EDITOR_NAMES[k], on: () => go(k) }))]);
  },
  flatten() {
    const c = newCanvas(this.doc.w, this.doc.h), x = c.getContext('2d');
    for (const L of this.doc.layers) this.drawLayer(x, L);
    return c;
  },
  drawLayer(x, L) {
    if (!L.visible) return;
    let src = L.cv;
    if (L.mask && !L.maskOff) {   // layer mask: opaque = visible, cleared = hidden
      src = cloneCanvas(L.cv); const t = src.getContext('2d'); t.globalCompositeOperation = 'destination-in'; t.drawImage(L.mask, 0, 0);
    }
    x.save(); x.globalAlpha = L.opacity; x.globalCompositeOperation = L.blend;
    if (!isPlain(L.adj)) x.filter = filterOf(L.adj);
    x.drawImage(src, L.x, L.y); x.restore();
  },
  addMask(kind = 'all') {
    const L = this.L; this.push();
    const m = newCanvas(L.cv.width, L.cv.height), x = m.getContext('2d');
    if (kind === 'all') { x.fillStyle = '#fff'; x.fillRect(0, 0, m.width, m.height); }
    else {
      const g = kind === 'fade-down' ? x.createLinearGradient(0, 0, 0, m.height) : kind === 'fade-up' ? x.createLinearGradient(0, m.height, 0, 0)
        : kind === 'fade-right' ? x.createLinearGradient(0, 0, m.width, 0) : kind === 'fade-left' ? x.createLinearGradient(m.width, 0, 0, 0)
        : x.createRadialGradient(m.width / 2, m.height / 2, Math.min(m.width, m.height) * 0.2, m.width / 2, m.height / 2, Math.max(m.width, m.height) * 0.6);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, m.width, m.height);
    }
    if (this.marquee && kind === 'all') { const q = this.norm(this.marquee); x.clearRect(0, 0, m.width, m.height); x.fillStyle = '#fff'; x.fillRect(q.x - L.x, q.y - L.y, q.w, q.h); }
    L.mask = m; this.maskEdit = true; this.render(); this.panel();
  },
  applyMask() {
    const L = this.L; if (!L.mask) return; this.push();
    const c = cloneCanvas(L.cv), t = c.getContext('2d'); t.globalCompositeOperation = 'destination-in'; t.drawImage(L.mask, 0, 0);
    L.cv = c; L.mask = null; this.maskEdit = false; this.render(); this.panel();
  },
  // curves & levels: one lookup table per channel, applied to the layer's pixels
  lut(o) {
    const pts = (ch) => [[0, 0], [64, 64 + (o[ch + 'sh'] || 0)], [128, 128 + (o[ch + 'mid'] || 0)], [192, 192 + (o[ch + 'hi'] || 0)], [255, 255]];
    const curve = (P) => {
      const out = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        let k = 0; while (k < P.length - 2 && i > P[k + 1][0]) k++;
        const [x0, y0] = P[k], [x1, y1] = P[k + 1], u = (i - x0) / (x1 - x0), e = u * u * (3 - 2 * u);
        out[i] = y0 + (y1 - y0) * (0.5 * u + 0.5 * e);
      }
      return out;
    };
    const all = curve(pts('')), lv = new Uint8ClampedArray(256), g = 1 / Math.max(0.1, o.gamma || 1), bp = o.black || 0, wp = Math.max(bp + 1, o.white ?? 255);
    for (let i = 0; i < 256; i++) lv[i] = 255 * Math.pow(clamp((i - bp) / (wp - bp), 0, 1), g);
    return ['r', 'g', 'b'].map((ch) => { const c = curve(pts(ch)), t = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) t[i] = c[clamp(Math.round(all[lv[i]]), 0, 255)]; return t; });
  },
  applyLut(canvas, luts) {
    const x = canvas.getContext('2d'), im = x.getImageData(0, 0, canvas.width, canvas.height), d = im.data, [R, G, B] = luts;
    for (let i = 0; i < d.length; i += 4) { d[i] = R[d[i]]; d[i + 1] = G[d[i + 1]]; d[i + 2] = B[d[i + 2]]; }
    x.putImageData(im, 0, 0);
  },
  autoLevels(L) {
    const d = L.cv.getContext('2d').getImageData(0, 0, L.cv.width, L.cv.height).data, hist = new Uint32Array(256); let n = 0;
    for (let i = 0; i < d.length; i += 16) if (d[i + 3] > 10) { hist[Math.round(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2])]++; n++; }
    let a = 0, lo = 0, hi = 255;
    for (; lo < 255 && (a += hist[lo]) < n * 0.005; lo++);
    a = 0; for (; hi > 0 && (a += hist[hi]) < n * 0.005; hi--);
    return { black: lo, white: Math.max(lo + 10, hi), gamma: 1 };
  },
  async grade() {
    const L = this.L; if (L.kind !== 'pixel') return Studio.toast('Grading works on picture layers (merge text or shapes first)');
    const orig = cloneCanvas(L.cv), g = {};
    let pending = 0;
    const prev = () => { cancelAnimationFrame(pending); pending = requestAnimationFrame(() => { L.cv = cloneCanvas(orig); if (!Grade.neutral(g)) Grade.applyToCanvas(L.cv, g); this.render(); }); };
    const body = h('div', { class: 'list', style: { gap: '6px', minWidth: '380px' } });
    const build = () => { body.innerHTML = ''; body.append(...Grade.panel(g, (gg, rebuild) => { prev(); if (rebuild) build(); })); };
    build();
    const snap = this.snapshot(); snap.layers[this.sel].cv = cloneCanvas(orig); this.undoS.push(snap); this.redoS = [];
    const ok = await Studio.modal('Colour grade', body, [['Cancel', false], ['Apply', true]]);
    if (!ok) { L.cv = orig; this.undoS.pop(); }
    this.render(); this.panel();
  },
  async curves() {
    const L = this.L; if (L.kind !== 'pixel') return Studio.toast('Curves work on picture layers (merge text or shapes first)');
    const o = { black: 0, white: 255, gamma: 1 }, orig = cloneCanvas(L.cv); let ch = '';
    const prev = () => { L.cv = cloneCanvas(orig); this.applyLut(L.cv, this.lut(o)); this.render(); };
    const body = h('div', { class: 'list', style: { gap: '6px', minWidth: '360px' } });
    const build = () => {
      body.innerHTML = '';
      body.append(h('b', {}, 'Levels'), UI.range('Black point', 0, 250, 1, o.black, (v) => { o.black = v; prev(); }),
        UI.range('Midtones (gamma)', 0.2, 3, 0.01, o.gamma, (v) => { o.gamma = v; prev(); }), UI.range('White point', 5, 255, 1, o.white, (v) => { o.white = v; prev(); }),
        h('div', { class: 'row' }, UI.btn('Auto levels', () => { Object.assign(o, this.autoLevels({ cv: orig })); prev(); build(); }),
          UI.btn('Reset', () => { for (const k of Object.keys(o)) delete o[k]; Object.assign(o, { black: 0, white: 255, gamma: 1 }); prev(); build(); })),
        h('b', {}, 'Curves'), UI.select('Channel', ch, [{ value: '', label: 'RGB (all)' }, { value: 'r', label: 'Red' }, { value: 'g', label: 'Green' }, { value: 'b', label: 'Blue' }], (v) => { ch = v; build(); }),
        UI.range('Shadows', -64, 64, 1, o[ch + 'sh'] || 0, (v) => { o[ch + 'sh'] = v; prev(); }), UI.range('Midtones', -64, 64, 1, o[ch + 'mid'] || 0, (v) => { o[ch + 'mid'] = v; prev(); }),
        UI.range('Highlights', -64, 64, 1, o[ch + 'hi'] || 0, (v) => { o[ch + 'hi'] = v; prev(); }),
        h('div', { class: 'hint' }, 'Shown live on the image. For more punch try Shadows -20 and Highlights +20.'));
    };
    build();
    const snap = this.snapshot(); snap.layers[this.sel].cv = cloneCanvas(orig); this.undoS.push(snap); this.redoS = [];
    const ok = await Studio.modal('Curves & levels', body, [['Cancel', false], ['Apply', true]]);
    if (!ok) { L.cv = orig; this.undoS.pop(); }
    this.render(); this.panel();
  },

  // ------------------------------------------------------------- view
  setZoom(z) { this.zoom = clamp(z, 0.05, 16); this.sizeView(); },
  fit() {
    if (!this.doc) return;
    const r = this.stage.getBoundingClientRect();
    const w = r.width || 900, hh = r.height || 600;
    this.zoom = clamp(Math.min((w - 60) / this.doc.w, (hh - 60) / this.doc.h), 0.05, 1); this.sizeView();
  },
  resize() { if (this.doc) this.fit(); },
  sizeView() {
    for (const c of [this.canvas, this.over]) { c.width = this.doc.w; c.height = this.doc.h; c.style.width = this.doc.w * this.zoom + 'px'; c.style.height = this.doc.h * this.zoom + 'px'; }
    this.zoomLbl.textContent = Math.round(this.zoom * 100) + '%';
    this.render();
  },
  render() {
    const x = this.canvas.getContext('2d'); x.clearRect(0, 0, this.doc.w, this.doc.h);
    for (const L of this.doc.layers) this.drawLayer(x, L);
    this.drawOver();
    this.info.textContent = `${this.doc.w} × ${this.doc.h} px · ${this.doc.layers.length} layers`;
  },
  drawOver(extra) {
    const o = this.over.getContext('2d'); o.clearRect(0, 0, this.doc.w, this.doc.h);
    const lw = 1.5 / this.zoom;
    const L = this.L;
    if (L && this.tool === 'move') { o.strokeStyle = 'rgba(90,169,255,.9)'; o.lineWidth = lw; o.setLineDash([6 / this.zoom, 4 / this.zoom]); o.strokeRect(L.x, L.y, L.cv.width, L.cv.height); }
    if (this.lassoPts && this.lassoPts.length) { o.setLineDash([4 / this.zoom, 3 / this.zoom]); o.lineWidth = lw; o.strokeStyle = '#fff'; o.beginPath(); this.lassoPts.forEach(([x, y], i) => (i ? o.lineTo(x, y) : o.moveTo(x, y))); if (this.lassoHover) o.lineTo(this.lassoHover.x, this.lassoHover.y); o.stroke(); }
    if (this.marquee && this.selPoly) { o.setLineDash([6 / this.zoom, 4 / this.zoom]); o.lineWidth = lw; o.strokeStyle = '#fff'; this.selPath(o); o.stroke(); o.strokeStyle = '#000'; o.lineDashOffset = 5 / this.zoom; this.selPath(o); o.stroke(); o.lineDashOffset = 0; }
    if (this.cloneSrc && ['clone'].includes(this.tool)) { o.setLineDash([]); o.strokeStyle = '#ff7a1a'; o.lineWidth = 2 / this.zoom; o.beginPath(); o.moveTo(this.cloneSrc.x - 8 / this.zoom, this.cloneSrc.y); o.lineTo(this.cloneSrc.x + 8 / this.zoom, this.cloneSrc.y); o.moveTo(this.cloneSrc.x, this.cloneSrc.y - 8 / this.zoom); o.lineTo(this.cloneSrc.x, this.cloneSrc.y + 8 / this.zoom); o.stroke(); }
    if (this.marquee && !this.selPoly) { const m = this.norm(this.marquee); o.setLineDash([6 / this.zoom, 4 / this.zoom]); o.lineWidth = lw; o.strokeStyle = '#fff'; o.strokeRect(m.x, m.y, m.w, m.h); o.strokeStyle = '#000'; o.lineDashOffset = 5 / this.zoom; o.strokeRect(m.x, m.y, m.w, m.h);
      if (this.tool === 'crop') { o.fillStyle = 'rgba(0,0,0,.5)'; o.setLineDash([]); o.fillRect(0, 0, this.doc.w, m.y); o.fillRect(0, m.y + m.h, this.doc.w, this.doc.h); o.fillRect(0, m.y, m.x, m.h); o.fillRect(m.x + m.w, m.y, this.doc.w, m.h); } }
    if (extra) extra(o);
  },
  selPath(ctx, dx = 0, dy = 0) {   // the selection as a path (for clipping, filling, clearing)
    ctx.beginPath();
    if (this.selPoly) this.selPoly.forEach(([x, y], i) => (i ? ctx.lineTo(x + dx, y + dy) : ctx.moveTo(x + dx, y + dy)));
    else { const m = this.norm(this.marquee); ctx.rect(m.x + dx, m.y + dy, m.w, m.h); }
    ctx.closePath();
  },
  setPoly(pts) { if (!pts || pts.length < 3) { this.selPoly = null; return; } this.selPoly = pts; const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    this.marquee = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; },
  deselect() { this.marquee = null; this.selPoly = null; this.drawOver(); this.panel(); },
  norm(m) { return { x: Math.round(Math.min(m.x, m.x + m.w)), y: Math.round(Math.min(m.y, m.y + m.h)), w: Math.round(Math.abs(m.w)), h: Math.round(Math.abs(m.h)) }; },
  pt(e) { const r = this.canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / this.zoom, y: (e.clientY - r.top) / this.zoom }; },

  // ------------------------------------------------------------- undo
  snapshot() { return { w: this.doc.w, h: this.doc.h, sel: this.sel, layers: this.doc.layers.map((l) => ({ ...l, adj: { ...l.adj }, text: l.text && { ...l.text }, cv: cloneCanvas(l.cv), mask: l.mask && cloneCanvas(l.mask) })) }; },
  restore(s) { this.doc = { w: s.w, h: s.h, layers: s.layers }; this.sel = Math.min(s.sel, s.layers.length - 1); this.sizeView(); this.panel(); },
  push(label) { const sn = this.snapshot(); sn.label = label || this.toolName(); this.undoS.push(sn); if (this.undoS.length > 25) this.undoS.shift(); this.redoS = []; this.histDirty = true; },
  undo() { if (!this.undoS.length) return; const cur = this.snapshot(); cur.label = this.undoS[this.undoS.length - 1].label; this.redoS.push(cur); this.restore(this.undoS.pop()); },
  redo() { if (!this.redoS.length) return; const cur = this.snapshot(); cur.label = this.redoS[this.redoS.length - 1].label; this.undoS.push(cur); this.restore(this.redoS.pop()); },
  toolName() { const t = TOOLS.find((x) => x[0] === this.tool); return t ? t[2].split(/[:(]/)[0].trim() : 'Edit'; },

  // ------------------------------------------------------------- tools
  setTool(t) {
    this.tool = t; $$('[data-tool]', this.toolsEl).forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    this.canvas.style.cursor = { move: 'move', picker: 'crosshair', text: 'text', zoom: 'zoom-in', hand: 'grab' }[t] || 'crosshair'; this.lassoPts = null;
    if (t !== 'crop' && t !== 'select') this.marquee = this.tool === 'select' ? this.marquee : this.marquee;
    this.panel(); this.drawOver();
  },
  swapColors() { [this.color, this.color2] = [this.color2, this.color]; this.sw1.value = this.color; this.sw2.value = this.color2; },
  key(e) {
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'd') { e.preventDefault(); this.deselect(); return; }
    if (e.ctrlKey && k === 'a') { e.preventDefault(); this.selPoly = null; this.marquee = { x: 0, y: 0, w: this.doc.w, h: this.doc.h }; this.drawOver(); return; }
    if (this.tool === 'plasso' && this.lassoPts && (k === 'enter' || k === 'escape')) { if (k === 'enter') this.setPoly(this.lassoPts); this.lassoPts = null; this.drawOver(); this.panel(); return; }
    if (e.ctrlKey && k === 'j') { e.preventDefault(); this.duplicate(); return; }
    if (e.ctrlKey) return;
    const t = TOOLS.find((x) => x[3] && x[3] === k); if (t) return this.setTool(t[0]);
    if (k === 'x') return this.swapColors();
    if (k === '[') { this.size = Math.max(1, this.size - 4); this.panel(); }
    if (k === ']') { this.size = Math.min(500, this.size + 4); this.panel(); }
    if (k === 'delete' || k === 'backspace') { if (this.marquee) this.clearSel(); else this.removeLayer(); }
    if (k === 'enter' && this.tool === 'crop' && this.marquee) this.crop();
    if (k.startsWith('arrow') && this.tool === 'move') { const d = e.shiftKey ? 10 : 1; this.push(); this.L.x += k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0; this.L.y += k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0; this.render(); }
  },
  hitLayer(p) {
    for (let i = this.doc.layers.length - 1; i >= 0; i--) {
      const L = this.doc.layers[i]; if (!L.visible) continue;
      const lx = Math.floor(p.x - L.x), ly = Math.floor(p.y - L.y);
      if (lx < 0 || ly < 0 || lx >= L.cv.width || ly >= L.cv.height) continue;
      if (L.cv.getContext('2d').getImageData(lx, ly, 1, 1).data[3] > 10) return i;
    }
    return -1;
  },
  ensurePixel() {
    if (this.L.kind === 'pixel' && this.L.cv.width >= this.doc.w && this.L.x <= 0 && this.L.y <= 0) return;
    if (this.L.kind === 'pixel') return;
    const L = this.layer('Paint', newCanvas(this.doc.w, this.doc.h)); this.doc.layers.splice(this.sel + 1, 0, L); this.sel++; this.panel();
  },
  down(e) {
    const p = this.pt(e); this.canvas.setPointerCapture(e.pointerId); this.drag = { start: p, last: p, moved: false };
    const t = this.tool;
    if (t === 'move') { const i = this.hitLayer(p); if (i >= 0 && !e.altKey && i !== this.sel) { this.sel = i; this.panel(); } this.push(); this.drag.ox = this.L.x; this.drag.oy = this.L.y; }
    else if (t === 'select' || t === 'crop' || t === 'esel') { this.selPoly = null; this.marquee = { x: p.x, y: p.y, w: 0, h: 0 }; }
    else if (t === 'lasso') { this.selPoly = null; this.marquee = null; this.lassoPts = [[p.x, p.y]]; }
    else if (t === 'plasso') { this.drag = null; if (!this.lassoPts) { this.selPoly = null; this.marquee = null; this.lassoPts = []; } this.lassoPts.push([p.x, p.y]); if (e.detail >= 2 && this.lassoPts.length > 2) { this.setPoly(this.lassoPts); this.lassoPts = null; this.panel(); } this.drawOver(); return; }
    else if (t === 'zoom') { this.drag = null; const r = this.stage.getBoundingClientRect(), before = [p.x, p.y]; this.setZoom(this.zoom * (e.altKey ? 1 / 1.5 : 1.5));
      this.stage.scrollLeft = before[0] * this.zoom - (e.clientX - r.left) + 30; this.stage.scrollTop = before[1] * this.zoom - (e.clientY - r.top) + 30; return; }
    else if (t === 'hand') { this.drag.sx = this.stage.scrollLeft; this.drag.sy = this.stage.scrollTop; this.drag.cx = e.clientX; this.drag.cy = e.clientY; this.canvas.style.cursor = 'grabbing'; }
    else if (t === 'gradient' || t === 'line') { this.push(t === 'line' ? 'Line' : 'Gradient'); }
    else if (t === 'clone' && e.altKey) { this.drag = null; this.cloneSrc = { x: p.x, y: p.y }; this.drawOver(); Studio.toast('Clone source set: now paint where it should go'); return; }
    else if (t === 'clone' && !this.cloneSrc) { this.drag = null; Studio.toast('Alt-click the spot to copy from first'); return; }
    else if (PAINTERS.includes(t)) {
      this.push(); if (!(this.maskEdit && this.L.mask) || !['brush', 'eraser'].includes(t)) this.ensurePixel();
      if (t === 'clone') this.drag.off = { x: this.cloneSrc.x - p.x, y: this.cloneSrc.y - p.y };
      if (['clone', 'heal'].includes(t)) this.drag.src = cloneCanvas(this.L.cv);
      if (['brush', 'eraser'].includes(t)) this.stroke(p, p); else this.dab(t, p, p);
    }
    else if (t === 'picker') { const d = this.flatten().getContext('2d').getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data; this.color = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join(''); this.sw1.value = this.color; Studio.toast('Picked ' + this.color); }
    else if (t === 'fill') { this.fill(); }
    else if (t === 'wand') { this.push(); this.wand(p); }
    else if (t === 'text') { this.addText(p); }
  },
  moveEv(e) {
    if (!this.drag) {
      const p = this.pt(e);
      if (PAINTERS.includes(this.tool)) this.drawOver((o) => { o.strokeStyle = 'rgba(255,255,255,.8)'; o.lineWidth = 1 / this.zoom; o.beginPath(); o.arc(p.x, p.y, this.size / 2, 0, 7); o.stroke(); });
      if (this.tool === 'plasso' && this.lassoPts) { this.lassoHover = p; this.drawOver(); }
      return;
    }
    const p = this.pt(e), d = this.drag; d.moved = true;
    const t = this.tool;
    if (t === 'move') { this.L.x = Math.round(d.ox + p.x - d.start.x); this.L.y = Math.round(d.oy + p.y - d.start.y); this.render(); }
    else if (t === 'select' || t === 'crop') { this.marquee.w = p.x - d.start.x; this.marquee.h = p.y - d.start.y; if (e.shiftKey) this.marquee.h = Math.sign(this.marquee.h || 1) * Math.abs(this.marquee.w); this.drawOver(); }
    else if (t === 'brush' || t === 'eraser') { this.stroke(d.last, p); d.last = p; this.render(); }
    else if (PAINTERS.includes(t)) { this.dab(t, d.last, p); d.last = p; }
    else if (t === 'lasso') { this.lassoPts.push([p.x, p.y]); this.drawOver(); }
    else if (t === 'esel') { const s0 = d.start; this.marquee = { x: s0.x, y: s0.y, w: p.x - s0.x, h: e.shiftKey ? Math.sign(p.y - s0.y || 1) * Math.abs(p.x - s0.x) : p.y - s0.y }; const m = this.norm(this.marquee);
      this.setPoly(Array.from({ length: 72 }, (_, k) => [m.x + m.w / 2 + (m.w / 2) * Math.cos((k / 72) * 2 * Math.PI), m.y + m.h / 2 + (m.h / 2) * Math.sin((k / 72) * 2 * Math.PI)])); this.drawOver(); }
    else if (t === 'hand') { this.stage.scrollLeft = d.sx - (e.clientX - d.cx); this.stage.scrollTop = d.sy - (e.clientY - d.cy); }
    else if (t === 'gradient' || t === 'line') { let q = p; if (t === 'line' && e.shiftKey) { const a = Math.round(Math.atan2(p.y - d.start.y, p.x - d.start.x) / (Math.PI / 4)) * (Math.PI / 4), r = Math.hypot(p.x - d.start.x, p.y - d.start.y); q = { x: d.start.x + r * Math.cos(a), y: d.start.y + r * Math.sin(a) }; } d.end = q;
      this.drawOver((o) => { o.setLineDash([]); o.strokeStyle = t === 'line' ? this.color : '#fff'; o.lineWidth = t === 'line' ? this.size : 2 / this.zoom; o.lineCap = 'round'; o.beginPath(); o.moveTo(d.start.x, d.start.y); o.lineTo(q.x, q.y); o.stroke(); }); }
    else if (t === 'rect' || t === 'ellipse') { const s = d.start; this.drawOver((o) => { o.strokeStyle = this.color; o.lineWidth = 2 / this.zoom; o.beginPath(); if (t === 'rect') o.rect(s.x, s.y, p.x - s.x, p.y - s.y); else o.ellipse((s.x + p.x) / 2, (s.y + p.y) / 2, Math.abs(p.x - s.x) / 2, Math.abs(p.y - s.y) / 2, 0, 0, 7); o.stroke(); }); }
  },
  up(e) {
    const d = this.drag; this.drag = null; if (!d) return;
    const p = this.pt(e);
    if ((this.tool === 'rect' || this.tool === 'ellipse') && d.moved) this.addShape(d.start, p);
    if ((this.tool === 'select' || this.tool === 'crop' || this.tool === 'esel') && !d.moved) this.deselect();
    if (this.tool === 'lasso') { this.setPoly(this.lassoPts); this.lassoPts = null; }
    if (this.tool === 'hand') this.canvas.style.cursor = 'grab';
    if (this.tool === 'gradient') { if (d.moved && d.end) this.gradient(d.start, d.end); else this.undoS.pop(); }
    if (this.tool === 'line') { if (d.moved && d.end) this.line(d.start, d.end); else this.undoS.pop(); }
    if (this.tool === 'move' && !d.moved) this.undoS.pop();
    this.render(); this.panel();
  },
  dbl(e) { const i = this.hitLayer(this.pt(e)); if (i >= 0 && this.doc.layers[i].kind === 'text') { this.sel = i; this.panel(); const ta = $('textarea', this.side); ta && ta.focus(); } },
  stroke(a, b) {
    const L = this.L, onMask = this.maskEdit && L.mask, x = (onMask ? L.mask : L.cv).getContext('2d');
    x.save(); x.translate(-L.x, -L.y);
    if (this.marquee) { this.selPath(x); x.clip('evenodd'); }
    const hide = onMask ? this.tool === 'brush' : this.tool === 'eraser';   // on a mask the brush hides and the eraser reveals
    x.globalCompositeOperation = hide ? 'destination-out' : 'source-over';
    x.globalAlpha = this.flow; x.strokeStyle = onMask ? '#ffffff' : this.color; x.lineWidth = this.size; x.lineCap = 'round'; x.lineJoin = 'round';
    if (this.hardness < 1) { x.shadowColor = onMask || this.tool === 'eraser' ? '#fff' : this.color; x.shadowBlur = this.size * (1 - this.hardness); }
    x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x + 0.01, b.y); x.stroke(); x.restore();
    this.render();
  },
  invertSel() { if (!this.marquee) return; const W = this.doc.w, H = this.doc.h, inner = this.selPoly || (() => { const m = this.norm(this.marquee); return [[m.x, m.y], [m.x + m.w, m.y], [m.x + m.w, m.y + m.h], [m.x, m.y + m.h]]; })();
    // an outer frame plus the old shape traced backwards: with even-odd filling this is "everything except"
    this.selPoly = [[0, 0], [W, 0], [W, H], [0, H], [0, 0], ...[...inner, inner[0]].reverse(), [0, 0]]; this.marquee = { x: 0, y: 0, w: W, h: H }; this.drawOver(); this.panel(); },
  dab(t, a, b) {   // retouching brushes, applied as soft round dabs along the stroke
    const L = this.L, x = L.cv.getContext('2d'), R = Math.max(1, this.size / 2), step = Math.max(1, R * 0.35), dist = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(dist / step));
    for (let i = (dist ? 1 : 0); i <= n; i++) {
      const cx = a.x + ((b.x - a.x) * i) / n - L.x, cy = a.y + ((b.y - a.y) * i) / n - L.y, x0 = Math.round(cx - R), y0 = Math.round(cy - R), d = Math.round(R * 2);
      if (x0 + d < 0 || y0 + d < 0 || x0 > L.cv.width || y0 > L.cv.height) continue;
      if (t === 'pencil') { x.save(); x.translate(L.x, L.y); x.translate(-L.x, -L.y); if (this.marquee) { this.selPath(x, -L.x, -L.y); x.clip('evenodd'); } x.fillStyle = this.color; x.globalAlpha = this.flow; x.fillRect(Math.round(cx - R), Math.round(cy - R), Math.max(1, Math.round(R * 2)), Math.max(1, Math.round(R * 2))); x.restore(); continue; }
      const patch = newCanvas(d, d), px = patch.getContext('2d');
      if (t === 'clone') px.drawImage(this.drag.src, -(x0 + this.drag.off.x), -(y0 + this.drag.off.y));
      else if (t === 'heal') {   // texture from the best-matching spot nearby, colour matched to the surroundings
        const best = this.healSource(this.drag.src, cx, cy, R); px.drawImage(this.drag.src, -(x0 + best.dx), -(y0 + best.dy));
        const im = px.getImageData(0, 0, d, d), q = im.data; for (let k = 0; k < q.length; k += 4) { q[k] += best.shift[0]; q[k + 1] += best.shift[1]; q[k + 2] += best.shift[2]; } px.putImageData(im, 0, 0);
      } else if (t === 'blur') { px.filter = `blur(${Math.max(1, R / 5)}px)`; px.drawImage(L.cv, -x0, -y0); }
      else {
        px.drawImage(L.cv, -x0, -y0); const im = px.getImageData(0, 0, d, d), q = im.data, k0 = 0.08 * this.flow;
        if (t === 'dodge' || t === 'burn') for (let k = 0; k < q.length; k += 4) for (let c = 0; c < 3; c++) { const v = q[k + c] / 255, mid = 4 * v * (1 - v) + 0.15; q[k + c] = 255 * Math.min(1, Math.max(0, t === 'dodge' ? v + k0 * mid : v - k0 * mid)); }
        if (t === 'sharpen') { const bl = newCanvas(d, d), bx = bl.getContext('2d'); bx.filter = 'blur(1.2px)'; bx.drawImage(patch, 0, 0); const bq = bx.getImageData(0, 0, d, d).data; for (let k = 0; k < q.length; k += 4) for (let c = 0; c < 3; c++) q[k + c] = q[k + c] + (q[k + c] - bq[k + c]) * 0.6 * this.flow; }
        if (t === 'smudge') { if (this.drag.carry) { const cq = this.drag.carry; for (let k = 0; k < q.length && k < cq.length; k += 4) for (let c = 0; c < 4; c++) q[k + c] = q[k + c] * (1 - 0.55 * this.flow) + cq[k + c] * 0.55 * this.flow; } this.drag.carry = q.slice(); }
        px.putImageData(im, 0, 0);
      }
      const m = px.createRadialGradient(d / 2, d / 2, R * this.hardness * 0.9, d / 2, d / 2, R); m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(1, 'rgba(0,0,0,0)');
      px.globalCompositeOperation = 'destination-in'; px.fillStyle = m; px.fillRect(0, 0, d, d);
      x.save(); if (this.marquee) { this.selPath(x, -L.x, -L.y); x.clip('evenodd'); } x.globalAlpha = ['clone', 'heal', 'blur'].includes(t) ? this.flow : 1; x.drawImage(patch, x0, y0); x.restore();
    }
    this.render();
  },
  healSource(src, cx, cy, R) {   // pick the nearby patch most like the ring around the brush, and the colour shift to blend it in
    const ring = (sx, sy) => { const g = src.getContext('2d').getImageData(Math.round(sx - R * 1.5), Math.round(sy - R * 1.5), Math.round(R * 3), Math.round(R * 3)).data, w = Math.round(R * 3); let s0 = [0, 0, 0], n = 0;
      for (let yy = 0; yy < w; yy++) for (let xx = 0; xx < w; xx++) { const dd = Math.hypot(xx - w / 2, yy - w / 2); if (dd > R * 1.05 && dd < R * 1.45) { const k = (yy * w + xx) * 4; s0[0] += g[k]; s0[1] += g[k + 1]; s0[2] += g[k + 2]; n++; } } return s0.map((v) => v / Math.max(1, n)); };
    const mean = (sx, sy) => { const w = Math.max(1, Math.round(R * 2)), g = src.getContext('2d').getImageData(Math.round(sx - R), Math.round(sy - R), w, w).data; const s0 = [0, 0, 0]; for (let k = 0; k < g.length; k += 4) { s0[0] += g[k]; s0[1] += g[k + 1]; s0[2] += g[k + 2]; } return s0.map((v) => v / (g.length / 4)); };
    const target = ring(cx, cy); let best = null;
    for (let k = 0; k < 8; k++) { const ang = (k / 8) * 2 * Math.PI, dx = Math.cos(ang) * R * 2.4, dy = Math.sin(ang) * R * 2.4, rr = ring(cx + dx, cy + dy), diff = rr.reduce((s0, v, c) => s0 + Math.abs(v - target[c]), 0);
      if (cx + dx - R < 0 || cy + dy - R < 0 || cx + dx + R > src.width || cy + dy + R > src.height) continue; if (!best || diff < best.diff) best = { dx: Math.round(dx), dy: Math.round(dy), diff }; }
    best = best || { dx: Math.round(R * 2.4), dy: 0 }; const pm = mean(cx + best.dx, cy + best.dy);
    return { ...best, shift: target.map((v, c) => v - pm[c]) };
  },
  gradient(a, b) {
    this.ensurePixel(); const L = this.L, x = L.cv.getContext('2d'), g = this.gradType === 'radial' ? x.createRadialGradient(a.x - L.x, a.y - L.y, 0, a.x - L.x, a.y - L.y, Math.hypot(b.x - a.x, b.y - a.y)) : x.createLinearGradient(a.x - L.x, a.y - L.y, b.x - L.x, b.y - L.y);
    g.addColorStop(0, this.color); g.addColorStop(1, this.gradToClear ? 'rgba(0,0,0,0)' : this.color2);
    x.save(); x.fillStyle = g; if (this.marquee) { this.selPath(x, -L.x, -L.y); x.fill('evenodd'); } else x.fillRect(0, 0, L.cv.width, L.cv.height); x.restore(); this.render();
  },
  line(a, b) { const c = newCanvas(this.doc.w, this.doc.h), x = c.getContext('2d'); x.strokeStyle = this.color; x.lineWidth = this.size; x.lineCap = 'round'; x.globalAlpha = this.flow; x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke();
    this.doc.layers.splice(this.sel + 1, 0, this.layer('Line', c)); this.sel++; this.render(); this.panel(); },
  showInfo(e) {
    if (!this.infoEl) return; const p = this.pt(e), X = Math.floor(p.x), Y = Math.floor(p.y);
    if (X < 0 || Y < 0 || X >= this.doc.w || Y >= this.doc.h) { this.infoEl.textContent = `${this.doc.w} × ${this.doc.h} px`; return; }
    const d = this.canvas.getContext('2d').getImageData(X, Y, 1, 1).data; this.infoEl.textContent = `x ${X}  y ${Y}   R ${d[0]} G ${d[1]} B ${d[2]}  #${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  },
  histogram(cv) {
    const src = this.flatten(), k = Math.min(1, 256 / Math.max(src.width, src.height)), t = newCanvas(src.width * k, src.height * k); t.getContext('2d').drawImage(src, 0, 0, t.width, t.height);
    const d = t.getContext('2d').getImageData(0, 0, t.width, t.height).data, H = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 8) continue; H[0][d[i]]++; H[1][d[i + 1]]++; H[2][d[i + 2]]++; H[3][Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2])]++; }
    const x = cv.getContext('2d'), W = cv.width, HH = cv.height, mx = Math.max(1, ...H.slice(0, 3).map((a) => Math.max(...a.slice(2, 254)))); x.clearRect(0, 0, W, HH); x.globalCompositeOperation = 'lighter';
    [['#ff4d4d', 0], ['#3ccf91', 1], ['#5aa9ff', 2]].forEach(([col, c]) => { x.fillStyle = col; x.globalAlpha = 0.6; for (let i = 0; i < 256; i++) { const v = Math.min(1, H[c][i] / mx) * HH; x.fillRect((i / 256) * W, HH - v, W / 256 + 0.5, v); } });
    x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; return H;
  },
  fill() {
    this.push(); this.ensurePixel();
    const L = this.L, x = L.cv.getContext('2d'); x.save(); x.translate(-L.x, -L.y); x.fillStyle = this.color;
    if (this.marquee) { this.selPath(x); x.fill('evenodd'); } else x.fillRect(0, 0, this.doc.w, this.doc.h);
    x.restore(); this.render();
  },
  clearSel() { if (!this.marquee) return; this.push('Clear'); const L = this.L, x = L.cv.getContext('2d'); x.save(); x.globalCompositeOperation = 'destination-out'; this.selPath(x, -L.x, -L.y); x.fill('evenodd'); x.restore(); this.render(); },
  copySel() {
    if (!this.marquee) return Studio.toast('Make a selection first (M)');
    this.push('Copy to layer'); const m = this.norm(this.marquee), src = this.flatten(); const c = newCanvas(m.w, m.h), cx = c.getContext('2d'); this.selPath(cx, -m.x, -m.y); cx.clip('evenodd'); cx.drawImage(src, -m.x, -m.y);
    this.doc.layers.push(this.layer('Selection copy', c, { x: m.x, y: m.y })); this.sel = this.doc.layers.length - 1; this.render(); this.panel();
  },
  crop() {
    if (!this.marquee) return Studio.toast('Drag a crop box first');
    const m = this.norm(this.marquee); if (m.w < 2 || m.h < 2) return;
    this.push(); for (const L of this.doc.layers) { L.x -= m.x; L.y -= m.y; }
    this.doc.w = m.w; this.doc.h = m.h; this.marquee = null; this.fit(); this.panel(); Studio.toast(`Cropped to ${m.w} × ${m.h}`);
  },
  wand(p) {   // remove pixels similar to the clicked colour, connected to the click (flood fill to transparent)
    const L = this.L, x = L.cv.getContext('2d'), W = L.cv.width, H = L.cv.height;
    const sx = Math.floor(p.x - L.x), sy = Math.floor(p.y - L.y); if (sx < 0 || sy < 0 || sx >= W || sy >= H) return;
    const im = x.getImageData(0, 0, W, H), d = im.data, i0 = (sy * W + sx) * 4, r0 = d[i0], g0 = d[i0 + 1], b0 = d[i0 + 2], tol = this.tol * 3;
    const seen = new Uint8Array(W * H), stack = [sy * W + sx]; let n = 0;
    while (stack.length) {
      const q = stack.pop(); if (seen[q]) continue; seen[q] = 1; const i = q * 4;
      if (d[i + 3] === 0 || Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) > tol) continue;
      d[i + 3] = 0; n++; const qx = q % W;
      if (qx > 0) stack.push(q - 1); if (qx < W - 1) stack.push(q + 1); if (q >= W) stack.push(q - W); if (q < W * (H - 1)) stack.push(q + W);
    }
    x.putImageData(im, 0, 0); this.render(); Studio.toast(`Removed ${n.toLocaleString()} pixels`);
  },
  removeBackground() {   // flood from all four edges: removes flat studio/sky backgrounds
    const L = this.L; this.push();
    const W = L.cv.width, H = L.cv.height;
    for (const [x, y] of [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1], [W >> 1, 0], [W >> 1, H - 1], [0, H >> 1], [W - 1, H >> 1]]) this.wand({ x: x + L.x, y: y + L.y });
  },

  // ------------------------------------------------------------- text & shapes
  renderText(L) {
    const t = L.text, m = newCanvas(10, 10).getContext('2d');
    const fnt = `${t.italic ? 'italic ' : ''}${t.bold ? 700 : 400} ${t.size}px "${t.font}"`; m.font = fnt;
    const lines = t.value.split('\n'), lh = t.size * 1.2;
    const w = Math.max(...lines.map((l) => m.measureText(l || ' ').width)) + (t.shadow ? 8 : 0) + t.pad * 2 + 4;
    const c = newCanvas(w, lh * lines.length + t.pad * 2 + (t.shadow ? 8 : 0) + 4), x = c.getContext('2d');
    if (t.bg) { x.fillStyle = t.bg; x.beginPath(); x.roundRect(0, 0, c.width, c.height, t.pad / 2); x.fill(); }
    x.font = fnt; x.textBaseline = 'top'; x.textAlign = t.align; x.fillStyle = t.color;
    if (t.shadow) { x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = t.size / 8; x.shadowOffsetY = t.size / 18; }
    if (t.stroke) { x.lineWidth = Math.max(2, t.size / 14); x.strokeStyle = t.stroke; x.lineJoin = 'round'; }
    const ax = t.align === 'left' ? t.pad + 2 : t.align === 'right' ? c.width - t.pad - 2 : c.width / 2;
    lines.forEach((ln, i) => { const y = t.pad + 2 + i * lh; if (t.stroke) x.strokeText(ln, ax, y); x.fillText(ln, ax, y); });
    L.cv = c;
  },
  addText(p) {
    this.push();
    const L = this.layer('Text', newCanvas(1, 1), { kind: 'text', x: Math.round(p.x), y: Math.round(p.y),
      text: { value: 'Your text', font: 'Segoe UI', size: Math.round(Math.max(24, this.doc.h / 12)), bold: true, italic: false, color: this.color, align: 'left', shadow: false, stroke: '', bg: '', pad: 0 } });
    this.renderText(L); this.doc.layers.splice(this.sel + 1, 0, L); this.sel++; this.setTool('move'); this.render();
    setTimeout(() => { const ta = $('textarea', this.side); if (ta) { ta.focus(); ta.select(); } }, 50);
  },
  addShape(a, b) {
    this.push();
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), hh = Math.abs(b.y - a.y);
    const L = this.layer(this.tool === 'rect' ? 'Rectangle' : 'Ellipse', newCanvas(1, 1), { kind: 'shape', x: Math.round(x), y: Math.round(y),
      shape: { type: this.tool, w: Math.round(w), h: Math.round(hh), fill: this.color, stroke: '', sw: 0, radius: 0 } });
    this.renderShape(L); this.doc.layers.splice(this.sel + 1, 0, L); this.sel++; this.render(); this.panel();
  },
  renderShape(L) {
    const s = L.shape, pad = s.sw, c = newCanvas(s.w + pad * 2, s.h + pad * 2), x = c.getContext('2d');
    x.beginPath(); if (s.type === 'rect') x.roundRect(pad, pad, s.w, s.h, s.radius); else x.ellipse(pad + s.w / 2, pad + s.h / 2, s.w / 2, s.h / 2, 0, 0, 7);
    if (s.fill) { x.fillStyle = s.fill; x.fill(); } if (s.stroke && s.sw) { x.strokeStyle = s.stroke; x.lineWidth = s.sw; x.stroke(); }
    L.cv = c;
  },

  // ------------------------------------------------------------- image ops
  transformAll(fnSize, draw) {
    this.push();
    for (const L of this.doc.layers) { const [w, hh, nx, ny] = fnSize(L); const c = newCanvas(w, hh); draw(c.getContext('2d'), L); L.cv = c; L.x = nx; L.y = ny; if (L.kind !== 'pixel') L.kind = 'pixel'; }
  },
  rotateDoc(deg) {
    const W = this.doc.w, H = this.doc.h;
    this.transformAll((L) => [L.cv.height, L.cv.width, deg > 0 ? H - L.y - L.cv.height : L.y, deg > 0 ? L.x : W - L.x - L.cv.width],
      (x, L) => { x.translate(deg > 0 ? L.cv.height : 0, deg > 0 ? 0 : L.cv.width); x.rotate(deg * Math.PI / 180); x.drawImage(L.cv, 0, 0); });
    this.doc.w = H; this.doc.h = W; this.fit(); this.panel();
  },
  flipDoc(horiz) {
    const W = this.doc.w, H = this.doc.h;
    this.transformAll((L) => [L.cv.width, L.cv.height, horiz ? W - L.x - L.cv.width : L.x, horiz ? L.y : H - L.y - L.cv.height],
      (x, L) => { x.translate(horiz ? L.cv.width : 0, horiz ? 0 : L.cv.height); x.scale(horiz ? -1 : 1, horiz ? 1 : -1); x.drawImage(L.cv, 0, 0); });
    this.render(); this.panel();
  },
  async resizeDoc() {
    const v = await Studio.ask('Resize image', [{ key: 'w', label: 'Width (px)', type: 'number', value: this.doc.w }, { key: 'h', label: 'Height (0 = keep proportions)', type: 'number', value: 0 }]);
    if (!v || v.w < 1) return;
    const kx = v.w / this.doc.w, ky = v.h ? v.h / this.doc.h : kx;
    this.transformAll((L) => [L.cv.width * kx, L.cv.height * ky, Math.round(L.x * kx), Math.round(L.y * ky)], (x, L) => { x.imageSmoothingQuality = 'high'; x.drawImage(L.cv, 0, 0, L.cv.width * kx, L.cv.height * ky); });
    this.doc.w = Math.round(this.doc.w * kx); this.doc.h = Math.round(this.doc.h * ky); this.fit(); this.panel();
  },
  async canvasSize() {
    const v = await Studio.ask('Canvas size', [{ key: 'w', label: 'Width', type: 'number', value: this.doc.w }, { key: 'h', label: 'Height', type: 'number', value: this.doc.h },
      { key: 'anchor', label: 'Keep the image', value: 'center', options: ['center', 'top-left'] }]);
    if (!v) return; this.push();
    const dx = v.anchor === 'center' ? Math.round((v.w - this.doc.w) / 2) : 0, dy = v.anchor === 'center' ? Math.round((v.h - this.doc.h) / 2) : 0;
    for (const L of this.doc.layers) { L.x += dx; L.y += dy; }
    this.doc.w = v.w; this.doc.h = v.h; this.fit();
  },
  async scaleLayer() {
    const v = await Studio.ask('Scale layer', [{ key: 'p', label: 'Scale (%)', type: 'number', value: 50 }]); if (!v) return;
    this.push(); const L = this.L, k = v.p / 100;
    if (L.kind === 'text') { L.text.size = Math.max(4, Math.round(L.text.size * k)); this.renderText(L); }
    else if (L.kind === 'shape') { L.shape.w = Math.round(L.shape.w * k); L.shape.h = Math.round(L.shape.h * k); this.renderShape(L); }
    else { const c = newCanvas(L.cv.width * k, L.cv.height * k), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(L.cv, 0, 0, c.width, c.height); L.cv = c; }
    this.render(); this.panel();
  },
  rotateLayer(deg) {
    this.push(); const L = this.L, s = L.cv, r = deg * Math.PI / 180, cw = Math.abs(s.width * Math.cos(r)) + Math.abs(s.height * Math.sin(r)), ch = Math.abs(s.width * Math.sin(r)) + Math.abs(s.height * Math.cos(r));
    const c = newCanvas(cw, ch), x = c.getContext('2d'); x.translate(cw / 2, ch / 2); x.rotate(r); x.drawImage(s, -s.width / 2, -s.height / 2);
    L.x += Math.round((s.width - cw) / 2); L.y += Math.round((s.height - ch) / 2); L.cv = c; L.kind = 'pixel'; this.render(); this.panel();
  },
  bakeAdj() {
    const L = this.L; if (isPlain(L.adj)) return; this.push();
    const c = newCanvas(L.cv.width, L.cv.height), x = c.getContext('2d'); x.filter = filterOf(L.adj); x.drawImage(L.cv, 0, 0);
    L.cv = c; L.adj = { ...ADJ0 }; L.kind = 'pixel'; this.render(); this.panel();
  },
  duplicate() { this.push(); const L = this.L; const c = { ...L, id: uid(), name: L.name + ' copy', adj: { ...L.adj }, text: L.text && { ...L.text }, shape: L.shape && { ...L.shape }, cv: cloneCanvas(L.cv), mask: L.mask && cloneCanvas(L.mask), x: L.x + 20, y: L.y + 20 }; this.doc.layers.splice(this.sel + 1, 0, c); this.sel++; this.render(); this.panel(); },
  removeLayer() { if (this.doc.layers.length < 2) return Studio.toast('An image needs at least one layer'); this.push(); this.doc.layers.splice(this.sel, 1); this.sel = Math.max(0, this.sel - 1); this.render(); this.panel(); },
  moveLayer(d) { const i = this.sel, j = i + d; if (j < 0 || j >= this.doc.layers.length) return; this.push(); const a = this.doc.layers; [a[i], a[j]] = [a[j], a[i]]; this.sel = j; this.render(); this.panel(); },
  mergeDown() {
    if (this.sel < 1) return; this.push();
    const top = this.doc.layers[this.sel], bot = this.doc.layers[this.sel - 1];
    const c = newCanvas(this.doc.w, this.doc.h), x = c.getContext('2d'); this.drawLayer(x, { ...bot, visible: true }); this.drawLayer(x, top);
    Object.assign(bot, { cv: c, x: 0, y: 0, kind: 'pixel', adj: { ...ADJ0 }, opacity: 1, blend: 'source-over' }); this.doc.layers.splice(this.sel, 1); this.sel--; this.render(); this.panel();
  },
  flattenAll() { this.push(); const c = this.flatten(); this.doc.layers = [this.layer('Background', c)]; this.sel = 0; this.render(); this.panel(); },

  // ------------------------------------------------------------- side panel
  panel() {
    if (!this.side || !this.doc) return;
    const s = this.side; s.innerHTML = ''; const L = this.L;
    // tool options
    if (PAINTERS.includes(this.tool) || this.tool === 'line') s.append(h('h4', {}, this.toolName()),
      UI.range('Size', 1, 400, 1, this.size, (v) => (this.size = v)), this.tool !== 'pencil' && this.tool !== 'line' ? UI.range('Hardness', 0, 1, 0.05, this.hardness, (v) => (this.hardness = v)) : '',
      UI.range(['dodge', 'burn', 'sharpen', 'smudge'].includes(this.tool) ? 'Strength' : 'Opacity', 0.05, 1, 0.05, this.flow, (v) => (this.flow = v)),
      this.tool === 'clone' ? h('div', { class: 'hint' }, this.cloneSrc ? 'Source set (orange cross). Alt-click to pick another.' : 'Alt-click the spot to copy from, then paint.') : '',
      this.tool === 'heal' ? h('div', { class: 'hint' }, 'Paint over spots, dust or small marks: it borrows texture from nearby and matches the colour.') : '');
    if (this.tool === 'gradient') s.append(h('h4', {}, 'Gradient'), UI.select('Shape', this.gradType || 'linear', ['linear', 'radial'], (v) => (this.gradType = v)),
      UI.select('Ends in', this.gradToClear ? 'clear' : 'colour', [{ value: 'colour', label: 'Second colour' }, { value: 'clear', label: 'Transparent' }], (v) => (this.gradToClear = v === 'clear')),
      h('div', { class: 'hint' }, 'Drag a line on the picture. It fills the selection, or the whole layer.'));
    if (['lasso', 'plasso', 'esel'].includes(this.tool)) s.append(h('h4', {}, 'Selection'), h('div', { class: 'hint' }, this.tool === 'plasso' ? 'Click each corner; double-click or Enter to close, Esc to cancel.' : 'Drag around what you want to select.'));
    if (this.tool === 'wand') s.append(h('h4', {}, 'Erase similar colour'), UI.range('Tolerance', 0, 120, 1, this.tol, (v) => (this.tol = v)), h('div', { class: 'hint' }, 'Click a colour to make it (and touching pixels like it) transparent.'), UI.btn('Remove background', () => this.removeBackground(), 'Removes a flat background from the edges inward'));
    if (this.tool === 'select' || this.tool === 'crop' || this.marquee) s.append(h('h4', {}, this.selPoly ? 'Selection (shape)' : 'Selection'), h('div', { class: 'row' },
      this.tool === 'crop' ? UI.btn('Crop to box (Enter)', () => this.crop(), null, 'primary') : UI.btn('Crop', () => this.crop()),
      UI.btn('Copy to layer', () => this.copySel()), UI.btn('Clear', () => this.clearSel()), UI.btn('Fill', () => this.fill()), UI.btn('Invert', () => this.invertSel(), 'Select everything else'), UI.btn('Deselect', () => this.deselect())));
    // selected layer
    s.append(h('h4', {}, 'Layer: ' + L.name));
    if (L.kind === 'text') {
      const t = L.text, upd = (k) => (v) => { t[k] = v; this.renderText(L); this.render(); };
      s.append(UI.text('Text', t.value, upd('value'), true), UI.select('Font', t.font, FONTS, upd('font')), UI.range('Size', 6, 600, 1, t.size, upd('size')),
        h('div', { class: 'row' }, h('label', {}, 'Style'), UI.btn('B', () => { t.bold = !t.bold; upd('bold')(t.bold); this.panel(); }, 'Bold', t.bold ? 'on' : ''), UI.btn('I', () => { t.italic = !t.italic; upd('italic')(t.italic); this.panel(); }, 'Italic', t.italic ? 'on' : ''),
          UI.btn('Shadow', () => { t.shadow = !t.shadow; upd('shadow')(t.shadow); this.panel(); }, 'Drop shadow', t.shadow ? 'on' : '')),
        UI.select('Align', t.align, ['left', 'center', 'right'], upd('align')), UI.color('Colour', t.color, upd('color')),
        h('div', { class: 'row' }, h('label', {}, 'Outline'), h('input', { type: 'color', value: toHex(t.stroke || '#000000'), oninput: (e) => upd('stroke')(e.target.value) }), UI.btn('none', () => { upd('stroke')(''); })),
        h('div', { class: 'row' }, h('label', {}, 'Box'), h('input', { type: 'color', value: toHex(t.bg || '#000000'), oninput: (e) => { t.pad = t.pad || Math.round(t.size / 3); upd('bg')(e.target.value); } }), UI.btn('none', () => { t.pad = 0; upd('bg')(''); })));
    }
    if (L.kind === 'shape') {
      const sh = L.shape, upd = (k) => (v) => { sh[k] = v; this.renderShape(L); this.render(); };
      s.append(UI.color('Fill', sh.fill || '#ffffff', upd('fill')), UI.color('Outline', sh.stroke || '#000000', upd('stroke')), UI.range('Outline width', 0, 60, 1, sh.sw, upd('sw')),
        sh.type === 'rect' ? UI.range('Corner radius', 0, Math.min(sh.w, sh.h) / 2, 1, sh.radius, upd('radius')) : '',
        h('div', { class: 'grid2' }, UI.num('Width', sh.w, (v) => upd('w')(Math.max(1, v))), UI.num('Height', sh.h, (v) => upd('h')(Math.max(1, v)))));
    }
    s.append(h('div', { class: 'grid2' }, UI.num('X', L.x, (v) => { this.push(); L.x = v; this.render(); }), UI.num('Y', L.y, (v) => { this.push(); L.y = v; this.render(); })),
      UI.range('Opacity', 0, 1, 0.01, L.opacity, (v, end) => { L.opacity = v; this.render(); }), UI.select('Blend', L.blend, BLENDS.map((b) => ({ value: b, label: b === 'source-over' ? 'normal' : b })), (v) => { L.blend = v; this.render(); }),
      h('div', { class: 'row' }, UI.btn('Scale…', () => this.scaleLayer()), UI.btn('⟳ 90°', () => this.rotateLayer(90)), UI.btn('Rotate…', async () => { const v = await Studio.ask('Rotate layer', [{ key: 'd', label: 'Degrees', type: 'number', value: 15 }]); if (v) this.rotateLayer(v.d); }),
        UI.btn('Center', () => { this.push(); L.x = Math.round((this.doc.w - L.cv.width) / 2); L.y = Math.round((this.doc.h - L.cv.height) / 2); this.render(); })));
    // mask
    s.append(h('h4', {}, 'Mask (hide parts of this layer)'), L.mask
      ? h('div', { class: 'list' },
        h('div', { class: 'row' }, UI.btn(this.maskEdit ? 'Painting the mask' : 'Paint the mask', () => { this.maskEdit = !this.maskEdit; this.setTool('brush'); }, 'Brush hides, eraser shows again', this.maskEdit ? 'on' : ''),
          UI.btn(L.maskOff ? 'Mask off' : 'Mask on', () => { L.maskOff = !L.maskOff; this.render(); this.panel(); }, 'Compare with and without the mask', L.maskOff ? '' : 'on')),
        h('div', { class: 'row' }, UI.btn('Apply mask', () => this.applyMask(), 'Make the hidden parts permanently transparent'),
          UI.btn('Delete mask', () => { this.push(); L.mask = null; this.maskEdit = false; this.render(); this.panel(); })),
        h('div', { class: 'hint' }, 'While painting the mask: Brush hides, Eraser brings it back.'))
      : h('div', { class: 'row' }, UI.btn('Add mask', () => this.addMask('all'), 'A selection limits the mask to the selected area'),
        UI.select('Fade', '', [{ value: '', label: 'Gradient mask…' }, { value: 'fade-down', label: 'Fade out downwards' }, { value: 'fade-up', label: 'Fade out upwards' },
          { value: 'fade-right', label: 'Fade out to the right' }, { value: 'fade-left', label: 'Fade out to the left' }, { value: 'vignette', label: 'Soft oval (vignette)' }], (v) => v && this.addMask(v))));
    // adjustments
    s.append(h('h4', {}, 'Adjust (this layer)'), h('div', { class: 'row' }, UI.btn('Curves & levels…', () => this.curves()), UI.btn('Colour grade…', () => this.grade()),
      UI.btn('Auto levels', () => { if (L.kind !== 'pixel') return; this.push(); this.applyLut(L.cv, this.lut(this.autoLevels(L))); this.render(); })), UI.select('Look', 'None', Object.keys(PRESETS), (v) => { L.adj = { ...PRESETS[v] }; this.render(); this.panel(); }));
    const adj = (label, key, min, max) => UI.range(label, min, max, 1, L.adj[key], (v) => { L.adj[key] = v; this.render(); });
    s.append(adj('Brightness', 'brightness', 0, 200), adj('Contrast', 'contrast', 0, 200), adj('Saturation', 'saturate', 0, 300), adj('Hue', 'hue', -180, 180),
      adj('Blur', 'blur', 0, 40), adj('Black & white', 'grayscale', 0, 100), adj('Sepia', 'sepia', 0, 100), adj('Invert', 'invert', 0, 100),
      h('div', { class: 'row' }, UI.btn('Apply to pixels', () => this.bakeAdj()), UI.btn('Reset', () => { L.adj = { ...ADJ0 }; this.render(); this.panel(); })));
    // layers list
    // History, Histogram, Info
    const hist = h('canvas', { width: 236, height: 80, style: { width: '100%', background: 'var(--panel-2)', borderRadius: '4px' }, 'aria-label': 'Histogram' });
    s.append(h('h4', {}, 'Info'), this.infoEl = h('div', { class: 'hint', style: { fontVariantNumeric: 'tabular-nums' } }, `${this.doc.w} × ${this.doc.h} px · move the mouse over the picture`),
      h('h4', {}, 'Histogram'), hist);
    clearTimeout(this._ht); this._ht = setTimeout(() => { try { this.histogram(hist); } catch (e) { /* tainted */ } }, 150);
    s.append(h('h4', {}, `History (${this.undoS.length})`), h('div', { class: 'list', style: { maxHeight: '150px', overflowY: 'auto' } },
      h('div', { class: 'item', onclick: () => { while (this.undoS.length) this.undo(); } }, h('span', { class: 'name' }, 'Opened')),
      this.undoS.map((u, i) => h('div', { class: 'item', onclick: () => { while (this.undoS.length > i + 1) this.undo(); } }, h('span', { class: 'name' }, u.label || 'Edit'))),
      h('div', { class: 'item on' }, h('span', { class: 'name' }, 'Now'))));
    s.append(h('h4', {}, 'Layers'), h('div', { class: 'row' }, UI.btn('＋', () => { this.push(); this.doc.layers.splice(this.sel + 1, 0, this.layer('Layer ' + (this.doc.layers.length + 1), newCanvas(this.doc.w, this.doc.h))); this.sel++; this.render(); this.panel(); }, 'New empty layer'),
      UI.btn('⧉', () => this.duplicate(), 'Duplicate (Ctrl+J)'), UI.btn('↑', () => this.moveLayer(1), 'Move up'), UI.btn('↓', () => this.moveLayer(-1), 'Move down'),
      UI.btn('⤓', () => this.mergeDown(), 'Merge down'), UI.btn('▣', () => this.flattenAll(), 'Flatten image'), UI.btn('🗑', () => this.removeLayer(), 'Delete layer')));
    const list = h('div', { class: 'list' });
    [...this.doc.layers].map((l, i) => [l, i]).reverse().forEach(([l, i]) => {
      const th = newCanvas(36, 24), tx = th.getContext('2d'); const k = Math.min(36 / l.cv.width, 24 / l.cv.height); tx.drawImage(l.cv, 0, 0, l.cv.width * k, l.cv.height * k);
      th.style.background = '#555'; th.style.borderRadius = '2px';
      list.append(h('div', { class: 'item' + (i === this.sel ? ' on' : ''), onclick: () => { this.sel = i; this.panel(); this.drawOver(); },
        ondblclick: async () => { const v = await Studio.ask('Rename layer', [{ key: 'n', label: 'Name', value: l.name }]); if (v) { l.name = v.n; this.panel(); } } },
        h('button', { title: l.visible ? 'Hide' : 'Show', onclick: (e) => { e.stopPropagation(); l.visible = !l.visible; this.render(); this.panel(); } }, l.visible ? '👁' : '–'), th,
        h('span', { class: 'name' }, l.name), h('small', { class: 'hint' }, (l.mask ? 'mask ' : '') + (l.kind === 'pixel' ? '' : l.kind))));
    });
    s.append(list);
  },
};
Studio.register('photo', P);
})();
