"""Connect DeskPilot to the AI apps on this PC (and install the skill). Run by the user:
    deskpilot.exe --setup [--dry-run] [--uninstall] [--only "Claude Desktop,VS Code"]
Every settings file is backed up as <file>.deskpilot.bak before it is changed.
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import shutil
import subprocess
import sys


def exe_path() -> str:
    return str(pathlib.Path(sys.executable).with_name("deskpilot.exe"))


def _backup(p: pathlib.Path) -> None:
    if p.exists():
        shutil.copy2(p, p.with_name(p.name + ".deskpilot.bak"))


def json_connect(path: pathlib.Path, root_key: str, entry: dict, remove: bool = False) -> str:
    data = {}
    if path.exists() and path.read_text(encoding="utf-8-sig").strip():
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    servers = data.setdefault(root_key, {})
    if remove:
        if "deskpilot" not in servers:
            return "not connected"
        servers.pop("deskpilot")
    else:
        if servers.get("deskpilot") == entry:
            return "already connected"
        servers["deskpilot"] = entry
    _backup(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return "disconnected" if remove else "connected"


def toml_connect(path: pathlib.Path, exe: str, remove: bool = False) -> str:
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    new = re.sub(r"(?ms)^\[mcp_servers\.deskpilot\].*?(?=^\[|\Z)", "", text).rstrip()
    if not remove:
        new += ("\n\n" if new else "") + f"[mcp_servers.deskpilot]\ncommand = '{exe}'\nargs = []\n"
    if new.strip() == text.strip():
        return "unchanged"
    _backup(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(new + ("\n" if not new.endswith("\n") else ""), encoding="utf-8")
    return "disconnected" if remove else "connected"


def install_skill(dest: pathlib.Path, remove: bool = False) -> str:
    src = pathlib.Path(__file__).with_name("SKILL.md")
    if remove:
        if dest.exists():
            shutil.rmtree(dest)
            return "removed"
        return "not installed"
    dest.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dest / "SKILL.md")
    return "installed"


def find_claude_cli(local: pathlib.Path) -> str | None:
    found = shutil.which("claude")
    if found:
        return found
    base = local / "Claude-Data"
    if base.exists():
        hits = sorted(base.rglob("claude.exe"), key=lambda p: p.stat().st_mtime, reverse=True)
        return str(hits[0]) if hits else None
    return None


def targets(home: pathlib.Path, appdata: pathlib.Path, local: pathlib.Path, exe: str) -> list[dict]:
    """AI apps found on this PC and how to connect each."""
    std = {"command": exe, "args": []}
    cands = [
        ("Claude Desktop", [appdata / "Claude/claude_desktop_config.json",
                            *local.glob("Packages/Claude_*/LocalCache/Roaming/Claude/claude_desktop_config.json")],
         appdata / "Claude", "mcpServers", std),
        ("Cursor", [home / ".cursor/mcp.json"], home / ".cursor", "mcpServers", std),
        ("VS Code", [appdata / "Code/User/mcp.json"], appdata / "Code/User", "servers", {"type": "stdio", **std}),
        ("Windsurf", [home / ".codeium/windsurf/mcp_config.json"], home / ".codeium/windsurf", "mcpServers", std),
        ("LM Studio", [home / ".lmstudio/mcp.json"], home / ".lmstudio", "mcpServers", std),
        ("Gemini CLI", [home / ".gemini/settings.json"], home / ".gemini", "mcpServers", std),
    ]
    out = []
    for name, paths, app_dir, key, entry in cands:
        files = [p for p in paths if p.exists()] or ([paths[0]] if app_dir.exists() else [])
        for f in files:
            out.append({"name": name, "kind": "json", "path": f, "key": key, "entry": entry})
    if (home / ".codex").exists():
        out.append({"name": "Codex", "kind": "toml", "path": home / ".codex/config.toml"})
    cli = find_claude_cli(local)
    if cli:
        out.append({"name": "Claude Code", "kind": "claude-cli", "cli": cli})
    out.append({"name": "DeskPilot skill (Claude Code)", "kind": "skill", "path": home / ".claude/skills/deskpilot"})
    return out


def apply(t: dict, exe: str, remove: bool) -> str:
    if t["kind"] == "json":
        return json_connect(t["path"], t["key"], t["entry"], remove)
    if t["kind"] == "toml":
        return toml_connect(t["path"], exe, remove)
    if t["kind"] == "skill":
        return install_skill(t["path"], remove)
    if t["kind"] == "claude-cli":
        subprocess.run([t["cli"], "mcp", "remove", "--scope", "user", "deskpilot"], capture_output=True, timeout=60, stdin=subprocess.DEVNULL)
        if remove:
            return "disconnected"
        r = subprocess.run([t["cli"], "mcp", "add", "--scope", "user", "deskpilot", "--", exe],
                           capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL)
        return "connected" if r.returncode == 0 else f"failed: {(r.stderr or r.stdout).strip()[:200]}"
    return "?"


def engines(dry: bool) -> None:
    """Install the helper programs DeskPilot's media/file tools use, if they are missing (winget)."""
    from . import media
    wanted = [
        ("FFmpeg (video)", lambda: media.engine("ffmpeg", "ffmpeg/bin/ffmpeg.exe"), "Gyan.FFmpeg"),
        ("Ghostscript (PDF)", lambda: media.engine("gswin64c", "ghostscript/gswin64c.exe"), "ArtifexSoftware.GhostScript"),
        ("Pandoc (documents)", lambda: media.engine("pandoc", "pandoc/pandoc.exe"), "JohnMacFarlane.Pandoc"),
        ("7-Zip (archives)", lambda: shutil.which("7z") or (os.path.exists(r"C:\Program Files\7-Zip\7z.exe") or None), "7zip.7zip"),
        ("ripgrep (search)", lambda: shutil.which("rg"), "BurntSushi.ripgrep.MSVC"),
    ]
    winget = shutil.which("winget")
    for label, present, wid in wanted:
        if present():
            print(f"  {label}: already installed")
        elif dry:
            print(f"  would install {label} (winget {wid})")
        elif not winget:
            print(f"  {label}: missing, and winget is not available. Install it by hand: {wid}")
        else:
            r = subprocess.run([winget, "install", "--id", wid, "-e", "--source", "winget", "--silent",
                                "--accept-package-agreements", "--accept-source-agreements"],
                               capture_output=True, text=True, timeout=1800, stdin=subprocess.DEVNULL)
            print(f"  {label}: {'installed' if r.returncode == 0 else 'FAILED ' + (r.stdout or r.stderr)[-200:]}")
    whisper = media.engine("whisper-cli", "whisper/whisper-cli.exe")
    print("  Speech-to-text (Whisper): " + ("already installed" if whisper else
          "not installed - open the free Filee app once and transcribe any audio; it downloads Whisper"))


def main(argv: list[str]) -> int:
    dry, remove = "--dry-run" in argv, "--uninstall" in argv
    if "--engines" in argv and not remove:
        print("Engines:")
        engines(dry)
        print("AI apps:")
    only = []
    if "--only" in argv:
        only = [s.strip().lower() for s in argv[argv.index("--only") + 1].split(",")]
    home = pathlib.Path.home()
    appdata = pathlib.Path(os.environ.get("APPDATA", home / "AppData/Roaming"))
    local = pathlib.Path(os.environ.get("LOCALAPPDATA", home / "AppData/Local"))
    exe = exe_path()
    found = [t for t in targets(home, appdata, local, exe)
             if not only or any(o in t["name"].lower() for o in only)]
    if not found:
        print(f"No supported AI apps found. Add DeskPilot by hand: command = {exe}")
        return 0
    for t in found:
        where = t.get("path") or t.get("cli")
        if dry:
            print(f"  would {'disconnect' if remove else 'connect'}: {t['name']}  ({where})")
            continue
        try:
            print(f"  {t['name']}: {apply(t, exe, remove)}  ({where})")
        except Exception as e:  # noqa: BLE001
            print(f"  {t['name']}: FAILED {type(e).__name__}: {e}")
    print("\nDry run: nothing was changed." if dry else
          "\nDone. Restart your AI apps; then ask them to run deskpilot_doctor.")
    return 0
