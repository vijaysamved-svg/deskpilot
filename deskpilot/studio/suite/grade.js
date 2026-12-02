/* Colour grading shared by the Video and Photo editors. Same maths as engine.grade_lut, so preview = export. */
'use strict';
const Grade = (() => {
  const LOOKS = {
    'Teal & orange': { temperature: 0.15, lift: { h: 200, a: 0.6 }, gain: { h: 30, a: 0.5 }, saturation: 1.15, contrast: 0.15 },
    'Warm film': { temperature: 0.35, gamma: { m: 0.1 }, lift: { m: 0.25 }, saturation: 0.9, contrast: -0.05 },
    'Cool night': { temperature: -0.45, exposure: -0.3, gain: { h: 220, a: 0.4 }, saturation: 0.85 },
    'Bleach bypass': { saturation: 0.45, contrast: 0.35 },
    'Vintage': { lift: { m: 0.5, h: 40, a: 0.3 }, saturation: 0.7, contrast: -0.15, temperature: 0.2 },
    'Noir': { saturation: 0, contrast: 0.4 },
    'Vivid': { saturation: 1.4, contrast: 0.15 },
  };
  const wheel = (w, ch) => (w ? (w.m || 0) + (w.a || 0) * Math.cos(((w.h || 0) - ch * 120) * Math.PI / 180) : 0);
  const full = (g) => { g = { ...(g || {}) }; if (LOOKS[g.look]) { const { look, ...rest } = g; g = { ...LOOKS[look], ...rest, look }; } return g; };
  function lut(g) {
    g = full(g);
    const ex = 2 ** (g.exposure || 0), T = g.temperature || 0, tint = g.tint || 0, con = 1 + 0.5 * (g.contrast || 0);
    const mult = [1 + 0.2 * T, 1 - 0.15 * tint, 1 - 0.2 * T];
    return [0, 1, 2].map((ch) => {
      const lift = 0.15 * wheel(g.lift, ch), gain = (1 + 0.5 * wheel(g.gain, ch)) * mult[ch], gam = 2 ** (0.8 * wheel(g.gamma, ch));
      const row = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        let x = (i / 255) * ex; x = lift + x * (1 - lift); x = Math.min(1, Math.max(0, x * gain)) ** (1 / gam); x = 0.5 + (x - 0.5) * con;
        row[i] = Math.min(1, Math.max(0, x));
      }
      return row;
    });
  }
  const neutral = (g) => { g = full(g); return !['exposure', 'temperature', 'tint', 'contrast'].some((k) => g[k]) && (g.saturation ?? 1) === 1 && !['lift', 'gamma', 'gain'].some((w) => [0, 1, 2].some((c) => wheel(g[w], c))); };
  // live preview for <video>/<img>: an SVG filter with the same tables
  let host;
  function cssFilter(g, id) {
    if (!g || neutral(g)) return '';
    if (!host) { host = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); host.setAttribute('width', '0'); host.setAttribute('height', '0'); host.style.position = 'absolute'; document.body.append(host); }
    const fid = 'grade-' + id, key = JSON.stringify(full(g));
    let f = host.querySelector('#' + fid);
    if (!f || f.dataset.key !== key) {
      if (f) f.remove();
      const t = lut(g), table = (r) => Array.from(r, (v) => v.toFixed(4)).join(' ');
      host.insertAdjacentHTML('beforeend', `<filter id="${fid}" data-key='${key.replace(/'/g, '&#39;')}' color-interpolation-filters="sRGB"><feComponentTransfer>` +
        `<feFuncR type="table" tableValues="${table(t[0])}"/><feFuncG type="table" tableValues="${table(t[1])}"/><feFuncB type="table" tableValues="${table(t[2])}"/></feComponentTransfer>` +
        `<feColorMatrix type="saturate" values="${(full(g).saturation ?? 1).toFixed(3)}"/></filter>`);
    }
    return `url(#${fid})`;
  }
  function applyToCanvas(canvas, g) {
    const t = lut(g).map((r) => Uint8ClampedArray.from(r, (v) => Math.round(v * 255))), sat = full(g).saturation ?? 1;
    const x = canvas.getContext('2d'), im = x.getImageData(0, 0, canvas.width, canvas.height), d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      let r = t[0][d[i]], gg = t[1][d[i + 1]], b = t[2][d[i + 2]];
      if (sat !== 1) { const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b; r = l + (r - l) * sat; gg = l + (gg - l) * sat; b = l + (b - l) * sat; }
      d[i] = r; d[i + 1] = gg; d[i + 2] = b;
    }
    x.putImageData(im, 0, 0);
  }
  // the controls: look, exposure, contrast, saturation, temperature, tint and three colour wheels
  function panel(g, onChange) {
    g = g || {};
    const set = (k) => (v) => { g[k] = v; onChange(g); };
    const wheelCtl = (name, label) => {
      const w = (g[name] = g[name] || {});
      const dot = h('div', { style: { width: '54px', height: '54px', borderRadius: '50%', position: 'relative', cursor: 'crosshair', flex: 'none',
        background: 'radial-gradient(circle, #888 0, transparent 70%), conic-gradient(from 90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }, title: 'Drag to push ' + label.toLowerCase() + ' towards a colour' });
      const knob = h('div', { style: { position: 'absolute', width: '9px', height: '9px', marginLeft: '-5px', marginTop: '-5px', borderRadius: '50%', background: '#fff', border: '1px solid #000', pointerEvents: 'none' } });
      const place = () => { const r = (w.a || 0) * 27, a = (-(w.h || 0) + 0) * Math.PI / 180; knob.style.left = 27 + r * Math.cos(a) + 'px'; knob.style.top = 27 + r * Math.sin(a) + 'px'; };
      dot.append(knob); place();
      dot.onpointerdown = (e) => { dot.setPointerCapture(e.pointerId); const mv = (ev) => { const b = dot.getBoundingClientRect(), dx = ev.clientX - b.left - 27, dy = ev.clientY - b.top - 27;
        w.a = Math.min(1, Math.hypot(dx, dy) / 27); w.h = (Math.round(-Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360; place(); onChange(g); }; mv(e); dot.onpointermove = mv; dot.onpointerup = () => (dot.onpointermove = null); };
      dot.ondblclick = () => { w.a = 0; place(); onChange(g); };
      return h('div', { class: 'row', style: { alignItems: 'center' } }, dot, h('div', { style: { flex: 1 } }, h('label', {}, label), UI.range('Level', -1, 1, 0.01, w.m || 0, (v) => { w.m = v; onChange(g); })));
    };
    return [UI.select('Look', g.look || '', [{ value: '', label: 'None' }, ...Object.keys(LOOKS)], (v) => { if (v) g.look = v; else delete g.look; onChange(g, true); }),
      UI.range('Exposure', -2, 2, 0.05, g.exposure || 0, set('exposure')), UI.range('Contrast', -1, 1, 0.01, g.contrast || 0, set('contrast')),
      UI.range('Saturation', 0, 2, 0.01, g.saturation ?? 1, set('saturation')), UI.range('Temperature', -1, 1, 0.01, g.temperature || 0, set('temperature')),
      UI.range('Tint', -1, 1, 0.01, g.tint || 0, set('tint')), wheelCtl('lift', 'Shadows (lift)'), wheelCtl('gamma', 'Midtones (gamma)'), wheelCtl('gain', 'Highlights (gain)'),
      h('div', { class: 'hint' }, 'Drag in a wheel to tint that range; double-click a wheel to reset it. The look is a starting point: sliders adjust on top of it.')];
  }
  return { LOOKS, lut, full, neutral, cssFilter, applyToCanvas, panel };
})();
