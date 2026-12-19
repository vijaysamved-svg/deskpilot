"""DeskPilot studio window: the Editing Studio (photo, design, video, motion, audio, 3D) or the Writing Studio
(documents, PDF, spreadsheets, presentations), each holding its own Pilot apps.
Run: deskpilot-editing / deskpilot-writing  (or deskpilot-editors --studio editing|writing; add --debug for developer tools)"""
from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import time
import traceback

from . import core, engine as E, studios

STUDIO = "editing"                     # which studio this window is (set by main)
OPEN_REQ = E.open_request_file(STUDIO)


def _safe(fn):
    def wrap(self, *a, **k):
        try:
            return fn(self, *a, **k)
        except Exception as e:  # noqa: BLE001 - the page shows the message
            traceback.print_exc()
            return {"error": f"{type(e).__name__}: {e}"}
    wrap.__name__ = fn.__name__
    return wrap


class Api:
    def __init__(self):
        self.project = (core.projects() or ["My Project"])[0]
        self._window = None
        import threading
        self._opening = threading.Lock()   # one Pilot app launch at a time
        # Build the Ctrl+K command index in the background (a few seconds after an app update; instant when cached),
        # so the first search does not wait for every app to list its commands.
        threading.Thread(target=self._warm_index, daemon=True).start()
        self._seen = None
        try:
            r = json.loads(OPEN_REQ.read_text(encoding="utf-8"))
            if r.get("handled") or time.time() - float(r.get("ts", 0)) > 90:   # old or already taken
                self._seen = r.get("id")
        except (OSError, ValueError):
            pass

    @staticmethod
    def _warm_index() -> None:
        time.sleep(2)                       # after the window has started
        try:
            from . import craftlink
            craftlink.warm()
        except Exception:  # noqa: BLE001
            pass

    # project + shelf
    @_safe
    def state(self):
        E.start_server()
        return {"project": self.project, "projects": core.projects() or [self.project],
                "folder": str(core.project_dir(self.project)),
                "media_base": f"http://127.0.0.1:{E._server['port']}/m/{E._server['token']}/"}

    @_safe
    def set_project(self, name):
        self.project = name or "My Project"
        core.project_dir(self.project)
        return self.state()

    @_safe
    def shelf(self):
        return [a for a in core.shelf(self.project) if not a["name"].endswith(".tmp")]

    @_safe
    def signature(self):
        return core.shelf_signature(self.project)

    def thumb(self, path):
        try:
            return core.thumbnail(path)
        except Exception:  # noqa: BLE001
            return None

    @_safe
    def add_files(self):
        import webview
        if self._window is None:
            return {"error": "Add files from the desktop window (or copy them into the project folder)"}
        picked = self._window.create_file_dialog(webview.OPEN_DIALOG, allow_multiple=True) or []
        return core.add_files(list(picked), self.project)

    @_safe
    def open_folder(self):
        os.startfile(str(core.project_dir(self.project)))
        return True

    @_safe
    def reveal(self, path):
        subprocess.Popen(["explorer.exe", "/select,", str(path)], stdin=subprocess.DEVNULL)
        return True

    @_safe
    def open_external(self, path):
        os.startfile(str(path))
        return True

    @_safe
    def jobs(self):
        return core.jobs(4)

    def save_selftest(self, report):
        """The in-window self-test writes its report here: ~/.deskpilot/selftest.json."""
        (OPEN_REQ.parent / "selftest.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
        return True

    def log_error(self, message):
        """Page errors land in ~/.deskpilot/editors-errors.log (kept small)."""
        log = OPEN_REQ.parent / "editors-errors.log"
        try:
            if log.exists() and log.stat().st_size > 200_000:
                log.write_text("", encoding="utf-8")
            with open(log, "a", encoding="utf-8") as f:
                f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {str(message)[:2000]}\n")
        except OSError:
            pass
        return True

    @_safe
    def pending_open(self):
        try:
            r = json.loads(OPEN_REQ.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        if r.get("id") == self._seen or r.get("handled"):
            return None
        self._seen = r.get("id")
        r2 = dict(r, handled=True)                      # one window takes it; others (and restarts) ignore it
        try:
            OPEN_REQ.write_text(json.dumps(r2), encoding="utf-8")
        except OSError:
            pass
        return r

    # files
    @_safe
    def open(self, path):
        return E.read_any(path)

    @_safe
    def save_text(self, text, name):
        return E.save_text(text, name, self.project)

    @_safe
    def save_json(self, data, name):
        return E.save_text(json.dumps(data, indent=1), name, self.project)

    @_safe
    def save_data(self, url, name):
        return E.save_data(url, name, self.project)

    @_safe
    def save_pages_pdf(self, urls, name):
        return E.save_pages_pdf(urls, name, self.project)

    @_safe
    def path_in_project(self, name):
        return str(E.resolve(name, self.project))

    # video / motion / audio
    @_safe
    def render_video(self, spec, name):
        return E.render_video(spec, name, self.project)

    @_safe
    def auto_captions(self, spec, language="auto", include_audio=False):
        return E.auto_captions(spec, self.project, language, bool(include_audio))

    @_safe
    def write_srt(self, captions, name):
        return E.write_srt(captions, name, self.project)

    @_safe
    def render_motion(self, spec, name):
        return E.render_motion(spec, name, self.project)

    def motion_preview(self, spec, t, width=960):
        try:
            return E.motion_preview(spec, float(t), self.project, int(width))
        except Exception as e:  # noqa: BLE001
            return {"error": str(e)}

    @_safe
    def render_audio(self, spec, name):
        return E.render_audio(spec, name, self.project)

    @_safe
    def waveform(self, path, points=1200):
        return E.waveform(path, int(points))

    @_safe
    def tone(self, name, seconds, kind):
        return E.tone(name, self.project, float(seconds), kind)

    @_safe
    def probe(self, path):
        return E.probe(path)

    # photo (server-side helpers for things the canvas can't do well)
    @_safe
    def photo_edit(self, src, ops, name):
        return E.photo_edit(src, ops, name, self.project)

    # pdf
    @_safe
    def pdf_page(self, path, page, dpi=72):
        return E.pdf_page_image(path, int(page), int(dpi))

    @_safe
    def pdf_build(self, pages, name, annotations=None, fields=None):
        return E.pdf_build(pages, name, self.project, annotations, fields)

    @_safe
    def frames_begin(self):
        return E.frames_begin()

    @_safe
    def frames_add(self, job, url):
        return E.frames_add(job, url)

    @_safe
    def frames_finish(self, job, name, fps=24):
        return E.frames_finish(job, name, self.project, int(fps))

    @_safe
    def raw_preview(self, path, settings, width=900):
        return E.raw_preview(path, settings, int(width))

    @_safe
    def raw_export(self, path, settings, name):
        return E.raw_export(path, settings, name, self.project)

    @_safe
    def render_nodes(self, spec, name, node=None):
        return E.render_nodes(spec, name, self.project, node)

    def nodes_preview(self, spec, t, node=None, width=480):
        try:
            return E.nodes_preview(spec, float(t), self.project, node, int(width))
        except Exception as e:  # noqa: BLE001 - the page shows why (e.g. an input is not connected)
            return {"error": str(e)}

    @_safe
    def vector_boolean(self, op, shapes):
        return E.vector_boolean(op, shapes)

    # This studio: its name, workspaces, and the other studio files can be sent to
    @_safe
    def studio_info(self):
        s, o = studios.STUDIOS[STUDIO], studios.other(STUDIO)
        return {"id": STUDIO, "name": s["name"], "about": s["about"], "workspaces": s["workspaces"],
                "other": {"id": o, "name": studios.STUDIOS[o]["name"]}}

    @_safe
    def send_to_other(self, paths):
        return studios.send(list(paths or []), studios.other(STUDIO), STUDIO)

    @_safe
    def inbox_take(self):
        return studios.take(STUDIO, core.project_dir(self.project))

    def _apps_here(self) -> dict[str, pathlib.Path]:
        """This studio's apps that are installed: Pilot app key -> its CLI, plus 'studio3d' -> Studio3D.exe."""
        from . import craftlink
        from .. import craft
        mine = set(studios.STUDIOS[STUDIO]["apps"])
        apps = {k: v for k, v in craftlink.installed().items() if craft.PILOT.get(k) in mine}
        if "studio3d" in mine and studios.studio3d_exe():
            apps["studio3d"] = studios.studio3d_exe()
        return apps

    @staticmethod
    def _program(app: str, exe: pathlib.Path) -> str:
        """The process whose window shows the app (Studio 3D's launcher starts its own engine, Engine\\blender.exe)."""
        return str(exe.parent / "Engine" / "blender.exe") if app == "studio3d" else exe.stem.removesuffix("-cli") + ".exe"

    @staticmethod
    def _name(app: str) -> str:
        from . import craftlink
        return "Studio 3D" if app == "studio3d" else craftlink.name_of(app)

    def _start(self, app: str, path: str | None) -> dict:
        from . import craftlink
        if app == "studio3d":
            exe = studios.studio3d_exe()
            core.popen_free([str(exe), "--laptop"] + ([str(path)] if path else []), cwd=str(exe.parent))
            return {"ok": True, "app": "Studio 3D", "file": path, "program": self._program(app, exe)}
        return craftlink.open_live(app, path or None)

    # Pilot apps' engines (their command registries), limited to this studio's apps
    @_safe
    def craft_summary(self):
        from . import craftlink
        here = self._apps_here()
        out = [a for a in craftlink.summary() if a["id"] in here]
        if "studio3d" in here:
            out.append({"id": "studio3d", "name": "Studio 3D", "editor": "model3d", "about": "3D modelling and rendering",
                        "opens": [".blend", ".obj", ".fbx", ".glb", ".gltf", ".stl"], "commands": 0, "cli": str(here["studio3d"]), "pilot": True})
        return out

    @_safe
    def craft_search(self, query, apps=None, limit=60):
        from . import craftlink
        return craftlink.search(query or "", apps or None, int(limit))

    @_safe
    def craft_run(self, app, path, command, params, name):
        from . import craftlink
        return craftlink.run_on_file(app, path or None, command, params or {}, str(E.out_path(name, self.project)))

    # Pilot apps inside the Studio: memory guard, open, dock beside the Studio
    @_safe
    def pilot_open(self, app, path=None, dock=True):
        from . import pilotdock
        here = self._apps_here()
        if app not in here:
            return {"ok": False, "error": f"{app} is not part of the {studios.STUDIOS[STUDIO]['name']} on this PC."}
        program = self._program(app, here[app])
        # Already open: bring it back and dock it, never start a second copy (12 copies at once ran the PC
        # out of memory). With a file, the app itself receives it (single-instance apps hand it over).
        existing = pilotdock.windows_of(program)
        if existing and not path:
            hwnd = existing[0]
            pilotdock.note_opened(program)
            docked = dock and pilotdock.dock(hwnd)
            return {"ok": True, "app": self._name(app), "docked": docked, "free_mb": pilotdock.free_mb(), "closed": [], "window": True, "reused": True}
        with self._opening:
            return self._pilot_launch(app, path, dock, program)

    def _pilot_launch(self, app, path, dock, program):
        from . import craftlink, pilotdock
        if pilotdock._pids(program) and not path:        # another click started it meanwhile
            hwnd = pilotdock.wait_window(program, 20)
            return {"ok": True, "app": self._name(app), "docked": bool(hwnd) and dock and pilotdock.dock(hwnd), "free_mb": pilotdock.free_mb(), "closed": [], "window": bool(hwnd), "reused": True}
        room = pilotdock.make_room(keep=program)
        if not room["enough"] and not pilotdock._pids(program):
            return {"ok": False, "app": self._name(app), "free_mb": room["free_mb"], "closed": room["closed"],
                    "error": f"Only {room['free_mb']} MB of memory is free and a Pilot app needs about {pilotdock.NEED_MB} MB. "
                             "Close other programs (browser tabs, other apps), then try again."}
        r = self._start(app, path)
        program = r.get("program") or program
        pilotdock.note_opened(program)
        hwnd = pilotdock.wait_window(program)
        docked = bool(hwnd) and dock and pilotdock.dock(hwnd)
        return {**r, "docked": docked, "free_mb": room["free_mb"], "closed": room["closed"], "window": bool(hwnd)}

    # One window: a Pilot app inside the Studio, in the workspace area (rect in the Studio's client pixels)
    @_safe
    def pilot_embed(self, app, path=None, rect=None):
        from . import craftlink, pilotdock
        here = self._apps_here()
        if app not in here:
            return {"ok": False, "error": f"{app} is not part of this studio on this PC."}
        program = self._program(app, here[app])
        self._embeds = getattr(self, "_embeds", {})
        hwnd = self._embeds.get(app)
        if hwnd and pilotdock.user32.IsWindow(hwnd) and not path:     # already inside: just show it
            pilotdock.place(hwnd, rect)
            return {"ok": True, "app": self._name(app), "embedded": True, "reused": True, "free_mb": pilotdock.free_mb(), "closed": []}
        r = self.pilot_open(app, path, False)
        if not r or r.get("ok") is False or r.get("error"):
            return r
        wins = pilotdock.windows_of(program)
        hwnd = wins[0] if wins else pilotdock.wait_window(program, 30)
        if not hwnd:
            return {**r, "embedded": False}
        ok = pilotdock.embed(hwnd, rect)
        if ok:
            self._embeds[app] = hwnd
        return {**r, "embedded": ok}

    @_safe
    def pilot_place(self, app, rect=None):
        """Show an embedded app at rect, or hide it (rect None) while another workspace is in front."""
        from . import pilotdock
        hwnd = getattr(self, "_embeds", {}).get(app)
        if not hwnd or not pilotdock.user32.IsWindow(hwnd):
            getattr(self, "_embeds", {}).pop(app, None)
            return {"ok": False, "gone": True}
        return {"ok": pilotdock.place(hwnd, rect)}

    @_safe
    def pilot_release(self, app, close=False):
        """Give the app its own window back, or ask it to close (it can still ask to save)."""
        from . import pilotdock
        hwnd = getattr(self, "_embeds", {}).pop(app, None)
        if not hwnd or not pilotdock.user32.IsWindow(hwnd):
            return {"ok": False}
        if close:
            return {"ok": bool(pilotdock.user32.PostMessageW(hwnd, pilotdock.WM_CLOSE, 0, 0))}
        return {"ok": pilotdock.release(hwnd)}

    @_safe
    def pilot_undock(self):
        from . import pilotdock
        return {"ok": pilotdock.undock()}

    @_safe
    def pilot_status(self):
        from . import craftlink, pilotdock
        progs = []
        for app, exe in self._apps_here().items():
            progs.append((app, self._program(app, exe)))
        open_now = set(pilotdock.running([p for _, p in progs]))
        return {"free_mb": pilotdock.free_mb(), "need_mb": pilotdock.NEED_MB,
                "open": [{"id": a, "name": self._name(a)} for a, p in progs if p.removesuffix(".exe") in open_now]}

    @_safe
    def craft_open(self, app, path=None):
        from . import craftlink
        return craftlink.open_live(app, path or None)

    @_safe
    def pdf_ocr(self, path, name=None):
        return E.pdf_ocr(path, name, self.project)

    @_safe
    def pdf_protect(self, path, name, password="", allow_print=True, allow_copy=False, allow_edit=False):
        return E.pdf_protect(path, name, self.project, password, None, bool(allow_print), bool(allow_copy), bool(allow_edit))

    @_safe
    def pdf_redact(self, path, boxes, name):
        return E.pdf_redact(path, boxes, name, self.project)

    @_safe
    def pdf_export(self, path, fmt, name):
        return E.pdf_export(path, fmt, name, self.project)

    @_safe
    def pdf_add_fields(self, path, fields, name):
        return E.pdf_add_fields(path, fields, name, self.project)

    @_safe
    def pdf_fields(self, path):
        return E.pdf_fields(path)

    @_safe
    def pdf_to_images(self, path, folder):
        return E.pdf_to_images(path, folder, self.project)

    @_safe
    def pdf_compress(self, path, name):
        return E.pdf_compress(path, name, self.project)

    @_safe
    def pdf_text(self, path):
        return E.pdf_text(path)

    # docs / sheets
    @_safe
    def docx_save(self, html, name):
        if name.lower().endswith((".html", ".htm")):
            return E.save_text(f"<!doctype html><meta charset='utf-8'><body>{html}</body>", name, self.project)
        if name.lower().endswith((".txt", ".md")):
            import re
            import html as hm
            txt = re.sub(r"<(br|/p|/h\d|/li|/tr)[^>]*>", "\n", html)
            return E.save_text(hm.unescape(re.sub(r"<[^>]+>", "", txt)), name, self.project)
        return E.html_to_docx(html, name, self.project)

    @_safe
    def xlsx_save(self, data, name):
        return E.xlsx_write(data, name, self.project)


def serve_browser() -> None:
    """Developer mode: the same editors in any local browser tab (token-protected, 127.0.0.1 only)."""
    import time
    api = Api()

    def call(name, args):
        if name.startswith("_") or not hasattr(api, name):
            return {"error": f"no such call: {name}"}
        return getattr(api, name)(*args)

    E._server["api"] = call
    port = E.start_server()
    print(f"http://127.0.0.1:{port}/ui/index.html?k={E._server['token']}", flush=True)
    while True:
        time.sleep(3600)


def _pick_studio(argv: list[str]) -> str:
    """--studio editing|writing (default editing)."""
    if "--studio" in argv and argv.index("--studio") + 1 < len(argv):
        s = argv[argv.index("--studio") + 1].lower()
        if s in studios.STUDIOS:
            return s
    return "editing"


def main_editing() -> None:
    main(["--studio", "editing"])


def main_writing() -> None:
    main(["--studio", "writing"])


def main(extra: list[str] | None = None) -> None:
    global STUDIO, OPEN_REQ
    argv = sys.argv[1:] + list(extra or [])
    STUDIO = _pick_studio(argv)
    OPEN_REQ = E.open_request_file(STUDIO)
    title = "DeskPilot " + studios.STUDIOS[STUDIO]["name"]
    if "--browser" in argv:
        return serve_browser()
    import webview
    try:   # its own taskbar button and icon (not Python's); each studio is its own app on the taskbar
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(studios.STUDIOS[STUDIO]["appid"])
    except Exception:  # noqa: BLE001
        pass
    api = Api()
    port = E.start_server()
    l, t, r, b = core.work_area()
    win = webview.create_window(title, url=f"http://127.0.0.1:{port}/ui/index.html", js_api=api,
                                x=l, y=t, width=r - l, height=b - t, min_size=(900, 600), background_color="#18191c")
    api._window = win

    def shown():
        try:
            win.restore()
            win.move(l, t)
            win.resize(r - l, b - t)
        except Exception:  # noqa: BLE001
            pass
        try:   # the title bar in the Studio's colours, so it reads as one dark desktop app
            from . import pilotdock
            hwnd = pilotdock.studio_window()
            if hwnd:
                pilotdock.dark_title_bar(hwnd)
                pilotdock.set_icon(hwnd, str(pathlib.Path(__file__).with_name("suite") / "deskpilot.ico"))
        except Exception:  # noqa: BLE001
            pass

    win.events.shown += shown
    files = [a for a in argv if not a.startswith("--") and a not in studios.STUDIOS and os.path.exists(a)]
    if files:
        E.request_open(files[-1], studio=STUDIO)
    webview.start(debug="--debug" in argv, private_mode=False)


if __name__ == "__main__":
    main()
