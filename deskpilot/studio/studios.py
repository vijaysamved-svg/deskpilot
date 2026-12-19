"""The three DeskPilot tools: Desk Agents, Editing Studio and Writing Studio.

Each studio is one window that holds its Pilot apps: a workspace per kind of work, and the full app one click away
inside it. Files go from one studio to the other through the receiving studio's inbox folder
(~/.deskpilot/inbox/<studio>/): the sending studio copies them there, and the receiving studio moves them into its
open project the next time it looks (within a few seconds while it is open, else when it starts). The receiving
app is never started to take a file.
"""
from __future__ import annotations

import os
import pathlib
import shutil
import time

# Pilot app ids (the engine folders: pilotphoto, ...) in the order each studio lists them.
STUDIOS = {
    "editing": {
        "name": "Editing Studio",
        "about": "Photos, design, video, motion, audio and 3D",
        "workspaces": ["photo", "vector", "video", "motion", "audio", "model3d", "nodes"],
        "apps": ["pilotphoto", "pilotlight", "pilotvector", "pilotdesign", "pilotframe", "pilotcad", "pilotfilm",
                 "pilotfx", "pilotanimate", "pilotsound", "pilottexture", "pilotmaterial", "studio3d"],
        "appid": "DeskPilot.EditingStudio",
    },
    "writing": {
        "name": "Writing Studio",
        "about": "Documents, PDF, spreadsheets and presentations",
        "workspaces": ["docs", "pdf", "sheets", "slides"],
        "apps": ["pilotword", "pilotpdf", "pilotgrid", "pilotdeck"],
        "appid": "DeskPilot.WritingStudio",
    },
}
DESK_AGENTS = {"name": "Desk Agents", "about": "AI helpers that work on this PC", "apps": ["pilotinspect"]}

# Files each studio takes when a file is opened from outside (double-click, an agent): the rest go to Editing.
WRITING_TYPES = {".pdf", ".docx", ".doc", ".odt", ".rtf", ".txt", ".md", ".html", ".htm", ".xlsx", ".xls", ".csv",
                 ".ods", ".pptx", ".ppt", ".odp", ".wordcraft", ".gridcraft", ".deckcraft"}

INBOX = pathlib.Path.home() / ".deskpilot" / "inbox"


def studio_for_file(path: str) -> str:
    return "writing" if pathlib.Path(path).suffix.lower() in WRITING_TYPES else "editing"


def other(studio: str) -> str:
    return "writing" if studio == "editing" else "editing"


def inbox(studio: str) -> pathlib.Path:
    if studio not in STUDIOS:
        raise ValueError(f"No studio called '{studio}'.")
    d = INBOX / studio
    d.mkdir(parents=True, exist_ok=True)
    return d


def _free_name(folder: pathlib.Path, name: str) -> pathlib.Path:
    dest = folder / name
    stem, ext, n = dest.stem, dest.suffix, 2
    while dest.exists():
        dest = folder / f"{stem} ({n}){ext}"
        n += 1
    return dest


def send(paths: list[str], to: str, sender: str = "") -> dict:
    """Copy files into studio `to`'s inbox. The originals stay where they are."""
    box = inbox(to)
    sent, missing = [], []
    for p in paths or []:
        src = pathlib.Path(p)
        if not src.is_file():
            missing.append(str(p))
            continue
        tmp = box / f".{os.urandom(4).hex()}.part"         # copied under a hidden name, then renamed in one step,
        shutil.copy2(src, tmp)                               # so the receiver never takes a half-copied file
        tmp.replace(_free_name(box, src.name))
        sent.append(src.name)
    if sent and sender:
        (box / ".from").write_text(STUDIOS.get(sender, {}).get("name", sender), encoding="utf-8")
    return {"ok": bool(sent), "to": STUDIOS[to]["name"], "sent": sent, "missing": missing}


def take(studio: str, project_dir: pathlib.Path, min_age: float = 1.0) -> dict:
    """Move what arrived in `studio`'s inbox into its open project folder."""
    box = inbox(studio)
    sender = ""
    try:
        sender = (box / ".from").read_text(encoding="utf-8").strip()
    except OSError:
        pass
    moved = []
    now = time.time()
    for f in sorted(box.iterdir()):
        if f.name.startswith(".") or not f.is_file() or now - f.stat().st_mtime < min_age and f.stat().st_size == 0:
            continue
        dest = _free_name(project_dir, f.name)
        try:
            shutil.move(str(f), str(dest))
        except OSError:            # still being written or locked: next time
            continue
        moved.append(str(dest))
    if moved:
        try:
            (box / ".from").unlink()
        except OSError:
            pass
    return {"arrived": moved, "from": sender}


def studio3d_exe() -> pathlib.Path | None:
    """Studio 3D (the Blender-based 3D app): config "studio3d_exe", else its per-user install folder."""
    from .. import craft
    cfg = craft._config().get("studio3d_exe")
    for p in ([cfg] if cfg else []) + [os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "Studio3D", "Studio3D.exe")]:
        if p and pathlib.Path(p).is_file():
            return pathlib.Path(p)
    return None
