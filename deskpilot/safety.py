"""Safety rails: pause switch, audit log, blocked commands, off-limits windows and folders."""
from __future__ import annotations

import datetime
import json
import os
import pathlib
import re

# In the user profile root, NOT AppData: packaged apps (like the Claude desktop app) get a private
# copy of AppData, which would split the pause switch so it only worked for some apps.
DATA = pathlib.Path(os.environ.get("USERPROFILE", str(pathlib.Path.home()))) / ".deskpilot"
DATA.mkdir(parents=True, exist_ok=True)
PAUSE_FLAG = DATA / "PAUSED"
AUDIT_LOG = DATA / "audit.log"


import contextvars
import threading

# Which agent is acting right now ("AI" when the AI calls a tool directly). Copied into worker threads.
CURRENT_AGENT: contextvars.ContextVar[str] = contextvars.ContextVar("deskpilot_agent", default="AI")


class UITurn:
    """There is one real mouse and keyboard. Whoever uses them takes the turn; the same agent may
    take it again while it holds it (e.g. focus a window, then type). Others wait."""

    def __init__(self):
        self._cv = threading.Condition()
        self.owner: str | None = None
        self._depth = 0

    def acquire(self, who: str) -> None:
        with self._cv:
            while self.owner not in (None, who):
                self._cv.wait()
            self.owner = who
            self._depth += 1

    def release(self, who: str) -> None:
        with self._cv:
            if self.owner == who:
                self._depth -= 1
                if self._depth <= 0:
                    self.owner, self._depth = None, 0
                    self._cv.notify_all()

    def __enter__(self):
        self.acquire(CURRENT_AGENT.get())
        return self

    def __exit__(self, *exc):
        self.release(CURRENT_AGENT.get())


UI_TURN = UITurn()


class Refused(RuntimeError):
    """Raised when a safety rule stops an action. The message is shown to the AI."""


def audit(action: str, /, **details) -> None:
    """Append one line per action to %LOCALAPPDATA%\\DeskPilot\\audit.log."""
    clean = {}
    for k, v in details.items():
        s = v if isinstance(v, (int, float, bool)) or v is None else str(v)
        if isinstance(s, str) and len(s) > 300:
            s = s[:300] + "..."
        clean[k] = s
    line = {"time": datetime.datetime.now().isoformat(timespec="seconds"), "action": action, **clean}
    try:
        if AUDIT_LOG.exists() and AUDIT_LOG.stat().st_size > 5_000_000:
            AUDIT_LOG.replace(AUDIT_LOG.with_suffix(".old.log"))
        with AUDIT_LOG.open("a", encoding="utf-8") as f:
            f.write(json.dumps(line, ensure_ascii=False) + "\n")
    except OSError:
        pass


def is_paused() -> bool:
    return PAUSE_FLAG.exists()


def require_not_paused() -> None:
    if is_paused():
        raise Refused(
            "The user has paused DeskPilot (Start menu > DeskPilot > Resume to turn it back on). "
            "Do not try to control the PC; tell the user it is paused."
        )


# Windows where typing/clicking is never allowed: passwords, security, elevation prompts.
_OFF_LIMITS_WINDOWS = re.compile(
    r"(password|1password|bitwarden|keepass|lastpass|dashlane|windows security|"
    r"user account control|credential|windows hello|bitlocker|authenticator)",
    re.IGNORECASE,
)


def require_window_allowed(title: str | None) -> None:
    if title and _OFF_LIMITS_WINDOWS.search(title):
        raise Refused(
            f"'{title}' is a password, security or sign-in window. DeskPilot never types or clicks "
            "there. Ask the user to do this step themselves."
        )


# Commands that can wreck the PC, weaken its security or erase history.
_BLOCKED_COMMANDS = [
    (r"\bformat(\.com)?\s+[a-z]:", "formatting a drive"),
    (r"\bdiskpart\b", "disk partitioning"),
    (r"\bbcdedit\b", "changing boot settings"),
    (r"vssadmin\s+(delete|resize)", "deleting restore points"),
    (r"Set-MpPreference[^\n]*-Disable", "turning off antivirus"),
    (r"Add-MpPreference[^\n]*-Exclusion", "adding antivirus exclusions"),
    (r"\bcipher(\.exe)?\s+/w", "wiping free space"),
    (r"(Clear-EventLog|wevtutil(\.exe)?\s+cl)", "erasing event logs"),
    (r"\bnet(\.exe)?\s+(user|localgroup)\b[^\n]*/add", "creating user accounts"),
    (r"\breg(\.exe)?\s+delete\s+HK(LM|EY_LOCAL_MACHINE)", "deleting system registry keys"),
    (r"(Stop-Computer|Restart-Computer|\bshutdown(\.exe)?\s)", "shutting down or restarting"),
    (r"(Remove-Item|\bdel\b|\berase\b|\brd\b|\brmdir\b)[^\n]*[A-Za-z]:\\(Windows|Program Files|ProgramData)\b",
     "deleting system folders"),
    (r"(Set-Service|sc(\.exe)?\s+config)[^\n]*(WinDefend|wuauserv|mpssvc|wscsvc)", "changing security services"),
    (r"Set-ExecutionPolicy\s+(Unrestricted|Bypass)[^\n]*-Scope\s+LocalMachine", "weakening script policy"),
]


def require_command_allowed(command: str) -> None:
    for pattern, why in _BLOCKED_COMMANDS:
        if re.search(pattern, command, re.IGNORECASE):
            raise Refused(f"Blocked: this command looks like {why}. Ask the user to do it themselves if they really want it.")


_PROTECTED_DIRS = [
    pathlib.Path(os.environ.get("SystemRoot", r"C:\Windows")),
    pathlib.Path(os.environ.get("ProgramFiles", r"C:\Program Files")),
    pathlib.Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")),
    pathlib.Path(os.environ.get("ProgramData", r"C:\ProgramData")),
]


def require_path_writable(path: pathlib.Path) -> None:
    p = path.resolve()
    for d in _PROTECTED_DIRS:
        try:
            p.relative_to(d.resolve())
        except ValueError:
            continue
        raise Refused(f"DeskPilot does not write inside {d}. Pick a folder in your user profile or on D:.")
