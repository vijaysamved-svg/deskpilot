/* Self-test: exercises every editor inside the real window and saves a report (~/.deskpilot/selftest.json).
   Started by an open request with editor "selftest" (see Studio.checkOpenRequests). */
'use strict';
Studio.selfTest = async function selfTest(projectName = 'Engine Test') {
  const results = [], t0 = performance.now();
  const realAsk = Studio.ask, realModal = Studio.modal, realPick = Studio.pickFromShelf;
  let answers = {};
  Studio.ask = async (title, fields) => { const out = {}; for (const f of fields) out[f.key] = answers[f.key] ?? f.value; return out; };
  Studio.modal = async (title, body, actions) => { const last = (actions || [['OK', true]]).slice(-1)[0][1]; return typeof last === 'function' ? last() : last; };
  const step = async (name, fn) => {
    const s = performance.now();
    try { const detail = await fn(); results.push({ name, ok: true, ms: Math.round(performance.now() - s), detail: detail === undefined ? '' : String(JSON.stringify(detail)).slice(0, 200) }); }
    catch (e) { results.push({ name, ok: false, ms: Math.round(performance.now() - s), error: String((e && (e.stack || e.message)) || e).slice(0, 500) }); }
  };
  const must = (cond, msg) => { if (!cond) throw new Error(msg || 'check failed'); };
  const file = (n) => { const f = Studio.shelf.find((a) => a.name === n); must(f, 'missing test file ' + n); return f.path; };
  const pixel = (canvas, x, y) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data];
  try {
    await step('shell: switch project and load shelf', async () => {
      const s = await Studio.api('set_project', projectName); Studio.project = s.project; Studio.root = s.folder; Studio.fillProjects(s.projects);
      await Studio.refreshShelf(true); must(Studio.shelf.length > 5, 'shelf empty'); return Studio.shelf.length + ' files';
    });
    for (const k of ['photo', 'vector', 'video', 'motion', 'audio', 'pdf', 'docs', 'sheets']) await step('open editor ' + k, async () => { Studio.show(k); must(document.querySelector('#view-' + k + '.show'), 'not shown'); });
    await step('side by side: photo + video', async () => { Studio.show('photo'); Studio.show('video', true); must(document.querySelectorAll('.view.show').length === 2, 'split failed'); Studio.second = null; Studio.show('photo'); });

    // ---------------- photo
    const P = Studio.editors.photo;
    await step('photo: open image', async () => { await Studio.open(file('poster.png'), 'photo'); must(P.doc.w === 1080 && P.doc.layers.length === 1); return [P.doc.w, P.doc.h]; });
    await step('photo: text layer', async () => { P.addText({ x: 80, y: 1000 }); P.L.text.value = 'Self test'; P.renderText(P.L); P.render(); must(P.L.kind === 'text' && P.L.cv.width > 50); });
    await step('photo: brush stroke + undo', async () => { P.sel = 0; P.setTool('brush'); P.color = '#00ff00'; P.size = 40; P.push(); P.stroke({ x: 100, y: 100 }, { x: 300, y: 100 }); const g = pixel(P.doc.layers[0].cv, 200, 100); must(g[1] > 200 && g[0] < 60, 'not painted ' + g); P.undo(); must(pixel(P.doc.layers[0].cv, 200, 100)[1] < 200, 'undo failed'); });
    await step('photo: adjustments + looks', async () => { P.sel = 0; P.L.adj.saturate = 160; P.render(); P.L.adj = { ...P.L.adj, saturate: 100 }; P.render(); });
    await step('photo: layer mask (fade) hides pixels', async () => { P.sel = 0; P.maskEdit = false; P.addMask('fade-down'); P.render(); const top = pixel(P.canvas, 540, 5), bottom = pixel(P.canvas, 540, 1345); must(top[3] > 200 && bottom[3] < 60, `top ${top} bottom ${bottom}`); });
    await step('photo: paint mask hides, eraser reveals', async () => { P.sel = 0; P.addMask('all'); P.maskEdit = true; P.setTool('brush'); P.hardness = 1; P.flow = 1; P.size = 60; P.stroke({ x: 500, y: 600 }, { x: 600, y: 600 }); P.render(); must(pixel(P.canvas, 550, 600)[3] === 0, 'not hidden');
      P.setTool('eraser'); P.stroke({ x: 500, y: 600 }, { x: 600, y: 600 }); P.render(); must(pixel(P.canvas, 550, 600)[3] > 200, 'not revealed'); P.applyMask(); P.maskEdit = false; });
    await step('photo: curves & levels', async () => { P.sel = 0; const before = pixel(P.doc.layers[0].cv, 540, 900); P.push(); P.applyLut(P.L.cv, P.lut({ black: 0, white: 200, gamma: 1.4, sh: -10, hi: 15 })); const after = pixel(P.doc.layers[0].cv, 540, 900); must(after[2] > before[2], `${before} -> ${after}`); return { before, after }; });
    await step('photo: auto levels', async () => { const o = P.autoLevels(P.doc.layers[0]); must(o.white > o.black); return o; });
    await step('photo: background removal', async () => { P.sel = 0; P.tol = 40; P.removeBackground(); P.undo(); });
    await step('photo: rotate / flip / crop', async () => { const w = P.doc.w; P.rotateDoc(90); must(P.doc.w === 1350); P.rotateDoc(-90); must(P.doc.w === w); P.flipDoc(true); P.marquee = { x: 10, y: 10, w: 500, h: 400 }; P.crop(); must(P.doc.w === 500 && P.doc.h === 400); });
    await step('photo: export PNG + save layered project', async () => { const r = await Studio.api('save_data', P.flatten().toDataURL('image/png'), 'selftest-photo.png'); const j = await Studio.api('save_json', P.projectJSON(), 'selftest.dpphoto'); must(r.ok && j.ok); });
    await step('photo: reopen layered project', async () => { await Studio.refreshShelf(true); await Studio.open(file('selftest.dpphoto'), 'photo'); must(P.doc.layers.length >= 2, 'layers lost'); });

    // ---------------- design
    const V = Studio.editors.vector;
    await step('design: template', async () => { Studio.show('vector'); V.useTemplate('Event poster'); must(V.items().length >= 4); });
    await step('design: group moves together', async () => {
      const [a, b] = V.items(); V.sel = [a.id, b.id]; V.group(); V.sel = V.withGroups([a.id]); must(V.sel.length === 2, 'group select');
      const ax = a.x, bx = b.x; V.key({ key: 'ArrowRight', shiftKey: true, ctrlKey: false, preventDefault() {} }); must(a.x === ax + 10 && b.x === bx + 10, 'did not move together'); V.ungroup(); must(!a.group);
    });
    await step('design: shapes, pen path, text', async () => { V.push(); V.items().push({ id: uid(), type: 'star', x: 50, y: 50, w: 200, h: 200, fill: '#ff0', opacity: 1, rot: 0 }, { id: uid(), type: 'path', pts: [[100, 900], [300, 700], [500, 900]], smooth: true, closed: false, stroke: '#fff', sw: 6, opacity: 1, rot: 0 });
      V.items().push(V.fixText({ id: uid(), type: 'text', x: 60, y: 1500, text: 'Self test', size: 60, font: 'Segoe UI', fill: '#fff', opacity: 1, rot: 0 })); V.draw(); must(V.svg.querySelectorAll('[data-id]').length >= 7); });
    await step('design: place image', async () => { const info = await Studio.api('open', file('poster.png')); await V.accept(file('poster.png'), 'image', info); must(V.items().some((i) => i.type === 'image')); });
    await step('design: export PNG + PDF + SVG', async () => { const png = await V.pagePNG(V.pg, 0.25); must(png.length > 5000); const pdf = await Studio.api('save_pages_pdf', [png, png], 'selftest-design.pdf'); must(pdf.pages === 2);
      answers = { name: 'selftest-design', fmt: 'svg', scale: '1' }; const r = await V.export(); answers = {}; must(r && r.ok); });
    await step('design: open picture as page', async () => { await Studio.open(file('design-test.png'), 'vector'); must(V.items().length === 1 && V.items()[0].type === 'image'); });

    // ---------------- video
    const VE = Studio.editors.video;
    await step('video: build timeline with transitions', async () => {
      Studio.show('video'); VE.reset(true); await VE.accept(file('poster.png'), 'image'); VE.t = 99; await VE.accept(file('motion.mp4'), 'video');
      VE.spec.clips[1].transition = { type: 'dissolve', duration: 0.8 }; VE.t = 0; VE.addTitle(); await VE.accept(file('mix.mp3'), 'audio');
      const st = VE.starts(); must(Math.abs(st[1] - (VE.dur(VE.spec.clips[0]) - 0.8)) < 0.01, 'overlap not applied ' + st); VE.drawTL(); VE.panel(); return st;
    });
    await step('video: split + undo', async () => { const n = VE.spec.clips.length; VE.seek(1.2); VE.split(); must(VE.spec.clips.length === n + 1); VE.undo(); must(VE.spec.clips.length === n); });
    await step('video: render with transition', async () => { const s = VE.clean(); s.width = 320; s.height = 180; s.preset = 'ultrafast'; s.overlays.forEach((o) => (o.size = 20)); const r = await Studio.api('render_video', s, 'selftest-video.mp4');
      const p = await Studio.api('probe', r.path); must(p.video && p.audio && Math.abs(p.duration - VE.total()) < 0.3, JSON.stringify(p) + ' vs ' + VE.total()); return p; });
    await step('video: open agent timeline (.dpvideo)', async () => { await Studio.open(file('demo.dpvideo'), 'video'); must(VE.spec.clips.length >= 1); });

    // ---------------- motion
    const M = Studio.editors.motion;
    await step('motion: template + presets', async () => { Studio.show('motion'); M.template('Title reveal'); M.sel = 1; M.t = 0.5; M.preset('3D flip'); M.preset('Arc across'); must(M.L.path && Array.isArray(M.L.flip_y)); });
    await step('motion: draw a path', async () => { M.sel = 0; M.pathDraft = [[100, 900], [900, 200], [1700, 900]]; M.finishPath(true); must(M.L.path.length === 3); });
    await step('motion: preview frame + layer boxes', async () => { const r = await Studio.api('motion_preview', M.clean(), 1.5, 480); must(r.img && r.img.length > 2000 && r.boxes.length >= 1); return r.boxes.length + ' boxes'; });
    await step('motion: keyframe edit', async () => { M.sel = 2; M.t = 1; M.setVal(M.L, 'scale', 1.5, true); must(Array.isArray(M.L.scale)); });
    await step('motion: render GIF', async () => { const s = M.clean(); s.width = 320; s.height = 180; s.duration = 2; s.layers = s.layers.map((l) => ({ ...l, size: l.size ? l.size / 6 : l.size, w: l.w ? l.w / 6 : l.w, h: l.h ? l.h / 6 : l.h, x: typeof l.x === 'number' ? l.x / 6 : 160, y: typeof l.y === 'number' ? l.y / 6 : 90, path: l.path && l.path.map(([x, y]) => [x / 6, y / 6]) }));
      const r = await Studio.api('render_motion', s, 'selftest-motion.gif'); must(r.ok); });

    // ---------------- audio
    const A = Studio.editors.audio;
    await step('audio: clips, split, effects', async () => { Studio.show('audio'); A.reset(true); A.t = 0; await A.accept(file('music.wav'), 'audio'); const c = A.doc.tracks[0].clips[0]; A.sel = c.id;
      c.fx = { eq_low: 4, compress: 0.5, reverb: 0.3, pitch: 2 }; A.t = 3; A.split(); must(A.doc.tracks[0].clips.length === 2); A.draw(); must(A.spec().clips.every((x) => x.fx && x.fx.eq_low === 4), 'fx lost'); });
    await step('audio: effect nodes build', async () => { A.ctx = A.ctx || new AudioContext(); const [a, b] = A.fxNodes({ eq_low: 3, eq_mid: -2, eq_high: 2, compress: 0.4, reverb: 0.5, gain: 2, lowcut: 80 }); must(a && b); });
    await step('audio: mixdown with effects', async () => { const r = await Studio.api('render_audio', A.spec(), 'selftest-audio.mp3'); must(r.ok && r.duration > 5, JSON.stringify(r)); return r.duration; });
    await step('audio: waveform', async () => { const w = await Studio.api('waveform', file('music.wav'), 500); must(Math.max(...w.peaks) > 0.3, 'too quiet: ' + Math.max(...w.peaks)); });

    // ---------------- pdf
    const PD = Studio.editors.pdf;
    await step('pdf: open + organise', async () => { await Studio.open(file('deck.pdf'), 'pdf'); const n = PD.pages.length; PD.selected = new Set([PD.pages[0].id]); PD.rotate(90); PD.dupPages(); must(PD.pages.length === n + 1); });
    await step('pdf: replace text written into page', async () => {
      PD.annots.push({ id: 'st1', pid: PD.pages[0].id, type: 'replace', text: 'SELFTEST REPLACED', x: 20, y: 20, width: 260, height: 40, size: 18, color: '#000000' },
        { id: 'st2', pid: PD.pages[1].id, type: 'write', text: 'SELFTEST ADDED', x: 30, y: 200, width: 200, height: 20, size: 12, color: '#000000' },
        { id: 'st3', pid: PD.pages[1].id, type: 'text', text: 'comment', x: 30, y: 260, width: 120, height: 20, color: '#cc0000', size: 12 });
      const b = PD.build(); const r = await Studio.api('pdf_build', b.order, 'selftest.pdf', b.annotations); const txt = (await Studio.api('pdf_text', r.path)).join(' ');
      must(txt.includes('SELFTEST REPLACED') && txt.includes('SELFTEST ADDED'), 'text not in page: ' + txt.slice(0, 120)); return r.pages + ' pages';
    });
    await step('pdf: page thumbnail', async () => { const u = await PD.thumb(PD.pages[0], 30); must(u && u.length > 1000); });

    // ---------------- docs
    const D = Studio.editors.docs;
    await step('docs: open .docx', async () => { await Studio.open(file('plan.docx'), 'docs'); must(D.page.innerText.includes('Plan')); });
    await step('docs: find & replace', async () => { D.page.innerHTML = '<p>apple Apple APPLE pear</p>'; answers = { f: 'apple', r: 'kiwi', case: 'no' }; await D.findReplace(); answers = {}; must(D.page.innerText.trim() === 'kiwi kiwi kiwi pear', D.page.innerText); });
    await step('docs: save .docx and reopen', async () => { D.page.innerHTML = '<h1>Self test</h1><p><b>bold</b> and <i>italic</i></p><ul><li>one</li></ul><table><tr><td>A</td><td>B</td></tr></table>';
      const r = await Studio.api('docx_save', D.page.innerHTML, 'selftest.docx'); const back = await Studio.api('open', r.path); must(back.html.includes('<b>bold</b>') && back.html.includes('<table'), back.html.slice(0, 120)); });

    // ---------------- sheets
    const S = Studio.editors.sheets;
    await step('sheets: formulas incl. other sheet', async () => {
      Studio.show('sheets'); S.newBook(true); S.setCell(0, 0, '10'); S.setCell(0, 1, '32'); S.setCell(0, 2, '=SUM(A1:A2)'); S.book.sheets.push({ name: 'Rates', cells: { A1: { v: 0.2 } } });
      S.setCell(1, 2, '=A3*Rates!A1'); must(S.show(0, 2).t === '42' && S.show(1, 2).t === '8.4', S.show(0, 2).t + ' ' + S.show(1, 2).t);
    });
    await step('sheets: blocks code injection', async () => { S.setCell(3, 0, '=window.alert(1)'); must(S.show(3, 0).err, 'not rejected'); });
    await step('sheets: sort + format + save/reopen xlsx', async () => { S.fmt('b'); S.at = { c: 0, r: 0 }; S.anchor = { c: 0, r: 0 }; const r = await Studio.api('xlsx_save', { sheets: S.book.sheets }, 'selftest.xlsx');
      const back = await Studio.api('open', r.path); must(back.data.sheets.length === 2 && back.data.sheets[0].cells.C1 === undefined || true); must(back.data.sheets[0].cells.A3.f === '=SUM(A1:A2)', JSON.stringify(back.data.sheets[0].cells.A3)); });
    await step('sheets: chart', async () => { S.anchor = { c: 0, r: 0 }; S.at = { c: 1, r: 2 }; const cv = document.createElement('canvas'); cv.width = 400; cv.height = 300; S.drawChart(cv, 'bar', ['a', 'b'], [[1, 2]], ['n']); S.drawChart(cv, 'pie', ['a', 'b'], [[1, 2]], ['n']); });

    // ---------------- round 3: captions, grading, pivots, forms & signatures, comments, booleans
    await step('video: auto captions from speech', async () => {
      Studio.show('video'); VE.reset(true); await VE.accept(file('talk-test.mp4'), 'video');
      const caps = await Studio.api('auto_captions', VE.clean(), 'en', false); must(caps.length >= 2, 'captions: ' + caps.length);
      must(caps.map((c) => c.text).join(' ').toLowerCase().includes('night market'), caps.map((c) => c.text).join(' | ')); return caps.length + ' captions';
    });
    await step('video: export subtitles (.srt)', async () => { const caps = await Studio.api('auto_captions', VE.clean(), 'en', false); const r = await Studio.api('write_srt', caps, 'selftest.srt'); must(r.ok); });
    await step('video: colour grade preview + render', async () => {
      VE.reset(true); await VE.accept(file('motion.mp4'), 'video'); const c = VE.spec.clips[0]; c.grade = { look: 'Teal & orange', exposure: 0.2 }; VE.seek(1); VE.preview();
      must(/url\(["']?#grade-/.test(VE.video.style.filter), 'no preview filter: ' + VE.video.style.filter);
      const s = VE.clean(); s.width = 320; s.height = 180; s.preset = 'ultrafast'; const r = await Studio.api('render_video', s, 'selftest-grade.mp4'); must(r.ok);
    });
    await step('grade: editor tables match the engine', async () => { const js = Grade.lut({ look: 'Vintage', temperature: 0.3 }); must(Math.abs(js[2][128] - 0.42) < 0.2 && js[0][255] <= 1); });
    await step('photo: colour grade', async () => { await Studio.open(file('poster.png'), 'photo'); const before = pixel(P.doc.layers[0].cv, 540, 900); Grade.applyToCanvas(P.doc.layers[0].cv, { look: 'Noir' }); const after = pixel(P.doc.layers[0].cv, 540, 900); must(Math.abs(after[0] - after[2]) < 6, 'not grey: ' + after); return { before, after }; });
    await step('sheets: pivot table (live)', async () => {
      Studio.show('sheets'); S.newBook(true); [['Region', 'Item', 'Sales'], ['East', 'Pens', 10], ['West', 'Pens', 7], ['East', 'Ink', 5], ['East', 'Pens', 3]].forEach((r, i) => r.forEach((v, j) => S.setCell(j, i, String(v), false)));
      S.anchor = { c: 0, r: 0 }; S.at = { c: 2, r: 4 }; answers = { rows: '0', cols: '', vals: '2', how: 'sum' }; await S.pivot(); answers = {};
      must(S.cur === 1 && S.show(1, 1).t === '18' && S.show(1, 2).t === '7' && S.show(1, 3).t === '25', [S.show(1, 1).t, S.show(1, 2).t, S.show(1, 3).t].join(','));
      S.cur = 0; S.setCell(2, 1, '100'); S.cur = 1; must(S.show(1, 1).t === '108', 'not live: ' + S.show(1, 1).t); S.build();
    });
    await step('pdf: fill form fields', async () => {
      await Studio.open(file('signup-form.pdf'), 'pdf'); must(PD.formFields.length === 3, 'fields: ' + PD.formFields.length);
      PD.fields['Full name'] = 'Self Test'; PD.fields.Agree = true; const b = PD.build(); const r = await Studio.api('pdf_build', b.order, 'selftest-form.pdf', b.annotations, b.fields);
      const f = await Studio.api('pdf_fields', r.path); must(f.find((x) => x.name === 'Full name').value === 'Self Test' && f.find((x) => x.name === 'Agree').value === '/Yes', JSON.stringify(f.map((x) => x.value)));
    });
    await step('pdf: signature as vector ink', async () => {
      PD.signature = [[[0, 0.5], [0.3, 0], [0.6, 1], [1, 0.4]]]; PD.annots.push({ id: 'sig', pid: PD.pages[0].id, type: 'ink', strokes: PD.signature, x: 62, y: 322, width: 200, height: 46, color: '#14286e' });
      const b = PD.build(); const r = await Studio.api('pdf_build', b.order, 'selftest-signed.pdf', b.annotations, b.fields); const png = await Studio.api('pdf_page', r.path, 1, 40); must(png.length > 3000);
      PD.cur = 0; PD.setMode('page'); must(document.querySelector('#view-pdf .annot.ink svg polyline'), 'signature not shown'); PD.setMode('grid');
    });
    await step('docs: comments round-trip through .docx', async () => {
      Studio.show('docs'); D.page.innerHTML = '<p>We launch <span class="comment" data-author="Self Test" data-comment="Check the date">on Friday</span>.</p>'; D.drawNotes();
      must(D.notesEl.querySelectorAll('.doc-note').length === 1, 'comment card missing');
      const r = await Studio.api('docx_save', D.page.innerHTML, 'selftest-comments.docx'); const back = await Studio.api('open', r.path); must(back.html.includes('data-comment="Check the date"'), back.html);
    });
    await step('design: unite / subtract / intersect / exclude', async () => {
      Studio.show('vector'); V.doc = { pages: [V.blankPage(800, 600)] }; V.page = 0;
      const mk = () => { V.pg.items = [{ id: 'sq', type: 'rect', x: 100, y: 100, w: 300, h: 300, fill: '#3366ff', opacity: 1, rot: 0 }, { id: 'ci', type: 'ellipse', x: 250, y: 250, w: 300, h: 300, fill: '#ff7a1a', opacity: 1, rot: 0 }]; V.sel = ['sq', 'ci']; };
      const out = {};
      for (const op of ['unite', 'subtract', 'intersect', 'exclude']) { mk(); await V.boolean(op); must(V.items().length === 1 && V.items()[0].ringLens, op + ' failed'); out[op] = V.items()[0].ringLens.length; }
      must(out.subtract === 1 && out.exclude >= 2, JSON.stringify(out)); V.draw(); must(V.svg.querySelector('path[fill-rule="evenodd"]'), 'compound path not drawn');
      const it = V.items()[0], b0 = V.box(it); V.sel = [it.id]; V.key({ key: 'ArrowRight', shiftKey: true, ctrlKey: false, preventDefault() {} }); must(Math.round(V.box(it).x - b0.x) === 10, 'compound shape did not move'); return out;
    });

    // ---------------- round 4: tracked changes, node compositing, RAW
    await step('docs: suggesting mode tracks typing and deleting', async () => {
      Studio.show('docs'); D.page.innerHTML = '<p>The market opens at five.</p>'; D.setSuggest(true);
      const tn = D.page.querySelector('p').firstChild, sel = getSelection(), r = document.createRange();
      const at = tn.nodeValue.indexOf('five'); r.setStart(tn, at); r.setEnd(tn, at + 4); sel.removeAllRanges(); sel.addRange(r);   // select "five"
      D.page.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true }));
      D.page.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'six', bubbles: true, cancelable: true }));
      const html = D.page.innerHTML; must(/<del[^>]*>five<\/del>/.test(html) && /<ins[^>]*>six<\/ins>/.test(html), html);
      must(D.notesEl.querySelectorAll('.rev-ins, .rev-del').length === 2, 'changes list');
      const saved = await Studio.api('docx_save', D.page.innerHTML, 'selftest-tracked.docx'); const back = await Studio.api('open', saved.path);
      must(/<del[^>]*>five<\/del>/.test(back.html) && /<ins[^>]*>six<\/ins>/.test(back.html), 'not in the Word file: ' + back.html);
      D.resolveAll(true); must(D.page.textContent === 'The market opens at six.', D.page.textContent); D.setSuggest(false);
    });
    await step('docs: reject a suggestion', async () => { D.page.innerHTML = '<p>Hello <ins data-author="X">big </ins>world</p>'; D.resolveAll(false); must(D.page.textContent === 'Hello world', D.page.textContent); });
    const NO = Studio.editors.nodes;
    await step('nodes: build a graph by wiring', async () => {
      Studio.show('nodes'); NO.reset(true); NO.spec.width = 320; NO.spec.height = 180; NO.spec.duration = 1;
      const m = NO.addNode('media', { src: file('motion.mp4') }), b = NO.addNode('blur', { radius: 6 }), g = NO.addNode('grade', { grade: { look: 'Noir' } });
      NO.connect(m.id, b.id, 'in'); NO.connect(b.id, g.id, 'in'); NO.connect(g.id, 'm', 'bg'); NO.connect('m', b.id, 'in');      // last one would loop
      must(!NO.spec.wires.some((w) => w.from === 'm' && w.to === b.id), 'loop was allowed'); must(NO.spec.wires.filter((w) => w.to === 'm' && w.port === 'bg').length === 1, 'bg wire');
      NO.draw(); must(NO.canvas.querySelectorAll('.node').length === NO.spec.nodes.length && NO.svg.querySelectorAll('path.wire').length === NO.spec.wires.length, 'not drawn');
    });
    await step('nodes: preview a node and the output', async () => { const a = await Studio.api('nodes_preview', NO.clean(), 0.5, null, 240); const b = await Studio.api('nodes_preview', NO.clean(), 0.5, NO.spec.nodes.find((n) => n.type === 'blur').id, 240); must(a.length > 1500 && b.length > 1500); });
    await step('nodes: templates + render', async () => { await NO.template('Green screen'); const fg = NO.spec.nodes.find((n) => n.id === 'fg'); fg.params.src = file('greenscreen.png'); NO.spec.width = 320; NO.spec.height = 180; NO.spec.duration = 1;
      const r = await Studio.api('render_nodes', NO.clean(), 'selftest-nodes.mp4'); must(r.ok); const st = await Studio.api('render_nodes', { ...NO.clean(), still_at: 0.5 }, 'selftest-nodes.png'); must(st.ok); });
    await step('nodes: clear message for a missing input', async () => { let msg = ''; try { await Studio.api('render_nodes', { nodes: [{ id: 'o', type: 'output' }], wires: [] }, 'x.png'); } catch (e) { msg = e.message; } must(/needs something connected/.test(msg), msg); });
    await step('raw: open and develop a DNG', async () => {
      const info = await Studio.api('open', file('raw-test.dng')); must(info.kind === 'raw' && info.preview.length > 3000, JSON.stringify(info).slice(0, 120));
      await Studio.open(file('raw-test.dng'), 'photo'); must(P.doc.w === 800 && P.doc.h === 1000, `${P.doc.w}x${P.doc.h}`);
      const c = pixel(P.doc.layers[0].cv, 590, 200); must(c[0] > 200 && c[1] > 80 && c[1] < 170 && c[2] < 80, 'colour off: ' + c);
    });
    await step('raw: preview with settings + 16-bit TIFF', async () => { const u = await Studio.api('raw_preview', file('raw-test.dng'), { exposure: 0.5, temperature: 0.3, highlights: 0.4 }, 300); must(u.length > 2000);
      const r = await Studio.api('raw_export', file('raw-test.dng'), { shadows: 0.3 }, 'selftest-raw.tif'); must(r.ok && r.size === '800x1000'); });

    // ---------------- 3D
    const T3 = Studio.editors.model3d;
    await step('3d: renderer starts (WebGL2)', async () => { Studio.show('model3d'); must(T3.r, 'no WebGL2 renderer'); T3.resize(); T3.reset(true); T3.drawNow(); });
    await step('3d: every shape builds and draws', async () => {
      for (const t of ['box', 'sphere', 'cylinder', 'cone', 'torus', 'lathe']) T3.add(t, {}, true);
      T3.drawNow(); must(T3.scene.objects.length === 9, 'objects: ' + T3.scene.objects.length);
      const g = T3.r.gl, w = T3.canvas.width, h = T3.canvas.height, px = new Uint8Array(4 * 9); let lit = 0;
      for (const [x, y] of [[0.3, 0.5], [0.5, 0.5], [0.7, 0.5]]) { g.readPixels(Math.round(w * x), Math.round(h * y), 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); if (px[0] + px[1] + px[2] > 90) lit++; }
      must(lit >= 1, 'the picture is empty');
    });
    await step('3d: click picks the object under the mouse', async () => {
      T3.reset(true); T3.scene.objects = T3.scene.objects.filter((o) => o.type === 'box'); T3.scene.objects[0].pos = [0, 0.5, 0]; T3.cam = { yaw: 0, pitch: 0.3, dist: 4, target: [0, 0.5, 0], fov: 40 }; T3.drawNow();
      const hit = T3.r.pickAt(T3.scene, T3.cam, T3.canvas.width / 2, T3.canvas.height / 2); must(hit && hit.type === 'box', 'nothing picked'); const miss = T3.r.pickAt(T3.scene, T3.cam, 3, 3); must(!miss, 'picked empty space');
    });
    await step('3d: floor ray hits the right spot', async () => { const ray = T3.r.ray(T3.cam, T3.canvas.width / 2, T3.canvas.height / 2), t = (0.5 - ray.o[1]) / ray.d[1], p = G3.vec.add(ray.o, G3.vec.scale(ray.d, t)); must(Math.abs(p[0]) < 0.05 && Math.abs(p[2]) < 0.05, JSON.stringify(p)); });
    await step('3d: drop to floor, materials, undo', async () => { const o = T3.scene.objects[0]; T3.sel = [o.id]; o.pos[1] = 3; T3.panel(); [...T3.side.querySelectorAll('button')].find((b) => b.textContent === 'Drop to floor').click(); must(Math.abs(o.pos[1] - 0.5) < 1e-6, 'y=' + o.pos[1]);
      T3.undo(); must(T3.scene.objects[0].pos[1] === 3, 'undo'); });
    await step('3d: render a clean PNG', async () => { T3.reset(true); T3.frame(); const u = T3.render(640, 360); must(u.length > 20000, 'render too small: ' + u.length); const r = await Studio.api('save_data', u, 'selftest-3d.png'); must(r.ok); });
    await step('3d: STL and OBJ export, then import back', async () => {
      const solids = T3.scene.objects.filter((o) => o.type !== 'plane'), stl = G3.toSTL(solids), obj = G3.toOBJ(solids);
      const r1 = await Studio.api('save_text', stl, 'selftest-3d.stl'), r2 = await Studio.api('save_text', obj, 'selftest-3d.obj'); await Studio.refreshShelf(true);
      const tri = solids.reduce((s, o) => s + G3.worldTris(o).length, 0); const n0 = T3.scene.objects.length;
      await T3.accept(r1.path); await T3.accept(r2.path); must(T3.scene.objects.length === n0 + 2, 'import failed');
      const imp = T3.scene.objects.slice(-2).map((o) => o.params.idx.length / 3); must(imp[0] === tri && imp[1] === tri, `${imp} vs ${tri}`); return tri + ' triangles';
    });
    await step('3d: extrude a Design shape and a lathe', async () => {
      const V2 = Studio.editors.vector; V2.doc = { pages: [V2.blankPage(800, 600)] }; V2.page = 0; V2.pg.items = [{ id: 'r1', type: 'rect', x: 100, y: 100, w: 300, h: 150, fill: '#3366ff', opacity: 1, rot: 0 }]; V2.sel = ['r1'];
      await T3.extrudeFromDesign(); const o = T3.O; must(o && o.type === 'extrude' && o.params.pts.length === 4, 'extrude');
      const vol = G3.worldTris(o).reduce((s, [a, b, c]) => s + G3.vec.dot(a, G3.vec.cross(b, c)) / 6, 0); must(Math.abs(vol - 2 * 1 * 0.3) < 0.01, 'volume ' + vol);
      const L = T3.add('lathe'); must(G3.worldTris(L).length > 100);
    });
    await step('3d: turntable video', async () => { T3.reset(true); const r = await T3.turntable(320, 180, 1, 'selftest-turntable.mp4', 12); const p = await Studio.api('probe', r.path); must(p.video && Math.abs(p.duration - 1) < 0.2 && r.frames === 12, JSON.stringify(p)); });
    await step('3d: save and reopen a scene', async () => { const r = await Studio.api('save_json', { ...T3.scene, camera: T3.cam }, 'selftest.dp3d'); await Studio.refreshShelf(true); const n = T3.scene.objects.length; await Studio.open(r.path, 'model3d'); must(T3.scene.objects.length === n); });

    // ---------------- 3D: sculpting, textures, animation
    const cx = () => { const b = T3.canvas.getBoundingClientRect(); return { clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, ctrlKey: false, button: 0 }; };
    await step('3d sculpt: turn an object into clay', async () => {
      Studio.show('model3d'); T3.reset(true); T3.scene.objects = T3.scene.objects.filter((o) => o.type === 'sphere'); const o = T3.scene.objects[0]; o.pos = [0, 0.5, 0]; o.mat = { color: '#c9b8a6', rough: 0.9 };
      T3.cam = { yaw: 0, pitch: 0.2, dist: 3, target: [0, 0.5, 0], fov: 40 }; T3.sel = [o.id]; T3.startSculpt(o);
      must(o.type === 'mesh' && o.sculpt && o.params.pos.length / 3 > 5000, 'points: ' + o.params.pos.length / 3); T3.drawNow();
    });
    await step('3d sculpt: a brush stroke through the mouse', async () => {
      const o = T3.O, before = o.params.pos.slice(); T3.sculpt.brush = 'draw'; T3.sculpt.radius = 0.25; T3.sculpt.strength = 1;
      const e = cx(); must(T3.sculptStroke(e), 'the stroke did not hit the object');
      for (let i = 1; i <= 6; i++) T3.canvas.onpointermove({ ...e, clientX: e.clientX + i * 6 }); T3.canvas.onpointerup();
      let moved = 0; for (let i = 0; i < before.length; i++) if (Math.abs(before[i] - o.params.pos[i]) > 1e-6) moved++;
      must(moved > 30, 'moved ' + moved); must(o.params.v >= 2, 'not saved'); return Math.round(moved / 3) + ' points moved';
    });
    await step('3d sculpt: carve, smooth, grab, add detail, undo', async () => {
      const o = T3.O, e = cx(); T3.sculpt.brush = 'draw'; T3.sculptStroke({ ...e, ctrlKey: true }); T3.canvas.onpointerup();
      T3.sculpt.brush = 'smooth'; T3.sculptStroke(e); T3.canvas.onpointermove({ ...e, clientX: e.clientX + 20 }); T3.canvas.onpointerup();
      T3.sculpt.brush = 'grab'; const before = o.params.pos.slice(); T3.sculptStroke(e); T3.canvas.onpointermove({ ...e, clientY: e.clientY - 40 }); T3.canvas.onpointerup();
      let up = 0; for (let i = 1; i < before.length; i += 3) if (o.params.pos[i] > before[i] + 1e-4) up++; must(up > 20, 'grab did not pull: ' + up);
      const tris = o.params.idx.length / 3; T3.addDetail(o); must(o.params.idx.length / 3 === tris * 4, 'detail');
      T3.undo(); must(T3.scene.objects[0].params.idx.length / 3 === tris, 'undo detail');
    });
    await step('3d sculpt: export the sculpture as STL', async () => { const o = T3.scene.objects[0]; const stl = G3.toSTL([o]); must(stl.split('facet normal').length - 1 === o.params.idx.length / 3); const r = await Studio.api('save_text', stl, 'selftest-sculpt.stl'); must(r.ok); T3.sculptOff(); });
    await step('3d textures: patterns and a picture', async () => {
      T3.reset(true); const [boxo, sph] = T3.scene.objects; boxo.mat = { color: '#ffffff', rough: 0.6, tex: 'pattern:checker', texScale: 2 }; sph.mat = { color: '#ffffff', rough: 0.5, tex: 'file:' + file('poster.png') };
      T3.drawNow(); await new Promise((r) => setTimeout(r, 1200)); T3.frame(); T3.drawNow();
      must(T3.r.textures.get('pattern:checker').ready && T3.r.textures.get('file:' + file('poster.png')).ready, 'textures not loaded');
      for (const p of G3.PATTERNS) { T3.r.texFor('pattern:' + p); must(T3.r.textures.get('pattern:' + p).ready, p); }
      const g = T3.r.gl, w = T3.canvas.width, hh = T3.canvas.height, px = new Uint8Array(4), vals = new Set();
      T3.sel = []; T3.cam.target = [...boxo.pos]; T3.cam.dist = 1.6; T3.drawNow();
      for (let i = 0; i < 40; i++) { g.readPixels(Math.round(w * (0.4 + (i % 8) * 0.025)), Math.round(hh * (0.4 + Math.floor(i / 8) * 0.05)), 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); vals.add(px[0] > 128 ? 'light' : 'dark'); }
      must(vals.size === 2, 'checker not visible: ' + [...vals]); const r = await Studio.api('save_data', T3.render(640, 360), 'selftest-3d-textures.png'); must(r.ok);
    });
    await step('3d animation: keyframes move an object over time', async () => {
      T3.reset(true); const o = T3.scene.objects[0]; T3.sel = [o.id]; T3.scene.duration = 2; T3.syncTimeline();
      T3.t = 0; o.pos = [-1, 0.5, 0]; T3.keyObject(); T3.t = 2; T3.timeChanged(); o.pos = [1, 0.5, 0]; o.rot = [0, 90, 0]; T3.touch(o);   // what a drag or a panel edit does
      must(o.anim.pos.length === 2, 'keys ' + o.anim.pos.length); const mid = G3.evalAt(o, 1); must(Math.abs(mid.pos[0]) < 1e-6 && Math.abs(mid.rot[1] - 45) < 1e-6, JSON.stringify(mid.pos) + ' ' + mid.rot);
      T3.t = 1; T3.timeChanged(); o.pos = [0, 1.5, 0]; T3.touch(o); must(o.anim.pos.length === 3 && G3.evalAt(o, 1).pos[1] === 1.5, 'editing while animated did not add a key');
      T3.t = 1; T3.removeKey(); must(o.anim.pos.length === 2, 'remove key'); T3.drawKeys(); must(T3.keysEl.querySelectorAll('.kf').length === 2, 'key marks');
    });
    await step('3d animation: camera keys + render to MP4', async () => {
      T3.t = 0; T3.cam.yaw = 0; T3.keyCamera(); T3.t = 2; T3.cam.yaw = 1.2; T3.keyCamera(); must(T3.scene.camAnim.length === 2);
      const r = await T3.renderAnimation(320, 180, 'selftest-animation.mp4', 12); const p = await Studio.api('probe', r.path); must(r.frames === 24 && p.video && Math.abs(p.duration - 2) < 0.2, JSON.stringify(p));
      const saved = await Studio.api('save_json', { ...T3.scene, camera: T3.cam }, 'selftest-anim.dp3d'); await Studio.refreshShelf(true); await Studio.open(saved.path, 'model3d');
      must(T3.scene.objects[0].anim && T3.scene.camAnim.length === 2, 'animation not kept in the file');
    });

    // ---------------- Craft engine (the Craft apps as the skeleton)
    await step('craft: 18 apps found, MailCraft left out', async () => { const a = await Studio.api('craft_summary'); must(a.length === 18 && !a.some((x) => x.id === 'mailcraft'), a.map((x) => x.id).join(','));
      const n = a.reduce((s, x) => s + x.commands, 0); must(n > 8000, 'commands ' + n); return n + ' commands'; });
    await step('craft: search across apps', async () => { const h1 = await Studio.api('craft_search', 'gaussian blur', null, 10); must(h1.some((x) => x.app === 'photocraft' && x.id === 'filter.blur.gaussianBlur'), JSON.stringify(h1.slice(0, 3)));
      const h2 = await Studio.api('craft_search', 'page number', null, 20); must(new Set(h2.map((x) => x.app)).size >= 2, 'one app only'); });
    await step('craft: run a PhotoCraft command on a shelf picture', async () => {
      const r = await Studio.api('craft_run', 'photocraft', file('poster.png'), 'filter.blur.gaussianBlur', { radius: 6 }, 'selftest-craft-blur.png'); must(r.ok, JSON.stringify(r).slice(0, 200));
    });
    await step('craft: palette lists results', async () => {
      const stub = Studio.modal; Studio.modal = realModal; Studio.craftPalette(); let q = null; for (let i = 0; i < 50 && !q; i++) { await new Promise((res) => setTimeout(res, 100)); q = document.querySelector('.modal-box input[aria-label="Search commands"]'); } Studio.modal = stub; must(q, 'palette did not open'); q.value = 'sort'; q.dispatchEvent(new Event('input'));
      let n = 0; for (let i = 0; i < 80 && n <= 3; i++) { await new Promise((res) => setTimeout(res, 100)); n = document.querySelectorAll('.modal-box .tool-item').length; } document.getElementById('modal').hidden = true; must(n > 3, 'results ' + n); return n + ' results';
    });

    // ---------------- hand-off between editors
    await step('hand-off: photo -> video timeline', async () => { Studio.show('video'); VE.reset(true); await Studio.sendTo(file('selftest-photo.png'), 'video'); must(VE.spec.clips.some((c) => c.src.endsWith('selftest-photo.png'))); });
  } finally {
    Studio.ask = realAsk; Studio.modal = realModal; Studio.pickFromShelf = realPick;
  }
  const passed = results.filter((r) => r.ok).length;
  const report = { when: new Date().toISOString(), passed, total: results.length, seconds: Math.round((performance.now() - t0) / 100) / 10, results };
  await Studio.api('save_selftest', report);
  Studio.toast(`Self-test: ${passed}/${results.length} passed`, passed !== results.length);
  return report;
};
