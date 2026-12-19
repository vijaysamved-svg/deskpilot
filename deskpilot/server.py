"""DeskPilot MCP server: see, control and guide on a Windows PC, for any MCP-capable AI."""
from __future__ import annotations

import asyncio
import ctypes
import io
import math
import json
import os
import pathlib
import shutil
import subprocess
import sys
import time

# Must run before anything touches the screen, so screenshot pixels == mouse pixels.
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

import psutil
import pyautogui
import pygetwindow as gw
import pyperclip
from mcp.server.fastmcp import FastMCP, Image
from PIL import Image as PILImage
from PIL import ImageGrab

from . import shortcuts as sc
from .safety import (
    AUDIT_LOG, CURRENT_AGENT, DATA, PAUSE_FLAG, UI_TURN, Refused, audit, is_paused, require_command_allowed,
    require_not_paused, require_path_writable, require_window_allowed,
)
import threading
import zipfile
from ctypes import wintypes

pyautogui.FAILSAFE = True  # slam the mouse into the top-left corner to abort an action
pyautogui.PAUSE = 0.05

CREATE_NO_WINDOW = 0x08000000
DETACHED_PROCESS = 0x00000008

INSTRUCTIONS = """\
DeskPilot lets you see, control and guide on the user's Windows PC.
Read the full playbook once with deskpilot_guide; check the PC with deskpilot_doctor.

Fastest way to get a multi-part job done: write all steps as one flat list and call run_auto -
DeskPilot splits them into parallel agents (one per app/window) and reports the time saved.

Save tokens:
- Look with describe_screen first (text: open windows + clickable elements with screen coordinates).
  Use screenshot only when you need to see pictures, layout or colours. It defaults to a small JPEG.
- Click by name with click_element before guessing coordinates. It works in the BACKGROUND (no
  mouse movement, window need not be in front) and set_text fills fields in the background, so
  agents can work in several windows at once while the user keeps their mouse. Each agent shows
  as its own coloured, named cursor on screen.
- Keep outputs short: tools truncate long results; ask for more only when needed.

See media and content (cheap by design):
- view_image (photo + details, ocr=True reads text in it), view_video (one contact sheet of key
  frames + details; transcribe_audio=True adds speech), transcribe (audio/video speech to text,
  offline), read_document (PDF/Word/PowerPoint/Excel/... text; show_pages=True shows PDF pages),
  watch_screen (what happens on screen over a few seconds).
- AIs without vision: use ocr=True, transcribe and read_document to get everything as text.

Guide the user (when they want to learn or do it themselves):
- show_highlight / highlight_element draw a red box and a note on their screen.
- show_steps shows a small always-on-top checklist; call it again with current=N to move on.
- get_shortcuts gives keyboard shortcuts for Windows and common apps to teach the user.

Studio (one dashboard for every editing tool: photo, vector, layout, video, motion, audio, PDF, docs...):
- studio_tools shows every tool by job; studio_project gives the project folder = shared Asset Shelf;
  studio_open opens a tool (with a shelf file) and can arrange tools side by side; studio_launch opens the dashboard.
- Agent teams in STAGES with run_auto: give steps "stage": 1 for makers (create elements and save them
  to the project folder) and "stage": 2 for editors (pick those files up and assemble/animate),
  optional "role": "maker"/"editor". Stage 2 starts only when all of stage 1 is done.
- BUILT-IN EDITORS (nothing else to install): editors_make renders video timelines, motion graphics,
  audio mixes, photo edits/posters, PDFs, Word and Excel files straight into the project; editors_formats
  gives the spec; editors_open shows the result in the editors window. Makers write elements (photo,
  motion, sound), editors assemble them (video spec referencing those files), checkers view_video them.

Agents (do several things at once):
- run_agents sends named agents, each with a list of steps (any DeskPilot tool or Pilot app tool),
  to work in parallel. The user sees a live progress panel. Then task_wait gives you the report.
- Plan first, then hand out the work: e.g. one agent builds a sheet in PilotGrid, one writes a letter
  in PilotWord, one finds files. Look up exact tool arguments (craft_tools) before planning steps.

Pilot apps (office, design, photo, video, audio, CAD, 3D...):
- craft_apps lists them; craft_tools(app) shows one app's tools; craft_call runs one.
  Prefer these over clicking the apps' windows: they are exact and cheap.
- craft_close(app) frees memory when done (this PC has little RAM).

Rules: the user can pause DeskPilot at any time (control tools then refuse; tell them it is paused).
Password, security and sign-in windows are off-limits. Dangerous commands are blocked.
Every action is written to an audit log the user can read.
"""

mcp = FastMCP("deskpilot", instructions=INSTRUCTIONS)

# Coordinate frame of the most recent screenshot: screen = origin + image / scale
_frame = {"scale": 1.0, "ox": 0, "oy": 0}
_overlays: dict[str, subprocess.Popen] = {}

UIA_INTERACTIVE = {
    "Button", "Edit", "ComboBox", "CheckBox", "RadioButton", "Hyperlink", "MenuItem", "TabItem",
    "ListItem", "TreeItem", "Slider", "Document", "SplitButton", "DataItem", "MenuBar", "Spinner",
}


# ---------------------------------------------------------------- helpers

def _clip(text: str, max_chars: int) -> str:
    text = text.strip()
    if len(text) <= max_chars:
        return text
    return text[:max_chars] + f"\n... [cut {len(text) - max_chars} more characters; raise max_chars to see more]"


def _active_title() -> str:
    try:
        w = gw.getActiveWindow()
        return w.title if w else ""
    except Exception:
        return ""


def _pc_locked() -> bool:
    for p in psutil.process_iter(["name"]):
        if (p.info.get("name") or "").lower() == "logonui.exe":
            return True
    return False


def _require_unlocked() -> None:
    if _pc_locked():
        raise Refused("The PC is locked (lock screen is showing). Windows blocks mouse, keyboard and "
                      "clipboard until the user signs back in. Ask them to unlock it.")


def _before_control(tool: str, **details) -> None:
    require_not_paused()
    _require_unlocked()
    require_window_allowed(_active_title())
    _require_not_host()
    audit(tool, window=_active_title(), **details)


def _to_screen(x: float, y: float, coords: str) -> tuple[int, int]:
    if coords == "screen":
        return int(x), int(y)
    return int(_frame["ox"] + x / _frame["scale"]), int(_frame["oy"] + y / _frame["scale"])


def _find_window(title: str):
    t = title.lower()
    for attempt in range(4):  # windows can briefly vanish while restoring/animating
        wins = [w for w in gw.getAllWindows() if w.title and t in w.title.lower()]
        exact = [w for w in wins if w.title.lower() == t]
        shown = [w for w in wins if w.visible and w.width > 0]
        found = (exact or shown or wins or [None])[0]
        if found is not None:
            return found
        time.sleep(0.3)
    raise Refused(f"No open window with '{title}' in its title. Use list_windows to see what is open.")


def _activate(win) -> None:
    user32 = ctypes.windll.user32
    hwnd = win._hWnd
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, 9)  # SW_RESTORE
    pyautogui.press("alt")  # lets Windows hand focus to another window
    user32.SetForegroundWindow(hwnd)
    time.sleep(0.3)


def _host_names() -> set[str]:
    """Process names of the AI app that started DeskPilot (e.g. claude.exe, cursor.exe)."""
    generic = {"cmd.exe", "powershell.exe", "pwsh.exe", "python.exe", "pythonw.exe", "uv.exe", "uvx.exe",
               "conhost.exe", "explorer.exe", "node.exe", "deskpilot.exe", "windowsterminal.exe", "openconsole.exe"}
    try:
        return {p.name().lower() for p in psutil.Process().parents()} - generic
    except Exception:
        return set()


_HOSTS = _host_names()


def _active_process_name() -> str:
    try:
        pid = ctypes.c_ulong()
        ctypes.windll.user32.GetWindowThreadProcessId(ctypes.windll.user32.GetForegroundWindow(), ctypes.byref(pid))
        return psutil.Process(pid.value).name().lower()
    except Exception:
        return ""


def _require_not_host() -> None:
    name = _active_process_name()
    if name and name in _HOSTS:
        raise Refused(f"The active window is the AI app itself ({name}). DeskPilot won't click or type there. "
                      "Use focus_window to bring the target app to the front first.")


def _window_process_name(hwnd: int) -> str:
    try:
        pid = ctypes.c_ulong()
        ctypes.windll.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        return psutil.Process(pid.value).name().lower()
    except Exception:
        return ""


def _check_target(win) -> None:
    """Safety checks for acting on a window in the background (it need not be in front)."""
    require_not_paused()
    _require_unlocked()
    require_window_allowed(win.title)
    if _window_process_name(win._hWnd) in _HOSTS:
        raise Refused("That window belongs to the AI app itself. DeskPilot won't act there.")


# ---- live agent cursors: each agent gets its own coloured, named cursor on screen

_cursor_lock = threading.Lock()
_cursors: dict[str, dict] = {}
CURSOR_FILE = DATA / "cursors.json"


_cursor_start_lock = threading.Lock()
_cursor_layer_starting = False


def _write_cursors() -> None:
    for k in [k for k, v in _cursors.items() if time.time() - v["t"] > 60]:
        _cursors.pop(k)
    tmp = CURSOR_FILE.with_suffix(f".{threading.get_ident()}.tmp")
    try:
        tmp.write_text(json.dumps(_cursors), encoding="utf-8")
        os.replace(tmp, CURSOR_FILE)
    except OSError:
        pass


def _root_window(hwnd) -> int | None:
    if not hwnd:
        return None
    user32 = ctypes.windll.user32
    user32.GetAncestor.restype = ctypes.c_void_p
    user32.GetAncestor.argtypes = [ctypes.c_void_p, ctypes.c_uint]
    return user32.GetAncestor(ctypes.c_void_p(hwnd), 2) or hwnd


def _cursor(x: float, y: float, action: str = "", name: str | None = None, state: str = "active",
            hwnd: int | None = None, click: bool = False) -> None:
    """Move an agent's own on-screen cursor to (x, y) with a short label. Never moves the real mouse.
    hwnd = the window it works in (the cursor hides while that window isn't visible there).
    state: 'active' / 'waiting' / 'done' / 'failed'. click=True shows a ripple on arrival."""
    name = name or CURRENT_AGENT.get()
    with _cursor_lock:
        _cursors[name] = {"x": int(x), "y": int(y), "action": action[:44], "t": time.time(), "state": state,
                          "hwnd": _root_window(hwnd), "click": click}
        _write_cursors()
    global _cursor_layer_starting
    with _cursor_start_lock:  # exactly one cursor layer, even when agents start together
        proc = _overlays.get("cursors")
        if (proc is None or proc.poll() is not None) and not _cursor_layer_starting:
            _cursor_layer_starting = True

            def start_layer():
                global _cursor_layer_starting
                try:
                    _overlay("cursors", {"file": str(CURSOR_FILE), "seconds": 8 * 3600})
                finally:
                    _cursor_layer_starting = False

            threading.Thread(target=start_layer, daemon=True).start()   # never makes an agent wait


def _cursor_heartbeat(names: list[str]) -> None:
    """Keep busy agents' cursors on screen during long steps (they hide after 8 s otherwise)."""
    with _cursor_lock:
        for n in names:
            if n in _cursors and _cursors[n].get("state") in ("active", "waiting"):
                _cursors[n]["t"] = time.time()
        _write_cursors()


def _step_window(step: dict):
    args = step.get("args") or step.get("arguments") or {}
    if step.get("app"):                       # Pilot app step: its app's window ("title" there is e.g. a slide title)
        title = step["app"].replace("-", " ")
    elif step.get("tool") == "focus_window":
        title = args.get("title")
    else:
        title = args.get("window_title")
    if not title:
        return None
    t = title.lower()
    try:
        all_wins = gw.getAllWindows()          # top of the z-order first: newest/front window wins
    except Exception:
        return None
    for w in all_wins:
        try:                                   # one odd window (e.g. closing) must not spoil the search
            if w.title and t in w.title.lower() and w.width > 100 and w.visible:
                return w
        except Exception:
            continue
    return None


def _step_hwnd(step: dict) -> int | None:
    w = _step_window(step)
    return w._hWnd if w is not None else None


def _locate_step(step: dict, slot: int) -> tuple[int, int, int | None]:
    """Where an agent's cursor should sit for a step: on the window it works in (+ that window's
    handle), else its own parking spot beside the agents panel (top right), one row per agent."""
    w = _step_window(step)
    if w is not None and not w.isMinimized:
        return (w.left + w.width // 3 + (slot % 3) * 120, w.top + w.height // 3 + (slot // 3 % 3) * 90, w._hWnd)
    sw, _ = pyautogui.size()
    return sw - 640, 70 + (slot % 12) * 46, None


# ---- show the windows agents work in (without taking keyboard focus)

def _raise_no_focus(hwnd: int) -> None:
    user32 = ctypes.windll.user32
    h = ctypes.c_void_p(hwnd)
    user32.SetWindowPos.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int,
                                    ctypes.c_int, ctypes.c_int, ctypes.c_uint]
    if user32.IsIconic(h):
        user32.ShowWindow(h, 4)                                    # SW_SHOWNOACTIVATE
    flags = 0x0001 | 0x0002 | 0x0010                               # NOSIZE | NOMOVE | NOACTIVATE
    user32.SetWindowPos(h, ctypes.c_void_p(-1), 0, 0, 0, 0, flags)  # above everything...
    user32.SetWindowPos(h, ctypes.c_void_p(-2), 0, 0, 0, 0, flags)  # ...then back to normal z-order


def _covered(hwnd: int) -> bool:
    user32 = ctypes.windll.user32
    if user32.IsIconic(ctypes.c_void_p(hwnd)):
        return True
    rect = wintypes.RECT()
    user32.GetWindowRect(ctypes.c_void_p(hwnd), ctypes.byref(rect))
    pt = wintypes.POINT((rect.left + rect.right) // 2, (rect.top + rect.bottom) // 2)
    user32.WindowFromPoint.restype = ctypes.c_void_p
    at = user32.WindowFromPoint(pt)
    return _root_window(at) != hwnd


def _reveal(step: dict) -> None:
    """Make sure the window this step works in can be seen (restore if minimized, raise if covered)."""
    w = _step_window(step)
    if w is not None and _covered(w._hWnd):
        _raise_no_focus(w._hWnd)


def _arrange(steps: list[dict], mode: str) -> str:
    """mode 'front' raises the agents' windows; 'tile' lays them out side by side on the screen."""
    seen, wins = set(), []
    for st in steps:
        w = _step_window(st)
        if w is not None and w._hWnd not in seen and _window_process_name(w._hWnd) not in _HOSTS:
            seen.add(w._hWnd)
            wins.append(w)
    if not wins or mode == "off":
        return ""
    if mode == "auto":
        mode = "tile" if len(wins) >= 2 else "front"
    if mode == "front":
        for w in wins:
            _raise_no_focus(w._hWnd)
        return f"brought {len(wins)} window(s) to the front"
    user32 = ctypes.windll.user32
    area = wintypes.RECT()
    user32.SystemParametersInfoW(0x30, 0, ctypes.byref(area), 0)    # SPI_GETWORKAREA
    n = len(wins)
    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)
    cw, ch = (area.right - area.left) // cols, (area.bottom - area.top) // rows
    user32.SetWindowPos.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int,
                                    ctypes.c_int, ctypes.c_int, ctypes.c_uint]
    for i, w in enumerate(wins):
        h = ctypes.c_void_p(w._hWnd)
        if user32.IsIconic(h) or user32.IsZoomed(h):
            user32.ShowWindow(h, 4)                                # restore without focus
        x, y = area.left + (i % cols) * cw, area.top + (i // cols) * ch
        user32.SetWindowPos(h, ctypes.c_void_p(0), x, y, cw, ch, 0x0010 | 0x0004)  # NOACTIVATE|NOZORDER
        _raise_no_focus(w._hWnd)
    return f"arranged {n} windows side by side"


def _fg() -> int | None:
    ctypes.windll.user32.GetForegroundWindow.restype = ctypes.c_void_p
    return ctypes.windll.user32.GetForegroundWindow()


def _hwnd_at(x: int, y: int) -> int | None:
    ctypes.windll.user32.WindowFromPoint.restype = ctypes.c_void_p
    return _root_window(ctypes.windll.user32.WindowFromPoint(wintypes.POINT(int(x), int(y))))


def _last_cursor() -> tuple[int, int]:
    c = _cursors.get(CURRENT_AGENT.get())
    if c:
        return c["x"], c["y"]
    return pyautogui.position()


# ---- background actions through UI Automation (no real mouse/keyboard)

def _uia_press(ctrl) -> str | None:
    """Press a control the way a screen reader does. Returns how, or None if it doesn't support it."""
    for getter, act in (("GetInvokePattern", "Invoke"), ("GetTogglePattern", "Toggle"),
                        ("GetSelectionItemPattern", "Select"), ("GetExpandCollapsePattern", "Expand"),
                        ("GetLegacyIAccessiblePattern", "DoDefaultAction")):
        try:
            pat = getattr(ctrl, getter)()
            if pat:
                getattr(pat, act)()
                return act.lower()
        except Exception:
            continue
    return None


def _uia_set_value(ctrl, text: str) -> bool:
    for getter in ("GetValuePattern", "GetLegacyIAccessiblePattern"):
        try:
            pat = getattr(ctrl, getter)()
            if pat and not getattr(pat, "IsReadOnly", False):
                pat.SetValue(text)
                return True
        except Exception:
            continue
    return False


# ---- capture a window even when other windows cover it

class _BIH(ctypes.Structure):
    _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
                ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG),
                ("biYPelsPerMeter", wintypes.LONG), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]


def _print_window(hwnd: int):
    """Window pixels via PrintWindow (works when covered, not when minimized). None if it fails."""
    user32, gdi32 = ctypes.windll.user32, ctypes.windll.gdi32
    for f in (user32.GetWindowDC, gdi32.CreateCompatibleDC, gdi32.CreateCompatibleBitmap, gdi32.SelectObject):
        f.restype = ctypes.c_void_p
    user32.GetWindowDC.argtypes = [ctypes.c_void_p]
    gdi32.CreateCompatibleDC.argtypes = [ctypes.c_void_p]
    gdi32.CreateCompatibleBitmap.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
    gdi32.SelectObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    gdi32.GetDIBits.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint,
                                ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint]
    gdi32.DeleteObject.argtypes = [ctypes.c_void_p]
    gdi32.DeleteDC.argtypes = [ctypes.c_void_p]
    user32.ReleaseDC.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    user32.PrintWindow.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint]
    if user32.IsIconic(hwnd):
        return None
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    w, h = rect.right - rect.left, rect.bottom - rect.top
    if w <= 0 or h <= 0:
        return None
    hdc = user32.GetWindowDC(hwnd)
    mdc = gdi32.CreateCompatibleDC(hdc)
    bmp = gdi32.CreateCompatibleBitmap(hdc, w, h)
    old = gdi32.SelectObject(mdc, bmp)
    try:
        ok = user32.PrintWindow(hwnd, mdc, 2)  # PW_RENDERFULLCONTENT: also GPU-drawn apps
        gdi32.SelectObject(mdc, old)
        bih = _BIH(biSize=ctypes.sizeof(_BIH), biWidth=w, biHeight=-h, biPlanes=1, biBitCount=32, biCompression=0)
        buf = ctypes.create_string_buffer(w * h * 4)
        got = gdi32.GetDIBits(mdc, bmp, 0, h, buf, ctypes.byref(bih), 0)
        if not ok or not got:
            return None
        img = PILImage.frombuffer("RGBA", (w, h), buf, "raw", "BGRA", 0, 1).convert("RGB")
        lo, hi = img.convert("L").getextrema()
        return None if hi < 8 else (img, rect.left, rect.top)   # all black: app refused
    finally:
        gdi32.DeleteObject(bmp)
        gdi32.DeleteDC(mdc)
        user32.ReleaseDC(hwnd, hdc)


def _shell(command: str, timeout: int, windows_powershell: bool = False) -> subprocess.CompletedProcess:
    exe = "powershell" if windows_powershell else (shutil.which("pwsh") or "powershell")
    prefix = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; "
    return subprocess.run(
        [exe, "-NoProfile", "-NonInteractive", "-Command", prefix + command],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
        timeout=timeout, creationflags=CREATE_NO_WINDOW, stdin=subprocess.DEVNULL)


def _uia_root(window_title: str | None, hwnd: int | None = None):
    import uiautomation as auto
    if hwnd:
        return auto.ControlFromHandle(hwnd)
    if window_title:
        win = _find_window(window_title)
        return auto.ControlFromHandle(win._hWnd)
    ctrl = auto.GetForegroundControl()
    return ctrl.GetTopLevelControl() if ctrl else auto.GetRootControl()


def _uia_lines(root, max_items: int, budget_s: float = 5.0) -> list[str]:
    import uiautomation as auto
    lines, start = [], time.time()
    for ctrl, depth in auto.WalkControl(root, includeTop=False, maxDepth=14):
        if time.time() - start > budget_s:
            lines.append("... (stopped after 5 s; window is very large)")
            break
        try:
            name = (ctrl.Name or "").strip().replace("\n", " ")
            ctype = ctrl.ControlTypeName.replace("Control", "")
            r = ctrl.BoundingRectangle
        except Exception:
            continue
        if r.width() <= 0 or r.height() <= 0:
            continue
        if not name and ctype not in UIA_INTERACTIVE:
            continue
        if ctype in ("Text", "Pane", "Group", "Custom") and not name:
            continue
        cx, cy = (r.left + r.right) // 2, (r.top + r.bottom) // 2
        lines.append(f"{'  ' * min(depth, 6)}{ctype} \"{name[:70]}\" @({cx},{cy})")
        if len(lines) >= max_items:
            lines.append(f"... (more elements; raise max_items above {max_items})")
            break
    return lines


def _uia_find(name: str, control_type: str | None, window_title: str | None, hwnd: int | None = None):
    import uiautomation as auto
    want, kind = name.lower().strip(), (control_type or "").lower().replace("control", "")
    best = None
    for ctrl, _ in auto.WalkControl(_uia_root(window_title, hwnd), includeTop=False, maxDepth=18):
        try:
            n = (ctrl.Name or "").lower().strip()
            if not n:
                continue
            if kind and ctrl.ControlTypeName.lower().replace("control", "") != kind:
                continue
            r = ctrl.BoundingRectangle
            if r.width() <= 0:
                continue
        except Exception:
            continue
        if n == want:
            return ctrl
        if best is None and want in n:
            best = ctrl
    return best


def _overlay(kind: str, spec: dict) -> None:
    old = _overlays.pop(kind, None)
    if old and old.poll() is None:
        old.terminate()
    pyw = pathlib.Path(sys.executable).with_name("pythonw.exe")
    exe = str(pyw if pyw.exists() else sys.executable)
    spec = {**spec, "kind": kind}
    user32 = ctypes.windll.user32
    previous = user32.GetForegroundWindow()
    _overlays[kind] = subprocess.Popen(
        [exe, "-m", "deskpilot.overlay", json.dumps(spec)],
        creationflags=CREATE_NO_WINDOW | DETACHED_PROCESS, stdin=subprocess.DEVNULL)
    time.sleep(0.6)  # let it appear, then make sure the user's window keeps focus
    if previous and user32.GetForegroundWindow() != previous:
        user32.SetForegroundWindow(previous)


# ---------------------------------------------------------------- look

@mcp.tool()
def describe_screen(window_title: str | None = None, max_items: int = 120) -> str:
    """Cheap text view of the screen: open windows, the active (or named) window, and its
    buttons/fields/links with screen coordinates @(x,y). Use this before screenshot."""
    import uiautomation as auto
    audit("describe_screen", window_title=window_title)
    sw, sh = pyautogui.size()
    cx, cy = pyautogui.position()
    wins = [w for w in gw.getAllWindows() if w.title and w.visible and w.width > 50]
    state = "PAUSED" if is_paused() else "active"
    if _pc_locked():
        state += " - PC IS LOCKED, ask the user to unlock it before controlling anything"
    out = [f"Screen {sw}x{sh}, mouse at ({cx},{cy}). DeskPilot {state}.",
           "Open windows: " + " | ".join(w.title[:50] for w in wins[:20])]
    with auto.UIAutomationInitializerInThread():
        root = _uia_root(window_title)
        out.append(f"Window: \"{root.Name}\"  (coordinates are screen pixels; use coords='screen')")
        out += _uia_lines(root, max_items)
    return "\n".join(out)


@mcp.tool()
def screenshot(window_title: str | None = None, scale: float = 0.5, quality: int = 60) -> list:
    """Picture of the whole screen or one window. Small JPEG by default to save tokens.
    A window is captured even when other windows cover it (not when minimized).
    Afterwards click/drag with coords='image' use this picture's pixels."""
    audit("screenshot", window_title=window_title, scale=scale)
    scale = max(0.1, min(1.0, scale))
    if window_title:
        w = _find_window(window_title)
        require_window_allowed(w.title)
        got = _print_window(w._hWnd)
        if got:
            img, ox, oy = got
        else:
            box = (max(w.left, 0), max(w.top, 0), w.left + w.width, w.top + w.height)
            img = ImageGrab.grab(bbox=box)
            ox, oy = box[0], box[1]
    else:
        img = ImageGrab.grab()
        ox, oy = 0, 0
    full = img.size
    if scale < 1.0:
        img = img.resize((max(1, int(full[0] * scale)), max(1, int(full[1] * scale))), PILImage.LANCZOS)
    _frame.update(scale=scale, ox=ox, oy=oy)
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=max(20, min(95, quality)))
    note = (f"Image {img.size[0]}x{img.size[1]} of a {full[0]}x{full[1]} area at screen ({ox},{oy}). "
            "click/drag with coords='image' use these image pixels.")
    return [Image(data=buf.getvalue(), format="jpeg"), note]


@mcp.tool()
def list_windows() -> str:
    """List open windows with position and size."""
    audit("list_windows")
    rows = []
    for w in gw.getAllWindows():
        if w.title and w.visible and w.width > 50:
            state = "minimized" if w.isMinimized else ("active" if w.isActive else "")
            rows.append(f"- {w.title[:80]}  [{w.left},{w.top} {w.width}x{w.height}] {state}".rstrip())
    return "\n".join(rows) or "No windows found."


@mcp.tool()
def pc_status() -> str:
    """CPU, memory, disk space, battery and uptime in a few lines."""
    audit("pc_status")
    vm = psutil.virtual_memory()
    lines = [f"CPU {psutil.cpu_percent(interval=0.5):.0f}% | RAM {vm.used / 2**30:.1f}/{vm.total / 2**30:.1f} GB used ({vm.percent:.0f}%)"]
    for p in psutil.disk_partitions():
        if "cdrom" in p.opts or not p.fstype:
            continue
        try:
            u = psutil.disk_usage(p.mountpoint)
            lines.append(f"Disk {p.device} {u.free / 2**30:.1f} GB free of {u.total / 2**30:.1f} GB")
        except OSError:
            pass
    b = psutil.sensors_battery()
    if b:
        lines.append(f"Battery {b.percent:.0f}% {'charging' if b.power_plugged else 'on battery'}")
    lines.append(f"Up {(time.time() - psutil.boot_time()) / 3600:.1f} h | active window: {_active_title() or '-'}")
    return "\n".join(lines)


@mcp.tool()
def list_processes(top: int = 15) -> str:
    """Apps using the most memory."""
    audit("list_processes")
    agg: dict[str, float] = {}
    for p in psutil.process_iter(["name", "memory_info"]):
        try:
            agg[p.info["name"]] = agg.get(p.info["name"], 0) + p.info["memory_info"].rss
        except Exception:
            pass
    rows = sorted(agg.items(), key=lambda kv: -kv[1])[:top]
    return "\n".join(f"{n}: {b / 2**20:.0f} MB" for n, b in rows)


# ---------------------------------------------------------------- control

@mcp.tool()
def focus_window(title: str) -> str:
    """Bring a window to the front (partial title match)."""
    require_not_paused()
    w = _find_window(title)
    require_window_allowed(w.title)
    audit("focus_window", title=w.title)
    _cursor(w.left + w.width // 2, w.top + 20, f"focus {w.title[:20]}", hwnd=w._hWnd)
    with UI_TURN:
        _activate(w)
    return f"Focused: {w.title}"


@mcp.tool()
def launch_app(name: str) -> str:
    """Open an app by its Start menu name (e.g. 'Notepad', 'Excel', 'Chrome', 'Filee')."""
    require_not_paused()
    audit("launch_app", name=name)
    safe = name.replace("'", "''")
    # Get-StartApps only exists in Windows PowerShell 5.1, not PowerShell 7
    r = _shell(f"Get-StartApps | Where-Object {{ $_.Name -like '*{safe}*' }} | Select-Object -First 8 Name,AppID | ConvertTo-Json -Compress",
               30, windows_powershell=True)
    try:
        apps = json.loads(r.stdout or "[]")
    except json.JSONDecodeError:
        apps = []
    if isinstance(apps, dict):
        apps = [apps]
    if not apps:
        raise Refused(f"No Start menu app matches '{name}'.")
    exact = [a for a in apps if a["Name"].lower() == name.lower()]
    app = (exact or apps)[0]
    subprocess.Popen(["explorer.exe", f"shell:AppsFolder\\{app['AppID']}"], creationflags=CREATE_NO_WINDOW, stdin=subprocess.DEVNULL)
    others = ", ".join(a["Name"] for a in apps if a is not app)
    return f"Opening {app['Name']}." + (f" Other matches: {others}" if others else "")


@mcp.tool()
def open_target(target: str) -> str:
    """Open a file, folder or web address with its default app."""
    require_not_paused()
    audit("open_target", target=target)
    if target.startswith(("http://", "https://")):
        import webbrowser
        webbrowser.open(target)
    else:
        p = pathlib.Path(os.path.expandvars(target)).expanduser()
        if not p.exists():
            raise Refused(f"Not found: {p}")
        os.startfile(str(p))
    return f"Opened {target}"


@mcp.tool()
def click(x: float, y: float, coords: str = "image", button: str = "left", clicks: int = 1) -> str:
    """Click at a point. coords='image' = pixels of the last screenshot; 'screen' = real screen
    pixels (as printed by describe_screen). button: left/right/middle. clicks: 1 or 2."""
    sx, sy = _to_screen(x, y, coords)
    with UI_TURN:
        _before_control("click", x=sx, y=sy, button=button, clicks=clicks)
        _cursor(sx, sy, f"{button} click", hwnd=_hwnd_at(sx, sy), click=True)
        pyautogui.click(sx, sy, clicks=max(1, min(3, clicks)), button=button)
        time.sleep(0.2)
        return f"Clicked {button} x{clicks} at screen ({sx},{sy}). Active window: {_active_title()}"


@mcp.tool()
def click_element(name: str, control_type: str | None = None, window_title: str | None = None,
                  double: bool = False, right: bool = False, background: bool = True) -> str:
    """Click a button/link/menu/checkbox by its visible name (from describe_screen).
    background=True (default) presses it WITHOUT moving the user's mouse or bringing the window
    forward, so several agents can work in different windows at once; it falls back to a real
    click when the control doesn't support that. control_type narrows it: 'Button', 'MenuItem'..."""
    import uiautomation as auto
    require_not_paused()
    with auto.UIAutomationInitializerInThread():
        hwnd, win = None, None
        if window_title:
            win = _find_window(window_title)
            _check_target(win)
            hwnd = win._hWnd
        else:
            _require_unlocked()
            require_window_allowed(_active_title())
            _require_not_host()
        ctrl = _uia_find(name, control_type, window_title, hwnd)
        if ctrl is None:
            raise Refused(f"No element named '{name}'. Run describe_screen to see the names.")
        r = ctrl.BoundingRectangle
        cx, cy = (r.left + r.right) // 2, (r.top + r.bottom) // 2
        label = f"{ctrl.ControlTypeName.replace('Control', '')} \"{ctrl.Name}\""
        if background and not double and not right:
            _cursor(cx, cy, f"press {ctrl.Name[:18]}", hwnd=hwnd or _fg(), click=True)
            how = _uia_press(ctrl)
            if how:
                audit("click_element", element=label, mode=f"background {how}", window=win.title if win else "")
                time.sleep(0.15)
                return f"Pressed {label} in the background ({how}); the user's mouse was not moved."
    with UI_TURN:
        if win:
            _activate(win)
        _before_control("click_element", element=label, x=cx, y=cy, mode="real mouse")
        _cursor(cx, cy, f"click {name[:18]}", hwnd=hwnd or _fg(), click=True)
        pyautogui.click(cx, cy, clicks=2 if double else 1, button="right" if right else "left")
        time.sleep(0.2)
        return f"Clicked {label} at ({cx},{cy}) with the real mouse. Active window: {_active_title()}"


@mcp.tool()
def set_text(name: str, text: str, window_title: str | None = None, control_type: str | None = "Edit") -> str:
    """Put text into a field/editor by its name WITHOUT the keyboard or bringing the window forward
    (background; any language). Falls back to clicking the field and typing when the field
    doesn't allow it. Use describe_screen to find the field's name."""
    import uiautomation as auto
    require_not_paused()
    with auto.UIAutomationInitializerInThread():
        win, hwnd = None, None
        if window_title:
            win = _find_window(window_title)
            _check_target(win)
            hwnd = win._hWnd
        ctrl = _uia_find(name, control_type, window_title, hwnd) or (
            _uia_find(name, None, window_title, hwnd) if control_type else None)
        if ctrl is None:
            raise Refused(f"No field named '{name}'. Run describe_screen to see the names.")
        r = ctrl.BoundingRectangle
        cx, cy = (r.left + r.right) // 2, (r.top + r.bottom) // 2
        _cursor(cx, cy, f"type into {ctrl.Name[:14]}", hwnd=hwnd or _fg())
        if _uia_set_value(ctrl, text):
            audit("set_text", field=ctrl.Name, chars=len(text), mode="background", window=win.title if win else "")
            return f"Set {len(text)} characters in \"{ctrl.Name}\" in the background; keyboard and mouse untouched."
    with UI_TURN:
        if win:
            _activate(win)
        _before_control("set_text", field=name, chars=len(text), mode="real keyboard")
        pyautogui.click(cx, cy)
        pyautogui.hotkey("ctrl", "a")
        _paste(text)
        return f"Typed {len(text)} characters into \"{name}\" with the real keyboard (field had no background input)."


def _paste(text: str) -> None:
    try:
        old = pyperclip.paste()
    except Exception:
        old = None
    pyperclip.copy(text)
    pyautogui.hotkey("ctrl", "v")
    time.sleep(0.25)
    if old is not None:
        pyperclip.copy(old)


@mcp.tool()
def type_text(text: str, press_enter: bool = False) -> str:
    """Type text into the focused field. Any language/emoji works (pasted via the clipboard,
    which is then put back as it was). For a named field in the background use set_text."""
    with UI_TURN:
        return _type_text(text, press_enter)


def _type_text(text: str, press_enter: bool) -> str:
    _before_control("type_text", chars=len(text))
    _cursor(*_last_cursor(), f"typing {len(text)} chars", hwnd=_fg())
    if text.isascii() and len(text) <= 200 and "\n" not in text:
        pyautogui.write(text, interval=0.01)
    else:
        try:
            old = pyperclip.paste()
        except Exception:
            old = None
        pyperclip.copy(text)
        pyautogui.hotkey("ctrl", "v")
        time.sleep(0.25)
        if old is not None:
            pyperclip.copy(old)
    if press_enter:
        pyautogui.press("enter")
    return f"Typed {len(text)} characters into: {_active_title()}"


_KEY_ALIASES = {"win": "winleft", "windows": "winleft", "return": "enter", "esc": "escape",
                "del": "delete", "pgup": "pageup", "pgdn": "pagedown", "cmd": "winleft"}


@mcp.tool()
def press_keys(keys: str) -> str:
    """Press keys or shortcuts. Combos use '+', several in a row use spaces:
    'ctrl+s', 'alt+tab', 'win+e', 'tab tab enter', 'ctrl+shift+esc'."""
    with UI_TURN:
        _before_control("press_keys", keys=keys)
        _cursor(*_last_cursor(), f"keys {keys[:20]}", hwnd=_fg())
        for combo in keys.split():
            parts = [_KEY_ALIASES.get(k.lower(), k.lower()) for k in combo.split("+") if k]
            if len(parts) == 1:
                pyautogui.press(parts[0])
            else:
                pyautogui.hotkey(*parts)
            time.sleep(0.08)
        return f"Pressed {keys}. Active window: {_active_title()}"


@mcp.tool()
def scroll(amount: int, x: float | None = None, y: float | None = None, coords: str = "image") -> str:
    """Scroll the mouse wheel. Positive = up, negative = down (about 3 lines per unit)."""
    with UI_TURN:
        if x is not None and y is not None:
            sx, sy = _to_screen(x, y, coords)
            pyautogui.moveTo(sx, sy)
            _cursor(sx, sy, f"scroll {amount}", hwnd=_hwnd_at(sx, sy))
        _before_control("scroll", amount=amount)
        pyautogui.scroll(int(amount) * 120)
        return f"Scrolled {amount}"


@mcp.tool()
def drag(x1: float, y1: float, x2: float, y2: float, coords: str = "image") -> str:
    """Drag with the left mouse button from one point to another (sliders, moving files...)."""
    a, b = _to_screen(x1, y1, coords), _to_screen(x2, y2, coords)
    with UI_TURN:
        _before_control("drag", start=a, end=b)
        _cursor(*a, "drag", hwnd=_hwnd_at(*a), click=True)
        pyautogui.moveTo(*a)
        pyautogui.dragTo(*b, duration=0.4, button="left")
        _cursor(*b, "drop", hwnd=_hwnd_at(*b), click=True)
        return f"Dragged {a} -> {b}"


@mcp.tool()
def clipboard(action: str = "get", text: str = "") -> str:
    """Read ('get') or replace ('set') the clipboard text."""
    require_not_paused()
    _require_unlocked()
    audit("clipboard", action=action, chars=len(text))
    if action == "set":
        pyperclip.copy(text)
        return f"Clipboard set ({len(text)} characters)."
    return _clip(pyperclip.paste() or "(clipboard is empty)", 4000)


# ---------------------------------------------------------------- files & commands

@mcp.tool()
def run_command(command: str, timeout: int = 60, max_chars: int = 4000) -> str:
    """Run a PowerShell command and return its output (trimmed to max_chars).
    Commands that could damage the PC or weaken security are blocked."""
    require_not_paused()
    require_command_allowed(command)
    audit("run_command", command=command)
    try:
        r = _shell(command, max(1, min(600, timeout)))
    except subprocess.TimeoutExpired:
        return f"Timed out after {timeout} s."
    out = (r.stdout or "") + (("\n[errors]\n" + r.stderr) if r.stderr.strip() else "")
    return f"exit {r.returncode}\n" + _clip(out or "(no output)", max_chars)


def _default_roots() -> list[str]:
    roots = [str(pathlib.Path.home())]
    for d in ("D:\\", "E:\\"):
        if os.path.isdir(d):
            roots.append(d)
    return roots


@mcp.tool()
def find_files(name: str, folder: str | None = None, limit: int = 40) -> str:
    """Find files whose name contains `name` (wildcards ok: '*.pdf', 'quotation*').
    Searches your user folder and D:/E: unless `folder` is given."""
    audit("find_files", name=name, folder=folder)
    roots = [os.path.expandvars(folder)] if folder else _default_roots()
    pattern = name if any(c in name for c in "*?[") else f"*{name}*"
    rg = shutil.which("rg")
    hits: list[str] = []
    if rg:
        for root in roots:
            r = subprocess.run([rg, "--files", "--hidden", "--iglob", pattern, "--iglob", "!AppData/Local/Temp/**", root],
                               capture_output=True, text=True, encoding="utf-8", errors="replace",
                               timeout=60, creationflags=CREATE_NO_WINDOW, stdin=subprocess.DEVNULL)
            hits += [h for h in r.stdout.splitlines() if h]
            if len(hits) >= limit:
                break
    else:
        import fnmatch
        for root in roots:
            for dp, _, files in os.walk(root):
                hits += [os.path.join(dp, f) for f in files if fnmatch.fnmatch(f.lower(), pattern.lower())]
                if len(hits) >= limit:
                    break
    if not hits:
        return f"No files matching '{pattern}'."
    more = f"\n... {len(hits) - limit} more" if len(hits) > limit else ""
    return "\n".join(hits[:limit]) + more


@mcp.tool()
def search_in_files(text: str, folder: str, file_glob: str = "*", limit: int = 40) -> str:
    """Find lines containing `text` inside files of a folder (fast, uses ripgrep)."""
    audit("search_in_files", text=text, folder=folder)
    rg = shutil.which("rg")
    if not rg:
        raise Refused("ripgrep (rg) is not installed.")
    r = subprocess.run([rg, "-n", "-i", "-F", "--max-count", "3", "--max-columns", "200", "-g", file_glob, text,
                        os.path.expandvars(folder)], capture_output=True, text=True, encoding="utf-8",
                       errors="replace", timeout=90, creationflags=CREATE_NO_WINDOW, stdin=subprocess.DEVNULL)
    lines = r.stdout.splitlines()
    return "\n".join(lines[:limit]) + (f"\n... {len(lines) - limit} more" if len(lines) > limit else "") or "No matches."


@mcp.tool()
def read_file(path: str, max_chars: int = 8000) -> str:
    """Read a text file (trimmed to max_chars)."""
    p = pathlib.Path(os.path.expandvars(path)).expanduser()
    audit("read_file", path=str(p))
    return _clip(p.read_text(encoding="utf-8", errors="replace"), max_chars)


@mcp.tool()
def write_file(path: str, content: str, overwrite: bool = False) -> str:
    """Create a text file. Will not replace an existing file unless overwrite=True,
    and never writes in Windows or Program Files folders."""
    require_not_paused()
    p = pathlib.Path(os.path.expandvars(path)).expanduser()
    require_path_writable(p)
    if p.exists() and not overwrite:
        raise Refused(f"{p} already exists. Pass overwrite=True only if the user agreed to replace it.")
    audit("write_file", path=str(p), chars=len(content), overwrite=overwrite)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8")
    return f"Wrote {len(content)} characters to {p}"


def _seven_zip() -> str | None:
    for c in (shutil.which("7z"), r"C:\Program Files\7-Zip\7z.exe"):
        if c and os.path.exists(c):
            return c
    return None


@mcp.tool()
def archive(action: str, source: str, destination: str) -> str:
    """'zip': pack a file/folder into an archive (.zip/.7z). 'extract': unpack an archive
    (.zip/.7z/.rar/...) into a folder."""
    require_not_paused()
    exe = _seven_zip()
    if not exe:
        raise Refused("7-Zip is not installed.")
    src, dst = os.path.expandvars(source), os.path.expandvars(destination)
    require_path_writable(pathlib.Path(dst))
    audit("archive", action=action, source=src, destination=dst)
    args = [exe, "a", "-bso0", "-bsp0", dst, src] if action == "zip" else [exe, "x", "-bso0", "-bsp0", "-aos", f"-o{dst}", src]
    r = subprocess.run(args, capture_output=True, text=True, timeout=600, creationflags=CREATE_NO_WINDOW, stdin=subprocess.DEVNULL)
    return "Done." if r.returncode == 0 else f"7-Zip error {r.returncode}: {r.stderr.strip()[:500]}"


_IMG = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".ico"}
_DOC = {".md", ".docx", ".html", ".htm", ".odt", ".rtf", ".txt", ".epub", ".tex", ".pptx"}


def _pandoc() -> str | None:
    for c in (shutil.which("pandoc"),
              os.path.join(os.environ.get("LOCALAPPDATA", ""), "Filee", "engines", "pandoc", "pandoc.exe")):
        if c and os.path.exists(c):
            return c
    return None


@mcp.tool()
def convert_file(source: str, destination: str) -> str:
    """Convert images (png/jpg/webp/bmp/gif/ico...) or documents (md/docx/html/odt/rtf/epub...).
    The output type comes from the destination's extension. For other types (PDF, video,
    audio, Excel) open the Filee app instead."""
    require_not_paused()
    src = pathlib.Path(os.path.expandvars(source)).expanduser()
    dst = pathlib.Path(os.path.expandvars(destination)).expanduser()
    require_path_writable(dst)
    if dst.exists():
        raise Refused(f"{dst} already exists.")
    a, b = src.suffix.lower(), dst.suffix.lower()
    audit("convert_file", source=str(src), destination=str(dst))
    if a in _IMG and b in _IMG:
        im = PILImage.open(src)
        if b in (".jpg", ".jpeg") and im.mode in ("RGBA", "P", "LA"):
            im = im.convert("RGB")
        im.save(dst)
        return f"Saved {dst}"
    if a in _DOC and b in _DOC:
        pd = _pandoc()
        if not pd:
            raise Refused("Document conversion needs pandoc; open Filee once and let it download its engines.")
        r = subprocess.run([pd, str(src), "-o", str(dst)], capture_output=True, text=True, timeout=300,
                           creationflags=CREATE_NO_WINDOW, stdin=subprocess.DEVNULL)
        return f"Saved {dst}" if r.returncode == 0 else f"pandoc error: {r.stderr[:500]}"
    raise Refused(f"DeskPilot can't convert {a} to {b}. Use launch_app('Filee') and guide the user, it handles 263 formats.")


# ---------------------------------------------------------------- see media

@mcp.tool()
async def view_image(path: str, max_side: int = 1024, ocr: bool = False) -> list:
    """Look at a photo/picture file: returns it (downscaled JPEG, cheap) plus size, format and
    camera details. ocr=True also reads any text in it (works for AIs without vision too)."""
    from . import media
    audit("view_image", path=path, ocr=ocr)
    try:
        data, info = await asyncio.to_thread(media.view_image, path, max(200, min(2048, max_side)), ocr)
    except FileNotFoundError as e:
        raise Refused(str(e))
    return [Image(data=data, format="jpeg"), info]


@mcp.tool()
async def view_video(path: str, frames: int = 9, start: float | None = None, end: float | None = None,
                     transcribe_audio: bool = False) -> list:
    """Watch a video file cheaply: ONE contact-sheet image of `frames` evenly spaced key frames
    (time stamped), plus length, resolution, codecs and any subtitles. start/end (seconds) zoom
    into a part. transcribe_audio=True adds what is said (offline speech-to-text)."""
    from . import media
    audit("view_video", path=path, frames=frames, transcribe=transcribe_audio)
    try:
        data, info = await asyncio.to_thread(media.view_video, path, frames, start, end, transcribe_audio)
    except (FileNotFoundError, RuntimeError) as e:
        raise Refused(str(e))
    return ([Image(data=data, format="jpeg")] if data else []) + [info]


@mcp.tool()
async def transcribe(path: str, language: str = "auto", max_chars: int = 6000) -> str:
    """Speech to text from an audio or video file (mp3, wav, m4a, mp4, mkv...), offline on this PC,
    with timestamps. language: 'auto' or a code like 'en', 'hi', 'ta'."""
    from . import media
    audit("transcribe", path=path, language=language)
    try:
        return await asyncio.to_thread(media.transcribe, path, language, max_chars)
    except FileNotFoundError as e:
        raise Refused(str(e))


@mcp.tool()
async def read_document(path: str, pages: str = "1-5", show_pages: bool = False, max_chars: int = 8000) -> list:
    """Read a document's text: PDF, Word (docx), PowerPoint (pptx), Excel (xlsx, cell by cell),
    txt/md/csv/json, and odt/rtf/html/epub/doc via pandoc. pages='1-3,7' for PDFs.
    show_pages=True also returns a picture of the PDF pages to see layout, tables and images."""
    from . import media
    audit("read_document", path=path, pages=pages, show_pages=show_pages)
    try:
        data, text = await asyncio.to_thread(media.read_document, path, pages, show_pages, max_chars)
    except (FileNotFoundError, RuntimeError, ValueError, KeyError, zipfile.BadZipFile) as e:
        raise Refused(str(e))
    return ([Image(data=data, format="jpeg")] if data else []) + [text]


@mcp.tool()
async def watch_screen(seconds: float = 4, frames: int = 6, window_title: str | None = None) -> list:
    """Watch the screen (or one window, even if covered) for a few seconds and get ONE contact
    sheet of what happened: to see a video playing, an animation, a loading bar, a slideshow."""
    from . import media
    audit("watch_screen", seconds=seconds, frames=frames, window_title=window_title)
    seconds = max(1.0, min(30.0, seconds))
    if window_title:
        w = _find_window(window_title)
        require_window_allowed(w.title)

        def grab():
            got = _print_window(w._hWnd)
            return got[0] if got else ImageGrab.grab(bbox=(max(w.left, 0), max(w.top, 0), w.left + w.width, w.top + w.height))
    else:
        grab = ImageGrab.grab
    sheet = await asyncio.to_thread(media.watch_frames, grab, seconds, frames)
    buf = io.BytesIO()
    sheet.save(buf, format="JPEG", quality=70)
    return [Image(data=buf.getvalue(), format="jpeg"),
            f"Watched {'window ' + window_title if window_title else 'the screen'} for {seconds:.0f} s: "
            f"{max(2, min(12, frames))} frames, time since start in yellow."]


# ---------------------------------------------------------------- guide the user

@mcp.tool()
def show_highlight(x: float, y: float, width: float, height: float, message: str = "",
                   seconds: float = 8, coords: str = "screen") -> str:
    """Draw a red box with a yellow note on the user's screen to show them where to look or
    click. Clicks pass through it. coords='screen' (describe_screen) or 'image' (last screenshot)."""
    x1, y1 = _to_screen(x, y, coords)
    x2, y2 = _to_screen(x + width, y + height, coords)
    audit("show_highlight", box=(x1, y1, x2, y2), message=message)
    _overlay("highlight", {"x": x1, "y": y1, "w": x2 - x1, "h": y2 - y1, "text": message, "seconds": seconds})
    return f"Showing highlight at ({x1},{y1})-({x2},{y2}) for {seconds:.0f} s."


@mcp.tool()
def highlight_element(name: str, message: str = "", window_title: str | None = None,
                      seconds: float = 8) -> str:
    """Find a button/field by name and draw a box around it with a note, so the user can
    click it themselves."""
    import uiautomation as auto
    with auto.UIAutomationInitializerInThread():
        ctrl = _uia_find(name, None, window_title)
        if ctrl is None:
            raise Refused(f"No element named '{name}'. Run describe_screen to see the names.")
        r = ctrl.BoundingRectangle
        box = (r.left, r.top, r.width(), r.height())
    audit("highlight_element", element=name, message=message)
    _overlay("highlight", {"x": box[0], "y": box[1], "w": box[2], "h": box[3], "text": message or name, "seconds": seconds})
    return f"Highlighted '{name}' at ({box[0]},{box[1]})."


@mcp.tool()
def show_steps(title: str, steps: list[str], current: int = 1, seconds: float = 300) -> str:
    """Show a small always-on-top checklist on the user's screen. Steps before `current`
    are ticked, `current` is highlighted. Call again with current+1 as they progress."""
    audit("show_steps", title=title, current=current, count=len(steps))
    _overlay("steps", {"title": title, "steps": steps[:15], "current": current, "seconds": seconds})
    return f"Showing '{title}' at step {current}/{len(steps)}."


@mcp.tool()
def show_message(text: str, seconds: float = 6) -> str:
    """Pop a short note in the bottom-right corner of the user's screen."""
    audit("show_message", text=text)
    _overlay("message", {"text": text, "seconds": seconds})
    return "Shown."


@mcp.tool()
def clear_guides() -> str:
    """Remove every highlight, checklist and note DeskPilot is showing."""
    for k in list(_overlays):
        p = _overlays.pop(k)
        if p.poll() is None:
            p.terminate()
    return "Cleared."


@mcp.tool()
def get_shortcuts(app: str = "windows") -> str:
    """Keyboard shortcuts to teach the user. app: windows, explorer, chrome, edge, office,
    word, excel, vscode, powertoys, sharex, everything, filee, text, or 'list'."""
    audit("get_shortcuts", app=app)
    return sc.lookup(app)


# ---------------------------------------------------------------- Pilot apps

@mcp.tool()
def craft_apps() -> str:
    """List the Pilot apps (PilotPhoto, PilotWord, PilotGrid, PilotCAD, PilotTexture, PilotInspect...,
    plus SolidCraft 3D CAD when installed) that DeskPilot can drive through their own AI tools."""
    audit("craft_apps")
    from . import craft
    return craft.apps_text()


@mcp.tool()
async def craft_tools(app: str, tool: str | None = None, filter: str | None = None) -> str:
    """List one Pilot app's tools (starts the app's AI connection on first use). Pass `tool`
    to get that tool's full description and arguments. `filter` narrows the list by a word."""
    audit("craft_tools", app=app, tool=tool)
    from . import craft
    try:
        return await craft.tools_text(app, tool, filter)
    except (ValueError, asyncio.TimeoutError) as e:
        raise Refused(str(e) or f"{app} did not start in time.")


@mcp.tool()
async def craft_call(app: str, tool: str, arguments: dict | None = None, user_confirmed: bool = False,
                     timeout: float = 180) -> list:
    """Run one tool of a Pilot app, e.g. app='pilotgrid', tool='batch', arguments={...}.
    The app stays open between calls, so designs/projects stay loaded. Tools that send, delete or
    publish (e.g. sending an email) need user_confirmed=true, set ONLY after the user said yes."""
    require_not_paused()
    audit("craft_call", app=app, tool=tool, arguments=json.dumps(arguments or {})[:300], confirmed=user_confirmed)
    from . import craft
    try:
        return await craft.call(app, tool, arguments or {}, user_confirmed, timeout)
    except PermissionError as e:
        raise Refused(str(e))
    except asyncio.TimeoutError:
        raise Refused(f"{app}.{tool} took longer than {timeout:.0f} s.")


@mcp.tool()
async def craft_open(app: str) -> str:
    """Open a Pilot app ON SCREEN and connect to its window, so the user watches the AI (and its
    agents) work live. Works for apps with a live control server (PilotPhoto, PilotWord, PilotDeck,
    PilotVector...); others open normally while DeskPilot works in a background copy."""
    require_not_paused()
    audit("craft_open", app=app)
    from . import craft
    try:
        return await craft.open_on_screen(app)
    except ValueError as e:
        raise Refused(str(e))


@mcp.tool()
async def craft_close(app: str | None = None) -> str:
    """Stop one Pilot app's AI connection (or all of them) to free memory. Save work first."""
    audit("craft_close", app=app)
    from . import craft
    return await craft.close(app)


# ---------------------------------------------------------------- agents

@mcp.tool()
async def run_agents(title: str, agents: list[dict], max_parallel: int = 6, show_panel: bool = True,
                     show_windows: str = "auto") -> str:
    """Send several agents to do work at the same time and report back. You plan; they act.
    agents = [{"name": "sheet", "steps": [STEP, ...], "stop_on_error": true}, ...]
    STEP = {"tool": "<any DeskPilot tool>", "args": {...}}            e.g. click_element, type_text, run_command, find_files
         | {"app": "<Pilot app>", "tool": "<its tool>", "args": {...}}  e.g. pilotgrid write_range
         | {"tool": "wait", "args": {"seconds": 2}}
    Agents run in parallel (mouse/keyboard steps take turns, one mouse). A live panel shows progress
    on the user's screen. Every result is saved in a results folder with REPORT.md.
    show_windows: 'auto' (one window -> brought forward, several -> arranged side by side),
    'front', 'tile' or 'off' (stay fully in the background). Never takes keyboard focus.
    Limits: up to 16 agents work at once (default 6), 64 agents / 500 steps per task;
    heavy jobs (speech, video, PDF renders) are further limited by the PC's free memory.
    Returns a task id at once: then call task_wait (blocks until done) or task_status."""
    from . import tasks
    tid = await tasks.start(title, agents, max_parallel, show_panel, _overlay, show_windows)
    return (f"Started task {tid} with {len(agents)} agent(s). Call task_wait('{tid}') for the report, "
            f"task_status('{tid}') to peek, cancel_task('{tid}') to stop.")


@mcp.tool()
async def run_auto(title: str, steps: list[dict], max_parallel: int = 6, show_panel: bool = True,
                   show_windows: str = "auto") -> str:
    """FASTEST WAY TO DO MANY THINGS: give one flat to-do list and DeskPilot splits it into parallel
    agents by itself. Steps in the same Pilot app or window stay together in order; steps that use
    the real keyboard/focus share one 'screen' agent; everything else runs at the same time.
    STEP = {"tool": ..., "args": {...}} | {"app": ..., "tool": ..., "args": {...}}
           optional: "id": "totals", "after": ["totals"] or [3] (wait for other steps), "agent": "name" (force a group)
    Returns the plan and a task id; then task_wait gives the report incl. time saved."""
    from . import tasks
    agents = tasks.plan(steps)
    tid = await tasks.start(title, agents, max_parallel, show_panel, _overlay, show_windows)
    lines = [f"Started task {tid}: {len(steps)} steps split into {len(agents)} parallel agent(s):"]
    for a in agents:
        lines.append(f"  - {a['name']}: steps {', '.join(str(s['_id']) for s in a['steps'])}")
    lines.append(f"Call task_wait('{tid}') for the report.")
    return "\n".join(lines)


@mcp.tool()
async def task_wait(task_id: str, timeout: float = 180) -> str:
    """Wait for a task's agents to finish (up to `timeout` seconds) and return their report."""
    from . import tasks
    return await tasks.wait(task_id, timeout)


@mcp.tool()
def task_status(task_id: str | None = None) -> str:
    """Progress of one task (or the last few): each agent's state, step and latest result."""
    from . import tasks
    return tasks.status(task_id)


@mcp.tool()
def task_results(task_id: str, agent: str | None = None) -> str:
    """Full report of a task (or one agent): every step's result and the files it produced."""
    from . import tasks
    return tasks.report(task_id, full=True, agent=agent)


@mcp.tool()
def cancel_task(task_id: str) -> str:
    """Stop a running task's agents."""
    from . import tasks
    return tasks.cancel(task_id)


def _register_agent_tools() -> None:
    from . import tasks
    tasks.register_cursors(_cursor, _cursor_heartbeat, _locate_step)
    tasks.register_windows(_reveal, _arrange, _step_hwnd)
    tasks.register({f.__name__: f for f in (
        describe_screen, screenshot, list_windows, pc_status, list_processes, focus_window, launch_app,
        open_target, click, click_element, set_text, type_text, press_keys, scroll, drag, clipboard, run_command,
        find_files, search_in_files, read_file, write_file, archive, convert_file, show_highlight,
        highlight_element, show_message, get_shortcuts,
        view_image, view_video, transcribe, read_document, watch_screen,
        studio_tools, studio_project, studio_shelf, studio_open, studio_layout,
        editors_make, editors_open, editors_formats, craft_find_command, craft_apply)})


# ---------------------------------------------------------------- Studio (one dashboard for every editing tool)

@mcp.tool()
def studio_tools(job: str | None = None) -> str:
    """Every editing tool the Studio knows, grouped by job (photo, develop, vector, layout, ui, video,
    motion, animation, audio, pdf, docs, sheets, slides, cad): installed or not, AI-drivable or not."""
    from .studio import core
    audit("studio_tools", job=job)
    lines = []
    for j in core.tools_by_job():
        if job and job.lower() not in (j["id"], j["label"].lower()):
            continue
        items = ", ".join(f"{t['name']}{' [AI]' if t['drive'] == 'mcp' else ''}{'' if t['installed'] else ' (not installed)'}"
                          for t in j["tools"])
        lines.append(f"{j['label']}: {items}")
    return "\n".join(lines) + "\n[AI] = exact control via craft_call; others via click_element/set_text."


@mcp.tool()
def studio_project(name: str | None = None) -> str:
    """Create or select a Studio project. Its folder is the shared Asset Shelf: save every element
    there so other agents and tools can pick it up. Returns the folder path."""
    from .studio import core
    audit("studio_project", name=name)
    folder = core.project_dir(name)
    return f"Project folder (Asset Shelf): {folder}\nOther projects: {', '.join(core.projects())}"


@mcp.tool()
def studio_shelf(project: str | None = None, limit: int = 40) -> str:
    """List the files on a project's Asset Shelf (newest first) with their type."""
    from .studio import core
    audit("studio_shelf", project=project)
    items = core.shelf(project)[:limit]
    if not items:
        return f"The shelf is empty: {core.project_dir(project)}"
    return "\n".join(f"{a['kind']:6} {a['rel']}  ({a['size'] // 1024} KB)  {a['path']}" for a in items)


@mcp.tool()
def studio_open(tool: str, file: str | None = None, arrange: str | None = None) -> str:
    """Open an editing tool from the Studio (optionally with a file from the shelf: "open it in the
    video editor"). arrange='auto'/'2'/'3'/'4' then lays the open tools side by side. If the tool is
    not installed, returns its official download page."""
    from .studio import core
    require_not_paused()
    audit("studio_open", tool=tool, file=file)
    r = core.launch(tool, file)
    if r.get("ok") and arrange:
        core.wait_for_window(tool, 25)
        lay = core.layout(None, arrange)
        return r["message"] + ". " + lay["message"]
    return r["message"]


@mcp.tool()
def studio_layout(tools: list[str] | None = None, mode: str = "auto") -> str:
    """Put open editing tools side by side next to the Studio dashboard (mode 1/2/3/4/auto)."""
    from .studio import core
    require_not_paused()
    audit("studio_layout", tools=tools, mode=mode)
    return core.layout(tools, mode)["message"]


@mcp.tool()
def studio_launch() -> str:
    """Open DeskPilot Desk Agents (projects, Asset Shelf, agents, and buttons for the Editing and Writing Studios)."""
    require_not_paused()
    exe = next((p for p in (pathlib.Path(sys.executable).with_name(n) for n in ("deskpilot-agents.exe", "deskpilot-studio.exe")) if p.exists()), None)
    if exe is None:
        raise Refused("DeskPilot Desk Agents is not installed with this DeskPilot.")
    from .studio.core import popen_free
    popen_free([str(exe)])          # stays open after the AI session ends
    return "DeskPilot Desk Agents is opening on the left of the screen."


# ---------------------------------------------------------------- built-in editors (no other app needed)

EDITOR_KINDS = ("video", "nodes", "raw", "scene3d", "captions", "motion", "pdf_fields", "audio", "photo", "pdf", "doc", "sheet", "svg", "sound", "pdf_images", "pdf_compress")


@mcp.tool()
def editors_make(kind: str, spec: dict | list | str, output: str, project: str | None = None, src: str | None = None) -> str:
    """Make a finished file with DeskPilot Studio's own editors engine - no other app needed.
    kind: scene3d (a .dp3d 3D scene: {objects: [{type, params, pos, rot, scl, mat: {color, rough, metal, opacity, emit}}], light, background}; open it with editors_open to render / export STL), raw (develop a camera RAW `src`: exposure, temperature, tint, highlights, shadows, contrast, saturation, sharpen, wb), video (timeline -> MP4), nodes (compositing graph: media/color/gradient/text -> blur/grade/transform/key/mask -> merge -> output), captions (timeline -> speech captioned offline: .srt, .dpvideo or .mp4), motion (keyframed motion graphics -> MP4/GIF/PNG), audio (mix clips),
    photo (edit chain on src, or a new canvas), pdf (merge/split/reorder/rotate/notes), doc (HTML -> .docx),
    sheet (rows/cells -> .xlsx/.csv), svg (write SVG text for the Design editor), sound (spec = pad|pulse|whoosh|beep|noise,
    output .wav), pdf_images (src PDF -> PNG pages in folder 'output'), pdf_compress (src PDF -> smaller PDF).
    Paths in spec are relative to the project folder (the shared Asset Shelf) or absolute.
    Call editors_formats(kind) first for the exact spec with an example. The file lands on the shelf and
    can be opened for the user with editors_open."""
    from .studio import engine as E
    require_not_paused()
    audit("editors_make", kind=kind, output=output, project=project)
    if isinstance(spec, str) and kind not in ("doc", "svg", "sound"):
        spec = json.loads(spec)
    k = kind.lower()
    if output.lower().endswith((".dpvideo", ".dpmotion", ".dpaudio", ".dpvector")):
        return json.dumps(E.save_text(json.dumps(spec, indent=1), output, project))   # editable project for the user
    if k == "captions":           # spec = a video timeline; output .srt, .dpvideo (timeline + captions) or .mp4
        caps = E.auto_captions(spec, project, (spec.get("language") if isinstance(spec, dict) else None) or "auto")
        if output.lower().endswith(".srt"):
            r = E.write_srt(caps, output, project)
        else:
            full = {**spec, "overlays": [o for o in spec.get("overlays", []) if not o.get("caption")] + caps}
            r = E.save_text(json.dumps(full, indent=1), output, project) if output.lower().endswith(".dpvideo") else E.render_video(full, output, project)
        r = {**r, "captions": len(caps)}
    elif k == "video":
        r = E.render_video(spec, output, project)
    elif k == "scene3d":          # a 3D scene for the 3D editor (.dp3d): objects with type box/sphere/cylinder/cone/torus/plane/lathe/extrude
        r = E.save_text(json.dumps(spec, indent=1), output if output.lower().endswith(".dp3d") else output + ".dp3d", project)
    elif k == "nodes":            # node compositing graph -> .mp4 / .gif / .png (or save .dpnodes)
        r = E.save_text(json.dumps(spec, indent=1), output, project) if output.lower().endswith(".dpnodes") else E.render_nodes(spec, output, project)
    elif k == "motion":
        r = E.render_motion(spec, output, project)
    elif k == "audio":
        r = E.render_audio(spec if isinstance(spec, dict) else {"clips": spec}, output, project)
    elif k == "photo":
        r = E.photo_edit(src, spec if isinstance(spec, list) else spec.get("ops", []), output, project)
    elif k == "pdf":
        r = E.pdf_build(spec["pages"] if isinstance(spec, dict) else spec, output, project,
                        spec.get("annotations") if isinstance(spec, dict) else None,
                        spec.get("fields") if isinstance(spec, dict) else None)
    elif k == "raw":              # develop a camera RAW (src) with spec settings -> .png / .jpg / .tif (16-bit)
        r = E.raw_export(str(E.resolve(src, project)), spec if isinstance(spec, dict) else {}, output, project)
    elif k == "pdf_fields":         # list a PDF's form fields (src); output is ignored
        r = {"fields": E.pdf_fields(str(E.resolve(src, project)))}
    elif k == "doc":
        r = E.html_to_docx(spec if isinstance(spec, str) else spec.get("html", ""), output, project)
    elif k == "sheet":
        r = E.xlsx_write(spec, output, project)
    elif k == "svg":
        r = E.save_text(spec if isinstance(spec, str) else spec.get("svg", ""), output, project)
    elif k == "sound":
        sp = spec if isinstance(spec, dict) else {"kind": spec}
        r = E.tone(output, project, float(sp.get("seconds", 8)), sp.get("kind", "pad"))
    elif k == "pdf_images":
        r = E.pdf_to_images(str(E.resolve(src, project)), output, project)
    elif k == "pdf_compress":
        r = E.pdf_compress(str(E.resolve(src, project)), output, project)
    else:
        raise Refused(f"kind must be one of {', '.join(EDITOR_KINDS)}")
    return json.dumps(r)


@mcp.tool()
def craft_find_command(query: str, app: str | None = None, limit: int = 30) -> str:
    """Search the command registries of all Pilot apps (about 9,400 commands across PilotPhoto, PilotLight,
    PilotVector, PilotDesign, PilotFrame, PilotDeck, PilotFilm, PilotFX, PilotAnimate, PilotSound, PilotWord, PilotGrid,
    PilotPDF, PilotCAD, SolidCraft, PilotTexture, PilotMaterial). Returns command ids to use with craft_apply or craft_call."""
    from .studio import craftlink
    audit("craft_find_command", query=query, app=app)
    hits = craftlink.search(query, [app] if app else None, limit)
    return "\n".join(f"{h['app']:13} {h['id']:42} {h.get('title', '')}" for h in hits) or "No command matched."


@mcp.tool()
def craft_apply(app: str, command: str, output: str, file: str | None = None, params: dict | None = None, project: str | None = None) -> str:
    """Open `file` in a Craft app's own engine (headless), run one of its commands (find ids with craft_find_command)
    and save the result to `output` (relative to the Studio project). Example: app=photocraft,
    command=filter.blur.gaussianBlur, params={"radius": 8}, file=photo.png, output=photo-soft.png."""
    from .studio import craftlink, engine as E
    require_not_paused()
    audit("craft_apply", app=app, command=command, file=file, output=output)
    src = str(E.resolve(file, project)) if file else None
    return json.dumps(craftlink.run_on_file(app, src, command, params or {}, str(E.out_path(output, project))))


@mcp.tool()
def editors_formats(kind: str | None = None) -> str:
    """The exact JSON spec (with a working example) for editors_make: video, motion, audio, photo, pdf, doc, sheet."""
    from .studio import engine as E
    return json.dumps(E.SPEC_HELP.get(kind, E.SPEC_HELP) if kind else E.SPEC_HELP, indent=1)


@mcp.tool()
def editors_open(file: str, editor: str | None = None, project: str | None = None) -> str:
    """Show a file to the user in a DeskPilot studio, opening that studio's window if needed: the Editing Studio
    (photo, vector, video, motion, audio, model3d, nodes) or the Writing Studio (docs, pdf, sheets, slides). The
    studio and editor are picked from the file type when omitted.
    .dpvideo/.dpmotion/.dpaudio/.dpvector/.dpphoto project files open as editable timelines/layers."""
    from .studio import engine as E, studios
    require_not_paused()
    audit("editors_open", file=file, editor=editor)
    path = E.resolve(file, project)
    if not path.exists():
        raise Refused(f"No such file: {path}")
    studio = next((k for k, v in studios.STUDIOS.items() if editor in v["workspaces"]), None) or studios.studio_for_file(str(path))
    name = studios.STUDIOS[studio]["name"]
    E.request_open(str(path), editor, studio)

    def is_this(cmd: str) -> bool:
        if f"deskpilot-{studio}" in cmd:
            return True
        # the generic window: --studio says which; without it, it is the Editing Studio
        return ("deskpilot-editors" in cmd or "studio.suite" in cmd) and (f"--studio {studio}" in cmd or (studio == "editing" and "--studio" not in cmd))
    running = any(is_this(" ".join(p.info.get("cmdline") or [])) for p in psutil.process_iter(["cmdline"]))
    if not running:
        exe = pathlib.Path(sys.executable).with_name(f"deskpilot-{studio}.exe")
        from .studio.core import popen_free
        popen_free([str(exe)] if exe.exists() else [sys.executable, "-m", "deskpilot.studio.suite", "--studio", studio])
        return f"Opening the DeskPilot {name} with {path.name}."
    return f"Opened {path.name} in the DeskPilot {name}."


@mcp.tool()
def deskpilot_doctor() -> str:
    """Self-check: is DeskPilot paused or the PC locked, memory and disk, which media engines and
    Pilot apps are available, which AI apps are connected - with how to fix anything missing."""
    from . import doctor
    audit("deskpilot_doctor")
    return doctor.report()


@mcp.tool()
def deskpilot_guide(topic: str | None = None) -> str:
    """The DeskPilot playbook: the fast workflow, which tool to use when, run_auto examples,
    Pilot app tips and the rules. topic narrows it: 'workflow', 'choosing', 'run_auto',
    'pilot', 'rules', 'setup'."""
    from . import doctor
    return doctor.guide(topic)


@mcp.tool()
def control_status() -> str:
    """Whether DeskPilot is paused, and where its audit log is."""
    return (f"DeskPilot is {'PAUSED by the user' if is_paused() else 'active'}. "
            f"Pause: Start menu > DeskPilot > Pause (or move the mouse hard into the top-left corner "
            f"to stop one action). Audit log: {AUDIT_LOG}")


_register_agent_tools()      # after every tool above is defined


def main() -> None:
    if "--setup" in sys.argv:
        from . import connect
        raise SystemExit(connect.main(sys.argv))
    if "--http" in sys.argv:
        mcp.settings.host = "127.0.0.1"
        port = sys.argv[sys.argv.index("--port") + 1] if "--port" in sys.argv else "8765"
        mcp.settings.port = int(port)
        mcp.run(transport="streamable-http")
    else:
        mcp.run()


if __name__ == "__main__":
    main()
