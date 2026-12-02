/* A small 3D engine for the Studio: matrix maths, mesh builders and a WebGL2 renderer (no outside libraries). */
'use strict';
const G3 = (() => {
  // ------------------------------------------------------------ maths (column-major 4x4, like WebGL)
  const M = {
    ident: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
    persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f); return o; },
    lookAt(e, c, u) {
      let z = norm(sub(e, c)), x = norm(cross(u, z)), y = cross(z, x);
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
    },
    trs(p, r, s) {   // translate * rotY * rotX * rotZ * scale (degrees)
      const [ax, ay, az] = r.map((d) => (d * Math.PI) / 180), cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
      const R = [cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz, -cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz, sy * cx, -sx, cy * cx];
      return new Float32Array([R[0] * s[0], R[1] * s[0], R[2] * s[0], 0, R[3] * s[1], R[4] * s[1], R[5] * s[1], 0, R[6] * s[2], R[7] * s[2], R[8] * s[2], 0, p[0], p[1], p[2], 1]);
    },
    inv(m) {
      const o = new Float32Array(16), [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
      const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
      const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
      let d = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06; if (!d) return M.ident(); d = 1 / d;
      o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * d; o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * d; o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * d; o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * d;
      o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * d; o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * d; o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * d; o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * d;
      o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * d; o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * d; o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * d; o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * d;
      o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * d; o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * d; o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * d; o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * d;
      return o;
    },
    normal(m) { const i = M.inv(m); return new Float32Array([i[0], i[4], i[8], i[1], i[5], i[9], i[2], i[6], i[10]]); },   // inverse-transpose 3x3
    apply(m, v, w = 1) { return [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * w); },
  };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // ------------------------------------------------------------ mesh builders: {pos, nrm, idx} (y is up, sizes about 1 unit)
  function mesh() { return { p: [], n: [], i: [] }; }
  function pack(m) { return { pos: new Float32Array(m.p), nrm: new Float32Array(m.n), idx: new Uint32Array(m.i) }; }
  function quad(m, a, b, c, d, nn) { const k = m.p.length / 3; for (const v of [a, b, c, d]) { m.p.push(...v); m.n.push(...nn); } m.i.push(k, k + 1, k + 2, k, k + 2, k + 3); }
  function box(w = 1, h = 1, d = 1) {
    const m = mesh(), x = w / 2, y = h / 2, z = d / 2;
    quad(m, [x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z], [1, 0, 0]); quad(m, [-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z], [-1, 0, 0]);
    quad(m, [-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z], [0, 1, 0]); quad(m, [-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], [0, -1, 0]);
    quad(m, [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], [0, 0, 1]); quad(m, [x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], [0, 0, -1]);
    return pack(m);
  }
  function grid(nu, nv, fn) {   // a parametric surface (smooth normals from neighbours)
    const m = mesh();
    for (let v = 0; v <= nv; v++) for (let u = 0; u <= nu; u++) { const [p, n] = fn(u / nu, v / nv); m.p.push(...p); m.n.push(...n); }
    for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) { const a = v * (nu + 1) + u, b = a + 1, c = a + nu + 1, d = c + 1; m.i.push(a, c, b, b, c, d); }
    return m;
  }
  const sphere = (r = 0.5, seg = 40) => pack(grid(seg, seg / 2, (u, v) => { const th = u * 2 * Math.PI, ph = v * Math.PI, n = [Math.sin(ph) * Math.sin(th), Math.cos(ph), Math.sin(ph) * Math.cos(th)]; return [scale(n, r), n]; }));
  const torus = (R = 0.4, r = 0.15, seg = 48) => pack(grid(seg, seg / 2, (u, v) => { const a = -u * 2 * Math.PI, b = v * 2 * Math.PI, c = [Math.sin(a) * R, 0, Math.cos(a) * R], n = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)]; return [add(c, scale(n, r)), n]; }));
  function disc(m, r, y, up, seg) { const k = m.p.length / 3; m.p.push(0, y, 0); m.n.push(0, up, 0); for (let s = 0; s <= seg; s++) { const a = (s / seg) * 2 * Math.PI; m.p.push(Math.sin(a) * r, y, Math.cos(a) * r); m.n.push(0, up, 0); }
    for (let s = 0; s < seg; s++) up > 0 ? m.i.push(k, k + 1 + s, k + 2 + s) : m.i.push(k, k + 2 + s, k + 1 + s); }
  function cylinder(rTop = 0.5, rBot = 0.5, h = 1, seg = 40) {
    const slope = (rBot - rTop) / h;
    const m = grid(seg, 1, (u, v) => { const a = u * 2 * Math.PI, r = rTop + (rBot - rTop) * v, n = norm([Math.sin(a), slope, Math.cos(a)]); return [[Math.sin(a) * r, h / 2 - v * h, Math.cos(a) * r], n]; });
    if (rTop > 0) disc(m, rTop, h / 2, 1, seg); if (rBot > 0) disc(m, rBot, -h / 2, -1, seg);
    return pack(m);
  }
  function plane(w = 2, d = 2) { const m = mesh(); quad(m, [-w / 2, 0, d / 2], [w / 2, 0, d / 2], [w / 2, 0, -d / 2], [-w / 2, 0, -d / 2], [0, 1, 0]); return pack(m); }
  function lathe(profile, seg = 48) {   // profile: [[radius, height], ...] bottom to top
    const pr = profile.length - 1;
    const m = grid(seg, pr, (u, v) => {
      const k = Math.min(pr - 1, Math.floor(v * pr)), t = v * pr - k, [r0, y0] = profile[k], [r1, y1] = profile[k + 1], r = r0 + (r1 - r0) * t, y = y0 + (y1 - y0) * t, a = -u * 2 * Math.PI;
      const tn = norm([y1 - y0, -(r1 - r0), 0]);   // outward normal in the profile plane
      return [[Math.sin(a) * r, y, Math.cos(a) * r], norm([Math.sin(a) * tn[0], tn[1], Math.cos(a) * tn[0]])];
    });
    return pack(m);
  }
  function earcut(pts) {   // ear clipping for one simple polygon (counter-clockwise), returns triangle indices
    const area = pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
    const V = pts.map((_, i) => i); if (area < 0) V.reverse();
    const tri = [], inside = (p, a, b, c) => { const s = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]); return s(a, b, p) >= 0 && s(b, c, p) >= 0 && s(c, a, p) >= 0; };
    let guard = 0;
    while (V.length > 3 && guard++ < 10000) {
      let cut = false;
      for (let i = 0; i < V.length; i++) {
        const ia = V[(i + V.length - 1) % V.length], ib = V[i], ic = V[(i + 1) % V.length], a = pts[ia], b = pts[ib], c = pts[ic];
        if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 1e-12) continue;           // reflex corner
        if (V.some((j) => j !== ia && j !== ib && j !== ic && inside(pts[j], a, b, c))) continue;
        tri.push(ia, ib, ic); V.splice(i, 1); cut = true; break;
      }
      if (!cut) break;
    }
    if (V.length === 3) tri.push(V[0], V[1], V[2]);
    return { tri, ccw: area >= 0 };
  }
  function extrude(pts, depth = 0.3, bevel = 0) {   // 2D outline (x right, y up) -> solid along z
    const m = mesh(), z = depth / 2, { tri, ccw } = earcut(pts);
    for (const [zz, nz] of [[z, 1], [-z, -1]]) {
      const k = m.p.length / 3; for (const [x, y] of pts) { m.p.push(x, y, zz); m.n.push(0, 0, nz); }
      for (let t = 0; t < tri.length; t += 3) nz > 0 ? m.i.push(k + tri[t], k + tri[t + 1], k + tri[t + 2]) : m.i.push(k + tri[t], k + tri[t + 2], k + tri[t + 1]);
    }
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], e = [b[0] - a[0], b[1] - a[1]], n = norm(ccw ? [e[1], -e[0], 0] : [-e[1], e[0], 0]);
      if (ccw) quad(m, [a[0], a[1], -z], [b[0], b[1], -z], [b[0], b[1], z], [a[0], a[1], z], n); else quad(m, [b[0], b[1], -z], [a[0], a[1], -z], [a[0], a[1], z], [b[0], b[1], z], n);
    }
    return pack(m);
  }
  const SHAPES = {
    box: (p) => box(p.w ?? 1, p.h ?? 1, p.d ?? 1), sphere: (p) => sphere(p.r ?? 0.5, p.seg ?? 40), cylinder: (p) => cylinder(p.r ?? 0.5, p.r ?? 0.5, p.h ?? 1, p.seg ?? 40),
    cone: (p) => cylinder(0, p.r ?? 0.5, p.h ?? 1, p.seg ?? 40), torus: (p) => torus(p.R ?? 0.4, p.r ?? 0.15, p.seg ?? 48), plane: (p) => plane(p.w ?? 4, p.d ?? 4),
    lathe: (p) => lathe(p.profile || [[0, 0], [0.3, 0], [0.35, 0.2], [0.2, 0.6], [0.25, 1], [0, 1]], p.seg ?? 48), extrude: (p) => extrude(p.pts, p.depth ?? 0.3),
    mesh: (p) => ({ pos: new Float32Array(p.pos), nrm: new Float32Array(p.nrm), idx: new Uint32Array(p.idx) }),
  };

  // ------------------------------------------------------------ renderer
  const VS = `#version 300 es
in vec3 aP; in vec3 aN; uniform mat4 uM, uVP; uniform mat3 uNM; uniform float uGrow; out vec3 vN; out vec3 vW; out vec3 vO; out vec3 vON;
void main(){ vec3 p = aP + aN * uGrow; vec4 w = uM * vec4(p, 1.0); vW = w.xyz; vO = aP; vON = aN; vN = normalize(uNM * aN); gl_Position = uVP * w; }`;
  const FS = `#version 300 es
precision highp float; in vec3 vN; in vec3 vW; in vec3 vO; in vec3 vON; uniform vec3 uColor, uEye, uSunDir, uSunCol, uFillDir, uSky, uGround, uEmit;
uniform float uRough, uMetal, uAlpha, uFlat, uUseTex, uTexScale, uBrush; uniform vec3 uBrushPos; uniform float uBrushR; uniform sampler2D uTex; out vec4 o;
vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }
vec3 tri(){ vec3 w = pow(abs(normalize(vON)), vec3(4.0)); w /= (w.x + w.y + w.z + 1e-5); vec3 q = vO * uTexScale;
  return texture(uTex, q.zy).rgb * w.x + texture(uTex, q.xz).rgb * w.y + texture(uTex, q.xy).rgb * w.z; }
void main(){
  if (uFlat > 0.5) { o = vec4(uColor, uAlpha); return; }
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; vec3 v = normalize(uEye - vW), base = lin(uColor);
  if (uUseTex > 0.5) base *= lin(tri());
  float sh = mix(8.0, 256.0, pow(1.0 - uRough, 2.0)); vec3 spec = mix(vec3(0.04), base, uMetal), diff = base * (1.0 - uMetal);
  vec3 col = diff * mix(lin(uGround), lin(uSky), 0.5 + 0.5 * n.y) * 0.55;
  for (int i = 0; i < 2; i++) {
    vec3 L = normalize(i == 0 ? uSunDir : uFillDir), c = i == 0 ? lin(uSunCol) : lin(uSunCol) * 0.25; float nl = max(dot(n, L), 0.0);
    vec3 h = normalize(L + v); float s = pow(max(dot(n, h), 0.0), sh) * (sh + 8.0) / 25.0;
    vec3 f = spec + (1.0 - spec) * pow(1.0 - max(dot(h, v), 0.0), 5.0);
    col += (diff * nl + f * s * nl) * c;
  }
  col += mix(lin(uSky), lin(uGround), 0.5) * spec * 0.25 + lin(uEmit);
  vec3 outc = pow(col / (col + 0.8) * 1.8, vec3(1.0 / 2.2));
  if (uBrush > 0.5) { float d = distance(vO, uBrushPos); if (abs(d - uBrushR) < uBrushR * 0.035) outc = mix(outc, vec3(1.0, 0.55, 0.15), 0.85); else if (d < uBrushR) outc = mix(outc, vec3(1.0, 0.6, 0.2), 0.08); }
  o = vec4(outc, uAlpha);
}`;
  const PVS = `#version 300 es
in vec3 aP; uniform mat4 uM, uVP; void main(){ gl_Position = uVP * uM * vec4(aP, 1.0); }`;
  const PFS = `#version 300 es
precision highp float; uniform vec3 uId; out vec4 o; void main(){ o = vec4(uId, 1.0); }`;
  const hex = (c) => { const v = parseInt((c || '#cccccc').slice(1, 7), 16); return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; };

  function pattern(name, size = 512) {   // built-in textures, drawn once
    const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d'), N = size;
    const rnd = ((seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647)(7);
    const noise = (amp, cells, base) => { const g = []; for (let i = 0; i <= cells; i++) { g.push([]); for (let j = 0; j <= cells; j++) g[i].push(rnd()); }
      g[cells] = g[0]; g.forEach((r) => (r[cells] = r[0])); const im = x.getImageData(0, 0, N, N), d = im.data;
      for (let yy = 0; yy < N; yy++) for (let xx = 0; xx < N; xx++) { const fx = (xx / N) * cells, fy = (yy / N) * cells, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
        const val = (g[i][j] * (1 - su) + g[i + 1][j] * su) * (1 - sv) + (g[i][j + 1] * (1 - su) + g[i + 1][j + 1] * su) * sv, k = (yy * N + xx) * 4;
        const vv = base(xx / N, yy / N, val); d[k] = vv[0]; d[k + 1] = vv[1]; d[k + 2] = vv[2]; d[k + 3] = 255; }
      x.putImageData(im, 0, 0); };
    if (name === 'checker') { for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { x.fillStyle = (i + j) % 2 ? '#2b2b2b' : '#f2f2f2'; x.fillRect((i * N) / 8, (j * N) / 8, N / 8, N / 8); } }
    else if (name === 'grid') { x.fillStyle = '#f4f4f4'; x.fillRect(0, 0, N, N); x.strokeStyle = '#3b6fd8'; x.lineWidth = 6; for (let i = 0; i <= 8; i++) { x.beginPath(); x.moveTo((i * N) / 8, 0); x.lineTo((i * N) / 8, N); x.moveTo(0, (i * N) / 8); x.lineTo(N, (i * N) / 8); x.stroke(); } }
    else if (name === 'noise') noise(1, 16, (u, v, n) => { const k = 90 + n * 150; return [k, k, k]; });
    else if (name === 'marble') noise(1, 8, (u, v, n) => { const k = 0.5 + 0.5 * Math.sin((u + v) * 12 + n * 9); const c = 175 + 75 * k; return [c, c - 4, c - 10]; });
    else if (name === 'wood') noise(1, 6, (u, v, n) => { const ring = 0.5 + 0.5 * Math.sin((u * 3 + n * 1.6) * 28); return [120 + 70 * ring, 72 + 42 * ring, 38 + 22 * ring]; });
    else if (name === 'bricks') { x.fillStyle = '#d8d2c8'; x.fillRect(0, 0, N, N); const bh = N / 8, bw = N / 4;
      for (let r = 0; r < 8; r++) for (let c2 = -1; c2 < 5; c2++) { const off = r % 2 ? bw / 2 : 0, t = rnd(); x.fillStyle = `rgb(${150 + t * 40},${58 + t * 20},${44 + t * 14})`; x.fillRect(c2 * bw + off + 3, r * bh + 3, bw - 6, bh - 6); } }
    else if (name === 'stripes') { for (let i = 0; i < 16; i++) { x.fillStyle = i % 2 ? '#ff7a1a' : '#f6f2ea'; x.fillRect((i * N) / 16, 0, N / 16, N); } }
    return c;
  }
  const PATTERNS = ['checker', 'grid', 'noise', 'marble', 'wood', 'bricks', 'stripes'];

  class Renderer {
    constructor(canvas) {
      const gl = (this.gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true, alpha: false }));
      if (!gl) throw new Error('This window cannot show 3D (WebGL2 is not available)');
      this.canvas = canvas; this.prog = this.program(VS, FS); this.pick = this.program(PVS, PFS); this.cache = new Map();
      gl.enable(gl.DEPTH_TEST); this.gridMesh = this.upload(this.gridLines(20)); this.textures = new Map(); this.onChange = null;
    }
    texFor(src) {   // a WebGL texture for "pattern:wood" or a picture URL (loads in the background, then redraws)
      if (this.textures.has(src)) return this.textures.get(src);
      const gl = this.gl, t = gl.createTexture(), e = { t, ready: false }; this.textures.set(src, e);
      const put = (img) => { gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        e.ready = true; if (this.onChange) this.onChange(); };
      if (src.startsWith('pattern:')) put(pattern(src.slice(8)));
      else { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 1024; c.getContext('2d').drawImage(img, 0, 0, 1024, 1024); put(c); }; img.src = this.resolveTex ? this.resolveTex(src) : src; }
      return e;
    }
    updateMesh(o, pos, nrm) {   // live sculpting: write new vertex data straight into the existing buffers
      const e = this.cache.get(o.id); if (!e) return; const gl = this.gl;
      gl.bindVertexArray(e.gpu.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, e.gpu.bufs[0]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
      gl.bindBuffer(gl.ARRAY_BUFFER, e.gpu.bufs[1]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, nrm); gl.bindVertexArray(null);
      e.cpu.pos = pos; e.cpu.nrm = nrm;
    }
    program(vs, fs) {
      const gl = this.gl, p = gl.createProgram();
      for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
      gl.bindAttribLocation(p, 0, 'aP'); gl.bindAttribLocation(p, 1, 'aN'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
      return { p, u };
    }
    gridLines(n) { const p = [], nn = []; for (let i = -n; i <= n; i++) { p.push(i, 0, -n, i, 0, n, -n, 0, i, n, 0, i); for (let k = 0; k < 4; k++) nn.push(0, 1, 0); } return { pos: new Float32Array(p), nrm: new Float32Array(nn), idx: null, lines: true }; }
    upload(m) {
      const gl = this.gl, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const bufs = [];
      for (const [loc, data] of [[0, m.pos], [1, m.nrm]]) { const b = gl.createBuffer(); bufs.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0); }
      let count = m.pos.length / 3;
      if (m.idx) { const b = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW); count = m.idx.length; }
      gl.bindVertexArray(null); return { vao, count, indexed: !!m.idx, lines: !!m.lines, bufs };
    }
    meshFor(o) {   // cached GPU mesh per object shape
      const key = o.type === 'mesh' ? 'mesh' + o.params.idx.length + ':' + o.params.pos.length + ':' + (o.params.v || 0) : o.type + JSON.stringify(o.params);   // imported meshes: never re-serialise every frame
      let e = this.cache.get(o.id);
      if (!e || e.key !== key) { const cpu = SHAPES[o.type](o.params || {}); e = { key, cpu, gpu: this.upload(cpu) }; this.cache.set(o.id, e); }
      return e;
    }
    camera(cam, w, h) {
      const cp = Math.cos(cam.pitch), eye = add(cam.target, [cam.dist * cp * Math.sin(cam.yaw), cam.dist * Math.sin(cam.pitch), cam.dist * cp * Math.cos(cam.yaw)]);
      const V = M.lookAt(eye, cam.target, [0, 1, 0]), P = cam.ortho ? this.ortho(cam.dist, w / h) : M.persp((cam.fov || 40) * Math.PI / 180, w / h, 0.05, 500);
      return { eye, V, P, VP: M.mul(P, V) };
    }
    ortho(d, asp) { const s = d * 0.4, o = new Float32Array(16); o[0] = 1 / (s * asp); o[5] = 1 / s; o[10] = -2 / 1000; o[14] = 0; o[15] = 1; return o; }
    draw(scene, cam, opts = {}) {
      const gl = this.gl, c = this.canvas, w = c.width, h = c.height; gl.viewport(0, 0, w, h);
      const bg = hex(scene.background || '#1b1f27'); gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const C = this.camera(opts.t != null && scene.camAnim && scene.camAnim.length && opts.animCam !== false ? camAt(scene.camAnim, opts.t, cam) : cam, w, h), P = this.prog, u = P.u; gl.useProgram(P.p);
      const L = scene.light || {}, sunDir = norm(L.dir || [0.5, 0.9, 0.6]);
      gl.uniformMatrix4fv(u.uVP, false, C.VP); gl.uniform3fv(u.uEye, C.eye); gl.uniform3fv(u.uSunDir, sunDir); gl.uniform3fv(u.uFillDir, [-sunDir[0], 0.3, -sunDir[2]]);
      gl.uniform3fv(u.uSunCol, hex(L.color || '#ffffff').map((v) => v * (L.intensity ?? 1))); gl.uniform3fv(u.uSky, hex(L.sky || '#b8c8e8')); gl.uniform3fv(u.uGround, hex(L.ground || '#4a3f35'));
      const t = opts.t, objs = scene.objects.filter((o) => o.visible !== false).map((o) => (t == null ? o : evalAt(o, t))), draw1 = (o, grow, flat, col, alpha) => {
        const m = this.meshFor(o), Mo = M.trs(o.pos, o.rot, o.scl), tx = !flat && o.mat && o.mat.tex ? this.texFor(o.mat.tex) : null;
        gl.uniform1f(u.uUseTex, tx && tx.ready ? 1 : 0); if (tx && tx.ready) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tx.t); gl.uniform1i(u.uTex, 0); gl.uniform1f(u.uTexScale, o.mat.texScale || 1); }
        const br = !flat && opts.brush && opts.brush.id === o.id; gl.uniform1f(u.uBrush, br ? 1 : 0); if (br) { gl.uniform3fv(u.uBrushPos, opts.brush.p); gl.uniform1f(u.uBrushR, opts.brush.r); }
        gl.uniformMatrix4fv(u.uM, false, Mo); gl.uniformMatrix3fv(u.uNM, false, M.normal(Mo)); gl.uniform1f(u.uGrow, grow); gl.uniform1f(u.uFlat, flat);
        const mt = o.mat || {}; gl.uniform3fv(u.uColor, col || hex(mt.color)); gl.uniform1f(u.uRough, mt.rough ?? 0.5); gl.uniform1f(u.uMetal, mt.metal ?? 0);
        gl.uniform3fv(u.uEmit, hex(mt.emit || '#000000')); gl.uniform1f(u.uAlpha, alpha ?? (mt.opacity ?? 1));
        gl.bindVertexArray(m.gpu.vao); gl.drawElements(gl.TRIANGLES, m.gpu.count, gl.UNSIGNED_INT, 0);
      };
      if (opts.grid !== false) {   // ground grid
        gl.uniformMatrix4fv(u.uM, false, M.ident()); gl.uniform1f(u.uGrow, 0); gl.uniform1f(u.uFlat, 1); gl.uniform3fv(u.uColor, [0.36, 0.4, 0.48]); gl.uniform1f(u.uAlpha, 1);
        gl.bindVertexArray(this.gridMesh.vao); gl.drawArrays(gl.LINES, 0, this.gridMesh.count);
      }
      const sel = new Set(opts.selected || []);
      for (const o of objs.filter((x) => sel.has(x.id))) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); draw1(o, 0.012 * C_scale(C, o), 1, [1, 0.48, 0.1], 1); gl.disable(gl.CULL_FACE); }
      const solid = objs.filter((o) => (o.mat?.opacity ?? 1) >= 0.999), glass = objs.filter((o) => (o.mat?.opacity ?? 1) < 0.999);
      for (const o of solid) draw1(o, 0, 0);
      if (glass.length) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); for (const o of glass) draw1(o, 0, 0); gl.depthMask(true); gl.disable(gl.BLEND); }
      gl.bindVertexArray(null); return C;
    }
    pickAt(scene, cam, x, y) {   // which object is under the pixel (draws ids off-screen)
      const gl = this.gl, w = this.canvas.width, h = this.canvas.height;
      if (!this.fb || this.fbw !== w || this.fbh !== h) {
        this.fb = gl.createFramebuffer(); const t = gl.createTexture(), d = gl.createRenderbuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d); this.fbw = w; this.fbh = h;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const C = this.camera(cam, w, h), P = this.pick; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.uVP, false, C.VP);
      const objs = scene.objects.filter((o) => o.visible !== false), tt = this.pickTime;
      objs.forEach((o0, i) => { const o = tt == null ? o0 : evalAt(o0, tt); const m = this.meshFor(o); gl.uniformMatrix4fv(P.u.uM, false, M.trs(o.pos, o.rot, o.scl)); const k = i + 1; gl.uniform3fv(P.u.uId, [(k & 255) / 255, ((k >> 8) & 255) / 255, 0]); gl.bindVertexArray(m.gpu.vao); gl.drawElements(gl.TRIANGLES, m.gpu.count, gl.UNSIGNED_INT, 0); });
      const px = new Uint8Array(4); gl.readPixels(Math.round(x), Math.round(h - y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null);
      const k = px[0] + px[1] * 256; return k ? objs[k - 1] : null;
    }
    hitMesh(o, ray) {   // exact point on an object's surface under a ray (object space), for sculpting
      const e = this.meshFor(o), pos = e.cpu.pos, idx = e.cpu.idx, I = M.inv(M.trs(o.pos, o.rot, o.scl));
      const ro = M.apply(I, ray.o), rd = M.apply(I, ray.d, 0); let best = Infinity, bi = -1;
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]], e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
        const pv = cross(rd, e2), det = dot(e1, pv); if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det, tv = [ro[0] - pos[a], ro[1] - pos[a + 1], ro[2] - pos[a + 2]], uu = dot(tv, pv) * inv; if (uu < 0 || uu > 1) continue;
        const qv = cross(tv, e1), vv = dot(rd, qv) * inv; if (vv < 0 || uu + vv > 1) continue;
        const d = dot(e2, qv) * inv; if (d > 1e-6 && d < best) { best = d; bi = t; }
      }
      return bi < 0 ? null : { p: add(ro, scale(rd, best)), tri: bi, dist: best };
    }
    ray(cam, x, y) {   // a ray from the camera through a pixel
      const C = this.camera(cam, this.canvas.width, this.canvas.height), I = M.inv(C.VP), nx = (x / this.canvas.width) * 2 - 1, ny = 1 - (y / this.canvas.height) * 2;
      const a = I_apply(I, [nx, ny, -1]), b = I_apply(I, [nx, ny, 1]); return { o: a, d: norm(sub(b, a)) };
    }
  }
  function I_apply(I, v) { const r = [0, 1, 2, 3].map((k) => I[k] * v[0] + I[4 + k] * v[1] + I[8 + k] * v[2] + I[12 + k]); return [r[0] / r[3], r[1] / r[3], r[2] / r[3]]; }
  function C_scale(C, o) { return Math.max(0.6, Math.hypot(...sub(C.eye, o.pos)) / 6) / Math.max(...o.scl.map(Math.abs), 0.001); }

  // ------------------------------------------------------------ world-space geometry, OBJ / STL in and out
  function worldTris(o) {
    const cpu = SHAPES[o.type](o.params || {}), Mo = M.trs(o.pos, o.rot, o.scl), out = [];
    for (let t = 0; t < cpu.idx.length; t += 3) out.push([0, 1, 2].map((k) => M.apply(Mo, Array.from(cpu.pos.subarray(cpu.idx[t + k] * 3, cpu.idx[t + k] * 3 + 3)))));
    return out;
  }
  function toOBJ(objs) {
    let s = '# DeskPilot Studio 3D export\n', base = 1;
    for (const o of objs) {
      const cpu = SHAPES[o.type](o.params || {}), Mo = M.trs(o.pos, o.rot, o.scl), NM = M.normal(Mo);
      s += `o ${String(o.name || o.type).replace(/\s+/g, '_')}\n`;
      for (let i = 0; i < cpu.pos.length; i += 3) s += 'v ' + M.apply(Mo, [cpu.pos[i], cpu.pos[i + 1], cpu.pos[i + 2]]).map((v) => v.toFixed(5)).join(' ') + '\n';
      for (let i = 0; i < cpu.nrm.length; i += 3) { const n = norm([0, 1, 2].map((r) => NM[r] * cpu.nrm[i] + NM[3 + r] * cpu.nrm[i + 1] + NM[6 + r] * cpu.nrm[i + 2])); s += 'vn ' + n.map((v) => v.toFixed(4)).join(' ') + '\n'; }
      for (let t = 0; t < cpu.idx.length; t += 3) s += 'f ' + [0, 1, 2].map((k) => `${cpu.idx[t + k] + base}//${cpu.idx[t + k] + base}`).join(' ') + '\n';
      base += cpu.pos.length / 3;
    }
    return s;
  }
  function toSTL(objs) {   // ASCII STL (millimetres: 1 unit = 100 mm)
    let s = 'solid deskpilot\n';
    for (const o of objs) for (const t of worldTris(o)) {
      const n = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
      s += ` facet normal ${n.map((v) => v.toFixed(5)).join(' ')}\n  outer loop\n` + t.map((v) => `   vertex ${v.map((c) => (c * 100).toFixed(4)).join(' ')}\n`).join('') + '  endloop\n endfacet\n';
    }
    return s + 'endsolid deskpilot\n';
  }
  function fromOBJ(text) {
    const vs = [], tri = [];
    for (const line of text.split(/\r?\n/)) {
      const p = line.trim().split(/\s+/);
      if (p[0] === 'v') vs.push([+p[1], +p[2], +p[3]]);
      else if (p[0] === 'f') { const ix = p.slice(1).map((q) => { const k = parseInt(q, 10); return k < 0 ? vs.length + k : k - 1; }); for (let i = 1; i < ix.length - 1; i++) tri.push([vs[ix[0]], vs[ix[i]], vs[ix[i + 1]]]); }
    }
    return trisToMesh(tri);
  }
  function fromSTL(buf) {
    const u8 = new Uint8Array(buf), head = new TextDecoder().decode(u8.slice(0, 256)), tri = [];
    const dv = new DataView(buf), n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
    if (head.trimStart().startsWith('solid') && !(84 + n * 50 === buf.byteLength)) {
      const vs = [...new TextDecoder().decode(u8).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => [+m[1] / 100, +m[2] / 100, +m[3] / 100]);
      for (let i = 0; i + 2 < vs.length; i += 3) tri.push([vs[i], vs[i + 1], vs[i + 2]]);
    } else for (let i = 0; i < n; i++) { const o = 84 + i * 50 + 12; tri.push([0, 1, 2].map((k) => [0, 1, 2].map((c) => dv.getFloat32(o + k * 12 + c * 4, true) / 100))); }
    return trisToMesh(tri);
  }
  function trisToMesh(tri) {   // flat-shaded mesh, centred and scaled to about 1.5 units
    const all = tri.flat(), lo = [0, 1, 2].map((c) => Math.min(...all.map((v) => v[c]))), hi = [0, 1, 2].map((c) => Math.max(...all.map((v) => v[c])));
    const ctr = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2], k = 1.5 / (Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1);
    const pos = [], nrm = [], idx = [];
    tri.forEach((t, i) => { const q = t.map((v) => scale(sub(v, ctr), k)), n = norm(cross(sub(q[1], q[0]), sub(q[2], q[0]))); q.forEach((v) => { pos.push(...v); nrm.push(...n); }); idx.push(i * 3, i * 3 + 1, i * 3 + 2); });
    return { pos, nrm, idx, triangles: tri.length };
  }
  // ------------------------------------------------------------ sculpting: welded meshes, detail, normals, brushes
  function weld(cpu) {   // merge vertices that sit at the same place so the surface can be pushed without tearing
    const map = new Map(), pos = [], idx = new Uint32Array(cpu.idx.length);
    for (let i = 0; i < cpu.idx.length; i++) { const v = cpu.idx[i], k = [0, 1, 2].map((c) => Math.round(cpu.pos[v * 3 + c] * 1e4)).join(',');
      let n = map.get(k); if (n === undefined) { n = pos.length / 3; map.set(k, n); pos.push(cpu.pos[v * 3], cpu.pos[v * 3 + 1], cpu.pos[v * 3 + 2]); } idx[i] = n; }
    const out = { pos: new Float32Array(pos), idx: dropDegenerate(idx) }; out.nrm = normals(out.pos, out.idx); return out;
  }
  function dropDegenerate(idx) { const o = []; for (let t = 0; t < idx.length; t += 3) if (idx[t] !== idx[t + 1] && idx[t + 1] !== idx[t + 2] && idx[t] !== idx[t + 2]) o.push(idx[t], idx[t + 1], idx[t + 2]); return new Uint32Array(o); }
  function normals(pos, idx) {
    const n = new Float32Array(pos.length);
    for (let t = 0; t < idx.length; t += 3) { const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const f = cross([pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]], [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]]);
      for (const v of [a, b, c]) { n[v] += f[0]; n[v + 1] += f[1]; n[v + 2] += f[2]; } }
    for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
    return n;
  }
  function subdivide(m) {   // every triangle becomes four (shape kept), for finer sculpting
    const pos = Array.from(m.pos), mid = new Map(), out = [];
    const midOf = (a, b) => { const k = a < b ? a + '_' + b : b + '_' + a; let v = mid.get(k); if (v === undefined) { v = pos.length / 3; mid.set(k, v); for (let c = 0; c < 3; c++) pos.push((pos[a * 3 + c] + pos[b * 3 + c]) / 2); } return v; };
    for (let t = 0; t < m.idx.length; t += 3) { const a = m.idx[t], b = m.idx[t + 1], c = m.idx[t + 2], ab = midOf(a, b), bc = midOf(b, c), ca = midOf(c, a); out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca); }
    const r = { pos: new Float32Array(pos), idx: new Uint32Array(out) }; r.nrm = normals(r.pos, r.idx); return r;
  }
  function neighbours(idx, nv) { const nb = Array.from({ length: nv }, () => new Set()); for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) { const a = idx[t + k], b = idx[t + (k + 1) % 3]; nb[a].add(b); nb[b].add(a); } return nb.map((s2) => Int32Array.from(s2)); }
  function toSculpt(o, minVerts = 6000) {   // any object -> a dense welded mesh in object space
    let m = weld(SHAPES[o.type](o.params || {}));
    for (let i = 0; i < 6 && m.pos.length / 3 < minVerts; i++) m = subdivide(m);
    return m;
  }
  function brush(m, nb, hit, b, live) {   // one dab of a sculpting brush; returns the vertices it moved
    const pos = m.pos, nrm = m.nrm, r = b.radius, r2 = r * r, str = b.strength * (b.invert ? -1 : 1), centres = [hit];
    if (b.symmetry) centres.push([-hit[0], hit[1], hit[2]]);
    const moved = [];
    for (const cpt of centres) {
      const near = [];
      for (let i = 0; i < pos.length; i += 3) { const dx = pos[i] - cpt[0], dy = pos[i + 1] - cpt[1], dz = pos[i + 2] - cpt[2], d2 = dx * dx + dy * dy + dz * dz; if (d2 < r2) { const f = 1 - d2 / r2; near.push([i / 3, f * f]); } }
      if (!near.length) continue;
      let an = [0, 0, 0], ap = [0, 0, 0]; for (const [v, f] of near) { an = add(an, scale([nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]], f)); ap = add(ap, scale([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], f)); }
      const wsum = near.reduce((s2, [, f]) => s2 + f, 0); an = norm(an); ap = scale(ap, 1 / wsum);
      for (const [v, f] of near) {
        const i = v * 3, p0 = [pos[i], pos[i + 1], pos[i + 2]], vn = [nrm[i], nrm[i + 1], nrm[i + 2]]; let d = [0, 0, 0];
        if (b.type === 'draw') d = scale(an, str * f * r * 0.12);
        else if (b.type === 'inflate') d = scale(vn, str * f * r * 0.12);
        else if (b.type === 'smooth') { const ns = nb[v]; if (ns.length) { let avg = [0, 0, 0]; for (const k of ns) avg = add(avg, [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]]); d = scale(sub(scale(avg, 1 / ns.length), p0), Math.min(1, Math.abs(str) * f * 1.5)); } }
        else if (b.type === 'flatten') d = scale(an, -dot(sub(p0, ap), an) * Math.min(1, Math.abs(str) * f * 0.8));
        else if (b.type === 'pinch') d = scale(sub(cpt, p0), str * f * 0.15);
        else if (b.type === 'grab' && b.delta) { const gd = cpt === hit ? b.delta : [-b.delta[0], b.delta[1], b.delta[2]]; const f0 = live && live.get(v + (cpt === hit ? '' : 'm')); d = f0 === undefined ? [0, 0, 0] : scale(gd, f0); }
        pos[i] += d[0]; pos[i + 1] += d[1]; pos[i + 2] += d[2]; moved.push(v);
      }
    }
    return moved;
  }

  // ------------------------------------------------------------ animation: keyframes [[t, value], ...] with smooth easing
  const ease = (u) => u * u * (3 - 2 * u);
  function keyAt(keys, t) {
    if (!keys || !keys.length) return null; if (t <= keys[0][0]) return keys[0][1]; const last = keys[keys.length - 1]; if (t >= last[0]) return last[1];
    for (let i = 0; i < keys.length - 1; i++) { const [t0, a] = keys[i], [t1, b] = keys[i + 1]; if (t >= t0 && t <= t1) { const u = ease((t - t0) / Math.max(1e-6, t1 - t0));
      return Array.isArray(a) ? a.map((x, k) => x + (b[k] - x) * u) : typeof a === 'number' ? a + (b - a) * u : (u < 0.5 ? a : b); } }
    return last[1];
  }
  function evalAt(o, t) { if (!o.anim) return o; const r = { ...o }; for (const k of ['pos', 'rot', 'scl']) { const v = keyAt(o.anim[k], t); if (v) r[k] = v; } return r; }
  function camAt(keys, t, fallback) { const v = keyAt(keys.map(([tt, c]) => [tt, [c.yaw, c.pitch, c.dist, ...c.target]]), t); return v ? { ...fallback, yaw: v[0], pitch: v[1], dist: v[2], target: [v[3], v[4], v[5]], ortho: false } : fallback; }
  function setKey(keys, t, value) { const k = keys.findIndex((x) => Math.abs(x[0] - t) < 1e-3); if (k >= 0) keys[k][1] = value; else { keys.push([t, value]); keys.sort((a, b) => a[0] - b[0]); } return keys; }

  return { M, SHAPES, Renderer, PATTERNS, weld, subdivide, normals, neighbours, toSculpt, brush, keyAt, evalAt, camAt, setKey, toOBJ, toSTL, fromOBJ, fromSTL, worldTris, earcut, vec: { sub, add, scale, dot, cross, norm } };
})();
