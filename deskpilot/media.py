"""See photos, videos, audio and documents, for any AI (vision models get images, all models get text).

Uses engines already on the PC (PATH first, then the ones the Filee app downloads):
ffmpeg/ffprobe (video), whisper.cpp (speech to text, offline), tesseract (text in images),
ghostscript (PDF text and page pictures), pandoc (other document formats).
Everything is built to be cheap: many video frames become ONE contact-sheet image, pictures are
downscaled JPEGs, text is trimmed.
"""
from __future__ import annotations

import io
import json
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import zipfile
from xml.etree import ElementTree as ET

from PIL import Image as PILImage
from PIL import ImageDraw, ImageFont, ImageOps

NO_WINDOW = 0x08000000
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".ico", ".heic"}


def _filee_dirs() -> list[pathlib.Path]:
    la = pathlib.Path(os.environ.get("LOCALAPPDATA", ""))
    tools = os.environ.get("DESKPILOT_ENGINES", r"D:\Tools\engines")      # engines moved off C: (2026-11-28)
    return [pathlib.Path(tools), la / "Filee" / "engines",
            la / "Packages" / "Claude_pzs8sxrjxfjjc" / "LocalCache" / "Local" / "Filee" / "engines"]


def _exists(p: pathlib.Path) -> bool:
    """exists() that never raises: a folder link the current app cannot follow counts as missing."""
    try:
        return p.exists()
    except OSError:
        return False


def engine(name: str, *rel: str) -> str | None:
    """Find an engine program: PATH first, then D:\\Tools\\engines, then Filee's engines folder."""
    found = shutil.which(name)
    if found:
        return found
    for base in _filee_dirs():
        for r in rel:
            p = base / r
            if _exists(p):
                return str(p)
    return None


def _run(args: list[str], timeout: int = 120, binary: bool = False):
    p = subprocess.run(args, capture_output=True, timeout=timeout, creationflags=NO_WINDOW,
                       **({} if binary else {"text": True, "encoding": "utf-8", "errors": "replace"}), stdin=subprocess.DEVNULL)
    return p


def _path(p: str) -> pathlib.Path:
    path = pathlib.Path(os.path.expandvars(p)).expanduser()
    if not path.exists():
        raise FileNotFoundError(f"Not found: {path}")
    return path


def _jpeg(img: PILImage.Image, max_side: int, quality: int = 70) -> bytes:
    img = ImageOps.exif_transpose(img).convert("RGB")
    img.thumbnail((max_side, max_side), PILImage.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def _font(size: int):
    fonts = os.path.join(os.environ.get("WINDIR") or os.environ.get("SystemRoot") or r"C:\Windows", "Fonts")
    for f in ("segoeuib.ttf", "arialbd.ttf", "arial.ttf"):
        for cand in (os.path.join(fonts, f), f):   # full path: WINDIR is often missing under AI apps
            try:
                return ImageFont.truetype(cand, size)
            except OSError:
                continue
    return ImageFont.load_default(size)


def contact_sheet(tiles: list[tuple[PILImage.Image, str]], max_side: int = 1280) -> PILImage.Image:
    """Grid of frames, each labelled (e.g. with its time)."""
    n = len(tiles)
    cols = 1 if n == 1 else 2 if n <= 4 else 3 if n <= 9 else 4
    rows = -(-n // cols)
    tw = max_side // cols
    th = max(1, int(tw * tiles[0][0].height / max(1, tiles[0][0].width)))
    sheet = PILImage.new("RGB", (cols * tw, rows * th), "#111111")
    draw, font = ImageDraw.Draw(sheet), _font(max(12, tw // 22))
    for i, (img, label) in enumerate(tiles):
        im = img.convert("RGB").resize((tw, th), PILImage.LANCZOS)
        x, y = (i % cols) * tw, (i // cols) * th
        sheet.paste(im, (x, y))
        tb = draw.textbbox((0, 0), label, font=font)
        draw.rectangle((x + 4, y + 4, x + 12 + tb[2] - tb[0], y + 10 + tb[3] - tb[1]), fill="#000000")
        draw.text((x + 8, y + 5), label, fill="#ffd60a", font=font)
    return sheet


def _fmt_t(s: float) -> str:
    s = max(0.0, s)
    return f"{int(s // 3600):d}:{int(s % 3600 // 60):02d}:{s % 60:05.2f}" if s >= 3600 else f"{int(s // 60):d}:{s % 60:05.2f}"


# ---------------------------------------------------------------- photos

def view_image(path: str, max_side: int = 1024, ocr: bool = False) -> tuple[bytes, str]:
    p = _path(path)
    img = PILImage.open(p)
    lines = [f"{p.name}: {img.width}x{img.height} {img.format} {img.mode}, {p.stat().st_size / 1024:.0f} KB"]
    try:
        exif = img.getexif()
        tags = {271: "camera maker", 272: "camera", 306: "taken", 305: "software"}
        info = [f"{name}: {exif[k]}" for k, name in tags.items() if k in exif and str(exif[k]).strip()]
        if info:
            lines.append("EXIF: " + "; ".join(info))
    except Exception:  # noqa: BLE001
        pass
    if getattr(img, "n_frames", 1) > 1:
        lines.append(f"Animated: {img.n_frames} frames (showing the first)")
    if ocr:
        lines.append("Text in the image (OCR):\n" + (ocr_image(p) or "(no text found)"))
    return _jpeg(img, max_side), "\n".join(lines)


_WINDOWS_OCR = r"""
param([string]$Path)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { 'NO-OCR-LANGUAGE'; exit 2 }
$res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
$res.Lines | ForEach-Object { $_.Text }
"""


_WINDOWS_OCR_WORDS = _WINDOWS_OCR.replace(
    "$res.Lines | ForEach-Object { $_.Text }",
    "$res.Lines | ForEach-Object { $_.Words | ForEach-Object { $r = $_.BoundingRect; '{0}|{1}|{2}|{3}|{4}' -f [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height, $_.Text } }")


def ocr_words(p: pathlib.Path) -> list[dict]:
    """Every word in an image with its box in pixels (Windows' built-in OCR): [{text, x, y, w, h}]."""
    with tempfile.TemporaryDirectory() as tmp:
        script = os.path.join(tmp, "ocrw.ps1")
        src = pathlib.Path(tmp) / "img.png"
        PILImage.open(p).convert("RGB").save(src)
        pathlib.Path(script).write_text(_WINDOWS_OCR_WORDS, encoding="utf-8-sig")
        r = _run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, str(src.resolve())], 180)
    out = []
    for line in (r.stdout or "").splitlines():
        parts = line.strip().split("|", 4)
        if len(parts) == 5 and parts[0].lstrip("-").isdigit():
            out.append({"x": int(parts[0]), "y": int(parts[1]), "w": int(parts[2]), "h": int(parts[3]), "text": parts[4]})
    return out


def _tessdata(tess: str) -> str | None:
    for d in (os.environ.get("TESSDATA_PREFIX"), str(pathlib.Path(tess).parent / "tessdata")):
        if d and (pathlib.Path(d) / "eng.traineddata").exists():
            return d
    return None


def ocr_image(p: pathlib.Path) -> str:
    """Text in an image. Tesseract when its language data is present, else Windows' built-in OCR."""
    tess = engine("tesseract", "tesseract/tesseract.exe")
    data = _tessdata(tess) if tess else None
    if tess and data:
        r = _run([tess, "--tessdata-dir", data, str(p), "stdout", "-l", "eng"], timeout=120)
        if (r.stdout or "").strip():
            return r.stdout.strip()
    with tempfile.TemporaryDirectory() as tmp:
        script = os.path.join(tmp, "ocr.ps1")
        src = p
        if p.suffix.lower() not in (".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".gif"):
            src = pathlib.Path(tmp) / "img.png"
            PILImage.open(p).convert("RGB").save(src)
        pathlib.Path(script).write_text(_WINDOWS_OCR, encoding="utf-8-sig")
        r = _run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, str(src.resolve())], 120)
    out = (r.stdout or "").strip()
    if "NO-OCR-LANGUAGE" in out:
        return "(no OCR language installed in Windows: Settings > Time & language > Language > add an OCR-capable language)"
    return out or (r.stderr or "").strip()[:300]


# ---------------------------------------------------------------- video & audio

def probe(p: pathlib.Path) -> dict:
    ffprobe = engine("ffprobe", "ffmpeg/bin/ffprobe.exe")
    if not ffprobe:
        raise RuntimeError("ffprobe not found: open Filee once so it downloads FFmpeg, or install FFmpeg.")
    r = _run([ffprobe, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", str(p)], 60)
    return json.loads(r.stdout or "{}")


def _summary(meta: dict, p: pathlib.Path) -> tuple[str, float, bool, bool]:
    fmt = meta.get("format", {})
    dur = float(fmt.get("duration") or 0)
    parts = [f"{p.name}: {_fmt_t(dur)} long, {p.stat().st_size / 2**20:.1f} MB"]
    has_v = has_s = False
    for s in meta.get("streams", []):
        t = s.get("codec_type")
        if t == "video" and s.get("disposition", {}).get("attached_pic") != 1:
            has_v = True
            fr = s.get("avg_frame_rate", "0/1").split("/")
            fps = float(fr[0]) / float(fr[1]) if len(fr) == 2 and float(fr[1] or 0) else 0
            parts.append(f"video {s.get('width')}x{s.get('height')} {s.get('codec_name')} {fps:.0f} fps")
        elif t == "audio":
            parts.append(f"audio {s.get('codec_name')} {s.get('channels')}ch {s.get('sample_rate')} Hz")
        elif t == "subtitle":
            has_s = True
            parts.append(f"subtitles ({s.get('tags', {}).get('language', '?')})")
    title = fmt.get("tags", {}).get("title")
    if title:
        parts.append(f"title: {title}")
    return " | ".join(parts), dur, has_v, has_s


def view_video(path: str, frames: int = 9, start: float | None = None, end: float | None = None,
               transcribe_audio: bool = False, max_side: int = 1280) -> tuple[bytes | None, str]:
    p = _path(path)
    ffmpeg = engine("ffmpeg", "ffmpeg/bin/ffmpeg.exe")
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found: open Filee once so it downloads FFmpeg, or install FFmpeg.")
    meta = probe(p)
    text, dur, has_v, has_s = _summary(meta, p)
    out = [text]
    sheet_bytes = None
    if has_v:
        a = max(0.0, start or 0.0)
        b = min(dur, end) if end else dur
        n = max(1, min(16, frames))
        span = max(0.0, b - a)
        times = [a + span * (i + 0.5) / n for i in range(n)] if span > 0 else [a]
        tiles = []
        for t in times:
            r = _run([ffmpeg, "-v", "error", "-ss", f"{t:.3f}", "-i", str(p), "-frames:v", "1",
                      "-vf", "scale=640:-2", "-f", "image2pipe", "-vcodec", "png", "-"], 60, binary=True)
            if r.stdout:
                tiles.append((PILImage.open(io.BytesIO(r.stdout)), _fmt_t(t)))
        if tiles:
            sheet = contact_sheet(tiles, max_side)
            buf = io.BytesIO()
            sheet.save(buf, format="JPEG", quality=72)
            sheet_bytes = buf.getvalue()
            out.append(f"Contact sheet: {len(tiles)} frames from {_fmt_t(a)} to {_fmt_t(b)} (time in yellow).")
    if has_s:
        r = _run([ffmpeg, "-v", "error", "-i", str(p), "-map", "0:s:0", "-f", "srt", "-"], 60)
        subs = re.sub(r"^\d+\s*$", "", r.stdout or "", flags=re.M)
        out.append("Subtitles:\n" + re.sub(r"\n{2,}", "\n", subs).strip()[:4000])
    if transcribe_audio:
        out.append("Speech (transcript):\n" + transcribe(str(p)))
    return sheet_bytes, "\n".join(out)


def whisper_model() -> str | None:
    model = None
    for base in _filee_dirs():
        for m in sorted((base / "whisper-model").glob("ggml-*.bin")) if _exists(base / "whisper-model") else []:
            model = str(m)
    return model


def caption_segments(path: str, language: str = "auto", start: float = 0.0, length: float | None = None,
                     max_len: int = 42, threads: int = 2) -> list[dict]:
    """Timed caption lines [{start, end, text}] (seconds) for the speech in an audio/video file,
    optionally only from `start` for `length` seconds. Offline (whisper.cpp)."""
    p = _path(path)
    ffmpeg = engine("ffmpeg", "ffmpeg/bin/ffmpeg.exe")
    cli = engine("whisper-cli", "whisper/whisper-cli.exe")
    model = whisper_model()
    if not (ffmpeg and cli and model):
        raise RuntimeError("speech-to-text engine not installed (run deskpilot_doctor)")
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "audio.wav")
        cut = ["-ss", f"{start:.3f}"] + (["-t", f"{length:.3f}"] if length else [])
        _run([ffmpeg, "-nostdin", "-v", "error", "-y", *cut, "-i", str(p), "-vn", "-ac", "1", "-ar", "16000", wav], 300)
        if not os.path.exists(wav) or os.path.getsize(wav) < 2000:
            return []
        r = _run([cli, "-m", model, "-f", wav, "-l", language, "-t", str(threads), "-np", "-ml", str(max_len), "-sow"], 1800)
    segs = []
    for m in re.finditer(r"\[(\d+):(\d+):(\d+)[.,](\d+)\s*-->\s*(\d+):(\d+):(\d+)[.,](\d+)\]\s*(.*)", r.stdout or ""):
        g = m.groups()
        t0 = int(g[0]) * 3600 + int(g[1]) * 60 + int(g[2]) + int(g[3]) / 1000
        t1 = int(g[4]) * 3600 + int(g[5]) * 60 + int(g[6]) + int(g[7]) / 1000
        text = g[8].strip()
        if text and not re.fullmatch(r"[\[\(].*[\]\)]", text):        # skip [MUSIC], (silence)...
            segs.append({"start": round(t0, 2), "end": round(max(t1, t0 + 0.4), 2), "text": text})
    merged: list[dict] = []
    for sg in segs:                      # fold a tiny tail ("six.") into the line before it
        if merged and (len(sg["text"].split()) <= 2 and sg["end"] - sg["start"] < 1.2) and sg["start"] - merged[-1]["end"] < 0.3 \
                and len(merged[-1]["text"]) + len(sg["text"]) <= max_len + 14:
            merged[-1]["text"] += " " + sg["text"]
            merged[-1]["end"] = sg["end"]
        else:
            merged.append(sg)
    return merged


def transcribe(path: str, language: str = "auto", max_chars: int = 6000, threads: int = 2) -> str:
    p = _path(path)
    ffmpeg = engine("ffmpeg", "ffmpeg/bin/ffmpeg.exe")
    cli = engine("whisper-cli", "whisper/whisper-cli.exe")
    model = None
    for base in _filee_dirs():
        for m in sorted((base / "whisper-model").glob("ggml-*.bin")) if _exists(base / "whisper-model") else []:
            model = str(m)
    if not (ffmpeg and cli and model):
        return "(speech-to-text engine not installed: open Filee once and let it download Whisper)"
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "audio.wav")
        r = _run([ffmpeg, "-v", "error", "-y", "-i", str(p), "-vn", "-ac", "1", "-ar", "16000", wav], 300)
        if not os.path.exists(wav):
            return f"(no audio track: {r.stderr.strip()[:200]})"
        r = _run([cli, "-m", model, "-f", wav, "-l", language, "-t", str(threads), "-np"], 1800)
        text = (r.stdout or "").strip()
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    text = "\n".join(lines)
    if not text:
        return "(no speech recognised)"
    return text if len(text) <= max_chars else text[:max_chars] + f"\n... [cut; {len(text)} characters in total]"


# ---------------------------------------------------------------- documents

def _xml_text(data: bytes, para_tags: tuple[str, ...]) -> str:
    root = ET.fromstring(data)
    out, buf = [], []
    for el in root.iter():
        tag = el.tag.split("}")[-1]
        if tag == "t" and el.text:
            buf.append(el.text)
        elif tag in ("tab",):
            buf.append("\t")
        elif tag in ("br", "cr"):
            buf.append("\n")
        if tag in para_tags and buf:
            out.append("".join(buf)); buf = []
    if buf:
        out.append("".join(buf))
    return "\n".join(s for s in out if s.strip())


def _office_text(p: pathlib.Path) -> str:
    ext = p.suffix.lower()
    with zipfile.ZipFile(p) as z:
        if ext == ".docx":
            return _xml_text(z.read("word/document.xml"), ("p",))
        if ext == ".pptx":
            slides = sorted((n for n in z.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)),
                            key=lambda n: int(re.findall(r"\d+", n)[-1]))
            return "\n\n".join(f"--- slide {i} ---\n" + _xml_text(z.read(n), ("p",)) for i, n in enumerate(slides, 1))
        if ext == ".xlsx":
            shared = []
            if "xl/sharedStrings.xml" in z.namelist():
                root = ET.fromstring(z.read("xl/sharedStrings.xml"))
                for si in root.iter():
                    if si.tag.endswith("}si"):
                        shared.append("".join(t.text or "" for t in si.iter() if t.tag.endswith("}t")))
            out = []
            sheets = sorted(n for n in z.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", n))
            for n in sheets:
                out.append(f"--- {n.split('/')[-1][:-4]} ---")
                root = ET.fromstring(z.read(n))
                for row in root.iter():
                    if not row.tag.endswith("}row"):
                        continue
                    cells = []
                    for c in row:
                        v = next((x.text for x in c if x.tag.endswith("}v")), None)
                        if v is None:
                            v = "".join(t.text or "" for t in c.iter() if t.tag.endswith("}t"))
                        elif c.get("t") == "s":
                            v = shared[int(v)] if int(v) < len(shared) else v
                        cells.append(f"{c.get('r')}={v}")
                    if cells:
                        out.append("  ".join(cells))
            return "\n".join(out)
    raise ValueError(ext)


def _page_range(spec: str, total: int) -> list[int]:
    pages: list[int] = []
    for part in (spec or "1").split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-", 1)
            pages += list(range(int(a or 1), int(b or total) + 1))
        elif part:
            pages.append(int(part))
    return [x for x in dict.fromkeys(pages) if 1 <= x <= max(total, 1)][:20]


def read_document(path: str, pages: str = "1-5", show_pages: bool = False, max_chars: int = 8000,
                  max_side: int = 1100) -> tuple[bytes | None, str]:
    p = _path(path)
    ext = p.suffix.lower()
    picture = None
    if ext == ".pdf":
        gs = engine("gswin64c", "ghostscript/gswin64c.exe", "ghostscript/bin/gswin64c.exe")
        if not gs:
            raise RuntimeError("Ghostscript not found: open Filee once so it downloads its engines.")
        # stay in SAFER mode; allow reading only this one file to count its pages
        r = _run([gs, "-q", "-dNODISPLAY", "-dSAFER", f"--permit-file-read={p.as_posix()}", "-c",
                  f"({p.as_posix()}) (r) file runpdfbegin pdfpagecount = quit"], 60)
        try:
            total = int((r.stdout or "0").strip().splitlines()[-1])
        except (ValueError, IndexError):
            total = 1
        sel = _page_range(pages, total)
        texts = []
        for pg in sel:
            t = _run([gs, "-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=txtwrite", f"-dFirstPage={pg}",
                      f"-dLastPage={pg}", "-sOutputFile=-", str(p)], 120).stdout
            texts.append(f"--- page {pg} ---\n{(t or '').strip()}")
        text = f"{p.name}: PDF, {total} page(s); showing {', '.join(map(str, sel))}\n" + "\n".join(texts)
        if show_pages:
            tiles = []
            with tempfile.TemporaryDirectory() as tmp:
                for pg in sel[:6]:
                    png = os.path.join(tmp, f"p{pg}.png")
                    _run([gs, "-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=png16m", "-r72",
                          f"-dFirstPage={pg}", f"-dLastPage={pg}", f"-sOutputFile={png}", str(p)], 120)
                    if os.path.exists(png):
                        tiles.append((PILImage.open(png).copy(), f"page {pg}"))
            if tiles:
                img = contact_sheet(tiles, max_side) if len(tiles) > 1 else tiles[0][0]
                picture = _jpeg(img, max_side, 75)
    elif ext in (".docx", ".pptx", ".xlsx"):
        text = f"{p.name}:\n" + _office_text(p)
    elif ext in (".txt", ".md", ".csv", ".json", ".log", ".xml", ".srt", ".py", ".js", ".ini", ".yaml", ".yml"):
        text = p.read_text(encoding="utf-8", errors="replace")
    elif ext in IMAGE_EXT:
        img_bytes, info = view_image(str(p), max_side, ocr=True)
        return img_bytes, info
    else:
        pandoc = engine("pandoc", "pandoc/pandoc.exe")
        if not pandoc:
            raise RuntimeError(f"Can't read {ext} files here; open Filee to convert it, or install pandoc.")
        r = _run([pandoc, str(p), "-t", "plain", "--wrap=none"], 120)
        if r.returncode != 0:
            raise RuntimeError(f"pandoc could not read {p.name}: {r.stderr[:300]}")
        text = f"{p.name}:\n{r.stdout}"
    text = text.strip()
    if len(text) > max_chars:
        text = text[:max_chars] + f"\n... [cut; {len(text)} characters in total; raise max_chars or pick pages]"
    return picture, text


# ---------------------------------------------------------------- the live screen over time

def watch_frames(grab, seconds: float, frames: int) -> PILImage.Image:
    import time
    n = max(2, min(12, frames))
    gap = max(0.2, seconds / n)
    tiles, t0 = [], time.time()
    for i in range(n):
        tiles.append((grab(), f"+{time.time() - t0:.1f}s"))
        if i < n - 1:
            time.sleep(gap)
    return contact_sheet(tiles, 1280)
