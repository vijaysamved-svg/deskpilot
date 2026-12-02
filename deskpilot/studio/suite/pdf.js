/* PDF editor: page organiser (merge, split, reorder, rotate, delete, insert) + notes, highlights and boxes. */
'use strict';
(() => {
const PD = {
  pages: [], annots: [], selected: new Set(), mode: 'grid', cur: 0, tool: 'select', selA: null, name: 'Untitled', src: null, sizes: {}, thumbs: {}, undoS: [], redoS: [],

  mount(el) {
    this.el = el;
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, 'PDF'), UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['pdf'], 'Open a PDF'); if (p) Studio.open(p, 'pdf'); }),
      UI.btn('＋ Insert…', () => this.insert(), 'Add pages from another PDF or images'), UI.btn('Save PDF', () => this.save(), 'Write the finished PDF into the project', 'primary'), UI.sep(),
      UI.btn('⟲', () => this.rotate(-90), 'Rotate selected pages left'), UI.btn('⟳', () => this.rotate(90), 'Rotate selected pages right'), UI.btn('⧉', () => this.dupPages(), 'Duplicate selected pages'),
      UI.btn('🗑', () => this.delPages(), 'Delete selected pages'), UI.btn('↶', () => this.undo()), UI.btn('↷', () => this.redo()), UI.sep(),
      UI.btn('Extract', () => this.extract(), 'Selected pages into a new PDF'), UI.btn('Split', () => this.split(), 'One PDF per page'), UI.btn('Compress', () => this.compress()),
      UI.btn('To images', () => this.toImages()), UI.btn('Text', () => this.text(), 'Show the text inside'), h('div', { class: 'grow' }),
      this.modeBtn = UI.btn('✎ Notes view', () => this.setMode(this.mode === 'grid' ? 'page' : 'grid'), 'Switch between the page grid and adding notes')));
    this.stage = h('div', { class: 'stage' }); this.side = h('div', { class: 'side' });
    el.append(h('div', { class: 'work' }, this.stage, this.side)); this.draw();
  },
  push() { this.undoS.push(JSON.stringify({ p: this.pages, a: this.annots })); this.redoS = []; },
  undo() { if (!this.undoS.length) return; this.redoS.push(JSON.stringify({ p: this.pages, a: this.annots })); const s = JSON.parse(this.undoS.pop()); this.pages = s.p; this.annots = s.a; this.draw(); },
  redo() { if (!this.redoS.length) return; this.undoS.push(JSON.stringify({ p: this.pages, a: this.annots })); const s = JSON.parse(this.redoS.pop()); this.pages = s.p; this.annots = s.a; this.draw(); },
  async open(path, info) {
    this.src = path; this.name = stem(path); this.sizes[path] = info.sizes;
    this.formFields = await Studio.api('pdf_fields', path).catch(() => []); this.fields = {};
    for (const f of this.formFields) this.fields[f.name] = f.kind === 'checkbox' ? f.value !== '/Off' && f.value !== '' : f.value;
    this.pages = Array.from({ length: info.pages }, (_, i) => ({ id: uid(), src: path, page: i + 1, rotate: 0 }));
    this.annots = []; this.selected = new Set(); this.cur = 0; this.undoS = []; this.setMode('grid');
  },
  async accept(path, kind, info) {
    if (kind === 'pdf') { info = info || await Studio.api('open', path); this.sizes[path] = info.sizes; this.push(); this.insertAt(Array.from({ length: info.pages }, (_, i) => ({ id: uid(), src: path, page: i + 1, rotate: 0 }))); }
    else if (kind === 'image') { this.push(); this.insertAt([{ id: uid(), src: path, page: 1, rotate: 0, image: true, iw: info.width, ih: info.height }]); }
    else return Studio.toast('PDF takes PDFs and images');
    if (!this.src) this.name = stem(path); this.draw();
  },
  insertAt(list) { const after = this.selected.size ? Math.max(...[...this.selected].map((id) => this.pages.findIndex((p) => p.id === id))) + 1 : this.pages.length; this.pages.splice(after, 0, ...list); },
  async insert() { const p = await Studio.pickFromShelf(['pdf', 'image'], 'Insert pages from'); if (p) this.accept(p, Studio.kindOf(p)); },
  sel() { return this.selected.size ? this.pages.filter((p) => this.selected.has(p.id)) : []; },
  rotate(d) { const s = this.sel().length ? this.sel() : this.mode === 'page' ? [this.pages[this.cur]] : []; if (!s.length) return Studio.toast('Select pages first (click, Ctrl-click, Shift-click)'); this.push(); s.forEach((p) => (p.rotate = ((p.rotate || 0) + d + 360) % 360)); this.draw(); },
  dupPages() { const s = this.sel(); if (!s.length) return; this.push(); this.insertAt(s.map((p) => ({ ...p, id: uid() }))); this.draw(); },
  delPages() { const s = this.sel(); if (!s.length) return; if (s.length === this.pages.length) return Studio.toast('A PDF needs at least one page'); this.push(); this.pages = this.pages.filter((p) => !this.selected.has(p.id)); this.annots = this.annots.filter((a) => this.pages.some((p) => p.id === a.pid)); this.selected.clear(); this.draw(); },
  key(e) { if (e.key === 'Delete') { if (this.mode === 'page' && this.selA) { this.push(); this.annots = this.annots.filter((a) => a.id !== this.selA); this.selA = null; this.draw(); } else this.delPages(); }
    if (e.ctrlKey && e.key.toLowerCase() === 'a' && this.mode === 'grid') { e.preventDefault(); this.pages.forEach((p) => this.selected.add(p.id)); this.draw(); }
    if (this.mode === 'page' && (e.key === 'PageDown' || e.key === 'ArrowRight')) { this.cur = Math.min(this.pages.length - 1, this.cur + 1); this.draw(); }
    if (this.mode === 'page' && (e.key === 'PageUp' || e.key === 'ArrowLeft')) { this.cur = Math.max(0, this.cur - 1); this.draw(); } },
  setMode(m) { this.mode = m; this.modeBtn.textContent = m === 'grid' ? '✎ Notes view' : '▦ Page grid'; this.draw(); },
  size(p) { if (p.image) return { w: p.iw * 72 / 150, h: p.ih * 72 / 150 }; const s = (this.sizes[p.src] || [])[p.page - 1]; return s ? { w: s.w, h: s.h } : { w: 595, h: 842 }; },
  async thumb(p, dpi) {
    if (p.image) return Studio.url(p.src);
    const k = `${p.src}|${p.page}|${dpi}`; if (!this.thumbs[k]) this.thumbs[k] = Studio.api('pdf_page', p.src, p.page, dpi).catch(() => ''); return this.thumbs[k];
  },
  draw() {
    const st = this.stage; st.innerHTML = '';
    if (!this.pages.length) { st.append(h('div', { class: 'empty' }, 'Open a PDF, or drag PDFs and images from the shelf here to combine them into one PDF.')); this.panel(); return; }
    if (this.mode === 'grid') this.drawGrid(); else this.drawPage(); this.panel();
  },
  drawGrid() {
    const grid = h('div', { class: 'thumbs' }); let dragId = null;
    this.pages.forEach((p, i) => {
      const img = h('img', { alt: `Page ${i + 1}`, style: { transform: `rotate(${p.rotate || 0}deg)` } });
      this.thumb(p, 30).then((u) => (img.src = u));
      const card = h('div', { class: 'pthumb' + (this.selected.has(p.id) ? ' on' : ''), draggable: true, tabindex: 0,
        onclick: (e) => { if (e.shiftKey && this.last != null) { const [a, b] = [this.last, i].sort((x, y) => x - y); for (let k = a; k <= b; k++) this.selected.add(this.pages[k].id); }
          else if (e.ctrlKey) this.selected.has(p.id) ? this.selected.delete(p.id) : this.selected.add(p.id); else { this.selected = new Set([p.id]); } this.last = i; this.draw(); },
        ondblclick: () => { this.cur = i; this.setMode('page'); },
        ondragstart: (e) => { dragId = p.id; e.dataTransfer.setData('text/plain', p.id); }, ondragover: (e) => { e.preventDefault(); card.classList.add('drop'); }, ondragleave: () => card.classList.remove('drop'),
        ondrop: (e) => { e.preventDefault(); e.stopPropagation(); const from = this.pages.findIndex((x) => x.id === (dragId || e.dataTransfer.getData('text/plain'))); if (from < 0 || from === i) return this.draw(); this.push(); const [m] = this.pages.splice(from, 1); this.pages.splice(i, 0, m); this.draw(); } },
        img, h('small', {}, `${i + 1}${p.src !== this.src ? ' · ' + baseName(p.src) : ''}${p.rotate ? ` · ${p.rotate}°` : ''}`));
      grid.append(card);
    });
    this.stage.append(grid);
  },
  drawPage() {
    const p = this.pages[this.cur], sz = this.size(p), zoom = Math.min(1.6, ((this.stage.clientWidth || 800) - 60) / sz.w);
    const wrap = h('div', { class: 'pview', style: { width: sz.w * zoom + 'px', height: sz.h * zoom + 'px' } });
    const img = h('img', { alt: 'Page' }); this.thumb(p, 110).then((u) => (img.src = u)); wrap.append(img);
    const nav = h('div', { class: 'bar', style: { justifyContent: 'center', position: 'sticky', top: 0, zIndex: 5 } }, UI.btn('◀', () => { this.cur = Math.max(0, this.cur - 1); this.draw(); }), h('span', {}, `Page ${this.cur + 1} of ${this.pages.length}`),
      UI.btn('▶', () => { this.cur = Math.min(this.pages.length - 1, this.cur + 1); this.draw(); }), UI.sep(),
      ...[['select', '➤ Select'], ['sign', '✍ Sign'], ['stamp', '🏷 Stamp'], ['field', '▭ Form field'], ['redact', '■ Redact'], ['replace', '✎ Replace text'], ['write', 'A Add text'], ['whiteout', '▯ White-out'], ['text', '💬 Comment'], ['highlight', '▬ Highlight'], ['box', '▭ Box']].map(([t, l]) => UI.btn(l, () => { this.tool = t; this.draw(); }, null, this.tool === t ? 'on' : '')));
    if (p.src === this.src && !p.image) for (const f of (this.formFields || []).filter((x) => x.page === p.page)) {
      const v = this.fields[f.name];
      wrap.append(h('div', { title: 'Form field: ' + f.name, style: { position: 'absolute', left: f.x * zoom + 'px', top: f.y * zoom + 'px', width: f.width * zoom + 'px', height: f.height * zoom + 'px',
        background: 'rgba(90,169,255,.12)', outline: '1px solid rgba(90,169,255,.7)', color: '#000', font: `${Math.max(8, f.height * 0.6 * zoom)}px Helvetica, Arial`, display: 'flex', alignItems: 'center', paddingLeft: '2px', overflow: 'hidden', pointerEvents: 'none' } },
        f.kind === 'checkbox' ? (v ? '✔' : '') : String(v || '')));
    }
    for (const a of this.annots.filter((x) => x.pid === p.id)) {
      const page = ['replace', 'write', 'whiteout'].includes(a.type);
      const el = h('div', { class: `annot ${a.type}${a.id === this.selA ? ' on' : ''}`, title: page ? 'Written into the page when you save' : 'Comment (a note on top of the page)',
        style: { left: a.x * zoom + 'px', top: a.y * zoom + 'px', width: a.width * zoom + 'px', height: a.height * zoom + 'px',
          color: ['text', 'replace', 'write'].includes(a.type) ? a.color : '', borderColor: a.type === 'box' ? a.color : '', background: a.type === 'highlight' ? a.color + '77' : ['whiteout', 'replace'].includes(a.type) ? (a.bg || '#ffffff') : '',
          fontSize: (a.size || 14) * zoom + 'px', fontWeight: a.bold ? 700 : 400, fontFamily: page ? 'Helvetica, Arial, sans-serif' : '', whiteSpace: 'pre', lineHeight: 1.2,
          display: a.type === 'replace' ? 'flex' : '', alignItems: 'center', outline: page ? '1px dashed rgba(90,169,255,.6)' : '' } },
        ['text', 'replace', 'write'].includes(a.type) ? a.text : '');
      if (a.type === 'redact') Object.assign(el.style, { background: '#000', outline: '2px dashed #ff5d6c' }), (el.title = 'Redaction: removed from the file when you save');
      if (a.type === 'field') { Object.assign(el.style, { background: 'rgba(90,169,255,.15)', outline: '1px dashed #3b6fd8', color: '#1f4fa8', fontSize: '11px', display: 'flex', alignItems: 'center', paddingLeft: '3px' }); el.textContent = (a.kind === 'checkbox' ? '☐ ' : '') + a.name; el.title = 'New form field'; }
      if (a.type === 'stamp') { Object.assign(el.style, { border: `${Math.max(1.5, a.height * zoom / 16)}px solid ${a.color}`, color: a.color, fontWeight: 700, fontFamily: 'Helvetica, Arial', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: Math.min(a.height * 0.55, a.width / Math.max(1, a.text.length) * 1.65) * zoom + 'px', letterSpacing: '1px' }); el.textContent = a.text.toUpperCase(); }
      if (a.type === 'image') el.append(h('img', { src: Studio.url(a.src), alt: '', style: { width: '100%', height: '100%', objectFit: 'fill', pointerEvents: 'none' } }));
      if (a.type === 'ink') el.innerHTML = `<svg viewBox="0 0 1 1" preserveAspectRatio="none" style="width:100%;height:100%;overflow:visible">${a.strokes.map((s) => `<polyline points="${s.map(([x, y]) => x + ',' + y).join(' ')}" fill="none" stroke="${a.color}" stroke-width="${Math.max(1.2, a.height * zoom / 30)}" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}</svg>`;
      el.onpointerdown = (e) => { e.stopPropagation(); this.selA = a.id; this.panel(); $$('.annot.on', wrap).forEach((x) => x.classList.remove('on')); el.classList.add('on');
        const x0 = e.clientX, y0 = e.clientY, ox = a.x, oy = a.y; let pushed = false;
        const mv = (ev) => { if (!pushed) { this.push(); pushed = true; } a.x = ox + (ev.clientX - x0) / zoom; a.y = oy + (ev.clientY - y0) / zoom; el.style.left = a.x * zoom + 'px'; el.style.top = a.y * zoom + 'px'; };
        const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); };
      wrap.append(el);
    }
    wrap.onpointerdown = async (e) => {
      if (this.tool === 'select') { this.selA = null; this.draw(); return; }
      if (this.tool === 'sign') {
        const r0 = wrap.getBoundingClientRect(), px = (e.clientX - r0.left) / zoom, py = (e.clientY - r0.top) / zoom;
        const strokes = this.signature || await this.signaturePad(); if (!strokes) return;
        this.push(); const a = { id: uid(), pid: p.id, type: 'ink', strokes, x: px, y: py - 20, width: 180, height: 50, color: '#14286e' };
        this.annots.push(a); this.selA = a.id; this.tool = 'select'; this.draw(); return;
      }
      const r = wrap.getBoundingClientRect(), x = (e.clientX - r.left) / zoom, y = (e.clientY - r.top) / zoom;
      const T = this.tool;
      if (T === 'stamp') { const st = this.stampKind || { text: 'Approved', color: '#1a7f37' }; this.push();
        const a = st.src ? { id: uid(), pid: p.id, type: 'image', src: st.src, x, y, width: 120, height: 120 * (st.ratio || 0.6) } : { id: uid(), pid: p.id, type: 'stamp', text: st.text, color: st.color, x, y, width: 26 + st.text.length * 13, height: 40 };
        this.annots.push(a); this.selA = a.id; this.tool = 'select'; this.draw(); return; }
      if (T === 'field') this.fieldN = (this.fieldN || 0) + 1;
      this.push(); const a = { id: uid(), pid: p.id, type: T, x, y, ...(T === 'field' ? { kind: this.fieldKind || 'text', name: `${this.fieldKind === 'checkbox' ? 'Check' : 'Field'} ${this.fieldN}` } : {}), width: ['text', 'write'].includes(T) ? 200 : 160, height: ['text', 'write'].includes(T) ? 24 : 20,
        text: T === 'text' ? 'Note' : T === 'replace' ? 'New text' : 'Your text', color: T === 'highlight' ? '#ffee00' : ['replace', 'write'].includes(T) ? '#000000' : '#cc0000', size: T === 'text' ? 14 : 12 };
      this.annots.push(a); this.selA = a.id;
      const ghost = h('div', { class: 'annot', style: { left: x * zoom + 'px', top: y * zoom + 'px', border: '1px dashed var(--accent)' } }); wrap.append(ghost);
      const mv = (ev) => { a.width = Math.max(20, (ev.clientX - r.left) / zoom - x); a.height = Math.max(14, (ev.clientY - r.top) / zoom - y); Object.assign(ghost.style, { width: a.width * zoom + 'px', height: a.height * zoom + 'px' }); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); this.tool = 'select'; this.draw(); if (['text', 'replace', 'write'].includes(a.type)) setTimeout(() => { const ta = $('textarea', this.side); ta && (ta.focus(), ta.select()); }, 40); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    };
    this.stage.append(nav, wrap, h('div', { class: 'hint', style: { textAlign: 'center', marginBottom: '20px' } }, p.rotate ? 'This page will be rotated when saved; notes stay on the page.' : 'Pick Note, Highlight or Box above, then drag on the page.'));
  },
  panel() {
    const s = this.side; s.innerHTML = '';
    const tools = [['⇪', 'Export a PDF', 'Word, text, web page or pictures', () => this.exportPdf()], ['✍', 'Fill & Sign', 'Fill the form, sign it', () => this.fillSign()],
      ['✎', 'Edit a PDF', 'Replace or add text, white-out', () => { this.tool = 'replace'; this.setMode('page'); }], ['＋', 'Create a PDF', 'From pictures and other PDFs', () => this.create()],
      ['⧉', 'Combine files', 'Add pages from other files', () => this.insert()], ['▦', 'Organize pages', 'Reorder, rotate, delete, split', () => this.setMode('grid')],
      ['💬', 'Add comments', 'Notes, highlights, boxes', () => { this.tool = 'text'; this.setMode('page'); }], ['⌕', 'Scan & OCR', 'Read scanned text, make it searchable', () => this.ocr()],
      ['🔒', 'Protect a PDF', 'Password, block copying or editing', () => this.protect()], ['■', 'Redact a PDF', 'Remove private text for good', () => { this.tool = 'redact'; this.setMode('page'); Studio.toast('Drag black boxes over what must go; Save PDF removes it from the file'); }],
      ['⇲', 'Compress a PDF', 'Make the file smaller', () => this.compress()], ['▭', 'Prepare a form', 'Add fillable fields', () => this.prepareForm()],
      ['🏷', 'Add a stamp', 'Approved, Paid, Draft… or a picture', () => this.chooseStamp()], ['🔏', 'Use a certificate', 'Certified digital signature', () => this.certificate()]];
    s.append(h('h4', {}, 'All tools'), h('div', { class: 'tool-list' }, tools.map(([ic, name, sub, fn]) => h('button', { class: 'tool-item', type: 'button', onclick: fn, title: sub, 'aria-label': name }, h('i', {}, ic), h('span', {}, h('b', {}, name), h('small', {}, sub))))));
    s.append(h('h4', {}, 'Document'), h('div', { class: 'hint' }, `${this.pages.length} pages · ${new Set(this.pages.map((p) => p.src)).size} source files · ${this.annots.length} notes`),
      h('div', { class: 'hint' }, 'Click to select pages, Ctrl/Shift-click for more, drag to reorder, double-click to add notes. Drop PDFs or images from the shelf to merge them.'));
    if (this.formFields && this.formFields.length) {
      s.append(h('h4', {}, `Form fields (${this.formFields.length})`));
      for (const f of this.formFields) {
        if (f.kind === 'checkbox') s.append(h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: !!this.fields[f.name], onchange: (e) => { this.fields[f.name] = e.target.checked; if (this.mode === 'page') this.draw(); } }), f.name));
        else if (f.kind !== 'signature') s.append(h('label', { class: 'list' }, f.name + (f.page ? ` (page ${f.page})` : ''), h('input', { value: this.fields[f.name] || '', oninput: (e) => { this.fields[f.name] = e.target.value; } , onchange: () => this.mode === 'page' && this.draw() })));
      }
      s.append(h('div', { class: 'hint' }, 'Save PDF writes these values into the form.'));
    }
    s.append(h('h4', {}, 'Signature'), h('div', { class: 'row' }, UI.btn(this.signature ? 'Redraw signature' : 'Draw signature', async () => { this.signature = null; await this.signaturePad(); this.panel(); }),
      this.signature ? UI.btn('Place on page', () => { this.tool = 'sign'; this.setMode('page'); Studio.toast('Click on the page where the signature goes'); }) : ''),
      h('div', { class: 'hint' }, 'Your signature stays in this window only (it is not saved anywhere until you place it in a PDF).'));
    const a = this.mode === 'page' && this.annots.find((x) => x.id === this.selA);
    if (a) {
      const set = (k, num) => (v) => { a[k] = num ? +v : v; this.draw(); };
      const hasText = ['text', 'replace', 'write'].includes(a.type);
      s.append(h('h4', {}, { text: 'Comment', replace: 'Replace text', write: 'Added text', whiteout: 'White-out', highlight: 'Highlight', box: 'Box', ink: 'Signature', redact: 'Redaction', field: 'New form field', stamp: 'Stamp', image: 'Picture stamp' }[a.type] || a.type),
        a.type === 'field' ? UI.text('Field name', a.name, (v) => { a.name = v; this.draw(); }) : '', a.type === 'field' ? UI.select('Kind', a.kind, [{ value: 'text', label: 'Text box' }, { value: 'checkbox', label: 'Checkbox' }], (v) => { a.kind = v; this.draw(); }) : '',
        a.type === 'stamp' ? UI.text('Stamp text', a.text, (v) => { a.text = v; this.draw(); }) : '',
        a.type === 'redact' ? h('div', { class: 'hint' }, 'Everything under the black box is removed from the file when you save (the page is rebuilt as a picture, then read back with OCR so the rest stays searchable).') : '',
        ['replace', 'write', 'whiteout'].includes(a.type) ? h('div', { class: 'hint' }, 'Written into the page itself when you save (not a comment). Cover the old text with the box, then type the new text.') : '',
        hasText ? UI.text('Text', a.text, (v) => { a.text = v; const el = $('.annot.on', this.stage); if (el) el.textContent = v; }, true) : '',
        hasText ? UI.range('Size', 6, 72, 1, a.size || 14, set('size', true)) : '',
        ['replace', 'write'].includes(a.type) ? h('div', { class: 'row' }, UI.btn('Bold', () => { a.bold = !a.bold; this.draw(); }, 'Bold', a.bold ? 'on' : '')) : '',
        !['whiteout', 'redact', 'field', 'image'].includes(a.type) ? UI.color('Colour', a.color, set('color')) : '', ['whiteout', 'replace'].includes(a.type) ? UI.color('Cover colour', a.bg || '#ffffff', set('bg')) : '',
        h('div', { class: 'grid2' }, UI.num('Width', a.width, set('width', true)), UI.num('Height', a.height, set('height', true))),
        UI.btn('Delete note', () => { this.push(); this.annots = this.annots.filter((x) => x.id !== a.id); this.selA = null; this.draw(); }));
    }
  },
  signaturePad() {
    return new Promise((resolve) => {
      const cv = h('canvas', { width: 560, height: 180, style: { background: '#fff', borderRadius: '6px', touchAction: 'none', cursor: 'crosshair', maxWidth: '80vw' }, 'aria-label': 'Signature pad' });
      const x = cv.getContext('2d'); x.lineWidth = 2.5; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#14286e';
      let strokes = [], cur = null;
      const guide = () => { x.clearRect(0, 0, 560, 180); x.save(); x.strokeStyle = '#ccc'; x.lineWidth = 1; x.beginPath(); x.moveTo(20, 140); x.lineTo(540, 140); x.stroke(); x.restore();
        for (const s of strokes) { x.beginPath(); s.forEach(([px, py], i) => (i ? x.lineTo(px * 560, py * 180) : x.moveTo(px * 560, py * 180))); x.stroke(); } };
      guide();
      cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); cur = []; strokes.push(cur); add(e); };
      const add = (e) => { const b = cv.getBoundingClientRect(); cur.push([+((e.clientX - b.left) / b.width).toFixed(4), +((e.clientY - b.top) / b.height).toFixed(4)]); guide(); };
      cv.onpointermove = (e) => { if (cur) add(e); }; cv.onpointerup = () => (cur = null);
      const body = h('div', { class: 'list', style: { gap: '8px' } }, h('div', { class: 'hint' }, 'Sign with the mouse, a pen or your finger. It is placed on the page as crisp lines with no box behind it.'), cv,
        h('div', { class: 'row' }, UI.btn('Clear', () => { strokes = []; guide(); })));
      Studio.modal('Your signature', body, [['Cancel', null], ['Use this signature', true]]).then((ok) => {
        if (!ok || !strokes.length) return resolve(null);
        const xs = strokes.flat().map((p) => p[0]), ys = strokes.flat().map((p) => p[1]);   // trim to the ink
        const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(0.01, Math.max(...xs) - x0), hh = Math.max(0.01, Math.max(...ys) - y0);
        this.signature = strokes.map((s) => s.map(([px, py]) => [+((px - x0) / w).toFixed(4), +((py - y0) / hh).toFixed(4)]));
        resolve(this.signature);
      });
    });
  },
  build() {
    const order = this.pages.map((p) => ({ src: p.src, page: p.page, rotate: p.rotate || 0 }));
    const all = this.annots.map((a) => ({ page: this.pages.findIndex((p) => p.id === a.pid) + 1, type: a.type, text: a.text, x: a.x, y: a.y, width: a.width, height: a.height, color: a.color, size: a.size, bold: a.bold, bg: a.bg, strokes: a.strokes, src: a.src, kind: a.kind, name: a.name })).filter((a) => a.page > 0);
    const annotations = all.filter((a) => !['redact', 'field'].includes(a.type));
    return { order, annotations, fields: this.formFields && this.formFields.length ? this.fields : null, redactions: all.filter((a) => a.type === 'redact'), newFields: all.filter((a) => a.type === 'field').map((a) => ({ ...a, type: a.kind })) };
  },
  async save() {
    if (!this.pages.length) return Studio.toast('Nothing to save yet');
    return Studio.saveAs(this.name + ' edited.pdf', (n) => this.writeTo(n.replace(/\.[^.]*$/, '') + '.pdf'), 'Save PDF');
  },
  async writeTo(name) {   // pages + edits, then new form fields, then real redaction
    const { order, annotations, fields, redactions, newFields } = this.build();
    let r = await Studio.api('pdf_build', order, newFields.length || redactions.length ? '.dp-step1.pdf' : name, annotations, fields);
    if (newFields.length) r = await Studio.api('pdf_add_fields', r.path, newFields, redactions.length ? '.dp-step2.pdf' : name);
    if (redactions.length) r = await Studio.api('pdf_redact', r.path, redactions, name);
    return r;
  },
  async extract() { const s = this.sel(); if (!s.length) return Studio.toast('Select pages to extract'); return Studio.saveAs(this.name + ' pages.pdf', (n) => Studio.api('pdf_build', s.map((p) => ({ src: p.src, page: p.page, rotate: p.rotate })), n.replace(/\.[^.]*$/, '') + '.pdf')); },
  async split() {
    if (!this.pages.length) return; const v = await Studio.ask('Split into single pages', [{ key: 'name', label: 'Name prefix', value: this.name + ' page' }]); if (!v) return;
    await Studio.run('Splitting', async () => { for (let i = 0; i < this.pages.length; i++) { const p = this.pages[i]; await Studio.api('pdf_build', [{ src: p.src, page: p.page, rotate: p.rotate }], `${v.name} ${i + 1}.pdf`); } });
    Studio.refreshShelf(true); Studio.toast(`Made ${this.pages.length} PDFs`);
  },
  current() { return this.src && this.pages.every((p, i) => p.src === this.src && p.page === i + 1 && !p.rotate) && !this.annots.length ? Promise.resolve(this.src) : this.writeTo('.dp-current.pdf').then((r) => r.path); },
  async exportPdf() {
    if (!this.pages.length) return Studio.toast('Open a PDF first');
    const v = await Studio.ask('Export a PDF', [{ key: 'fmt', label: 'Export to', value: 'docx', options: [{ value: 'docx', label: 'Word document (.docx)' }, { value: 'txt', label: 'Plain text (.txt)' }, { value: 'html', label: 'Web page (.html)' }, { value: 'png', label: 'Pictures (one PNG per page)' }] }, { key: 'name', label: 'Name', value: this.name }]);
    if (!v) return; const src = await this.current();
    const r = await Studio.run('Exporting', () => (v.fmt === 'png' ? Studio.api('pdf_to_images', src, v.name + ' pages') : Studio.api('pdf_export', src, v.fmt, v.name + '.' + v.fmt)));
    Studio.refreshShelf(true); Studio.toast(v.fmt === 'png' ? `Saved ${r.files.length} pictures` : 'Exported ' + baseName(r.path));
  },
  fillSign() { if (!this.formFields || !this.formFields.length) Studio.toast(this.signature ? 'No form fields here: sign with the Sign tool' : 'Draw your signature, then place it with the Sign tool'); this.tool = this.signature ? 'sign' : 'select'; this.setMode('page'); if (!this.signature) this.signaturePad().then(() => { this.tool = 'sign'; this.panel(); }); },
  async create() {
    const v = await Studio.ask('Create a PDF', [{ key: 'how', label: 'Start from', value: 'pictures', options: [{ value: 'pictures', label: 'Pictures from the shelf (one page each)' }, { value: 'blank', label: 'An empty document, then add files' }] }]);
    if (!v) return; this.push(); this.pages = []; this.annots = []; this.src = null; this.formFields = []; this.fields = {}; this.name = 'New PDF';
    if (v.how === 'pictures') { for (;;) { const p = await Studio.pickFromShelf(['image', 'pdf'], `Add page ${this.pages.length + 1} (Cancel when done)`); if (!p) break; await this.accept(p, Studio.kindOf(p)); } }
    this.setMode('grid'); Studio.toast(`${this.pages.length} pages. Save PDF writes the new file.`);
  },
  async ocr() {
    if (!this.pages.length) return Studio.toast('Open a PDF first'); const src = await this.current();
    const r = await Studio.run('Reading the pages (OCR)', () => Studio.api('pdf_ocr', src, null));
    const ta = h('textarea', { rows: 16, style: { width: '68vw' } }, r.text.map((t, i) => `--- Page ${i + 1} ---\n${t}`).join('\n\n'));
    const act = await Studio.modal(`Scan & OCR: ${r.words} words found`, ta, [['Close', null], ['Copy to Docs', 'docs'], ['Save searchable PDF', 'save']]);
    if (act === 'docs') { Studio.show('docs'); Studio.editors.docs.insertText(r.text.join('\n\n')); }
    if (act === 'save') { const s = await Studio.run('Making it searchable', () => Studio.api('pdf_ocr', src, this.name + ' searchable.pdf')); Studio.refreshShelf(true); Studio.toast('Saved ' + baseName(s.path)); }
  },
  async protect() {
    if (!this.pages.length) return Studio.toast('Open a PDF first');
    const v = await Studio.ask('Protect a PDF', [{ key: 'pw', label: 'Password to open (leave empty for none)', type: 'password', value: '' },
      { key: 'print', label: 'Printing', value: 'yes', options: [{ value: 'yes', label: 'Allowed' }, { value: 'no', label: 'Not allowed' }] },
      { key: 'copy', label: 'Copying text', value: 'no', options: [{ value: 'no', label: 'Not allowed' }, { value: 'yes', label: 'Allowed' }] },
      { key: 'edit', label: 'Editing', value: 'no', options: [{ value: 'no', label: 'Not allowed' }, { value: 'yes', label: 'Allowed' }] }, { key: 'name', label: 'Save as', value: this.name + ' protected' }]);
    if (!v) return; const src = await this.current();
    const r = await Studio.run('Protecting', () => Studio.api('pdf_protect', src, v.name.replace(/\.pdf$/i, '') + '.pdf', v.pw, v.print === 'yes', v.copy === 'yes', v.edit === 'yes'));
    Studio.refreshShelf(true); Studio.toast(`Saved ${baseName(r.path)} (AES-256${r.needs_password ? ', needs the password to open' : ''})`);
  },
  async prepareForm() {
    const v = await Studio.ask('Prepare a form', [{ key: 'kind', label: 'Add', value: 'text', options: [{ value: 'text', label: 'Text boxes' }, { value: 'checkbox', label: 'Checkboxes' }] }]);
    if (!v) return; this.fieldKind = v.kind; this.tool = 'field'; this.setMode('page'); Studio.toast('Drag on the page to place each field; name it in the panel');
  },
  async chooseStamp() {
    const STAMPS = { Approved: '#1a7f37', Rejected: '#cf222e', Draft: '#6b7385', Confidential: '#cf222e', Final: '#1f6feb', Paid: '#1a7f37', 'For review': '#bf8700', Copy: '#6b7385', Signed: '#1f6feb' };
    const v = await Studio.ask('Add a stamp', [{ key: 'kind', label: 'Stamp', value: 'Approved', options: [...Object.keys(STAMPS), { value: 'custom', label: 'My own words…' }, { value: 'picture', label: 'A picture (logo, seal)…' }] },
      { key: 'text', label: 'Own words (for “My own words”)', value: '' }]);
    if (!v) return;
    if (v.kind === 'picture') { const p = await Studio.pickFromShelf(['image'], 'Picture stamp'); if (!p) return; const info = await Studio.api('open', p); this.stampKind = { src: p, ratio: info.height / info.width }; }
    else this.stampKind = { text: v.kind === 'custom' ? v.text || 'Stamp' : v.kind, color: STAMPS[v.kind] || '#cf222e' };
    this.tool = 'stamp'; this.setMode('page'); Studio.toast('Click on the page where the stamp goes');
  },
  certificate() {
    Studio.modal('Use a certificate', h('div', { class: 'list', style: { maxWidth: '460px', gap: '8px' } },
      h('p', {}, 'A certified signature needs a digital ID (a certificate file from a trusted provider) and signing software that is not part of DeskPilot Studio yet.'),
      h('p', {}, 'You can sign visibly with Fill & Sign, and lock the file with Protect a PDF.')), [['OK', null]]);
  },
  async compress() { if (!this.src) return; const r = await Studio.saveAs(this.name + ' small.pdf', (n) => Studio.api('pdf_compress', this.src, n)); if (r) Studio.toast(`Compressed ${fmtSize(r.before)} → ${fmtSize(r.after)}`); },
  async toImages() { if (!this.src) return; const r = await Studio.run('Making images', () => Studio.api('pdf_to_images', this.src, this.name + ' images')); Studio.refreshShelf(true); Studio.toast(`Saved ${r.files.length} page images`); },
  async text() { if (!this.src) return; const pages = await Studio.run('Reading text', () => Studio.api('pdf_text', this.src));
    const ta = h('textarea', { rows: 20, style: { width: '70vw' } }, pages.map((t, i) => `--- Page ${i + 1} ---\n${t}`).join('\n\n'));
    Studio.modal('Text in ' + baseName(this.src), ta, [['Close', null], ['Copy to Docs', () => { Studio.show('docs'); Studio.editors.docs.insertText(pages.join('\n\n')); }]]); },
  resize() { if (this.mode === 'page') this.draw(); },
};
Studio.register('pdf', PD);
})();
