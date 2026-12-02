# Recon: DeskPilot Studio (one dashboard for every editing tool)

## Scope (agreed 2026-11-26)
- **Platform:** Windows desktop app, part of DeskPilot. Owner's own project.
- **Slice:** one dashboard that reaches every editing job - photo, illustration/vector, poster/layout,
  video, motion graphics, audio, PDF, Word, Excel, slides, 3D/CAD - with side-by-side tools, a shared
  asset shelf ("export here, open there") and staged agent teams (makers -> editors).
- **Approach (clean room):** we do NOT copy or embed Adobe / Affinity / DaVinci. We study what their
  tools do (public docs) and (a) open them side by side when installed, (b) drive the ArtCraft apps
  through their official AI connections, (c) fill gaps with our own features.

## Sources
| source | what it gives |
|---|---|
| ArtCraft apps' own MCP tool lists (read live via DeskPilot, 19 apps, ~990 tools) | exact capabilities we can drive |
| helpx.adobe.com (Photoshop, Illustrator, InDesign, Premiere Pro, After Effects, Audition, Acrobat) | feature list per job |
| affinity.serif.com (Affinity: Photo, Designer/vector, Publisher/layout in one app) | feature list |
| blackmagicdesign.com/products/davinciresolve (Cut, Edit, Fusion, Color, Fairlight, Deliver pages) and Fusion Studio | video/VFX/colour/audio feature list |
| this PC (installed-apps scan) | what can actually open here |

## Tool inventory (who does which job)
| job | ArtCraft (installed) | Adobe | Affinity | Blackmagic | Windows |
|---|---|---|---|---|---|
| Photo editing / retouch | PhotoCraft | Photoshop | Affinity (Photo persona) | Resolve Color page | Photos, Paint |
| Photo develop / batch | LightCraft | Lightroom | Affinity (Develop) | - | Photos |
| Illustration / vector | VectorCraft | Illustrator | Affinity (Designer persona) | - | - |
| Poster / layout / brochure | DesignCraft | InDesign | Affinity (Publisher persona) | - | - |
| UI / screen design | FigCraft | (XD, retired) | - | - | - |
| Video editing | FilmCraft | Premiere Pro | - | Resolve Cut/Edit | Clipchamp |
| Motion graphics / VFX / compositing | EffectCraft | After Effects | - | Resolve Fusion, Fusion Studio | - |
| 2D animation | AniCraft | Animate | - | - | - |
| Audio | SoundCraft | Audition | - | Resolve Fairlight | - |
| PDF | PdfCraft | Acrobat | Affinity (PDF edit) | - | - |
| Word documents | WordCraft | - | - | - | Word (if Office) |
| Spreadsheets | GridCraft | - | - | - | Excel (if Office) |
| Slides | DeckCraft | - | - | - | PowerPoint (if Office) |
| 2D CAD / 3D CAD | CADCraft / SolidCraft | - | - | - | - |
| 3D materials / textures | MaterialCraft / TextureCraft | Substance | - | - | - |

## Screens (S)
| ID | screen | purpose | key components | states |
|---|---|---|---|---|
| S01 | Studio dock (left sidebar) | the always-there bar of tools, grouped by job | category headers, tool tiles (installed / get it), search | installed, not installed, running, agent-working |
| S02 | Layout bar | put tools side by side | layout buttons 1 / 2 / 3 / 4 / focus, "tile open tools" | no tools open, 1..4 open |
| S03 | Asset Shelf | every file of the project in one place | thumbnails, type badges, "Open in" menu, drop zone, refresh | empty, filled, file being written |
| S04 | Open-in menu | send a file to the right tool | tools that handle the type, ordered by best fit | none installed for type |
| S05 | Agents panel | see agent teams at work | stage lanes (makers -> editors), per-agent status, results | idle, running, done, failed |
| S06 | Project picker | switch / create projects | list, new | first run (no projects) |

## Flows (F)
- **F01 Photo -> video in one move:** S01 open PhotoCraft -> edit -> export to project -> S03 file appears
  -> S04 "Open in FilmCraft" -> video tool opens with the file. Happy path: 3 clicks after export.
- **F02 Side by side:** S01 open two tools -> S02 "2 side by side" -> both tiled next to the dock.
- **F03 Agent team (motion graphic):** AI plans stages -> stage 1 makers create elements into the shelf
  (background, logo, titles) -> stage 2 editors take them and assemble/animate -> S05 shows lanes -> result in S03.
- **F04 Any file in:** drag a file onto S03 -> it is in the project -> open in any tool.
- edges: tool not installed (offer the official download page), file type no tool can open, a tool busy,
  low memory (open fewer tools at once), the PC locked/paused (DeskPilot rules).

## Components
dock tile (icon, name, state dot), category header, layout button, asset card (thumb, name, type, size,
time, open-in), menu, agent lane card, toast, empty state, search box.

## Data model (inferred, ours)
- **Tool** id, name, vendor, jobs[], exe path(s), opens[ext], drive = mcp | ui | open-only, official_url. (high)
- **Project** name, folder, created. (high)
- **Asset** path, type (from ext), size, modified, made_by (tool/agent). (high)
- **Job** = DeskPilot task: stages[] of agents[] of steps, state, results. (high, exists in DeskPilot)

## Cannot be cloned (skip)
- Adobe / Affinity / Blackmagic programs themselves, their code, brands, plug-ins and licensed content (fonts, stock, LUT packs).
- Embedding their windows inside ours (no supported API); we place them side by side instead.
- Agent control of Adobe/Affinity/Resolve beyond the screen: they have no open AI connection here
  (Resolve's external scripting needs the paid Studio edition). Agents use DeskPilot's background
  clicks/typing on them; ArtCraft apps get full, exact control.

## Size
6 screens, 4 flows, 4 entities. Hard parts: window placement across many apps, low memory (4 GB),
cross-app file handoff, staged agents. Full feature parity with every pro suite = XL (years);
this Studio slice = **M**.
