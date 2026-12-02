"""Studio core, shared by the dashboard window and DeskPilot's AI tools:
projects + asset shelf, launching tools (with a file), and laying tool windows out side by side."""
from __future__ import annotations

import base64
import ctypes
import io
import json
import math
import os
import pathlib
import subprocess
import time
from ctypes import wintypes

import psutil

from .catalog import CATALOG, JOBS, Tool, find, for_file

user32 = ctypes.windll.user32
VP = ctypes.c_void_p
user32.GetWindowThreadProcessId.argtypes = [VP, ctypes.POINTER(wintypes.DWORD)]
user32.IsWindowVisible.argtypes = [VP]
user32.IsIconic.argtypes = [VP]
user32.IsZoomed.argtypes = [VP]
user32.GetWindowTextLengthW.argtypes = [VP]
user32.GetWindowTextW.argtypes = [VP, wintypes.LPWSTR, ctypes.c_int]
user32.GetWindow.argtypes = [VP, ctypes.c_uint]
user32.GetWindow.restype = VP
user32.ShowWindow.argtypes = [VP, ctypes.c_int]
user32.SetWindowPos.argtypes = [VP, VP, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
user32.GetWindowRect.argtypes = [VP, ctypes.POINTER(wintypes.RECT)]
DETACHED = 0x00000008
BREAKAWAY = 0x01000000    # CREATE_BREAKAWAY_FROM_JOB: keep the app open after the AI session ends


def popen_free(args: list[str], cwd: str | None = None) -> None:
    """Start an app so it belongs to the user, not to the AI session. AI apps run their tools inside a
    Windows job that closes every child when the session ends, and that job refuses breakaway. So we
    let Explorer (outside any job) start it, exactly like a double-click: through a temporary shortcut
    that carries the program, its arguments and its folder."""
    import subprocess as sp
    import tempfile
    import uuid
    exe, rest = args[0], args[1:]
    try:
        import win32com.client
        tmp = pathlib.Path(tempfile.gettempdir()) / "deskpilot-launch"
        tmp.mkdir(exist_ok=True)
        for old in tmp.glob("*.lnk"):                      # tidy shortcuts from earlier launches
            if time.time() - old.stat().st_mtime > 300:
                old.unlink(missing_ok=True)
        lnk = tmp / f"{uuid.uuid4().hex}.lnk"
        s = win32com.client.Dispatch("WScript.Shell").CreateShortcut(str(lnk))
        s.TargetPath = exe
        s.Arguments = sp.list2cmdline(rest)
        s.WorkingDirectory = cwd or str(pathlib.Path(exe).parent)
        s.Save()
        sp.Popen(["explorer.exe", str(lnk)])
    except Exception:  # noqa: BLE001 - last resort: start it ourselves (may close with the AI session)
        try:
            sp.Popen(args, cwd=cwd, creationflags=DETACHED | BREAKAWAY)
        except OSError:
            sp.Popen(args, cwd=cwd, creationflags=DETACHED)
DOCK_WIDTH = 400          # the Studio dashboard sits on the left; tools fill the rest of the screen


# ------------------------------------------------------------------ projects & shelf

def studio_root() -> pathlib.Path:
    from ..craft import write_root      # ArtCraft apps may save anywhere under this folder
    root = write_root() / "Projects"
    root.mkdir(parents=True, exist_ok=True)
    return root


def projects() -> list[str]:
    return sorted(p.name for p in studio_root().iterdir() if p.is_dir())


def project_dir(name: str | None = None) -> pathlib.Path:
    name = "".join(c for c in (name or "My Project") if c.isalnum() or c in " -_").strip() or "My Project"
    p = studio_root() / name
    p.mkdir(parents=True, exist_ok=True)
    return p


KIND = {**{e: "image" for e in ("png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff", "svg", "psd")},
        **{e: "video" for e in ("mp4", "mov", "mkv", "webm", "avi", "m4v")},
        **{e: "audio" for e in ("wav", "mp3", "flac", "ogg", "m4a", "aac")},
        "pdf": "pdf", "docx": "doc", "doc": "doc", "md": "doc", "txt": "doc", "rtf": "doc",
        "xlsx": "sheet", "xls": "sheet", "csv": "sheet", "pptx": "slides", "obj": "model", "stl": "model", "dp3d": "model",
        **{e: "raw" for e in ("dng", "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "orf", "rw2", "raf", "pef", "srw", "rwl", "3fr", "iiq", "x3f")}}


def kind_of(path: str) -> str:
    return KIND.get(pathlib.Path(path).suffix.lower().lstrip("."), "file")


def shelf(name: str | None = None) -> list[dict]:
    """Every file in the project, newest first."""
    root = project_dir(name)
    out = []
    for f in root.rglob("*"):
        if not f.is_file() or f.name.startswith((".", "~")) or ".thumbs" in f.parts:
            continue
        st = f.stat()
        out.append({"path": str(f), "name": f.name, "rel": str(f.relative_to(root)), "kind": kind_of(f.name),
                    "size": st.st_size, "mtime": st.st_mtime})
    return sorted(out, key=lambda a: -a["mtime"])


def shelf_signature(name: str | None = None) -> str:
    """Cheap change check so the dashboard refreshes only when a tool or agent wrote something."""
    root = project_dir(name)
    parts = [f"{f}:{f.stat().st_mtime_ns}:{f.stat().st_size}" for f in root.rglob("*")
             if f.is_file() and ".thumbs" not in f.parts]
    return str(hash("|".join(sorted(parts))))


def thumbnail(path: str, size: int = 160) -> str | None:
    """Small JPEG data-URL for the shelf (images, video first frame, PDF first page)."""
    from PIL import Image
    from .. import media
    p = pathlib.Path(path)
    cache = p.parent / ".thumbs" / (p.name + f".{int(p.stat().st_mtime)}.jpg")
    if cache.exists():
        return "data:image/jpeg;base64," + base64.b64encode(cache.read_bytes()).decode()
    img = None
    try:
        k = kind_of(path)
        if k == "image" and p.suffix.lower() not in (".svg", ".psd"):
            img = Image.open(p)
        elif k == "raw":
            from .engine import raw_thumb
            img = raw_thumb(str(p), size)
        elif k == "video":
            ff = media.engine("ffmpeg", "ffmpeg/bin/ffmpeg.exe")
            if ff:
                r = subprocess.run([ff, "-v", "error", "-ss", "0.5", "-i", str(p), "-frames:v", "1", "-vf", "scale=320:-2",
                                    "-f", "image2pipe", "-vcodec", "png", "-"], capture_output=True, timeout=20,
                                   creationflags=0x08000000, stdin=subprocess.DEVNULL)
                if r.stdout:
                    img = Image.open(io.BytesIO(r.stdout))
        elif k == "pdf":
            gs = media.engine("gswin64c", "ghostscript/gswin64c.exe")
            if gs:
                r = subprocess.run([gs, "-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=png16m", "-r30",
                                    "-dFirstPage=1", "-dLastPage=1", "-sOutputFile=-", str(p)],
                                   capture_output=True, timeout=30, creationflags=0x08000000, stdin=subprocess.DEVNULL)
                if r.stdout:
                    img = Image.open(io.BytesIO(r.stdout))
    except Exception:  # noqa: BLE001 - a missing thumbnail is fine
        img = None
    if img is None:
        return None
    img = img.convert("RGB")
    img.thumbnail((size, size))
    cache.parent.mkdir(exist_ok=True)
    img.save(cache, "JPEG", quality=78)
    return "data:image/jpeg;base64," + base64.b64encode(cache.read_bytes()).decode()


def add_files(paths: list[str], name: str | None = None) -> list[str]:
    import shutil
    root = project_dir(name)
    out = []
    for src in paths:
        s = pathlib.Path(src)
        if not s.is_file():
            continue
        dst = root / s.name
        n = 1
        while dst.exists():
            dst = root / f"{s.stem} ({n}){s.suffix}"
            n += 1
        shutil.copy2(s, dst)
        out.append(str(dst))
    return out


# ------------------------------------------------------------------ tools

def tools_by_job() -> list[dict]:
    out = []
    for jid, label in JOBS:
        items = [t.to_json() for t in CATALOG if jid in t.jobs]
        items.sort(key=lambda t: (not t["installed"], t["drive"] != "mcp", t["name"]))
        out.append({"id": jid, "label": label, "tools": items})
    return out


def open_in(path: str) -> list[dict]:
    return [t.to_json() for t in for_file(path)]


def launch(tool_id: str, file: str | None = None) -> dict:
    t = find(tool_id)
    if t is None:
        raise ValueError(f"No tool called '{tool_id}'.")
    if not t.installed():
        return {"ok": False, "tool": t.name, "message": f"{t.name} is not installed. Official page: {t.url}", "url": t.url}
    before = _tool_pids(t)
    if t.appid:
        if file and t.id == "paint":
            popen_free(["mspaint.exe", file])
        elif file:
            os.startfile(file)          # Photos / Clipchamp open files via the default handler
        else:
            popen_free(["explorer.exe", f"shell:AppsFolder\\{t.appid}"])
    else:
        args = [t.path()] + ([file] if file else [])
        popen_free(args, cwd=str(pathlib.Path(t.path()).parent))
    return {"ok": True, "tool": t.name, "message": f"Opening {t.name}" + (f" with {pathlib.Path(file).name}" if file else ""),
            "was_running": bool(before)}


def _tool_pids(t: Tool) -> set[int]:
    exe = (pathlib.Path(t.path()).name.lower() if t.path() else None)
    if not exe:
        return set()
    return {p.pid for p in psutil.process_iter(["name"]) if (p.info.get("name") or "").lower() == exe}


def _windows_of(pids: set[int]) -> list[int]:
    found = []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, VP, VP)
    def cb(hwnd, _):
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in pids and user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd) > 0 \
                and not user32.GetWindow(hwnd, 4):              # GW_OWNER: skip dialogs/tool windows
            r = wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(r))
            # minimized windows are tiny (160x28) but still the tool's main window: keep them
            if user32.IsIconic(hwnd) or (r.right - r.left > 200 and r.bottom - r.top > 150):
                found.append(hwnd)
        return True

    user32.EnumWindows(cb, 0)
    return found


def running_tools() -> list[dict]:
    """Installed catalog tools that have a window open right now (front-most window per tool)."""
    out = []
    for t in CATALOG:
        if t.appid or not t.path():
            continue
        wins = _windows_of(_tool_pids(t))
        if wins:
            out.append({"id": t.id, "name": t.name, "hwnd": wins[0], "windows": len(wins)})
    return out


def work_area() -> tuple[int, int, int, int]:
    r = wintypes.RECT()
    user32.SystemParametersInfoW(0x30, 0, ctypes.byref(r), 0)
    return r.left, r.top, r.right, r.bottom


def layout(tool_ids: list[str] | None = None, mode: str = "auto", dock: bool = True) -> dict:
    """Place tool windows side by side in the space right of the Studio dock.
    mode: auto | 1 | 2 | 3 | 4 | focus. Never steals keyboard focus."""
    run = running_tools()
    if tool_ids:
        want = [find(i).id for i in tool_ids if find(i)]
        run = [r for r in run if r["id"] in want]
        run.sort(key=lambda r: want.index(r["id"]))
    if not run:
        return {"ok": False, "message": "None of those tools is open yet. Open them from the dock first."}
    n = {"1": 1, "focus": 1, "2": 2, "3": 3, "4": 4}.get(str(mode), min(4, len(run)))
    run = run[:n]
    l, t, r, b = work_area()
    if dock:
        l += DOCK_WIDTH
    W, H = r - l, b - t
    cols = 1 if n == 1 else 2 if n in (2, 4) else 3
    rows = math.ceil(n / cols)
    cw, ch = W // cols, H // rows
    for i, item in enumerate(run):
        h = VP(item["hwnd"])
        x, y = l + (i % cols) * cw, t + (i // cols) * ch
        if user32.IsIconic(h) or user32.IsZoomed(h):
            _restore_to(h, x, y, cw, ch)
        user32.SetWindowPos(h, VP(0), x, y, cw, ch, 0x0010 | 0x0004)          # NOACTIVATE | NOZORDER
        user32.SetWindowPos(h, VP(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)  # raise above...
        user32.SetWindowPos(h, VP(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)  # ...then normal z-order
    return {"ok": True, "message": f"Placed {', '.join(x['name'] for x in run)} side by side", "tools": [x["name"] for x in run]}


class _WINDOWPLACEMENT(ctypes.Structure):
    _fields_ = [("length", wintypes.UINT), ("flags", wintypes.UINT), ("showCmd", wintypes.UINT),
                ("ptMinPosition", wintypes.POINT), ("ptMaxPosition", wintypes.POINT),
                ("rcNormalPosition", wintypes.RECT)]


def _restore_to(h, x: int, y: int, w: int, hgt: int) -> None:
    """Un-minimize/un-maximize straight into the target rectangle without taking focus; some apps
    ignore ShowWindow(SW_SHOWNOACTIVATE), so set the placement; last resort SW_RESTORE."""
    wp = _WINDOWPLACEMENT()
    wp.length = ctypes.sizeof(_WINDOWPLACEMENT)
    user32.GetWindowPlacement(h, ctypes.byref(wp))
    wp.rcNormalPosition = wintypes.RECT(x, y, x + w, y + hgt)
    wp.showCmd = 1                      # SW_SHOWNORMAL (some apps ignore SW_SHOWNOACTIVATE placements)
    wp.flags = 0
    user32.SetWindowPlacement(h, ctypes.byref(wp))
    time.sleep(0.15)
    if user32.IsIconic(h) or user32.IsZoomed(h):
        user32.ShowWindow(h, 9)         # SW_RESTORE: verified to work for ArtCraft windows


def wait_for_window(tool_id: str, timeout: float = 25) -> bool:
    t = find(tool_id)
    end = time.time() + timeout
    while time.time() < end:
        if t and _windows_of(_tool_pids(t)):
            return True
        time.sleep(0.5)
    return False


# ------------------------------------------------------------------ agents (DeskPilot tasks)

def jobs(limit: int = 5) -> list[dict]:
    from ..safety import DATA
    d = DATA / "tasks"
    if not d.exists():
        return []
    files = sorted(d.glob("*.json"), key=lambda f: f.stat().st_mtime, reverse=True)[:limit]
    out = []
    for f in files:
        try:
            out.append(json.loads(f.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
    return out
