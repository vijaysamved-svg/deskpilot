"""Craft link: the Studio's nervous system into the Craft apps (open source, MIT OR Apache-2.0, by ArtCraft).

Every Craft app exposes its whole engine as a command registry through a `-cli` helper (MCP over stdio, `commands`,
`run`) and a live control port. This module talks to them directly so the Studio and its agents can search and run
thousands of professional commands, open files in the right app, and round-trip results to the shared Asset Shelf.
MailCraft is deliberately left out (not needed by the Studio). Only the official interfaces are used; no ArtCraft
names or logos are part of DeskPilot's own interface beyond naming the installed apps.
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import subprocess
import threading
import time

NOWIN = 0x08000000
EXCLUDED = {"mailcraft"}
INDEX_DIR = pathlib.Path.home() / ".deskpilot" / "craft-index"

# which Studio editor each Craft app backs, and the file types it opens
APPS = {
    "photocraft": ("PhotoCraft", "photo", "Photos: layers, masks, filters, PSD", (".png", ".jpg", ".jpeg", ".psd", ".tif", ".tiff", ".webp", ".bmp")),
    "lightcraft": ("LightCraft", "photo", "Photo library and RAW developer", (".dng", ".cr2", ".cr3", ".nef", ".arw", ".raf", ".orf", ".rw2", ".jpg", ".png")),
    "vectorcraft": ("VectorCraft", "vector", "Vector illustration", (".svg", ".ai", ".pdf", ".vectorcraft")),
    "designcraft": ("DesignCraft", "vector", "Page layout and publishing", (".designcraft", ".pdf", ".idml")),
    "figcraft": ("FigCraft", "vector", "Interface design", (".figcraft", ".svg")),
    "filmcraft": ("FilmCraft", "video", "Video editing", (".mp4", ".mov", ".mkv", ".webm", ".fcpro", ".fcpro")),
    "effectcraft": ("EffectCraft", "motion", "Motion graphics and compositing", (".effectcraft", ".mp4", ".mov", ".png")),
    "anicraft": ("AniCraft", "motion", "2D vector animation", (".anicraft", ".svg")),
    "soundcraft": ("SoundCraft", "audio", "Audio workstation", (".wav", ".mp3", ".flac", ".ogg", ".m4a", ".soundcraft")),
    "pdfcraft": ("PdfCraft", "pdf", "PDF workbench", (".pdf",)),
    "wordcraft": ("WordCraft", "docs", "Word processing", (".docx", ".odt", ".rtf", ".txt", ".md", ".wordcraft")),
    "gridcraft": ("GridCraft", "sheets", "Spreadsheets", (".xlsx", ".csv", ".ods", ".gridcraft")),
    "deckcraft": ("DeckCraft", "vector", "Presentations", (".pptx", ".deckcraft", ".odp")),
    "cadcraft": ("CADCraft", "model3d", "CAD and drafting", (".dwg", ".dxf", ".cadcraft")),
    "solidcraft": ("SolidCraft", "model3d", "Parametric 3D CAD", (".step", ".stp", ".stl", ".solidcraft")),
    "texturecraft": ("TextureCraft", "model3d", "3D texture painting", (".obj", ".fbx", ".glb", ".texturecraft")),
    "materialcraft": ("MaterialCraft", "model3d", "Procedural materials", (".materialcraft", ".png")),
    "craft-anything": ("Craft Anything", "home", "Study software and build your own version", ()),
}


def installed() -> dict[str, pathlib.Path]:
    from .. import craft
    return {k: v for k, v in craft.discover().items() if k not in EXCLUDED}


# ------------------------------------------------------------------ a tiny synchronous MCP client (stdio, JSON lines)

class Mcp:
    def __init__(self, cli: pathlib.Path, extra: list[str] | None = None, timeout: float = 60):
        self.timeout = timeout
        self.p = subprocess.Popen([str(cli), "mcp", *(extra or [])], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                  creationflags=NOWIN, cwd=str(pathlib.Path(cli).parent))
        self.n = 0
        self.lines: list[bytes] = []
        self.lock = threading.Lock()
        threading.Thread(target=self._pump, daemon=True).start()
        self.request("initialize", {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "deskpilot-studio", "version": "0.7"}})
        self.notify("notifications/initialized")

    def _pump(self):
        for line in self.p.stdout:
            with self.lock:
                self.lines.append(line)

    def notify(self, method, params=None):
        self.p.stdin.write((json.dumps({"jsonrpc": "2.0", "method": method, **({"params": params} if params else {})}) + "\n").encode())
        self.p.stdin.flush()

    def request(self, method, params=None, timeout=None):
        self.n += 1
        rid = self.n
        self.p.stdin.write((json.dumps({"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}}) + "\n").encode())
        self.p.stdin.flush()
        end = time.time() + (timeout or self.timeout)
        while time.time() < end:
            with self.lock:
                for i, line in enumerate(self.lines):
                    try:
                        msg = json.loads(line)
                    except ValueError:
                        continue
                    if msg.get("id") == rid:
                        del self.lines[i]
                        if "error" in msg:
                            raise RuntimeError(msg["error"].get("message", str(msg["error"])))
                        return msg.get("result")
            if self.p.poll() is not None:
                raise RuntimeError("the Craft helper stopped")
            time.sleep(0.02)
        raise TimeoutError(f"{method} took too long")

    def tools(self) -> list[dict]:
        return (self.request("tools/list") or {}).get("tools", [])

    def call(self, name: str, args: dict | None = None, timeout=None):
        r = self.request("tools/call", {"name": name, "arguments": args or {}}, timeout) or {}
        text = "\n".join(c.get("text", "") for c in r.get("content", []) if c.get("type") == "text")
        if r.get("isError"):
            raise RuntimeError(text[:600] or "the command failed")
        try:
            return json.loads(text)
        except ValueError:
            return text

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=5)
        except Exception:  # noqa: BLE001
            self.p.kill()


def mcp_extra(app: str) -> list[str]:
    """Folder limits so a Craft app may read the user's files and write only into the Studio's folder."""
    from .. import craft
    exe = installed()[app]
    try:
        args = craft.launch_args(exe)
    except Exception:  # noqa: BLE001
        args = []
    return [a for a in args if a not in ("mcp",)]


# ------------------------------------------------------------------ command index (cached per app version)

def _parse_plain(out: str) -> list[dict]:
    cmds = []
    for line in out.splitlines():
        m = re.match(r"\s*([a-z][\w.\-]*[\w])\s{2,}(.*)$", line) or re.match(r"\s*([a-z][\w\-]*\.[\w.\-]+)\s*(.*)$", line)
        if m:
            cmds.append({"id": m.group(1), "title": m.group(2).strip()[:160]})
    return cmds


def _grp(v) -> str:
    return " › ".join(str(x) for x in v) if isinstance(v, (list, tuple)) else str(v)


def _norm(items) -> list[dict]:
    if isinstance(items, dict):
        items = items.get("commands") or items.get("items") or list(items.values())
    out = []
    for c in items or []:
        if isinstance(c, str):
            out.append({"id": c, "title": ""})
        elif isinstance(c, dict):
            cid = c.get("id") or c.get("command") or c.get("name")
            if cid:
                out.append({"id": str(cid), "title": str(c.get("title") or c.get("label") or c.get("description") or c.get("summary") or "")[:160],
                            "group": _grp(c.get("category") or c.get("group") or c.get("menu") or "")})
    return out


_warming = threading.Event()          # set while warm() builds the command index in the background


def cached_commands(app: str) -> list[dict] | None:
    """This app's commands from the index, or None when it has not been built for this build of the app."""
    try:
        exe = installed()[app]
        j = json.loads((INDEX_DIR / f"{app}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError, KeyError):
        return None
    return j["commands"] if j.get("stamp") == int(exe.stat().st_mtime) and j.get("v") == 2 else None


def warm() -> None:
    """Build the command index of every app that needs it (after an app update), one app at a time."""
    if _warming.is_set():
        return
    _warming.set()
    try:
        for app in list(installed()):
            if cached_commands(app) is None:
                try:
                    commands(app)
                except Exception:  # noqa: BLE001 - one app must not stop the others
                    pass
    finally:
        _warming.clear()


def commands(app: str, refresh: bool = False) -> list[dict]:
    exe = installed()[app]
    INDEX_DIR.mkdir(parents=True, exist_ok=True)
    cache = INDEX_DIR / f"{app}.json"
    stamp = int(exe.stat().st_mtime)
    if not refresh and (ready := cached_commands(app)) is not None:
        return ready
    cmds: list[dict] = []
    for args in (["commands", "--json"], ["commands"]):
        try:
            r = subprocess.run([str(exe), *args], capture_output=True, timeout=60, creationflags=NOWIN, stdin=subprocess.DEVNULL)
            out = r.stdout.decode("utf-8", "replace")
            if r.returncode == 0 and len(out) > 100:
                try:
                    cmds = _norm(json.loads(out))
                except ValueError:
                    cmds = _parse_plain(out)
                if cmds:
                    break
        except Exception:  # noqa: BLE001
            pass
    if not cmds:                      # ask the engine itself over MCP
        m = Mcp(exe, mcp_extra(app))
        try:
            names = {t["name"] for t in m.tools()}
            for t in ("list_commands", "command_list", "commands_list", "commands"):
                if t in names:
                    cmds = _norm(m.call(t, {}))
                    break
        finally:
            m.close()
    cache.write_text(json.dumps({"stamp": stamp, "v": 2, "commands": cmds}), encoding="utf-8")
    return cmds


def search(query: str, apps: list[str] | None = None, limit: int = 60) -> list[dict]:
    """Search every installed Craft app's commands (ids and titles)."""
    q = [w for w in query.lower().split() if w]
    hits = []
    names = {a: name_of(a) for a in installed()}
    for app in apps or list(installed()):
        if app == "craft-anything":
            continue
        try:
            # While the background index build runs, search the apps that are ready instead of waiting for all.
            listed = cached_commands(app) if _warming.is_set() else commands(app)
            for c in listed or []:
                text = (c["id"] + " " + c.get("title", "") + " " + c.get("group", "")).lower()
                if all(w in text for w in q):
                    score = sum(3 if w in c["id"].lower() else 1 for w in q) - len(c["id"]) / 200
                    hits.append({**c, "app": app, "app_name": names[app], "score": score})
        except Exception:  # noqa: BLE001 - one app failing must not hide the others
            continue
    hits.sort(key=lambda h: -h["score"])
    return hits[:limit]


def tool_map(app: str) -> dict:
    """The MCP tool names this app uses for open / run / export / save (cached)."""
    INDEX_DIR.mkdir(parents=True, exist_ok=True)
    cache = INDEX_DIR / f"{app}.tools.json"
    exe = installed()[app]
    stamp = int(exe.stat().st_mtime)
    if cache.exists():
        j = json.loads(cache.read_text(encoding="utf-8"))
        if j.get("stamp") == stamp:
            return j
    m = Mcp(exe, mcp_extra(app))
    try:
        tools = m.tools()
    finally:
        m.close()
    names = [t["name"] for t in tools]

    def pick(*cands):
        return next((c for c in cands if c in names), None) or next((n for n in names for c in cands if c.split("_")[0] in n and c.split("_")[-1] in n), None)
    j = {"stamp": stamp, "tools": names,
         "open": pick("open_file", "doc_open", "open_document", "file_open", "open", "document_open", "project_open", "load"),
         "run": pick("command_run", "run_command", "run", "exec", "execute"),
         "batch": pick("command_batch", "batch", "run_batch"),
         "export": next((c for c in ("doc_export", "export", "export_file", "export_document") if c in names), None),   # exact names only
         "save": pick("save_file", "doc_save", "save_document", "save", "save_as"),
         "schemas": {t["name"]: t.get("inputSchema", {}) for t in tools if t["name"] in names[:400]}}
    cache.write_text(json.dumps(j), encoding="utf-8")
    return j


def _arg_for(schema: dict, wanted: tuple[str, ...], fallback: str) -> str:
    props = (schema or {}).get("properties", {})
    return next((w for w in wanted if w in props), next(iter(props), fallback) if props else fallback)


def run_on_file(app: str, file: str | None, command: str, params: dict | None, output: str) -> dict:
    """Open `file` in the Craft app's engine (headless), run one command, export / save the result to `output`."""
    tm = tool_map(app)
    if not tm["run"]:
        raise RuntimeError(f"{APPS.get(app, (app,))[0]} has no command runner over MCP")
    exe = installed()[app]
    m = Mcp(exe, mcp_extra(app), timeout=180)
    try:
        doc = None
        if file:
            if not tm["open"]:
                raise RuntimeError("this app cannot open files over MCP: open it in the app window instead")
            opened = m.call(tm["open"], {_arg_for(tm["schemas"].get(tm["open"]), ("path", "file", "filename", "input"), "path"): str(file)})
            if isinstance(opened, dict):             # some engines hand back a document handle to pass along
                doc = next((opened[k] for k in ("doc", "doc_id", "document", "document_id", "handle", "id") if k in opened and isinstance(opened[k], (int, str))), None)
        rs = tm["schemas"].get(tm["run"], {})
        props = rs.get("properties", {})
        args = {_arg_for(rs, ("id", "command", "name", "cmd"), "id"): command}
        pkey = _arg_for({"properties": {k: 1 for k in props if k not in ("id", "command", "name", "cmd", "doc", "doc_id")}}, ("params", "args", "arguments", "parameters"), "params")
        params = dict(params or {})
        if doc is not None:
            for k in ("doc", "doc_id", "document"):
                if k in props:
                    args[k] = doc
        if params:
            args[pkey] = params
        try:
            result = m.call(tm["run"], args)
        except RuntimeError as e:                    # "missing argument doc": give the handle inside the parameters
            miss = re.search(r"missing (?:argument|field|parameter) [`'\"]?(\w+)", str(e))
            if not (miss and doc is not None):
                raise
            params[miss.group(1)] = doc
            args[pkey] = params
            result = m.call(tm["run"], args)
        out = pathlib.Path(output)
        out.parent.mkdir(parents=True, exist_ok=True)
        for tool in [t for t in (tm["export"], tm["save"]) if t]:      # export first, else save-as (format from the extension)
            sch = tm["schemas"].get(tool, {})
            a = {_arg_for(sch, ("path", "file", "output", "out", "filename", "to"), "path"): str(out)}
            for k in ("doc", "doc_id", "document"):
                if doc is not None and k in sch.get("properties", {}):
                    a[k] = doc
            try:
                m.call(tool, a)
                if out.exists():
                    break
            except RuntimeError as e:
                last_err = str(e)
                continue
        else:
            if not out.exists() and (tm["export"] or tm["save"]):
                raise RuntimeError("the command ran but the result could not be saved: " + locals().get("last_err", "unknown reason")[:300])
        return {"ok": out.exists(), "path": str(out), "result": result if isinstance(result, (dict, list)) else str(result)[:400]}
    finally:
        m.close()


def open_live(app: str, file: str | None = None) -> dict:
    """Open the real Craft app window (with the file) so the user gets its full professional tool set."""
    from . import core
    exe = installed()[app]
    exact = exe.parent / (exe.stem.removesuffix("-cli") + ".exe")   # pilotpdf.exe, not pilotpdf-ocr-worker.exe
    gui = exact if exact.is_file() else next((p for p in exe.parent.glob("*.exe") if not p.stem.endswith("-cli") and p.stem.lower().replace(" ", "") in (app.replace("-", ""), APPS.get(app, (app,))[0].lower().replace(" ", ""))), None)
    gui = gui or next((p for p in exe.parent.glob("*.exe") if not p.stem.endswith("-cli") and "uninst" not in p.stem.lower()), None)
    if not gui:
        raise RuntimeError("the app window program was not found")
    core.popen_free([str(gui)] + ([str(file)] if file else []))
    return {"ok": True, "app": name_of(app), "file": file, "program": gui.name}


PILOT_NAMES = {"pilotfx": "PilotFX", "pilotphoto": "PilotPhoto", "pilotvector": "PilotVector", "pilotfilm": "PilotFilm", "pilotpdf": "PilotPDF", "pilotword": "PilotWord", "pilotgrid": "PilotGrid", "pilotdeck": "PilotDeck", "pilotsound": "PilotSound", "pilotdesign": "PilotDesign", "pilotframe": "PilotFrame", "pilotlight": "PilotLight", "pilotanimate": "PilotAnimate", "pilotcad": "PilotCAD", "pilottexture": "PilotTexture", "pilotmaterial": "PilotMaterial", "pilotinspect": "PilotInspect"}


def is_pilot(app: str) -> bool:
    """Whether `app` runs on our own Pilot build (else the installed Craft app)."""
    from .. import craft
    exe = installed().get(app)
    return bool(exe) and exe.stem.removesuffix("-cli") == craft.PILOT.get(app)


def name_of(app: str) -> str:
    """The name people see: ours when our Pilot build runs, else the installed app's own name."""
    from .. import craft
    if is_pilot(app):
        return PILOT_NAMES[craft.PILOT[app]]
    return APPS.get(app, (app,))[0]


def summary() -> list[dict]:
    """Every installed Craft app (MailCraft excluded) with its role in the Studio and command count."""
    out = []
    for app, exe in installed().items():
        _, editor, about, exts = APPS.get(app, (app, "home", "", ()))
        name = name_of(app)
        try:
            n = len(commands(app)) if app != "craft-anything" else 0
        except Exception:  # noqa: BLE001
            n = 0
        out.append({"id": app, "name": name, "editor": editor, "about": about, "opens": list(exts), "commands": n, "cli": str(exe), "pilot": is_pilot(app)})
    return out
