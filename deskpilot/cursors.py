"""Agent presence on screen, attached to the window each agent works in:
  * a glowing coloured frame around that window with an "<agent> is working here" badge,
  * the agent's cursor: a solid pointer with a white edge and a rounded label under it.
Each piece is a click-through per-pixel-alpha window (Win32 UpdateLayeredWindow) placed directly
ABOVE its target window in the z-order - so other apps on top cover it naturally, and it is not
shown for minimized windows or windows on another virtual desktop.
Run as: pythonw -m deskpilot.overlay '{"kind": "cursors", "file": "..."}'
"""
from __future__ import annotations

import colorsys
import ctypes
import json
import os
import time
import tkinter as tk
from ctypes import wintypes

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

user32, gdi32, dwm = ctypes.windll.user32, ctypes.windll.gdi32, ctypes.windll.dwmapi
VP = ctypes.c_void_p
for f in (user32.GetDC, gdi32.CreateCompatibleDC, gdi32.CreateDIBSection, gdi32.SelectObject,
          user32.GetParent, user32.GetWindow):
    f.restype = VP
user32.GetDC.argtypes = [VP]
user32.ReleaseDC.argtypes = [VP, VP]
gdi32.CreateCompatibleDC.argtypes = [VP]
gdi32.SelectObject.argtypes = [VP, VP]
gdi32.DeleteObject.argtypes = [VP]
gdi32.DeleteDC.argtypes = [VP]
for f in (user32.IsWindowVisible, user32.IsIconic, user32.IsWindow):
    f.argtypes = [VP]
user32.GetParent.argtypes = [VP]
user32.GetWindow.argtypes = [VP, ctypes.c_uint]
user32.SetWindowPos.argtypes = [VP, VP, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
user32.GetWindowLongW.argtypes = [VP, ctypes.c_int]
user32.SetWindowLongW.argtypes = [VP, ctypes.c_int, ctypes.c_long]
user32.ShowWindow.argtypes = [VP, ctypes.c_int]
dwm.DwmGetWindowAttribute.argtypes = [VP, wintypes.DWORD, VP, wintypes.DWORD]


class _POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


class _SIZE(ctypes.Structure):
    _fields_ = [("cx", wintypes.LONG), ("cy", wintypes.LONG)]


class _BLEND(ctypes.Structure):
    _fields_ = [("BlendOp", ctypes.c_ubyte), ("BlendFlags", ctypes.c_ubyte),
                ("SourceConstantAlpha", ctypes.c_ubyte), ("AlphaFormat", ctypes.c_ubyte)]


class _BIH(ctypes.Structure):
    _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
                ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG),
                ("biYPelsPerMeter", wintypes.LONG), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]


gdi32.CreateDIBSection.argtypes = [VP, ctypes.POINTER(_BIH), ctypes.c_uint, ctypes.POINTER(VP), VP, wintypes.DWORD]
user32.UpdateLayeredWindow.argtypes = [VP, VP, ctypes.POINTER(_POINT), ctypes.POINTER(_SIZE), VP,
                                       ctypes.POINTER(_POINT), wintypes.DWORD, ctypes.POINTER(_BLEND), wintypes.DWORD]

GWL_EXSTYLE = -20
EX = 0x80000 | 0x20 | 0x80 | 0x08000000      # layered | transparent (click-through) | toolwindow | noactivate
HWND_TOPMOST, HWND_NOTOPMOST, HWND_TOP = VP(-1), VP(-2), VP(0)
SWP_NOSIZE, SWP_NOACTIVATE, SWP_NOOWNERZORDER = 0x0001, 0x0010, 0x0200
GW_HWNDPREV = 3
S = 3                                         # supersampling for smooth edges
FONTS_DIR = os.path.join(os.environ.get("WINDIR") or os.environ.get("SystemRoot") or r"C:\Windows", "Fonts")

BASE_COLORS = ["#d97757", "#2563eb", "#16a34a", "#c026d3", "#0891b2", "#e11d48", "#7c3aed", "#ca8a04",
               "#0d9488", "#ea580c", "#4f46e5", "#65a30d"]


def color_for(i: int) -> tuple[int, int, int]:
    if i < len(BASE_COLORS):
        h = BASE_COLORS[i].lstrip("#")
        return tuple(int(h[k:k + 2], 16) for k in (0, 2, 4))
    r, g, b = colorsys.hsv_to_rgb((i * 0.381966) % 1.0, 0.7, 0.82)
    return int(r * 255), int(g * 255), int(b * 255)


def _font(size: int, bold: bool = True):
    for name in (("segoeuib.ttf", "seguisb.ttf") if bold else ("segoeui.ttf",)) + ("arialbd.ttf", "arial.ttf"):
        for cand in (os.path.join(FONTS_DIR, name), name):
            try:
                return ImageFont.truetype(cand, size)
            except OSError:
                continue
    return ImageFont.load_default(size)


# ------------------------------------------------------------------ drawing

POINTER = [(0, 0), (24, 10), (13.2, 13.2), (10, 24)]   # solid arrowhead, tip at (0,0)
PAD = 10


def render_cursor(text: str, color: tuple, ripple: float = 0.0) -> Image.Image:
    """Solid pointer with a thin white edge + rounded label beneath it. Tip at (PAD, PAD)."""
    font = _font(13 * S)
    text = text if len(text) <= 46 else text[:45] + "…"
    tw = ImageDraw.Draw(Image.new("RGBA", (1, 1))).textlength(text, font=font)
    lab_x, lab_y = (PAD + 12) * S, (PAD + 20) * S
    lab_w, lab_h = int(tw + 20 * S), 27 * S
    W, H = int(lab_x + lab_w + PAD * S), int(lab_y + lab_h + PAD * S)
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    pts = [(PAD * S + x * S, PAD * S + y * S) for x, y in POINTER]
    # shadow
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ds = ImageDraw.Draw(sh)
    ds.polygon([(x + 1.5 * S, y + 2.5 * S) for x, y in pts], fill=(0, 0, 0, 110))
    ds.rounded_rectangle((lab_x + 1.5 * S, lab_y + 2.5 * S, lab_x + lab_w + 1.5 * S, lab_y + lab_h + 2.5 * S),
                         radius=9 * S, fill=(0, 0, 0, 80))
    img = Image.alpha_composite(img, sh.filter(ImageFilter.GaussianBlur(2.6 * S)))
    d = ImageDraw.Draw(img)
    if ripple > 0:
        r = (5 + 16 * ripple) * S
        d.ellipse((PAD * S - r, PAD * S - r, PAD * S + r, PAD * S + r), outline=color + (int(210 * (1 - ripple)),),
                  width=int(2.5 * S))
    # label first, pointer on top of it (like the reference)
    d.rounded_rectangle((lab_x, lab_y, lab_x + lab_w, lab_y + lab_h), radius=9 * S, fill=color + (255,))
    d.text((lab_x + 10 * S, lab_y + lab_h / 2), text, font=font, fill=(255, 255, 255, 255), anchor="lm")
    d.polygon(pts, fill=color + (255,), outline=(255, 255, 255, 255), width=int(1.6 * S))
    return img.resize((W // S, H // S), Image.LANCZOS)


def _star(d: ImageDraw.ImageDraw, cx: float, cy: float, r: float, fill) -> None:
    k = r * 0.32
    d.polygon([(cx, cy - r), (cx + k, cy - k), (cx + r, cy), (cx + k, cy + k), (cx, cy + r),
               (cx - k, cy + k), (cx - r, cy), (cx - k, cy - k)], fill=fill)


GLOW = 14   # px of glow outside the window


def render_frame(w: int, h: int, color: tuple, badge: str) -> Image.Image:
    """Glowing border around a w x h window + a 'working here' badge at its top centre."""
    W, H = w + 2 * GLOW, h + 2 * GLOW
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    # glow: a thick soft line, blurred, only around the edges
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(glow).rounded_rectangle((GLOW - 2, GLOW - 2, W - GLOW + 1, H - GLOW + 1), radius=10,
                                           outline=color + (170,), width=8)
    img = Image.alpha_composite(img, glow.filter(ImageFilter.GaussianBlur(6)))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((GLOW - 1, GLOW - 1, W - GLOW, H - GLOW), radius=9, outline=color + (255,), width=3)
    # badge (drawn supersampled for smooth text)
    font = _font(13 * S)
    tw = ImageDraw.Draw(Image.new("RGBA", (1, 1))).textlength(badge, font=font)
    bw, bh = int(tw + 46 * S), 30 * S
    b = Image.new("RGBA", (bw + 8 * S, bh + 10 * S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(b)
    bd.rounded_rectangle((4 * S, 6 * S, 4 * S + bw, 6 * S + bh), radius=8 * S, fill=(0, 0, 0, 70))
    b = b.filter(ImageFilter.GaussianBlur(2.5 * S))
    bd = ImageDraw.Draw(b)
    bd.rounded_rectangle((4 * S, 3 * S, 4 * S + bw, 3 * S + bh), radius=8 * S, fill=color + (255,))
    _star(bd, 4 * S + 18 * S, 3 * S + bh / 2, 7 * S, (255, 255, 255, 255))
    bd.text((4 * S + 32 * S, 3 * S + bh / 2), badge, font=font, fill=(255, 255, 255, 255), anchor="lm")
    b = b.resize((b.width // S, b.height // S), Image.LANCZOS)
    img.alpha_composite(b, ((W - b.width) // 2, GLOW + 8))
    return img


# ------------------------------------------------------------------ windows

def _premultiplied_bgra(img: Image.Image) -> bytes:
    r, g, b, a = img.split()
    r, g, b = (ImageChops.multiply(c, a) for c in (r, g, b))
    return Image.merge("RGBA", (b, g, r, a)).tobytes()


class Layer:
    """One click-through per-pixel-alpha window."""

    def __init__(self, root: tk.Tk, mine: set):
        self.top = tk.Toplevel(root)
        self.top.withdraw()
        self.top.overrideredirect(True)
        self.top.update_idletasks()
        self.hwnd = user32.GetParent(self.top.winfo_id())
        user32.SetWindowLongW(self.hwnd, GWL_EXSTYLE, user32.GetWindowLongW(self.hwnd, GWL_EXSTYLE) | EX)
        mine.add(self.hwnd)
        self.shown = False
        self.key = None

    def paint(self, img: Image.Image, x: int, y: int) -> None:
        w, h = img.size
        data = _premultiplied_bgra(img)
        hdc_screen = user32.GetDC(None)
        hdc = gdi32.CreateCompatibleDC(hdc_screen)
        bih = _BIH(biSize=ctypes.sizeof(_BIH), biWidth=w, biHeight=-h, biPlanes=1, biBitCount=32, biCompression=0)
        bits = VP()
        hbmp = gdi32.CreateDIBSection(hdc, ctypes.byref(bih), 0, ctypes.byref(bits), None, 0)
        ctypes.memmove(bits, data, len(data))
        old = gdi32.SelectObject(hdc, hbmp)
        user32.UpdateLayeredWindow(self.hwnd, hdc_screen, ctypes.byref(_POINT(x, y)), ctypes.byref(_SIZE(w, h)),
                                   hdc, ctypes.byref(_POINT(0, 0)), 0, ctypes.byref(_BLEND(0, 0, 255, 1)), 2)
        gdi32.SelectObject(hdc, old)
        gdi32.DeleteObject(hbmp)
        gdi32.DeleteDC(hdc)
        user32.ReleaseDC(None, hdc_screen)

    def place(self, x: int, y: int, after) -> None:
        """Move to (x, y) and slot into the z-order right above the target (after = window above it)."""
        if after is HWND_TOPMOST:
            user32.SetWindowPos(self.hwnd, HWND_TOPMOST, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER)
        else:
            user32.SetWindowPos(self.hwnd, HWND_NOTOPMOST, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER)
            user32.SetWindowPos(self.hwnd, after, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER)
        if not self.shown:
            user32.ShowWindow(self.hwnd, 4)   # SW_SHOWNOACTIVATE
            self.shown = True

    def hide(self) -> None:
        if self.shown:
            user32.ShowWindow(self.hwnd, 0)
            self.shown = False


def window_bounds(hwnd: int) -> tuple[int, int, int, int] | None:
    """Visible bounds (without the invisible resize border) if the window can be seen now, else None."""
    h = VP(hwnd)
    if not user32.IsWindow(h) or not user32.IsWindowVisible(h) or user32.IsIconic(h):
        return None
    cloaked = ctypes.c_int(0)
    dwm.DwmGetWindowAttribute(h, 14, ctypes.byref(cloaked), ctypes.sizeof(cloaked))   # DWMWA_CLOAKED
    if cloaked.value:
        return None                                    # e.g. on another virtual desktop
    r = wintypes.RECT()
    if dwm.DwmGetWindowAttribute(h, 9, ctypes.byref(r), ctypes.sizeof(r)) != 0:      # EXTENDED_FRAME_BOUNDS
        user32.GetWindowRect(h, ctypes.byref(r))
    if r.right - r.left < 50 or r.bottom - r.top < 50:
        return None
    return r.left, r.top, r.right - r.left, r.bottom - r.top


def insert_after(hwnd: int, mine: set):
    """The window just above `hwnd` that isn't one of ours: putting our layer after it lands it
    directly above `hwnd`."""
    prev = user32.GetWindow(VP(hwnd), GW_HWNDPREV)
    while prev and prev in mine:
        prev = user32.GetWindow(VP(prev), GW_HWNDPREV)
    return VP(prev) if prev else HWND_TOP


# ------------------------------------------------------------------ loop

def run(root: tk.Tk, spec: dict) -> None:
    path = spec["file"]
    mine: set = set()
    cursors: dict[str, Layer] = {}
    frames: dict[int, Layer] = {}
    pos: dict[str, list[float]] = {}
    order: dict[str, int] = {}
    arrive: dict[str, float] = {}
    st = {"data": {}, "mtime": 0.0, "last_seen": time.time()}

    def tick() -> None:
        now = time.time()
        try:
            m = os.path.getmtime(path)
            if m != st["mtime"]:
                with open(path, encoding="utf-8") as f:
                    st["data"] = json.load(f)
                st["mtime"] = m
        except (OSError, ValueError):
            pass
        live_cursors, live_frames, frame_agents = set(), set(), {}
        for name, d in st["data"].items():
            state = d.get("state", "active")
            age = now - d.get("t", 0)
            if age > (8 if state in ("active", "waiting") else 4):
                continue
            order.setdefault(name, len(order))
            color = color_for(order[name])
            hwnd = d.get("hwnd")
            bounds = window_bounds(hwnd) if hwnd else None
            if hwnd and bounds is None:
                continue                                   # its window is minimized / hidden / elsewhere
            if hwnd and state in ("active", "waiting"):
                frame_agents.setdefault(hwnd, []).append((order[name], name, color))
            # cursor
            live_cursors.add(name)
            tx, ty = d["x"], d["y"]
            cur = pos.setdefault(name, [tx - 70, ty - 50])
            moving = abs(tx - cur[0]) > 1 or abs(ty - cur[1]) > 1
            cur[0] += (tx - cur[0]) * 0.2
            cur[1] += (ty - cur[1]) * 0.2
            if moving:
                arrive.pop(name, None)
            else:
                arrive.setdefault(name, now)
            ripple = 0.0
            if d.get("click") and name in arrive and now - arrive[name] < 0.45:
                ripple = round((now - arrive[name]) / 0.45, 1)
            act = d.get("action", "")
            label = {"done": f"{name}: done", "failed": f"{name}: failed",
                     "waiting": f"{name}: waiting"}.get(state, f"{name}: {act}" if act else name)
            lay = cursors.get(name) or cursors.setdefault(name, Layer(root, mine))
            key = (label, ripple, color)
            x, y = int(cur[0]) - PAD, int(cur[1]) - PAD
            if lay.key != key:
                lay.paint(render_cursor(label, color, ripple), x, y)
                lay.key = key
            lay.place(x, y, insert_after(hwnd, mine) if hwnd else HWND_TOPMOST)
        # frames: one per window that agents are working in
        for hwnd, agents in frame_agents.items():
            bounds = window_bounds(hwnd)
            if not bounds:
                continue
            live_frames.add(hwnd)
            agents.sort()
            names = [n for _, n, _ in agents]
            badge = (f"{names[0]} is working here" if len(names) == 1 else
                     f"{', '.join(names[:-1])} and {names[-1]} are working here")
            bx, by, bw, bh = bounds
            lay = frames.get(hwnd) or frames.setdefault(hwnd, Layer(root, mine))
            key = (bw, bh, agents[0][2], badge)
            if lay.key != key:
                lay.paint(render_frame(bw, bh, agents[0][2], badge), bx - GLOW, by - GLOW)
                lay.key = key
            lay.place(bx - GLOW, by - GLOW, insert_after(hwnd, mine))
        for name, lay in cursors.items():
            if name not in live_cursors:
                lay.hide()
        for hwnd, lay in frames.items():
            if hwnd not in live_frames:
                lay.hide()
        if live_cursors:
            st["last_seen"] = now
        if now - st["last_seen"] > 120:
            root.destroy()
            return
        root.after(16, tick)

    tick()
