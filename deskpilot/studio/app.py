"""DeskPilot Desk Agents window: the AI helpers, projects, the shelf and the two studios. Run: deskpilot-agents"""
from __future__ import annotations

import os
import pathlib
import sys

from . import core


class Api:
    """Everything the dashboard can ask for. Returned values go straight to the page as JSON."""

    def __init__(self):
        self.project = (core.projects() or ["My Project"])[0]
        self._window = None        # private: pywebview must not expose the window object to the page

    # projects
    def state(self):
        return {"project": self.project, "projects": core.projects() or [self.project],
                "folder": str(core.project_dir(self.project))}

    def set_project(self, name):
        self.project = name or "My Project"
        core.project_dir(self.project)
        return self.state()

    # tools
    def tools(self):
        return core.tools_by_job()

    def running(self):
        return [r["id"] for r in core.running_tools()]

    def launch(self, tool_id, file=None):
        try:
            return core.launch(tool_id, file)
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "message": str(e)}

    def layout(self, mode="auto"):
        try:
            return core.layout(None, mode)
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "message": str(e)}

    # the two studios
    def studios(self):
        from . import studios
        return [{"id": k, "name": v["name"], "about": v["about"]} for k, v in studios.STUDIOS.items()]

    def open_studio(self, studio):
        from . import studios
        if studio not in studios.STUDIOS:
            return {"ok": False, "message": f"No studio called {studio}"}
        exe = pathlib.Path(sys.executable).with_name(f"deskpilot-{studio}.exe")
        core.popen_free([str(exe)] if exe.exists() else [sys.executable, "-m", "deskpilot.studio.suite", "--studio", studio])
        return {"ok": True, "message": "Opening " + studios.STUDIOS[studio]["name"]}

    # shelf
    def shelf(self):
        return core.shelf(self.project)

    def signature(self):
        return core.shelf_signature(self.project)

    def thumb(self, path):
        return core.thumbnail(path)

    def open_in(self, path):
        return core.open_in(path)

    def add_files(self):
        import webview
        picked = self._window.create_file_dialog(webview.OPEN_DIALOG, allow_multiple=True) or []
        return core.add_files(list(picked), self.project)

    def open_folder(self):
        os.startfile(str(core.project_dir(self.project)))
        return True

    # agents
    def jobs(self):
        return core.jobs(4)


def main() -> None:
    import webview
    api = Api()
    html = (pathlib.Path(__file__).with_name("ui.html")).read_text(encoding="utf-8")
    l, t, r, b = core.work_area()
    window = webview.create_window("DeskPilot Desk Agents", html=html, js_api=api, x=l, y=t,
                                   width=core.DOCK_WIDTH, height=b - t, min_size=(340, 520),
                                   background_color="#0f1115")
    api._window = window

    def show_docked():
        # Windows may start a background-launched window minimized: always show it docked on the left.
        try:
            window.restore()
            window.move(l, t)
            window.resize(core.DOCK_WIDTH, b - t)
        except Exception:  # noqa: BLE001
            pass

    window.events.shown += show_docked
    webview.start(debug="--debug" in sys.argv)


if __name__ == "__main__":
    main()
