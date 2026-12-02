/* Video editor: timeline (titles/overlays, main clips, music), preview playback, render to MP4. */
'use strict';
(() => {
const RES = [{ value: '1920x1080', label: '1080p landscape' }, { value: '1280x720', label: '720p landscape' }, { value: '1080x1920', label: 'Vertical 9:16 (reels, shorts)' },
  { value: '1080x1080', label: 'Square 1:1' }, { value: '1080x1350', label: 'Portrait 4:5' }, { value: '3840x2160', label: '4K' }];
const POSX = { center: (W, w) => (W - w) / 2, left: (W) => W * 0.06, right: (W, w) => W - w - W * 0.06 };
const POSY = { center: (H, h) => (H - h) / 2, top: (H) => H * 0.08, bottom: (H, h) => H - h - H * 0.08, 'lower-third': (H) => H * 0.72 };

const VE = {
  spec: null, sel: null, t: 0, pps: 60, playing: false, name: 'Untitled video', undoS: [], redoS: [],

  mount(el) {
    this.el = el;
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, 'Video'),
      UI.btn('New', () => this.reset()), UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['dpvideo'], 'Open a video project'); if (p) Studio.open(p, 'video'); }),
      UI.btn('Save', () => this.save(), 'Save the editable timeline (.dpvideo)'), UI.btn('Export MP4', () => this.export(), 'Render the final video into the project', 'primary'), UI.sep(),
      UI.btn('＋ Media', () => this.addMedia(), 'Add photos or video clips'), UI.btn('＋ Title', () => this.addTitle()), UI.btn('＋ Slate', () => this.addSlate(), 'A solid colour card'),
      UI.btn('＋ Music', () => this.addMusic()), UI.btn('CC Auto captions', () => this.captions(), 'Write captions from the speech in your clips (offline)'), UI.sep(), UI.btn('✂ Split', () => this.split(), 'Split the clip at the playhead (S)'), UI.btn('⧉', () => this.dup(), 'Duplicate'), UI.btn('🗑', () => this.del(), 'Delete (Del)'),
      UI.btn('↶', () => this.undo(), 'Undo'), UI.btn('↷', () => this.redo(), 'Redo'), h('div', { class: 'grow' }),
      this.resSel = h('select', { title: 'Resolution', onchange: (e) => { this.push(); [this.spec.width, this.spec.height] = e.target.value.split('x').map(Number); this.layoutFrame(); this.preview(); } }, RES.map((r) => h('option', { value: r.value }, r.label))),
      UI.btn('Quick preview', () => this.quickRender(), 'Render a small draft to check the real result')));
    this.frame = h('div', { class: 'frame' });
    this.screen = h('div', { class: 'screen' }, this.frame);
    this.side = h('div', { class: 'side' });
    this.tc = h('span', { class: 'timecode' });
    this.playBtn = UI.btn('▶', () => this.toggle(), 'Play / pause (Space)');
    this.tlBody = h('div', { class: 'tl-body' });
    const tl = h('div', { class: 'timeline' }, h('div', { class: 'tl-head' }, UI.btn('⏮', () => this.seek(0), 'Start (Home)'), this.playBtn, this.tc,
      h('div', { class: 'grow' }), h('span', { class: 'hint' }, 'Zoom'), h('input', { type: 'range', min: 10, max: 240, value: this.pps, oninput: (e) => { this.pps = +e.target.value; this.drawTL(); } })), this.tlBody);
    el.append(h('div', { class: 'work' }, h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 } }, this.screen, tl), this.side));
    this.video = h('video', { muted: false, playsInline: true, preload: 'auto' }); this.img = h('img', { class: 'layer', alt: '' }); this.slate = h('div', { style: { position: 'absolute', inset: 0 } });
    this.ovlBox = h('div', { style: { position: 'absolute', inset: 0 } });
    this.frame.append(this.slate, this.img, this.video, this.ovlBox);
    this.audios = {};
    this.reset(true);
    new ResizeObserver(() => this.layoutFrame()).observe(this.screen);
  },
  reset(silent) {
    if (!silent) this.push();
    this.spec = { width: 1920, height: 1080, fps: 30, clips: [], overlays: [], audio: [] };
    this.sel = null; this.t = 0; this.name = 'Untitled video'; this.refresh();
  },
  refresh() { this.resSel.value = `${this.spec.width}x${this.spec.height}`; this.layoutFrame(); this.drawTL(); this.preview(); this.panel(); },
  push() { this.undoS.push(JSON.stringify(this.spec)); if (this.undoS.length > 80) this.undoS.shift(); this.redoS = []; },
  undo() { if (!this.undoS.length) return; this.redoS.push(JSON.stringify(this.spec)); this.spec = JSON.parse(this.undoS.pop()); this.sel = null; this.refresh(); },
  redo() { if (!this.redoS.length) return; this.undoS.push(JSON.stringify(this.spec)); this.spec = JSON.parse(this.redoS.pop()); this.sel = null; this.refresh(); },

  // ------------------------------------------------------------ model
  dur(c) { return c.color || c.kind === 'image' ? +c.duration || 3 : Math.max(0.1, ((c.out ?? c.src_dur) - (c.in || 0)) / (c.speed || 1)); },
  trOf(c) { const tr = c && c.transition; return !tr ? null : typeof tr === 'string' ? { type: tr } : tr; },
  td(c, prev) {   // overlap with the previous clip when this clip has a transition
    const tr = this.trOf(c); if (!prev || !tr || !tr.type || tr.type === 'none') return 0;
    return Math.max(0, Math.min(tr.duration ?? 0.8, this.dur(prev) - 0.05, this.dur(c) - 0.05));
  },
  starts() { let t = 0, prev = null; return this.spec.clips.map((c) => { const s = Math.max(0, t - this.td(c, prev)); t = s + this.dur(c); prev = c; return s; }); },
  total() { const st = this.starts(); const v = st.length ? st[st.length - 1] + this.dur(this.spec.clips[st.length - 1]) : 0;
    return Math.max(v, ...this.spec.overlays.map((o) => +o.end || 0), 0); },
  clipAt(t) { const st = this.starts(); for (let i = st.length - 1; i >= 0; i--) if (t >= st[i] && t < st[i] + this.dur(this.spec.clips[i])) return { c: this.spec.clips[i], i, local: t - st[i] }; return null; },
  find(id) { for (const k of ['clips', 'overlays', 'audio']) { const i = this.spec[k].findIndex((x) => x.id === id); if (i >= 0) return { list: k, i, it: this.spec[k][i] }; } return null; },
  async clipFrom(path, info) {
    const kind = Studio.kindOf(path);
    if (kind === 'image') return { id: uid(), src: path, kind: 'image', duration: 4, zoom: 1.06, fade_in: 0, fade_out: 0 };
    info = info && info.duration != null ? info : await Studio.api('probe', path);
    return { id: uid(), src: path, kind: 'video', in: 0, out: info.duration, src_dur: info.duration, speed: 1, volume: 1, has_audio: info.audio };
  },
  async accept(path, kind, info) {
    this.push();
    if (kind === 'audio') { info = info && info.duration != null ? info : await Studio.api('probe', path); this.spec.audio.push({ id: uid(), src: path, start: +this.t.toFixed(2), in: 0, out: info.duration, src_dur: info.duration, volume: 0.8, fade_in: 0, fade_out: 1.5 }); }
    else if (kind === 'image' || kind === 'video') {
      const c = await this.clipFrom(path, info); const hit = this.clipAt(this.t);
      if (hit && this.spec.clips.length) this.spec.clips.splice(hit.i + 1, 0, c); else this.spec.clips.push(c);
      if (!this.spec.clips.length - 1 && kind === 'video' && info && info.width) { /* keep project size */ }
      this.sel = c.id;
    } else return Studio.toast('Video takes photos, clips and audio');
    this.refresh();
  },
  async open(path, info) {
    if (info.kind === 'video' && extOf(path) !== 'dpvideo') { this.reset(true); this.name = stem(path) + ' edit'; await this.accept(path, 'video', info); if (info.width) { this.spec.width = info.width; this.spec.height = info.height; } this.undoS = []; this.refresh(); return; }
    this.spec = { overlays: [], audio: [], clips: [], ...info.data };
    for (const k of ['clips', 'overlays', 'audio']) this.spec[k].forEach((x) => { x.id = x.id || uid(); if (k === 'clips' && !x.kind) x.kind = x.color ? 'color' : Studio.kindOf(x.src); });
    for (const c of this.spec.clips) if (c.kind === 'video' && c.src_dur == null) { const p = await Studio.api('probe', String(c.src).includes(':') ? c.src : await Studio.api('path_in_project', c.src)); c.src_dur = p.duration; c.has_audio = p.audio; }
    for (const a of this.spec.audio) if (a.src_dur == null) { const p = await Studio.api('probe', String(a.src).includes(':') ? a.src : await Studio.api('path_in_project', a.src)); a.src_dur = p.duration; }
    this.name = stem(path); this.undoS = []; this.sel = null; this.t = 0; this.refresh();
  },
  async addMedia() { const p = await Studio.pickFromShelf(['image', 'video'], 'Add a photo or clip'); if (p) this.accept(p, Studio.kindOf(p)); },
  addTitle() { this.push(); const o = { id: uid(), text: 'Your title', size: Math.round(this.spec.height / 12), color: '#ffffff', bold: true, x: 'center', y: 'lower-third', start: +this.t.toFixed(2), end: +(this.t + 3).toFixed(2), fade: 0.4, shadow: true, font: 'Segoe UI' }; this.spec.overlays.push(o); this.sel = o.id; this.refresh(); },
  addSlate() { this.push(); const c = { id: uid(), kind: 'color', color: '#000000', duration: 2 }; const hit = this.clipAt(this.t); if (hit) this.spec.clips.splice(hit.i + 1, 0, c); else this.spec.clips.push(c); this.sel = c.id; this.refresh(); },
  async addMusic() {
    const v = await Studio.ask('Add music or sound', [{ key: 'how', label: 'Source', value: 'shelf', options: [{ value: 'shelf', label: 'A file from the shelf' }, { value: 'pad', label: 'Generate a soft music bed' }, { value: 'pulse', label: 'Generate a low pulse' }, { value: 'whoosh', label: 'Generate a whoosh effect' }] },
      { key: 'secs', label: 'Length for generated sound (s)', type: 'number', value: Math.max(5, Math.ceil(this.total())) }]);
    if (!v) return;
    let path;
    if (v.how === 'shelf') path = await Studio.pickFromShelf(['audio'], 'Choose music');
    else path = (await Studio.run('Making sound', () => Studio.api('tone', `${v.how}-${Date.now() % 10000}.wav`, v.secs, v.how))).path;
    if (path) { Studio.refreshShelf(true); this.accept(path, 'audio'); }
  },
  async captions() {
    if (!this.spec.clips.length) return Studio.toast('Add a clip with speech first');
    const v = await Studio.ask('Auto captions', [{ key: 'lang', label: 'Spoken language', value: 'auto', options: [{ value: 'auto', label: 'Detect automatically' }, 'en', 'hi', 'ta', 'te', 'es', 'fr', 'de', 'pt', 'ar', 'zh', 'ja'] },
      { key: 'music', label: 'Also listen to the music track', value: 'no', options: [{ value: 'no', label: 'No (clips only)' }, { value: 'yes', label: 'Yes (voice-over on the music track)' }] },
      { key: 'out', label: 'Then', value: 'add', options: [{ value: 'add', label: 'Add them to the Titles track' }, { value: 'both', label: 'Add them and save an .srt subtitle file' }] }]);
    if (!v) return;
    const caps = await Studio.run('Listening and writing captions', () => Studio.api('auto_captions', this.clean(), v.lang, v.music === 'yes'));
    if (!caps.length) return Studio.toast('No speech found');
    this.push(); this.spec.overlays = this.spec.overlays.filter((o) => !o.caption).concat(caps.map((c) => ({ ...c, id: uid() })));
    if (v.out === 'both') { const r = await Studio.api('write_srt', caps, this.name + '.srt'); Studio.refreshShelf(true); Studio.toast(`Added ${caps.length} captions and saved ${baseName(r.path)}`); }
    else Studio.toast(`Added ${caps.length} captions; edit any of them on the Titles track`);
    this.drawTL(); this.preview(); this.panel();
  },
  split() {
    const hit = this.clipAt(this.t); if (!hit || hit.local < 0.05) return Studio.toast('Move the playhead over a clip to split it');
    this.push(); const c = hit.c, b = deep(c); b.id = uid();
    if (c.kind === 'video') { const cut = (c.in || 0) + hit.local * (c.speed || 1); b.in = cut; c.out = cut; }
    else { b.duration = +(this.dur(c) - hit.local).toFixed(2); c.duration = +hit.local.toFixed(2); }
    c.fade_out = 0; b.fade_in = 0; this.spec.clips.splice(hit.i + 1, 0, b); this.sel = b.id; this.refresh();
  },
  dup() { const f = this.sel && this.find(this.sel); if (!f) return; this.push(); const c = deep(f.it); c.id = uid(); if (f.list !== 'clips') { const d = (c.end ?? 0) - (c.start ?? 0); c.start = +(f.it.end ?? f.it.start + 2).toFixed(2); if (c.end != null) c.end = +(c.start + d).toFixed(2); } this.spec[f.list].splice(f.i + 1, 0, c); this.sel = c.id; this.refresh(); },
  del() { const f = this.sel && this.find(this.sel); if (!f) return; this.push(); this.spec[f.list].splice(f.i, 1); this.sel = null; this.refresh(); },
  key(e) {
    if (e.key === ' ') { e.preventDefault(); this.toggle(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') this.del();
    else if (e.key.toLowerCase() === 's') this.split();
    else if (e.key === 'Home') this.seek(0);
    else if (e.key === 'ArrowRight') this.seek(this.t + (e.shiftKey ? 1 : 1 / this.spec.fps));
    else if (e.key === 'ArrowLeft') this.seek(this.t - (e.shiftKey ? 1 : 1 / this.spec.fps));
  },

  // ------------------------------------------------------------ output
  clean() {
    const s = deep(this.spec);
    s.clips = s.clips.map(({ id, kind, src_dur, has_audio, ...c }) => (kind === 'color' ? { color: c.color, duration: c.duration, fade_in: c.fade_in, fade_out: c.fade_out } : c));
    s.overlays = s.overlays.map(({ id, ...o }) => o); s.audio = s.audio.map(({ id, src_dur, ...a }) => a);
    return s;
  },
  save() { return Studio.saveAs(this.name + '.dpvideo', (n) => Studio.api('save_json', { ...this.spec }, n.replace(/\.[^.]*$/, '') + '.dpvideo')); },
  async export() {
    if (!this.spec.clips.length) return Studio.toast('Add at least one photo or clip first');
    this.pause();
    const v = await Studio.ask('Export video', [{ key: 'name', label: 'File name', value: this.name + '.mp4' }, { key: 'q', label: 'Quality', value: '20', options: [{ value: '18', label: 'High' }, { value: '20', label: 'Standard' }, { value: '26', label: 'Small file' }] }]);
    if (!v) return;
    const r = await Studio.run(`Rendering ${fmtTime(this.total())} of video`, () => Studio.api('render_video', { ...this.clean(), crf: +v.q }, v.name.replace(/\.[^.]+$/, '') + '.mp4'));
    Studio.refreshShelf(true); Studio.toast(`Rendered ${baseName(r.path)} (${r.duration}s)`); this.showResult(r.path); return r;
  },
  async quickRender() {
    if (!this.spec.clips.length) return Studio.toast('Add a clip first');
    this.pause(); const s = this.clean(), k = 640 / s.width; s.width = 640; s.height = Math.round(s.height * k / 2) * 2; s.preset = 'ultrafast'; s.crf = 30;
    s.overlays = s.overlays.map((o) => ({ ...o, size: o.size ? Math.max(8, Math.round(o.size * k)) : o.size, width: o.width ? Math.round(o.width * k) : o.width, x: typeof o.x === 'number' ? o.x * k : o.x, y: typeof o.y === 'number' ? o.y * k : o.y }));
    const r = await Studio.run('Rendering draft', () => Studio.api('render_video', s, '.preview.mp4')); this.showResult(r.path, true);
  },
  showResult(path, draft) {
    const v = h('video', { src: Studio.url(path) + '&t=' + Date.now(), controls: true, autoplay: true, style: { maxWidth: '80vw', maxHeight: '64vh', background: '#000' } });
    Studio.modal(draft ? 'Draft preview' : 'Finished: ' + baseName(path), v, [['Close', null]]).then(() => v.pause());
  },

  // ------------------------------------------------------------ preview
  layoutFrame() {
    const r = this.screen.getBoundingClientRect(); if (!r.width) return;
    const k = Math.min((r.width - 20) / this.spec.width, (r.height - 20) / this.spec.height);
    this.k = k; this.frame.style.width = this.spec.width * k + 'px'; this.frame.style.height = this.spec.height * k + 'px'; this.preview();
  },
  preview() {
    if (!this.frame || !this.spec) return;
    const hit = this.clipAt(this.t), c = hit && hit.c;
    this.video.style.display = c && c.kind === 'video' ? '' : 'none'; this.img.style.display = c && c.kind === 'image' ? '' : 'none';
    this.slate.style.background = c && c.kind === 'color' ? c.color : '#000';
    let op = 1;
    if (c) { const d = this.dur(c); if (c.fade_in && hit.local < c.fade_in) op = hit.local / c.fade_in; if (c.fade_out && hit.local > d - c.fade_out) op = (d - hit.local) / c.fade_out; }
    const filt = c ? `${Grade.cssFilter(c.grade, c.id)} brightness(${1 + (c.brightness || 0)}) contrast(${c.contrast ?? 1}) saturate(${c.saturation ?? 1})`.trim() : '';
    if (c && c.kind === 'image') { const u = Studio.url(c.src); if (this.img.dataset.src !== u) { this.img.src = u; this.img.dataset.src = u; }
      const z = 1 + ((c.zoom || 1) - 1) * (hit.local / this.dur(c)); this.img.style.transform = `scale(${z})`; this.img.style.objectFit = c.fill ? 'cover' : 'contain'; this.img.style.opacity = op; this.img.style.filter = filt; }
    if (c && c.kind === 'video') { const u = Studio.url(c.src); if (this.video.dataset.src !== u) { this.video.src = u; this.video.dataset.src = u; }
      const want = (c.in || 0) + hit.local * (c.speed || 1); if (!this.playing || Math.abs(this.video.currentTime - want) > 0.35) this.video.currentTime = want;
      this.video.playbackRate = c.speed || 1; this.video.volume = clamp(c.volume ?? 1, 0, 1); this.video.muted = !!c.mute; this.video.style.opacity = op; this.video.style.objectFit = c.fill ? 'cover' : 'contain'; this.video.style.filter = filt;
      if (this.playing && this.video.paused) this.video.play().catch(() => {}); }
    if ((!c || c.kind !== 'video') && !this.video.paused) this.video.pause();
    // overlays
    this.ovlBox.innerHTML = ''; const k = this.k || 0.4;
    for (const o of this.spec.overlays) {
      if (this.t < o.start || this.t > o.end) continue;
      let a = o.opacity ?? 1; const fd = o.fade ?? 0.4; if (fd) a *= clamp(Math.min((this.t - o.start) / fd, (o.end - this.t) / fd), 0, 1);
      let el;
      if (o.text != null) el = h('div', { class: 'ovl', style: { fontSize: (o.size || 72) * k + 'px', color: o.color || '#fff', fontFamily: o.font || 'Segoe UI', fontWeight: o.bold === false ? 400 : 700,
        background: o.bg || 'transparent', padding: (o.pad || 0) * k + 'px', textShadow: o.shadow === false ? 'none' : '', textAlign: o.align || 'center', lineHeight: 1.22 } }, o.text);
      else el = h('img', { src: Studio.url(o.src), style: { position: 'absolute', width: (o.width || 400) * k + 'px' }, alt: '' });
      el.style.opacity = a; el.style.visibility = 'hidden'; this.ovlBox.append(el);
      const w = el.offsetWidth / k, hh = el.offsetHeight / k, W = this.spec.width, H = this.spec.height;
      const x = typeof o.x === 'number' ? o.x : (POSX[o.x] || POSX.center)(W, w), y = typeof o.y === 'number' ? o.y : (POSY[o.y] || POSY.center)(H, hh);
      Object.assign(el.style, { left: x * k + 'px', top: y * k + 'px', visibility: 'visible' });
    }
    this.tc.textContent = `${fmtTime(this.t)} / ${fmtTime(this.total())}`;
    if (this.ph) this.ph.style.left = 70 + this.t * this.pps + 'px';
  },
  syncAudio() {
    for (const a of this.spec.audio) {
      let el = this.audios[a.id]; if (!el) { el = this.audios[a.id] = new Audio(); el.preload = 'auto'; }
      const u = Studio.url(a.src); if (el.dataset.src !== u) { el.src = u; el.dataset.src = u; }
      const local = this.t - a.start, len = (a.out ?? a.src_dur) - (a.in || 0);
      if (this.playing && local >= 0 && local < len) {
        let vol = a.volume ?? 1; if (a.fade_in && local < a.fade_in) vol *= local / a.fade_in; if (a.fade_out && local > len - a.fade_out) vol *= (len - local) / a.fade_out; el.volume = clamp(vol, 0, 1);
        const want = (a.in || 0) + local; if (Math.abs(el.currentTime - want) > 0.35) el.currentTime = want; if (el.paused) el.play().catch(() => {});
      } else if (!el.paused) el.pause();
    }
  },
  toggle() { this.playing ? this.pause() : this.play(); },
  play() {
    if (!this.spec.clips.length) return; if (this.t >= this.total() - 0.05) this.t = 0;
    this.playing = true; this.playBtn.textContent = '❚❚'; let last = performance.now();
    const tick = (now) => { if (!this.playing) return; this.t += (now - last) / 1000; last = now;
      if (this.t >= this.total()) { this.t = this.total(); this.pause(); this.preview(); return; } this.preview(); this.syncAudio(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  },
  pause() { this.playing = false; if (this.playBtn) this.playBtn.textContent = '▶'; this.video && this.video.pause(); Object.values(this.audios || {}).forEach((a) => a.pause()); },
  seek(t) { this.t = clamp(t, 0, Math.max(0, this.total())); this.preview(); if (this.playing) this.syncAudio(); },
  resize() { this.layoutFrame(); },

  // ------------------------------------------------------------ timeline
  drawTL() {
    const body = this.tlBody; const sl = body.scrollLeft; body.innerHTML = '';
    const total = Math.max(10, this.total() + 5), W = total * this.pps;
    const inner = h('div', { class: 'tl-inner', style: { width: W + 80 + 'px' } });
    const ruler = h('div', { class: 'ruler', onpointerdown: (e) => { const r = ruler.getBoundingClientRect(); this.seek((e.clientX - r.left) / this.pps); } });
    const step = this.pps > 100 ? 1 : this.pps > 40 ? 2 : this.pps > 20 ? 5 : 10;
    for (let s = 0; s < total; s += step) ruler.append(h('span', { style: { left: s * this.pps + 'px' } }, fmtTime(s).slice(0, 5)));
    inner.append(ruler);
    const lane = (name, build) => { const ln = h('div', { class: 'track-lane', onpointerdown: (e) => { if (e.target === ln) { const r = ln.getBoundingClientRect(); this.seek((e.clientX - r.left) / this.pps); this.sel = null; this.drawTL(); this.panel(); } } }); build(ln); inner.append(h('div', { class: 'track' }, h('div', { class: 'track-name' }, name), ln)); };
    lane('Titles', (ln) => this.spec.overlays.forEach((o) => ln.append(this.block(o, 'overlays', o.start, o.end - o.start, o.text != null ? 'text' : 'image', o.text != null ? (o.caption ? 'CC ' : '𝐓 ') + o.text : baseName(o.src)))));
    const st = this.starts();
    lane('Video', (ln) => this.spec.clips.forEach((c, i) => {
      const b = this.block(c, 'clips', st[i], this.dur(c), c.kind === 'video' ? '' : c.kind, c.kind === 'color' ? 'Slate' : baseName(c.src));
      if (c.kind === 'image' || c.kind === 'video') Studio.thumb(c.src).then((u) => u && (b.style.backgroundImage = `url("${u}")`));
      if (c.kind === 'color') b.style.backgroundColor = c.color;
      const tr = this.trOf(c); if (i && tr && tr.type) b.append(h('div', { title: 'Transition: ' + tr.type, style: { position: 'absolute', left: 0, top: 0, bottom: 0, width: this.td(c, this.spec.clips[i - 1]) * this.pps + 'px', background: 'linear-gradient(90deg, rgba(255,122,26,.55), transparent)', pointerEvents: 'none' } }));
      ln.append(b);
    }));
    lane('Music', (ln) => this.spec.audio.forEach((a) => ln.append(this.block(a, 'audio', a.start, (a.out ?? a.src_dur) - (a.in || 0), 'audio', '♫ ' + baseName(a.src)))));
    this.ph = h('div', { class: 'playhead', style: { left: 70 + this.t * this.pps + 'px' } }); inner.append(this.ph);
    body.append(inner); body.scrollLeft = sl;
  },
  block(it, list, start, len, cls, label) {
    const b = h('div', { class: `block ${cls}${this.sel === it.id ? ' on' : ''}`, style: { left: start * this.pps + 'px', width: Math.max(8, len * this.pps - 2) + 'px' }, title: label },
      h('span', {}, label), h('div', { class: 'h l' }), h('div', { class: 'h r' }));
    b.onpointerdown = (e) => {
      e.stopPropagation(); this.sel = it.id; this.panel(); $$('.block.on', this.tlBody).forEach((x) => x.classList.remove('on')); b.classList.add('on');
      const edge = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : null;
      const x0 = e.clientX, o = deep(it); let pushed = false; b.setPointerCapture(e.pointerId);
      b.onpointermove = (ev) => {
        const dt = (ev.clientX - x0) / this.pps; if (Math.abs(ev.clientX - x0) < 3) return; if (!pushed) { this.push(); pushed = true; }
        if (list === 'clips') {
          if (edge && it.kind === 'video') { const sp = it.speed || 1; if (edge === 'l') it.in = clamp(+(o.in + dt * sp).toFixed(2), 0, (o.out ?? o.src_dur) - 0.2); else it.out = clamp(+((o.out ?? o.src_dur) + dt * sp).toFixed(2), (o.in || 0) + 0.2, o.src_dur); }
          else if (edge === 'r') it.duration = Math.max(0.3, +(o.duration + dt).toFixed(2));
          else { b.style.transform = `translateX(${ev.clientX - x0}px)`; b.style.zIndex = 5; return; }
        } else if (list === 'overlays') {
          if (edge === 'l') it.start = clamp(+(o.start + dt).toFixed(2), 0, o.end - 0.2); else if (edge === 'r') it.end = Math.max(o.start + 0.2, +(o.end + dt).toFixed(2));
          else { const d = o.end - o.start; it.start = Math.max(0, +(o.start + dt).toFixed(2)); it.end = +(it.start + d).toFixed(2); }
        } else {
          if (edge === 'l') { const d = clamp(dt, -(o.in || 0), (o.out ?? o.src_dur) - (o.in || 0) - 0.3); it.in = +((o.in || 0) + d).toFixed(2); it.start = +(o.start + d).toFixed(2); }
          else if (edge === 'r') it.out = clamp(+((o.out ?? o.src_dur) + dt).toFixed(2), (o.in || 0) + 0.3, o.src_dur);
          else it.start = Math.max(0, +(o.start + dt).toFixed(2));
        }
        this.drawTL(); this.preview();
      };
      b.onpointerup = (ev) => {
        b.onpointermove = null;
        if (list === 'clips' && !edge && Math.abs(ev.clientX - x0) > 3) {   // reorder by drop position
          const st = this.starts(), tDrop = st[this.spec.clips.indexOf(it)] + (ev.clientX - x0) / this.pps;
          const from = this.spec.clips.indexOf(it); this.spec.clips.splice(from, 1);
          let to = this.spec.clips.length; const st2 = this.starts(); for (let i = 0; i < st2.length; i++) if (tDrop < st2[i] + this.dur(this.spec.clips[i]) / 2) { to = i; break; }
          this.spec.clips.splice(to, 0, it);
        }
        if (!pushed) { const r = this.tlBody.getBoundingClientRect(); this.seek((ev.clientX - r.left + this.tlBody.scrollLeft - 70) / this.pps); }
        this.drawTL(); this.preview(); this.panel();
      };
    };
    return b;
  },

  // ------------------------------------------------------------ inspector
  panel() {
    const s = this.side; if (!s) return; s.innerHTML = '';
    const f = this.sel && this.find(this.sel);
    const set = (it, k, num = true) => (v) => { if (this._pf !== it.id + k) { this.push(); this._pf = it.id + k; } it[k] = num && typeof v === 'string' && v !== '' && !isNaN(v) ? Number(v) : v; this.drawTL(); this.preview(); };
    if (!f) {
      s.append(h('h4', {}, 'Project'), h('div', { class: 'hint' }, `${this.spec.width} × ${this.spec.height}, ${this.spec.fps} fps · ${this.spec.clips.length} clips · ${fmtTime(this.total())}`),
        UI.select('Frame rate', this.spec.fps, [24, 25, 30, 50, 60], (v) => { this.push(); this.spec.fps = +v; }),
        h('div', { class: 'hint' }, 'Drag photos, clips and music from the shelf onto this editor. Drag a clip to reorder it, drag its edges to trim. Space plays, S splits.'));
      return;
    }
    const it = f.it;
    if (f.list === 'clips') {
      s.append(h('h4', {}, it.kind === 'color' ? 'Slate' : it.kind === 'image' ? 'Photo clip' : 'Video clip'), it.src ? h('div', { class: 'hint' }, baseName(it.src)) : '');
      if (it.kind === 'color') s.append(UI.color('Colour', it.color, set(it, 'color', false)));
      if (it.kind !== 'video') s.append(h('div', { class: 'grid2' }, UI.num('Duration s', this.dur(it), set(it, 'duration'), 0.1)));
      if (it.kind === 'video') s.append(h('div', { class: 'grid2' }, UI.num('In s', it.in || 0, set(it, 'in'), 0.1), UI.num('Out s', it.out ?? it.src_dur, set(it, 'out'), 0.1)),
        UI.select('Speed', it.speed || 1, [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4], set(it, 'speed')), UI.range('Volume', 0, 2, 0.05, it.volume ?? 1, set(it, 'volume')),
        h('div', { class: 'row' }, UI.btn(it.mute ? 'Unmute' : 'Mute', () => { set(it, 'mute')(!it.mute); this.panel(); })));
      if (it.kind === 'image') s.append(UI.range('Slow zoom', 1, 1.5, 0.01, it.zoom || 1, set(it, 'zoom')));
      if (it.kind !== 'color') s.append(h('div', { class: 'row' }, UI.btn('Fill frame', () => { set(it, 'fill')(!it.fill); this.panel(); }, 'Crop to fill instead of showing bars', it.fill ? 'on' : '')),
        h('h4', {}, 'Colour grade'), ...Grade.panel(it.grade || (it.grade = {}), (g, rebuild) => { if (this._pf !== it.id + 'grade') { this.push(); this._pf = it.id + 'grade'; } it.grade = g; this.preview(); if (rebuild) this.panel(); }),
        h('div', { class: 'row' }, UI.btn('Copy grade to all clips', () => { this.push(); this.spec.clips.forEach((x) => { if (x !== it && x.kind !== 'color') x.grade = deep(it.grade || {}); }); this.preview(); Studio.toast('Grade copied to every clip'); }),
          UI.btn('Reset grade', () => { this.push(); it.grade = {}; this.preview(); this.panel(); })),
        h('h4', {}, 'Quick colour'), UI.range('Brightness', -0.5, 0.5, 0.01, it.brightness || 0, set(it, 'brightness')), UI.range('Contrast', 0.5, 2, 0.01, it.contrast ?? 1, set(it, 'contrast')), UI.range('Saturation', 0, 3, 0.01, it.saturation ?? 1, set(it, 'saturation')));
      if (f.i > 0) s.append(h('h4', {}, 'Transition from the previous clip'),
        UI.select('Style', (this.trOf(it) || {}).type || 'none', ['none', 'fade', 'dissolve', 'fadeblack', 'fadewhite', 'wipeleft', 'wiperight', 'wipeup', 'wipedown', 'slideleft', 'slideright', 'slideup', 'slidedown', 'circleopen', 'circleclose', 'radial', 'zoomin', 'pixelize', 'smoothleft', 'smoothright', 'diagtl'],
          (v) => { this.push(); it.transition = v === 'none' ? undefined : { type: v, duration: (this.trOf(it) || {}).duration || 0.8 }; this.drawTL(); this.preview(); this.panel(); }),
        this.trOf(it) ? UI.range('Length s', 0.2, 3, 0.1, this.trOf(it).duration ?? 0.8, (v) => { if (this._pf !== it.id + 'tr') { this.push(); this._pf = it.id + 'tr'; } it.transition = { ...this.trOf(it), duration: v }; this.drawTL(); }) : '');
      s.append(h('h4', {}, 'Fades'), UI.range('Fade in s', 0, 3, 0.1, it.fade_in || 0, set(it, 'fade_in')), UI.range('Fade out s', 0, 3, 0.1, it.fade_out || 0, set(it, 'fade_out')));
      if (it.src) s.append(h('div', { class: 'row' }, it.kind === 'image' ? UI.btn('Edit in Photo', () => Studio.open(it.src, 'photo')) : '', UI.btn('Move left', () => this.moveClip(f.i, -1)), UI.btn('Move right', () => this.moveClip(f.i, 1))));
    } else if (f.list === 'overlays') {
      s.append(h('h4', {}, it.text != null ? 'Title' : 'Picture overlay'));
      if (it.text != null) s.append(UI.text('Text', it.text, set(it, 'text', false), true), UI.select('Font', it.font || 'Segoe UI', FONTS, set(it, 'font', false)), UI.range('Size', 10, 400, 1, it.size || 72, set(it, 'size')),
        UI.color('Colour', it.color || '#ffffff', set(it, 'color', false)), h('div', { class: 'row' }, UI.btn('Bold', () => { set(it, 'bold')(it.bold === false); this.panel(); }, 'Bold', it.bold !== false ? 'on' : ''), UI.btn('Shadow', () => { set(it, 'shadow')(it.shadow === false); this.panel(); }, 'Shadow', it.shadow !== false ? 'on' : '')),
        h('div', { class: 'row' }, h('label', {}, 'Box'), h('input', { type: 'color', value: toHex(it.bg || '#000000'), oninput: (e) => { it.pad = it.pad || 20; set(it, 'bg', false)(e.target.value); } }), UI.btn('none', () => set(it, 'bg', false)(''))));
      else s.append(UI.range('Width px', 20, this.spec.width, 1, it.width || 400, set(it, 'width')));
      s.append(UI.select('Across', typeof it.x === 'number' ? 'custom' : it.x || 'center', ['left', 'center', 'right', 'custom'], (v) => set(it, 'x', false)(v === 'custom' ? 100 : v)),
        UI.select('Down', typeof it.y === 'number' ? 'custom' : it.y || 'center', ['top', 'center', 'lower-third', 'bottom', 'custom'], (v) => set(it, 'y', false)(v === 'custom' ? 100 : v)),
        typeof it.x === 'number' || typeof it.y === 'number' ? h('div', { class: 'grid2' }, typeof it.x === 'number' ? UI.num('X px', it.x, set(it, 'x')) : '', typeof it.y === 'number' ? UI.num('Y px', it.y, set(it, 'y')) : '') : '',
        h('div', { class: 'grid2' }, UI.num('Start s', it.start, set(it, 'start'), 0.1), UI.num('End s', it.end, set(it, 'end'), 0.1)),
        UI.range('Opacity', 0, 1, 0.01, it.opacity ?? 1, set(it, 'opacity')), UI.range('Fade s', 0, 2, 0.05, it.fade ?? 0.4, set(it, 'fade')));
    } else {
      s.append(h('h4', {}, 'Music / sound'), h('div', { class: 'hint' }, baseName(it.src)), h('div', { class: 'grid2' }, UI.num('Starts at s', it.start, set(it, 'start'), 0.1), UI.num('From s', it.in || 0, set(it, 'in'), 0.1), UI.num('To s', it.out ?? it.src_dur, set(it, 'out'), 0.1)),
        UI.range('Volume', 0, 2, 0.05, it.volume ?? 1, set(it, 'volume')), UI.range('Fade in s', 0, 5, 0.1, it.fade_in || 0, set(it, 'fade_in')), UI.range('Fade out s', 0, 8, 0.1, it.fade_out ?? 1.5, set(it, 'fade_out')),
        UI.btn('Fit to video length', () => { this.push(); it.start = 0; const v = this.starts().length ? this.total() : it.src_dur; it.out = Math.min(it.src_dur, (it.in || 0) + v); this.drawTL(); this.panel(); }), UI.btn('Open in Audio', () => Studio.open(it.src, 'audio')));
    }
  },
  moveClip(i, d) { const j = i + d; if (j < 0 || j >= this.spec.clips.length) return; this.push(); const a = this.spec.clips; [a[i], a[j]] = [a[j], a[i]]; this.refresh(); },
};
Studio.register('video', VE);
})();
