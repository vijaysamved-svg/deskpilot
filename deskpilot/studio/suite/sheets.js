/* Sheets: spreadsheet with formulas, formatting, sorting, charts; opens and saves .xlsx and .csv. */
'use strict';
(() => {
const COLS = 26, ROWS = 200;
const colName = (i) => String.fromCharCode(65 + i);
const parseRef = (r) => { const m = /^\$?([A-Z])\$?(\d+)$/.exec(r.toUpperCase()); return m ? { c: m[1].charCodeAt(0) - 65, r: +m[2] - 1 } : null; };
const refName = (c, r) => colName(c) + (r + 1);

const S = {
  book: null, cur: 0, at: { c: 0, r: 0 }, anchor: null, name: 'Untitled sheet', undoS: [], redoS: [],

  mount(el) {
    this.el = el;
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, 'Sheets'), UI.btn('New', () => this.newBook()), UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['sheet'], 'Open a spreadsheet'); if (p) Studio.open(p, 'sheets'); }),
      UI.btn('Save', () => this.save(), 'Save as Excel .xlsx (or .csv)', 'primary'), UI.sep(), UI.btn('↶', () => this.undo()), UI.btn('↷', () => this.redo()), UI.sep(),
      UI.btn('B', () => this.fmt('b'), 'Bold'), h('input', { type: 'color', title: 'Fill colour', value: '#fff2cc', oninput: (e) => this.fmt('bg', e.target.value) }), UI.btn('No fill', () => this.fmt('bg', '')),
      h('select', { title: 'Number format', onchange: (e) => { this.fmt('nf', e.target.value); e.target.value = ''; } }, h('option', { value: '' }, 'Format…'), [['', 'General'], ['0', 'Number'], ['0.00', '2 decimals'], ['$', 'Currency'], ['%', 'Percent']].map(([v, l]) => h('option', { value: v || 'g' }, l))),
      UI.sep(), UI.btn('Σ Sum', () => this.autoSum(), 'Sum the numbers above'), UI.btn('Sort A→Z', () => this.sort(1)), UI.btn('Sort Z→A', () => this.sort(-1)),
      UI.btn('Pivot table', () => this.pivot(), 'Summarise the selected table (first row = headings)'), UI.btn('＋ Row', () => this.insertRow()), UI.btn('－ Row', () => this.deleteRow()), UI.btn('Chart', () => this.chart(), 'Chart the selected range'), h('div', { class: 'grow' }), this.stat = h('span', { class: 'hint' })));
    this.refEl = h('input', { style: { width: '64px' }, 'aria-label': 'Cell', onchange: (e) => { const p = parseRef(e.target.value); if (p) this.go(p.c, p.r); } });
    this.fx = h('input', { style: { flex: 1 }, 'aria-label': 'Cell contents', placeholder: 'Type a value or a formula like =SUM(A1:A5)', onkeydown: (e) => { if (e.key === 'Enter') { this.setCell(this.at.c, this.at.r, this.fx.value); this.go(this.at.c, this.at.r + 1); } } });
    el.append(h('div', { class: 'bar' }, this.refEl, h('b', { class: 'hint' }, 'fx'), this.fx));
    this.wrap = h('div', { class: 'sheet-wrap', tabindex: 0 }); this.tabs = h('div', { class: 'tabs' });
    el.append(this.wrap, this.tabs);
    this.wrap.addEventListener('keydown', (e) => this.keyGrid(e));
    this.wrap.addEventListener('paste', (e) => this.paste(e)); this.wrap.addEventListener('copy', (e) => this.copy(e));
    this.newBook(true);
  },
  get sh() { return this.book.sheets[this.cur]; },
  newBook(silent) { this.book = { sheets: [{ name: 'Sheet1', cells: {} }] }; this.cur = 0; this.name = 'Untitled sheet'; this.undoS = []; this.build(); },
  push() { this.undoS.push(JSON.stringify(this.book)); if (this.undoS.length > 80) this.undoS.shift(); this.redoS = []; },
  undo() { if (!this.undoS.length) return; this.redoS.push(JSON.stringify(this.book)); this.book = JSON.parse(this.undoS.pop()); this.build(); },
  redo() { if (!this.redoS.length) return; this.undoS.push(JSON.stringify(this.book)); this.book = JSON.parse(this.redoS.pop()); this.build(); },

  // ------------------------------------------------------------ formulas
  raw(c, r, sh = this.sh) { const x = sh.cells[refName(c, r)]; return x ? (x.f != null ? x.f : x.v) : ''; },
  value(c, r, stack = new Set()) {
    const key = this.cur + '!' + refName(c, r); if (stack.has(key)) throw new Error('#CYCLE');
    const x = this.sh.cells[refName(c, r)]; if (!x) return '';
    if (x.f != null && String(x.f).startsWith('=')) { stack.add(key); const v = this.evalF(String(x.f).slice(1), stack); stack.delete(key); return v; }
    const v = x.v; if (typeof v === 'string' && v.trim() !== '' && !isNaN(v)) return Number(v); return v ?? '';
  },
  range(a, b, stack) { const p = parseRef(a), q = parseRef(b); const out = []; for (let r = Math.min(p.r, q.r); r <= Math.max(p.r, q.r); r++) for (let c = Math.min(p.c, q.c); c <= Math.max(p.c, q.c); c++) out.push(this.value(c, r, stack)); return out; },
  evalF(src, stack) {
    const nums = (a) => a.flat(Infinity).filter((v) => typeof v === 'number' || (v !== '' && v !== true && v !== false && !isNaN(v))).map(Number);
    const F = {
      SUM: (...a) => nums(a).reduce((x, y) => x + y, 0), AVERAGE: (...a) => { const n = nums(a); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : 0; },
      MIN: (...a) => Math.min(...nums(a)), MAX: (...a) => Math.max(...nums(a)), COUNT: (...a) => nums(a).length, COUNTA: (...a) => a.flat(Infinity).filter((v) => v !== '').length,
      IF: (c, a, b) => (c ? a : b ?? ''), ROUND: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d, ABS: Math.abs, SQRT: Math.sqrt, POWER: Math.pow, INT: Math.floor,
      CONCAT: (...a) => a.flat(Infinity).join(''), UPPER: (s) => String(s).toUpperCase(), LOWER: (s) => String(s).toLowerCase(), LEN: (s) => String(s).length,
      AND: (...a) => a.flat(Infinity).every(Boolean), OR: (...a) => a.flat(Infinity).some(Boolean), NOT: (x) => !x, TODAY: () => new Date().toISOString().slice(0, 10),
      MEDIAN: (...a) => { const n = nums(a).sort((x, y) => x - y); const m = n.length >> 1; return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2; },
      SUMIF: (rng, crit, sr) => { const ok = this.crit(crit); return rng.reduce((s, v, i) => s + (ok(v) ? Number((sr || rng)[i]) || 0 : 0), 0); }, COUNTIF: (rng, crit) => rng.filter(this.crit(crit)).length,
      SUMIFS: (sr, ...pairs) => { const tests = []; for (let k = 0; k < pairs.length; k += 2) tests.push([pairs[k], this.crit(pairs[k + 1])]); return sr.reduce((s, v, i) => s + (tests.every(([r, ok]) => ok(r[i])) ? Number(v) || 0 : 0), 0); },
      COUNTIFS: (...pairs) => { const tests = []; for (let k = 0; k < pairs.length; k += 2) tests.push([pairs[k], this.crit(pairs[k + 1])]); return (pairs[0] || []).filter((_, i) => tests.every(([r, ok]) => ok(r[i]))).length; },
      AVERAGEIF: (rng, crit, sr) => { const ok = this.crit(crit); let n = 0, t = 0; rng.forEach((v, i) => { if (ok(v)) { n++; t += Number((sr || rng)[i]) || 0; } }); if (!n) throw new Error('#DIV/0'); return t / n; },
    };
    // A small formula parser (no eval): tokens -> recursive descent -> value.
    const toks = [], re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?)|("(?:[^"]|"")*")|((?:'[^']+'|[A-Za-z_][A-Za-z0-9_ ]*?)!\$?[A-Z]\$?\d+(?::\$?[A-Z]\$?\d+)?|\$?[A-Z]\$?\d+(?::\$?[A-Z]\$?\d+)?)|([A-Z][A-Z0-9.]*)(?=\s*\()|(TRUE|FALSE)\b|(<=|>=|<>|[-+*/^&=<>(),%]))/iy;
    let m; re.lastIndex = 0;
    while (re.lastIndex < src.length) {
      const at = re.lastIndex; m = re.exec(src);
      if (!m) { if (/^\s*$/.test(src.slice(at))) break; throw new Error('#NAME?'); }
      if (m[1]) toks.push({ t: 'num', v: Number(m[1]) }); else if (m[2]) toks.push({ t: 'str', v: m[2].slice(1, -1).replace(/""/g, '"') });
      else if (m[3]) { const bang = m[3].lastIndexOf('!'); const sheet = bang > 0 ? m[3].slice(0, bang).replace(/^'|'$/g, '') : null;
        toks.push({ t: 'ref', v: m[3].slice(bang + 1).replace(/\$/g, '').toUpperCase(), sheet }); } else if (m[4]) toks.push({ t: 'fn', v: m[4].toUpperCase() });
      else if (m[5]) toks.push({ t: 'bool', v: m[5].toUpperCase() === 'TRUE' }); else toks.push({ t: 'op', v: m[6] });
    }
    let i = 0;
    const peek = () => toks[i], eat = (v) => { if (toks[i] && toks[i].v === v) { i++; return true; } return false; };
    const need = (v) => { if (!eat(v)) throw new Error('#ERROR'); };
    const num = (x) => (Array.isArray(x) ? num(x[0]) : x === '' || x == null ? 0 : typeof x === 'boolean' ? +x : isNaN(x) ? (() => { throw new Error('#VALUE!'); })() : Number(x));
    const cmp = () => { let a = cat(); for (;;) { const o = peek(); if (!o || o.t !== 'op' || !['=', '<>', '<', '>', '<=', '>='].includes(o.v)) return a; i++; const b = cat();
      a = { '=': a == b, '<>': a != b, '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b }[o.v]; } };
    const cat = () => { let a = add(); while (eat('&')) a = String(a) + String(add()); return a; };
    const add = () => { let a = mul(); for (;;) { if (eat('+')) a = num(a) + num(mul()); else if (eat('-')) a = num(a) - num(mul()); else return a; } };
    const mul = () => { let a = pow(); for (;;) { if (eat('*')) a = num(a) * num(pow()); else if (eat('/')) { const b = num(pow()); if (b === 0) throw new Error('#DIV/0'); a = num(a) / b; } else return a; } };
    const pow = () => { let a = unary(); while (eat('^')) a = num(a) ** num(unary()); return a; };
    const unary = () => { if (eat('-')) return -num(unary()); if (eat('+')) return num(unary()); let a = atom(); if (eat('%')) a = num(a) / 100; return a; };
    const atom = () => {
      const tk = toks[i++]; if (!tk) throw new Error('#ERROR');
      if (tk.t === 'num' || tk.t === 'str' || tk.t === 'bool') return tk.v;
      if (tk.t === 'ref') {
        const read = () => { if (tk.v.includes(':')) { const [a, b] = tk.v.split(':'); return this.range(a, b, stack); } const p = parseRef(tk.v); return this.value(p.c, p.r, stack); };
        if (!tk.sheet) return read();
        const si = this.book.sheets.findIndex((x) => x.name.toLowerCase() === tk.sheet.toLowerCase()); if (si < 0) throw new Error('#REF!');
        const keep = this.cur; this.cur = si; try { return read(); } finally { this.cur = keep; }
      }
      if (tk.t === 'fn') { const f = F[tk.v]; if (!f) throw new Error('#NAME?'); need('('); const args = []; if (!eat(')')) { do args.push(cmp()); while (eat(',')); need(')'); } return f(...args); }
      if (tk.v === '(') { const v = cmp(); need(')'); return v; }
      throw new Error('#ERROR');
    };
    const out = cmp(); if (i < toks.length) throw new Error('#ERROR');
    return Array.isArray(out) ? out[0] ?? '' : out;
  },
  crit(c) { const m = /^(<=|>=|<>|<|>|=)?(.*)$/.exec(String(c)); const op = m[1] || '=', v = isNaN(m[2]) ? m[2] : Number(m[2]);
    return (x) => ({ '=': x == v, '<>': x != v, '<': x < v, '>': x > v, '<=': x <= v, '>=': x >= v }[op]); },
  show(c, r) {
    const x = this.sh.cells[refName(c, r)]; if (!x) return { t: '' };
    let v; try { v = this.value(c, r); } catch (e) { return { t: String(e.message).startsWith('#') ? e.message : '#ERROR', err: true }; }
    if (typeof v === 'number') { if (!isFinite(v)) return { t: '#DIV/0', err: true };
      const nf = x.nf; const t = nf === '$' ? v.toLocaleString(undefined, { style: 'currency', currency: 'USD' }) : nf === '%' ? (v * 100).toFixed(1) + '%' : nf === '0' ? Math.round(v).toLocaleString() : nf === '0.00' ? v.toFixed(2) : String(Math.round(v * 1e10) / 1e10);
      return { t, num: true }; }
    if (typeof v === 'boolean') return { t: v ? 'TRUE' : 'FALSE', num: true };
    return { t: String(v) };
  },

  // ------------------------------------------------------------ grid
  build() {
    const t = h('table', { class: 'sheet' }); const head = h('tr', {}, h('th', { class: 'rh' }));
    for (let c = 0; c < COLS; c++) head.append(h('th', { style: { width: (this.sh.widths && this.sh.widths[colName(c)] ? this.sh.widths[colName(c)] * 7 : 96) + 'px' } }, colName(c)));
    t.append(h('thead', {}, head)); const tb = h('tbody');
    this.tds = [];
    for (let r = 0; r < ROWS; r++) { const tr = h('tr', {}, h('th', { class: 'rh' }, String(r + 1))); const row = [];
      for (let c = 0; c < COLS; c++) { const td = h('td'); td.dataset.c = c; td.dataset.r = r; row.push(td); tr.append(td); } this.tds.push(row); tb.append(tr); }
    t.append(tb);
    t.addEventListener('pointerdown', (e) => { const td = e.target.closest('td'); if (!td || td.querySelector('input')) return; e.preventDefault(); this.wrap.focus();
      const c = +td.dataset.c, r = +td.dataset.r; if (e.shiftKey) { this.at = { c, r }; } else { this.anchor = { c, r }; this.at = { c, r }; }
      const mv = (ev) => { const o = document.elementFromPoint(ev.clientX, ev.clientY); const tt = o && o.closest && o.closest('td'); if (tt && tt.dataset.c) { this.at = { c: +tt.dataset.c, r: +tt.dataset.r }; this.mark(); } };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); this.mark(); });
    t.addEventListener('dblclick', (e) => { const td = e.target.closest('td'); if (td) this.edit(+td.dataset.c, +td.dataset.r); });
    this.wrap.innerHTML = ''; this.wrap.append(t); this.renderAll(); this.drawTabs(); this.mark();
  },
  renderAll() { for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) this.renderCell(c, r); },
  renderCell(c, r) {
    const td = this.tds[r][c], x = this.sh.cells[refName(c, r)], s = this.show(c, r);
    td.textContent = s.t; td.className = (s.num ? 'num ' : '') + (s.err ? 'err' : ''); td.style.fontWeight = x && x.b ? 700 : ''; td.style.background = x && x.bg ? x.bg : ''; td.style.color = x && x.bg ? '#111' : '';
  },
  drawTabs() { this.tabs.innerHTML = ''; this.book.sheets.forEach((s, i) => this.tabs.append(h('button', { class: i === this.cur ? 'on' : '', onclick: () => { this.cur = i; this.build(); },
    ondblclick: async () => { const v = await Studio.ask('Rename sheet', [{ key: 'n', label: 'Name', value: s.name }]); if (v) { s.name = v.n; this.drawTabs(); } } }, s.name)));
    this.tabs.append(UI.btn('＋', () => { this.push(); this.book.sheets.push({ name: 'Sheet' + (this.book.sheets.length + 1), cells: {} }); this.cur = this.book.sheets.length - 1; this.build(); }, 'Add sheet')); },
  rect() { const a = this.anchor || this.at, b = this.at; return { c0: Math.min(a.c, b.c), c1: Math.max(a.c, b.c), r0: Math.min(a.r, b.r), r1: Math.max(a.r, b.r) }; },
  mark() {
    $$('td.sel, td.inrange', this.wrap).forEach((td) => td.classList.remove('sel', 'inrange'));
    const R = this.rect(); for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) this.tds[r][c].classList.add('inrange');
    const td = this.tds[this.at.r][this.at.c]; td.classList.add('sel'); td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.refEl.value = refName(this.at.c, this.at.r); this.fx.value = this.raw(this.at.c, this.at.r);
    const vals = []; for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) { try { const v = this.value(c, r); if (typeof v === 'number') vals.push(v); } catch (e) { /* skip */ } }
    this.stat.textContent = vals.length > 1 ? `Sum ${Math.round(vals.reduce((a, b) => a + b, 0) * 1e6) / 1e6} · Average ${Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 1e4) / 1e4} · Count ${vals.length}` : '';
  },
  go(c, r, extend = false) { this.at = { c: clamp(c, 0, COLS - 1), r: clamp(r, 0, ROWS - 1) }; if (!extend) this.anchor = { ...this.at }; this.mark(); },
  setCell(c, r, text, push = true) {
    if (push) this.push(); const k = refName(c, r), old = this.sh.cells[k] || {};
    if (text === '' || text == null) { const { v, f, ...rest } = old; if (Object.keys(rest).length) this.sh.cells[k] = rest; else delete this.sh.cells[k]; }
    else if (String(text).startsWith('=')) this.sh.cells[k] = { ...old, f: String(text), v: undefined };
    else { const { f, ...rest } = old; this.sh.cells[k] = { ...rest, v: text !== '' && !isNaN(text) ? Number(text) : text }; }
    this.renderAll();
  },
  edit(c, r, initial) {
    const td = this.tds[r][c]; const inp = h('input', { value: initial ?? this.raw(c, r) }); td.textContent = ''; td.append(inp); inp.focus(); if (initial != null) inp.setSelectionRange(inp.value.length, inp.value.length);
    let done = false; const finish = (move) => { if (done) return; done = true; this.setCell(c, r, inp.value); this.wrap.focus(); if (move) this.go(c + move[0], r + move[1]); else this.mark(); };
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') finish([0, 1]); else if (e.key === 'Tab') { e.preventDefault(); finish([1, 0]); } else if (e.key === 'Escape') { done = true; this.renderCell(c, r); this.wrap.focus(); } };
    inp.oninput = () => (this.fx.value = inp.value); inp.onblur = () => finish();
  },
  keyGrid(e) {
    if (e.target !== this.wrap) return; const { c, r } = this.at, k = e.key;
    const mv = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], Enter: [0, 1], Tab: [1, 0] }[k];
    if (mv) { e.preventDefault(); this.go(c + mv[0], r + mv[1], e.shiftKey && k.startsWith('Arrow')); return; }
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); this.push(); const R = this.rect(); for (let rr = R.r0; rr <= R.r1; rr++) for (let cc = R.c0; cc <= R.c1; cc++) this.setCell(cc, rr, '', false); this.mark(); return; }
    if (k === 'F2') { e.preventDefault(); this.edit(c, r); return; }
    if (e.ctrlKey && k.toLowerCase() === 'b') { e.preventDefault(); this.fmt('b'); return; }
    if (e.ctrlKey && k.toLowerCase() === 'z') { e.preventDefault(); this.undo(); return; }
    if (e.ctrlKey && k.toLowerCase() === 'y') { e.preventDefault(); this.redo(); return; }
    if (k.length === 1 && !e.ctrlKey && !e.altKey) { e.preventDefault(); this.edit(c, r, k); }
  },
  key() {},
  fmt(prop, val) {
    this.push(); const R = this.rect(), first = this.sh.cells[refName(R.c0, R.r0)] || {};
    for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) { const k = refName(c, r), x = this.sh.cells[k] || {};
      if (prop === 'b') x.b = !first.b; else if (prop === 'nf') x.nf = val === 'g' ? undefined : val; else x.bg = val || undefined; this.sh.cells[k] = x; }
    this.renderAll(); this.mark();
  },
  autoSum() { const { c, r } = this.at; let top = r - 1; while (top >= 0 && typeof this.value(c, top) === 'number') top--; if (top === r - 1) return Studio.toast('Put the cursor under a column of numbers');
    this.setCell(c, r, `=SUM(${refName(c, top + 1)}:${refName(c, r - 1)})`); this.mark(); },
  sort(dir) {
    const R = this.rect(); if (R.r1 === R.r0) { R.r0 = 1; R.r1 = ROWS - 1; R.c0 = 0; R.c1 = COLS - 1; }
    this.push(); const rows = []; for (let r = R.r0; r <= R.r1; r++) { const row = []; for (let c = R.c0; c <= R.c1; c++) row.push(this.sh.cells[refName(c, r)]); if (row.some(Boolean)) rows.push(row); }
    const kc = this.at.c - R.c0; rows.sort((a, b) => { const x = a[kc] ? a[kc].v ?? '' : '', y = b[kc] ? b[kc].v ?? '' : ''; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir; });
    for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) { const v = rows[r - R.r0] && rows[r - R.r0][c - R.c0]; if (v) this.sh.cells[refName(c, r)] = v; else delete this.sh.cells[refName(c, r)]; }
    this.renderAll(); this.mark();
  },
  shiftRows(from, d) { const out = {}; for (const [k, v] of Object.entries(this.sh.cells)) { const p = parseRef(k); if (p.r >= from) { if (d < 0 && p.r === from) continue; out[refName(p.c, p.r + d)] = v; } else out[k] = v; } this.sh.cells = out; },
  insertRow() { this.push(); this.shiftRows(this.at.r, 1); this.renderAll(); this.mark(); },
  deleteRow() { this.push(); this.shiftRows(this.at.r, -1); this.renderAll(); this.mark(); },
  copy(e) { const R = this.rect(), lines = []; for (let r = R.r0; r <= R.r1; r++) { const row = []; for (let c = R.c0; c <= R.c1; c++) row.push(this.show(c, r).t); lines.push(row.join('\t')); } e.clipboardData.setData('text/plain', lines.join('\n')); e.preventDefault(); },
  paste(e) { const t = e.clipboardData.getData('text/plain'); if (!t) return; e.preventDefault(); this.push();
    t.replace(/\r/g, '').split('\n').forEach((line, i) => line.split('\t').forEach((v, j) => { if (this.at.r + i < ROWS && this.at.c + j < COLS) this.setCell(this.at.c + j, this.at.r + i, v, false); })); this.mark(); },
  async pivot() {
    const R = this.rect();
    if (R.r1 - R.r0 < 1 || R.c1 === R.c0) return Studio.toast('Select your table first, including its heading row');
    const heads = []; for (let c = R.c0; c <= R.c1; c++) heads.push({ value: String(c), label: String(this.value(c, R.r0) || colName(c)) });
    const v = await Studio.ask('Pivot table', [{ key: 'rows', label: 'Rows: group by', value: heads[0].value, options: heads },
      { key: 'cols', label: 'Columns: split by (optional)', value: '', options: [{ value: '', label: '(none)' }, ...heads] },
      { key: 'vals', label: 'Values', value: heads[heads.length - 1].value, options: heads },
      { key: 'how', label: 'Summary', value: 'sum', options: [{ value: 'sum', label: 'Sum' }, { value: 'count', label: 'Count' }, { value: 'avg', label: 'Average' }, { value: 'max', label: 'Largest' }, { value: 'min', label: 'Smallest' }] }]);
    if (!v) return;
    const src = this.sh.name, q = (n) => `'${n.replace(/'/g, "''")}'`, rng = (c) => `${q(src)}!${colName(c)}${R.r0 + 2}:${colName(c)}${R.r1 + 1}`;
    const rc = +v.rows, vc = +v.vals, cc = v.cols === '' ? null : +v.cols;
    const uniq = (c) => { const seen = []; for (let r = R.r0 + 1; r <= R.r1; r++) { const x = this.value(c, r); if (x !== '' && !seen.includes(x)) seen.push(x); } return seen.sort((a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)))); };
    const keys = uniq(rc), colKeys = cc == null ? [null] : uniq(cc);
    const lit = (x) => (typeof x === 'number' ? String(x) : `"${String(x).replace(/"/g, '""')}"`);
    const cell = (rk, ck) => {   // a live formula, so the pivot follows the data
      const conds = [rng(rc), lit(rk), ...(ck == null ? [] : [rng(cc), lit(ck)])];
      if (v.how === 'sum') return `=SUMIFS(${rng(vc)},${conds.join(',')})`;
      if (v.how === 'count') return `=COUNTIFS(${conds.join(',')})`;
      if (v.how === 'avg') return `=ROUND(SUMIFS(${rng(vc)},${conds.join(',')})/COUNTIFS(${conds.join(',')}),2)`;
      let best = null; for (let r = R.r0 + 1; r <= R.r1; r++) if (this.value(rc, r) === rk && (ck == null || this.value(cc, r) === ck)) { const n = Number(this.value(vc, r)); if (!isNaN(n)) best = best == null ? n : v.how === 'max' ? Math.max(best, n) : Math.min(best, n); }
      return best == null ? '' : String(best);
    };
    this.push();
    const name = 'Pivot ' + (this.book.sheets.filter((x) => x.name.startsWith('Pivot')).length + 1), cells = {};
    const label = { sum: 'Sum of ', count: 'Count of ', avg: 'Average of ', max: 'Largest ', min: 'Smallest ' }[v.how] + heads.find((x) => x.value === v.vals).label;
    cells.A1 = { v: heads.find((x) => x.value === v.rows).label + (cc == null ? '' : ' \\ ' + heads.find((x) => x.value === v.cols).label), b: true, bg: '#fde3c8' };
    colKeys.forEach((ck, j) => (cells[colName(j + 1) + '1'] = { v: ck == null ? label : String(ck), b: true, bg: '#fde3c8' }));
    keys.forEach((rk, i) => { cells['A' + (i + 2)] = { v: rk, b: true }; colKeys.forEach((ck, j) => { const f = cell(rk, ck); if (f.startsWith('=')) cells[colName(j + 1) + (i + 2)] = { f }; else if (f !== '') cells[colName(j + 1) + (i + 2)] = { v: Number(f) }; }); });
    if (['sum', 'count'].includes(v.how)) { const tr = keys.length + 2; cells['A' + tr] = { v: 'Total', b: true, bg: '#eeeeee' };
      colKeys.forEach((_, j) => (cells[colName(j + 1) + tr] = { f: `=SUM(${colName(j + 1)}2:${colName(j + 1)}${tr - 1})`, b: true, bg: '#eeeeee' })); }
    this.book.sheets.push({ name, cells }); this.cur = this.book.sheets.length - 1; this.at = { c: 0, r: 0 }; this.anchor = null; this.build();
    Studio.toast(`${name}: ${keys.length} rows${cc == null ? '' : ' × ' + colKeys.length + ' columns'}. It updates when the data changes.`);
  },
  async chart() {
    const R = this.rect(); if (R.r1 - R.r0 < 1) return Studio.toast('Select a range: labels in the first column, numbers next to it');
    const labels = [], series = [], names = [];
    const hasHead = typeof this.value(R.c0 + 1, R.r0) !== 'number';
    for (let c = R.c0 + 1; c <= R.c1; c++) { names.push(hasHead ? String(this.value(c, R.r0)) : colName(c)); series.push([]); }
    for (let r = R.r0 + (hasHead ? 1 : 0); r <= R.r1; r++) { labels.push(String(this.value(R.c0, r))); for (let c = R.c0 + 1; c <= R.c1; c++) series[c - R.c0 - 1].push(Number(this.value(c, r)) || 0); }
    const cv = h('canvas', { width: 900, height: 500, style: { background: '#fff', borderRadius: '6px', maxWidth: '78vw' } });
    let type = 'bar'; const draw = () => this.drawChart(cv, type, labels, series, names);
    const body = h('div', { class: 'list' }, h('div', { class: 'row' }, ['bar', 'line', 'pie'].map((t) => UI.btn(t, () => { type = t; draw(); }))), cv); draw();
    const ok = await Studio.modal('Chart', body, [['Close', null], ['Save chart as PNG', true]]);
    if (ok) { const r = await Studio.api('save_data', cv.toDataURL('image/png'), `${this.name} chart.png`); Studio.refreshShelf(true); Studio.toast('Saved ' + baseName(r.path)); }
  },
  drawChart(cv, type, labels, series, names) {
    const x = cv.getContext('2d'), W = cv.width, H = cv.height, pal = ['#ff7a1a', '#3b6fd8', '#3ccf91', '#a868e0', '#f2c14e', '#ff5d6c'];
    x.clearRect(0, 0, W, H); x.font = '14px Segoe UI'; x.fillStyle = '#222';
    if (type === 'pie') { const v = series[0], tot = v.reduce((a, b) => a + Math.max(0, b), 0) || 1; let a0 = -Math.PI / 2;
      v.forEach((n, i) => { const a1 = a0 + (Math.max(0, n) / tot) * Math.PI * 2; x.beginPath(); x.moveTo(W / 3, H / 2); x.arc(W / 3, H / 2, H / 2.5, a0, a1); x.fillStyle = pal[i % pal.length]; x.fill();
        x.fillRect(W * 0.66, 60 + i * 26, 16, 16); x.fillStyle = '#222'; x.fillText(`${labels[i]}  ${Math.round((n / tot) * 100)}%`, W * 0.66 + 24, 73 + i * 26); a0 = a1; }); return; }
    const L = 60, B = H - 50, T = 30, Rr = W - 20, max = Math.max(...series.flat(), 0) * 1.1 || 1, min = Math.min(0, ...series.flat());
    const Y = (v) => B - ((v - min) / (max - min)) * (B - T);
    x.strokeStyle = '#ddd'; for (let g = 0; g <= 5; g++) { const v = min + ((max - min) * g) / 5, y = Y(v); x.beginPath(); x.moveTo(L, y); x.lineTo(Rr, y); x.stroke(); x.fillStyle = '#666'; x.fillText(String(Math.round(v * 100) / 100), 6, y + 4); }
    const n = labels.length, bw = (Rr - L) / n;
    labels.forEach((l, i) => { x.fillStyle = '#444'; x.fillText(l.slice(0, 12), L + i * bw + 4, B + 20); });
    series.forEach((s, k) => { x.fillStyle = x.strokeStyle = pal[k % pal.length]; x.lineWidth = 3;
      if (type === 'bar') s.forEach((v, i) => { const w = (bw * 0.75) / series.length; x.fillRect(L + i * bw + bw * 0.12 + k * w, Y(Math.max(0, v)), w - 2, Math.abs(Y(v) - Y(0))); });
      else { x.beginPath(); s.forEach((v, i) => { const px = L + i * bw + bw / 2; i ? x.lineTo(px, Y(v)) : x.moveTo(px, Y(v)); }); x.stroke(); }
      x.fillRect(L + k * 150, 6, 14, 14); x.fillStyle = '#222'; x.fillText(names[k], L + k * 150 + 20, 18); });
  },
  async open(path, info) { this.book = info.data; this.book.sheets.forEach((s) => (s.cells = s.cells || {})); this.cur = 0; this.name = stem(path); this.undoS = []; this.at = { c: 0, r: 0 }; this.anchor = null; this.build(); },
  async accept(path, kind) { if (kind === 'sheet') return Studio.open(path, 'sheets'); Studio.toast('Sheets takes spreadsheets and CSV files'); },
  save() {
    const data = { sheets: this.book.sheets.map((s) => ({ name: s.name, widths: s.widths, cells: Object.fromEntries(Object.entries(s.cells).map(([k, c]) => [k, Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined))])) })) };
    return Studio.saveAs(this.name + '.xlsx', (n) => Studio.api('xlsx_save', data, /\.(xlsx|csv)$/i.test(n) ? n : n + '.xlsx'), 'Save spreadsheet');
  },
  export() { return this.save(); },
  resize() {},
};
Studio.register('sheets', S);
})();
