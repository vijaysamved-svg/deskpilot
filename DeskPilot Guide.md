# DeskPilot: the complete guide

*Version 0.6 · updated 1 December 2026 · for Windows 10 and 11*

---

## 1. What DeskPilot is, in one minute

DeskPilot is a toolkit that lets **any AI assistant work on your Windows PC**: see the screen, click and
type, manage files, read photos, videos and documents, drive creative apps, and run **teams of agents**
that do several jobs at the same time. It also includes **DeskPilot Studio**, a creative workspace with
**eight built-in editors** (photo, design, video, motion graphics, audio, PDF, Word documents and
spreadsheets), so editing work does not need Adobe, Affinity or DaVinci installed.

It has three parts:

| Part | What it is | How you start it |
|---|---|---|
| **DeskPilot** (the AI connection) | A background program that gives an AI app 57 tools to use your PC | Your AI app starts it automatically once connected |
| **DeskPilot Desk Agents** | A slim window on the left of the screen: the AI helpers, projects, the Asset shelf, PilotInspect and buttons for the two studios | `deskpilot-agents.exe` |
| **DeskPilot Editing Studio** | One window holding the photo, design, video, motion, audio and 3D apps (PilotPhoto, PilotLight, PilotVector, PilotDesign, PilotFrame, PilotCAD, PilotFilm, PilotFX, PilotAnimate, PilotSound, PilotTexture, PilotMaterial, Studio 3D) | `deskpilot-editing.exe` |
| **DeskPilot Writing Studio** | One window holding the document apps (PilotWord, PilotPDF, PilotGrid, PilotDeck) | `deskpilot-writing.exe` |

All three share the same **projects folder**, so a file made by you, by an agent or by any app is
immediately available everywhere else.

---

## 2. What is in this zip

| Item | What it is |
|---|---|
| `DeskPilot Guide.md` / `.html` | This guide (open the `.html` one in a browser for the nicest view) |
| `README.md` | Short technical overview for developers |
| `SKILL.md` | The playbook an AI reads to learn how to use DeskPilot well |
| `Setup DeskPilot.bat` | **Recommended installer:** installs DeskPilot, its helper engines, connects it to your AI apps and installs the skill |
| `Install DeskPilot.bat` | Minimal installer (DeskPilot only) |
| `setup.ps1`, `install.ps1` | The scripts behind the two installers (`-DryRun` shows what would change, `-Uninstall` removes it) |
| `pyproject.toml` | The list of libraries DeskPilot needs (Python 3.12) |
| `deskpilot\` | The program itself (see section 14 for each file) |
| `deskpilot\studio\suite\` | The editors' screens (HTML, CSS, JavaScript) |
| `replica\` | The planning notes used to build Studio: feature map (`recon.md`, `features.csv`) and build log |

---

## 3. Install and connect

1. Right-click the zip, choose **Extract All**.
2. Double-click **Setup DeskPilot.bat**. It:
   - installs DeskPilot to `%LOCALAPPDATA%\Programs\DeskPilot` (no administrator rights needed);
   - installs the helper engines (FFmpeg, Ghostscript, Pandoc, 7-Zip, ripgrep) through `winget`;
   - connects DeskPilot to every AI app it finds (Claude Desktop, Claude Code, ChatGPT desktop, Cursor,
     VS Code Copilot, Windsurf, Gemini CLI, LM Studio...);
   - adds Start menu items: *Pause DeskPilot*, *Resume DeskPilot* and *DeskPilot activity log*.
3. Restart your AI app. Ask it: *"Run deskpilot_doctor"*. It reports what works and how to fix anything missing.

**Needs:** Windows 10/11, `uv` (`winget install astral-sh.uv`). Python and the libraries are fetched automatically.

**Connecting an app by hand:** the command is
`%LOCALAPPDATA%\Programs\DeskPilot\.venv\Scripts\deskpilot.exe`. For apps that need a web address,
run `deskpilot.exe --http` and use `http://127.0.0.1:8765/mcp`.

---

## 4. How it works (the big picture)

```
 You ──ask──▶ AI app (Claude, ChatGPT, Cursor...)
                  │  MCP (the open tool standard)
                  ▼
            DeskPilot  ── 57 tools ──┬── Windows: screen, mouse, keyboard, windows, files, commands
                  │                  ├── Media engines: FFmpeg, Whisper, Ghostscript, Pandoc, Tesseract
                  │                  ├── Pilot apps (through their own AI connections)
                  │                  ├── Studio editors engine (video, motion, audio, photo, PDF, Word, Excel)
                  │                  └── Agent teams (many workers at once)
                  ▼
     Projects folder  D:\DeskPilot Studio\Projects\<project>   ◀── shared "Asset Shelf"
                  ▲
   Desk Agents + Editing Studio + Writing Studio (what you see and use yourself)
```

- **MCP** is the open standard that lets an AI app use outside tools. DeskPilot is an MCP server.
- The AI **plans**; DeskPilot **acts** and reports back in compact text (cheap on AI credits).
- **Agents** are parallel workers. The AI gives DeskPilot a list of steps; DeskPilot splits it into
  agents that run at the same time, shows their progress live, and returns one report.
- The **editors engine** is shared: the same code renders a video whether you click *Export* in the
  editor or an agent calls `editors_make`. So what an agent makes, you can open and keep editing.

---

## 5. All 57 tools, by group

### See the PC (cheapest first)
| Tool | What it does |
|---|---|
| `describe_screen` | Text list of open windows and the buttons, fields and links of the active window, with positions. Much cheaper than a picture |
| `screenshot` | Small JPEG of the screen or one window, even when other windows cover it |
| `list_windows` | Every open window with its position and size |
| `pc_status` | CPU, memory, disk, battery and uptime |
| `list_processes` | The apps using the most memory |

### Control the PC
| Tool | What it does |
|---|---|
| `click_element` | Presses a button, link, menu or checkbox **by its name**, in the background, without moving your mouse |
| `set_text` | Fills a field or editor by name, in the background, any language |
| `click` / `drag` / `scroll` | Real mouse actions at a point |
| `type_text` | Types into the focused field (any language and emoji) |
| `press_keys` | Shortcuts such as `ctrl+s`, `alt+tab`, `win+e` |
| `focus_window` | Brings a window to the front |
| `launch_app` | Opens an app by its Start menu name |
| `open_target` | Opens a file, folder or web address with its default app |
| `clipboard` | Reads or sets the clipboard text |

### Files and commands
| Tool | What it does |
|---|---|
| `find_files` | Finds files by name (your user folder and D:/E: by default) |
| `search_in_files` | Finds text inside files (very fast, uses ripgrep) |
| `read_file` / `write_file` | Reads or creates text files (never overwrites unless asked; never writes in system folders) |
| `archive` | Zips or unzips (.zip, .7z, .rar...) |
| `convert_file` | Converts images and documents (md, docx, html, odt, rtf, epub...) |
| `run_command` | Runs a PowerShell command; dangerous commands are blocked |

### Understand media (works even for AIs that cannot see pictures)
| Tool | What it does |
|---|---|
| `view_image` | The picture plus size and camera details; `ocr=True` also reads text in it |
| `view_video` | One contact-sheet image of key frames with timestamps, plus length, resolution and subtitles; can add a transcript |
| `transcribe` | Speech to text from audio or video, offline, with timestamps, many languages |
| `read_document` | Text of PDF, Word, PowerPoint, Excel (cell by cell), txt, csv, json, odt, rtf, html, epub |
| `watch_screen` | Watches the screen or a window for a few seconds and returns one contact sheet of what happened |

### Guide you (when you want to learn or click yourself)
| Tool | What it does |
|---|---|
| `show_highlight` / `highlight_element` | Red box and note on your screen pointing at something; clicks pass through |
| `show_steps` | Small always-on-top checklist that ticks off as you go |
| `show_message` | Short note in the bottom-right corner |
| `clear_guides` | Removes all highlights, checklists and notes |
| `get_shortcuts` | Keyboard shortcuts for Windows and common apps |

### Pilot apps (PilotPhoto, PilotVector, PilotFilm, PilotWord, PilotGrid, PilotDeck, PilotPDF, PilotSound, SolidCraft, PilotCAD...)
| Tool | What it does |
|---|---|
| `craft_apps` | Lists the Pilot apps installed |
| `craft_tools` | Lists one app's own AI tools (about 1,000 in total), or details of one |
| `craft_call` | Runs one of those tools; the app stays open so projects stay loaded |
| `craft_open` | Opens the app **on your screen** so you watch the AI work live |
| `craft_close` | Closes an app's AI connection to free memory |

### Agents
| Tool | What it does |
|---|---|
| `run_auto` | **Fastest:** give one flat to-do list; DeskPilot splits it into parallel agents itself |
| `run_agents` | Give named agents their own step lists; they run at the same time |
| `task_wait` | Waits for a task and returns its report |
| `task_status` / `task_results` | Live progress / the full report with every result and file |
| `cancel_task` | Stops a task |

### Studio (dock)
| Tool | What it does |
|---|---|
| `studio_tools` | Every editing app the Studio knows, by job, installed or not |
| `studio_project` | Creates or selects a project; returns its folder (the Asset Shelf) |
| `studio_shelf` | Lists the files in a project |
| `studio_open` | Opens an editing app (optionally with a file) and can lay apps out side by side |
| `studio_layout` | Arranges open editing apps side by side (1, 2, 3, 4 or auto) |
| `studio_launch` | Opens Desk Agents |

### Built-in editors (no other app needed)
| Tool | What it does |
|---|---|
| `editors_make` | Makes a finished file: `scene3d`, `raw`, `nodes`, `video`, `captions`, `motion`, `audio`, `photo`, `pdf` (with form `fields` and signature `ink`), `pdf_fields`, `doc`, `sheet`, `svg`, `sound`, `pdf_images`, `pdf_compress`. Saving to `.dpvideo`, `.dpmotion`, `.dpaudio` or `.dpvector` keeps it editable |
| `editors_formats` | The exact recipe (JSON spec) for each kind, with a working example |
| `editors_open` | Shows a file to you in the editors window, starting it if needed |

### Self-help and safety
| Tool | What it does |
|---|---|
| `deskpilot_doctor` | Self-check: paused or not, memory, disk, engines, Pilot apps, connected AI apps, with fixes |
| `deskpilot_guide` | The playbook: workflow, which tool when, examples, rules |
| `control_status` | Whether DeskPilot is paused and where the activity log is |

---

## 6. Agents: how teams work

- **Plan, then hand out.** The AI writes the steps. Each step is a DeskPilot tool (or a Pilot tool
  with `"app"`) and its arguments.
- **Automatic splitting (`run_auto`).** Steps in the same app or window stay together in order. Steps that
  need the real keyboard share one "screen" agent. Everything else runs at once. `"after": <step>` makes
  a step wait for another.
- **Stages (teams).** Give steps `"stage": 1` for **makers**, `"stage": 2` for **editors**, `"stage": 3` for
  **checkers**, and an optional `"role"`. A stage starts only when every earlier stage has finished.
  Example measured on this PC: 4 makers (poster, motion intro, music, script) → 1 editor (video) →
  1 checker (reviews the video), all done in about **4 seconds**.
- **Limits.** Up to 64 agents per task (500 steps); up to 16 at the same moment (default 6). Heavy jobs
  (speech-to-text, video renders, PDF renders) are limited by free memory, because running too many at
  once is slower, not faster.
- **One real mouse.** Agents that need the real mouse or keyboard take turns. Background clicks
  (`click_element`, `set_text`), files, commands and app tools run fully in parallel.
- **Live cursors.** Each agent has its own coloured cursor labelled with its name and current action.
  Your own mouse stays yours.
- **Seeing their apps.** `show_windows`: `auto` (bring forward / arrange), `front`, `tile` or `off`.
  It never steals your keyboard focus.
- **Reports.** Every task's results go to `D:\DeskPilot Studio\tasks\<task>\` with a `REPORT.md`. A live
  panel on screen shows progress and has an *Open results* button.

---

## 7. DeskPilot Desk Agents (the launcher)

A slim window docked on the left of the screen, with buttons that open the Editing Studio and the Writing Studio.

- **Tool dock by job:** photo, photo develop, illustration, poster and layout, UI, video, motion, animation,
  audio, PDF, Word, Excel, slides, CAD. Covers the Pilot apps, Adobe, Affinity, DaVinci Resolve and Fusion, and
  Microsoft apps.
  - Green dot = installed · blue dot = running · **AI** = agents can control it fully.
  - Apps you do not have are shown faded; nothing opens a website.
- **Search** box to find a tool fast.
- **Side by side (1 / 2 / 3 / 4 / Auto):** tiles the open editing apps next to the dock without stealing focus.
- **Asset shelf:** every file of the current project as a thumbnail. **Open in…** lists every app that
  can open that file type, best first, so a photo you just edited goes straight into the video editor.
- **Agents tab:** each agent job by stage (makers → editors → checkers), updated live.
- **Projects:** pick or create a project with the menu and **+** at the top.

---

## 8. DeskPilot Editing Studio and Writing Studio

Two windows, `deskpilot-editing.exe` (photo, design, video, motion, audio, 3D & CAD, compositing) and
`deskpilot-writing.exe` (documents, PDF, sheets, slides). Each holds its own Pilot apps inside it (Full), and
**Send to the other studio** (right-click a file) moves a file across without opening any app there. Each has a rail of editors on the left, the **Asset shelf** on the
right, and **Side by side** at the top to show two editors at once (or Shift-click an editor in the rail).

**Everywhere:**
- Click a shelf file to open it in the right editor; right-click for *Open in…*, *Add to…*, *Show in folder*.
- **Drag** a file from the shelf into any editor to add it there.
- Each editor has **Send to…** to pass its result to another editor in one click.
- `Ctrl+S` saves, `Ctrl+E` exports, `Ctrl+Z` / `Ctrl+Y` undo and redo.
- Files you or agents add to the project folder appear on the shelf by themselves within seconds.
- When an agent calls `editors_open`, the file opens in front of you.

### 8.1 Photo
Layered picture editing.
- **Layers:** picture, text and shape layers; show/hide, rename, opacity, 16 blend modes, move up/down,
  duplicate (`Ctrl+J`), merge down, flatten.
- **Tools:** Move `V`, Select `M`, Crop `C`, Brush `B`, Eraser `E`, Fill `G`, Text `T`, Rectangle `U`,
  Ellipse `O`, Colour picker `I`, Erase similar colour `W`. `[` and `]` change brush size, `X` swaps colours.
- **Adjust (non-destructive, per layer):** brightness, contrast, saturation, hue, blur, black & white,
  sepia, invert, plus looks (Auto, Vivid, Mono, Warm, Cool, Vintage, Fade, Drama). *Apply to pixels* makes it permanent.
- **Masks:** *Add mask* (limited to the selection if there is one) or a gradient mask (fade down/up/left/right, soft oval).
  *Paint the mask*: the Brush hides, the Eraser brings it back. Turn the mask off to compare, *Apply mask* to make it permanent.
- **Curves & levels:** black point, white point, midtones (gamma), and Shadows/Midtones/Highlights curves for all channels
  or red, green and blue separately, shown live. **Auto levels** fixes dull or dark photos in one click.
- **Colour grade…:** the same grading as the video editor (looks, exposure, contrast, saturation, temperature, tint, three colour wheels).
- **Camera RAW** (DNG, CR2, CR3, NEF, ARW, ORF, RW2, RAF, PEF and more): opening one shows **Develop RAW** with a live
  preview: white balance (as shot or auto), temperature, tint, exposure, highlights, shadows, contrast, saturation, sharpening.
  *Open in Photo* develops at full quality for editing; *Save 16-bit TIFF* keeps every bit of detail for print or archive.
- **Image:** rotate, flip, resize, canvas size, crop to selection; **Remove background** for flat backgrounds.
- **Text:** font, size, bold, italic, colour, alignment, outline, shadow, label box.
- **Save:** `.dpphoto` keeps layers; **Export** to PNG, JPG, WebP or PDF.

### 8.2 Design (illustration, posters, flyers, social posts, slides)
Vector design on pages.
- **Tools:** Select `V`, Rectangle `R`, Ellipse `E`, Triangle, Star `S`, Line `L`, Pen `P` (click points,
  double-click or Enter to finish, smooth curves), Text `T`, Image `I`.
- **Style:** fill, two-colour gradient (vertical or horizontal), outline, dashed outline, corner radius,
  opacity, drop shadow, star points; text font, size, bold, italic, alignment, letter spacing, line height, label box.
- **Arrange:** align to page, bring to front, send to back, duplicate (`Ctrl+D`), copy/paste, arrow keys to
  nudge, layer list with hide/show, **groups** (`Ctrl+G` group, `Ctrl+Shift+G` ungroup: click one member to pick the whole group).
- **Combine shapes:** select two or more shapes, then **Unite**, **Subtract** (cut the shapes on top out of the bottom one),
  **Intersect** (keep the overlap) or **Exclude** (keep everything except the overlap). Works on rectangles (also rounded),
  ellipses, stars, triangles and closed paths; the result is one shape with real holes that you can move, resize and style.
- **Pages:** add, duplicate, reorder, delete; sizes for A4 posters, social posts, stories, 16:9 slides,
  banners, US Letter, square art.
- **Templates:** Event poster, Social post, Slide deck, Business card.
- **Present:** full-screen slideshow (arrow keys, Esc).
- **Export:** PNG (one or all pages, 0.5×–2×), JPG, PDF (all pages), SVG (re-opens editable). `.dpvector` saves the project.

### 8.3 Video
Timeline video editing.
- **Tracks:** *Titles* (text and picture overlays), *Video* (photos, clips, colour slates in order), *Music*.
- **Edit:** drag to reorder, drag edges to trim, **Split** at the playhead (`S`), duplicate, delete, undo.
- **Per clip:** in/out, duration, speed (0.25×–4×), volume, mute, fill frame, slow zoom, brightness,
  contrast, saturation, fade in/out.
- **Transitions between clips:** fade, dissolve, fade through black or white, wipes, slides, smooth wipes,
  circle open/close, radial, zoom in, pixelize, diagonal; 0.2–3 seconds. Shown as an orange ramp on the timeline.
- **Titles:** text, font, size, colour, bold, shadow, box, position (left/centre/right, top/centre/lower
  third/bottom or exact pixels), start/end, opacity, fade.
- **Colour grade (per clip):** looks (Teal & orange, Warm film, Cool night, Bleach bypass, Vintage, Noir, Vivid), exposure,
  contrast, saturation, temperature, tint, and three **colour wheels** for shadows, midtones and highlights. The preview uses the
  exact same colour tables as the export. *Copy grade to all clips* matches a whole edit.
- **Auto captions (CC):** listens to the speech in your clips (offline, 11 languages or automatic) and writes timed captions on
  the Titles track, shown as `CC` blocks you can edit; optionally also saves an `.srt` subtitle file.
- **Music:** start, from/to, volume, fades, *Fit to video length*; or **generate** a music bed, pulse or whoosh.
- **Preview:** live playback (Space); **Quick preview** renders a small draft of the real result.
- **Sizes:** 1080p, 720p, vertical 9:16, square, 4:5, 4K; 24–60 fps.
- **Export MP4** (high, standard or small file). `.dpvideo` saves the timeline.

### 8.4 Motion (motion graphics)
Keyframe animation; the preview comes from the same engine that renders, so what you see is what you get.
- **Layers:** text, rectangle, ellipse, star, triangle, line, image; start/end time; hide; reorder.
- **Animate:** X, Y, scale, rotation, opacity, *reveal* (wipe-on), and **3D turn / 3D tilt** (the layer turns
  in depth and shows its mirrored back side). ◆ sets a keyframe at the playhead;
  dragging an animated layer adds a keyframe; − removes one; ✕ stops animating.
- **Easing:** ease, linear, in, out, back, bounce, elastic.
- **Motion paths:** *Draw path*, click points on the picture and press Enter; the layer glides along a smooth
  curve through them between its start and end times, optionally *turning along the path*.
- **Presets:** fly in (left/right/top), rise up, pop in, bounce in, fade in/out, spin in, wipe on, pulse, zoom out away,
  3D flip, card turn in, arc across.
- **Templates:** Title reveal, Lower third, Logo sting, Social countdown.
- **Scene:** colour, gradient or picture background; soundtrack.
- **Export:** MP4, animated GIF, or PNG still. **Send to Video** renders it and adds it to the timeline. `.dpmotion` saves it.

### 8.4b Nodes (compositing)
A node graph like Fusion: pictures flow through wires from left to right.
- **Sources:** Media (photo or video), Colour, Gradient, Text.
- **Operations:** Blur, Grade (the full colour grading), Transform (scale, position, rotate, opacity),
  **Chroma key** (removes a green or blue screen), Mask (soft oval or rectangle, inverted if you like).
- **Merge:** puts a foreground (fg) on a background (bg): over, add, multiply, screen, overlay, difference, lighten, darken.
- **Output:** the result. Drag from a node's right dot to another node's left dot to connect; click a wire to remove it.
  A connection that would make a loop is refused.
- **Preview** any node at any moment: select a node to see what it produces, or *Preview Output*.
- **Templates:** Green screen, Picture in picture, Title over blurred video, Spotlight (mask).
- **Export** MP4, GIF or a PNG still; **Send to Video** puts the result on the timeline. `.dpnodes` saves the graph.

### 8.4c 3D (modelling)
A built-in 3D workshop (its own WebGL engine, nothing to install).
- **Shapes:** box, sphere, cylinder, cone, torus, floor plane, and **lathe** (spin a profile: vases, glasses, bottles, chess pieces;
  edit the profile as "radius, height" lines). **Extrude a Design shape:** select a rectangle, ellipse or closed path (also the
  result of Unite / Subtract) in the Design editor and turn it into a solid with depth.
- **Move things:** drag an object to slide it on the floor, Alt-drag to lift it; arrow keys nudge. Exact position, rotation and
  scale in the panel; *Drop to floor*; duplicate (`Ctrl+D`), delete, undo.
- **Camera:** drag to orbit, right-drag (or Shift-drag) to pan, wheel to zoom; Perspective, Front, Side and Top views; *Frame* (`F`).
- **Materials:** colour, roughness, metal, opacity (glass) and glow, with presets (Plastic, Matte clay, Gold, Chrome, Copper, Glass,
  Rubber, Neon glow, Wood). **Lighting:** sun height, direction, colour and brightness, sky and ground light, background.
- **Sculpting:** select an object and press *Sculpt this object*: it becomes soft clay (6,000+ points). Brushes: **Draw** (build up),
  **Inflate**, **Smooth**, **Flatten**, **Pinch** (sharp creases) and **Grab** (pull a whole region). Hold **Ctrl** for the opposite
  (carve in / deflate); **Mirror X** sculpts both sides at once; `[` and `]` change the brush size, shown as an orange ring on the
  surface. *Add detail* splits every triangle in four for finer work; *Smooth all* evens the whole surface. Sculptures export to STL.
- **Textures:** each material can wrap a texture around the shape from all sides (works on every shape, sculptures and imported
  models): built-in Checker, Grid, Noise, Marble, Wood, Bricks, Stripes, or **any picture from the shelf**; *Texture scale* sets the
  tiling and the colour tints it.
- **Animation:** a timeline under the view. Pick a time, place the object, press **◆ Key object** (`K`); move to another time and move
  the object (it records a keyframe there by itself). Objects glide smoothly between keyframes (position, rotation, scale).
  **◆ Key camera** records camera moves; *Animated camera* looks through them while you scrub. Play with Space;
  **Export → Animation (MP4)** renders it. Keyframes are saved in the `.dp3d` scene.
- **Import** OBJ and STL models. **Export:** PNG render (any size), **turntable video** (a 360° spin as MP4), **STL** for 3D printing
  (1 unit = 10 cm) and **OBJ** for other 3D apps. `.dp3d` saves the scene. Agents can write scenes with `editors_make` kind `scene3d`.
- All shapes are closed, correctly-facing solids (checked by volume), so STL files print.

### 8.5 Audio
Multitrack sound editing.
- **Tracks:** add, rename, mute (M), solo (S), track volume, delete.
- **Clips:** waveforms, drag to move (up/down changes track), drag edges to trim, split (`S`), duplicate,
  volume, fades, speed, reverse.
- **Effects rack (per clip):** bass, mids and treble EQ, compressor, reverb, low cut, pitch (±12 semitones), gain and
  noise reduction, with presets (Voice clean-up, Podcast, Warm music, Big room, Phone call, Chipmunk, Deep voice).
  You hear EQ, compressor, reverb and pitch while playing; noise reduction is applied on export.
- **Record** from the microphone; **Generate** a music bed, low pulse, whoosh, beep or room tone.
- **Playback** with a level meter (Space).
- **Export mix:** MP3, WAV or M4A, optionally loudness-matched for streaming. `.dpaudio` saves the session.

### 8.6 PDF
- **Page grid:** click, Ctrl-click and Shift-click to select; drag to reorder; rotate left/right; duplicate; delete.
- **Combine:** insert pages from other PDFs or pictures (or drag them from the shelf).
- **Edit text on the page:** *Replace text* (drag a box over old text and type the new text: it is covered in white
  and rewritten), *Add text* and *White-out*. These are written **into the page itself** (real, searchable text),
  with size, bold, colour and cover colour.
- **Forms:** a PDF's own fields (text boxes, checkboxes) are listed in the panel and outlined on the page; fill them and
  *Save PDF* writes the values into the form.
- **✍ Sign:** draw your signature once (mouse, pen or finger), then click on the page to place it. It is drawn into the page
  as crisp vector ink with no box behind it. The signature stays only in the open window.
- **Comments:** text notes, highlights and boxes on top of the page; change text, size and colour; move by dragging.
- **Save PDF**, **Extract** selected pages, **Split** into one PDF per page, **Compress**, **To images**
  (PNG per page), **Text** (shows all text; can send it to Docs).

### 8.7 Docs (Word)
- Styles (normal, headings, quote, code), fonts, sizes, bold, italic, underline, strikethrough, text colour,
  highlight, alignment, bullet and numbered lists, indent, tables, images (also pasted), links, lines, clear formatting.
- **Find & replace** (`Ctrl+H`), with or without matching case.
- **✎ Suggesting (tracked changes):** turn it on and everything you type is marked green, everything you delete is crossed
  out in red instead of disappearing (deleting your own suggestion removes it). Each change is listed beside the page with
  *Accept* / *Reject*, plus *Accept all* / *Reject all*. Saved as real Word tracked changes, with author and time.
- **💬 Comments** (`Ctrl+Alt+M`) on selected text, shown in a column beside the page with *Edit* and *Resolve*. They are saved as
  real Word comments (author, initials, text) and come back when the file is opened again.
- Word and character count.
- Opens `.docx`, `.txt`, `.md`; saves `.docx`, `.html`, `.txt`, `.md`; **Print / PDF**.

### 8.8 Sheets (Excel)
- Grid with formula bar; type to edit, `F2` to edit in place, Enter/Tab/arrows to move, Shift+arrows to select,
  Delete clears, copy and paste (also to and from Excel).
- **Formulas:** `+ - * / ^ & %`, comparisons, ranges like `A1:B5`, **other sheets** like `Rates!A1` or
  `'Q1 sales'!A1:A5`, and SUM, AVERAGE, MIN, MAX, COUNT, COUNTA,
  MEDIAN, IF, AND, OR, NOT, ROUND, ABS, SQRT, POWER, INT, CONCAT, UPPER, LOWER, LEN, TODAY, SUMIF, COUNTIF.
  Errors show as `#DIV/0`, `#NAME?`, `#VALUE!`.
- **Format:** bold, fill colour, number, 2 decimals, currency, percent. **Σ Sum** below a column, sort A→Z / Z→A,
  insert/delete rows, several sheets (double-click a tab to rename).
- **Pivot table:** select your table (with its heading row) and choose what to group by, an optional second grouping for
  columns, the values and Sum / Count / Average / Largest / Smallest. It goes on a new sheet and, for Sum, Count and Average,
  is made of live formulas, so it updates when the data changes. Extra functions for this: SUMIFS, COUNTIFS, AVERAGEIF.
- **Chart:** bar, line or pie from the selection; save as PNG.
- The status bar shows sum, average and count of the selection.
- Opens and saves `.xlsx` and `.csv`.

---

## 9. Projects, the Asset Shelf and file types

- Every project is a folder: `D:\DeskPilot Studio\Projects\<project name>`. That folder **is** the Asset Shelf.
- Save every element there and every tool, every agent and both Studio windows can use it.
- Opening a file from another project switches the shelf to that project.

| File type | What it is | Opens in |
|---|---|---|
| `.png .jpg .webp .gif .bmp` | Pictures | Photo (or place in Design, Video, Motion, PDF, Docs) |
| `.svg` | Vector picture | Design |
| `.mp4 .mov .mkv .webm` | Video | Video |
| `.wav .mp3 .m4a .flac .ogg` | Sound | Audio (or Music track in Video) |
| `.pdf` | PDF document | PDF |
| `.docx .txt .md` | Documents | Docs |
| `.xlsx .csv` | Spreadsheets | Sheets |
| `.dpphoto` | Editable photo with layers | Photo |
| `.dpvector` | Editable design with pages | Design |
| `.dpvideo` | Editable video timeline | Video |
| `.dpmotion` | Editable motion graphics | Motion |
| `.dpaudio` | Editable audio session | Audio |
| `.dpnodes` | Editable node graph | Nodes |
| `.dp3d` | Editable 3D scene | 3D |
| `.obj .stl` | 3D models | 3D |
| `.dng .cr2 .cr3 .nef .arw .orf .rw2 .raf ...` | Camera RAW photos | Photo (Develop RAW) |

The `.dp…` files are plain JSON, so agents can write them and you can keep editing what an agent made.

---

## 10. The engines (what does the heavy lifting)

Stored in `D:\Tools\engines` (moved off C: on 28 November 2026; a link at
`%LOCALAPPDATA%\Filee\engines` still points there for the Filee app).

| Engine | Used for |
|---|---|
| **FFmpeg** | Video and audio: renders, mixing, waveforms, thumbnails, contact sheets |
| **Ghostscript** | PDF pages as pictures, PDF compression |
| **Pandoc** | Document conversion and reading |
| **Tesseract** | Text in images (Windows' own OCR is also used) |
| **Whisper** + speech model | Offline speech-to-text |
| **Pillow, pypdf, python-docx, openpyxl, Shapely, rawpy (LibRaw)** | Built into DeskPilot: pictures, PDF building and forms, Word and Excel files, shape geometry, camera RAW |

To keep engines somewhere else, set the environment variable `DESKPILOT_ENGINES` to that folder.

---

## 11. Safety and privacy

- **Pause any time:** *Pause DeskPilot* (desktop or Start menu); *Resume DeskPilot* turns it back on.
  While paused, every action is refused.
- **Emergency stop:** move the mouse hard into the **top-left corner** of the screen.
- **Off-limits windows:** password managers, Windows Security, sign-in and administrator prompts.
- **Blocked commands:** formatting drives, turning off antivirus, deleting system folders, shutting down and similar.
- **Never writes** inside Windows, Program Files or ProgramData.
- **Pilot app actions that send, delete or publish** (for example sending an email) need your explicit yes.
- **One save folder for the Pilot apps:** `D:\DeskPilot Studio` (or `Documents\DeskPilot Studio` without a D: drive).
  Change it in `%USERPROFILE%\.deskpilot\config.json`, for example
  `{ "craft_write_root": "D:\\MyWork", "craft_read_roots": ["%USERPROFILE%", "D:\\"] }`.
- **Activity log:** every action is recorded in `%USERPROFILE%\.deskpilot\audit.log`
  (Start menu → DeskPilot → *DeskPilot activity log*).
- **Everything runs on your PC.** Media, speech and editing never leave it.
- **Studio editors security:** strict Content-Security-Policy, no code evaluation (spreadsheet formulas use
  their own safe parser), a local-only server that accepts requests only from this PC with a secret token,
  and standard protective headers.
- **Accessibility:** every button and field has a readable name, cards, menus and dialogs work with the
  keyboard, text meets 4.5:1 contrast, and Windows *reduce motion* and *high contrast* settings are respected.

---

## 12. Where things are on this PC

| Path | What is there |
|---|---|
| `D:\DeskPilot` | The DeskPilot program (this zip's contents) and its Python environment `.venv` |
| `D:\DeskPilot\.venv\Scripts\deskpilot.exe` | The AI connection (MCP server) |
| `D:\DeskPilot\.venv\Scripts\deskpilot-agents.exe` | Desk Agents |
| `D:\DeskPilot\.venv\Scripts\deskpilot-editing.exe` | Editing Studio |
| `D:\DeskPilot\.venv\Scripts\deskpilot-writing.exe` | Writing Studio |
| `D:\DeskPilot Studio\Projects\` | Your projects (Asset Shelf) |
| `D:\DeskPilot Studio\tasks\` | Agent reports and results |
| `D:\Tools\engines\` | FFmpeg, Ghostscript, Pandoc, Tesseract, Whisper |
| `%USERPROFILE%\.deskpilot\` | Settings (`config.json`), pause flag, activity log, task records, editors error log |
| `%USERPROFILE%\.claude\skills\` | Skills for Claude (DeskPilot playbook, Replica, writing and design skills) |

---

## 13. Troubleshooting

| Problem | What to do |
|---|---|
| The AI says DeskPilot is not available | Restart the AI app; ask it to run `deskpilot_doctor` |
| Every action is refused | DeskPilot is paused: use *Resume DeskPilot* |
| Video, PDF or speech tools fail | `deskpilot_doctor` shows which engine is missing and how to install it |
| Renders are slow or fail with "memory" | Close browser tabs and unused apps; this PC has 4 GB of RAM. DeskPilot already runs heavy jobs one at a time when memory is low |
| Something looks wrong in the editors | See `%USERPROFILE%\.deskpilot\editors-errors.log` |
| You want to check everything still works | Run `D:\DeskPilot Studio\tests\run_selftest.py`: it opens the editors and runs 87 checks across all eight editors (report in `%USERPROFILE%\.deskpilot\selftest.json`) |
| An app opened by an agent closes when the AI session ends | Should not happen: apps are started through Windows Explorer so they belong to you |
| An Pilot app cannot save | It may only save inside `D:\DeskPilot Studio` (see section 11) |

---

## 14. What each program file does (for developers)

| File | Role |
|---|---|
| `deskpilot\server.py` | The MCP server: all 57 tools, the AI's instructions |
| `deskpilot\tasks.py` | Agents: planning, stages, parallel lanes, heavy-job limits, reports |
| `deskpilot\cursors.py`, `overlay.py` | Live agent cursors, highlights, checklists, progress panel |
| `deskpilot\craft.py` | Connection to Pilot apps (their own AI tools, live on-screen mode) |
| `deskpilot\media.py` | Pictures, video, speech, documents and OCR using the engines |
| `deskpilot\safety.py` | Pause, blocked commands, off-limits windows, protected folders, activity log |
| `deskpilot\doctor.py` | Self-check and playbook |
| `deskpilot\connect.py` | Connects DeskPilot to AI apps and installs engines |
| `deskpilot\shortcuts.py` | Keyboard shortcut lists |
| `deskpilot\studio\catalog.py` | The catalogue of editing apps (Pilot apps, Adobe, Affinity, Blackmagic, Microsoft) |
| `deskpilot\studio\core.py` | Projects, shelf, thumbnails, launching apps, side-by-side layout |
| `deskpilot\studio\app.py` | The Desk Agents window |
| `deskpilot\studio\studios.py` | The three tools, their apps, and the inbox between the studios |
| `deskpilot\studio\engine.py` | The editors engine: video, motion, audio, photo, PDF, Word, Excel, local media server |
| `deskpilot\studio\suite.py` | The editors window and its bridge to the engine |
| `deskpilot\studio\suite\*.js` | One file per editor (`photo`, `vector`, `video`, `motion`, `audio`, `pdf`, `docs`, `sheets`) plus the shell (`app.js`) |

---

## 15. What it cannot do (yet)

- **Adobe, Affinity and DaVinci are not included.** The dock links to their official sites; agents can drive
  them only by clicking, which is slower tha Pilot or the built-in editors.
- **3D is lighter than Blender.** No editing of individual points or faces, no 3D booleans, no painted UV textures, no bones or
  character rigs, no physics, and no shadows or ray tracing (lighting is real-time shading). For precise engineering parts use **SolidCraft**
  (parametric CAD) and **PilotCAD**, which DeskPilot's agents drive fully.
- **Built-in editors are lighter than the big professional apps.** Also missing: AI image generation (generative fill needs an
  image-generation model this PC cannot run), certified digital signatures (the signature tool draws your signature; it does
  not add a cryptographic certificate), particle and 3D effects in Nodes, and lens corrections for RAW.
- Not checked by hand yet: microphone recording, printing from Docs, and dragging files with a real mouse.

---

## 16. Glossary: what is what

| Word | Meaning |
|---|---|
| **AI app** | The assistant you talk to (Claude, ChatGPT, Cursor...) |
| **MCP** | Model Context Protocol, the open standard that lets AI apps use tools like DeskPilot |
| **Tool** | One action DeskPilot offers the AI (for example `click_element`) |
| **Agent** | A worker that runs a list of steps; several agents run at the same time |
| **Task** | One job made of agents; it has a report |
| **Stage** | A step in a team: makers (1), then editors (2), then checkers (3) |
| **Maker / editor / checker** | Agents that create elements / assemble them / review the result |
| **Project** | A folder of related files |
| **Asset Shelf** | The project folder shown as thumbnails, shared by every tool and agent |
| **Desk Agents** | The launcher: AI helpers, projects and the two studios |
| **Editing / Writing Studio** | The two windows that hold the Pilot apps |
| **Engine** | A helper program that does heavy work (FFmpeg, Ghostscript...) |
| **Pilot apps** | Our own creative apps (PilotPhoto, PilotVector, PilotFilm...), built from the open-source Craft apps and made ours, each with its own AI tools |
| **Keyframe** | A value at a moment in time; motion graphics move between keyframes |
| **Easing** | How a movement speeds up or slows down between keyframes |
| **Timeline** | The tracks in Video, Motion and Audio, read left to right in time |
| **Render / export** | Turning a project into a finished file (MP4, PNG, PDF...) |
| **OCR** | Reading text from a picture |
| **Contact sheet** | One image with several frames of a video side by side |
| **Pause flag** | The switch that stops DeskPilot from acting |
| **Activity (audit) log** | The record of every action DeskPilot took |
