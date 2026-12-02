/* Docs: a Word-style page editor that opens and saves .docx. */
'use strict';
(() => {
const D = {
  name: 'Untitled document', path: null,
  mount(el) {
    this.el = el;
    const cmd = (c, v = null) => () => { this.page.focus(); document.execCommand(c, false, v); this.count(); };
    const style = h('select', { title: 'Paragraph style', onchange: (e) => { cmd('formatBlock', e.target.value)(); e.target.value = ''; } }, h('option', { value: '' }, 'Style…'),
      [['P', 'Normal'], ['H1', 'Title / Heading 1'], ['H2', 'Heading 2'], ['H3', 'Heading 3'], ['BLOCKQUOTE', 'Quote'], ['PRE', 'Code']].map(([v, l]) => h('option', { value: v }, l)));
    const font = h('select', { title: 'Font', onchange: (e) => cmd('fontName', e.target.value)() }, ['Calibri', ...FONTS].map((f) => h('option', { value: f }, f)));
    const size = h('select', { title: 'Size', onchange: (e) => this.fontSize(e.target.value) }, [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72].map((s) => h('option', { value: s, selected: s === 11 }, s + ' pt')));
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, 'Docs'), UI.btn('New', () => this.newDoc()), UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['doc'], 'Open a document'); if (p) Studio.open(p, 'docs'); }),
      UI.btn('Save', () => this.save(), 'Save as Word .docx (or .html, .txt, .md)', 'primary'), UI.btn('Print / PDF', () => this.print(), 'Print, or choose “Save as PDF”'), UI.sep(),
      UI.btn('↶', cmd('undo'), 'Undo'), UI.btn('↷', cmd('redo'), 'Redo'), UI.sep(), style, font, size,
      UI.btn('B', cmd('bold'), 'Bold (Ctrl+B)'), UI.btn('I', cmd('italic'), 'Italic (Ctrl+I)'), UI.btn('U', cmd('underline'), 'Underline (Ctrl+U)'), UI.btn('S̶', cmd('strikeThrough'), 'Strikethrough'),
      h('input', { type: 'color', title: 'Text colour', value: '#cc0000', oninput: (e) => cmd('foreColor', e.target.value)() }), h('input', { type: 'color', title: 'Highlight', value: '#fff176', oninput: (e) => cmd('hiliteColor', e.target.value)() }), UI.sep(),
      UI.btn('⯇', cmd('justifyLeft'), 'Align left'), UI.btn('☰', cmd('justifyCenter'), 'Centre'), UI.btn('⯈', cmd('justifyRight'), 'Align right'), UI.btn('▤', cmd('justifyFull'), 'Justify'),
      UI.btn('• List', cmd('insertUnorderedList')), UI.btn('1. List', cmd('insertOrderedList')), UI.btn('⇥', cmd('indent'), 'Indent'), UI.btn('⇤', cmd('outdent'), 'Outdent'), UI.sep(),
      UI.btn('Table', () => this.table()), UI.btn('Image', () => this.image()), UI.btn('Link', async () => { const v = await Studio.ask('Link', [{ key: 'u', label: 'Web address', value: 'https://' }]); if (v) cmd('createLink', v.u)(); }),
      UI.btn('―', cmd('insertHorizontalRule'), 'Line'), UI.btn('Clear format', cmd('removeFormat')), UI.btn('Find & replace', () => this.findReplace(), 'Find & replace (Ctrl+H)'), UI.btn('💬 Comment', () => this.addComment(), 'Comment on the selected text (Ctrl+Alt+M)'),
      this.suggestBtn = UI.btn('✎ Suggesting: off', () => this.setSuggest(!this.suggesting), 'Track changes: your edits are marked so others can accept or reject them'),
      UI.btn('Accept all', () => this.resolveAll(true)), UI.btn('Reject all', () => this.resolveAll(false)), h('div', { class: 'grow' }), this.wc = h('span', { class: 'hint' })));
    this.page = h('div', { class: 'page', contenteditable: 'true', spellcheck: 'true', 'aria-label': 'Document', oninput: () => this.count(),
      onkeydown: (e) => { if (e.ctrlKey && e.key.toLowerCase() === 'h') { e.preventDefault(); this.findReplace(); }
        if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'm') { e.preventDefault(); this.addComment(); } } });
    this.page.addEventListener('paste', (e) => { const img = [...(e.clipboardData.items || [])].find((i) => i.type.startsWith('image/')); if (img) { e.preventDefault(); const fr = new FileReader(); fr.onload = () => document.execCommand('insertHTML', false, `<img src="${fr.result}" width="480">`); fr.readAsDataURL(img.getAsFile()); } });
    this.notesEl = h('aside', { class: 'doc-notes', 'aria-label': 'Comments' });
    el.append(h('div', { class: 'page-wrap', style: { display: 'flex', gap: '16px', justifyContent: 'center', alignItems: 'flex-start' } }, this.page, this.notesEl));
    this.page.addEventListener('input', () => this.drawNotes());
    this.page.addEventListener('beforeinput', (e) => this.track(e));
    this.newDoc(true);
  },
  newDoc(silent) { this.page.innerHTML = '<h1>Document title</h1><p>Start writing here. Use the toolbar for headings, lists, tables and images. Save makes a Word file in your project.</p>'; this.name = 'Untitled document'; this.path = null; this.count(); },
  setSuggest(on) {
    this.suggesting = on; this.suggestBtn.textContent = on ? '✎ Suggesting: on' : '✎ Suggesting: off'; this.suggestBtn.classList.toggle('on', on);
    Studio.toast(on ? 'Suggesting: your typing and deleting are tracked' : 'Editing directly');
  },
  revEl(tag) { const el = document.createElement(tag); el.dataset.author = this.author(); el.dataset.date = new Date().toISOString().replace(/\.\d+Z$/, 'Z'); return el; },
  mine(node, tag) { const el = node && (node.nodeType === 1 ? node : node.parentElement); const r = el && el.closest(tag); return r && this.page.contains(r) && r.dataset.author === this.author() ? r : null; },
  track(e) {   // suggestion mode: keep deletions as <del>, wrap new text in <ins>
    if (!this.suggesting) return;
    const t = e.inputType, sel = getSelection(); if (!sel.rangeCount) return;
    const isDelete = t.startsWith('delete'), isInsert = t === 'insertText' || t === 'insertReplacementText' || t === 'insertFromPaste';
    if (!isDelete && !isInsert) return;               // new paragraphs, formatting... go through normally
    e.preventDefault();
    let text = isInsert ? (e.data ?? (e.dataTransfer && e.dataTransfer.getData('text/plain')) ?? '') : '';
    if (isDelete && sel.isCollapsed) sel.modify('extend', t.includes('Forward') ? 'forward' : 'backward', t.includes('Word') ? 'word' : 'character');
    let range = sel.getRangeAt(0);
    if (!range.collapsed) {                            // mark the selected text as deleted (or drop your own insertion)
      const own = this.mine(range.commonAncestorContainer, 'ins');
      if (own) range.deleteContents();
      else if (!this.mine(range.commonAncestorContainer, 'del')) {
        const del = this.revEl('del'); del.append(range.extractContents());
        for (const inner of [...del.querySelectorAll('del')]) inner.replaceWith(...inner.childNodes);
        range.insertNode(del);
        range = document.createRange(); if (t.includes('Forward') || isInsert) range.setStartAfter(del); else range.setStartBefore(del); range.collapse(true);
      }
    }
    if (isInsert && text) {
      const own = this.mine(range.startContainer, 'ins');
      const node = document.createTextNode(text);
      if (own) range.insertNode(node);
      else { const ins = this.revEl('ins'); ins.append(node); range.insertNode(ins); }
      range = document.createRange(); range.setStartAfter(node); range.collapse(true);
    }
    sel.removeAllRanges(); sel.addRange(range); this.page.normalize(); this.drawNotes(); this.count();
  },
  resolve(el, accept) { const keep = (el.tagName === 'INS') === accept; if (keep) el.replaceWith(...el.childNodes); else el.remove(); this.drawNotes(); this.count(); },
  resolveAll(accept) { const list = $$('ins, del', this.page); if (!list.length) return Studio.toast('No tracked changes'); list.forEach((el) => this.resolve(el, accept)); Studio.toast(`${accept ? 'Accepted' : 'Rejected'} ${list.length} change${list.length > 1 ? 's' : ''}`); },
  author() { try { return localStorage.getItem('dp-author') || 'Me'; } catch (e) { return 'Me'; } },
  async addComment() {
    const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed || !this.page.contains(sel.anchorNode)) return Studio.toast('Select some text to comment on');
    const range = sel.getRangeAt(0).cloneRange();
    const v = await Studio.ask('Add a comment', [{ key: 'text', label: 'Comment', type: 'textarea', value: '' }, { key: 'author', label: 'Your name', value: this.author() }]);
    if (!v || !v.text.trim()) return;
    try { localStorage.setItem('dp-author', v.author); } catch (e) { /* private mode */ }
    const span = document.createElement('span'); span.className = 'comment'; span.dataset.comment = v.text.trim(); span.dataset.author = v.author || 'Me';
    try { range.surroundContents(span); } catch (e) { span.append(range.extractContents()); range.insertNode(span); }
    this.drawNotes(); this.count();
  },
  drawNotes() {
    const list = $$('.comment', this.page), revs = $$('ins, del', this.page); this.notesEl.innerHTML = ''; this.notesEl.style.display = list.length || revs.length ? '' : 'none';
    if (revs.length) {
      this.notesEl.append(h('b', {}, `Changes (${revs.length})`));
      revs.forEach((el) => { const ins = el.tagName === 'INS';
        this.notesEl.append(h('div', { class: 'doc-note ' + (ins ? 'rev-ins' : 'rev-del'), onclick: () => el.scrollIntoView({ block: 'center' }) },
          h('small', {}, `${el.dataset.author || 'Someone'} ${ins ? 'added' : 'deleted'}`), h('div', {}, '“' + el.textContent.slice(0, 60) + '”'),
          h('div', { class: 'row' }, UI.btn('Accept', (e) => { e.stopPropagation(); this.resolve(el, true); }), UI.btn('Reject', (e) => { e.stopPropagation(); this.resolve(el, false); })))); });
    }
    if (!list.length) return;
    this.notesEl.append(h('b', {}, `Comments (${list.length})`));
    list.forEach((sp) => {
      sp.title = `${sp.dataset.author}: ${sp.dataset.comment}`;
      const card = h('div', { class: 'doc-note', tabindex: 0, onclick: () => { sp.scrollIntoView({ block: 'center' }); sp.classList.add('flash'); setTimeout(() => sp.classList.remove('flash'), 900); } },
        h('small', {}, sp.dataset.author), h('div', {}, sp.dataset.comment), sp.textContent ? h('em', {}, '“' + sp.textContent.slice(0, 40) + (sp.textContent.length > 40 ? '…' : '') + '”') : '',
        h('div', { class: 'row' }, UI.btn('Edit', async (e) => { e.stopPropagation(); const v = await Studio.ask('Edit comment', [{ key: 't', label: 'Comment', type: 'textarea', value: sp.dataset.comment }]); if (v) { sp.dataset.comment = v.t; this.drawNotes(); } }),
          UI.btn('Resolve', (e) => { e.stopPropagation(); sp.replaceWith(...sp.childNodes); this.drawNotes(); }, 'Remove the comment, keep the text')));
      this.notesEl.append(card);
    });
  },
  async findReplace() {
    const v = await Studio.ask('Find & replace', [{ key: 'f', label: 'Find', value: (getSelection() + '') || '' }, { key: 'r', label: 'Replace with', value: '' },
      { key: 'case', label: 'Match case', value: 'no', options: [{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }] }]);
    if (!v || !v.f) return;
    const re = new RegExp(v.f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), v.case === 'yes' ? 'g' : 'gi');
    const walk = document.createTreeWalker(this.page, NodeFilter.SHOW_TEXT); let n = 0, node;
    const nodes = []; while ((node = walk.nextNode())) nodes.push(node);
    for (const t of nodes) { const before = t.nodeValue; const after = before.replace(re, () => { n++; return v.r; }); if (after !== before) t.nodeValue = after; }
    this.count(); Studio.toast(n ? `Replaced ${n} time${n === 1 ? '' : 's'}` : 'Not found');
  },
  fontSize(pt) { this.page.focus(); document.execCommand('fontSize', false, 7); $$('font[size="7"]', this.page).forEach((f) => { f.removeAttribute('size'); f.style.fontSize = pt + 'pt'; }); },
  count() { const t = this.page.innerText.trim(); this.wc.textContent = `${t ? t.split(/\s+/).length : 0} words · ${t.length} characters`; },
  async table() { const v = await Studio.ask('Insert table', [{ key: 'r', label: 'Rows', type: 'number', value: 3 }, { key: 'c', label: 'Columns', type: 'number', value: 3 }]); if (!v) return;
    const rows = Array.from({ length: v.r }, (_, i) => '<tr>' + Array.from({ length: v.c }, () => (i === 0 ? '<td><b>Header</b></td>' : '<td>&nbsp;</td>')).join('') + '</tr>').join('');
    this.page.focus(); document.execCommand('insertHTML', false, `<table>${rows}</table><p><br></p>`); },
  async dataUrlOf(path) { const b = await (await fetch(Studio.url(path))).blob(); return new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); },
  async image(path) { path = path || await Studio.pickFromShelf(['image'], 'Insert an image'); if (!path) return; const u = await this.dataUrlOf(path); this.page.focus(); document.execCommand('insertHTML', false, `<p><img src="${u}" width="560" alt="${baseName(path)}"></p>`); },
  insertText(t) { this.page.focus(); document.execCommand('insertHTML', false, t.split('\n').map((l) => `<p>${l.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])) || '<br>'}</p>`).join('')); },
  async open(path, info) { this.page.innerHTML = info.html; this.name = stem(path); this.path = path; this.count(); this.drawNotes(); },
  async accept(path, kind, info) {
    if (kind === 'image') return this.image(path);
    if (kind === 'doc') { info = info || await Studio.api('open', path); this.page.focus(); document.execCommand('insertHTML', false, info.html); return; }
    Studio.toast('Docs takes images and documents');
  },
  save() {
    return Studio.saveAs(this.name + '.docx', (n) => Studio.api('docx_save', this.page.innerHTML, /\.(docx|html?|txt|md)$/i.test(n) ? n : n + '.docx'), 'Save document');
  },
  export() { return this.save(); },
  print() {
    const w = window.open('', '_blank', 'width=900,height=1000');
    if (!w) return Studio.toast('Printing was blocked');
    w.document.write(`<html><head><title>${this.name}</title><style>body{font:11pt/1.5 Calibri,'Segoe UI',sans-serif;margin:2cm}table{border-collapse:collapse;width:100%}td{border:1px solid #999;padding:4px}img{max-width:100%}</style></head><body>${this.page.innerHTML}</body></html>`);
    w.document.close(); setTimeout(() => w.print(), 300);
  },
  resize() {},
};
Studio.register('docs', D);
})();
