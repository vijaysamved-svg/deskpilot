/* Design editor: vector illustration, posters, layouts and slides (SVG). */
'use strict';
(() => {
const NS = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SIZES = [
  { value: '1240x1754', label: 'Poster A4 portrait' }, { value: '1754x1240', label: 'Poster A4 landscape' }, { value: '1080x1080', label: 'Social post square' },
  { value: '1080x1350', label: 'Social post portrait' }, { value: '1080x1920', label: 'Story / reel cover' }, { value: '1920x1080', label: 'Slide 16:9' },
  { value: '1500x500', label: 'Banner / header' }, { value: '1275x1650', label: 'US Letter flyer' }, { value: '1000x1000', label: 'Illustration 1000²' }];
const TOOLS = [['select', '➤', 'Select & move (V)', 'v'], ['rect', '▭', 'Rectangle (R)', 'r'], ['ellipse', '◯', 'Ellipse (E)', 'e'], ['triangle', '△', 'Triangle', 'y'],
  ['star', '☆', 'Star (S)', 's'], ['line', '╱', 'Line (L)', 'l'], ['pen', '✒', 'Pen: click points, double-click to finish (P)', 'p'], ['text', 'T', 'Text (T)', 't'], ['image', '🖼', 'Place image (I)', 'i']];
const measure = (() => { const c = document.createElement('canvas').getContext('2d'); return (it) => {
  c.font = `${it.italic ? 'italic ' : ''}${it.weight || 400} ${it.size}px "${it.font}"`;
  const lines = String(it.text).split('\n'); const lh = it.size * (it.lh || 1.2);
  return { w: Math.max(...lines.map((l) => c.measureText(l || ' ').width + (it.ls || 0) * l.length)) + 2, h: lh * lines.length };
}; })();

function fillAttr(it, defs, key = 'fill') {
  const v = it[key]; if (!v || v === 'none') return 'none';
  if (it[key + '2']) { const id = 'g' + it.id + key; defs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="${it.gdir === 'h' ? 1 : 0}" y2="${it.gdir === 'h' ? 0 : 1}"><stop offset="0" stop-color="${v}"/><stop offset="1" stop-color="${it[key + '2']}"/></linearGradient>`); return `url(#${id})`; }
  return v;
}
function polyPts(it) {
  const { x, y, w, h } = it;
  if (it.type === 'triangle') return [[x + w / 2, y], [x + w, y + h], [x, y + h]];
  const n = it.points_n || 5, cx = x + w / 2, cy = y + h / 2, pts = [];
  for (let k = 0; k < n * 2; k++) { const r = k % 2 ? (it.inner || 0.45) : 1, a = (k * Math.PI) / n; pts.push([cx + (w / 2) * r * Math.sin(a), cy - (h / 2) * r * Math.cos(a)]); }
  return pts;
}
function pathD(pts, closed, smooth) {
  if (!pts.length) return '';
  if (!smooth || pts.length < 3) return 'M' + pts.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join(' L') + (closed ? ' Z' : '');
  const P = closed ? [pts[pts.length - 1], ...pts, pts[0], pts[1]] : [pts[0], ...pts, pts[pts.length - 1]];
  let d = `M${P[1][0].toFixed(1)} ${P[1][1].toFixed(1)}`;
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d + (closed ? ' Z' : '');
}
function samplePath(pts, closed) {   // the smooth curve drawn by pathD, as points
  if (pts.length < 3) return pts;
  const P = closed ? [pts[pts.length - 1], ...pts, pts[0], pts[1]] : [pts[0], ...pts, pts[pts.length - 1]], out = [];
  for (let i = 1; i < P.length - 2; i++) for (let k = 0; k < 12; k++) { const u = k / 12, [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    out.push([0, 1].map((j) => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * u + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * u * u + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * u ** 3))); }
  return out;
}
function shapeRings(it) {   // an object as polygon rings in page coordinates (for boolean operations)
  const cx = it.x + it.w / 2, cy = it.y + it.h / 2, rot = (it.rot || 0) * Math.PI / 180;
  const turn = (pts) => (!rot ? pts : pts.map(([x, y]) => { const dx = x - cx, dy = y - cy; return [cx + dx * Math.cos(rot) - dy * Math.sin(rot), cy + dx * Math.sin(rot) + dy * Math.cos(rot)]; }));
  if (it.type === 'rect') {
    const r = Math.min(it.radius || 0, it.w / 2, it.h / 2), pts = [];
    if (!r) pts.push([it.x, it.y], [it.x + it.w, it.y], [it.x + it.w, it.y + it.h], [it.x, it.y + it.h]);
    else for (const [ax, ay, a0] of [[it.x + it.w - r, it.y + r, -90], [it.x + it.w - r, it.y + it.h - r, 0], [it.x + r, it.y + it.h - r, 90], [it.x + r, it.y + r, 180]])
      for (let k = 0; k <= 8; k++) { const a = (a0 + (k * 90) / 8) * Math.PI / 180; pts.push([ax + r * Math.cos(a), ay + r * Math.sin(a)]); }
    return [turn(pts)];
  }
  if (it.type === 'ellipse') return [turn(Array.from({ length: 96 }, (_, k) => [cx + (it.w / 2) * Math.cos((k / 96) * 2 * Math.PI), cy + (it.h / 2) * Math.sin((k / 96) * 2 * Math.PI)]))];
  if (it.type === 'star' || it.type === 'triangle') return [turn(polyPts(it))];
  if (it.type === 'path' && it.ringLens) { let k = 0; return it.ringLens.map((n) => { const r = it.pts.slice(k, k + n); k += n; return r; }); }
  if (it.type === 'path' && it.closed) return [it.smooth ? samplePath(it.pts, true) : it.pts];
  return null;
}
function itemSVG(it, defs, urlOf) {
  const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
  const tr = it.rot ? ` transform="rotate(${it.rot} ${cx} ${cy})"` : '';
  let fx = '';
  if (it.shadow) { const id = 's' + it.id; defs.push(`<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="${Math.max(2, (it.size || it.h) / 25)}" stdDeviation="${Math.max(2, (it.size || it.h) / 20)}" flood-opacity=".45"/></filter>`); fx = ` filter="url(#${id})"`; }
  const common = `data-id="${it.id}" opacity="${it.opacity ?? 1}"${tr}${fx}`;
  const stroke = it.stroke && it.sw ? ` stroke="${fillAttr(it, defs, 'stroke')}" stroke-width="${it.sw}"${it.dash ? ` stroke-dasharray="${it.sw * 3} ${it.sw * 2}"` : ''}` : '';
  switch (it.type) {
    case 'rect': return `<rect ${common} x="${it.x}" y="${it.y}" width="${Math.max(0, it.w)}" height="${Math.max(0, it.h)}" rx="${it.radius || 0}" fill="${fillAttr(it, defs)}"${stroke}/>`;
    case 'ellipse': return `<ellipse ${common} cx="${cx}" cy="${cy}" rx="${Math.abs(it.w / 2)}" ry="${Math.abs(it.h / 2)}" fill="${fillAttr(it, defs)}"${stroke}/>`;
    case 'triangle': case 'star': return `<polygon ${common} points="${polyPts(it).map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')}" fill="${fillAttr(it, defs)}"${stroke}/>`;
    case 'line': return `<line ${common} x1="${it.x}" y1="${it.y}" x2="${it.x + it.w}" y2="${it.y + it.h}" stroke="${it.stroke || '#000'}" stroke-width="${it.sw || 4}" stroke-linecap="round"${it.dash ? ` stroke-dasharray="${(it.sw || 4) * 3} ${(it.sw || 4) * 2}"` : ''}/>`;
    case 'path': if (it.ringLens) { let k = 0; const d = it.ringLens.map((n) => { const r = it.pts.slice(k, k + n); k += n; return pathD(r, true, false); }).join(' ');
      return `<path ${common} d="${d}" fill-rule="evenodd" fill="${fillAttr(it, defs)}"${stroke}/>`; }
      return `<path ${common} d="${pathD(it.pts, it.closed, it.smooth)}" fill="${it.closed ? fillAttr(it, defs) : 'none'}" stroke-linejoin="round" stroke-linecap="round"${stroke || (it.closed ? '' : ` stroke="${it.stroke || '#000'}" stroke-width="${it.sw || 4}"`)}/>`;
    case 'image': case 'svgraw': return `<image ${common} href="${esc(urlOf(it))}" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" preserveAspectRatio="${it.crop ? 'xMidYMid slice' : 'none'}"${it.radius ? ` clip-path="url(#c${it.id})"` : ''}/>` + (it.radius ? (defs.push(`<clipPath id="c${it.id}"><rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="${it.radius}"/></clipPath>`), '') : '');
    case 'text': {
      const lines = String(it.text).split('\n'), lh = it.size * (it.lh || 1.2);
      const ax = it.align === 'center' ? it.x + it.w / 2 : it.align === 'right' ? it.x + it.w : it.x;
      const anchor = { left: 'start', center: 'middle', right: 'end' }[it.align || 'left'];
      const bg = it.bg ? `<rect x="${it.x - it.size * 0.3}" y="${it.y - it.size * 0.15}" width="${it.w + it.size * 0.6}" height="${it.h + it.size * 0.3}" rx="${it.size * 0.2}" fill="${it.bg}" opacity="${it.opacity ?? 1}"${tr}/>` : '';
      return bg + `<text ${common} x="${ax}" y="${it.y}" font-family="${esc(it.font)}" font-size="${it.size}" font-weight="${it.weight || 400}"${it.italic ? ' font-style="italic"' : ''} letter-spacing="${it.ls || 0}" text-anchor="${anchor}" fill="${fillAttr(it, defs)}"${stroke}>` +
        lines.map((l, i) => `<tspan x="${ax}" y="${(it.y + it.size * 0.92 + i * lh).toFixed(1)}">${esc(l) || ' '}</tspan>`).join('') + '</text>';
    }
  }
  return '';
}
function pageSVG(page, urlOf, extra = '') {
  const defs = [], body = page.items.filter((i) => !i.hidden).map((it) => itemSVG(it, defs, urlOf)).join('');
  const bgItem = { id: 'bg', fill: page.bg || '#ffffff', fill2: page.bg2, gdir: page.gdir };
  const bg = `<rect x="0" y="0" width="${page.w}" height="${page.h}" fill="${fillAttr(bgItem, defs)}"/>`;
  return `<svg xmlns="${NS}" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${page.w} ${page.h}" width="${page.w}" height="${page.h}"><defs>${defs.join('')}</defs>${bg}${body}${extra}</svg>`;
}

const TEMPLATES = {
  'Event poster': () => ({ w: 1240, h: 1754, bg: '#0b1020', bg2: '#22306e', items: [
    { type: 'ellipse', x: 640, y: 220, w: 520, h: 520, fill: '#ff7a1a', fill2: '#ffb347', opacity: 1 },
    { type: 'text', x: 90, y: 860, text: 'NIGHT\nMARKET', size: 210, font: 'Bahnschrift', weight: 700, fill: '#ffffff', align: 'left', lh: 1 },
    { type: 'rect', x: 96, y: 1310, w: 380, h: 12, fill: '#ff7a1a' },
    { type: 'text', x: 96, y: 1360, text: 'Friday 12 December · 6 pm till late\nRiverside Square', size: 46, font: 'Segoe UI', weight: 400, fill: '#c9d3ff', lh: 1.4 },
    { type: 'text', x: 96, y: 1600, text: 'FREE ENTRY', size: 54, font: 'Bahnschrift', weight: 700, fill: '#ff7a1a', ls: 6 }] }),
  'Social post': () => ({ w: 1080, h: 1080, bg: '#fff4e8', items: [
    { type: 'rect', x: 60, y: 60, w: 960, h: 960, radius: 40, fill: '#ffffff', shadow: true },
    { type: 'star', x: 780, y: 110, w: 200, h: 200, fill: '#ff7a1a' },
    { type: 'text', x: 130, y: 330, text: 'Big news\nis coming', size: 120, font: 'Georgia', weight: 700, fill: '#1b1b1b', lh: 1.05 },
    { type: 'text', x: 130, y: 640, text: 'Follow along for the reveal this week.', size: 40, font: 'Segoe UI', fill: '#555555' },
    { type: 'rect', x: 130, y: 800, w: 330, h: 90, radius: 45, fill: '#1b1b1b' },
    { type: 'text', x: 130, y: 822, w: 330, text: 'Learn more', size: 38, font: 'Segoe UI', weight: 600, fill: '#ffffff', align: 'center' }] }),
  'Slide deck': () => [
    { w: 1920, h: 1080, bg: '#101418', bg2: '#1d2b4a', items: [
      { type: 'text', x: 140, y: 380, text: 'Quarterly review', size: 130, font: 'Segoe UI', weight: 700, fill: '#ffffff' },
      { type: 'text', x: 144, y: 560, text: 'What we shipped, what we learned, what is next', size: 48, font: 'Segoe UI', fill: '#9fb2d9' },
      { type: 'rect', x: 144, y: 340, w: 160, h: 12, fill: '#ff7a1a' }] },
    { w: 1920, h: 1080, bg: '#ffffff', items: [
      { type: 'text', x: 140, y: 120, text: 'Highlights', size: 90, font: 'Segoe UI', weight: 700, fill: '#101418' },
      { type: 'text', x: 150, y: 320, text: '•  Launched the new studio\n•  Doubled weekly users\n•  Cut render time by half', size: 56, font: 'Segoe UI', fill: '#333333', lh: 1.6 },
      { type: 'ellipse', x: 1300, y: 300, w: 460, h: 460, fill: '#ff7a1a', fill2: '#ffc38a' }] }],
  'Business card': () => ({ w: 1050, h: 600, bg: '#141414', items: [
    { type: 'rect', x: 0, y: 0, w: 22, h: 600, fill: '#ff7a1a' },
    { type: 'text', x: 90, y: 180, text: 'Alex Morgan', size: 72, font: 'Segoe UI', weight: 700, fill: '#ffffff' },
    { type: 'text', x: 92, y: 275, text: 'Creative Director', size: 36, font: 'Segoe UI', fill: '#ff9a4d' },
    { type: 'text', x: 92, y: 400, text: 'hello@example.com\n+1 555 0100', size: 30, font: 'Consolas', fill: '#bbbbbb', lh: 1.5 }] }),
};

const V = {
  doc: null, page: 0, sel: [], tool: 'select', zoom: 0.5, undoS: [], redoS: [], name: 'Untitled design', clip: null, pen: null,

  mount(el) {
    this.el = el;
    const tpl = h('select', { title: 'Start from a template', onchange: (e) => { if (e.target.value) this.useTemplate(e.target.value); e.target.value = ''; } },
      h('option', { value: '' }, 'Templates…'), Object.keys(TEMPLATES).map((k) => h('option', { value: k }, k)));
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, 'Design'),
      UI.btn('New', () => this.newDoc()), UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['svg', 'dpvector'], 'Open a design'); if (p) Studio.open(p, 'vector'); }), tpl,
      UI.btn('Save', () => this.save(), 'Save editable design (.dpvector)'), UI.btn('Export', () => this.export(), 'Export PNG, PDF (all pages) or SVG', 'primary'), UI.sep(),
      UI.btn('↶', () => this.undo(), 'Undo'), UI.btn('↷', () => this.redo(), 'Redo'), UI.sep(),
      UI.btn('⧉', () => this.duplicate(), 'Duplicate (Ctrl+D)'), UI.btn('⬆', () => this.order('front'), 'Bring to front'), UI.btn('⬇', () => this.order('back'), 'Send to back'), UI.btn('🗑', () => this.remove(), 'Delete'), UI.sep(),
      UI.btn('−', () => this.setZoom(this.zoom / 1.2)), this.zl = h('span', { class: 'hint' }), UI.btn('+', () => this.setZoom(this.zoom * 1.2)), UI.btn('Fit', () => this.fit()),
      h('div', { class: 'grow' }), UI.btn('▶ Present', () => this.present(), 'Show pages full screen (slides)'), UI.btn('Send to…', (e) => this.sendMenu(e))));
    this.pagesEl = h('div', { class: 'pages' });
    this.toolsEl = h('div', { class: 'tools' }, TOOLS.map(([id, ic, tt]) => h('button', { 'data-tool': id, title: tt, 'aria-label': tt, onclick: () => this.setTool(id) }, ic)));
    this.vs = h('div', { class: 'vstage' }); this.stage = h('div', { class: 'stage' }, this.vs);
    this.side = h('div', { class: 'side' });
    el.append(h('div', { class: 'work' }, this.toolsEl, this.pagesEl, this.stage, this.side));
    this.stage.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
    this.doc = { pages: [this.blankPage(1240, 1754)] };
    this.setTool('select'); this.fit();
  },
  blankPage(w, hh, bg = '#ffffff') { return { id: uid(), w, h: hh, bg, items: [] }; },
  get pg() { return this.doc.pages[this.page]; },
  items() { return this.pg.items; },
  byId(id) { return this.items().find((i) => i.id === id); },
  urlOf(it) { return it.data || Studio.url(it.src); },

  // --------------------------------------------------------- undo
  push() { this.undoS.push(JSON.stringify({ doc: this.doc, page: this.page })); if (this.undoS.length > 60) this.undoS.shift(); this.redoS = []; },
  undo() { if (!this.undoS.length) return; this.redoS.push(JSON.stringify({ doc: this.doc, page: this.page })); const s = JSON.parse(this.undoS.pop()); this.doc = s.doc; this.page = Math.min(s.page, this.doc.pages.length - 1); this.sel = []; this.draw(); },
  redo() { if (!this.redoS.length) return; this.undoS.push(JSON.stringify({ doc: this.doc, page: this.page })); const s = JSON.parse(this.redoS.pop()); this.doc = s.doc; this.page = s.page; this.sel = []; this.draw(); },

  // --------------------------------------------------------- documents
  async newDoc() {
    const v = await Studio.ask('New design', [{ key: 'size', label: 'Size', value: '1240x1754', options: SIZES }, { key: 'bg', label: 'Background', type: 'color', value: '#ffffff' }]);
    if (!v) return; const [w, hh] = v.size.split('x').map(Number);
    this.push(); this.doc = { pages: [this.blankPage(w, hh, v.bg)] }; this.page = 0; this.sel = []; this.name = 'Untitled design'; this.fit();
  },
  useTemplate(k) {
    this.push(); let t = TEMPLATES[k](); t = Array.isArray(t) ? t : [t];
    this.doc = { pages: t.map((p) => ({ id: uid(), ...p, items: p.items.map((i) => this.fixText({ id: uid(), opacity: 1, rot: 0, ...i })) })) };
    this.page = 0; this.sel = []; this.name = k; this.fit();
  },
  fixText(it) { if (it.type === 'text') { const m = measure(it); if (!it.w || it.align !== 'center') it.w = m.w; it.h = m.h; } return it; },
  async open(path, info) {
    if (info.kind === 'vector' && info.svg) {
      const meta = info.svg.match(/<metadata id="dp-design">([\s\S]*?)<\/metadata>/);
      if (meta) { this.doc = JSON.parse(decodeURIComponent(meta[1])); }
      else {
        const vb = (info.svg.match(/viewBox="([^"]+)"/) || [])[1]; const [, , vw, vh] = vb ? vb.split(/[\s,]+/).map(Number) : [0, 0, 1000, 1000];
        const data = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(info.svg);
        this.doc = { pages: [{ id: uid(), w: Math.round(vw) || 1000, h: Math.round(vh) || 1000, bg: '#ffffff', items: [{ id: uid(), type: 'svgraw', data, x: 0, y: 0, w: Math.round(vw) || 1000, h: Math.round(vh) || 1000, opacity: 1, rot: 0 }] }] };
        Studio.toast('Imported SVG artwork as one object');
      }
    } else if (info.kind === 'image') {        // a picture: start a page of its size with it placed, ready to design on
      const k = Math.min(1, 2400 / Math.max(info.width, info.height));
      this.doc = { pages: [this.blankPage(Math.round(info.width * k), Math.round(info.height * k))] }; this.page = 0;
      await this.accept(path, 'image', { ...info, width: info.width * k / 0.6, height: info.height * k / 0.6 });
      const it = this.items()[0]; Object.assign(it, { x: 0, y: 0, w: this.pg.w, h: this.pg.h }); this.sel = [];
    } else this.doc = info.data;
    this.page = 0; this.sel = []; this.undoS = []; this.name = stem(path); this.fit();
  },
  async accept(path, kind, info) {
    if (kind !== 'image') return Studio.toast('Design takes images');
    const w0 = info.width || 800, h0 = info.height || 600, k = Math.min(1, (this.pg.w * 0.6) / w0, (this.pg.h * 0.6) / h0);
    this.push(); const it = { id: uid(), type: 'image', src: path, x: Math.round((this.pg.w - w0 * k) / 2), y: Math.round((this.pg.h - h0 * k) / 2), w: Math.round(w0 * k), h: Math.round(h0 * k), opacity: 1, rot: 0 };
    this.items().push(it); this.sel = [it.id]; this.setTool('select'); this.draw();
  },
  save() { return Studio.saveAs(this.name + '.dpvector', (n) => Studio.api('save_json', this.doc, n.replace(/\.[^.]*$/, '') + '.dpvector')); },
  async inlined(page) {   // images as data URLs so the exported picture is self-contained
    const cache = this._cache || (this._cache = {});
    const p = deep(page);
    for (const it of p.items) if (it.type === 'image' && !it.data) {
      const u = Studio.url(it.src);
      if (!cache[u]) { const b = await (await fetch(u)).blob(); cache[u] = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); }
      it.data = cache[u];
    }
    return p;
  },
  async pagePNG(page, scale = 1) {
    const p = await this.inlined(page);
    const svg = pageSVG(p, (it) => it.data);
    const img = new Image(); const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('could not draw page')); img.src = url; });
    const c = document.createElement('canvas'); c.width = page.w * scale; c.height = page.h * scale;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    return c.toDataURL('image/png');
  },
  async export() {
    const v = await Studio.ask('Export design', [{ key: 'name', label: 'File name', value: this.name }, { key: 'fmt', label: 'Format', value: 'png', options: [
      { value: 'png', label: 'PNG (this page)' }, { value: 'pngall', label: 'PNG (every page)' }, { value: 'jpg', label: 'JPG (this page)' }, { value: 'pdf', label: 'PDF (all pages)' }, { value: 'svg', label: 'SVG (this page, editable)' }] },
      { key: 'scale', label: 'Scale', value: '1', options: ['1', '2', '0.5'] }]);
    if (!v) return; const base = v.name.replace(/\.[^.]+$/, ''), sc = Number(v.scale);
    const r = await Studio.run('Exporting', async () => {
      if (v.fmt === 'pdf') return Studio.api('save_pages_pdf', await Promise.all(this.doc.pages.map((p) => this.pagePNG(p, sc))), base + '.pdf');
      if (v.fmt === 'svg') { const p = await this.inlined(this.pg); const svg = pageSVG(p, (it) => it.data, `<metadata id="dp-design">${encodeURIComponent(JSON.stringify({ pages: [this.pg] }))}</metadata>`); return Studio.api('save_text', svg, base + '.svg'); }
      if (v.fmt === 'pngall') { let last; for (let i = 0; i < this.doc.pages.length; i++) last = await Studio.api('save_data', await this.pagePNG(this.doc.pages[i], sc), `${base}-${i + 1}.png`); return last; }
      return Studio.api('save_data', await this.pagePNG(this.pg, sc), base + '.' + v.fmt);
    });
    Studio._bust = Date.now(); Studio.refreshShelf(true); Studio.toast('Exported ' + baseName(r.path)); return r;
  },
  sendMenu(e) {
    const go = async (ed) => { const r = await Studio.run('Exporting', async () => Studio.api('save_data', await this.pagePNG(this.pg), `${this.name}-page${this.page + 1}.png`)); Studio.refreshShelf(true); Studio.sendTo(r.path, ed); };
    Studio.menu(e.clientX, e.clientY + 10, [{ label: 'Export this page and add to…' }, ...['photo', 'video', 'motion', 'pdf', 'docs'].map((k) => ({ label: EDITOR_NAMES[k], on: () => go(k) }))]);
  },

  // --------------------------------------------------------- view
  setZoom(z) { this.zoom = clamp(z, 0.05, 6); this.draw(); },
  fit() { const r = this.stage.getBoundingClientRect(), pad = Math.min(60, (r.width || 900) * 0.1); this.zoom = clamp(Math.min(((r.width || 900) - pad) / this.pg.w, ((r.height || 700) - pad) / this.pg.h), 0.05, 2); this.draw(); },
  resize() { this.fit(); },
  draw() {
    const pg = this.pg;
    this.vs.innerHTML = pageSVG(pg, (it) => this.urlOf(it));
    const svg = this.svg = this.vs.firstChild; svg.style.width = pg.w * this.zoom + 'px'; svg.style.height = pg.h * this.zoom + 'px';
    this.ui = document.createElementNS(NS, 'g'); svg.append(this.ui);
    svg.onpointerdown = (e) => this.down(e); svg.onpointermove = (e) => this.mv(e); svg.onpointerup = (e) => this.up(e); svg.ondblclick = (e) => this.dbl(e);
    this.zl.textContent = Math.round(this.zoom * 100) + '%';
    this.drawHandles(); this.drawPages(); this.panel();
  },
  drawHandles() {
    const ui = this.ui; ui.innerHTML = ''; const s = 1 / this.zoom;
    if (this.pen) { const d = pathD(this.pen.pts, false, this.pen.smooth); ui.innerHTML = `<path d="${d}" fill="none" stroke="#ff7a1a" stroke-width="${2 * s}"/>` + this.pen.pts.map(([x, y]) => `<rect x="${x - 4 * s}" y="${y - 4 * s}" width="${8 * s}" height="${8 * s}" fill="#fff" stroke="#ff7a1a"/>`).join(''); return; }
    for (const id of this.sel) {
      const it = this.byId(id); if (!it) continue;
      const b = this.box(it);
      ui.insertAdjacentHTML('beforeend', `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="none" stroke="#5aa9ff" stroke-width="${1.5 * s}" stroke-dasharray="${5 * s} ${3 * s}" pointer-events="none" ${it.rot ? `transform="rotate(${it.rot} ${b.x + b.w / 2} ${b.y + b.h / 2})"` : ''}/>`);
      if (this.sel.length === 1) {
        for (const [hx, hy, c] of [[0, 0, 'nw'], [0.5, 0, 'n'], [1, 0, 'ne'], [1, 0.5, 'e'], [1, 1, 'se'], [0.5, 1, 's'], [0, 1, 'sw'], [0, 0.5, 'w']])
          ui.insertAdjacentHTML('beforeend', `<rect data-h="${c}" x="${b.x + b.w * hx - 5 * s}" y="${b.y + b.h * hy - 5 * s}" width="${10 * s}" height="${10 * s}" fill="#fff" stroke="#5aa9ff" stroke-width="${1.5 * s}" style="cursor:${c}-resize"/>`);
        ui.insertAdjacentHTML('beforeend', `<circle data-h="rot" cx="${b.x + b.w / 2}" cy="${b.y - 28 * s}" r="${6 * s}" fill="#ff7a1a" style="cursor:grab"/>`);
      }
    }
  },
  box(it) {
    if (it.type === 'path') { const xs = it.pts.map((p) => p[0]), ys = it.pts.map((p) => p[1]); return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) || 1, h: Math.max(...ys) - Math.min(...ys) || 1 }; }
    if (it.type === 'line') return { x: Math.min(it.x, it.x + it.w), y: Math.min(it.y, it.y + it.h), w: Math.abs(it.w) || 1, h: Math.abs(it.h) || 1 };
    return { x: it.x, y: it.y, w: it.w, h: it.h };
  },
  drawPages() {
    const el = this.pagesEl; el.innerHTML = '';
    this.doc.pages.forEach((p, i) => {
      const d = h('div', { class: 'pg' + (i === this.page ? ' on' : ''), onclick: () => { this.page = i; this.sel = []; this.fit(); },
        oncontextmenu: (e) => { e.preventDefault(); Studio.menu(e.clientX, e.clientY, [{ label: 'Page ' + (i + 1) }, { label: 'Duplicate page', on: () => { this.push(); const c = deep(p); c.id = uid(); c.items.forEach((x) => (x.id = uid())); this.doc.pages.splice(i + 1, 0, c); this.page = i + 1; this.draw(); } },
          { label: 'Move up', on: () => { if (i > 0) { this.push(); const a = this.doc.pages; [a[i - 1], a[i]] = [a[i], a[i - 1]]; this.page = i - 1; this.draw(); } } },
          { label: 'Delete page', on: () => { if (this.doc.pages.length > 1) { this.push(); this.doc.pages.splice(i, 1); this.page = Math.max(0, i - 1); this.draw(); } } }]); } });
      d.innerHTML = pageSVG(p, (it) => this.urlOf(it)); d.append(h('div', {}, String(i + 1))); el.append(d);
    });
    el.append(UI.btn('＋ Page', () => { this.push(); this.doc.pages.splice(this.page + 1, 0, this.blankPage(this.pg.w, this.pg.h, this.pg.bg)); this.page++; this.sel = []; this.draw(); }, 'Add a page / slide'));
  },
  pt(e) { const r = this.svg.getBoundingClientRect(); return { x: (e.clientX - r.left) / this.zoom, y: (e.clientY - r.top) / this.zoom }; },

  // --------------------------------------------------------- interaction
  setTool(t) {
    if (t === 'image') { this.placeImage(); return; }
    this.tool = t; this.pen = null; $$('[data-tool]', this.toolsEl).forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    if (this.svg) { this.svg.style.cursor = t === 'select' ? 'default' : t === 'text' ? 'text' : 'crosshair'; this.drawHandles(); }
  },
  async placeImage() { const p = await Studio.pickFromShelf(['image'], 'Place an image'); if (p) Studio.sendTo(p, 'vector'); },
  down(e) {
    const p = this.pt(e); this.svg.setPointerCapture(e.pointerId);
    const hd = e.target.getAttribute && e.target.getAttribute('data-h');
    if (hd) { this.push(); const it = this.byId(this.sel[0]); this.drag = { mode: hd === 'rot' ? 'rot' : 'resize', hd, start: p, orig: deep(it), box: this.box(it) }; return; }
    if (this.tool === 'select') {
      const id = e.target.closest && e.target.closest('[data-id]') && e.target.closest('[data-id]').getAttribute('data-id');
      if (id) { if (e.shiftKey) this.sel = this.sel.includes(id) ? this.sel.filter((x) => x !== id) : [...this.sel, id]; else if (!this.sel.includes(id)) this.sel = [id];
        this.sel = this.withGroups(this.sel); }
      else this.sel = [];
      this.push(); this.drag = { mode: 'move', start: p, orig: this.sel.map((i) => deep(this.byId(i))), moved: false };
      this.drawHandles(); this.panel(); return;
    }
    if (this.tool === 'pen') { if (!this.pen) this.pen = { pts: [], smooth: e.altKey ? false : true }; this.pen.pts.push([p.x, p.y]); this.drawHandles(); return; }
    if (this.tool === 'text') { this.push(); const it = this.fixText({ id: uid(), type: 'text', x: p.x, y: p.y, text: 'Your text', size: Math.round(this.pg.h / 18), font: 'Segoe UI', weight: 700, fill: '#111111', align: 'left', opacity: 1, rot: 0 });
      this.items().push(it); this.sel = [it.id]; this.setTool('select'); this.draw(); setTimeout(() => { const ta = $('textarea', this.side); ta && (ta.focus(), ta.select()); }, 40); return; }
    this.push();
    const it = { id: uid(), type: this.tool, x: p.x, y: p.y, w: 0, h: 0, fill: this.tool === 'line' ? '' : (this.lastFill || '#ff7a1a'), stroke: this.tool === 'line' ? '#111111' : '', sw: this.tool === 'line' ? 6 : 0, opacity: 1, rot: 0, radius: 0 };
    this.items().push(it); this.sel = [it.id]; this.drag = { mode: 'create', start: p, it };
  },
  mv(e) {
    const d = this.drag; if (!d) return; const p = this.pt(e), dx = p.x - d.start.x, dy = p.y - d.start.y;
    if (d.mode === 'move') { d.moved = true; d.orig.forEach((o) => { const it = this.byId(o.id); if (it.type === 'path') it.pts = o.pts.map(([x, y]) => [x + dx, y + dy]); else { it.x = Math.round(o.x + dx); it.y = Math.round(o.y + dy); } }); }
    else if (d.mode === 'create') { const it = d.it; if (it.type === 'line') { it.w = dx; it.h = dy; } else { it.w = Math.abs(dx); it.h = e.shiftKey ? Math.abs(dx) : Math.abs(dy); it.x = dx < 0 ? p.x : d.start.x; it.y = dy < 0 && !e.shiftKey ? p.y : d.start.y; } }
    else if (d.mode === 'rot') { const it = this.byId(this.sel[0]), b = d.box; let a = Math.atan2(p.y - (b.y + b.h / 2), p.x - (b.x + b.w / 2)) * 180 / Math.PI + 90; if (e.shiftKey) a = Math.round(a / 15) * 15; it.rot = Math.round(a); }
    else if (d.mode === 'resize') this.resizeItem(this.byId(this.sel[0]), d, dx, dy, e.shiftKey);
    this.redraw();
  },
  resizeItem(it, d, dx, dy, keep) {
    const b = d.box, hd = d.hd; let { x, y, w, h: hh } = b;
    if (hd.includes('e')) w = b.w + dx; if (hd.includes('s')) hh = b.h + dy;
    if (hd.includes('w')) { w = b.w - dx; x = b.x + dx; } if (hd.includes('n')) { hh = b.h - dy; y = b.y + dy; }
    if (keep || it.type === 'text' || it.type === 'image' && !it.crop) { const k = Math.max(w / b.w, hh / b.h); if (hd.length === 2 || it.type === 'text') { w = b.w * k; hh = b.h * k; if (hd.includes('w')) x = b.x + b.w - w; if (hd.includes('n')) y = b.y + b.h - hh; } }
    w = Math.max(4, w); hh = Math.max(4, hh);
    const o = d.orig;
    if (it.type === 'path') { const kx = w / b.w, ky = hh / b.h; it.pts = o.pts.map(([px, py]) => [x + (px - b.x) * kx, y + (py - b.y) * ky]); }
    else if (it.type === 'line') { it.x = o.w < 0 ? x + w : x; it.y = o.h < 0 ? y + hh : y; it.w = o.w < 0 ? -w : w; it.h = o.h < 0 ? -hh : hh; }
    else if (it.type === 'text') { it.size = Math.max(4, Math.round(o.size * w / b.w)); this.fixText(it); it.x = Math.round(x); it.y = Math.round(y); }
    else Object.assign(it, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh) });
  },
  up() {
    const d = this.drag; this.drag = null; if (!d) return;
    if (d.mode === 'create') { const it = d.it; if (Math.abs(it.w) < 3 && Math.abs(it.h) < 3) { Object.assign(it, { x: it.x - 100, y: it.y - 100, w: 200, h: it.type === 'line' ? 0 : 200 }); if (it.type === 'line') it.w = 200; } this.setTool('select'); }
    if (d.mode === 'move' && !d.moved) this.undoS.pop();
    this.draw();
  },
  dbl(e) {
    if (this.pen) { this.finishPen(); return; }
    const t = e.target.closest && e.target.closest('[data-id]'); if (!t) return;
    const it = this.byId(t.getAttribute('data-id')); if (it && it.type === 'text') { const ta = $('textarea', this.side); ta && ta.focus(); }
  },
  finishPen(closed = false) {
    const pen = this.pen; this.pen = null;
    if (pen && pen.pts.length > 1) { this.push(); const it = { id: uid(), type: 'path', pts: pen.pts, closed, smooth: pen.smooth, fill: closed ? (this.lastFill || '#ff7a1a') : '', stroke: '#111111', sw: 6, opacity: 1, rot: 0 }; this.items().push(it); this.sel = [it.id]; }
    this.setTool('select'); this.draw();
  },
  redraw() { // fast path while dragging
    const pg = this.pg; const keep = this.ui; this.vs.innerHTML = pageSVG(pg, (it) => this.urlOf(it)); this.svg = this.vs.firstChild;
    this.svg.style.width = pg.w * this.zoom + 'px'; this.svg.style.height = pg.h * this.zoom + 'px'; this.svg.append(keep);
    this.svg.onpointerdown = (e) => this.down(e); this.svg.onpointermove = (e) => this.mv(e); this.svg.onpointerup = (e) => this.up(e); this.svg.ondblclick = (e) => this.dbl(e);
    this.drawHandles();
  },
  key(e) {
    const k = e.key.toLowerCase();
    if (this.pen && k === 'enter') return this.finishPen(e.shiftKey);
    if (this.pen && k === 'escape') { this.pen = null; this.drawHandles(); return; }
    if (e.ctrlKey && k === 'g') { e.preventDefault(); return e.shiftKey ? this.ungroup() : this.group(); }
    if (e.ctrlKey && k === 'd') { e.preventDefault(); return this.duplicate(); }
    if (e.ctrlKey && k === 'c') { this.clip = this.sel.map((i) => deep(this.byId(i))); return; }
    if (e.ctrlKey && k === 'v' && this.clip) { this.push(); const n = this.clip.map((o) => ({ ...deep(o), id: uid(), x: (o.x || 0) + 20, y: (o.y || 0) + 20, pts: o.pts && o.pts.map(([x, y]) => [x + 20, y + 20]) })); this.items().push(...n); this.sel = n.map((i) => i.id); this.draw(); return; }
    if (e.ctrlKey && k === 'a') { e.preventDefault(); this.sel = this.items().map((i) => i.id); this.draw(); return; }
    if (e.ctrlKey) return;
    if (k === 'delete' || k === 'backspace') return this.remove();
    if (k === 'escape') { this.sel = []; this.draw(); return; }
    if (k.startsWith('arrow') && this.sel.length) { const s = e.shiftKey ? 10 : 1, dx = k === 'arrowleft' ? -s : k === 'arrowright' ? s : 0, dy = k === 'arrowup' ? -s : k === 'arrowdown' ? s : 0; this.push();
      this.sel.forEach((id) => { const it = this.byId(id); if (it.type === 'path') it.pts = it.pts.map(([x, y]) => [x + dx, y + dy]); else { it.x += dx; it.y += dy; } }); this.draw(); e.preventDefault(); return; }
    const t = TOOLS.find((x) => x[3] === k); if (t) this.setTool(t[0]);
  },
  withGroups(ids) {   // selecting one member of a group selects the whole group
    const gs = new Set(ids.map((i) => (this.byId(i) || {}).group).filter(Boolean));
    return gs.size ? [...new Set([...ids, ...this.items().filter((x) => gs.has(x.group)).map((x) => x.id)])] : ids;
  },
  async boolean(op) {
    const picked = this.items().filter((i) => this.sel.includes(i.id));      // in stacking order: bottom first
    if (picked.length < 2) return Studio.toast('Select two or more shapes (Shift-click) first');
    const shapes = picked.map(shapeRings);
    if (shapes.some((s) => !s)) return Studio.toast('Boolean operations work on rectangles, ellipses, stars, triangles and closed paths');
    const rings = await Studio.run({ unite: 'Uniting', subtract: 'Subtracting', intersect: 'Intersecting', exclude: 'Excluding' }[op], () => Studio.api('vector_boolean', op, shapes));
    if (!rings.length) return Studio.toast('Nothing is left: the shapes do not overlap that way');
    this.push(); const base = picked[0];
    const it = { id: uid(), type: 'path', pts: rings.flat(), ringLens: rings.map((r) => r.length), closed: true, smooth: false,
      fill: base.fill && base.fill !== 'none' ? base.fill : '#ff7a1a', fill2: base.fill2, gdir: base.gdir, stroke: base.stroke, sw: base.sw, opacity: base.opacity ?? 1, shadow: base.shadow, rot: 0 };
    const at = this.items().indexOf(base);
    this.pg.items = this.items().filter((i) => !this.sel.includes(i.id)); this.pg.items.splice(Math.min(at, this.pg.items.length), 0, it);
    this.sel = [it.id]; this.draw(); Studio.toast(`${op[0].toUpperCase() + op.slice(1)}: ${rings.length} outline${rings.length > 1 ? 's' : ''}`);
  },
  group() { if (this.sel.length < 2) return Studio.toast('Select two or more objects (Shift-click) to group them'); this.push(); const g = uid(); this.sel.forEach((i) => (this.byId(i).group = g)); this.draw(); Studio.toast(`Grouped ${this.sel.length} objects`); },
  ungroup() { const n = this.sel.filter((i) => this.byId(i).group).length; if (!n) return; this.push(); this.sel.forEach((i) => delete this.byId(i).group); this.draw(); Studio.toast('Ungrouped'); },
  duplicate() { if (!this.sel.length) return; this.push(); const gmap = {}; const n = this.sel.map((i) => { const o = deep(this.byId(i)); o.id = uid(); if (o.group) o.group = gmap[o.group] || (gmap[o.group] = uid()); if (o.pts) o.pts = o.pts.map(([x, y]) => [x + 24, y + 24]); else { o.x += 24; o.y += 24; } return o; }); this.items().push(...n); this.sel = n.map((i) => i.id); this.draw(); },
  remove() { if (!this.sel.length) return; this.push(); this.pg.items = this.items().filter((i) => !this.sel.includes(i.id)); this.sel = []; this.draw(); },
  order(where) { if (!this.sel.length) return; this.push(); const picked = this.items().filter((i) => this.sel.includes(i.id)), rest = this.items().filter((i) => !this.sel.includes(i.id)); this.pg.items = where === 'front' ? [...rest, ...picked] : [...picked, ...rest]; this.draw(); },
  align(how) {
    if (!this.sel.length) return; this.push();
    for (const id of this.sel) { const it = this.byId(id), b = this.box(it); let dx = 0, dy = 0;
      if (how === 'left') dx = -b.x; if (how === 'hcenter') dx = (this.pg.w - b.w) / 2 - b.x; if (how === 'right') dx = this.pg.w - b.w - b.x;
      if (how === 'top') dy = -b.y; if (how === 'vcenter') dy = (this.pg.h - b.h) / 2 - b.y; if (how === 'bottom') dy = this.pg.h - b.h - b.y;
      if (it.type === 'path') it.pts = it.pts.map(([x, y]) => [x + dx, y + dy]); else { it.x = Math.round(it.x + dx); it.y = Math.round(it.y + dy); } }
    this.draw();
  },
  present() {
    let i = this.page; const ov = h('div', { class: 'present', tabindex: 0 }); document.body.append(ov);
    const show = () => { ov.innerHTML = pageSVG(this.doc.pages[i], (it) => this.urlOf(it)); };
    const close = () => { ov.remove(); document.removeEventListener('keydown', kd, true); };
    const kd = (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); else if (['ArrowRight', ' ', 'PageDown'].includes(e.key)) { i = Math.min(this.doc.pages.length - 1, i + 1); show(); } else if (['ArrowLeft', 'PageUp'].includes(e.key)) { i = Math.max(0, i - 1); show(); } };
    ov.onclick = () => { if (i < this.doc.pages.length - 1) { i++; show(); } else close(); };
    document.addEventListener('keydown', kd, true); show(); ov.requestFullscreen && ov.requestFullscreen().catch(() => {});
  },

  // --------------------------------------------------------- properties
  panel() {
    const s = this.side; s.innerHTML = '';
    const items = this.sel.map((i) => this.byId(i)).filter(Boolean);
    const set = (it, k, redraw = true) => (v) => { if (!this._pushedFor || this._pushedFor !== it.id + k) { this.push(); this._pushedFor = it.id + k; } it[k] = v; if (k === 'fill' || k === 'fill2') this.lastFill = it.fill; this.fixText(it); redraw ? this.redraw() : null; };
    if (!items.length) {
      const pg = this.pg;
      s.append(h('h4', {}, `Page ${this.page + 1} of ${this.doc.pages.length}`), UI.select('Size', `${pg.w}x${pg.h}`, [{ value: `${pg.w}x${pg.h}`, label: `${pg.w} × ${pg.h}` }, ...SIZES], (v) => { this.push(); [pg.w, pg.h] = v.split('x').map(Number); this.fit(); }),
        UI.color('Background', pg.bg || '#ffffff', (v) => { pg.bg = v; this.redraw(); this.drawPages(); }),
        h('div', { class: 'row' }, h('label', {}, 'Gradient'), h('input', { type: 'color', value: toHex(pg.bg2 || '#000000'), oninput: (e) => { pg.bg2 = e.target.value; this.redraw(); } }), UI.btn('none', () => { pg.bg2 = ''; this.draw(); })),
        h('div', { class: 'hint' }, 'Pick a tool on the left, or a template above. Drag images from the shelf onto the page. Shift-click to select several, Ctrl+C / Ctrl+V to copy, arrows to nudge.'));
      return;
    }
    if (items.length > 1) s.append(h('h4', {}, `${items.length} objects`), h('div', { class: 'row' }, UI.btn('Group', () => this.group(), 'Group (Ctrl+G)'), UI.btn('Ungroup', () => this.ungroup(), 'Ungroup (Ctrl+Shift+G)')),
      h('h4', {}, 'Combine shapes'), h('div', { class: 'row' }, UI.btn('Unite', () => this.boolean('unite'), 'Merge into one shape'), UI.btn('Subtract', () => this.boolean('subtract'), 'Cut the shapes on top out of the bottom one'),
        UI.btn('Intersect', () => this.boolean('intersect'), 'Keep only where they overlap'), UI.btn('Exclude', () => this.boolean('exclude'), 'Keep only where they do not overlap')));
    const it = items[0];
    s.append(h('h4', {}, 'Align to page'), h('div', { class: 'row' }, [['⇤', 'left'], ['↔', 'hcenter'], ['⇥', 'right'], ['⤒', 'top'], ['↕', 'vcenter'], ['⤓', 'bottom']].map(([l, a]) => UI.btn(l, () => this.align(a), 'Align ' + a))));
    if (items.length > 1) return;
    s.append(h('h4', {}, it.type === 'svgraw' ? 'Artwork' : it.type), h('div', { class: 'grid2' },
      UI.num('X', it.x ?? this.box(it).x, (v) => { this.push(); if (it.type === 'path') { const b = this.box(it); it.pts = it.pts.map(([x, y]) => [x + v - b.x, y]); } else it.x = v; this.draw(); }),
      UI.num('Y', it.y ?? this.box(it).y, (v) => { this.push(); if (it.type === 'path') { const b = this.box(it); it.pts = it.pts.map(([x, y]) => [x, y + v - b.y]); } else it.y = v; this.draw(); }),
      it.type !== 'path' && it.type !== 'text' ? UI.num('Width', it.w, (v) => { this.push(); it.w = v; this.draw(); }) : '', it.type !== 'path' && it.type !== 'text' ? UI.num('Height', it.h, (v) => { this.push(); it.h = v; this.draw(); }) : '',
      UI.num('Rotation°', it.rot || 0, (v) => { this.push(); it.rot = v; this.draw(); })));
    if (it.type === 'text') s.append(UI.text('Text', it.text, set(it, 'text'), true), UI.select('Font', it.font, FONTS, set(it, 'font')), UI.range('Size', 6, 400, 1, it.size, set(it, 'size')),
      h('div', { class: 'row' }, h('label', {}, 'Style'), UI.btn('B', () => { set(it, 'weight')(it.weight >= 600 ? 400 : 700); this.panel(); }, 'Bold', it.weight >= 600 ? 'on' : ''), UI.btn('I', () => { set(it, 'italic')(!it.italic); this.panel(); }, 'Italic', it.italic ? 'on' : '')),
      UI.select('Align', it.align || 'left', ['left', 'center', 'right'], set(it, 'align')), UI.range('Letter spacing', -5, 40, 0.5, it.ls || 0, set(it, 'ls')), UI.range('Line height', 0.8, 2.4, 0.05, it.lh || 1.2, set(it, 'lh')),
      h('div', { class: 'row' }, h('label', {}, 'Label box'), h('input', { type: 'color', value: toHex(it.bg || '#ffff00'), oninput: (e) => set(it, 'bg')(e.target.value) }), UI.btn('none', () => { set(it, 'bg')(''); })));
    if (!['image', 'svgraw', 'line'].includes(it.type) && !(it.type === 'path' && !it.closed && !it.ringLens)) s.append(UI.color('Fill', it.fill || '#ffffff', set(it, 'fill')),
      h('div', { class: 'row' }, h('label', {}, 'Gradient'), h('input', { type: 'color', value: toHex(it.fill2 || '#000000'), oninput: (e) => set(it, 'fill2')(e.target.value) }),
        UI.btn(it.gdir === 'h' ? '→' : '↓', () => { set(it, 'gdir')(it.gdir === 'h' ? 'v' : 'h'); this.panel(); }, 'Gradient direction'), UI.btn('none', () => { set(it, 'fill2')(''); })),
      UI.btn('No fill', () => set(it, 'fill')('none')));
    if (it.type !== 'image' && it.type !== 'svgraw') s.append(UI.color('Outline', it.stroke || '#000000', set(it, 'stroke')), UI.range('Outline width', 0, 60, 1, it.sw || 0, set(it, 'sw')),
      h('div', { class: 'row' }, UI.btn('Dashed', () => { set(it, 'dash')(!it.dash); this.panel(); }, 'Dashed outline', it.dash ? 'on' : '')));
    if (['rect', 'image'].includes(it.type)) s.append(UI.range('Corner radius', 0, 300, 1, it.radius || 0, set(it, 'radius')));
    if (it.type === 'image') s.append(h('div', { class: 'row' }, UI.btn('Fill frame (crop)', () => { set(it, 'crop')(!it.crop); this.panel(); }, 'Crop instead of stretch', it.crop ? 'on' : ''), UI.btn('Edit in Photo', () => Studio.open(it.src, 'photo'))));
    if (it.type === 'star') s.append(UI.range('Points', 3, 16, 1, it.points_n || 5, set(it, 'points_n')), UI.range('Inner size', 0.1, 0.95, 0.01, it.inner || 0.45, set(it, 'inner')));
    if (it.type === 'path' && !it.ringLens) s.append(h('div', { class: 'row' }, UI.btn('Smooth', () => { set(it, 'smooth')(!it.smooth); this.panel(); }, 'Smooth curve', it.smooth ? 'on' : ''), UI.btn(it.closed ? 'Open shape' : 'Close shape', () => { set(it, 'closed')(!it.closed); if (it.closed && !it.fill) it.fill = '#ff7a1a'; this.draw(); })));
    s.append(UI.range('Opacity', 0, 1, 0.01, it.opacity ?? 1, set(it, 'opacity')), h('div', { class: 'row' }, UI.btn('Shadow', () => { set(it, 'shadow')(!it.shadow); this.panel(); }, 'Drop shadow', it.shadow ? 'on' : '')));
    s.append(h('h4', {}, 'Layers on this page'), h('div', { class: 'list' }, [...this.items()].reverse().map((x) => h('div', { class: 'item' + (this.sel.includes(x.id) ? ' on' : ''), onclick: () => { this.sel = [x.id]; this.draw(); } },
      h('span', { class: 'name' }, x.type === 'text' ? '“' + String(x.text).slice(0, 24) + '”' : x.type === 'image' ? baseName(x.src) : x.type),
      h('button', { title: x.hidden ? 'Show' : 'Hide', onclick: (e) => { e.stopPropagation(); this.push(); x.hidden = !x.hidden; this.draw(); } }, x.hidden ? '–' : '👁')))));
  },
};
Studio.register('vector', V);
})();
