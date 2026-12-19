# DeskPilot Studio: the whole project, explained

Last updated: 9 December 2026. Owner: vijaysamved-svg. This repository is private; the Pilot app repositories are public (their licence allows it, and public builds are free).

## 1. The goal, in one paragraph

One Windows desktop app, **DeskPilot Studio**, with **every creative and office tool in one dashboard**: photo,
design, video, motion graphics, compositing, 3D, audio, PDF, Word and Excel. It is built from the **best
open-source tools**, each one **made fully ours** (our name and icon, works offline, no outside services,
no dependence on anyone's website, community chat or update server), **combined** so they work together, and
**tested** so it is reliable with no hidden bugs. AI agent teams (makers, editors, checkers) can drive
every tool through **DeskPilot**, our MCP server, while you watch or work side by side.

## 2. What exists today

### 2.1 DeskPilot (the AI connection), folder `deskpilot/`

An MCP server that gives an AI app **59 tools** to work on this PC:

| Group | What it does |
|---|---|
| See the PC | Screenshots of one window (never other screens), window lists, text on screen |
| Control the PC | Mouse, keyboard, windows, apps |
| Files and commands | Read, write and search files; run commands (safely) |
| Understand media | Image, video-frame and PDF-page understanding, speech to text (Whisper), OCR (Windows) |
| Guide you | On-screen pointers and steps when you want to learn or click yourself |
| Craft engine | `craft_apps`, `craft_tools`, `craft_call`, `craft_open`, `craft_find_command`, `craft_apply`: search and run about 9,800 commands of the creative engines |
| Agents | Teams of agents working at the same time (makers, editors, checkers) |
| Studio | Open files in the editors, make videos, PDFs, documents, sheets, 3D scenes |
| Safety | Pause switch, audit log, confirmation for anything that sends, deletes or publishes |

Main files: `server.py` (all tools), `craft.py` (finds the engines), `media.py` (OCR, speech, media),
`safety.py`, `overlay.py`, `tasks.py` (agent teams), `doctor.py` (self-check).

### 2.2 The three tools, folder `deskpilot/studio/`

DeskPilot is three programs: **Desk Agents** (`deskpilot-agents.exe`: AI helpers, projects, PilotInspect), the
**Editing Studio** (`deskpilot-editing.exe`: PilotPhoto, PilotLight, PilotVector, PilotDesign, PilotFrame, PilotCAD,
PilotFilm, PilotFX, PilotAnimate, PilotSound, PilotTexture, PilotMaterial, Studio 3D) and the **Writing Studio**
(`deskpilot-writing.exe`: PilotWord, PilotPDF, PilotGrid, PilotDeck). Each studio is one window with a rail of editors,
an **asset shelf**, **side by side** editing and **Send to...** between editors; **Send to the other studio** moves a
file from one studio to the other without opening any app there.

| Editor | Main tools |
|---|---|
| Photo | 26 tools (selections, brushes, heal, clone, gradient, text), layers, adjustments, History / Info / Histogram, RAW |
| Design | Vector drawing, booleans, posters, layouts, slides, SVG |
| Video | Timeline, transitions, titles, audio, colour grading, auto captions (speech to subtitles) |
| Motion | Keyframes, easing, layer effects (blur, glow, shadow, stroke, tint) |
| Nodes | Node compositing: keying, masks, merges |
| 3D | Shapes, extrude, lathe, sculpting, textures, animation, STL / OBJ |
| Audio | Waveform editing, effects, mixing |
| PDF | Acrobat-style "All tools": edit, OCR, true redaction, AES-256 passwords, forms, stamps, export to Word / text / HTML |
| Docs | Word documents with comments and tracked changes |
| Sheets | Excel workbooks |

Key files: `suite.py` (bridge between window and engines), `engine.py` (FFmpeg, Ghostscript, Pillow,
pypdf, python-docx, openpyxl, Shapely, rawpy), `craftlink.py` (the "nervous system" that talks to the
creative engines), `suite/*.js` (each editor), `suite/selftest.js` (91 checks run inside the real window).

**Ctrl+K** searches every engine command; **Craft apps** opens the current file in the full app.

## 3. The engines: Craft apps made ours ("Pilot apps")

The heavy engines come from the open-source Craft apps (github.com/storytold, **MIT OR Apache-2.0**).
We do not use them as they come. Each one goes through the same recipe:

1. **Choose**: open source with a permissive licence only.
2. **Make it ours**: our name and icon; the ArtCraft names and logos removed (their brand licence
   requires this for modified versions); no community chat, website, "more apps" or feedback links; no update
   checks; no online services; works fully offline.
3. **Keep what the licence asks**: their copyright lines, LICENSE files and authorship records stay,
   with a plain "based on ... by the ArtCraft team" note. Nothing claims their work as ours.
4. **Build and test** on GitHub (Windows), with their own test suite plus our tests. An app is done
   only when its build and tests pass.
5. **Connect** it to the Studio, the Ctrl+K palette and the agent teams.

| Our app | Based on | Backs the editor | Status (9 Dec 2026) |
|---|---|---|---|
| PilotPhoto | PhotoCraft | Photo | done: all tests pass (translations fixed); Studio uses it |
| PilotVector | VectorCraft | Design | built, in use; last fixes testing (format id, Windows test paths, user links open) |
| PilotFilm | FilmCraft | Video | done: all tests pass; installed, FilmCraft removed |
| PilotFX | EffectCraft | Motion | done: all tests pass (GPU tests skip on the build machine); Studio uses it |
| PilotPDF | PdfCraft | PDF | built, in use; translations fixed; 1 screen test re-checking |
| PilotWord | WordCraft | Docs | done: all tests pass; Studio uses it |
| PilotGrid | GridCraft | Sheets | done (Arabic caret: known Windows issue); installed, GridCraft removed |
| PilotDeck | DeckCraft | Design (slides) | done: all tests pass; installed, DeckCraft removed |
| PilotSound | SoundCraft | Audio | done: all tests pass; installed, SoundCraft removed |
| PilotDesign | DesignCraft | Design (page layout) | done: all tests pass; Studio uses it |
| PilotFrame | FigCraft | Design (interfaces) | done: all tests pass; Studio uses it |
| PilotLight | LightCraft | Photo (library, RAW) | done: all tests pass; installed, LightCraft removed |
| PilotAnimate | AniCraft | Motion (2D animation) | done: all tests pass |
| PilotCAD | CADCraft | 3D (2D CAD) | done: all tests pass |
| PilotTexture | TextureCraft | 3D (texturing) | done: all tests pass |
| PilotMaterial | MaterialCraft | 3D (materials) | done: all tests pass; installed, MaterialCraft removed |
| PilotInspect | Craft Anything | Home (inspection) | done (4 Linux-only tests skipped on Windows); installed, Craft Anything removed |
| PilotSolid (possible) | SolidCraft (tangency-labs, Apache-2.0) | 3D CAD | not started: its brand licence also covers the interface icons, which would be redrawn |

**Shared libraries, ours too:** the 17 apps share one library set. Our fork is
[`vijaysamved-svg/pilot-libs`](https://github.com/vijaysamved-svg/pilot-libs) (public, based on storytold/craft-libs,
MIT OR Apache-2.0). It holds a branded copy of each of the 29 upstream versions the apps pin (branch
`pilot-<upstream rev>`), so every app keeps exactly the library version it was tested with. Changed: the app and
suite names people see and the folders they create (settings in `PilotPDF` instead of `PdfCraft`, themes in
`DeskPilot	hemes`, agents in `Documents\DeskPilot\Agents`), the colour profile names written into images, the
program name written into Word, RTF and LaTeX files, and the upstream web addresses (they become `.invalid`
addresses that can never connect). Kept on purpose: file-format keys and internal ids, so files stay compatible.

Each Pilot app has its own **public** repository under `vijaysamved-svg` (`pilotfx`, `pilotphoto`, `pilotvector`,
`pilotfilm`, `pilotpdf`, `pilotword`, `pilotgrid`, `pilotdeck`, `pilotsound`, `pilotdesign`, `pilotframe`, `pilotlight`,
`pilotanimate`, `pilotcad`, `pilottexture`; `pilotmaterial` and `pilotinspect` follow).

### 3.1 The tools that do the work (folder `D:\DeskPilot\forks`, not in this repository)

| File | What it does |
|---|---|
| `rebrand.py` | Renames every brand name in all spellings, renames files, keeps borrowed library names (`filmcraft-color`, `craft_doc::Kind::VectorCraft` ...) and licence/credit lines, adds the "based on" note |
| `make_icons.py` | Draws our own app icons, DeskPilot mark and wordmark in every file name the code embeds |
| `repair_markers.py` | Repairs files where an early version of the rebrand removed special characters |
| `make_readme.py` | Our own front page for each Pilot repository (our icon, our screenshot, credits); removes the upstream app's screenshots |
| `fix_lock.py` | Repairs `Cargo.lock` so libraries downloaded from upstream keep their real names |
| `brand_libs.py` | Gives a shared-library checkout our names (only visible text, folder names and web addresses) |
| `fork_libs.sh` | Makes one branded commit of the shared libraries for each upstream version the apps pin (`revmap.txt`) |
| `repoint_libs.py` | Points an app's Cargo files at our fork, at the branded copy of the same version |
| `publish.ps1` | Switches off upstream workflows, adds our Windows build + tests, creates the public repo and pushes |
| `..\DeskPilot Studio\tests\pilot_shot.py` | Downloads a finished build, checks its CLI, opens it and screenshots only its window |

### 3.2 What "offline" means in each app

| | PilotFX | PilotPhoto | PilotVector | PilotFilm | PilotPDF |
|---|---|---|---|---|---|
| Community chat button / card removed | yes | yes | yes | yes | yes |
| Website / GitHub / feedback links removed | yes | yes | yes | yes | yes |
| "More apps" / community footer removed | yes | yes | (none) | yes | yes |
| Online update check off | yes | yes | yes | yes | yes |
| Help opens local docs | yes | (no web help) | (no web help) | (no web help) | (no web help) |
| Internet code compiled in | none | none | none | none (model download feature off) | none |
| Online plugin store / model downloads | off (install from a file) | none | none | off (feature not built) | none |

All 17 apps follow the same rules. Also switched off: PilotLight's denoise-model download (add the model from a
file), PilotInspect's referer to its upstream repository. Kept as optional: PilotFrame's and PilotInspect's AI
assistant and PilotFrame's collaboration, which connect only to a service the user picks with their own key and
never to the original authors. Web addresses that remain in the code are comments, documentation or test data:
they never connect.

### 3.3 Fixes found by testing (December 2026)

- Translations: the shared language files store each sentence by its original wording ("About PdfCraft"). Each
  build now gives them our app names first, so renamed sentences are translated again (PDF, Photo, Word, CAD, Texture).
- PilotVector: help texts named the native file format "pilotvector", which the app refuses; it is "vectorcraft".
  Links a person puts in their own document, and plug-in help pages, open again; only the app's own web links stay off.
- Tests that expected removed parts (community chat button, online updater) now check that they are gone.
- Windows-only differences in the upstream tests (button order, long `\?\` paths, 8.3 temp folder) handled.

## 4. Other open-source parts we use

FFmpeg (video), Ghostscript (PDF), Whisper (speech to text), Windows OCR, Pillow, pypdf, python-docx,
openpyxl, Shapely, rawpy, tifffile, pywebview (WebView2). More are added only where there is a real gap,
after checking licence, quality and maintenance.

## 5. Safety and privacy rules of the project

- Screenshots capture one app window only, never the user's other screens.
- Nothing is sent, deleted or published without the user's yes; DeskPilot has a pause switch and an audit log.
- No passwords, keys or personal data in the code or the repositories.
- GitHub work uses the vijaysamved-svg account only.
- Licences are respected: credits kept, brand marks of others removed.

## 6. How it is tested

- `tests/run_selftest.py` runs 91 checks inside the real Studio window (last full run: 85-88 of 91;
  the failures came from the PC running out of memory, 0.05-0.2 GB free of 4 GB, not from code bugs).
- Each Pilot app: its own Rust test suite on GitHub, updated where we changed behaviour.
- Each Pilot app: `pilot_shot.py` opens it and screenshots it.

## 7. Known limits

- **Memory**: 4 GB RAM is the biggest risk; 8-16 GB would make the Studio and the Pilot apps stable.
- **GitHub build minutes**: solved by making the Pilot app repositories public (unlimited free builds).
- **GitHub repo-creation limit**: GitHub refuses many new repositories in a short time; the last two wait for it.
- The upstream apps are alpha software; we fix what we find, and pull their fixes by re-running the recipe.

## 8. History (short)

1. DeskPilot MCP server: see, control and guide on the PC; agent teams.
2. DeskPilot Studio: one window with all editors, asset shelf, side by side.
3. Rounds of features: Photo tool column, Acrobat-style PDF tools, After Effects-style Motion,
   Nodes, RAW, captions, 3D with sculpting, textures and animation.
4. Craft engine link: 18 engines (MailCraft excluded), about 9,800 commands, Ctrl+K palette, agent tools.
5. Pilot apps: all 17 open-source engines rebranded and made offline; 15 building on public GitHub repositories,
   2 waiting for GitHub's limit; PilotFX built, runs and is screenshotted.

## 9. Where things are on this PC

| Path | What |
|---|---|
| `D:\DeskPilot` | This repository (DeskPilot + Studio) |
| `D:\DeskPilot\forks` | The Pilot app sources and the rebrand tools |
| `D:\DeskPilot\engines` | Finished Pilot app builds (downloaded from GitHub) |
| `D:\DeskPilot\backups` | Backup of the deleted free-seo-tracker (OpenRank) repository |
| `D:\DeskPilot Studio` | Projects, test scripts and screenshots |
| `C:\Users\admin\Desktop\DeskPilot.zip` | The packaged app (1 Dec 2026), also attached to this repository's first release |

## 10. Pilot apps inside the Studio (one tool)

- DeskPilot Studio finds our Pilot builds first (D:\DeskPilot\engines), the installed apps only as a fallback.
- Opening a Pilot app docks it: the Studio becomes a slim panel on the left, the app fills the rest; Pilot apps
  menu > Back to full Studio restores it.
- Memory guard: a Pilot app needs about 700 MB free. Before opening one the Studio asks the other Pilot apps it
  opened to close (the normal way, so each can ask to save), and refuses with a clear message if there is still
  not enough. An app that is already open is brought back, never started twice (12 copies at once crashed the PC).
- Measured: the Studio window opens in 2.9 s and uses about 330 MB (Python 125 MB, web view about 206 MB private).
