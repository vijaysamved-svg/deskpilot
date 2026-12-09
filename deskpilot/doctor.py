"""Self-check: what DeskPilot can do on this PC right now, and how to fix what's missing."""
from __future__ import annotations

import json
import os
import pathlib
import shutil

import psutil

from . import craft, media
from .safety import DATA, PAUSE_FLAG

HOME = pathlib.Path.home()
APPDATA = pathlib.Path(os.environ.get("APPDATA", HOME / "AppData/Roaming"))
LOCAL = pathlib.Path(os.environ.get("LOCALAPPDATA", HOME / "AppData/Local"))

# AI apps DeskPilot can be connected to: config file -> how it lists MCP servers
CLIENTS = {
    "Claude Desktop": [APPDATA / "Claude/claude_desktop_config.json",
                       *LOCAL.glob("Packages/Claude_*/LocalCache/Roaming/Claude/claude_desktop_config.json")],
    "Claude Code": [HOME / ".claude.json"],
    "Cursor": [HOME / ".cursor/mcp.json"],
    "VS Code": [APPDATA / "Code/User/mcp.json"],
    "Windsurf": [HOME / ".codeium/windsurf/mcp_config.json"],
    "LM Studio": [HOME / ".lmstudio/mcp.json"],
    "Gemini CLI": [HOME / ".gemini/settings.json"],
    "Codex": [HOME / ".codex/config.toml"],
}


def _client_state() -> list[str]:
    rows = []
    for name, paths in CLIENTS.items():
        existing = [p for p in paths if p.exists()]
        if not existing:
            continue
        on = any("deskpilot" in p.read_text(encoding="utf-8", errors="ignore").lower() for p in existing)
        rows.append(f"{'OK ' if on else '-- '} {name}: {'connected' if on else 'installed, not connected (run setup)'}")
    skill = HOME / ".claude/skills/deskpilot/SKILL.md"
    rows.append(f"{'OK ' if skill.exists() else '-- '} DeskPilot skill for Claude Code: "
                f"{'installed' if skill.exists() else 'not installed (setup.ps1 installs it)'}")
    return rows


def report() -> str:
    out = ["DeskPilot self-check", ""]
    paused = PAUSE_FLAG.exists()
    out.append(f"{'!! ' if paused else 'OK '} control: {'PAUSED by the user (only they can resume)' if paused else 'active'}")
    locked = any((p.info.get("name") or "").lower() == "logonui.exe" for p in psutil.process_iter(["name"]))
    out.append(f"{'!! ' if locked else 'OK '} screen: {'LOCKED - ask the user to unlock' if locked else 'unlocked'}")
    vm = psutil.virtual_memory()
    out.append(f"{'!! ' if vm.available < 600 * 2**20 else 'OK '} memory: {vm.available / 2**30:.1f} GB free of {vm.total / 2**30:.1f} GB"
               + ("  (low: run fewer apps at once, craft_close when done)" if vm.available < 600 * 2**20 else ""))
    root = craft.write_root()
    free = shutil.disk_usage(root).free / 2**30
    out.append(f"{'!! ' if free < 2 else 'OK '} save folder: {root} ({free:.1f} GB free)")
    out += ["", "Engines (media, files):"]
    checks = [
        ("ffmpeg (video)", media.engine("ffmpeg", "ffmpeg/bin/ffmpeg.exe"), "install the free Filee app and convert one video, or: winget install Gyan.FFmpeg"),
        ("whisper (speech to text)", media.engine("whisper-cli", "whisper/whisper-cli.exe"), "Filee downloads it the first time you transcribe audio"),
        ("ghostscript (PDF)", media.engine("gswin64c", "ghostscript/gswin64c.exe"), "Filee downloads it for PDF work, or: winget install ArtifexSoftware.GhostScript"),
        ("pandoc (documents)", media.engine("pandoc", "pandoc/pandoc.exe"), "winget install JohnMacFarlane.Pandoc"),
        ("7-Zip (archives)", shutil.which("7z") or (r"C:\Program Files\7-Zip\7z.exe" if os.path.exists(r"C:\Program Files\7-Zip\7z.exe") else None), "winget install 7zip.7zip"),
        ("ripgrep (fast search)", shutil.which("rg"), "winget install BurntSushi.ripgrep.MSVC"),
    ]
    for label, path, fix in checks:
        out.append(f"{'OK ' if path else '-- '} {label}" + ("" if path else f"  -> {fix}"))
    out.append("OK  OCR (text in images): Windows built-in")
    apps = craft.discover()
    ours = sorted(craft.pilot_name(a) for a in apps if craft.pilot_name(a) != a)
    other = sorted(a for a in apps if craft.pilot_name(a) == a)
    out += ["", f"Pilot apps: {len(ours)} found in {craft.pilot_engines_dir()}" + (f" ({', '.join(ours)})" if ours else "")]
    if other:
        out += [f"Other installed apps used as a fallback: {', '.join(other)}"]
    out += ["", "Connected AI apps:"] + _client_state()
    out += ["", f"Activity log: {DATA / 'audit.log'}"]
    return "\n".join(out)


def guide(topic: str | None) -> str:
    text = (pathlib.Path(__file__).with_name("SKILL.md")).read_text(encoding="utf-8")
    body = text.split("---", 2)[-1].strip()
    if not topic:
        return body
    sections = {}
    current = "intro"
    for line in body.splitlines():
        if line.startswith("## "):
            current = line[3:].strip().lower()
        sections.setdefault(current, []).append(line)
    t = topic.lower()
    hit = next((k for k in sections if t in k), None)
    if not hit:
        return "Topics: " + ", ".join(k for k in sections if k != "intro")
    return "\n".join(sections[hit])
