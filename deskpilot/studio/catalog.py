"""Every editing tool the Studio knows: what job it does, how to find it on this PC, which files it
opens, how agents drive it, and where to get it officially. Clean room: we only launch these apps and
hand them files - nothing of theirs is copied or embedded."""
from __future__ import annotations

import glob
import os
import pathlib
from dataclasses import dataclass, field

PF = os.environ.get("ProgramFiles", r"C:\Program Files")
PF86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
LOCAL = os.environ.get("LOCALAPPDATA", "")

JOBS = [  # (id, label) in dock order
    ("photo", "Photo"), ("develop", "Photo develop"), ("vector", "Illustration"), ("layout", "Poster & layout"),
    ("ui", "Screen design"), ("video", "Video"), ("motion", "Motion & VFX"), ("animation", "2D animation"),
    ("audio", "Audio"), ("pdf", "PDF"), ("docs", "Word docs"), ("sheets", "Spreadsheets"), ("slides", "Slides"),
    ("cad", "CAD & 3D"), ("inspect", "Inspect software"),
]

IMG = ["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"]
VID = ["mp4", "mov", "mkv", "webm", "avi", "m4v"]
AUD = ["wav", "mp3", "flac", "ogg", "m4a", "aac"]


@dataclass
class Tool:
    id: str
    name: str
    vendor: str
    jobs: list[str]
    exe: list[str]                         # glob patterns, first match wins
    opens: list[str] = field(default_factory=list)
    drive: str = "ui"                      # "mcp" = exact AI control (Pilot apps); "ui" = DeskPilot clicks/typing
    craft: str | None = None               # DeskPilot craft app id for MCP control
    url: str = ""                          # official page
    appid: str | None = None               # Microsoft Store app (launch via shell:AppsFolder)
    note: str = ""

    def path(self) -> str | None:
        for pat in self.exe:
            hits = sorted(glob.glob(pat), reverse=True)    # newest version folder first
            if hits:
                return hits[0]
        return None

    def installed(self) -> bool:
        if self.appid:
            return _store_installed(self.appid)
        return self.path() is not None

    def to_json(self) -> dict:
        return {"id": self.id, "name": self.name, "vendor": self.vendor, "jobs": self.jobs,
                "installed": self.installed(), "path": self.path(), "opens": self.opens, "drive": self.drive,
                "url": self.url, "note": self.note}


def _store_installed(appid: str) -> bool:
    family = appid.split("!")[0]
    base = pathlib.Path(LOCAL) / "Packages"
    return any(base.glob(family + "*")) if base.exists() else False


def _pilot(name: str, jobs, opens) -> Tool:
    """One of our Pilot apps, from the Pilot engines folder (see craft.pilot_engines_dir)."""
    from ..craft import pilot_engines_dir
    low = name.lower()
    return Tool(id=low, name=name, vendor="DeskPilot", jobs=jobs, opens=opens, drive="mcp", craft=low,
                exe=[str(pilot_engines_dir() / low / f"{low}.exe")], note="Full AI control through its own tools")


CATALOG: list[Tool] = [
    # ---- Editing Studio
    _pilot("PilotPhoto", ["photo"], IMG + ["psd"]),
    _pilot("PilotLight", ["develop"], IMG + ["dng", "cr2", "cr3", "nef", "arw", "raf"]),
    _pilot("PilotVector", ["vector"], ["svg", "ai", "eps", "pdf"] + IMG),
    _pilot("PilotDesign", ["layout"], ["idml", "pdf"] + IMG),
    _pilot("PilotFrame", ["ui"], ["fig", "svg"] + IMG),
    _pilot("PilotFilm", ["video"], VID + IMG + AUD),
    _pilot("PilotFX", ["motion"], VID + IMG + ["svg"]),
    _pilot("PilotAnimate", ["animation"], IMG),
    _pilot("PilotSound", ["audio"], AUD),
    _pilot("PilotCAD", ["cad"], ["dxf", "dwg"]),
    _pilot("PilotTexture", ["cad"], ["obj", "fbx", "glb"]),
    _pilot("PilotMaterial", ["cad"], []),
    Tool("studio3d", "Studio 3D", "DeskPilot", ["cad"],
         [os.path.join(LOCAL, "Programs", "Studio3D", "Studio3D.exe")], ["blend", "obj", "fbx", "glb", "gltf", "stl"],
         note="3D modelling and rendering"),
    # ---- Writing Studio
    _pilot("PilotPDF", ["pdf"], ["pdf"] + IMG),
    _pilot("PilotWord", ["docs"], ["docx", "doc", "odt", "rtf", "md", "txt", "html"]),
    _pilot("PilotGrid", ["sheets"], ["xlsx", "xls", "csv", "ods"]),
    _pilot("PilotDeck", ["slides"], ["pptx", "odp"]),
    # ---- Desk Agents
    _pilot("PilotInspect", ["inspect"], ["exe", "dll", "apk", "wasm"]),
    # ---- Adobe (opened side by side when installed)
    Tool("photoshop", "Photoshop", "Adobe", ["photo"], [fr"{PF}\Adobe\Adobe Photoshop*\Photoshop.exe"],
         IMG + ["psd", "psb"]),
    Tool("lightroom", "Lightroom Classic", "Adobe", ["develop"], [fr"{PF}\Adobe\Adobe Lightroom Classic\Lightroom.exe"],
         IMG + ["dng", "cr2", "nef", "arw"]),
    Tool("illustrator", "Illustrator", "Adobe", ["vector"],
         [fr"{PF}\Adobe\Adobe Illustrator*\Support Files\Contents\Windows\Illustrator.exe"],
         ["ai", "svg", "eps", "pdf"]),
    Tool("indesign", "InDesign", "Adobe", ["layout"], [fr"{PF}\Adobe\Adobe InDesign*\InDesign.exe"],
         ["indd", "idml"]),
    Tool("premiere", "Premiere Pro", "Adobe", ["video"], [fr"{PF}\Adobe\Adobe Premiere Pro*\Adobe Premiere Pro.exe"],
         VID + ["prproj"]),
    Tool("aftereffects", "After Effects", "Adobe", ["motion"],
         [fr"{PF}\Adobe\Adobe After Effects*\Support Files\AfterFX.exe"], VID + IMG + ["aep"]),
    Tool("audition", "Audition", "Adobe", ["audio"], [fr"{PF}\Adobe\Adobe Audition*\Adobe Audition.exe"], AUD),
    Tool("acrobat", "Acrobat", "Adobe", ["pdf"],
         [fr"{PF}\Adobe\Acrobat DC\Acrobat\Acrobat.exe", fr"{PF86}\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe"],
         ["pdf"]),
    # ---- Affinity (one app with Photo / Designer / Publisher personas; older v2 = three apps)
    Tool("affinity", "Affinity", "Affinity", ["photo", "vector", "layout"],
         [fr"{PF}\Affinity\Affinity\Affinity.exe", fr"{PF}\Affinity\*\Affinity.exe"],
         IMG + ["afphoto", "afdesign", "afpub", "psd", "svg", "pdf", "idml"],
         note="Free app (Photo, Designer and Publisher in one)"),
    Tool("affinity-photo", "Affinity Photo 2", "Affinity", ["photo"], [fr"{PF}\Affinity\Photo 2\Photo.exe"],
         IMG + ["afphoto", "psd"]),
    Tool("affinity-designer", "Affinity Designer 2", "Affinity", ["vector"], [fr"{PF}\Affinity\Designer 2\Designer.exe"],
         ["afdesign", "svg", "pdf", "eps"]),
    Tool("affinity-publisher", "Affinity Publisher 2", "Affinity", ["layout"], [fr"{PF}\Affinity\Publisher 2\Publisher.exe"],
         ["afpub", "idml", "pdf"]),
    # ---- Blackmagic Design
    Tool("resolve", "DaVinci Resolve", "Blackmagic", ["video", "motion", "audio"],
         [fr"{PF}\Blackmagic Design\DaVinci Resolve\Resolve.exe"], VID + IMG + AUD + ["drp"],
         note="Free version; Cut, Edit, Fusion, Color, Fairlight pages. Needs ~16 GB RAM"),
    Tool("fusion", "Fusion Studio", "Blackmagic", ["motion"], [fr"{PF}\Blackmagic Design\Fusion*\Fusion.exe"],
         VID + IMG + ["comp"]),
    # ---- Windows / Microsoft
    Tool("paint", "Paint", "Microsoft", ["photo"], [], IMG, appid="Microsoft.Paint_8wekyb3d8bbwe!App"),
    Tool("photos", "Photos", "Microsoft", ["photo", "video"], [], IMG + VID,
         appid="Microsoft.Windows.Photos_8wekyb3d8bbwe!App"),
    Tool("clipchamp", "Clipchamp", "Microsoft", ["video"], [], VID + IMG + AUD,
         appid="Clipchamp.Clipchamp_yxz26nhyzhsrt!App"),
    Tool("word", "Word", "Microsoft", ["docs"], [fr"{PF}\Microsoft Office\root\Office16\WINWORD.EXE"],
         ["docx", "doc", "rtf", "odt"]),
    Tool("excel", "Excel", "Microsoft", ["sheets"], [fr"{PF}\Microsoft Office\root\Office16\EXCEL.EXE"],
         ["xlsx", "xls", "csv"]),
    Tool("powerpoint", "PowerPoint", "Microsoft", ["slides"], [fr"{PF}\Microsoft Office\root\Office16\POWERPNT.EXE"],
         ["pptx", "ppt"]),
]
BY_ID = {t.id: t for t in CATALOG}


def find(name: str) -> Tool | None:
    n = name.lower().strip()
    if n in BY_ID:
        return BY_ID[n]
    for t in CATALOG:
        if n == t.name.lower() or n in t.name.lower():
            return t
    return None


def for_file(path: str) -> list[Tool]:
    """Tools that can open this file: installed first, AI-drivable (Pilot apps) first among those."""
    ext = pathlib.Path(path).suffix.lower().lstrip(".")
    hits = [t for t in CATALOG if ext in t.opens]
    return sorted(hits, key=lambda t: (not t.installed(), t.drive != "mcp", t.name))
