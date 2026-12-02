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
    ("cad", "CAD & 3D"),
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
    drive: str = "ui"                      # "mcp" = exact AI control (ArtCraft); "ui" = DeskPilot clicks/typing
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


def _ac(app: str, jobs, opens, url_slug=None) -> Tool:
    low = app.lower()
    return Tool(id=low, name=app, vendor="ArtCraft", jobs=jobs, opens=opens, drive="mcp", craft=low,
                exe=[fr"{PF}\ArtCraft\{app}\{low}.exe", fr"{PF}\{app}\{low}.exe"],
                url="https://getartcraft.com", note="Full AI control through its own tools")


CATALOG: list[Tool] = [
    # ---- ArtCraft (installed here; agents drive them exactly)
    _ac("PhotoCraft", ["photo"], IMG + ["psd", "pcraft"]),
    _ac("LightCraft", ["develop"], IMG + ["dng", "cr2", "cr3", "nef", "arw", "raf"]),
    _ac("VectorCraft", ["vector"], ["svg", "ai", "eps", "pdf"] + IMG),
    _ac("DesignCraft", ["layout"], ["idml", "pdf", "designcraft"] + IMG),
    _ac("FigCraft", ["ui"], ["fig", "figcraft", "svg"] + IMG),
    _ac("FilmCraft", ["video"], VID + IMG + AUD),
    _ac("EffectCraft", ["motion"], VID + IMG + ["svg"]),
    _ac("AniCraft", ["animation"], IMG + ["anicraft"]),
    _ac("SoundCraft", ["audio"], AUD + ["soundcraft"]),
    _ac("PdfCraft", ["pdf"], ["pdf"] + IMG),
    _ac("WordCraft", ["docs"], ["docx", "doc", "odt", "rtf", "md", "txt", "html"]),
    _ac("GridCraft", ["sheets"], ["xlsx", "xls", "csv", "ods"]),
    _ac("DeckCraft", ["slides"], ["pptx", "odp", "deckcraft"]),
    _ac("CADCraft", ["cad"], ["dxf", "dwg"]),
    _ac("SolidCraft", ["cad"], ["step", "stp", "stl", "sc", "obj"]),
    # ---- Adobe (opened side by side when installed)
    Tool("photoshop", "Photoshop", "Adobe", ["photo"], [fr"{PF}\Adobe\Adobe Photoshop*\Photoshop.exe"],
         IMG + ["psd", "psb"], url="https://www.adobe.com/products/photoshop.html"),
    Tool("lightroom", "Lightroom Classic", "Adobe", ["develop"], [fr"{PF}\Adobe\Adobe Lightroom Classic\Lightroom.exe"],
         IMG + ["dng", "cr2", "nef", "arw"], url="https://www.adobe.com/products/photoshop-lightroom-classic.html"),
    Tool("illustrator", "Illustrator", "Adobe", ["vector"],
         [fr"{PF}\Adobe\Adobe Illustrator*\Support Files\Contents\Windows\Illustrator.exe"],
         ["ai", "svg", "eps", "pdf"], url="https://www.adobe.com/products/illustrator.html"),
    Tool("indesign", "InDesign", "Adobe", ["layout"], [fr"{PF}\Adobe\Adobe InDesign*\InDesign.exe"],
         ["indd", "idml"], url="https://www.adobe.com/products/indesign.html"),
    Tool("premiere", "Premiere Pro", "Adobe", ["video"], [fr"{PF}\Adobe\Adobe Premiere Pro*\Adobe Premiere Pro.exe"],
         VID + ["prproj"], url="https://www.adobe.com/products/premiere.html"),
    Tool("aftereffects", "After Effects", "Adobe", ["motion"],
         [fr"{PF}\Adobe\Adobe After Effects*\Support Files\AfterFX.exe"], VID + IMG + ["aep"],
         url="https://www.adobe.com/products/aftereffects.html"),
    Tool("audition", "Audition", "Adobe", ["audio"], [fr"{PF}\Adobe\Adobe Audition*\Adobe Audition.exe"], AUD,
         url="https://www.adobe.com/products/audition.html"),
    Tool("acrobat", "Acrobat", "Adobe", ["pdf"],
         [fr"{PF}\Adobe\Acrobat DC\Acrobat\Acrobat.exe", fr"{PF86}\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe"],
         ["pdf"], url="https://www.adobe.com/acrobat.html"),
    # ---- Affinity (one app with Photo / Designer / Publisher personas; older v2 = three apps)
    Tool("affinity", "Affinity", "Affinity", ["photo", "vector", "layout"],
         [fr"{PF}\Affinity\Affinity\Affinity.exe", fr"{PF}\Affinity\*\Affinity.exe"],
         IMG + ["afphoto", "afdesign", "afpub", "psd", "svg", "pdf", "idml"], url="https://www.affinity.studio/",
         note="Free app (Photo, Designer and Publisher in one)"),
    Tool("affinity-photo", "Affinity Photo 2", "Affinity", ["photo"], [fr"{PF}\Affinity\Photo 2\Photo.exe"],
         IMG + ["afphoto", "psd"], url="https://www.affinity.studio/"),
    Tool("affinity-designer", "Affinity Designer 2", "Affinity", ["vector"], [fr"{PF}\Affinity\Designer 2\Designer.exe"],
         ["afdesign", "svg", "pdf", "eps"], url="https://www.affinity.studio/"),
    Tool("affinity-publisher", "Affinity Publisher 2", "Affinity", ["layout"], [fr"{PF}\Affinity\Publisher 2\Publisher.exe"],
         ["afpub", "idml", "pdf"], url="https://www.affinity.studio/"),
    # ---- Blackmagic Design
    Tool("resolve", "DaVinci Resolve", "Blackmagic", ["video", "motion", "audio"],
         [fr"{PF}\Blackmagic Design\DaVinci Resolve\Resolve.exe"], VID + IMG + AUD + ["drp"],
         url="https://www.blackmagicdesign.com/products/davinciresolve",
         note="Free version; Cut, Edit, Fusion, Color, Fairlight pages. Needs ~16 GB RAM"),
    Tool("fusion", "Fusion Studio", "Blackmagic", ["motion"], [fr"{PF}\Blackmagic Design\Fusion*\Fusion.exe"],
         VID + IMG + ["comp"], url="https://www.blackmagicdesign.com/products/fusion"),
    # ---- Windows / Microsoft
    Tool("paint", "Paint", "Microsoft", ["photo"], [], IMG, appid="Microsoft.Paint_8wekyb3d8bbwe!App",
         url="https://apps.microsoft.com/detail/9pcfs5b6t72h"),
    Tool("photos", "Photos", "Microsoft", ["photo", "video"], [], IMG + VID,
         appid="Microsoft.Windows.Photos_8wekyb3d8bbwe!App", url="https://apps.microsoft.com/detail/9wzdncrfjbh4"),
    Tool("clipchamp", "Clipchamp", "Microsoft", ["video"], [], VID + IMG + AUD,
         appid="Clipchamp.Clipchamp_yxz26nhyzhsrt!App", url="https://apps.microsoft.com/detail/9p1j8s7ccwwt"),
    Tool("word", "Word", "Microsoft", ["docs"], [fr"{PF}\Microsoft Office\root\Office16\WINWORD.EXE"],
         ["docx", "doc", "rtf", "odt"], url="https://www.microsoft.com/microsoft-365/word"),
    Tool("excel", "Excel", "Microsoft", ["sheets"], [fr"{PF}\Microsoft Office\root\Office16\EXCEL.EXE"],
         ["xlsx", "xls", "csv"], url="https://www.microsoft.com/microsoft-365/excel"),
    Tool("powerpoint", "PowerPoint", "Microsoft", ["slides"], [fr"{PF}\Microsoft Office\root\Office16\POWERPNT.EXE"],
         ["pptx", "ppt"], url="https://www.microsoft.com/microsoft-365/powerpoint"),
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
    """Tools that can open this file: installed first, AI-drivable (ArtCraft) first among those."""
    ext = pathlib.Path(path).suffix.lower().lstrip(".")
    hits = [t for t in CATALOG if ext in t.opens]
    return sorted(hits, key=lambda t: (not t.installed(), t.drive != "mcp", t.name))
