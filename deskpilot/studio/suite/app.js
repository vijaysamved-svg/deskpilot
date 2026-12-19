/* DeskPilot Studio shell: rail, projects, shared asset shelf, split view, menus, dialogs, bridge. */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => Math.random().toString(36).slice(2, 9);
const fmtTime = (s) => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return `${String(m).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`; };
const fmtSize = (b) => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
const baseName = (p) => (p || '').split(/[\\/]/).pop();
const stem = (p) => baseName(p).replace(/\.[^.]+$/, '');
const extOf = (p) => (baseName(p).match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
const deep = (o) => JSON.parse(JSON.stringify(o));

const KIND_EDITOR = { image: 'photo', raw: 'photo', video: 'video', audio: 'audio', pdf: 'pdf', doc: 'docs', sheet: 'sheets' };
const EXT_EDITOR = { svg: 'vector', dpvector: 'vector', dpvideo: 'video', dpmotion: 'motion', dpaudio: 'audio', dpphoto: 'photo', dpnodes: 'nodes', dp3d: 'model3d', obj: 'model3d', stl: 'model3d', blend: 'model3d', pptx: 'slides', odp: 'slides' };
const EDITOR_NAMES = { home: 'Home', photo: 'Photo', vector: 'Design', video: 'Video', motion: 'Motion', nodes: 'Compositing', model3d: '3D & CAD', audio: 'Audio', pdf: 'PDF', docs: 'Documents', sheets: 'Sheets', slides: 'Slides' };
// Every workspace in the order Home and the + menu list them: [id, what it is for, file types it opens]
const ALL_WORKSPACES = [
  ['photo', 'Retouch, layers, RAW photos', 'PNG, JPG, RAW'], ['vector', 'Posters, layouts, UI', 'SVG'],
  ['video', 'Edit, titles, captions', 'MP4, MOV'], ['motion', 'Animation, logo reveals, effects', ''],
  ['model3d', 'Models, rendering, materials, drawings', 'OBJ, STL, BLEND'], ['audio', 'Record, edit, mix', 'WAV, MP3'],
  ['docs', 'Word files, comments, changes', 'DOCX'], ['pdf', 'Read, edit, sign, OCR', 'PDF'],
  ['sheets', 'Excel files, formulas, charts', 'XLSX, CSV'], ['slides', 'Presentations and decks', 'PPTX'],
  ['nodes', 'Keying, masks, node graphs', ''],
];
// This studio's workspaces (set at boot from studio_info: the Editing or the Writing Studio)
let WORKSPACES = ALL_WORKSPACES;
const inStudio = (ed) => WORKSPACES.some(([k]) => k === ed);
const SVGNS = 'http://www.w3.org/2000/svg';
const appFor = (apps, editor) => (apps || []).filter((a) => a.editor === editor).sort((a, b) => (b.pilot ? 1 : 0) - (a.pilot ? 1 : 0))[0];
const TOOL_ICONS = {
  photo: { move: 'move', select: 'marquee', esel: 'ellipse', lasso: 'lasso', plasso: 'polygon', wand: 'wand', crop: 'crop', brush: 'brush', pencil: 'pencil',
    eraser: 'eraser', fill: 'fill', gradient: 'gradient', clone: 'clone', heal: 'heal', dodge: 'dodge', burn: 'burn', blur: 'blur', sharpen: 'sharpen', smudge: 'smudge', text: 'text', rect: 'rect',
    ellipse: 'circle', line: 'line', picker: 'pick', zoom: 'zoom', hand: 'hand' },
  vector: { select: 'move', rect: 'rect', ellipse: 'circle', triangle: 'triangle', star: 'star', line: 'line', pen: 'pen', text: 'text', image: 'image' },
};
function icon(name, cls) {   // one of the drawn icons in index.html (#i-<name>)
  const s = document.createElementNS(SVGNS, 'svg'), u = document.createElementNS(SVGNS, 'use');
  u.setAttribute('href', '#i-' + name); s.append(u); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls); return s;
}
const store = { get(k, d) { try { const v = localStorage.getItem('dp.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('dp.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };

const Studio = {
  editors: {}, mounted: {}, primary: 'home', second: null, project: '', shelf: [], mediaBase: '', root: '', tabs: [], openApps: [],
  register(name, ed) { this.editors[name] = ed; },

  async api(name, ...args) {
    const k = new URLSearchParams(location.search).get('k');
    if (k && !window.pywebview) {   // browser mode (developer): same calls over the local server
      const r = await (await fetch(`/api/${k}/${name}`, { method: 'POST', body: JSON.stringify(args) })).json();
      if (r && r.error) throw new Error(r.error);
      return r;
    }
    for (let i = 0; !(window.pywebview && window.pywebview.api && window.pywebview.api[name]); i++) {
      if (i > 200) throw new Error('editor bridge not ready');
      await new Promise((r) => setTimeout(r, 50));
    }
    const r = await window.pywebview.api[name](...args);
    if (r && r.error) throw new Error(r.error);
    return r;
  },
  async run(label, fn) {   // show progress, catch errors, toast the result
    const st = $('#status');
    st.textContent = label + '…'; st.classList.add('busy');
    try { const r = await fn(); st.classList.remove('busy'); st.textContent = ''; return r; }
    catch (e) { st.classList.remove('busy'); st.textContent = ''; this.toast(String(e.message || e).slice(0, 300), true); throw e; }
  },
  toast(msg, bad = false) {
    const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(this._tt); this._tt = setTimeout(() => (t.className = ''), bad ? 6000 : 2600);
  },
  url(path) { return this.mediaBase + String(path).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/') + '?v=' + (this._bust || 0); },

  // ---------------------------------------------------------------- boot
  async boot() {
    try {   // which studio this window is: only its own workspaces and apps
      this.studio = await this.api('studio_info');
      WORKSPACES = ALL_WORKSPACES.filter(([k]) => this.studio.workspaces.includes(k));
      document.title = 'DeskPilot ' + this.studio.name;
      const brand = $('#top .brand'); if (brand) brand.title = 'DeskPilot ' + this.studio.name;
    } catch (e) { /* browser developer mode: every workspace */ }
    setInterval(() => this.checkInbox(), 3000); this.checkInbox();
    const st = await this.api('state');
    Object.assign(this, { project: st.project, mediaBase: st.media_base, root: st.folder });
    this.fillProjects(st.projects);
    $('#project').onchange = async (e) => { const s = await this.api('set_project', e.target.value); this.project = s.project; this.root = s.folder; this.refreshShelf(true); this.renderHome(); };
    $('#newProject').onclick = async () => {
      const v = await this.ask('New project', [{ key: 'name', label: 'Project name', value: 'New Project' }]);
      if (!v) return; const s = await this.api('set_project', v.name); this.project = s.project; this.root = s.folder; this.fillProjects(s.projects); this.refreshShelf(true);
    };
    const shelfShown = (on) => { $('#app').classList.toggle('noshelf', !on); $('#shelfBtn').classList.toggle('on', on); store.set('shelf', on); this.resized(); };
    shelfShown(store.get('shelf', false));
    $('#shelfBtn').onclick = () => shelfShown($('#app').classList.contains('noshelf'));
    $('#shelfClose').onclick = () => shelfShown(false);
    $('#splitBtn').onclick = (e) => this.splitMenu(e.currentTarget);
    $('#oneBtn').onclick = () => { if (this.second) { this.second = null; this.show(this.primary); } };
    $('#craftBtn').onclick = () => this.craftPalette();
    $('#craftApps').onclick = (e) => this.craftAppsMenu(e.currentTarget);
    $('#addFiles').onclick = async () => { await this.api('add_files'); this.refreshShelf(true); };
    $('#openFolder').onclick = () => this.api('open_folder');
    $('#shelfFilter').oninput = () => this.drawShelf();
    document.addEventListener('click', (e) => { if (!e.target.closest('#menu')) $('#menu').hidden = true; });
    document.addEventListener('keydown', (e) => this.keys(e));
    window.addEventListener('resize', () => this.resized());
    this.show('home');
    this.refreshShelf(true);
    setInterval(() => this.refreshShelf(false), 2500);
    setInterval(() => this.checkOpenRequests(), 1500);
    setInterval(() => { if (this.primary === 'home') this.renderJobs(); }, 4000);
    this.pollStatus(); setInterval(() => this.pollStatus(), 5000);
    const watch = new MutationObserver(() => this.placeEmbeds());   // menus and dialogs show above full apps
    for (const id of ['menu', 'modal']) watch.observe(document.getElementById(id), { attributes: true, attributeFilter: ['hidden'] });
  },
  async pollStatus() {   // status bar: memory, open full apps (also the dots on the tabs), agents at work
    try {
      const s = await this.api('pilot_status');
      this.openApps = (s.open || []).map((a) => a.id); this.freeMb = s.free_mb;
      for (const [name, id] of Object.entries(this.full || {})) if (!this.openApps.includes(id) && !(this._pilotBusy || new Set()).has(id)) this.fullOff(name);
      const mem = $('#sbMem'); mem.textContent = `Memory ${(s.free_mb / 1024).toFixed(1)} GB free`; mem.classList.toggle('low', s.free_mb < s.need_mb);
      $('#sbApps').textContent = this.openApps.length ? `${this.openApps.length} full app${this.openApps.length > 1 ? 's' : ''} open` : '';
      this.renderTabs();
    } catch (e) { /* bridge busy */ }
    try { const jobs = await this.api('jobs'); const n = (jobs || []).filter((j) => j.state === 'running').length;
      $('#sbAgents').textContent = n ? `${n} agent team${n > 1 ? 's' : ''} at work` : ''; } catch (e) { /* none */ }
    const f = (this.lastFile || {})[this.focusEditor || this.primary]; $('#sbFile').textContent = f ? baseName(f) : '';
  },
  fillProjects(list) {
    const sel = $('#project'); sel.innerHTML = '';
    for (const p of (list || []).includes(this.project) ? list : [...(list || []), this.project]) sel.append(h('option', { value: p, selected: p === this.project }, p));
  },
  keys(e) {
    const inField = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable ||
      (!e.ctrlKey && e.target !== document.body && e.target.closest && e.target.closest('button,[role=button],[role=menuitem],[tabindex],a[href],#menu,#modal'));
    const ed = this.editors[this.focusEditor || this.primary];
    if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); ed && ed.save && ed.save(); return; }
    if (e.ctrlKey && e.key.toLowerCase() === 'e') { e.preventDefault(); ed && ed.export && ed.export(); return; }
    if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); this.craftPalette(); return; }
    if (inField) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); ed && ed.undo && ed.undo(); return; }
    if (e.ctrlKey && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); ed && ed.redo && ed.redo(); return; }
    ed && ed.key && ed.key(e);
  },

  // ---------------------------------------------------------------- views
  view(name) {
    let el = $(`#view-${name}`);
    if (!el) {
      el = h('section', { id: `view-${name}`, class: 'view', 'aria-label': EDITOR_NAMES[name] });
      el.addEventListener('pointerdown', () => (this.focusEditor = name), true);
      $('#main').append(el);
    }
    if (!this.mounted[name]) {
      this.mounted[name] = true;
      if (name === 'home') this.renderHome(); else { this.editors[name].mount(el); this.decorate(el, name); }
      if (name !== 'home') this.dropZone(el, name);
    }
    return el;
  },
  decorate(el, name) {   // every workspace: the same top bar with Quick / Full (the Pilot app) on the right
    const map = TOOL_ICONS[name] || {};   // drawn icons in place of the text symbols of the tool column
    for (const b of el.querySelectorAll('.tools button[data-tool]')) if (map[b.dataset.tool]) { b.textContent = ''; b.append(icon(map[b.dataset.tool])); }
    const bar = el.querySelector('.bar'); if (!bar) return;
    bar.classList.add('optbar');
    const title = bar.querySelector('.title'); if (title) { title.textContent = ''; title.append(icon(name), EDITOR_NAMES[name]); }
    const quick = h('button', { class: 'on', title: 'Edit here with the quick editor' }, 'Quick');
    const full = h('button', { title: 'The full app, inside this workspace' }, 'Full');
    this.craftApps().then((apps) => { const a = appFor(apps, name); if (a) { full.textContent = 'Full · ' + a.name; full.dataset.app = a.id; } else full.hidden = true; });
    quick.onclick = () => this.fullOff(name);
    full.onclick = async () => { const apps = await this.craftApps(), a = apps.find((x) => x.id === full.dataset.app); if (a) this.fullOn(name, a); };
    bar.append(h('div', { class: 'seg qf', role: 'group', 'aria-label': 'Quick editor or full app' }, quick, full));
    el.append(h('div', { class: 'embed-host' }, h('div', { class: 'embed-wait' }, h('b', {}, 'Opening the full app…'), h('span', {}, 'It opens right here, inside the Studio.'))));
  },
  // ---------------------------------------------------------------- one window: full Pilot apps inside their workspace
  embedRect(name) {   // the workspace area under its options bar, in the window's pixels
    const host = $(`#view-${name} .embed-host`); if (!host || !host.offsetWidth) return null;
    const r = host.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    return [Math.round(r.left * d), Math.round(r.top * d), Math.round(r.width * d), Math.round(r.height * d)];
  },
  setQF(name, isFull) { const bar = $(`#view-${name} .qf`); if (!bar) return; const [q, f] = bar.querySelectorAll('button'); q.classList.toggle('on', !isFull); f.classList.toggle('on', isFull); },
  async fullOn(name, a) {
    this.full = this.full || {}; this._pilotBusy = this._pilotBusy || new Set();
    if (this._pilotBusy.has(a.id)) return; this._pilotBusy.add(a.id);   // first: the status check must not undo an app that is still starting
    if (this.primary !== name && this.second !== name) this.show(name);
    const el = this.view(name); el.classList.add('full'); this.setQF(name, true); this.full[name] = a.id;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    let r; try { r = await this.run('Opening ' + a.name, () => this.api('pilot_embed', a.id, (this.lastFile || {})[name] || null, this.embedRect(name))); }
    catch (e) { r = null; } finally { this._pilotBusy.delete(a.id); }
    if (!r || r.ok === false || r.error || !r.embedded) {
      delete this.full[name]; el.classList.remove('full'); this.setQF(name, false);
      if (r && r.error) this.toast(r.error, true); else if (r && r.window) this.toast(`${a.name} opened in its own window`);
      return;
    }
    this.full[name] = a.id; el.classList.add('full'); this.setQF(name, true);
    const closed = (r.closed || []).length ? ` To make room, ${r.closed.join(', ')} was closed.` : '';
    if (closed) this.toast(closed.trim());
    this.placeEmbeds(); this.pollStatus();
  },
  fullOff(name, close = false) {   // Quick: hide the full app (it stays open, back in an instant); close: ask it to close
    const el = $(`#view-${name}`); if (el) el.classList.remove('full'); this.setQF(name, false);
    const id = (this.full || {})[name]; if (!id) return; delete this.full[name];
    (close ? this.api('pilot_release', id, true) : this.api('pilot_place', id, null)).catch(() => {});
  },
  placeEmbeds() {   // each full app where its workspace is shown; hidden behind other tabs, menus and dialogs
    const cover = !$('#menu').hidden || !$('#modal').hidden;
    for (const [name, id] of Object.entries(this.full || {})) {
      const shown = (name === this.primary || name === this.second) && !cover;
      this.api('pilot_place', id, shown ? this.embedRect(name) : null).then((r) => { if (r && r.gone) this.fullOff(name); }).catch(() => {});
    }
  },
  renderTabs() {   // Home, then the workspaces opened in this session; a dot marks a workspace whose full app is open
    const nav = $('#tabs'); if (!nav) return;
    const open = (this._apps || []).filter((a) => this.openApps.includes(a.id)).map((a) => a.editor);
    nav.innerHTML = ''; nav.classList.toggle('compact', this.tabs.length > 4);
    for (const k of ['home', ...this.tabs]) {
      const on = k === this.primary, second = k === this.second;
      const t = h('button', { class: 'tab' + (on ? ' on' : '') + (second ? ' second' : ''), title: k === 'home' ? 'Home' : `${EDITOR_NAMES[k]} (Shift-click: side by side)`, 'aria-current': on ? 'page' : null,
        onclick: (e) => this.show(k, e.shiftKey) }, icon(k), h('span', {}, EDITOR_NAMES[k]));
      if (open.includes(k)) t.append(h('i', { class: 'dot', title: 'Its full app is open' }));
      if (k !== 'home') t.append(h('span', { class: 'x', role: 'button', 'aria-label': 'Close ' + EDITOR_NAMES[k], title: 'Close tab',
        onclick: (e) => { e.stopPropagation(); this.closeTab(k); } }, icon('x')));
      nav.append(t);
    }
    nav.append(h('button', { class: 'tab add', title: 'Open a workspace', 'aria-label': 'Open a workspace', onclick: (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      this.menu(r.left, r.bottom + 4, [{ label: 'Open a workspace' }, ...WORKSPACES.map(([k]) => ({ label: EDITOR_NAMES[k], on: () => this.show(k) }))]); } }, icon('plus')));
  },
  closeTab(k) {
    if ((this.full || {})[k]) this.fullOff(k, true);
    this.tabs = this.tabs.filter((t) => t !== k);
    if (this.second === k) { this.second = null; this.show(this.primary); return; }
    if (this.primary === k) this.show(this.tabs[this.tabs.length - 1] || 'home'); else this.renderTabs();
  },
  show(name, asSecond = false) {
    if (asSecond && name !== this.primary) this.second = name;
    else if (name === this.second) { this.second = this.primary; this.primary = name; }
    else this.primary = name;
    if (this.second === this.primary) this.second = null;
    $$('.view').forEach((v) => v.classList.remove('show'));
    const a = this.view(this.primary); a.classList.add('show'); a.style.order = 0;
    if (this.second) { const b = this.view(this.second); b.classList.add('show'); b.style.order = 1; }
    $('#main').classList.toggle('split', !!this.second);
    for (const k of [this.primary, this.second]) if (k && k !== 'home' && !this.tabs.includes(k)) this.tabs.push(k);
    this.renderTabs();
    $('#splitBtn').classList.toggle('on', !!this.second); $('#oneBtn').classList.toggle('on', !this.second);
    this.focusEditor = this.primary;
    if (this.primary === 'home') this.renderHome();
    this.resized(); this.placeEmbeds && requestAnimationFrame(() => this.placeEmbeds());
  },
  splitMenu(anchor) {
    const items = [{ label: this.primary === 'home' ? 'Pick two workspaces' : 'Show next to ' + EDITOR_NAMES[this.primary] }];
    for (const k of Object.keys(EDITOR_NAMES)) if (k !== this.primary && k !== 'home') items.push({ label: EDITOR_NAMES[k], on: () => this.show(k, true) });
    if (this.second) items.push({ label: '— Close side by side', on: () => { this.second = null; this.show(this.primary); } });
    const r = anchor.getBoundingClientRect(); this.menu(r.left - 60, r.bottom + 4, items);
  },
  resized() { clearTimeout(this._rz); this._rz = setTimeout(() => { for (const k of [this.primary, this.second]) { const ed = this.editors[k]; ed && ed.resize && ed.resize(); } this.placeEmbeds(); }, 60); },

  // ---------------------------------------------------------------- open & send files
  editorFor(path, kind) { return EXT_EDITOR[extOf(path)] || KIND_EDITOR[kind || this.kindOf(path)] || null; },
  kindOf(path) {
    const e = extOf(path);
    if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'svg'].includes(e)) return 'image';
    if (['dng', 'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'orf', 'rw2', 'raf', 'pef', 'srw', 'rwl', '3fr', 'iiq', 'x3f'].includes(e)) return 'raw';
    if (['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'].includes(e)) return 'video';
    if (['wav', 'mp3', 'flac', 'ogg', 'm4a', 'aac'].includes(e)) return 'audio';
    if (e === 'pdf') return 'pdf';
    if (['docx', 'txt', 'md', 'html'].includes(e)) return 'doc';
    if (['xlsx', 'csv'].includes(e)) return 'sheet';
    return 'file';
  },
  async followProject(path) {   // a file from another project switches the shelf to that project
    const norm = (p) => String(p).replace(/\//g, '\\').toLowerCase();
    const projectsRoot = norm(this.root).replace(/\\[^\\]+\\?$/, '');
    const rel = norm(path).startsWith(projectsRoot + '\\') ? String(path).replace(/\//g, '\\').slice(projectsRoot.length + 1) : null;
    const name = rel && rel.split('\\')[0];
    if (!name || !rel.includes('\\') || name.toLowerCase() === this.project.toLowerCase()) return;
    const s = await this.api('set_project', String(path).replace(/\//g, '\\').slice(projectsRoot.length + 1).split('\\')[0]);
    this.project = s.project; this.root = s.folder; this.fillProjects(s.projects); this.refreshShelf(true);
  },
  async open(path, editor) {
    await this.followProject(path).catch(() => {});
    editor = editor || this.editorFor(path);
    if (!editor) { this.toast('No built-in editor for this file type yet'); return; }
    if (this.studio && !inStudio(editor)) {   // the other studio's kind of file: hand it over without opening anything there
      const r = await this.api('send_to_other', [path]);
      this.toast(`${baseName(path)} belongs in the ${r.to}: sent to its inbox`); return;
    }
    if (this.second === editor) this.view(editor); else this.show(editor);
    this.lastFile = this.lastFile || {}; this.lastFile[editor] = path;
    if (editor === 'slides') { await this.editors.slides.open(path); return; }   // decks open in PilotDeck itself
    const info = await this.run('Opening ' + baseName(path), () => this.api('open', path));
    await this.editors[editor].open(path, info);
    this.toast('Opened ' + baseName(path) + ' in ' + EDITOR_NAMES[editor]);
  },
  async sendTo(path, editor) {
    const ed = this.editors[editor];
    this.view(editor);
    if (!ed.accept) return this.open(path, editor);
    const info = await this.api('open', path);
    await ed.accept(path, info.kind === 'image' && extOf(path) === 'svg' ? 'image' : this.kindOf(path), info);
    if (this.primary !== editor && this.second !== editor) this.show(editor);
    this.toast(`Added ${baseName(path)} to ${EDITOR_NAMES[editor]}`);
  },
  dropZone(el, editor) {
    el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/dp-path')) e.preventDefault(); });
    el.addEventListener('drop', (e) => { const p = e.dataTransfer.getData('text/dp-path'); if (p) { e.preventDefault(); this.sendTo(p, editor); } });
  },
  async checkOpenRequests() {
    try { const r = await this.api('pending_open');
      if (r && r.editor === 'selftest') { await this.selfTest(r.project || 'Engine Test'); return; }
      if (r && r.editor && r.editor.startsWith('full:')) {   // open a file (or nothing) in a workspace's full app, inside the Studio
        const ws = r.editor.slice(5), a = appFor(await this.craftApps(), ws); if (!a) return;
        if (r.path) { this.lastFile = this.lastFile || {}; this.lastFile[ws] = r.path; }
        await this.fullOn(ws, a); return; }
      if (r && r.path) { this.refreshShelf(true); await this.open(r.path, r.editor || undefined); } } catch (e) { /* ignore */ }
  },
  // save helper: ask for a name inside the project, return the result of fn(name)
  async saveAs(defName, fn, label = 'Save to project') {
    const v = await this.ask(label, [{ key: 'name', label: 'File name (in ' + this.project + ')', value: defName }]);
    if (!v || !v.name) return null;
    const r = await this.run('Saving ' + v.name, () => fn(v.name));
    this._bust = Date.now(); this.refreshShelf(true);
    if (r && r.path) this.toast('Saved ' + baseName(r.path));
    return r;
  },

  // ---------------------------------------------------------------- shelf
  async refreshShelf(force) {
    try {
      const sig = await this.api('signature');
      if (!force && sig === this._sig) return;
      this._sig = sig; this.shelf = await this.api('shelf'); this.drawShelf();
      if (this.primary === 'home') this.renderRecent();
    } catch (e) { /* bridge busy */ }
  },
  drawShelf() {
    const q = ($('#shelfFilter').value || '').toLowerCase();
    const list = $('#shelfList'); list.innerHTML = '';
    const items = this.shelf.filter((a) => !q || a.name.toLowerCase().includes(q) || a.kind.includes(q));
    if (!items.length) list.append(h('div', { class: 'empty', style: { gridColumn: '1/-1' } }, 'No files yet. Make something, or add files with ＋.'));
    for (const a of items) list.append(this.card(a));
  },
  card(a) {
    const th = h('div', { class: 'th' }, a.kind === 'file' ? extOf(a.name) : a.kind);
    if (extOf(a.name) === 'svg') th.style.backgroundImage = `url("${this.url(a.path)}")`, th.textContent = '';
    else if (['image', 'raw', 'video', 'pdf'].includes(a.kind)) this.thumb(a.path).then((u) => { if (u) { th.style.backgroundImage = `url("${u}")`; th.textContent = ''; } });
    const c = h('div', { class: 'card', draggable: true, tabindex: 0, role: 'button', 'aria-label': `${a.name}, ${a.kind}. Enter opens it, Shift+F10 shows more`, title: a.rel + ' — click to open, right-click for more',
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); this.fileMenu(a, r.left, r.bottom); } },
      onclick: () => this.open(a.path),
      oncontextmenu: (e) => { e.preventDefault(); this.fileMenu(a, e.clientX, e.clientY); },
      ondragstart: (e) => { e.dataTransfer.setData('text/dp-path', a.path); e.dataTransfer.effectAllowed = 'copy'; } },
      th, h('div', { class: 'meta' }, h('div', {}, a.name), h('small', {}, `${a.kind} · ${fmtSize(a.size)}`)));
    return c;
  },
  thumb(path) {   // small cached previews, at most 3 requests at a time
    this._thumbs = this._thumbs || {}; this._tq = this._tq || [];
    const key = path + '|' + (this.shelf.find((s) => s.path === path) || {}).mtime;
    if (this._thumbs[key]) return this._thumbs[key];
    const p = new Promise((resolve) => this._tq.push({ path, resolve }));
    this._thumbs[key] = p; this.pumpThumbs(); return p;
  },
  pumpThumbs() {
    this._tn = this._tn || 0;
    while (this._tn < 3 && this._tq.length) {
      const job = this._tq.shift(); this._tn++;
      this.api('thumb', job.path).catch(() => null).then((u) => { this._tn--; job.resolve(u); this.pumpThumbs(); });
    }
  },
  // ---------------------------------------------------------------- files between the two studios
  async sendToStudio(paths) {   // copies into the other studio's inbox; nothing there has to be open
    const r = await this.run('Sending', () => this.api('send_to_other', paths));
    if (r.sent && r.sent.length) this.toast(`Sent ${r.sent.length === 1 ? r.sent[0] : r.sent.length + ' files'} to the ${r.to}`);
    else this.toast('Nothing was sent: the file is no longer there', true);
  },
  async checkInbox() {   // files the other studio sent: moved into this project
    if (!this.studio || this._inboxBusy) return; this._inboxBusy = true;
    try {
      const r = await this.api('inbox_take');
      const n = (r && r.arrived || []).length;
      if (n) { this.toast(`${n === 1 ? baseName(r.arrived[0]) : n + ' files'} arrived${r.from ? ' from the ' + r.from : ''}`); this.refreshShelf(true); }
    } catch (e) { /* bridge busy */ } finally { this._inboxBusy = false; }
  },
  fileMenu(a, x, y) {
    const items = [{ label: a.name }];
    const best = this.editorFor(a.path, a.kind);
    if (best && inStudio(best)) items.push({ label: 'Open in ' + EDITOR_NAMES[best], on: () => this.open(a.path, best) });
    const sends = { image: ['vector', 'video', 'motion', 'nodes', 'pdf', 'docs'], video: ['video', 'nodes'], audio: ['video', 'audio', 'motion'], pdf: ['pdf'], doc: ['docs'], sheet: ['sheets'] }[a.kind] || [];
    for (const ed of sends.filter(inStudio)) items.push({ label: 'Add to ' + EDITOR_NAMES[ed], on: () => this.sendTo(a.path, ed) });
    if (this.studio) items.push({ label: 'Send to the ' + this.studio.other.name, on: () => this.sendToStudio([a.path]) });
    items.push({ label: 'Open with the default Windows app', on: () => this.api('open_external', a.path) });
    items.push({ label: 'Show in folder', on: () => this.api('reveal', a.path) });
    this.menu(x, y, items);
  },

  // ---------------------------------------------------------------- home
  renderHome() {
    const el = this.view('home');
    if (!el.firstChild) {
      el.append(h('div', { class: 'home' },
        h('main', {},
          h('h1', {}, 'What do you want to make?'),
          h('p', { class: 'lead' }, 'Every tool is here. Open a file and the right workspace opens. Work in one at a time, or two side by side (Shift-click).'),
          h('div', { id: 'wsGrid', class: 'ws-grid' }),
          h('button', { class: 'dropzone', onclick: async () => { await this.api('add_files'); await this.refreshShelf(true); const f = this.shelf[0]; if (f) this.open(f.path); } },
            icon('open', 'big'), h('span', {}, h('b', {}, 'Open any file'), ' — PDF, Word, Excel, photos, RAW, video, audio, SVG, 3D…', h('small', {}, 'It is added to this project and opens in the right workspace. You can drag files from the Files panel onto any workspace too.'))),
          h('div', { class: 'sec' }, h('h2', {}, 'Recent'), h('button', { class: 'linkish', onclick: () => $('#shelfBtn').click() }, 'All files')),
          h('div', { id: 'recent', class: 'recent' })),
        h('aside', { class: 'home-side', id: 'homeSide', hidden: true },   // only while agents are working
          h('h2', {}, 'Agents at work'),
          h('div', { id: 'jobs', class: 'jobs' }))));
    }
    this.renderWorkspaces(); this.renderRecent(); this.renderJobs();
  },
  async renderWorkspaces() {
    const box = $('#wsGrid'); if (!box) return;
    const apps = await this.craftApps(); box.innerHTML = '';
    for (const [k, about, types] of WORKSPACES) {
      const a = appFor(apps, k);
      box.append(h('button', { class: 'ws-card', onclick: (e) => this.show(k, e.shiftKey), title: `Open ${EDITOR_NAMES[k]}${types ? ' (' + types + ')' : ''}. Shift-click: side by side.` },
        h('span', { class: 'ws-ic' }, icon(k)), h('b', {}, EDITOR_NAMES[k]), h('span', { class: 'ws-about' }, about),
        h('em', {}, h('span', {}, types || 'Studio file'), a ? h('span', { title: 'Its full app, one click away inside the workspace' }, 'Full: ' + a.name) : '')));
    }
  },
  renderPc() {
    const box = $('#pcInfo'); if (!box) return; const mb = this.freeMb;
    box.innerHTML = '';
    if (mb == null) return box.append(h('div', { class: 'hint' }, 'Checking memory…'));
    const pct = Math.max(4, Math.min(100, mb / 3900 * 100)), room = Math.floor(mb / 700);
    box.append(h('div', { class: 'pc-row' }, h('span', {}, 'Memory free'), h('b', {}, (mb / 1024).toFixed(1) + ' GB')),
      h('div', { class: 'meter' + (mb < 700 ? ' low' : '') }, h('i', { style: { width: pct + '%' } })),
      h('div', { class: 'hint' }, room ? `Room for ${room} more full app${room > 1 ? 's' : ''}. ` : 'No room for a full app right now. ',
        'When memory runs low, the Studio closes the full apps it opened (each asks to save first).'),
      h('div', { class: 'pc-row' }, h('span', {}, 'Full apps open'), h('b', {}, String(this.openApps.length))));
  },
  renderRecent() {
    const r = $('#recent'); if (!r) return; r.innerHTML = '';
    const items = this.shelf.slice(0, 6);
    if (!items.length) r.append(h('div', { class: 'hint' }, 'Nothing in this project yet. Open a file, or make something in a workspace.'));
    for (const a of items) r.append(this.card(a));
  },
  async renderJobs() {   // agent teams: the latest three, each with its progress and who is doing what
    const box = $('#jobs'); if (!box) return;
    let jobs = []; try { jobs = await this.api('jobs'); } catch (e) { return; }
    jobs = (jobs || []).filter((j) => j.state === 'running');   // finished jobs are in their report, not here
    const side = $('#homeSide'); if (side) side.hidden = !jobs.length;
    $('.home') && $('.home').classList.toggle('with-side', !!jobs.length);
    if (!jobs.length) return;
    box.innerHTML = '';
    const word = { running: 'working', done: 'done', failed: 'failed', cancelled: 'stopped', waiting: 'waiting' };
    for (const j of jobs.slice(0, 3)) {
      const agents = j.agents || [], done = agents.filter((a) => a.state === 'done').length;
      const roles = {}; for (const a of agents) roles[a.role || 'agent'] = (roles[a.role || 'agent'] || 0) + 1;
      const now = agents.find((a) => a.state === 'running');
      box.append(h('div', { class: 'job' },
        h('div', { class: 'job-head' }, h('b', {}, j.title || j.id), h('span', { class: 'st-' + j.state }, word[j.state] || j.state || '')),
        h('div', { class: 'meter' }, h('i', { style: { width: (agents.length ? done / agents.length * 100 : 0) + '%' } })),
        h('div', { class: 'hint' }, `${done}/${agents.length} agents · ` + Object.entries(roles).map(([r, n]) => `${n} ${r}${n > 1 ? 's' : ''}`).join(', ') + (now ? ` · now: ${now.name}` : ''))));
    }
  },
  // ---------------------------------------------------------------- Craft engine: the 18 Craft apps as the Studio's skeleton
  async craftApps() { if (!this._craft) this._craft = this.api('craft_summary').catch(() => []).then((a) => (this._apps = a || [])); return this._craft; },
  async pilotOpen(a, file) {   // a Pilot app inside the Studio: in its workspace when it has one, else docked beside it
    if (a.editor && a.editor !== 'home' && EDITOR_NAMES[a.editor]) { if (file) { this.lastFile = this.lastFile || {}; this.lastFile[a.editor] = file; } return this.fullOn(a.editor, a); }
    this._pilotBusy = this._pilotBusy || new Set();
    if (this._pilotBusy.has(a.id)) return this.toast(`${a.name} is already opening…`);
    this._pilotBusy.add(a.id);
    try { await this._pilotOpen(a, file); } finally { this._pilotBusy.delete(a.id); }
  },
  async _pilotOpen(a, file) {
    const r = await this.run('Opening ' + a.name, () => this.api('pilot_open', a.id, file || null, true));
    if (!r) return;
    if (r.ok === false) return this.toast(r.error || `${a.name} could not open`, true);
    const closed = (r.closed || []).length ? ` To make room, ${r.closed.join(', ')} was closed.` : '';
    this.toast(r.docked ? `${a.name} is open beside the Studio.${closed} Pilot apps → Back to full Studio when you are done.`
                        : `${a.name} is opening.${closed}`);
  },
  async craftAppsMenu(anchor) {
    const apps = await this.craftApps(), ed = this.focusEditor || this.primary, file = (this.lastFile || {})[ed];
    const mine = apps.filter((a) => a.editor === ed), rest = apps.filter((a) => a.editor !== ed);
    const items = [{ label: mine.length ? `For ${EDITOR_NAMES[ed] || 'this editor'}${file ? ' · ' + baseName(file) : ''}` : 'Pilot apps' }];
    for (const a of mine) { if (file) items.push({ label: `Open ${baseName(file)} in ${a.name}`, on: () => this.pilotOpen(a, file) });
      items.push({ label: `Open ${a.name}`, on: () => this.pilotOpen(a) }); }
    items.push({ label: 'Back to full Studio', on: () => this.api('pilot_undock') });
    items.push({ label: 'All Pilot apps' }); for (const a of rest) items.push({ label: `${a.name} · ${a.about}`, on: () => this.pilotOpen(a) });
    const r = anchor.getBoundingClientRect(); this.menu(r.left - 120, r.bottom + 4, items);
  },
  async craftPalette() {   // search every Craft command, then run it on a file through that app's engine
    const apps = await this.craftApps(), ed = this.focusEditor || this.primary;
    const appSel = h('select', { 'aria-label': 'Which app' }, h('option', { value: '' }, `All apps (${apps.reduce((s, a) => s + a.commands, 0).toLocaleString()} commands)`),
      apps.filter((a) => a.commands).map((a) => h('option', { value: a.id, selected: a.editor === ed && apps.filter((x) => x.editor === ed)[0] === a }, `${a.name} (${a.commands})`)));
    const q = h('input', { placeholder: 'Search commands, e.g. "gaussian blur", "page number", "sort"', 'aria-label': 'Search commands', style: { flex: 1 } });
    const list = h('div', { class: 'list', style: { maxHeight: '44vh', overflowY: 'auto', minWidth: '560px' } }), note = h('div', { class: 'hint' }, 'Type to search. Pick a command to run it on a file.');
    let tmo; const find = () => { clearTimeout(tmo); tmo = setTimeout(async () => {
      if (!q.value.trim()) { list.innerHTML = ''; return; }
      let hits = await this.api('craft_search', q.value, appSel.value ? [appSel.value] : null, 80).catch(() => []), wider = false;
      if (!hits.length && appSel.value) { hits = await this.api('craft_search', q.value, null, 80).catch(() => []); wider = hits.length > 0; }   // nothing in this app: look in all
      list.innerHTML = '';
      const one = appSel.selectedOptions[0] ? appSel.selectedOptions[0].textContent.replace(/ \(\d+\)$/, '') : '';
      note.textContent = !hits.length ? 'No command matched' : wider ? `Nothing in ${one}; ${hits.length} commands in other apps` : `${hits.length} commands`;
      for (const c of hits) list.append(h('button', { class: 'tool-item', type: 'button', onclick: () => { $('#modal').hidden = true; this.craftRun(c); } },
        h('i', {}, '⌘'), h('span', {}, h('b', {}, c.title || c.id), h('small', {}, `${c.app_name} · ${c.id}${c.group ? ' · ' + c.group : ''}`)))); }, 160); };
    q.oninput = find; appSel.onchange = find;
    setTimeout(() => q.focus(), 60);
    await this.modal('Pilot commands', h('div', { class: 'list', style: { gap: '8px' } }, h('div', { class: 'row' }, q, appSel), note, list), [['Close', null]]);
  },
  async craftRun(c) {
    const app = (await this.craftApps()).find((a) => a.id === c.app) || { opens: [] }, ed = this.focusEditor || this.primary;
    const cur = (this.lastFile || {})[ed], fits = (p) => !app.opens.length || app.opens.includes('.' + extOf(p));
    const candidates = this.shelf.filter((a) => fits(a.path)).slice(0, 200);
    const v = await this.ask(`${c.title || c.id} · ${c.app_name}`, [
      { key: 'file', label: 'Run it on', value: cur && fits(cur) ? cur : (candidates[0] || {}).path || '', options: [{ value: '', label: '(no file: start empty)' }, ...candidates.map((a) => ({ value: a.path, label: a.rel }))] },
      { key: 'params', label: 'Settings (JSON, optional), e.g. {"radius": 8}', type: 'textarea', value: '{}' },
      { key: 'name', label: 'Save the result as', value: (cur ? stem(cur) : 'result') + '-' + c.id.split('.').pop() + '.' + (cur && fits(cur) ? extOf(cur) : (app.opens[0] || '.png').slice(1)) }]);
    if (!v) return;
    let params = {}; try { params = JSON.parse(v.params || '{}'); } catch (e) { return this.toast('Settings must be JSON, like {"radius": 8}', true); }
    try {
      const r = await this.run(`${c.app_name}: ${c.title || c.id}`, () => this.api('craft_run', c.app, v.file, c.id, params, v.name));
      this._bust = Date.now(); await this.refreshShelf(true);
      if (r.ok) { this.toast(`${c.app_name} ran ${c.id} → ${baseName(r.path)}`); const edFor = this.editorFor(r.path); if (edFor) this.open(r.path, edFor); }
      else this.toast(`${c.app_name} ran the command, but did not save a file`, true);
    } catch (e) {
      const m = String(e.message || e), miss = m.match(/missing argument (\w+)/);
      if (miss) this.toast(`This command needs the setting "${miss[1]}". Run it again and add it, e.g. {"${miss[1]}": …}`, true);
    }
  },

  // ---------------------------------------------------------------- menus & dialogs
  menu(x, y, items) {
    const m = $('#menu'); m.innerHTML = '';
    for (const it of items) m.append(it.on ? h('button', { role: 'menuitem', onclick: () => { m.hidden = true; it.on(); } }, it.label) : h('div', { class: 'lbl' }, it.label));
    m.hidden = false; m.setAttribute('role', 'menu');
    m.onkeydown = (e) => { const b = $$('button', m), i = b.indexOf(document.activeElement); if (e.key === 'Escape') m.hidden = true; if (e.key === 'ArrowDown') { e.preventDefault(); (b[i + 1] || b[0]).focus(); } if (e.key === 'ArrowUp') { e.preventDefault(); (b[i - 1] || b[b.length - 1]).focus(); } };
    setTimeout(() => { const f = $('button', m); if (f) f.focus(); }, 0);
    const r = m.getBoundingClientRect();
    m.style.left = clamp(x, 4, innerWidth - r.width - 4) + 'px'; m.style.top = clamp(y, 4, innerHeight - r.height - 4) + 'px';
  },
  modal(title, body, actions = [['Cancel', null], ['OK', true]]) {
    return new Promise((resolve) => {
      const md = $('#modal'), box = $('.modal-box', md); box.innerHTML = ''; const back = document.activeElement;
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title);
      const close = (v) => { md.hidden = true; if (back && back.focus) back.focus(); resolve(v); };
      box.append(h('h3', {}, title), body, h('div', { class: 'actions' }, actions.map(([l, v], i) =>
        h('button', { class: i === actions.length - 1 ? 'primary' : '', onclick: () => close(typeof v === 'function' ? v() : v) }, l))));
      md.hidden = false;
      md.onkeydown = (e) => { if (e.key === 'Escape') close(null); if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { const last = actions[actions.length - 1][1]; close(typeof last === 'function' ? last() : last); } };
      setTimeout(() => { const f = $('input,select,textarea', box); f && (f.focus(), f.select && f.select()); }, 30);
    });
  },
  async ask(title, fields) {
    const body = h('div', { class: 'list', style: { gap: '8px' } });
    for (const f of fields) {
      let inp;
      if (f.options) inp = h('select', {}, f.options.map((o) => h('option', { value: o.value ?? o, selected: (o.value ?? o) == f.value }, o.label ?? o)));
      else if (f.type === 'textarea') inp = h('textarea', { rows: 4 }, f.value || '');
      else inp = h('input', { type: f.type || 'text', value: f.value ?? '' });
      inp.dataset.key = f.key;
      body.append(h('label', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, f.label, inp));
    }
    const ok = await this.modal(title, body);
    if (!ok) return null;
    const out = {};
    for (const el of $$('[data-key]', body)) out[el.dataset.key] = el.type === 'number' ? Number(el.value) : el.value;
    return out;
  },
  pickFromShelf(kinds, title = 'Choose a file') {
    const items = this.shelf.filter((a) => !kinds || kinds.includes(a.kind) || kinds.includes(extOf(a.name)));
    const body = h('div', { id: 'pickGrid', style: { display: 'grid', gridTemplateColumns: 'repeat(4, 130px)', gap: '8px' } });
    if (!items.length) body.append(h('div', { class: 'hint' }, 'No matching files in this project. Use ＋ on the shelf to add some.'));
    return new Promise((resolve) => {
      for (const a of items) { const c = this.card(a); c.onclick = () => { $('#modal').hidden = true; resolve(a.path); }; body.append(c); }
      this.modal(title, body, [['Cancel', null]]).then(() => resolve(null));
    });
  },
};

// small UI builders shared by editors
const UI = {
  btn: (label, on, title, cls = '') => h('button', { type: 'button', onclick: on, title: title || label, 'aria-label': title || label, class: cls }, label),
  sep: () => h('div', { class: 'sep' }),
  range(label, min, max, step, value, on) {
    const out = h('span', { class: 'hint', style: { width: '34px', textAlign: 'right' } }, String(value));
    const r = h('input', { type: 'range', min, max, step, value, oninput: (e) => { out.textContent = e.target.value; on(Number(e.target.value), false); }, onchange: (e) => on(Number(e.target.value), true), 'aria-label': label });
    return h('div', { class: 'row' }, h('label', {}, label), r, out);
  },
  num(label, value, on, step = 1) { return h('label', {}, label, h('input', { type: 'number', value: Math.round(value * 100) / 100, step, onchange: (e) => on(Number(e.target.value)) })); },
  color(label, value, on) { return h('div', { class: 'row' }, h('label', {}, label), h('input', { type: 'color', value: toHex(value), 'aria-label': label, oninput: (e) => on(e.target.value) })); },
  select(label, value, options, on) { return h('div', { class: 'row' }, h('label', {}, label), h('select', { 'aria-label': label, onchange: (e) => on(e.target.value) }, options.map((o) => h('option', { value: o.value ?? o, selected: (o.value ?? o) == value }, o.label ?? o)))); },
  text(label, value, on, area = false) { return h('div', { class: 'list' }, h('label', {}, label), h(area ? 'textarea' : 'input', { rows: 3, value, 'aria-label': label, oninput: (e) => on(e.target.value) }, area ? value : null)); },
};
function toHex(c) {
  if (!c) return '#000000';
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map((x) => x + x).join('');
  const d = document.createElement('canvas').getContext('2d'); d.fillStyle = c; return /^#/.test(d.fillStyle) ? d.fillStyle : '#000000';
}
const FONTS = ['Segoe UI', 'Arial', 'Georgia', 'Verdana', 'Times New Roman', 'Consolas', 'Impact', 'Bahnschrift'];
