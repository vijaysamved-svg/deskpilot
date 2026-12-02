/* Audio editor: multitrack clips with waveforms, trims, fades, live playback (Web Audio), mixdown. */
'use strict';
(() => {
const COLORS = ['#36b585', '#5aa9ff', '#c98a3a', '#a868e0', '#ff5d6c'];
const A = {
  doc: null, sel: null, t: 0, pps: 40, playing: false, name: 'Untitled audio', undoS: [], redoS: [], peaks: {}, buffers: {},

  mount(el) {
    this.el = el;
    el.append(h('div', { class: 'bar' }, h('span', { class: 'title' }, 'Audio'), UI.btn('New', () => this.reset()),
      UI.btn('Open', async () => { const p = await Studio.pickFromShelf(['audio', 'dpaudio'], 'Open audio'); if (p) Studio.open(p, 'audio'); }),
      UI.btn('Save', () => this.save(), 'Save editable session (.dpaudio)'), UI.btn('Export mix', () => this.export(), 'Mix every track into one file', 'primary'), UI.sep(),
      UI.btn('＋ Audio file', async () => { const p = await Studio.pickFromShelf(['audio', 'video'], 'Add audio'); if (p) this.accept(p, 'audio'); }), UI.btn('＋ Track', () => { this.push(); this.addTrack(); this.draw(); }),
      UI.btn('Generate…', () => this.generate(), 'Music bed, pulse, whoosh, beep or noise'), this.recBtn = UI.btn('● Record', () => this.record(), 'Record from the microphone'), UI.sep(),
      UI.btn('✂ Split', () => this.split(), 'Split at the playhead (S)'), UI.btn('⧉', () => this.dup()), UI.btn('🗑', () => this.del()), UI.btn('↶', () => this.undo()), UI.btn('↷', () => this.redo()),
      h('div', { class: 'grow' }), h('span', { class: 'hint' }, 'Zoom'), h('input', { type: 'range', min: 8, max: 300, value: this.pps, oninput: (e) => { this.pps = +e.target.value; this.draw(); } })));
    this.tc = h('span', { class: 'timecode', style: { fontSize: '20px', color: 'var(--text)' } }); this.playBtn = UI.btn('▶ Play', () => this.toggle(), 'Play / pause (Space)', 'primary');
    this.body = h('div', { class: 'tl-body', style: { background: 'var(--bg)' } });
    this.side = h('div', { class: 'side' });
    el.append(h('div', { class: 'work' }, h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 } },
      h('div', { class: 'tl-head', style: { padding: '10px 14px', gap: '12px', background: 'var(--panel)' } }, UI.btn('⏮', () => this.seek(0)), this.playBtn, this.tc, this.meter = h('canvas', { width: 160, height: 14, style: { background: 'var(--panel-2)', borderRadius: '3px' } })), this.body), this.side));
    this.reset(true);
  },
  reset(silent) { if (!silent) this.push(); this.doc = { tracks: [] }; this.addTrack(); this.addTrack(); this.sel = null; this.t = 0; this.name = 'Untitled audio'; this.draw(); },
  addTrack(name) { const n = this.doc.tracks.length; const tr = { id: uid(), name: name || 'Track ' + (n + 1), vol: 1, mute: false, solo: false, clips: [] }; this.doc.tracks.push(tr); return tr; },
  push() { this.undoS.push(JSON.stringify(this.doc)); if (this.undoS.length > 80) this.undoS.shift(); this.redoS = []; },
  undo() { if (!this.undoS.length) return; this.redoS.push(JSON.stringify(this.doc)); this.doc = JSON.parse(this.undoS.pop()); this.sel = null; this.draw(); },
  redo() { if (!this.redoS.length) return; this.undoS.push(JSON.stringify(this.doc)); this.doc = JSON.parse(this.redoS.pop()); this.sel = null; this.draw(); },
  len(c) { return ((c.out ?? c.src_dur) - (c.in || 0)) / (c.speed || 1); },
  total() { let m = 0; for (const tr of this.doc.tracks) for (const c of tr.clips) m = Math.max(m, c.start + this.len(c)); return m; },
  find(id) { for (const tr of this.doc.tracks) { const i = tr.clips.findIndex((c) => c.id === id); if (i >= 0) return { tr, i, c: tr.clips[i] }; } return null; },
  async accept(path, kind, info) {
    if (!['audio', 'video'].includes(kind)) return Studio.toast('Audio takes sound files (or the sound of a video)');
    info = info && info.duration != null ? info : await Studio.api('probe', path);
    if (!info.audio) return Studio.toast('That file has no sound');
    this.push();
    let tr = this.sel && this.find(this.sel) ? this.find(this.sel).tr : this.doc.tracks.find((t) => !t.clips.length) || this.addTrack();
    const c = { id: uid(), src: path, start: +this.t.toFixed(2), in: 0, out: info.duration, src_dur: info.duration, volume: 1, fade_in: 0, fade_out: 0, speed: 1 };
    const free = (t) => !t.clips.some((x) => c.start < x.start + this.len(x) && c.start + this.len(c) > x.start);
    if (!free(tr)) tr = this.doc.tracks.find(free) || this.addTrack();
    tr.clips.push(c); this.sel = c.id; this.draw();
  },
  async open(path, info) {
    if (info.kind === 'dpaudio' || extOf(path) === 'dpaudio') { this.doc = info.data; this.name = stem(path); }
    else { this.doc = { tracks: [] }; this.addTrack(baseName(path)); this.t = 0; this.name = stem(path) + ' edit'; this.sel = null; await this.accept(path, 'audio', info); this.undoS = []; }
    this.draw();
  },

  // ------------------------------------------------------------ editing
  split() {
    const hit = this.sel && this.find(this.sel); const c = hit && hit.c;
    const target = c && this.t > c.start && this.t < c.start + this.len(c) ? hit : this.doc.tracks.map((tr) => ({ tr, c: tr.clips.find((x) => this.t > x.start && this.t < x.start + this.len(x)) })).find((x) => x.c);
    if (!target) return Studio.toast('Put the playhead over a clip');
    this.push(); const k = target.c, b = deep(k); b.id = uid(); const cut = (k.in || 0) + (this.t - k.start) * (k.speed || 1);
    k.out = cut; k.fade_out = 0; b.in = cut; b.start = +this.t.toFixed(3); b.fade_in = 0; target.tr.clips.push(b); this.sel = b.id; this.draw();
  },
  dup() { const f = this.sel && this.find(this.sel); if (!f) return; this.push(); const c = deep(f.c); c.id = uid(); c.start = +(f.c.start + this.len(f.c)).toFixed(2); f.tr.clips.push(c); this.sel = c.id; this.draw(); },
  del() { const f = this.sel && this.find(this.sel); if (!f) return; this.push(); f.tr.clips.splice(f.i, 1); this.sel = null; this.draw(); },
  key(e) { if (e.key === ' ') { e.preventDefault(); this.toggle(); } else if (e.key === 'Delete' || e.key === 'Backspace') this.del(); else if (e.key.toLowerCase() === 's') this.split(); else if (e.key === 'Home') this.seek(0); },
  async generate() {
    const v = await Studio.ask('Generate sound', [{ key: 'kind', label: 'Sound', value: 'pad', options: [{ value: 'pad', label: 'Soft music bed (chord)' }, { value: 'pulse', label: 'Low pulse' }, { value: 'whoosh', label: 'Whoosh' }, { value: 'beep', label: 'Beep' }, { value: 'noise', label: 'Room tone (brown noise)' }] },
      { key: 'secs', label: 'Length (seconds)', type: 'number', value: 10 }]);
    if (!v) return; const r = await Studio.run('Generating', () => Studio.api('tone', `${v.kind}-${Date.now() % 100000}.wav`, v.secs, v.kind)); Studio.refreshShelf(true); this.accept(r.path, 'audio');
  },
  async record() {
    if (this.rec) { this.rec.stop(); return; }
    let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { return Studio.toast('Microphone not available: ' + e.message, true); }
    const chunks = []; const rec = this.rec = new MediaRecorder(stream); rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => { stream.getTracks().forEach((t) => t.stop()); this.rec = null; this.recBtn.textContent = '● Record'; this.recBtn.classList.remove('on');
      const url = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(new Blob(chunks, { type: rec.mimeType })); });
      const res = await Studio.run('Saving recording', () => Studio.api('save_data', url, `recording-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.webm`)); Studio.refreshShelf(true); this.accept(res.path, 'audio'); };
    rec.start(); this.recBtn.textContent = '■ Stop'; this.recBtn.classList.add('on'); Studio.toast('Recording… press Stop when done');
  },

  // ------------------------------------------------------------ drawing
  async wave(path) { if (!this.peaks[path]) this.peaks[path] = Studio.api('waveform', path, 3000).catch(() => ({ peaks: [], duration: 1 })); return this.peaks[path]; },
  draw() {
    const body = this.body; const sl = body.scrollLeft, st = body.scrollTop; body.innerHTML = '';
    const total = Math.max(20, this.total() + 8), W = total * this.pps;
    const inner = h('div', { class: 'tl-inner', style: { width: W + 200 + 'px' } });
    const ruler = h('div', { class: 'ruler', style: { marginLeft: '150px' }, onpointerdown: (e) => { const r = ruler.getBoundingClientRect(); this.seek((e.clientX - r.left) / this.pps); } });
    const step = this.pps > 120 ? 1 : this.pps > 40 ? 2 : this.pps > 15 ? 5 : 15;
    for (let s = 0; s < total; s += step) ruler.append(h('span', { style: { left: s * this.pps + 'px' } }, fmtTime(s).slice(0, 5)));
    inner.append(ruler);
    this.doc.tracks.forEach((tr, ti) => {
      const lane = h('div', { class: 'track-lane', onpointerdown: (e) => { if (e.target === lane) { const r = lane.getBoundingClientRect(); this.seek((e.clientX - r.left) / this.pps); this.sel = null; this.draw(); } } });
      const head = h('div', { class: 'track-name', style: { width: '150px', flexDirection: 'column', alignItems: 'stretch', gap: '3px', padding: '4px 6px' } },
        h('input', { value: tr.name, style: { fontSize: '11px' }, onchange: (e) => { tr.name = e.target.value; }, 'aria-label': 'Track name' }),
        h('div', { class: 'row', style: { gap: '2px' } }, h('button', { class: tr.mute ? 'on' : '', title: 'Mute', onclick: () => { tr.mute = !tr.mute; this.draw(); this.restart(); } }, 'M'),
          h('button', { class: tr.solo ? 'on' : '', title: 'Solo', onclick: () => { tr.solo = !tr.solo; this.draw(); this.restart(); } }, 'S'),
          h('input', { type: 'range', min: 0, max: 1.5, step: 0.05, value: tr.vol, title: 'Track volume', style: { width: '60px' }, oninput: (e) => { tr.vol = +e.target.value; } }),
          h('button', { title: 'Delete track', onclick: () => { if (this.doc.tracks.length > 1) { this.push(); this.doc.tracks.splice(ti, 1); this.draw(); } } }, '✕')));
      for (const c of tr.clips) lane.append(this.clipEl(c, tr, ti));
      inner.append(h('div', { class: 'track', style: { height: '84px' } }, head, lane));
    });
    this.ph = h('div', { class: 'playhead', style: { left: 150 + this.t * this.pps + 'px' } }); inner.append(this.ph);
    body.append(inner); body.scrollLeft = sl; body.scrollTop = st;
    this.tc.textContent = `${fmtTime(this.t)} / ${fmtTime(this.total())}`; this.panel();
  },
  clipEl(c, tr, ti) {
    const len = this.len(c), w = Math.max(8, len * this.pps - 2);
    const cv = h('canvas', { width: Math.min(8000, Math.round(w)), height: 60, style: { position: 'absolute', left: 0, top: '14px', width: w + 'px', height: '60px', pointerEvents: 'none' } });
    const b = h('div', { class: 'block audio' + (this.sel === c.id ? ' on' : ''), style: { left: c.start * this.pps + 'px', width: w + 'px', background: COLORS[ti % COLORS.length] + '44', borderColor: COLORS[ti % COLORS.length] }, title: baseName(c.src) },
      h('span', {}, baseName(c.src) + (c.reverse ? ' (reversed)' : '')), cv, h('div', { class: 'h l' }), h('div', { class: 'h r' }));
    this.wave(c.src).then((wv) => {
      const x = cv.getContext('2d'), pk = wv.peaks, per = pk.length / Math.max(0.001, wv.duration); x.fillStyle = COLORS[ti % COLORS.length];
      const n = cv.width, a = (c.in || 0) * per, z = (c.out ?? c.src_dur) * per;
      for (let i = 0; i < n; i++) { let p = pk[Math.floor(c.reverse ? z - (i / n) * (z - a) : a + (i / n) * (z - a))] || 0;
        const tt = (i / n) * len; if (c.fade_in && tt < c.fade_in) p *= tt / c.fade_in; if (c.fade_out && tt > len - c.fade_out) p *= (len - tt) / c.fade_out; p *= Math.min(1.5, c.volume ?? 1);
        x.fillRect(i, 30 - p * 28, 1, Math.max(1, p * 56)); }
    });
    b.onpointerdown = (e) => {
      e.stopPropagation(); this.sel = c.id; $$('.block.on', this.body).forEach((x) => x.classList.remove('on')); b.classList.add('on'); this.panel();
      const edge = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : null, x0 = e.clientX, y0 = e.clientY, o = deep(c); let pushed = false; b.setPointerCapture(e.pointerId);
      b.onpointermove = (ev) => { const dt = (ev.clientX - x0) / this.pps; if (Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 6) return; if (!pushed) { this.push(); pushed = true; }
        const sp = c.speed || 1;
        if (edge === 'l') { const d = clamp(dt * sp, -(o.in || 0), (o.out ?? o.src_dur) - (o.in || 0) - 0.1); c.in = +((o.in || 0) + d).toFixed(3); c.start = +(o.start + d / sp).toFixed(3); }
        else if (edge === 'r') c.out = clamp(+((o.out ?? o.src_dur) + dt * sp).toFixed(3), (o.in || 0) + 0.1, o.src_dur);
        else { c.start = Math.max(0, +(o.start + dt).toFixed(3)); b.style.transform = `translateY(${ev.clientY - y0}px)`; b.style.left = c.start * this.pps + 'px'; return; }
        b.style.left = c.start * this.pps + 'px'; b.style.width = Math.max(8, this.len(c) * this.pps - 2) + 'px'; };
      b.onpointerup = (ev) => { b.onpointermove = null; const dy = Math.round((ev.clientY - y0) / 84);
        if (!edge && dy) { const to = clamp(ti + dy, 0, this.doc.tracks.length - 1); if (to !== ti) { tr.clips.splice(tr.clips.indexOf(c), 1); this.doc.tracks[to].clips.push(c); } }
        if (!pushed) { const r = this.body.getBoundingClientRect(); this.seek((ev.clientX - r.left + this.body.scrollLeft - 150) / this.pps); }
        this.draw(); };
    };
    return b;
  },
  panel() {
    const s = this.side; s.innerHTML = ''; const f = this.sel && this.find(this.sel);
    if (!f) { s.append(h('h4', {}, 'Session'), h('div', { class: 'hint' }, `${this.doc.tracks.length} tracks · ${fmtTime(this.total())}`), h('div', { class: 'hint' }, 'Drag sound files from the shelf onto a track. Drag clips to move them (up and down changes track), drag their edges to trim. The mix is loudness-matched on export.')); return; }
    const c = f.c, set = (k, num = true) => (v) => { if (this._pf !== c.id + k) { this.push(); this._pf = c.id + k; } c[k] = num ? Number(v) : v; this.draw(); };
    s.append(h('h4', {}, 'Clip'), h('div', { class: 'hint' }, baseName(c.src)), h('div', { class: 'grid2' }, UI.num('Starts at s', c.start, set('start'), 0.01), UI.num('Length s', this.len(c), (v) => set('out')((c.in || 0) + v * (c.speed || 1)), 0.01),
      UI.num('From s', c.in || 0, set('in'), 0.01), UI.num('To s', c.out ?? c.src_dur, set('out'), 0.01)),
      UI.range('Volume', 0, 2, 0.05, c.volume ?? 1, set('volume')), UI.range('Fade in s', 0, 10, 0.1, c.fade_in || 0, set('fade_in')), UI.range('Fade out s', 0, 10, 0.1, c.fade_out || 0, set('fade_out')),
      UI.select('Speed', c.speed || 1, [0.5, 0.75, 1, 1.25, 1.5, 2], set('speed')),
      h('h4', {}, 'Effects'), ...this.fxControls(c), h('div', { class: 'row' }, UI.btn('Reverse', () => set('reverse', false)(!c.reverse), 'Play backwards', c.reverse ? 'on' : ''), UI.btn('Add to Video', () => Studio.sendTo(c.src, 'video'))));
  },

  fxControls(c) {
    const fx = c.fx || {};
    const set = (k) => (v) => { if (this._pf !== c.id + 'fx' + k) { this.push(); this._pf = c.id + 'fx' + k; } c.fx = { ...(c.fx || {}), [k]: v }; if (!v) delete c.fx[k]; if (!Object.keys(c.fx).length) delete c.fx; this.restart(); };
    const PRE = { 'Voice clean-up': { denoise: true, lowcut: 90, eq_mid: 2, eq_high: 3, compress: 0.5 }, 'Podcast': { lowcut: 80, eq_low: 2, eq_high: 2, compress: 0.6 },
      'Warm music': { eq_low: 4, eq_high: -2 }, 'Big room': { reverb: 0.7 }, 'Phone call': { lowcut: 400, eq_low: -12, eq_high: -12, eq_mid: 6 }, 'Chipmunk': { pitch: 7 }, 'Deep voice': { pitch: -5 } };
    return [UI.select('Preset', '', [{ value: '', label: 'Choose…' }, ...Object.keys(PRE), { value: 'none', label: 'No effects' }], (v) => { if (!v) return; this.push(); if (v === 'none') delete c.fx; else c.fx = { ...PRE[v] }; this.draw(); this.restart(); }),
      UI.range('Bass dB', -12, 12, 0.5, fx.eq_low || 0, set('eq_low')), UI.range('Mids dB', -12, 12, 0.5, fx.eq_mid || 0, set('eq_mid')), UI.range('Treble dB', -12, 12, 0.5, fx.eq_high || 0, set('eq_high')),
      UI.range('Compressor', 0, 1, 0.05, fx.compress || 0, set('compress')), UI.range('Reverb', 0, 1, 0.05, fx.reverb || 0, set('reverb')),
      UI.range('Low cut Hz', 0, 500, 10, fx.lowcut || 0, set('lowcut')), UI.range('Pitch semitones', -12, 12, 1, fx.pitch || 0, set('pitch')), UI.range('Gain dB', -12, 12, 0.5, fx.gain || 0, set('gain')),
      h('div', { class: 'row' }, UI.btn(fx.denoise ? 'Noise reduction: on' : 'Noise reduction: off', () => { set('denoise')(!fx.denoise); this.panel(); }, 'Removes hiss and hum on export', fx.denoise ? 'on' : '')),
      h('div', { class: 'hint' }, 'You hear EQ, compressor, reverb and pitch while playing. Noise reduction is applied on export.')];
  },
  // ------------------------------------------------------------ playback
  async buffer(path) {
    if (!this.buffers[path]) this.buffers[path] = (async () => { const ab = await (await fetch(Studio.url(path))).arrayBuffer(); return this.ctx.decodeAudioData(ab); })().catch(() => null);
    return this.buffers[path];
  },
  fxNodes(fx) {   // live preview of the effects rack (the export uses the same settings in FFmpeg)
    const x = this.ctx, first = x.createGain(); let last = first;
    const add = (n) => { last.connect(n); last = n; return n; };
    if (!fx) return [first, last];
    if (fx.lowcut) { const f = add(x.createBiquadFilter()); f.type = 'highpass'; f.frequency.value = fx.lowcut; }
    for (const [k, freq, type] of [['eq_low', 120, 'lowshelf'], ['eq_mid', 1000, 'peaking'], ['eq_high', 8000, 'highshelf']])
      if (fx[k]) { const f = add(x.createBiquadFilter()); f.type = type; f.frequency.value = freq; f.gain.value = fx[k]; if (type === 'peaking') f.Q.value = 1; }
    if (fx.compress) { const c = add(x.createDynamicsCompressor()); c.threshold.value = -10 - 20 * fx.compress; c.ratio.value = 2 + 6 * fx.compress; c.attack.value = 0.005; c.release.value = 0.15;
      const mk = add(x.createGain()); mk.gain.value = 1 + 3 * fx.compress; }
    if (fx.gain) { const gn = add(x.createGain()); gn.gain.value = 10 ** (fx.gain / 20); }
    if (fx.reverb) {   // dry + feedback echo network
      const out = x.createGain(), d = x.createDelay(1), fb = x.createGain(), wet = x.createGain();
      d.delayTime.value = 0.04 + 0.06 * fx.reverb; fb.gain.value = 0.25 + 0.35 * fx.reverb; wet.gain.value = 0.5 * fx.reverb;
      last.connect(out); last.connect(d); d.connect(fb); fb.connect(d); d.connect(wet); wet.connect(out); last = out;
    }
    return [first, last];
  },
  toggle() { this.playing ? this.stop() : this.play(); },
  async play() {
    this.ctx = this.ctx || new AudioContext(); if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.t >= this.total()) this.t = 0;
    const solo = this.doc.tracks.some((t) => t.solo); this.sources = [];
    const master = this.ctx.createGain(); this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 512; master.connect(this.analyser); this.analyser.connect(this.ctx.destination);
    const t0 = this.ctx.currentTime + 0.08, from = this.t;
    for (const tr of this.doc.tracks) {
      if (tr.mute || (solo && !tr.solo)) continue;
      for (const c of tr.clips) {
        const len = this.len(c), end = c.start + len; if (end <= from) continue;
        let buf = await this.buffer(c.src); if (!buf) continue;
        if (c.reverse) { const r = this.ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate); for (let ch = 0; ch < buf.numberOfChannels; ch++) r.getChannelData(ch).set(Array.prototype.reverse.call(buf.getChannelData(ch).slice())); buf = r; }
        const src = this.ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = c.speed || 1;
        const g = this.ctx.createGain(); const [fin, fout] = this.fxNodes(c.fx); src.connect(fin); fout.connect(g); g.connect(master);
        if (c.fx && c.fx.pitch) src.detune.value = c.fx.pitch * 100;
        const skip = Math.max(0, from - c.start), when = t0 + Math.max(0, c.start - from), vol = (c.volume ?? 1) * tr.vol;
        const offset = c.reverse ? c.src_dur - (c.out ?? c.src_dur) + skip * (c.speed || 1) : (c.in || 0) + skip * (c.speed || 1);
        g.gain.setValueAtTime(c.fade_in && skip < c.fade_in ? vol * skip / c.fade_in : vol, when);
        if (c.fade_in && skip < c.fade_in) g.gain.linearRampToValueAtTime(vol, when + c.fade_in - skip);
        if (c.fade_out) { const fs = when + Math.max(0, len - skip - c.fade_out); g.gain.setValueAtTime(vol, fs); g.gain.linearRampToValueAtTime(0.0001, when + len - skip); }
        src.start(when, offset, (len - skip) * (c.speed || 1)); this.sources.push(src);
      }
    }
    this.playing = true; this.playBtn.textContent = '❚❚ Pause';
    const data = new Uint8Array(256);
    const tick = () => { if (!this.playing) return; this.t = from + (this.ctx.currentTime - t0); if (this.t >= this.total() + 0.1) { this.stop(); return; }
      this.ph.style.left = 150 + Math.max(0, this.t) * this.pps + 'px'; this.tc.textContent = `${fmtTime(Math.max(0, this.t))} / ${fmtTime(this.total())}`;
      this.analyser.getByteTimeDomainData(data); let pk = 0; for (const v of data) pk = Math.max(pk, Math.abs(v - 128) / 128);
      const m = this.meter.getContext('2d'); m.clearRect(0, 0, 160, 14); m.fillStyle = pk > 0.9 ? '#ff5d6c' : pk > 0.6 ? '#f2c14e' : '#3ccf91'; m.fillRect(0, 2, 160 * pk, 10);
      requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  },
  stop() { this.playing = false; (this.sources || []).forEach((s) => { try { s.stop(); } catch (e) { /* done */ } }); this.sources = []; if (this.playBtn) this.playBtn.textContent = '▶ Play'; },
  restart() { if (this.playing) { this.stop(); this.play(); } },
  seek(t) { const was = this.playing; this.stop(); this.t = Math.max(0, t); if (this.ph) this.ph.style.left = 150 + this.t * this.pps + 'px'; this.tc.textContent = `${fmtTime(this.t)} / ${fmtTime(this.total())}`; if (was) this.play(); },
  resize() {},

  // ------------------------------------------------------------ files
  spec() {
    const solo = this.doc.tracks.some((t) => t.solo), clips = [];
    for (const tr of this.doc.tracks) { if (tr.mute || (solo && !tr.solo)) continue; for (const c of tr.clips) clips.push({ src: c.src, start: c.start, in: c.in, out: c.out, volume: +((c.volume ?? 1) * tr.vol).toFixed(3), fade_in: c.fade_in, fade_out: c.fade_out, speed: c.speed, reverse: c.reverse, fx: c.fx }); }
    return { clips };
  },
  save() { return Studio.saveAs(this.name + '.dpaudio', (n) => Studio.api('save_json', this.doc, n.replace(/\.[^.]*$/, '') + '.dpaudio')); },
  async export() {
    const s = this.spec(); if (!s.clips.length) return Studio.toast('Nothing to mix yet');
    const v = await Studio.ask('Export mix', [{ key: 'name', label: 'File name', value: this.name }, { key: 'fmt', label: 'Format', value: 'mp3', options: ['mp3', 'wav', 'm4a'] }, { key: 'norm', label: 'Loudness', value: '1', options: [{ value: '1', label: 'Match streaming loudness' }, { value: '0', label: 'Keep as is' }] }]);
    if (!v) return; const r = await Studio.run('Mixing', () => Studio.api('render_audio', { ...s, normalize: v.norm === '1' }, v.name.replace(/\.[^.]+$/, '') + '.' + v.fmt));
    Studio.refreshShelf(true); Studio.toast(`Exported ${baseName(r.path)} (${r.duration}s)`); return r;
  },
};
Studio.register('audio', A);
})();
