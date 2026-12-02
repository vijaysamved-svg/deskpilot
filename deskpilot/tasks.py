"""Agents: the AI plans work as several agents, each with a list of steps. DeskPilot runs the
agents at the same time in the background, shows their progress in a live on-screen panel, saves
every result to a folder, and reports back.

The AI model is the brain (it plans and reads the report); agents are its hands. Steps can use any
DeskPilot tool (see the desktop, click, type, run commands, files...) or any ArtCraft app tool.
Agents that use the mouse/keyboard take turns (there is one mouse); ArtCraft and file/command work
runs truly in parallel.
"""
from __future__ import annotations

import asyncio
import base64
import datetime
import inspect
import itertools
import json
import pathlib
import time

from .safety import CURRENT_AGENT, DATA, UI_TURN, Refused, audit, require_not_paused

# Steps that depend on which window is in front (focus, then type/keys): an agent keeps the one
# mouse/keyboard turn for a run of these. click_element / set_text / screenshot(window) work in the
# background and don't need it (they take the turn by themselves only if they must fall back).
UI_TOOLS = {"focus_window", "launch_app", "open_target", "click", "type_text", "press_keys",
            "scroll", "drag", "clipboard"}

STATUS_DIR = DATA / "tasks"
STATUS_DIR.mkdir(parents=True, exist_ok=True)

_registry: dict = {}          # tool name -> function (set by server.py)
_tasks: dict[str, "Task"] = {}
_ids = itertools.count(1)
_ui_lock: asyncio.Lock | None = None


def register(tools: dict) -> None:
    _registry.update(tools)


_cur = {"move": None, "beat": None, "locate": None}
_win = {"reveal": None, "arrange": None, "hwnd_of": None}

# Limits. Light agents are cheap; heavy work has its own memory-based limits (see _limit).
MAX_PARALLEL = 16      # agents working at the same moment (default 6)
MAX_AGENTS = 64        # agents in one task (the rest of a task's agents wait their turn)
MAX_STEPS = 500        # steps in one task


def register_cursors(move, beat, locate) -> None:
    _cur.update(move=move, beat=beat, locate=locate)


def register_windows(reveal, arrange, hwnd_of=None) -> None:
    _win.update(reveal=reveal, arrange=arrange, hwnd_of=hwnd_of)


async def _keep_layout(task: "Task", step: dict) -> None:
    """If an agent's app opened a NEW window (e.g. a new document), lay all the task's windows out
    again so nothing lands on top of another agent's window."""
    if task.show_windows not in ("auto", "tile") or not _win["hwnd_of"] or step.get("tool") == "wait":
        return
    h = await asyncio.to_thread(_win["hwnd_of"], step)
    if not h or h in task.windows:
        return
    task.windows.add(h)
    if len(task.windows) >= 2:
        async with task.layout_lock:
            await asyncio.to_thread(_win["arrange"], [s for a in task.agents for s in a.steps], task.show_windows)


def _show(agent: "Agent", slot: int, step: dict | None, label: str, state: str = "active") -> None:
    """Put the agent's own cursor where it is working (never touches the real mouse)."""
    if not _cur["move"]:
        return
    try:
        x, y, hwnd = _cur["locate"](step or {}, slot) if step is not None else agent.last_pos or _cur["locate"]({}, slot)
        agent.last_pos = (x, y, hwnd)
        _cur["move"](x, y, label, name=agent.name, state=state, hwnd=hwnd)
    except Exception as e:  # noqa: BLE001 - cursors are cosmetic, never break the work
        audit("cursor_error", agent=agent.name, error=f"{type(e).__name__}: {e}")


class Agent:
    def __init__(self, name: str, steps: list[dict], stop_on_error: bool):
        self.name, self.steps, self.stop_on_error = name, steps, stop_on_error
        self.state = "waiting"          # waiting | running | done | failed | cancelled
        self.current = 0
        self.log: list[dict] = []       # one entry per step
        self.started = self.ended = None
        self.slot = 0
        self.last_pos: tuple | None = None
        self.stage: int | None = None
        self.role: str | None = None


class Task:
    def __init__(self, tid: str, title: str, agents: list[Agent], folder: pathlib.Path):
        self.id, self.title, self.agents, self.folder = tid, title, agents, folder
        self.created = time.time()
        self.handle: asyncio.Task | None = None
        self.show_windows = "auto"
        self.windows: set[int] = set()
        self.layout_lock = asyncio.Lock()

    @property
    def state(self) -> str:
        states = {a.state for a in self.agents}
        if states & {"running", "waiting"}:
            return "running"
        if "cancelled" in states:
            return "cancelled"
        return "failed" if "failed" in states else "done"

    def to_json(self) -> dict:
        return {"id": self.id, "title": self.title, "state": self.state, "folder": str(self.folder),
                "agents": [{"name": a.name, "state": a.state, "step": a.current, "steps": len(a.steps),
                            "stage": a.stage, "role": a.role,
                            "last": (a.log[-1]["summary"][:90] if a.log else ""),
                            "seconds": round((a.ended or time.time()) - a.started, 1) if a.started else 0}
                           for a in self.agents]}

    def save_status(self) -> None:
        try:
            (STATUS_DIR / f"{self.id}.json").write_text(json.dumps(self.to_json()), encoding="utf-8")
        except OSError:
            pass


def _step_label(step: dict) -> str:
    return f"{step['app']}.{step['tool']}" if step.get("app") else step.get("tool", "?")


def _save_content(item, folder: pathlib.Path, stem: str, texts: list[str], files: list[str]) -> None:
    """Turn any tool output (str, FastMCP Image, MCP Text/ImageContent, lists) into text + saved files."""
    if item is None:
        return
    if isinstance(item, (list, tuple)):
        for i, sub in enumerate(item):
            _save_content(sub, folder, f"{stem}-{i}", texts, files)
        return
    if isinstance(item, str):
        texts.append(item)
        return
    data, ext = None, "png"
    if hasattr(item, "data") and hasattr(item, "_format"):          # FastMCP Image
        data, ext = item.data, (item._format or "png")
    elif getattr(item, "type", "") == "image":                       # mcp ImageContent
        data, ext = base64.b64decode(item.data), (item.mimeType or "image/png").split("/")[-1]
    elif getattr(item, "type", "") == "text":
        texts.append(item.text)
        return
    if data:
        p = folder / f"{stem}.{ext.replace('jpeg', 'jpg')}"
        p.write_bytes(data)
        files.append(str(p))
    else:
        texts.append(str(item))


# Heavy work (lots of CPU/memory). Running many of these at once on a small PC is SLOWER than one
# by one (measured: 3 speech-to-text jobs at once took 3.4x longer on a 4 GB laptop). So they get
# their own limits, sized from this PC's free memory and cores; light work stays fully parallel.
_HEAVY = {"transcribe": "speech", "view_video": "media", "read_document": "media", "convert_file": "media",
          "archive": "media", "watch_screen": None}
_limits: dict[str, asyncio.Semaphore] = {}


def _heavy_class(step: dict) -> str | None:
    if step.get("app"):
        return None
    tool, args = step.get("tool"), step.get("args") or {}
    if tool == "view_video" and args.get("transcribe_audio"):
        return "speech"
    if tool == "editors_make":         # renders share the media limit; doc/sheet/photo stay light
        return "media" if str(args.get("kind", "")).lower() in ("video", "motion", "audio", "pdf_images", "pdf_compress") else None
    return _HEAVY.get(tool)


def _limit(kind: str) -> asyncio.Semaphore:
    if kind not in _limits:
        import psutil
        free_gb = psutil.virtual_memory().available / 2**30
        cores = psutil.cpu_count(logical=False) or 2
        if kind == "speech":      # each speech job loads a ~150 MB model and wants several cores
            n = 1 if free_gb < 3 else max(1, min(cores // 2, int(free_gb // 1.5)))
        else:                     # ffmpeg / ghostscript / pandoc renders
            n = 1 if free_gb < 1 else max(1, min(cores, int(free_gb // 0.5)))
        _limits[kind] = asyncio.Semaphore(n)
        audit("heavy_limit", kind=kind, parallel=n, free_gb=round(free_gb, 1), cores=cores)
    return _limits[kind]


async def _run_step(task: Task, agent: Agent, idx: int, step: dict) -> dict:
    kind = _heavy_class(step)
    if kind:
        async with _limit(kind):
            return await _run_step_now(task, agent, idx, step)
    return await _run_step_now(task, agent, idx, step)


async def _run_step_now(task: Task, agent: Agent, idx: int, step: dict) -> dict:
    from . import craft
    require_not_paused()
    tool, args = step.get("tool"), step.get("args") or step.get("arguments") or {}
    t0 = time.time()
    if tool == "wait":
        await asyncio.sleep(min(float(args.get("seconds", 1)), 120))
        out = f"waited {args.get('seconds', 1)} s"
    elif step.get("app"):
        out = await craft.call(step["app"], tool, args, bool(step.get("user_confirmed")),
                               float(step.get("timeout", 180)))
    else:
        fn = _registry.get(tool)
        if fn is None:
            raise Refused(f"Unknown tool '{tool}'. Use a DeskPilot tool name or give 'app' for an ArtCraft tool.")
        if inspect.iscoroutinefunction(fn):
            out = await fn(**args)
        else:
            out = await asyncio.to_thread(fn, **args)
    texts, files = [], []
    _save_content(out, task.folder, f"{agent.name}-step{idx + 1}", texts, files)
    full = "\n".join(texts)
    if full:
        (task.folder / f"{agent.name}-step{idx + 1}.txt").write_text(full, encoding="utf-8")
    return {"step": idx + 1, "tool": _step_label(step), "ok": True, "seconds": round(time.time() - t0, 1),
            "summary": " ".join(full.split())[:300] or (f"{len(files)} file(s)" if files else "done"), "files": files}


async def _run_agent(task: Task, agent: Agent, limit: asyncio.Semaphore) -> None:
    async with limit:
        CURRENT_AGENT.set(agent.name)   # this agent's own cursor + turn ownership
        agent.state, agent.started = "running", time.time()
        task.save_status()
        holding_ui = False
        try:
            for i, step in enumerate(agent.steps):
                agent.current = i + 1
                task.save_status()
                for dep in step.get("_after", []):          # run_auto: wait for steps in other agents
                    if not dep["_event"].is_set():
                        await asyncio.to_thread(_show, agent, agent.slot, {}, f"waiting for step {dep['_id']}", "waiting")
                        await dep["_event"].wait()
                failed_dep = next((d for d in step.get("_after", []) if not d.get("_ok")), None)
                if failed_dep is not None:
                    entry = {"step": i + 1, "tool": _step_label(step), "ok": False, "files": [],
                             "summary": f"SKIPPED: step {failed_dep['_id']} it depends on failed"}
                    agent.log.append(entry)
                    step["_ok"] = False
                    step["_event"].set()
                    if agent.stop_on_error:
                        agent.state = "failed"
                        break
                    continue
                if task.show_windows != "off" and _win["reveal"] and step.get("tool") != "wait":
                    await asyncio.to_thread(_win["reveal"], step)      # let the user see the app it works in
                if step.get("tool") != "wait" or not agent.last_pos:
                    await asyncio.to_thread(_show, agent, agent.slot, step,
                                            f"{_step_label(step)} ({i + 1}/{len(agent.steps)})")
                is_ui = not step.get("app") and step.get("tool") in UI_TOOLS
                if is_ui and not holding_ui:
                    await asyncio.to_thread(UI_TURN.acquire, agent.name); holding_ui = True
                elif not is_ui and holding_ui:
                    UI_TURN.release(agent.name); holding_ui = False
                try:
                    entry = await _run_step(task, agent, i, step)
                except asyncio.CancelledError:
                    raise
                except Exception as e:  # noqa: BLE001
                    entry = {"step": i + 1, "tool": _step_label(step), "ok": False, "summary": f"ERROR: {e}"[:400], "files": []}
                if "_id" in step:
                    entry["id"] = step["_id"]
                    step["_ok"] = entry["ok"]
                    step["_event"].set()
                agent.log.append(entry)
                task.save_status()
                try:
                    await _keep_layout(task, step)
                except Exception as e:  # noqa: BLE001 - layout is a nicety
                    audit("arrange_error", error=str(e))
                if not entry["ok"] and agent.stop_on_error:
                    agent.state = "failed"
                    break
            else:
                agent.state = "done" if all(e["ok"] for e in agent.log) else "failed"
        except asyncio.CancelledError:
            agent.state = "cancelled"
        finally:
            for st in agent.steps:                 # never leave other agents waiting on us
                if "_event" in st and not st["_event"].is_set():
                    st.setdefault("_ok", False)
                    st["_event"].set()
            if holding_ui:
                UI_TURN.release(agent.name)
            agent.ended = time.time()
            task.save_status()
            mark = {"done": "done", "failed": "failed", "cancelled": "stopped"}.get(agent.state, agent.state)
            _show(agent, agent.slot, None, mark, state="done" if agent.state == "done" else "failed")


async def start(title: str, agents: list[dict], max_parallel: int, show_panel: bool, overlay_fn,
                show_windows: str = "auto") -> str:
    from . import craft
    require_not_paused()
    if not agents:
        raise Refused("Give at least one agent: [{name, steps: [{tool, args} | {app, tool, args}]}].")
    if len(agents) > MAX_AGENTS:
        raise Refused(f"{len(agents)} agents is too many for one task (max {MAX_AGENTS}). Split it into several tasks.")
    if sum(len(a.get("steps") or []) for a in agents) > MAX_STEPS:
        raise Refused(f"Too many steps for one task (max {MAX_STEPS}). Split it into several tasks.")
    if show_windows not in ("auto", "front", "tile", "off"):
        raise Refused("show_windows must be 'auto', 'front', 'tile' or 'off'.")
    tid = f"T{next(_ids)}-{datetime.datetime.now():%H%M%S}"
    folder = craft.write_root() / "tasks" / f"{tid} {''.join(c for c in title if c.isalnum() or c in ' -_')[:40]}".strip()
    folder.mkdir(parents=True, exist_ok=True)
    objs = []
    for i, a in enumerate(agents, 1):
        name = "".join(c for c in str(a.get("name") or f"agent{i}") if c.isalnum() or c in "-_")[:24] or f"agent{i}"
        ag = Agent(name, list(a.get("steps") or []), bool(a.get("stop_on_error", True)))
        ag.slot = i - 1
        ag.stage, ag.role = a.get("stage"), a.get("role")
        objs.append(ag)
    task = Task(tid, title, objs, folder)
    task.show_windows = show_windows
    _tasks[tid] = task
    task.save_status()
    audit("run_agents", task=tid, title=title, agents=len(objs), steps=sum(len(a.steps) for a in objs))
    limit = asyncio.Semaphore(max(1, min(MAX_PARALLEL, max_parallel)))
    if show_windows != "off" and _win["arrange"]:
        try:
            all_steps = [s for a in objs for s in a.steps]
            await asyncio.to_thread(_win["arrange"], all_steps, show_windows)
            if _win["hwnd_of"]:
                for st in all_steps:
                    h = await asyncio.to_thread(_win["hwnd_of"], st)
                    if h:
                        task.windows.add(h)
        except Exception as e:  # noqa: BLE001 - showing windows is a nicety, never a blocker
            audit("arrange_error", error=str(e))

    async def heartbeat():
        while True:
            busy = [a.name for a in objs if a.state in ("running", "waiting")]
            if _cur["beat"] and busy:
                await asyncio.to_thread(_cur["beat"], busy)
            await asyncio.sleep(2)

    async def runner():
        beat = asyncio.create_task(heartbeat())
        try:
            await asyncio.gather(*(_run_agent(task, a, limit) for a in objs))
        finally:
            beat.cancel()
        (folder / "REPORT.md").write_text(report(tid, full=True), encoding="utf-8")
        task.save_status()

    for ag in objs:   # every agent shows up at once, even those that must wait for a free slot
        await asyncio.to_thread(_show, ag, ag.slot, {}, "waiting for a free slot", "waiting")
    task.handle = asyncio.create_task(runner())
    if show_panel:   # open the panel without holding up the agents
        asyncio.get_running_loop().run_in_executor(
            None, overlay_fn, "mission", {"status_file": str(STATUS_DIR / f"{tid}.json"), "seconds": 3600})
    return tid


def _resource(step: dict) -> str | None:
    """What a step occupies. Steps on the same thing must run in order; different things in parallel."""
    args = step.get("args") or step.get("arguments") or {}
    if step.get("app"):
        return step["app"].lower()
    if step.get("tool") in UI_TOOLS:
        return "screen"                      # uses the one foreground window / real keyboard
    if args.get("window_title"):
        return str(args["window_title"]).split(" - ")[0].lower()[:24]
    return None                              # independent: gets its own agent


def plan(steps: list[dict]) -> list[dict]:
    """Split a flat to-do list into agents: one per app/window/screen, independent jobs on their own.
    Wires `after` dependencies (step numbers 1..n or step `id`s) and rejects ones that can never run."""
    if not steps:
        raise Refused("Give at least one step.")
    ids: dict = {}
    for i, st in enumerate(steps, 1):
        st["_id"] = i
        st["_event"] = asyncio.Event()
        ids[i] = st
        if st.get("id") is not None:
            ids[str(st["id"])] = st
    # Stages: every step of stage N waits for all steps of earlier stages (makers -> editors -> finishers).
    staged = [st for st in steps if st.get("stage") is not None]
    for st in staged:
        try:
            s = int(st["stage"])
        except (TypeError, ValueError):
            raise Refused(f"Step {st['_id']}: stage must be a number (1, 2, 3...).")
        earlier = [o["_id"] for o in staged if o is not st and int(o["stage"]) < s]
        deps = st.get("after") or []
        st["after"] = (deps if isinstance(deps, list) else [deps]) + earlier
    lanes: dict[str, list[dict]] = {}
    for i, st in enumerate(steps, 1):
        key = _resource(st) or (st.get("agent") or f"{st.get('tool', 'job')}-{i}")
        if st.get("agent"):
            key = st["agent"]
        lanes.setdefault(str(key), []).append(st)
        deps = st.get("after") or []
        deps = deps if isinstance(deps, list) else [deps]
        st["_after"] = []
        for d in deps:
            target = ids.get(d) or ids.get(str(d))
            if target is None:
                raise Refused(f"Step {i} says after {d!r}, but there is no such step.")
            st["_after"].append(target)
    for key in lanes:   # inside one agent, earlier stages first (stable for unstaged steps)
        lanes[key].sort(key=lambda s: int(s["stage"]) if s.get("stage") is not None else 0)
    # a cycle (lane order + after links) would wait forever
    nxt: dict[int, list[int]] = {st["_id"]: [] for st in steps}
    for lane in lanes.values():
        for a, b in zip(lane, lane[1:]):
            nxt[a["_id"]].append(b["_id"])
    for st in steps:
        for d in st["_after"]:
            nxt[d["_id"]].append(st["_id"])
    state: dict[int, int] = {}

    def visit(n: int) -> None:
        state[n] = 1
        for m in nxt[n]:
            if state.get(m) == 1:
                raise Refused(f"Steps {n} and {m} wait for each other (a loop). Reorder them or drop an 'after'.")
            if not state.get(m):
                visit(m)
        state[n] = 2

    for n in nxt:
        if not state.get(n):
            visit(n)
    names, agents = {}, []
    for key, lane in lanes.items():
        base = "".join(c for c in key if c.isalnum() or c in "-_")[:20] or "agent"
        names[base] = names.get(base, 0) + 1
        stages = [int(s["stage"]) for s in lane if s.get("stage") is not None]
        roles = [s.get("role") for s in lane if s.get("role")]
        agents.append({"name": base if names[base] == 1 else f"{base}{names[base]}", "steps": lane,
                       "stop_on_error": False, "stage": min(stages) if stages else None,
                       "role": roles[0] if roles else None})
    return agents


def timing(t: Task) -> str:
    starts = [a.started for a in t.agents if a.started]
    ends = [a.ended for a in t.agents if a.ended]
    if not starts or not ends:
        return ""
    wall = max(ends) - min(starts)
    serial = sum(e.get("seconds", 0) for a in t.agents for e in a.log)
    if wall <= 0 or serial <= 0:
        return ""
    saved = max(0.0, 1 - wall / serial)
    return (f"Time: {wall:.1f} s with {len(t.agents)} agent(s) in parallel; one after another it would take "
            f"about {serial:.1f} s -> {saved:.0%} faster.")


def _get(tid: str) -> Task:
    if tid not in _tasks:
        known = ", ".join(_tasks) or "none"
        raise Refused(f"No task '{tid}'. Known tasks: {known}")
    return _tasks[tid]


def status(tid: str | None) -> str:
    tasks = [_get(tid)] if tid else list(_tasks.values())[-5:]
    if not tasks:
        return "No tasks yet."
    out = []
    for t in tasks:
        j = t.to_json()
        out.append(f"{t.id} '{t.title}': {j['state'].upper()}  (results: {t.folder})")
        for a in j["agents"]:
            out.append(f"  - {a['name']}: {a['state']} step {a['step']}/{a['steps']} ({a['seconds']} s) {a['last']}")
    return "\n".join(out)


def report(tid: str, full: bool = False, agent: str | None = None) -> str:
    t = _get(tid)
    lines = [f"# {t.title}", f"Task {t.id}: {t.state.upper()}", f"Results folder: {t.folder}"]
    tm = timing(t) if t.state != "running" else ""
    if tm:
        lines.append(tm)
    lines.append("")
    for a in t.agents:
        if agent and a.name != agent:
            continue
        dur = round((a.ended or time.time()) - a.started, 1) if a.started else 0
        lines.append(f"## Agent {a.name}: {a.state} ({len(a.log)}/{len(a.steps)} steps, {dur} s)")
        for e in a.log:
            mark = "OK " if e["ok"] else "ERR"
            summ = e["summary"] if full else e["summary"][:160]
            lines.append(f"- [{mark}] step {e['step']} {e['tool']} ({e.get('seconds', 0)} s): {summ}")
            for f in e.get("files", []):
                lines.append(f"    file: {f}")
        lines.append("")
    return "\n".join(lines)


async def wait(tid: str, timeout: float) -> str:
    t = _get(tid)
    if t.handle:
        try:
            await asyncio.wait_for(asyncio.shield(t.handle), timeout)
        except asyncio.TimeoutError:
            return status(tid) + f"\n(still running after {timeout:.0f} s; call task_wait again or task_status)"
    return report(tid)


def cancel(tid: str) -> str:
    t = _get(tid)
    if t.handle and not t.handle.done():
        t.handle.cancel()
        for a in t.agents:
            if a.state in ("waiting", "running"):
                a.state = "cancelled"
        t.save_status()
        audit("cancel_task", task=tid)
        return f"Cancelled {tid}."
    return f"{tid} already finished ({t.state})."
