"""On-screen guides drawn for the user: a highlight box, a step checklist, or a short note.

Run as its own process: pythonw -m deskpilot.overlay '<json spec>'
"""
from __future__ import annotations

import ctypes
import json
import sys
import tkinter as tk

try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    pass

GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_TRANSPARENT, WS_EX_TOOLWINDOW, WS_EX_NOACTIVATE = -20, 0x80000, 0x20, 0x80, 0x08000000
KEY = "#ff00fe"  # drawn as fully transparent
FONT = "Segoe UI"


def _exstyle(root: tk.Tk, add: int) -> None:
    root.update_idletasks()
    hwnd = ctypes.windll.user32.GetParent(root.winfo_id())
    style = ctypes.windll.user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
    ctypes.windll.user32.SetWindowLongW(hwnd, GWL_EXSTYLE, style | add)


def highlight(root: tk.Tk, s: dict) -> None:
    sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
    root.geometry(f"{sw}x{sh}+0+0")
    root.configure(bg=KEY)
    root.attributes("-transparentcolor", KEY)
    c = tk.Canvas(root, bg=KEY, highlightthickness=0, width=sw, height=sh)
    c.pack()
    x, y, w, h, pad = int(s["x"]), int(s["y"]), int(s["w"]), int(s["h"]), 6
    box = c.create_rectangle(x - pad, y - pad, x + w + pad, y + h + pad, outline="#ff3b30", width=5)
    text = s.get("text") or ""
    if text:
        below = y + h + pad + 90 < sh
        ty = y + h + pad + 14 if below else y - pad - 14
        tx = max(12, min(x, sw - 440))
        t = c.create_text(tx + 12, ty, text=text, anchor="nw" if below else "sw",
                          font=(FONT, 13, "bold"), fill="#111111", width=400)
        bx = c.bbox(t)
        bg = c.create_rectangle(bx[0] - 12, bx[1] - 8, bx[2] + 12, bx[3] + 8, fill="#ffd60a", outline="#111111", width=2)
        c.tag_raise(t, bg)
    _exstyle(root, WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)

    colors = ["#ff3b30", "#ff9f0a"]

    def pulse(i: int = 0) -> None:
        c.itemconfigure(box, outline=colors[i % 2])
        root.after(450, pulse, i + 1)

    pulse()


def steps(root: tk.Tk, s: dict) -> None:
    items, cur = s.get("steps", []), int(s.get("current", 1))
    sw = root.winfo_screenwidth()
    frame = tk.Frame(root, bg="#ffffff", highlightbackground="#2563eb", highlightthickness=2)
    frame.pack(fill="both", expand=True)
    head = tk.Frame(frame, bg="#2563eb")
    head.pack(fill="x")
    tk.Label(head, text=s.get("title", "Steps"), bg="#2563eb", fg="white", font=(FONT, 12, "bold"),
             anchor="w", padx=10, pady=6).pack(side="left", fill="x", expand=True)
    tk.Button(head, text="✕", command=root.destroy, bg="#2563eb", fg="white", bd=0,
              activebackground="#1d4ed8", font=(FONT, 11), padx=8).pack(side="right")
    for i, step in enumerate(items, 1):
        done, now = i < cur, i == cur
        mark = "✔" if done else ("➜" if now else f"{i}.")
        row = tk.Frame(frame, bg="#fef9c3" if now else "#ffffff")
        row.pack(fill="x", padx=6, pady=2)
        tk.Label(row, text=mark, width=3, bg=row["bg"], fg="#16a34a" if done else "#111111",
                 font=(FONT, 11, "bold")).pack(side="left", anchor="n")
        tk.Label(row, text=step, bg=row["bg"], fg="#6b7280" if done else "#111111", justify="left",
                 wraplength=300, font=(FONT, 11, "bold" if now else "normal"), anchor="w").pack(side="left", fill="x")
    tk.Label(frame, text=f"Step {min(cur, len(items))} of {len(items)}", bg="#ffffff", fg="#6b7280",
             font=(FONT, 9), pady=4).pack()
    root.update_idletasks()
    w, h = 380, frame.winfo_reqheight()
    root.geometry(f"{w}x{h}+{sw - w - 24}+24")

    def start_move(e):
        root._dx, root._dy = e.x, e.y

    def move(e):
        root.geometry(f"+{e.x_root - root._dx}+{e.y_root - root._dy}")

    head.bind("<Button-1>", start_move)
    head.bind("<B1-Motion>", move)
    _exstyle(root, WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)


def message(root: tk.Tk, s: dict) -> None:
    sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
    lbl = tk.Label(root, text=s.get("text", ""), bg="#111827", fg="white", font=(FONT, 12),
                   wraplength=360, justify="left", padx=16, pady=12)
    lbl.pack()
    lbl.bind("<Button-1>", lambda e: root.destroy())
    root.update_idletasks()
    w, h = lbl.winfo_reqwidth(), lbl.winfo_reqheight()
    root.geometry(f"{w}x{h}+{sw - w - 24}+{sh - h - 72}")
    root.attributes("-alpha", 0.95)
    _exstyle(root, WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)


def mission(root: tk.Tk, s: dict) -> None:
    """Live 'mission control' panel: one row per agent, refreshed from the task's status file."""
    import os
    path = s["status_file"]
    icons = {"waiting": ("⏳", "#6b7280"), "running": ("▶", "#2563eb"), "done": ("✔", "#16a34a"),
             "failed": ("✖", "#dc2626"), "cancelled": ("■", "#6b7280")}
    sw = root.winfo_screenwidth()
    frame = tk.Frame(root, bg="#ffffff", highlightbackground="#111827", highlightthickness=2)
    frame.pack(fill="both", expand=True)
    head = tk.Frame(frame, bg="#111827")
    head.pack(fill="x")
    title = tk.Label(head, text="DeskPilot agents", bg="#111827", fg="white", font=(FONT, 11, "bold"),
                     anchor="w", padx=10, pady=6)
    title.pack(side="left", fill="x", expand=True)
    tk.Button(head, text="✕", command=root.destroy, bg="#111827", fg="white", bd=0,
              activebackground="#374151", font=(FONT, 11), padx=8).pack(side="right")
    body = tk.Frame(frame, bg="#ffffff")
    body.pack(fill="both", expand=True, padx=6, pady=4)
    foot = tk.Frame(frame, bg="#ffffff")
    foot.pack(fill="x", padx=6, pady=(0, 6))
    state_lbl = tk.Label(foot, text="", bg="#ffffff", fg="#374151", font=(FONT, 9))
    state_lbl.pack(side="left")
    folder = {"path": None}
    open_btn = tk.Button(foot, text="Open results", font=(FONT, 9), bd=1, relief="solid",
                         command=lambda: folder["path"] and os.startfile(folder["path"]))
    finished_at = {"t": None}

    def refresh() -> None:
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            root.after(700, refresh)
            return
        title.configure(text=f"Agents: {data.get('title', '')}"[:48])
        for w in body.winfo_children():
            w.destroy()
        for a in data.get("agents", []):
            icon, color = icons.get(a["state"], ("?", "#111827"))
            row = tk.Frame(body, bg="#ffffff")
            row.pack(fill="x", pady=1)
            tk.Label(row, text=icon, fg=color, bg="#ffffff", width=2, font=(FONT, 11, "bold")).pack(side="left")
            tk.Label(row, text=f"{a['name']}  {a['step']}/{a['steps']}  {a['seconds']}s", bg="#ffffff",
                     font=(FONT, 10, "bold"), anchor="w").pack(side="left")
            if a.get("last"):
                tk.Label(body, text="   " + a["last"][:70], bg="#ffffff", fg="#6b7280", font=(FONT, 8),
                         anchor="w", justify="left").pack(fill="x")
        st = data.get("state", "")
        state_lbl.configure(text={"running": "Working...", "done": "All agents finished ✔",
                                  "failed": "Finished with errors", "cancelled": "Cancelled"}.get(st, st))
        folder["path"] = data.get("folder")
        if st != "running" and not open_btn.winfo_ismapped():
            open_btn.pack(side="right")
            finished_at["t"] = finished_at["t"] or 1
        root.update_idletasks()
        w, h = 400, frame.winfo_reqheight()
        root.geometry(f"{w}x{h}+{sw - w - 24}+24")
        if st == "running":
            root.after(700, refresh)
        else:
            root.after(60000, root.destroy)  # results stay on screen for a minute

    def start_move(e):
        root._dx, root._dy = e.x, e.y

    def move(e):
        root.geometry(f"+{e.x_root - root._dx}+{e.y_root - root._dy}")

    head.bind("<Button-1>", start_move)
    head.bind("<B1-Motion>", move)
    root.geometry(f"400x80+{sw - 424}+24")
    _exstyle(root, WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)
    refresh()


CURSOR_COLORS = ["#ef4444", "#2563eb", "#16a34a", "#d946ef", "#f59e0b", "#0891b2", "#7c3aed", "#db2777"]
ARROW = [(0, 0), (0, 26), (7, 20), (12, 31), (17, 29), (12, 18), (21, 18)]


def cursors(root: tk.Tk, s: dict) -> None:
    """Every agent's own coloured, named cursor, gliding to where it works. Click-through."""
    import os
    import time
    path = s["file"]
    sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
    root.geometry(f"{sw}x{sh}+0+0")
    root.configure(bg=KEY)
    root.attributes("-transparentcolor", KEY)
    c = tk.Canvas(root, bg=KEY, highlightthickness=0, width=sw, height=sh)
    c.pack()
    _exstyle(root, WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)
    pos: dict[str, list[float]] = {}
    colors: dict[str, str] = {}
    state = {"data": {}, "mtime": 0.0, "last_seen": time.time()}

    def color_for(name: str) -> str:
        if name not in colors:
            colors[name] = CURSOR_COLORS[len(colors) % len(CURSOR_COLORS)]
        return colors[name]

    def tick() -> None:
        now = time.time()
        try:
            m = os.path.getmtime(path)
            if m != state["mtime"]:
                with open(path, encoding="utf-8") as f:
                    state["data"] = json.load(f)
                state["mtime"] = m
        except (OSError, ValueError):
            pass
        c.delete("all")
        visible = 0
        for name, d in state["data"].items():
            age = now - d.get("t", 0)
            st = d.get("state", "active")
            # working agents stay visible (DeskPilot refreshes them); finished ones show their mark for 5 s
            if age > (8 if st in ("active", "waiting") else 5):
                continue
            visible += 1
            tx, ty = d["x"], d["y"]
            cur = pos.setdefault(name, [tx - 80, ty - 60])
            cur[0] += (tx - cur[0]) * 0.22      # glide
            cur[1] += (ty - cur[1]) * 0.22
            x, y, col = cur[0], cur[1], color_for(name)
            c.create_polygon([(x + px * 1.1, y + py * 1.1) for px, py in ARROW], fill=col, outline="white", width=2)
            mark = {"done": "✔ ", "failed": "✖ ", "waiting": "⏳ "}.get(st, "")
            label = f"{mark}{name}" if not d.get("action") else f"{mark}{name}: {d['action']}"
            t = c.create_text(x + 26, y + 30, text=label, anchor="nw", fill="white", font=(FONT, 10, "bold"))
            bx = c.bbox(t)
            bg = c.create_rectangle(bx[0] - 6, bx[1] - 3, bx[2] + 6, bx[3] + 3, fill=col, outline="white", width=1)
            c.tag_raise(t, bg)
            if abs(tx - x) < 3 and abs(ty - y) < 3 and age < 0.6:   # pulse ring on arrival
                r = 10 + age * 30
                c.create_oval(tx - r, ty - r, tx + r, ty + r, outline=col, width=3)
        if visible:
            state["last_seen"] = now
        if now - state["last_seen"] > 120:   # nothing to show for 2 minutes: close (restarted on demand)
            root.destroy()
            return
        root.after(30, tick)

    tick()


def main() -> None:
    spec = json.loads(sys.argv[1])
    root = tk.Tk()
    root.withdraw()  # build hidden, set no-activate styles, then show without taking focus
    root.overrideredirect(True)
    root.attributes("-topmost", True)
    if spec["kind"] == "cursors":   # smooth per-pixel-alpha cursors live in their own windows
        from . import cursors as smooth
        smooth.run(root, spec)
        root.after(int(float(spec.get("seconds", 8)) * 1000), root.destroy)
        root.mainloop()
        return
    {"highlight": highlight, "steps": steps, "message": message, "mission": mission}[spec["kind"]](root, spec)
    root.deiconify()
    root.attributes("-topmost", True)
    root.after(int(float(spec.get("seconds", 8)) * 1000), root.destroy)
    root.mainloop()


if __name__ == "__main__":
    main()
