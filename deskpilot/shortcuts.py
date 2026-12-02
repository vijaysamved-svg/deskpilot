"""Keyboard shortcuts the AI can teach the user."""
from __future__ import annotations

SHORTCUTS: dict[str, list[tuple[str, str]]] = {
    "windows": [
        ("Win", "Open Start / search"), ("Win+E", "Open File Explorer"), ("Win+D", "Show desktop"),
        ("Alt+Tab", "Switch between windows"), ("Win+Tab", "See all windows and desktops"),
        ("Win+Left/Right", "Snap window to half the screen"), ("Win+Up", "Maximize window"),
        ("Win+Shift+S", "Screenshot part of the screen"), ("Win+V", "Clipboard history"),
        ("Win+.", "Emoji picker"), ("Win+L", "Lock the PC"), ("Win+I", "Settings"),
        ("Win+X", "Power user menu"), ("Ctrl+Shift+Esc", "Task Manager"), ("Win+Ctrl+D", "New virtual desktop"),
        ("Win+H", "Voice typing"), ("Win+Alt+R", "Record screen (Game Bar)"), ("Alt+F4", "Close the window"),
    ],
    "text": [
        ("Ctrl+C / Ctrl+X / Ctrl+V", "Copy / cut / paste"), ("Ctrl+Z / Ctrl+Y", "Undo / redo"),
        ("Ctrl+A", "Select all"), ("Ctrl+F", "Find"), ("Ctrl+H", "Find and replace"), ("Ctrl+S", "Save"),
        ("Ctrl+P", "Print"), ("Ctrl+Left/Right", "Jump a word"), ("Shift+Arrows", "Select text"),
        ("Home / End", "Start / end of line"), ("Ctrl+Backspace", "Delete previous word"),
    ],
    "explorer": [
        ("Win+E", "Open"), ("Ctrl+N", "New window"), ("Ctrl+Shift+N", "New folder"), ("F2", "Rename"),
        ("Alt+Up", "Up one folder"), ("Alt+Left", "Back"), ("Ctrl+L", "Type a path"), ("Alt+Enter", "Properties"),
        ("Shift+Delete", "Delete permanently (no Recycle Bin)"), ("Ctrl+T", "New tab"), ("Space (with PowerToys)", "Preview file (Peek)"),
    ],
    "chrome": [
        ("Ctrl+T", "New tab"), ("Ctrl+W", "Close tab"), ("Ctrl+Shift+T", "Reopen closed tab"), ("Ctrl+L", "Go to address bar"),
        ("Ctrl+Tab", "Next tab"), ("Ctrl+1..8", "Jump to tab"), ("Ctrl+D", "Bookmark"), ("Ctrl+H", "History"),
        ("Ctrl+J", "Downloads"), ("Ctrl+Shift+N", "Incognito window"), ("Ctrl+F", "Find on page"),
        ("Ctrl+Plus/Minus/0", "Zoom in/out/reset"), ("F5 / Ctrl+F5", "Reload / hard reload"), ("Ctrl+Shift+Delete", "Clear browsing data"),
    ],
    "office": [
        ("Ctrl+N", "New document"), ("Ctrl+O", "Open"), ("Ctrl+S", "Save"), ("F12", "Save as"), ("Ctrl+B/I/U", "Bold/italic/underline"),
        ("Ctrl+K", "Insert link"), ("Alt (then letters)", "Use the ribbon with the keyboard"), ("Ctrl+F1", "Show/hide ribbon"),
    ],
    "word": [
        ("Ctrl+E / L / R / J", "Center / left / right / justify"), ("Ctrl+Enter", "Page break"), ("Ctrl+Shift+>/<", "Bigger/smaller font"),
        ("F7", "Spelling check"), ("Ctrl+Alt+1..3", "Heading 1-3"), ("Ctrl+Space", "Clear character formatting"),
    ],
    "excel": [
        ("Ctrl+Arrows", "Jump to edge of data"), ("Ctrl+Shift+Arrows", "Select to edge"), ("F2", "Edit cell"),
        ("Ctrl+;", "Insert today's date"), ("Alt+=", "AutoSum"), ("Ctrl+T", "Make a table"), ("Ctrl+Shift+L", "Filters on/off"),
        ("Ctrl+1", "Format cells"), ("F4", "Lock reference ($A$1)"), ("Ctrl+D / Ctrl+R", "Fill down / right"),
        ("Ctrl+Page Up/Down", "Switch sheet"), ("Alt+Enter", "New line in a cell"),
    ],
    "vscode": [
        ("Ctrl+P", "Open file by name"), ("Ctrl+Shift+P", "Command palette"), ("Ctrl+`", "Terminal"), ("Ctrl+B", "Toggle sidebar"),
        ("Ctrl+/", "Comment line"), ("Alt+Up/Down", "Move line"), ("Ctrl+D", "Select next match"), ("F12", "Go to definition"),
        ("Ctrl+Shift+F", "Search all files"), ("Shift+Alt+F", "Format document"), ("Ctrl+\\", "Split editor"),
    ],
    "powertoys": [
        ("Alt+Space", "PowerToys Run / Command Palette: launch apps, calculate, search files"), ("Win+Shift+C", "Color picker"),
        ("Win+Shift+T", "Text extractor (copy text from anything on screen)"), ("Win+Shift+`", "FancyZones layout editor"),
        ("Win+Ctrl+T", "Keep window always on top"), ("Win+Shift+M", "Screen ruler"), ("Ctrl+Space (Explorer)", "Peek file preview"),
        ("Win+Ctrl+V", "Advanced paste (paste as plain text etc.)"), ("Hold Ctrl twice", "Find my mouse"),
    ],
    "sharex": [
        ("Print Screen", "Capture region"), ("Ctrl+Print Screen", "Capture full screen"), ("Alt+Print Screen", "Capture active window"),
        ("Shift+Print Screen", "Record screen (video)"), ("Ctrl+Shift+Print Screen", "Record screen as GIF"),
        ("Note", "ShareX must be open (it no longer starts with Windows)"),
    ],
    "everything": [
        ("Type any part of a name", "Results appear instantly"), ("ext:pdf", "Only PDFs"), ("size:>100mb", "Big files"),
        ("dm:today", "Changed today"), ("folder: name", "Only folders"), ("Ctrl+Enter", "Open containing folder"),
    ],
    "filee": [
        ("Drag a file onto the window", "Choose the format to convert to"), ("Drop many files", "Batch convert"),
        ("Note", "All conversion happens offline on this PC"),
    ],
}
SHORTCUTS["edge"] = SHORTCUTS["chrome"]
SHORTCUTS["file explorer"] = SHORTCUTS["explorer"]
SHORTCUTS["code"] = SHORTCUTS["vscode"]


def lookup(app: str) -> str:
    key = (app or "windows").strip().lower()
    if key == "list":
        return "Available: " + ", ".join(sorted(SHORTCUTS))
    rows = SHORTCUTS.get(key)
    if rows is None:
        match = [k for k in SHORTCUTS if key in k or k in key]
        if not match:
            return f"No list for '{app}'. Available: " + ", ".join(sorted(SHORTCUTS))
        key, rows = match[0], SHORTCUTS[match[0]]
    return f"{key} shortcuts:\n" + "\n".join(f"  {k:<26} {v}" for k, v in rows)
