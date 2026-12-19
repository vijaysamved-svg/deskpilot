"""Pilot apps inside DeskPilot Studio: open one docked beside the Studio, with a memory guard.

The Studio stays a slim panel on the left (shelf, projects, agents); the Pilot app fills the rest of the
screen. Before an app opens, the guard checks free memory: a Pilot app needs about NEED_MB, and on a small PC
opening one more would make the graphics driver refuse it (the app then closes on start). So the guard first
asks the other Pilot apps the Studio opened to close, the normal way (WM_CLOSE: each can still ask to save),
oldest first, until there is room. It never force-quits anything.
"""
from __future__ import annotations

import ctypes
import os
import time
from ctypes import wintypes

import psutil

NEED_MB = int(os.environ.get("DESKPILOT_PILOT_NEED_MB", "700"))   # free memory one Pilot app needs (window + graphics memory); tests may lower it
PANEL = 440            # the Studio's width while an app is docked

user32 = ctypes.windll.user32
WM_CLOSE = 0x0010
SW_RESTORE, SW_MAXIMIZE = 9, 3
SPI_GETWORKAREA = 0x0030
_opened: list[tuple[float, str]] = []   # (time, program name) of the Pilot apps the Studio opened, oldest first


def free_mb() -> int:
    return int(psutil.virtual_memory().available / 2**20)


def _pids(program: str) -> set[int]:
    """Processes of `program`: a program name (pilotphoto.exe), or a full path when only that copy counts
    (Studio 3D's engine, so a separately installed Blender is never mistaken for it)."""
    if os.sep in program or "/" in program:
        want = os.path.normcase(os.path.abspath(program))
        found = set()
        for p in psutil.process_iter(["name", "exe"]):
            try:
                if os.path.normcase(p.info.get("exe") or "") == want:
                    found.add(p.pid)
            except (psutil.Error, OSError):
                pass
        return found
    name = program.lower()
    return {p.pid for p in psutil.process_iter(["name"]) if (p.info.get("name") or "").lower() == name}


def _windows(pids: set[int]) -> list[tuple[int, int]]:
    """Visible top-level windows of `pids`, as (area, hwnd), largest first."""
    found: list[tuple[int, int]] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in pids and user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd):
            r = wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(r))
            found.append(((r.right - r.left) * (r.bottom - r.top), hwnd))
        return True

    user32.EnumWindows(each, 0)
    return sorted(found, reverse=True)


def studio_window() -> int | None:
    """This Studio's own window (it belongs to this Python process)."""
    w = _windows({os.getpid()})
    return w[0][1] if w else None


def note_opened(program: str) -> None:
    _opened[:] = [(t, p) for t, p in _opened if p.lower() != program.lower()] + [(time.time(), program)]


def make_room(keep: str, need: int = NEED_MB) -> dict:
    """Close other Pilot apps the Studio opened (politely, oldest first) until `need` MB are free."""
    closed: list[str] = []
    for _, program in list(_opened):
        if free_mb() >= need:
            break
        if program.lower() == keep.lower():
            continue
        pids = _pids(program)
        if not pids:
            continue
        for hwnd in windows_of(program):
            user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
        for _ in range(30):                      # up to 15 s: the app may ask to save first
            time.sleep(0.5)
            if not _pids(program):
                closed.append("Studio 3D" if "studio3d" in program.lower() else os.path.basename(program).removesuffix(".exe"))
                break
    return {"free_mb": free_mb(), "closed": closed, "enough": free_mb() >= need}


def wait_window(program: str, timeout: float = 30.0) -> int | None:
    end = time.time() + timeout
    while time.time() < end:
        w = _windows(_pids(program))
        if w and w[0][0] > 200 * 200:
            return w[0][1]
        time.sleep(0.4)
    return None


def _work_area() -> tuple[int, int, int, int]:
    r = wintypes.RECT()
    user32.SystemParametersInfoW(SPI_GETWORKAREA, 0, ctypes.byref(r), 0)
    return r.left, r.top, r.right, r.bottom


def dock(app_hwnd: int, studio_hwnd: int | None = None, panel: int = PANEL) -> bool:
    """Studio as a left panel, the app filling the rest of the work area."""
    left, top, right, bottom = _work_area()
    studio_hwnd = studio_hwnd or studio_window()
    ok = True
    for hwnd, x, w in ((studio_hwnd, left, panel), (app_hwnd, left + panel, right - left - panel)):
        if not hwnd:
            ok = False
            continue
        user32.ShowWindow(hwnd, SW_RESTORE)
        ok &= bool(user32.SetWindowPos(hwnd, 0, x, top, w, bottom - top, 0x0040))   # SWP_SHOWWINDOW
    if app_hwnd:
        user32.SetForegroundWindow(app_hwnd)
    return ok


def undock(studio_hwnd: int | None = None) -> bool:
    hwnd = studio_hwnd or studio_window()
    if not hwnd:
        return False
    user32.ShowWindow(hwnd, SW_MAXIMIZE)
    user32.SetForegroundWindow(hwnd)
    return True


def dark_title_bar(hwnd: int, caption: str = "#212226", text: str = "#e9e9ec") -> bool:
    """Windows 11: the title bar in the Studio's own colours (dark mode, caption and text colour, border).
    Keeps the real Windows frame, so snapping, resizing and rounded corners keep working. Older Windows: dark mode only."""
    dwm = ctypes.windll.dwmapi
    def rgb(c: str) -> int:
        c = c.lstrip("#")
        return int(c[4:6], 16) << 16 | int(c[2:4], 16) << 8 | int(c[0:2], 16)   # COLORREF is 0x00BBGGRR
    ok = True
    for attr, value in ((20, 1), (34, rgb(caption)), (35, rgb(caption)), (36, rgb(text))):  # dark mode, border, caption, text
        v = ctypes.c_int(value)
        ok &= dwm.DwmSetWindowAttribute(wintypes.HWND(hwnd), attr, ctypes.byref(v), ctypes.sizeof(v)) == 0
    return ok


def set_icon(hwnd: int, ico: str) -> bool:
    """The DeskPilot icon on the window's title bar and taskbar button."""
    user32.LoadImageW.restype = wintypes.HANDLE
    user32.LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int, ctypes.c_int, wintypes.UINT]
    user32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    ok = False
    for which, size in ((1, 32), (0, 16)):                       # ICON_BIG, ICON_SMALL
        h = user32.LoadImageW(None, ico, 1, size, size, 0x0010)   # IMAGE_ICON, LR_LOADFROMFILE
        if h:
            user32.SendMessageW(hwnd, 0x0080, which, h)            # WM_SETICON
            ok = True
    return ok


def running(programs: list[str]) -> list[str]:
    """Which of `programs` are open now."""
    return [p.removesuffix(".exe") for p in programs if _pids(p)]


# ------------------------------------------------------------------ one window: a Pilot app inside the Studio window
GWL_STYLE = -16
WS_CHILD, WS_POPUP, WS_CLIPSIBLINGS, WS_CLIPCHILDREN = 0x40000000, 0x80000000, 0x04000000, 0x02000000
WS_FRAME = 0x00C00000 | 0x00040000 | 0x00020000 | 0x00010000 | 0x00080000   # caption, sizing frame, min, max, system menu
SWP_NOZORDER, SWP_FRAMECHANGED, SWP_SHOWWINDOW, SWP_NOACTIVATE = 0x0004, 0x0020, 0x0040, 0x0010
SW_HIDE, SW_SHOW = 0, 5
user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
user32.GetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int]
user32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
user32.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
user32.SetParent.restype = wintypes.HWND
user32.SetParent.argtypes = [wintypes.HWND, wintypes.HWND]
_embedded: dict[int, int] = {}          # app window -> its own style before it was placed in the Studio


def embed(app_hwnd: int, rect: tuple[int, int, int, int] | None, studio_hwnd: int | None = None) -> bool:
    """Place a Pilot app's window inside the Studio window, as a child without its own frame.
    rect = (x, y, width, height) in the Studio's client pixels; None keeps it hidden until place()."""
    studio_hwnd = studio_hwnd or studio_window()
    if not (app_hwnd and studio_hwnd):
        return False
    style = user32.GetWindowLongPtrW(app_hwnd, GWL_STYLE)
    _embedded.setdefault(app_hwnd, style)
    user32.ShowWindow(app_hwnd, SW_RESTORE)
    user32.SetWindowLongPtrW(app_hwnd, GWL_STYLE, (style & ~(WS_POPUP | WS_FRAME)) | WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN)
    user32.SetParent(app_hwnd, studio_hwnd)
    # the Studio's web view must not paint over its new child
    sty = user32.GetWindowLongPtrW(studio_hwnd, GWL_STYLE)
    user32.SetWindowLongPtrW(studio_hwnd, GWL_STYLE, sty | WS_CLIPCHILDREN)
    return place(app_hwnd, rect)


def place(app_hwnd: int, rect: tuple[int, int, int, int] | None) -> bool:
    """Move an embedded app to rect (Studio client pixels) on top of the web view, or hide it (None)."""
    if not app_hwnd or not user32.IsWindow(app_hwnd):
        return False
    if rect is None:
        user32.ShowWindow(app_hwnd, SW_HIDE)
        return True
    x, y, w, h = (int(v) for v in rect)
    ok = bool(user32.SetWindowPos(app_hwnd, 0, x, y, max(1, w), max(1, h), SWP_FRAMECHANGED | SWP_SHOWWINDOW))   # 0 = HWND_TOP
    user32.SetFocus(app_hwnd)
    return ok


def release(app_hwnd: int) -> bool:
    """Give an embedded app its own window back (frame and all), maximized."""
    style = _embedded.pop(app_hwnd, None)
    if style is None or not user32.IsWindow(app_hwnd):
        return False
    user32.SetParent(app_hwnd, None)
    user32.SetWindowLongPtrW(app_hwnd, GWL_STYLE, style)
    user32.SetWindowPos(app_hwnd, 0, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_SHOWWINDOW | 0x0001 | 0x0002)   # keep size and place
    user32.ShowWindow(app_hwnd, SW_MAXIMIZE)
    return True


def embedded_windows() -> list[int]:
    return [h for h in _embedded if user32.IsWindow(h)]


def _pid_of(hwnd: int) -> int:
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value


def windows_of(program: str) -> list[int]:
    """The windows of a Pilot app: its own (largest first) and, when it lives inside the Studio, that one."""
    pids = _pids(program)
    return [h for _, h in _windows(pids)] + [h for h in embedded_windows() if _pid_of(h) in pids]
