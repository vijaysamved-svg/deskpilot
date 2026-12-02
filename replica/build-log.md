# Build log: DeskPilot Studio built-in editors

Clean-room build: every line written here from the recon map. No code, assets, names or copy from
Adobe, Affinity, Blackmagic or ArtCraft. Engines used: FFmpeg, Ghostscript, Pillow, pypdf, python-docx, openpyxl.

| ID | Date | Status | Notes |
|---|---|---|---|
| E0 shell | 2026-11-28 | done | Rail of 8 editors, project picker, shared asset shelf with thumbnails, side-by-side split, drag and drop between editors, agent open channel, error log. |
| E1 photo | 2026-11-28 | done | Layers (pixel, text, shape), blend modes, opacity, non-destructive adjustments and looks, brush, eraser, marquee, crop, fill, colour pick, flood erase and background removal, rotate, flip, resize, canvas size, undo, PNG/JPG/WebP/PDF export, .dpphoto projects. Missing: masks, healing, curves. |
| E2 design | 2026-11-28 | done | Shapes, star, triangle, line, pen with smooth curves, text, images (crop frame, rounded), gradients, outlines, dashes, shadows, align, order, pages, templates, present mode, PNG/PDF/SVG export (SVG round-trips). Missing: boolean path ops, groups. |
| E3 video | 2026-11-28 | done | Timeline (titles, video, music), trim, reorder, split, speed, volume, mute, fades, colour, fill, slow zoom, slates, generated music, live preview, draft render, MP4 export, .dpvideo. Missing: transitions between clips, keyframed overlays. |
| E4 motion | 2026-11-28 | done | Keyframed layers (x, y, scale, rotation, opacity, wipe), 7 easings, 12 animation presets, 4 templates, preview from the render engine, MP4/GIF/PNG, soundtrack, .dpmotion. Missing: paths, masks, 3D. |
| E5 audio | 2026-11-28 | done | Multitrack, waveforms, trim, split, move between tracks, fades, volume, speed, reverse, mute/solo, mic recording, generated sounds, Web Audio playback with meter, loudness-matched MP3/WAV/M4A mix. Missing: effects rack (EQ, compressor). |
| E6 pdf | 2026-11-28 | done | Page grid, drag reorder, rotate, delete, duplicate, insert PDFs/images, merge, extract, split, notes, highlights, boxes, compress, to images, extract text. Missing: editing existing PDF text, forms, signatures. |
| E7 docs | 2026-11-28 | done | Styles, fonts, sizes, bold/italic/underline/strike, colour, highlight, alignment, lists, indent, tables, images, links, word count, .docx open and save, .html/.txt/.md, print to PDF. Missing: tracked changes, comments, page headers. |
| E8 sheets | 2026-11-28 | done | Grid, formula bar, safe formula parser (no eval) with 25 functions, ranges, formatting, number formats, sort, insert/delete rows, copy/paste, multiple sheets, bar/line/pie charts, .xlsx/.csv. Missing: cross-sheet references, pivot tables. |
| A1 agents | 2026-11-28 | done | editors_make / editors_formats / editors_open MCP tools; staged team test (4 makers -> editor -> checker) finishes in about 4 s. |

Harder than expected: FFmpeg inherited the AI connection's input channel and hung inside the agent server
(fixed with an empty input for every child process); 2x upscaled zoom exhausted memory on a 4 GB PC
(replaced with scale-and-crop); ffmpeg's tone source is 1/8 volume (generated sounds are now measured and normalised).

Google developer guidance applied (web.dev / Lighthouse categories): strict Content-Security-Policy, no
eval or inline script, local server hardened (Host check against DNS rebinding, Origin check, nosniff,
no-referrer, same-origin resources), accessible names on icon buttons and fields, keyboard-operable cards,
menus and dialogs, text contrast of at least 4.5:1, reduced-motion and forced-colours support.

## Round 2 (2026-12-01): closing the gaps

| ID | Status | What was added |
|---|---|---|
| E1 photo | done | Layer masks (paint, selection, gradient), curves and levels per channel, auto levels |
| E2 design | done | Groups (Ctrl+G / Ctrl+Shift+G) |
| E3 video | done | 20 transitions between clips (FFmpeg xfade), overlap shown on the timeline |
| E4 motion | done | Motion paths (smooth curve, turn along path), 3D turn and tilt, 3 new presets |
| E5 audio | done | Effects rack: EQ, compressor, reverb, low cut, pitch, gain, noise reduction, 7 presets, live preview |
| E6 pdf | done | Replace text, add text and white-out written into the page content (searchable) |
| E7 docs | done | Find & replace |
| E8 sheets | done | References to other sheets (Rates!A1, 'Q1 sales'!A1:A5) |
| T1 tests | done | In-window self-test: 52 checks across all editors, all passing; engine tests 18/18; agent team test passing |

Fixed while testing: an open request could be taken by two windows (now handled once); timeline help text squeezed in side-by-side view.
Still open (larger): vector boolean operations, node compositing, colour-grading wheels and RAW, 3D scenes, AI features,
PDF forms and signatures, tracked changes, pivot tables.

## Round 3 (2026-12-01): pro features

| ID | Status | What was added |
|---|---|---|
| E3 video | done | Auto captions from speech (offline Whisper, timeline-aware, .srt export); colour grading per clip (looks, wheels, temperature, tint) with a preview that uses the same tables as the export |
| E1 photo | done | Colour grade dialog (shared with video) |
| E8 sheets | done | Live pivot tables (rows, optional columns, sum/count/average/max/min) plus SUMIFS, COUNTIFS, AVERAGEIF |
| E6 pdf | done | Form filling (text and checkboxes, kept as a real form) and a signature pad that draws vector ink into the page |
| E7 docs | done | Comments saved as real Word comments and read back |
| E2 design | done | Unite, subtract, intersect, exclude (Shapely) with compound shapes that keep their holes |
| T1 tests | done | Self-test now 62 checks, all passing; engine 18/18; comments round-trip; agent team passing |

Found and fixed while testing: the engines link at the old Filee folder crashed folder checks inside programs started by the Claude
app (now treated as missing); FFmpeg needed the colour-table path without a drive letter; the design page was tiny in side-by-side view.

## Round 4 (2026-12-01)

| ID | Status | What was added |
|---|---|---|
| E7 docs | done | Suggesting mode (tracked changes), accept / reject, saved as real Word revisions (w:ins / w:del) and read back |
| E9 nodes | done | New editor: compositing graph (media, colour, gradient, text, blur, grade, transform, chroma key, mask, merge with 8 modes, output) compiled to one FFmpeg graph; node preview, templates, loop protection |
| E1 photo | done | Camera RAW develop (LibRaw): camera/auto white balance, temperature, tint, exposure, highlights, shadows, contrast, saturation, sharpen; 16-bit TIFF export; RAW thumbnails on the shelf |
| T1 tests | done | Self-test 70 checks, all passing |

Fixed: the editors window opened an empty black console window (launched through a shortcut named with a random code); the
window apps are now registered as windowed programs. Highlight recovery darkened the whole RAW picture (LibRaw blend mode);
replaced with a tone curve. LibRaw ran out of memory once when Windows had under 0.1 GB of commit left.
Not built: a 3D modelling editor (SolidCraft / CADCraft cover 3D and are driven by DeskPilot).

## 3D editor (2026-12-01)

| ID | Status | What was added |
|---|---|---|
| E10 3D | done | Own WebGL2 engine (maths, shape builders, lit materials with roughness/metal/opacity/glow, picking, outlines, grid); box, sphere, cylinder, cone, torus, plane, lathe, extrude from Design; orbit/pan/zoom, views, drag on the floor; OBJ/STL import and export, PNG render, turntable MP4; .dp3d scenes; scene3d for agents |
| T1 tests | done | Self-test 80 checks, all passing; shape volumes checked against the formulas |

Found and fixed: torus and lathe faces pointed inwards (negative volume, would break 3D printing); imported meshes were re-serialised
every frame; the asset shelf squashed its cards into thin strips when a project had many files; transform boxes wrapped.

## 3D: sculpting, textures, animation (2026-12-01)

| ID | Status | What was added |
|---|---|---|
| E10 3D | done | Sculpting (welded dense meshes, draw / inflate / smooth / flatten / pinch / grab, invert, X symmetry, brush ring, add detail, smooth all, live GPU updates); triplanar textures (7 built-in patterns, pictures from the shelf, scale, tint); keyframe animation for objects and camera with a timeline, play, scrub and MP4 export |
| T1 tests | done | Self-test 87 checks, all passing (sculpt strokes through the real mouse handlers, textures visible on screen, animation interpolation, MP4 length) |

Notes: brush smoothing was measured by surface jaggedness (a quarter of before, below a clean sphere); a scene with sculptures keeps
fewer undo steps (15) to save memory.
