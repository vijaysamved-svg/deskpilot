---
name: deskpilot
description: See, control and guide on the user's Windows PC, and get work done fast with parallel agents. Use when the user wants anything done on their computer - in desktop apps (Calculator, Notepad, Excel, Chrome...), in ArtCraft apps (WordCraft, GridCraft, DeckCraft, PdfCraft, PhotoCraft, VectorCraft, FigCraft, FilmCraft, SoundCraft, CADCraft, SolidCraft...), with files, documents, photos, videos or audio - or wants to be shown how to do something. Also use it to look at media (images, video frames, PDF pages), transcribe speech, and run many tasks at the same time.
---

# DeskPilot

DeskPilot is an MCP server (tools prefixed by your client, e.g. `deskpilot`). It works with any AI.
If its tools are not available yet, set it up first: see **Setup** at the end.

## The golden workflow (fast and cheap)

1. **Check** - `deskpilot_doctor` once per session if anything seems off (paused? locked? missing engine?).
2. **Look cheaply** - `describe_screen(window_title=...)` gives windows, buttons and fields as text.
   Use `screenshot` / `view_image` only when you need pixels. Don't take screenshots "just to check".
3. **Plan, then split** - write the whole job as a flat list of steps and send it with **`run_auto`**.
   DeskPilot splits it into parallel agents by itself (one per app/window, independent jobs alone),
   so the work finishes in a fraction of the time. Use `after` for real dependencies only.
4. **Wait once** - `task_wait(task_id)` returns one report (results, files, time saved). Don't poll.
5. **Verify** - read back the result (`read_range`, `read_document`, `view_image`...) before saying done.
6. **Show** - tell the user where the files are; optionally `open_target` the result folder.

## Choosing the right tool

| Want to... | Use |
|---|---|
| Do many things at once | `run_auto` (automatic split) or `run_agents` (you name the agents) |
| Work in an ArtCraft app | `craft_apps` -> `craft_tools(app, filter=word)` -> `craft_call`. Exact and cheap. |
| Let the user watch an ArtCraft app | `craft_open(app)` first, then calls/agents act in its window |
| Click a button / menu / checkbox | `click_element(name, window_title=...)` - background, no mouse movement |
| Fill a field or editor | `set_text(name, text, window_title=...)` - background, any language |
| Keyboard shortcuts in the front window | `focus_window` then `press_keys` / `type_text` |
| Open an app / file / website | `launch_app`, `open_target` |
| Files | `find_files`, `search_in_files`, `read_file`, `write_file`, `archive`, `convert_file` |
| Commands | `run_command` (PowerShell; dangerous commands are blocked) |
| See a photo | `view_image(path, ocr=true)` |
| Watch a video | `view_video(path, frames=9, transcribe_audio=true)` -> ONE contact sheet + transcript |
| Hear audio | `transcribe(path)` (offline) |
| Read a document | `read_document(path, pages="1-3", show_pages=true)` |
| See what happens over time | `watch_screen(seconds, window_title=...)` |
| Teach / guide the user | `show_steps`, `highlight_element`, `show_highlight`, `show_message`, `get_shortcuts` |

## run_auto example

```json
{"title": "Monthly pack", "steps": [
  {"id": "sheet", "app": "gridcraft", "tool": "write_range",
   "args": {"range": "A1", "values": [["Item","Cost"],["Rent",1200],["Food",350],["Total","=SUM(B2:B3)"]]}},
  {"id": "total", "app": "gridcraft", "tool": "read_range", "args": {"range": "B4"}},
  {"app": "wordcraft", "tool": "new_document", "args": {"template": "letter"}},
  {"app": "wordcraft", "tool": "save_document", "args": {"path": "D:/DeskPilot/letter.pdf"}},
  {"tool": "find_files", "args": {"name": "*.pdf", "folder": "D:\\DeskPilot"}},
  {"tool": "view_video", "args": {"path": "D:\\DeskPilot\\clip.mp4"}, "after": ["total"]}
]}
```
-> 4 agents (gridcraft, wordcraft, find_files, view_video) run at the same time; the video step
waits for "total". The report says how much time was saved.

## ArtCraft tips (learned the hard way)

- Look up arguments before planning: `craft_tools(app, tool="name")`. Names differ per app
  (`filter` vs `query`, `id` vs `command`).
- Files are saved only inside the save folder (`craft_apps` prints it, usually `D:\DeskPilot`).
  Some apps want plain file names (PhotoCraft) or `/` separators.
- Several commands on one document: put them in ONE `command_batch`/`batch` step so agents
  sharing the document never interleave.
- Long exports run as background jobs: poll the app's `jobs.list` until `"finished": true`.
- `craft_close(app)` when done: this PC may have little memory.

## Studio (all editing tools in one dashboard)
- `studio_tools(job)` lists tools for a job (installed first, AI-controllable first). Prefer `drive=mcp` tools (ArtCraft); others are UI-only.
- Keep every file of a job in a project: `studio_project(name)`, then write outputs into its folder; `studio_shelf` lists them.
- Hand-off between apps: `studio_open(tool, file, arrange=true)` opens a file in another tool and lays it out side by side; `studio_layout` tiles windows.
- Big jobs: `run_agents` with `"stage": 1` makers (make elements into the project), `"stage": 2` editors (assemble), `"stage": 3` checker. Each stage waits for the one before.

- Built-in editors (work on every PC, nothing to install): `editors_formats(kind)` gives the spec, `editors_make(kind, spec, output, project)`
  renders video / motion / audio / photo / pdf / doc / sheet / sound into the project; save `.dpvideo` / `.dpmotion` / `.dpaudio`
  outputs too so the user can keep editing; `editors_open(file)` shows it in the editors window. Prefer these over UI-clicking apps.

## Rules you must follow

- If DeskPilot says **paused**, stop and tell the user. Never try to unpause it yourself.
- If the PC is **locked**, ask the user to unlock it.
- Password managers, Windows Security, sign-in and admin prompts are off-limits: ask the user.
- Sending email, deleting, publishing (e.g. MailCraft `send_message`) needs the user's clear yes in
  chat first; then pass `user_confirmed=true`.
- Never overwrite a user's file without asking (`write_file` refuses unless `overwrite=true`).
- Everything you do is in the user's activity log.

## Setup (any AI can do this)

DeskPilot needs Windows 10/11. If the tools are missing:
1. Run `Setup DeskPilot.bat` in this folder (or `powershell -ExecutionPolicy Bypass -File setup.ps1`).
   It installs `uv` if needed, installs DeskPilot, and connects it to the AI apps it finds
   (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, LM Studio, Gemini CLI, Codex), keeping a
   backup of every settings file it changes. `setup.ps1 -DryRun` only shows what it would do.
2. Restart the AI app. The `deskpilot` tools appear; call `deskpilot_doctor` to confirm.
Optional engines for media (FFmpeg, Whisper, Ghostscript, pandoc) come with the free Filee app;
`deskpilot_doctor` says which are missing and how to get them.
