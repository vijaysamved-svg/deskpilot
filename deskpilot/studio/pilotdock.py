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

NEED_MB = 700          # free memory one Pilot app needs to start reliably (window + graphics memory)
PANEL = 440            # the Studio's width while an app is docked

user32 = ctypes.windll.user32
WM_CLOSE = 0x0010
SW_RESTORE, SW_MAXIMIZE = 9, 3
SPI_GETWORKAREA = 0x0030
_opened: list[tuple[float, str]] = []   # (time, program name) of the Pilot apps the Studio opened, oldest first


def free_mb() -> int:
    return int(psutil.virtual_memory().available / 2**20)


def _pids(program: str) -> set[int]:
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
        for _, hwnd in _windows(pids):
            user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
        for _ in range(30):                      # up to 15 s: the app may ask to save first
            time.sleep(0.5)
            if not _pids(program):
                closed.append(program.removesuffix(".exe"))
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


def running(programs: list[str]) -> list[str]:
    """Which of `programs` are open now."""
    return [p.removesuffix(".exe") for p in programs if _pids(p)]
