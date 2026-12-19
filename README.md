# DeskPilot

**New here? Open `DeskPilot Guide.html` for the full guide to every feature.** **Give this folder to any AI.** It reads `SKILL.md` and learns how to use DeskPilot. To install
everything, double-click **`Setup DeskPilot.bat`** (or run `setup.ps1`): it installs DeskPilot, the
helper programs it uses (FFmpeg, Ghostscript, Pandoc, 7-Zip, ripgrep via winget; `-NoEngines` skips
them), connects it to every AI app on the PC and installs the skill. `-DryRun` shows what it would
change, `-Uninstall` undoes it. Every AI that connects
also gets the playbook automatically (`deskpilot_guide`) and can check the PC (`deskpilot_doctor`).

One tool that lets **any AI** see your Windows PC, control it, and guide you through tasks.
It uses MCP, the open tool standard supported by Claude (Desktop and Code), ChatGPT desktop,
Cursor, VS Code Copilot, Windsurf, Gemini CLI, LM Studio and others, so one install works with all of them.

## Save time: automatic task splitting (`run_auto`)
The AI gives one flat to-do list; DeskPilot splits it into parallel agents by itself: steps in the
same app or window stay together in order, steps needing the real keyboard share one "screen" agent,
everything else runs at once. `after` makes a step wait for another. The report shows the time saved.
**Heavy jobs are limited automatically** to what the PC can take (measured on this 4 GB laptop:
3 speech-to-text jobs at once were 3.4x slower than one by one, so DeskPilot runs them one at a time
here and overlaps them with lighter work instead). Light work (apps, clicks, files, commands) is fully parallel.
Measured: 10-step office+media job 13% faster; 9 heavy media jobs 13% faster (was 242% slower before the limits).

## Agents: one command, many workers
The AI plans the job and hands it to several **agents** with `run_agents`. Each agent has its own list of
steps (any DeskPilot tool, or any Pilot app tool). They work **at the same time**, a live **panel**
on your screen shows each agent's progress, and when they finish the AI gets a **report**
(`task_wait`, `task_results`). Every result is saved in `D:\DeskPilot Studio\tasks\<task>\` with a `REPORT.md`
and an **Open results** button on the panel. `cancel_task` stops them; *Pause DeskPilot* stops everything.
Agents that use the mouse take turns (there is only one mouse); app, file and command work runs in parallel.

Example: one AI request -> agent *sheet* builds a budget in PilotGrid, agent *letter* writes a letter
in PilotWord, agent *finder* searches files, agent *desktop* works Calculator on screen. All 4 finished in 8 s.

## How many agents?
- **Any number of agents per task up to 64** (500 steps); **up to 16 work at the same moment** (default 6),
  the rest wait their turn (shown with a clock icon).
- **Heavy jobs** (speech-to-text, video, PDF renders) are further limited by the PC's free memory,
  because running too many at once is slower, not faster.
- **One real mouse/keyboard:** agents that need it take turns; background clicks and typing don't.

## Seeing the apps agents work in
`show_windows` on `run_agents` / `run_auto`: **auto** (default: one window is brought forward, several
are arranged side by side), **front**, **tile**, or **off** (stay fully in the background). It never takes
your keyboard focus. Each cursor shows only while its own window is visible at that spot - not over
other apps, minimized windows or other virtual desktops. Pilot apps run hidden unless you
`craft_open` them.

## Live agent cursors and background control
- **Every agent has its own coloured cursor with its name** ("calc: press Plus") that glides on screen
  to whatever it is working on. Clicks pass straight through; your own mouse stays yours.
- **Background clicking:** `click_element` presses buttons, menus and checkboxes through Windows UI
  Automation, **without moving your mouse or bringing the window to the front**. `set_text` fills
  fields and editors the same way. So agents can work in several windows at once while you work.
  When a control doesn't allow it, DeskPilot falls back to the real mouse and agents take turns.
- **Covered windows:** `screenshot(window_title=...)` captures a window even when others are on top
  (not when minimized).
- Tested live: one agent did 8 + 7 = in Calculator while another wrote a note in Notepad and a third
  photographed the covered Calculator; the real mouse did not move at all.

## Watch it live in the app
`craft_open("photocraft")` opens the app **on your screen** and connects to its window, so you watch the
AI and its agents work (layers appear, text is typed, colours change). Works with PilotPhoto, PilotWord,
PilotDeck, PilotVector and other Pilot apps that have a live control server.
Example: 4 agents built a CORE BOLT banner in PilotPhoto (gradient, shapes, title, colour) in 9 seconds.

## See photos, videos, audio and documents
Any AI can now take in media, cheaply, using engines already on the PC (FFmpeg, Whisper, Ghostscript,
pandoc from the Filee app; Windows' built-in OCR):
| Tool | What the AI gets |
|---|---|
| `view_image` | The picture (small JPEG) + size/format/camera details; `ocr=True` adds the text in it |
| `view_video` | ONE contact sheet of key frames with timestamps + length, resolution, codecs, subtitles; `transcribe_audio=True` adds what is said |
| `transcribe` | Speech to text from audio or video, offline, with timestamps |
| `read_document` | Text of PDF, Word, PowerPoint, Excel (cell by cell), txt/csv/json, and odt/rtf/html/epub/doc; `show_pages=True` shows PDF pages as pictures |
| `watch_screen` | What happens on screen (or in one window) over a few seconds, as one contact sheet |
AIs without vision get everything as text (OCR, transcripts, document text).

## Three tools: Desk Agents, Editing Studio, Writing Studio

DeskPilot installs three programs (Start menu and desktop shortcuts; in `.venv\Scripts`):

| Tool | Program | What is inside |
|---|---|---|
| **Desk Agents** | `deskpilot-agents` | The AI helpers, projects, the Asset shelf, PilotInspect, and buttons for the two studios |
| **Editing Studio** | `deskpilot-editing` | PilotPhoto, PilotLight, PilotVector, PilotDesign, PilotFrame, PilotCAD, PilotFilm, PilotFX, PilotAnimate, PilotSound, PilotTexture, PilotMaterial and Studio 3D |
| **Writing Studio** | `deskpilot-writing` | PilotWord, PilotPDF, PilotGrid and PilotDeck |

Each studio is one window that holds all its apps: one workspace per kind of work, each with a quick built-in
editor and its full Pilot app one click away **inside** the window (Full). An app starts the first time you open it
and then stays open in the background, so switching back is instant; on a small PC the oldest one is asked to
close when memory runs low. **Send to the other studio** (right-click a file) copies it into the other studio's
inbox; it lands in that studio's open project the next time it looks, without opening any app there. A file of
the other studio's kind (a PDF in the Editing Studio, a photo in the Writing Studio) is sent there the same way.

The workspaces: **Photo** (layers, brushes, crop, adjustments, background removal), **Design** (illustration,
posters, flyers, social posts), **Video** (timeline, titles, music, trims, fades, MP4), **Motion** (keyframed motion
graphics, presets, templates, MP4/GIF), **Audio** (multitrack, recording, mixing), **3D & CAD** and **Compositing** in
the Editing Studio; **Documents** (.docx), **PDF** (merge, split, reorder, rotate, notes, compress), **Sheets** (.xlsx
with formulas and charts) and **Slides** (.pptx, in PilotDeck) in the Writing Studio.
Shift-click a workspace (or "Side by side") to work in two at once; drag files from the shelf into any workspace.

AI agents use the same engine: `editors_make` (video, motion, audio, photo, pdf, doc, sheet, sound),
`editors_formats` (the exact spec with examples) and `editors_open` (shows a file to you in the editors).
Makers create elements, editors assemble them, checkers review: a full promo takes about 4 seconds.
Page errors are written to `~/.deskpilot/editors-errors.log`.

## Desk Agents: the dashboard

Run **`deskpilot-agents`** (in `.venv\Scripts`). A clean window docks on the left of the screen:

- **Tool dock** grouped by job (photo, develop, illustration, poster/layout, UI, video, motion, animation,
  audio, PDF, Word, Excel, slides, CAD) for the Pilot apps, Adobe, Affinity, DaVinci Resolve/Fusion and Microsoft apps.
  Green dot = installed, blue = running, **AI** = agents control it fully.
- **Side by side** (1/2/3/4/Auto) tiles the open tool windows next to the dock, so you can switch tools in one click.
- **Asset shelf** per project (`D:\DeskPilot Studio\Projects\<name>`): thumbnails of every file, **Open in...**
  lists every tool that can open it, so a photo you just edited goes straight into the video editor.
- **Agents** tab shows each stage of an agent job (makers, then editors, then checkers) live.

Agents use the same studio through `studio_tools`, `studio_project`, `studio_shelf`, `studio_open`,
`studio_layout`, `studio_launch`, and staged jobs in `run_agents` (`"stage": 1` makers create elements,
`"stage": 2` editors take them, `"role"` names the job).

## What the AI gets (57 tools)

| Group | Tools |
|---|---|
| **See** (cheap first) | `describe_screen` (text list of windows, buttons, fields with positions), `screenshot` (small JPEG), `list_windows`, `pc_status`, `list_processes` |
| **Control** | `click_element` (by name, in the background), `set_text` (background typing), `click`, `type_text` (any language), `press_keys`, `scroll`, `drag`, `focus_window`, `launch_app`, `open_target`, `clipboard` |
| **Files & commands** | `run_command` (PowerShell), `find_files`, `search_in_files` (ripgrep), `read_file`, `write_file`, `archive` (7-Zip), `convert_file` (images, documents) |
| **Guide you** | `show_highlight` / `highlight_element` (red box + note on your screen), `show_steps` (always-on-top checklist), `show_message`, `clear_guides`, `get_shortcuts` |
| **Pilot apps** | `craft_apps`, `craft_open` (on screen, live), `craft_tools`, `craft_call`, `craft_close`: drive every Pilot app (PilotWord, PilotGrid, PilotPDF, PilotDeck, PilotPhoto, PilotVector, PilotLight, PilotDesign, PilotFrame, PilotFilm, PilotSound, PilotCAD, SolidCraft, PilotFX, PilotAnimate, PilotMaterial, PilotTexture, Craft Anything...) through their own AI tools (about 1,000), loaded only when needed. New apps are found automatically |
| **See media** | `view_image`, `view_video`, `transcribe`, `read_document`, `watch_screen` |
| **Self-help** | `deskpilot_doctor` (self-check + fixes), `deskpilot_guide` (the playbook) |
| **Agents** | `run_auto` (automatic split), `run_agents`, `task_wait`, `task_status`, `task_results`, `cancel_task` |
| **Studio** | `studio_tools`, `studio_project`, `studio_shelf`, `studio_open`, `studio_layout`, `studio_launch` |
| **Built-in editors** | `editors_make`, `editors_formats`, `editors_open` |
| **Status** | `control_status` |

## Saves AI credits
- Text view of the screen first; screenshots only when needed, at half size as JPEG.
- Click buttons by name instead of guessing from pictures.
- Long outputs are trimmed.

## Safety
- **Pause any time:** *Pause DeskPilot* on the desktop or Start menu. *Resume DeskPilot* turns it back on.
- **Emergency stop:** move the mouse hard into the top-left corner of the screen.
- **Off-limits:** password managers, Windows Security, sign-in and admin prompts.
- **Blocked commands:** formatting drives, turning off antivirus, deleting system folders, shutting down, and similar.
- **Never writes** inside Windows, Program Files or ProgramData.
- **Pilot app actions that send, delete or publish** (like sending an email) need your explicit yes.
- **Pilot apps save into one folder only:** `D:\DeskPilot Studio` (or `Documents\DeskPilot Studio` on PCs without a D: drive),
  and may read your user folder and D:. Change it in `%USERPROFILE%\.deskpilot\config.json`:
  `{ "craft_write_root": "D:\\MyWork", "craft_read_roots": ["%USERPROFILE%", "D:\\"] }`
- **Activity log:** Start menu > DeskPilot > *DeskPilot activity log*.

## Install
1. Right-click the zip > **Extract All**.
2. Double-click **Install DeskPilot.bat**.

Needs `uv` (`winget install astral-sh.uv`); it fetches Python 3.12 and the libraries itself.
Installs to `%LOCALAPPDATA%\Programs\DeskPilot` (no admin needed), then prints the config for your AI apps.

## Connect an AI app
Command: `%LOCALAPPDATA%\Programs\DeskPilot\.venv\Scripts\deskpilot.exe`

```json
{ "mcpServers": { "deskpilot": { "command": "C:\\Users\\<you>\\AppData\\Local\\Programs\\DeskPilot\\.venv\\Scripts\\deskpilot.exe" } } }
```
Claude Code: `claude mcp add --scope user deskpilot -- "<that path>"`
Apps that need a URL: run `deskpilot.exe --http` and use `http://127.0.0.1:8765/mcp`.
