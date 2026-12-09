"""ArtCraft gateway: reach every installed Craft app's own MCP tools through DeskPilot.

Each Craft app ships `<name>-cli.exe mcp`. DeskPilot starts that on first use, keeps it running
(so an open design stays open), and forwards calls. The AI only loads an app's tool list when it
asks for it, which keeps every other message small.
"""
from __future__ import annotations

import asyncio
import json
import os
import pathlib
import re

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

# Tools that act for the user outside the PC: need the user's explicit yes in chat first.
CONFIRM_TOOLS = re.compile(r"(^|_)(send|reply|forward|delete|purge|empty|publish|post|share|approve)(_|$)", re.I)


def _config() -> dict:
    from .safety import DATA
    try:
        return json.loads((DATA / "config.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def write_root() -> pathlib.Path:
    """The ONE folder ArtCraft apps may save into when DeskPilot drives them.
    Set "craft_write_root" in ~/.deskpilot/config.json to change it."""
    cfg = _config().get("craft_write_root")
    if cfg:
        root = pathlib.Path(os.path.expandvars(cfg))
    elif os.path.isdir("D:\\"):
        root = pathlib.Path("D:\\DeskPilot Studio")
    else:
        root = pathlib.Path.home() / "Documents" / "DeskPilot Studio"
    root.mkdir(parents=True, exist_ok=True)
    return root


def read_roots() -> list[pathlib.Path]:
    """Folders ArtCraft apps may open files from (config: "craft_read_roots")."""
    cfg = _config().get("craft_read_roots")
    roots = [pathlib.Path(os.path.expandvars(p)) for p in cfg] if cfg else [pathlib.Path.home()] + [
        pathlib.Path(d) for d in ("D:\\", "E:\\") if os.path.isdir(d)]
    return [write_root(), *[r for r in roots if r.exists()]]


_root_mode: dict[str, str] = {}


def _roots_mode(exe: pathlib.Path) -> str:
    """'multi' (read root may repeat), 'single' (one read root only) or 'none' (no folder limits)."""
    key = str(exe)
    if key not in _root_mode:
        import subprocess
        try:
            p = subprocess.run([str(exe), "mcp", "--help"], capture_output=True, text=True, timeout=20,
                               creationflags=0x08000000, stdin=subprocess.DEVNULL)
            out = (p.stdout or "") + (p.stderr or "")
        except Exception:  # noqa: BLE001
            out = ""
        if "--automation-write-root" not in out:
            _root_mode[key] = "none"
        else:
            _root_mode[key] = "multi" if re.search(r"repeat|ordered folders|\.\.\.\]", out, re.I) else "single"
    return _root_mode[key]


def launch_args(exe: pathlib.Path) -> list[str]:
    args = ["mcp"]
    mode = _roots_mode(exe)
    if mode == "none":
        return args
    args += ["--automation-write-root", str(write_root())]
    if mode == "multi":
        for r in read_roots():
            args += ["--automation-read-root", str(r)]
    else:  # one read root: the drive holding the save folder, so results of other agents are readable
        args += ["--automation-read-root", write_root().anchor]
    return args


# Our own builds of the Craft engines (DeskPilot Studio's "Pilot apps"): upstream key -> our app name.
PILOT = {
    "effectcraft": "pilotfx", "photocraft": "pilotphoto", "vectorcraft": "pilotvector", "filmcraft": "pilotfilm",
    "pdfcraft": "pilotpdf", "wordcraft": "pilotword", "gridcraft": "pilotgrid", "deckcraft": "pilotdeck",
    "soundcraft": "pilotsound", "designcraft": "pilotdesign", "figcraft": "pilotframe", "lightcraft": "pilotlight",
    "anicraft": "pilotanimate", "cadcraft": "pilotcad", "texturecraft": "pilottexture",
    "materialcraft": "pilotmaterial", "craft-anything": "pilotinspect",
}


def pilot_engines_dir() -> pathlib.Path:
    """Where the Pilot apps live: config "pilot_engines_dir", else the first engines folder that exists:
    next to this copy of DeskPilot (the source folder), then D:/DeskPilot/engines (where builds are installed; an
    installed copy of DeskPilot in AppData has no engines of its own)."""
    if _config().get("pilot_engines_dir"):
        return pathlib.Path(_config()["pilot_engines_dir"])
    here = pathlib.Path(__file__).resolve().parents[1] / "engines"
    for d in (here, pathlib.Path(r"D:\DeskPilot\engines"), pathlib.Path.home() / "DeskPilot" / "engines"):
        if d.is_dir():
            return d
    return here


def pilot_name(upstream: str) -> str:
    """Our name for an engine: 'photocraft' -> 'PilotPhoto' when our build is used, else the installed app's key."""
    names = {"pilotfx": "PilotFX", "pilotpdf": "PilotPDF", "pilotcad": "PilotCAD"}
    ours = PILOT.get(upstream)
    if ours and (pilot_engines_dir() / ours / f"{ours}-cli.exe").is_file():
        return names.get(ours, "Pilot" + ours.removeprefix("pilot").capitalize())
    return upstream


def discover() -> dict[str, pathlib.Path]:
    """Engines -> their CLI, keyed by upstream short name ('photocraft', 'craft-anything', ...).

    Our Pilot build in the engines folder wins; an installed Craft app is the fallback."""
    roots = [os.environ.get("ProgramFiles", r"C:\Program Files"),
             os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs")]
    found: dict[str, pathlib.Path] = {}
    for root in roots:
        try:
            dirs = [d for d in pathlib.Path(root).iterdir() if d.is_dir() and "craft" in d.name.lower()]
        except OSError:
            continue
        for d in dirs:
            # Apps sit either directly in the folder (C:\Program Files\SolidCraft) or one level down
            # inside the suite folder (C:\Program Files\ArtCraft\WordCraft).
            for cli in [*d.glob("*-cli.exe"), *d.glob("*/*-cli.exe")]:
                found.setdefault(cli.stem.removesuffix("-cli").lower(), cli)
    # Our Pilot builds replace the installed apps where we have them.
    engines = pilot_engines_dir()
    for upstream, ours in PILOT.items():
        cli = engines / ours / f"{ours}-cli.exe"
        if cli.is_file():
            found[upstream] = cli
    # Apps the user does not want DeskPilot to use (default: MailCraft). Change with "craft_exclude" in config.json.
    for name in _config().get("craft_exclude", ["mailcraft"]):
        found.pop(str(name).lower(), None)
    return found


class CraftLink:
    """One running Craft MCP server, owned by a single background task."""

    def __init__(self, name: str, exe: pathlib.Path):
        self.name, self.exe = name, exe
        self.bridge_args: list[str] | None = None   # set when the app is open on screen (craft_open)
        self.tools: list = []
        self._queue: asyncio.Queue | None = None
        self._task: asyncio.Task | None = None

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    async def start(self) -> None:
        if self.running:
            return
        loop = asyncio.get_running_loop()
        ready = loop.create_future()
        self._queue = asyncio.Queue()
        self._task = asyncio.create_task(self._run(ready))
        await asyncio.wait_for(ready, 60)

    async def _run(self, ready: asyncio.Future) -> None:
        try:
            params = StdioServerParameters(command=str(self.exe), args=self.bridge_args or launch_args(self.exe))
            async with stdio_client(params) as (rd, wr):
                async with ClientSession(rd, wr) as session:
                    await session.initialize()
                    self.tools = (await session.list_tools()).tools
                    ready.set_result(True)
                    while True:
                        tool, args, fut = await self._queue.get()
                        if tool is None:
                            fut.set_result(None)
                            break
                        try:
                            fut.set_result(await session.call_tool(tool, args))
                        except Exception as e:  # noqa: BLE001
                            if not fut.done():
                                fut.set_exception(e)
        except Exception as e:  # noqa: BLE001
            if not ready.done():
                ready.set_exception(e)

    async def call(self, tool: str, args: dict, timeout: float):
        await self.start()
        fut = asyncio.get_running_loop().create_future()
        await self._queue.put((tool, args, fut))
        return await asyncio.wait_for(fut, timeout)

    async def close(self) -> None:
        if self.running:
            fut = asyncio.get_running_loop().create_future()
            await self._queue.put((None, None, fut))
            try:
                await asyncio.wait_for(fut, 10)
            except Exception:  # noqa: BLE001
                self._task.cancel()


_links: dict[str, CraftLink] = {}


def _resolve(app: str) -> CraftLink:
    apps = discover()
    key = app.lower().replace(" ", "-").removesuffix(".exe").removesuffix("-cli")
    key = {ours: upstream for upstream, ours in PILOT.items()}.get(key, key)   # our names work too: pilotgrid -> gridcraft
    if key not in apps:
        match = [k for k in apps if key in k]
        if not match:
            raise ValueError(f"No Pilot app '{app}'. Available: {', '.join(sorted(shown(k) for k in apps)) or 'none'}")
        key = match[0]
    if key not in _links:
        _links[key] = CraftLink(key, apps[key])
    return _links[key]


def shown(key: str) -> str:
    """The name an AI uses for an engine: ours ('pilotgrid') when our build is used, else the installed app's."""
    return PILOT[key] if key in PILOT and pilot_name(key) != key else key


def apps_text() -> str:
    apps = discover()
    if not apps:
        return f"No Pilot apps found. Put the builds in {pilot_engines_dir()}."
    rows = []
    for k, exe in sorted(apps.items(), key=lambda kv: shown(kv[0])):
        link = _links.get(k)
        state = f"running, {len(link.tools)} tools" if link and link.running else "not started"
        rows.append(f"- {shown(k)}  ({pilot_name(k)}; {state})" if shown(k) != k else f"- {k}  ({state})")
    return ("Pilot apps (use craft_tools with the first name to see one app's tools):\n" + "\n".join(rows) +
            f"\n\nSave files the apps make into: {write_root()}  (most apps only allow saving there; "
            "use absolute paths with / or plain file names as the app's tool describes)")


async def tools_text(app: str, tool: str | None, filter: str | None) -> str:
    link = _resolve(app)
    await link.start()
    if tool:
        t = next((t for t in link.tools if t.name == tool), None)
        if t is None:
            raise ValueError(f"{shown(link.name)} has no tool '{tool}'.")
        schema = json.dumps(t.inputSchema, indent=1)
        if len(schema) > 6000:
            schema = schema[:6000] + "\n... (cut)"
        return f"{shown(link.name)}.{t.name}\n{t.description or ''}\n\nArguments (JSON schema):\n{schema}"
    rows = []
    for t in link.tools:
        desc = (t.description or "").strip().split("\n")[0][:110]
        line = f"- {t.name}: {desc}"
        if filter and filter.lower() not in line.lower():
            continue
        rows.append(line)
    return (f"{shown(link.name)}: {len(link.tools)} tools. Call one with craft_call; for its arguments use "
            f"craft_tools(app, tool=NAME).\n" + "\n".join(rows))


async def call(app: str, tool: str, arguments: dict, user_confirmed: bool, timeout: float):
    link = _resolve(app)
    if CONFIRM_TOOLS.search(tool) and not user_confirmed:
        raise PermissionError(
            f"{link.name}.{tool} acts for the user (sends, deletes or publishes). Show the user exactly what will "
            "happen, get a clear yes in chat, then call again with user_confirmed=true.")
    result = await link.call(tool, arguments or {}, timeout)
    if result.isError:
        text = " ".join(getattr(c, "text", "") for c in result.content)[:3000]
        raise RuntimeError(f"{link.name}.{tool} failed: {text}")
    return list(result.content) or [f"{link.name}.{tool}: done (no output)."]


async def close(app: str | None) -> str:
    targets = [_resolve(app)] if app else list(_links.values())
    names = []
    for link in targets:
        if link.running:
            await link.close()
            names.append(link.name)
        link.bridge_args = None  # next use starts a fresh background copy (unless craft_open again)
    return f"Closed: {', '.join(names)}" if names else "Nothing was running."


_help_cache: dict[str, str] = {}


def _help(cmd: list[str]) -> str:
    import subprocess
    key = " ".join(cmd)
    if key not in _help_cache:
        si = subprocess.STARTUPINFO()          # some app windows open on --help: keep them hidden
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 0                     # SW_HIDE
        try:
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                 creationflags=0x08000000, startupinfo=si, stdin=subprocess.DEVNULL)
            out, _ = p.communicate(timeout=15)
        except Exception:  # noqa: BLE001
            try:
                p.kill()
            except Exception:  # noqa: BLE001
                pass
            out = ""
        _help_cache[key] = out or ""
    return _help_cache[key]


def _free_port() -> int:
    import socket
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


async def open_on_screen(app: str) -> str:
    """Start the app's real window with its local control server and route DeskPilot's calls to it."""
    import socket
    import subprocess
    from .safety import DATA
    link = _resolve(app)
    gui = link.exe.with_name(link.exe.name.replace("-cli", ""))
    if not gui.exists():
        raise ValueError(f"Can't find {link.name}'s app window program next to {link.exe.name}.")
    gui_help = _help([str(gui), "--help"])
    cli_help = _help([str(link.exe), "mcp", "--help"])
    # Two families: PhotoCraft-style (--bridge + token file) and WordCraft/DeckCraft-style (--connect).
    style = "bridge" if "--bridge" in cli_help else "connect" if "--connect" in cli_help else None
    if "--control" not in gui_help or style is None:
        from .studio.core import popen_free
        popen_free([str(gui)])
        return (f"Opened {link.name} on screen. This app can't be driven live through its window, so "
                f"DeskPilot keeps working in a background copy: save files and open them in the window to see them.")
    await link.close()
    port = _free_port()
    tokens = DATA / "tokens"
    tokens.mkdir(parents=True, exist_ok=True)
    token_file = tokens / f"{link.name}.token"
    use_token = "--control-token-file" in gui_help and "--control-token-file" in cli_help
    cmd = [str(gui), "--control", str(port)] + (["--control-token-file", str(token_file)] if use_token else [])
    if "--new-instance" in gui_help:
        cmd.append("--new-instance")
    if "--automation-write-root" in gui_help:
        cmd += ["--automation-write-root", str(write_root())]
        if re.search(r"repeat|ordered folders", gui_help, re.I):
            for r in read_roots():
                cmd += ["--automation-read-root", str(r)]
        else:
            cmd += ["--automation-read-root", write_root().anchor]
    subprocess.Popen(cmd, creationflags=0x00000008, stdin=subprocess.DEVNULL)
    deadline = asyncio.get_running_loop().time() + 60
    while True:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=1):
                break
        except OSError:
            if asyncio.get_running_loop().time() > deadline:
                raise ValueError(f"{link.name} opened but its control server did not answer within 60 s.")
            await asyncio.sleep(0.7)
    if style == "bridge":
        link.bridge_args = ["mcp", "--bridge", f"127.0.0.1:{port}"] + (
            ["--control-token-file", str(token_file)] if use_token else [])
    else:
        link.bridge_args = ["mcp", "--connect", f"127.0.0.1:{port}"]
    await link.start()
    return (f"{link.name} is open on screen and connected live: craft_call / agents now work in that window, "
            f"so the user watches every change. ({len(link.tools)} tools)")
