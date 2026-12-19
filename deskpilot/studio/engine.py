"""DeskPilot Studio editors engine: the one place that renders and converts.

Used by the built-in editors window AND by DeskPilot's AI tools, so whatever an agent makes opens in the
editors and whatever you make in the editors an agent can continue. Everything here is our own code;
the heavy lifting is done by FFmpeg, Ghostscript, Pillow, pypdf, python-docx and openpyxl.

Spec formats (JSON) are documented in SPEC_HELP and returned by the `suite_formats` AI tool.
"""
from __future__ import annotations

import base64
import html as htmlmod
import io
import json
import math
import mimetypes
import os
import pathlib
import re
import subprocess
import tempfile
import threading
import time
import urllib.parse
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

from . import core

NOWIN = 0x08000000
X264_LIGHT = ["-threads", "2", "-x264-params", "rc-lookahead=10:ref=2"]   # low-memory PCs
UI_DIR = pathlib.Path(__file__).with_name("suite")


# ------------------------------------------------------------------ helpers

def _ff(name: str = "ffmpeg") -> str:
    from .. import media
    exe = media.engine(name, f"ffmpeg/bin/{name}.exe")
    if not exe:
        raise RuntimeError(f"{name} is not installed (run deskpilot_doctor to install it)")
    return exe


def _gs() -> str:
    from .. import media
    exe = media.engine("gswin64c", "ghostscript/gswin64c.exe")
    if not exe:
        raise RuntimeError("Ghostscript is not installed (run deskpilot_doctor to install it)")
    return exe


def resolve(path: str, project: str | None = None) -> pathlib.Path:
    """Absolute paths stay; relative ones are inside the project folder."""
    p = pathlib.Path(path)
    return p if p.is_absolute() else core.project_dir(project) / p


def out_path(name: str, project: str | None = None, overwrite: bool = True) -> pathlib.Path:
    p = resolve(name, project)
    p.parent.mkdir(parents=True, exist_ok=True)
    if not overwrite and p.exists():
        stem, ext, i = p.stem, p.suffix, 2
        while (p.parent / f"{stem} ({i}){ext}").exists():
            i += 1
        p = p.parent / f"{stem} ({i}){ext}"
    return p


def data_url(raw: bytes, mime: str) -> str:
    return f"data:{mime};base64," + base64.b64encode(raw).decode()


def from_data_url(url: str) -> bytes:
    return base64.b64decode(url.split(",", 1)[1])


def color(c, default=(255, 255, 255, 255)) -> tuple:
    if c is None:
        return default
    if isinstance(c, (list, tuple)):
        return tuple(int(v) for v in c) + ((255,) if len(c) == 3 else ())
    c = str(c).strip().lstrip("#")
    if len(c) in (3, 4):
        c = "".join(ch * 2 for ch in c)
    if len(c) == 6:
        c += "ff"
    try:
        return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4, 6))
    except ValueError:
        return default


@lru_cache(maxsize=64)
def font(size: int, bold: bool = False, family: str = "Segoe UI"):
    names = {"Segoe UI": ("segoeui.ttf", "segoeuib.ttf"), "Arial": ("arial.ttf", "arialbd.ttf"),
             "Georgia": ("georgia.ttf", "georgiab.ttf"), "Consolas": ("consola.ttf", "consolab.ttf"),
             "Impact": ("impact.ttf", "impact.ttf"), "Verdana": ("verdana.ttf", "verdanab.ttf"),
             "Times New Roman": ("times.ttf", "timesbd.ttf"), "Bahnschrift": ("bahnschrift.ttf", "bahnschrift.ttf")}
    pair = names.get(family, names["Segoe UI"])
    for f in (pair[1] if bold else pair[0], "segoeui.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(str(pathlib.Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts" / f), int(size))
        except OSError:
            continue
    return ImageFont.load_default()


def text_image(text: str, size: int = 64, fill="#ffffff", bold: bool = True, family: str = "Segoe UI",
               bg=None, pad: int = 0, align: str = "center", shadow: bool = False) -> Image.Image:
    f = font(int(size), bold, family)
    lines = str(text).split("\n")
    probe = ImageDraw.Draw(Image.new("RGBA", (1, 1)))
    boxes = [probe.textbbox((0, 0), ln or " ", font=f) for ln in lines]
    lh = int(size * 1.22)
    w = max(b[2] - b[0] for b in boxes) + pad * 2 + (4 if shadow else 0)
    h = lh * len(lines) + pad * 2 + (4 if shadow else 0)
    img = Image.new("RGBA", (max(w, 1), max(h, 1)), color(bg, (0, 0, 0, 0)) if bg else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for i, (ln, b) in enumerate(zip(lines, boxes)):
        lw = b[2] - b[0]
        x = pad + (0 if align == "left" else (w - pad * 2 - lw) if align == "right" else (w - pad * 2 - lw) // 2) - b[0]
        y = pad + i * lh - int(size * 0.08)
        if shadow:
            d.text((x + 3, y + 3), ln, font=f, fill=(0, 0, 0, 140))
        d.text((x, y), ln, font=f, fill=color(fill))
    return img


def probe(path: str) -> dict:
    r = subprocess.run([_ff("ffprobe"), "-v", "error", "-show_entries",
                        "format=duration:stream=codec_type,width,height,duration", "-of", "json", str(path)],
                       capture_output=True, text=True, timeout=30, creationflags=NOWIN, stdin=subprocess.DEVNULL)
    j = json.loads(r.stdout or "{}")
    streams = j.get("streams", [])
    v = next((s for s in streams if s.get("codec_type") == "video"), {})
    dur = float(j.get("format", {}).get("duration") or 0)
    return {"duration": round(dur, 3), "width": v.get("width"), "height": v.get("height"),
            "video": bool(v), "audio": any(s.get("codec_type") == "audio" for s in streams)}


def _run_ff(args: list[str], timeout: int = 1800, cwd: str | None = None) -> None:
    r = subprocess.run([_ff(), "-nostdin", "-y", "-hide_banner", "-loglevel", "error", *args], capture_output=True, text=True,
                       timeout=timeout, creationflags=NOWIN, stdin=subprocess.DEVNULL, cwd=cwd)
    if r.returncode:
        raise RuntimeError("FFmpeg: " + (r.stderr or "failed")[-900:])


# ------------------------------------------------------------------ colour grading (shared maths with the editors)

GRADE_LOOKS = {
    "Teal & orange": {"temperature": 0.15, "lift": {"h": 200, "a": 0.6}, "gain": {"h": 30, "a": 0.5}, "saturation": 1.15, "contrast": 0.15},
    "Warm film": {"temperature": 0.35, "gamma": {"m": 0.1}, "lift": {"m": 0.25}, "saturation": 0.9, "contrast": -0.05},
    "Cool night": {"temperature": -0.45, "exposure": -0.3, "gain": {"h": 220, "a": 0.4}, "saturation": 0.85},
    "Bleach bypass": {"saturation": 0.45, "contrast": 0.35},
    "Vintage": {"lift": {"m": 0.5, "h": 40, "a": 0.3}, "saturation": 0.7, "contrast": -0.15, "temperature": 0.2},
    "Noir": {"saturation": 0.0, "contrast": 0.4},
    "Vivid": {"saturation": 1.4, "contrast": 0.15},
}


def _wheel(w, ch: int) -> float:
    """A colour wheel {m: master, h: hue degrees, a: amount} -> this channel's value (-1..1)."""
    if not w:
        return 0.0
    return float(w.get("m", 0)) + float(w.get("a", 0)) * math.cos(math.radians(float(w.get("h", 0)) - ch * 120))


def grade_full(g: dict | None) -> dict:
    g = dict(g or {})
    if g.get("look") in GRADE_LOOKS:
        base = dict(GRADE_LOOKS[g["look"]])
        base.update({k: v for k, v in g.items() if k != "look"})
        g = base
    return g


def grade_lut(g: dict | None) -> list[list[float]]:
    """Three 256-entry tables (R, G, B, values 0..1). The editors use the same formula, so preview = export."""
    g = grade_full(g)
    ex = 2 ** float(g.get("exposure", 0))
    T, tint = float(g.get("temperature", 0)), float(g.get("tint", 0))
    con = 1 + 0.5 * float(g.get("contrast", 0))
    mult = (1 + 0.2 * T, 1 - 0.15 * tint, 1 - 0.2 * T)
    out = []
    for ch in range(3):
        lift = 0.15 * _wheel(g.get("lift"), ch)
        gain = (1 + 0.5 * _wheel(g.get("gain"), ch)) * mult[ch]
        gam = 2 ** (0.8 * _wheel(g.get("gamma"), ch))
        row = []
        for i in range(256):
            x = i / 255 * ex
            x = lift + x * (1 - lift)
            x = max(0.0, min(1.0, x * gain)) ** (1 / gam)
            x = 0.5 + (x - 0.5) * con
            row.append(max(0.0, min(1.0, x)))
        out.append(row)
    return out


def grade_is_neutral(g: dict | None) -> bool:
    g = grade_full(g)
    return not any(float(g.get(k, 0) or 0) for k in ("exposure", "temperature", "tint", "contrast")) and \
        float(g.get("saturation", 1)) == 1 and not any(_wheel(g.get(w), c) for w in ("lift", "gamma", "gain") for c in range(3))


def grade_filter(g: dict | None, folder: pathlib.Path, name: str) -> str:
    """FFmpeg filters for a grade: a 1D LUT file (same numbers as the preview) + saturation."""
    if grade_is_neutral(g):
        return ""
    lut = grade_lut(g)
    cube = folder / f"{name}.cube"
    cube.write_text("LUT_1D_SIZE 256\n" + "\n".join(f"{lut[0][i]:.6f} {lut[1][i]:.6f} {lut[2][i]:.6f}" for i in range(256)), encoding="ascii")
    f = f",lut1d=file={cube.name}"          # FFmpeg runs inside `folder`, so no drive letter to escape
    sat = float(grade_full(g).get("saturation", 1))
    if sat != 1:
        f += f",eq=saturation={sat:.3f}"
    return f


def grade_image(img: Image.Image, g: dict | None) -> Image.Image:
    lut = grade_lut(g)
    a = img.getchannel("A") if img.mode == "RGBA" else None
    rgb = img.convert("RGB")
    rgb = rgb.point([int(round(v * 255)) for ch in lut for v in ch])
    sat = float(grade_full(g).get("saturation", 1))
    if sat != 1:
        rgb = ImageEnhance.Color(rgb).enhance(sat)
    out = rgb.convert("RGBA")
    if a is not None:
        out.putalpha(a)
    return out


# ------------------------------------------------------------------ video (timeline)

TRANSITIONS = {"fade": "fade", "dissolve": "dissolve", "fadeblack": "fadeblack", "fadewhite": "fadewhite",
               "wipeleft": "wipeleft", "wiperight": "wiperight", "wipeup": "wipeup", "wipedown": "wipedown",
               "slideleft": "slideleft", "slideright": "slideright", "slideup": "slideup", "slidedown": "slidedown",
               "circleopen": "circleopen", "circleclose": "circleclose", "radial": "radial", "zoomin": "zoomin",
               "pixelize": "pixelize", "smoothleft": "smoothleft", "smoothright": "smoothright", "diagtl": "diagtl"}

def render_video(spec: dict, output: str, project: str | None = None) -> dict:
    """Timeline -> MP4. See SPEC_HELP['video']."""
    W, H = int(spec.get("width", 1920)), int(spec.get("height", 1080))
    fps = int(spec.get("fps", 30))
    ins: list[str] = []
    fil: list[str] = []
    audio: list[str] = []
    n_in = 0

    def add(args):
        nonlocal n_in
        ins.extend(args)
        n_in += 1
        return n_in - 1

    gtmp = pathlib.Path(tempfile.mkdtemp(prefix="dp-grade-"))
    t = 0.0
    vl = []
    joins = []                    # (start, transition, duration) for clip i >= 1
    prev_dur = None
    for i, c in enumerate(spec.get("clips", [])):
        src = str(resolve(c["src"], project))
        if c.get("color"):                                     # a solid colour slate
            dur = float(c.get("duration", 3))
            idx = add(["-f", "lavfi", "-t", str(dur), "-i", f"color=c={c['color']}:s={W}x{H}:r={fps}"])
            has_a = False
        elif core.kind_of(src) == "image":
            dur = float(c.get("duration", 3))
            idx = add(["-loop", "1", "-framerate", str(fps), "-t", str(dur), "-i", src])
            has_a = False
        else:
            info = probe(src)
            a = float(c.get("in", 0))
            b = float(c.get("out") or info["duration"])
            dur = max(0.1, b - a)
            idx = add(["-ss", str(a), "-t", str(dur), "-i", src])
            has_a = info["audio"]
        speed = float(c.get("speed", 1))
        f = (f"[{idx}:v]scale={W}:{H}:force_original_aspect_ratio={'increase' if c.get('fill') else 'decrease'},"
             f"{'crop=' + str(W) + ':' + str(H) + ',' if c.get('fill') else ''}"
             f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps={fps},format=yuv420p,"
             f"setpts=(PTS-STARTPTS)/{speed}")
        dur = dur / speed
        if c.get("zoom"):                                       # gentle centred push-in (light on memory)
            z = float(c["zoom"])
            f += (f",scale=w='trunc({W}*(1+{z - 1}*t/{dur:.3f})/2)*2':h=-2:eval=frame,"
                  f"crop={W}:{H},setsar=1")
        for key in ("brightness", "contrast", "saturation"):
            if key in c:
                f += f",eq={key}={c[key]}"
        if c.get("grade"):
            f += grade_filter(c["grade"], gtmp, f"grade{i}")
        if c.get("fade_in"):
            f += f",fade=t=in:st=0:d={c['fade_in']}"
        if c.get("fade_out"):
            f += f",fade=t=out:st={max(0, dur - float(c['fade_out']))}:d={c['fade_out']}"
        f += f",trim=duration={dur},setpts=PTS-STARTPTS[v{i}]"
        fil.append(f)
        vl.append(f"[v{i}]")
        tr = c.get("transition") if i else None             # how this clip enters from the previous one
        if isinstance(tr, str):
            tr = {"type": tr}
        td = 0.0
        if tr and tr.get("type", "none") != "none":
            td = max(0.0, min(float(tr.get("duration", 0.8)), prev_dur - 0.05, dur - 0.05))
        t = max(0.0, t - td)                                # the clip starts td seconds early (overlap)
        if i:
            joins.append((round(t, 3), (tr or {}).get("type", "fade") if td else None, round(td, 3)))
        prev_dur = dur
        if has_a and spec.get("clip_audio", True) and not c.get("mute"):
            af = f"[{idx}:a]atempo={min(2, max(0.5, speed))},volume={c.get('volume', 1)}"
            if c.get("fade_in"):
                af += f",afade=t=in:st=0:d={c['fade_in']}"
            if c.get("fade_out"):
                af += f",afade=t=out:st={max(0, dur - float(c['fade_out']))}:d={c['fade_out']}"
            af += f",adelay={int(t * 1000)}:all=1[a{len(audio)}]"
            fil.append(af)
            audio.append(f"[a{len(audio)}]")
        t += dur
    if not vl:
        raise ValueError("the timeline has no clips")
    total = float(spec.get("duration") or t)
    if not any(j[1] for j in joins):
        fil.append("".join(vl) + f"concat=n={len(vl)}:v=1:a=0,tpad=stop_mode=clone:stop_duration=600,trim=duration={total}[base]")
    else:                                                   # chain the clips with xfade where a transition is set
        cur_v = "v0"
        for i, (start, kind, td) in enumerate(joins, start=1):
            if kind:
                fil.append(f"[{cur_v}][v{i}]xfade=transition={TRANSITIONS.get(kind, kind)}:duration={td}:offset={start}[j{i}]")
            else:
                fil.append(f"[{cur_v}][v{i}]concat=n=2:v=1:a=0[j{i}]")
            cur_v = f"j{i}"
        fil.append(f"[{cur_v}]tpad=stop_mode=clone:stop_duration=600,trim=duration={total}[base]")

    cur = "base"
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="dp-video-"))
    for j, o in enumerate(spec.get("overlays", [])):
        start, end = float(o.get("start", 0)), float(o.get("end", total))
        if "text" in o:
            img = text_image(o["text"], o.get("size", 72), o.get("color", "#ffffff"), o.get("bold", True),
                             o.get("font", "Segoe UI"), o.get("bg"), int(o.get("pad", 0)), o.get("align", "center"),
                             o.get("shadow", True))
            src = tmp / f"t{j}.png"
            img.save(src)
        else:
            src = resolve(o["src"], project)
        if core.kind_of(str(src)) == "video":
            idx = add(["-itsoffset", str(start), "-i", str(src)])
        else:
            idx = add(["-loop", "1", "-framerate", str(fps), "-t", str(total), "-i", str(src)])
        f = f"[{idx}:v]format=rgba"
        if o.get("width"):
            f += f",scale={int(o['width'])}:-2"
        if float(o.get("opacity", 1)) < 1:
            f += f",colorchannelmixer=aa={o['opacity']}"
        fd = float(o.get("fade", 0.4))
        if fd:
            f += f",fade=t=in:st={start}:d={fd}:alpha=1,fade=t=out:st={max(start, end - fd)}:d={fd}:alpha=1"
        f += f"[o{j}]"
        x = {"center": "(W-w)/2", "left": "W*0.06", "right": "W-w-W*0.06"}.get(str(o.get("x", "center")), str(o.get("x", "(W-w)/2")))
        y = {"center": "(H-h)/2", "top": "H*0.08", "bottom": "H-h-H*0.08", "lower-third": "H*0.72"}.get(
            str(o.get("y", "center")), str(o.get("y", "(H-h)/2")))
        fil.append(f)
        fil.append(f"[{cur}][o{j}]overlay=x={x}:y={y}:enable='between(t,{start},{end})'[c{j}]")
        cur = f"c{j}"

    for m in spec.get("audio", []):
        src = str(resolve(m["src"], project))
        a = float(m.get("in", 0))
        idx = add(["-ss", str(a), *(["-t", str(float(m["out"]) - a)] if m.get("out") else []), "-i", src])
        st = float(m.get("start", 0))
        af = f"[{idx}:a]volume={m.get('volume', 1)}{audio_fx(m.get('fx'))}"
        if m.get("fade_in"):
            af += f",afade=t=in:st=0:d={m['fade_in']}"
        if m.get("fade_out", 1.5):
            end_at = min(total - st, float(m["out"]) - a if m.get("out") else total - st)
            af += f",afade=t=out:st={max(0, end_at - float(m.get('fade_out', 1.5)))}:d={m.get('fade_out', 1.5)}"
        af += f",adelay={int(st * 1000)}:all=1[a{len(audio)}]"
        fil.append(af)
        audio.append(f"[a{len(audio)}]")

    maps = ["-map", f"[{cur}]"]
    if audio:
        fil.append("".join(audio) + f"amix=inputs={len(audio)}:normalize=0:duration=longest,atrim=duration={total}[aout]")
        maps += ["-map", "[aout]", "-c:a", "aac", "-b:a", "192k"]
    out = out_path(output, project)
    script = tmp / "graph.txt"
    script.write_text(";\n".join(fil), encoding="utf-8")
    _run_ff([*ins, "-/filter_complex", str(script), *maps, "-c:v", "libx264", "-preset",
             spec.get("preset", "veryfast"), "-crf", str(spec.get("crf", 20)), *X264_LIGHT, "-pix_fmt", "yuv420p", "-r", str(fps),
             "-t", str(total), "-movflags", "+faststart", str(out)], cwd=str(gtmp))
    return {"ok": True, "path": str(out), "duration": round(total, 2), "size": f"{W}x{H}"}


# ------------------------------------------------------------------ frames from the editors -> video (3D turntables)

_frame_jobs: dict = {}


def frames_begin() -> str:
    job = os.urandom(6).hex()
    _frame_jobs[job] = pathlib.Path(tempfile.mkdtemp(prefix="dp-frames-"))
    return job


def frames_add(job: str, url: str) -> int:
    folder = _frame_jobs[job]
    n = len(list(folder.glob("f*.jpg")))
    (folder / f"f{n:05d}.jpg").write_bytes(from_data_url(url))
    return n + 1


def frames_finish(job: str, output: str, project: str | None = None, fps: int = 24) -> dict:
    folder = _frame_jobs.pop(job)
    out = out_path(output, project)
    _run_ff(["-framerate", str(int(fps)), "-i", str(folder / "f%05d.jpg"), "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264",
             "-preset", "veryfast", "-crf", "18", *X264_LIGHT, "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out)])
    n = len(list(folder.glob("f*.jpg")))
    for f in folder.glob("*"):
        f.unlink(missing_ok=True)
    folder.rmdir()
    return {"ok": True, "path": str(out), "frames": n, "duration": round(n / int(fps), 2)}


# ------------------------------------------------------------------ RAW photo development (LibRaw via rawpy)

RAW_EXT = {".dng", ".cr2", ".cr3", ".crw", ".nef", ".nrw", ".arw", ".srf", ".sr2", ".orf", ".rw2", ".raf", ".pef",
           ".srw", ".rwl", ".3fr", ".iiq", ".x3f", ".mrw", ".kdc", ".dcr", ".erf", ".mef", ".mos"}


def is_raw(path: str) -> bool:
    return pathlib.Path(path).suffix.lower() in RAW_EXT


def raw_info(path: str) -> dict:
    import rawpy
    with rawpy.imread(str(path)) as raw:
        s = raw.sizes
        return {"kind": "raw", "width": int(s.width), "height": int(s.height), "colors": raw.color_desc.decode(errors="replace"),
                "camera_wb": [round(float(v), 3) for v in raw.camera_whitebalance[:3]], "black": int(raw.black_level_per_channel[0]),
                "white": int(raw.white_level)}


def raw_develop(path: str, s: dict | None = None, half: bool = False, bits: int = 8) -> Image.Image | object:
    """Develop a camera RAW. s: exposure (stops), temperature / tint (-1..1, relative to the camera's white balance),
    wb ("camera" | "auto"), highlights (0..1 recovery), shadows (-1..1), contrast (-1..1), saturation (0..2),
    sharpen (0..1). bits=16 returns a numpy array (for 16-bit TIFF)."""
    import rawpy
    s = s or {}
    with rawpy.imread(str(path)) as raw:
        cam = [float(v) for v in raw.camera_whitebalance[:4]]
        if not any(cam[:3]):
            cam = [1.0, 1.0, 1.0, 1.0]
        T, tint = float(s.get("temperature", 0)), float(s.get("tint", 0))
        wb = [cam[0] * (1 + 0.45 * T), cam[1] * (1 - 0.3 * tint), cam[2] * (1 - 0.45 * T), (cam[3] or cam[1]) * (1 - 0.3 * tint)]
        hl = float(s.get("highlights", 0))
        params = dict(half_size=half, output_bps=16 if bits == 16 else 8, no_auto_bright=True,
                      exp_shift=max(0.25, min(8.0, 2 ** float(s.get("exposure", 0)))), exp_preserve_highlights=max(0.0, min(1.0, hl)),
                      highlight_mode=rawpy.HighlightMode.Clip, output_color=rawpy.ColorSpace.sRGB,
                      gamma=(2.4, 12.92),                                   # the sRGB tone curve
                      demosaic_algorithm=rawpy.DemosaicAlgorithm.LINEAR if half else rawpy.DemosaicAlgorithm.AHD)
        if s.get("wb") == "auto":
            params["use_auto_wb"] = True
        else:
            params["user_wb"] = wb
        rgb = raw.postprocess(**params)
    if bits == 16:
        return rgb
    img = Image.fromarray(rgb).convert("RGBA")
    if hl > 0:                         # Highlights: pull bright areas down (pure white stays white)
        def tone(i: int) -> int:
            x = i / 255
            u = max(0.0, min(1.0, (x - 0.45) / 0.5))
            return int(round(255 * (x - 0.6 * hl * (u * u * (3 - 2 * u)) * x * (1 - x) * 2.2)))
        lut = [tone(i) for i in range(256)]
        a = img.getchannel("A")
        img = img.convert("RGB").point(lut * 3).convert("RGBA")
        img.putalpha(a)
    look = {"contrast": float(s.get("contrast", 0)), "saturation": float(s.get("saturation", 1)),
            "lift": {"m": 0.45 * float(s.get("shadows", 0))}}
    if not grade_is_neutral(look):
        img = grade_image(img, look)
    if float(s.get("sharpen", 0)) > 0:
        a = img.getchannel("A")
        img = img.convert("RGB").filter(ImageFilter.UnsharpMask(1.6, int(160 * float(s["sharpen"])), 2)).convert("RGBA")
        img.putalpha(a)
    return img


def raw_preview(path: str, s: dict | None = None, width: int = 900) -> str:
    img = raw_develop(path, s, half=True).convert("RGB")
    img.thumbnail((width, width))
    b = io.BytesIO()
    img.save(b, "JPEG", quality=85)
    return data_url(b.getvalue(), "image/jpeg")


def raw_export(path: str, s: dict | None, output: str, project: str | None = None) -> dict:
    """Full-quality develop to .png / .jpg / .tif (16-bit TIFF keeps all the RAW's detail for further editing)."""
    out = out_path(output, project)
    if out.suffix.lower() in (".tif", ".tiff"):
        import tifffile
        arr = raw_develop(path, s, bits=16)
        tifffile.imwrite(str(out), arr, photometric="rgb", compression="zlib")
        h_, w_ = arr.shape[:2]
    else:
        img = raw_develop(path, s)
        w_, h_ = img.size
        if out.suffix.lower() in (".jpg", ".jpeg"):
            img.convert("RGB").save(out, quality=93)
        else:
            img.save(out)
    return {"ok": True, "path": str(out), "size": f"{w_}x{h_}"}


def raw_thumb(path: str, size: int = 160) -> Image.Image | None:
    import rawpy
    try:
        with rawpy.imread(str(path)) as raw:
            try:
                th = raw.extract_thumb()
                if th.format == rawpy.ThumbFormat.JPEG:
                    img = Image.open(io.BytesIO(th.data))
                    img.thumbnail((size, size))
                    return img
            except Exception:  # noqa: BLE001 - no embedded preview: develop a small one
                pass
        img = raw_develop(path, {}, half=True)
        img.thumbnail((size, size))
        return img
    except Exception:  # noqa: BLE001
        return None


# ------------------------------------------------------------------ node compositing (Fusion-style graph -> one FFmpeg graph)

NODE_PORTS = {"media": [], "color": [], "gradient": [], "text": [], "blur": ["in"], "grade": ["in"], "transform": ["in"],
              "key": ["in"], "mask": ["in"], "merge": ["bg", "fg"], "output": ["in"]}
BLEND_MODES = {"add": "addition", "multiply": "multiply", "screen": "screen", "overlay": "overlay", "difference": "difference",
               "lighten": "lighten", "darken": "darken"}


def _node_graph(spec: dict, target: str, project: str | None, tmp: pathlib.Path, at: float | None = None):
    """Compile the nodes feeding `target` into FFmpeg inputs + filters. at = one still frame at that time."""
    W, H = int(spec.get("width", 1280)), int(spec.get("height", 720))
    fps, dur = int(spec.get("fps", 30)), float(spec.get("duration", 5))
    nodes = {n["id"]: n for n in spec.get("nodes", [])}
    feeds = {}                                          # (node id, port) -> source node id
    for w in spec.get("wires", []):
        feeds[(w["to"], w.get("port", "in"))] = w["from"]
    order, seen = [], set()

    def visit(nid, stack=()):
        if nid in stack:
            raise ValueError("the node graph has a loop")
        if nid in seen:
            return
        n = nodes.get(nid)
        if n is None:
            raise ValueError(f"missing node {nid}")
        for port in NODE_PORTS.get(n["type"], []):
            src = feeds.get((nid, port))
            if src is None:
                raise ValueError(f"'{n.get('name') or n['type']}' needs something connected to its {port} input")
            visit(src, stack + (nid,))
        seen.add(nid)
        order.append(nid)
    visit(target)
    uses: dict = {}
    for nid in order:
        for port in NODE_PORTS.get(nodes[nid]["type"], []):
            uses[feeds[(nid, port)]] = uses.get(feeds[(nid, port)], 0) + 1
    ins, fil, outs, n_in = [], [], {}, [0]

    def add_input(args):
        ins.extend(args)
        n_in[0] += 1
        return n_in[0] - 1

    def take(src):                                      # a label for one use of src's output (split when shared)
        q = outs[src]
        return q.pop(0)

    blank = f"color=c=black@0.0:s={W}x{H}:r={fps}:d={dur},format=rgba"
    for nid in order:
        n = nodes[nid]
        p = n.get("params", {})
        ty = n["type"]
        lab = f"n{len(outs)}"
        if ty == "media":
            src = str(resolve(p["src"], project))
            if core.kind_of(src) == "image":
                i = add_input(["-loop", "1", "-framerate", str(fps), "-t", str(dur), "-i", src])
            else:
                start = float(p.get("in", 0)) + (at or 0)
                i = add_input(["-stream_loop", "-1", "-ss", f"{start:.3f}", "-t", str(dur), "-i", src])
            fit = "increase" if p.get("fill", True) else "decrease"
            f = (f"[{i}:v]scale={W}:{H}:force_original_aspect_ratio={fit},{'crop=' + str(W) + ':' + str(H) + ',' if fit == 'increase' else ''}"
                 f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1,fps={fps},format=rgba")
        elif ty == "color":
            f = f"color=c={p.get('color', '#202020')}:s={W}x{H}:r={fps}:d={dur},format=rgba"
        elif ty == "gradient":
            img = _background({"background": [p.get("from", "#0b1020"), p.get("to", "#2a3a8f"), *(["horizontal"] if p.get("horizontal") else [])]}, W, H, project)
            gp = tmp / f"{lab}.png"
            img.save(gp)
            i = add_input(["-loop", "1", "-framerate", str(fps), "-t", str(dur), "-i", str(gp)])
            f = f"[{i}:v]format=rgba"
        elif ty == "text":
            ti = text_image(p.get("text", "Title"), p.get("size", round(H / 9)), p.get("color", "#ffffff"), p.get("bold", True),
                            p.get("font", "Segoe UI"), p.get("bg"), int(p.get("pad", 0)), "center", p.get("shadow", True))
            canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            cx, cy = float(p.get("x", 0.5)) * W, float(p.get("y", 0.5)) * H
            canvas.alpha_composite(ti, (int(cx - ti.width / 2), int(cy - ti.height / 2)))
            tp = tmp / f"{lab}.png"
            canvas.save(tp)
            i = add_input(["-loop", "1", "-framerate", str(fps), "-t", str(dur), "-i", str(tp)])
            f = f"[{i}:v]format=rgba"
        elif ty == "blur":
            f = f"[{take(feeds[(nid, 'in')])}]gblur=sigma={float(p.get('radius', 8)):.2f}"
        elif ty == "grade":
            f = f"[{take(feeds[(nid, 'in')])}]format=rgba{grade_filter(p.get('grade') or p, tmp, lab) or ',null'}"
        elif ty == "transform":
            s, rot, op = float(p.get("scale", 1)), float(p.get("rotate", 0)), float(p.get("opacity", 1))
            x, y = float(p.get("x", 0.5)), float(p.get("y", 0.5))
            body = f"[{take(feeds[(nid, 'in')])}]scale=w='max(2,trunc(iw*{s:.4f}/2)*2)':h=-2,format=rgba"
            if abs(rot) > 0.01:
                body += f",rotate={math.radians(rot):.5f}:c=black@0:ow='hypot(iw,ih)':oh=ow"
            if op < 0.999:
                body += f",colorchannelmixer=aa={op:.3f}"
            fil.append(body + f"[{lab}t]")
            fil.append(f"{blank}[{lab}b]")
            f = f"[{lab}b][{lab}t]overlay=x='{x:.4f}*W-w/2':y='{y:.4f}*H-h/2':format=auto"
        elif ty == "key":
            f = (f"[{take(feeds[(nid, 'in')])}]format=rgba,colorkey=color={p.get('color', '#00ff00')}:"
                 f"similarity={float(p.get('similarity', 0.3)):.3f}:blend={float(p.get('blend', 0.08)):.3f}")
        elif ty == "mask":
            m = Image.new("L", (W, H), 0)
            d = ImageDraw.Draw(m)
            cx, cy, mw, mh = (float(p.get(k, dv)) for k, dv in (("x", 0.5), ("y", 0.5), ("w", 0.6), ("h", 0.6)))
            box = ((cx - mw / 2) * W, (cy - mh / 2) * H, (cx + mw / 2) * W, (cy + mh / 2) * H)
            (d.ellipse if p.get("shape", "ellipse") == "ellipse" else d.rectangle)(box, fill=255)
            if float(p.get("feather", 0.05)) > 0:
                m = m.filter(ImageFilter.GaussianBlur(float(p.get("feather", 0.05)) * min(W, H)))
            if p.get("invert"):
                m = ImageOps.invert(m)
            mp = tmp / f"{lab}.png"
            m.convert("RGB").save(mp)
            i = add_input(["-loop", "1", "-framerate", str(fps), "-t", str(dur), "-i", str(mp)])
            fil.append(f"[{i}:v]format=gray[{lab}m]")
            f = f"[{take(feeds[(nid, 'in')])}]format=rgba[{lab}i];[{lab}i][{lab}m]alphamerge"
        elif ty == "merge":
            bg, fg = take(feeds[(nid, "bg")]), take(feeds[(nid, "fg")])
            mode, op = p.get("mode", "over"), float(p.get("opacity", 1))
            if mode == "over":
                if op < 0.999:
                    fil.append(f"[{fg}]colorchannelmixer=aa={op:.3f}[{lab}f]")
                    fg = f"{lab}f"
                f = f"[{bg}][{fg}]overlay=format=auto"
            else:
                f = f"[{bg}]format=gbrap[{lab}a];[{fg}]format=gbrap[{lab}c];[{lab}a][{lab}c]blend=all_mode={BLEND_MODES.get(mode, 'normal')}:all_opacity={op:.3f},format=rgba"
        elif ty == "output":
            f = f"[{take(feeds[(nid, 'in')])}]null"
        else:
            raise ValueError(f"unknown node type {ty}")
        k = uses.get(nid, 1 if nid == target else 0)
        if k > 1:
            fil.append(f + f",split={k}" + "".join(f"[{lab}_{j}]" for j in range(k)))
            outs[nid] = [f"{lab}_{j}" for j in range(k)]
        else:
            fil.append(f + f"[{lab}]")
            outs[nid] = [lab]
    return ins, fil, outs[target][0]


def render_nodes(spec: dict, output: str, project: str | None = None, node: str | None = None) -> dict:
    """Render the node graph (from its Output node, or from `node`) to MP4 / GIF / PNG still."""
    target = node or next((n["id"] for n in spec.get("nodes", []) if n["type"] == "output"), None)
    if not target:
        raise ValueError("add an Output node and connect it")
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="dp-nodes-"))
    out = out_path(output, project)
    still = out.suffix.lower() in (".png", ".jpg")
    ins, fil, last = _node_graph(spec, target, project, tmp, float(spec.get("still_at", 0)) if still else None)
    fps, dur = int(spec.get("fps", 30)), float(spec.get("duration", 5))
    script = tmp / "graph.txt"
    if still:
        script.write_text(";\n".join(fil + [f"[{last}]null[final]"]), encoding="utf-8")
        _run_ff([*ins, "-/filter_complex", str(script), "-map", "[final]", "-frames:v", "1", str(out)], cwd=str(tmp))
    elif out.suffix.lower() == ".gif":
        script.write_text(";\n".join(fil + [f"[{last}]fps={min(fps, 15)},scale={min(int(spec.get('width', 1280)), 640)}:-1,split[g1][g2];[g1]palettegen[pl];[g2][pl]paletteuse[final]"]), encoding="utf-8")
        _run_ff([*ins, "-/filter_complex", str(script), "-map", "[final]", "-t", str(dur), str(out)], cwd=str(tmp))
    else:
        script.write_text(";\n".join(fil + [f"[{last}]format=yuv420p[final]"]), encoding="utf-8")
        _run_ff([*ins, "-/filter_complex", str(script), "-map", "[final]", "-c:v", "libx264", "-preset", spec.get("preset", "veryfast"),
                 "-crf", "20", *X264_LIGHT, "-r", str(fps), "-t", str(dur), "-movflags", "+faststart", str(out)], cwd=str(tmp))
    return {"ok": True, "path": str(out), "duration": dur}


def nodes_preview(spec: dict, t: float, project: str | None = None, node: str | None = None, width: int = 640) -> str:
    """One frame of the graph (or of one node) at time t, as a small JPEG data URL."""
    s = {**spec, "still_at": t, "duration": max(0.2, float(spec.get("duration", 5)))}
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="dp-np-"))
    r = render_nodes(s, str(tmp / "frame.png"), project, node)
    img = Image.open(r["path"]).convert("RGBA")
    bg = Image.new("RGBA", img.size, (40, 44, 52, 255))       # show transparency as dark grey
    bg.alpha_composite(img)
    bg = bg.convert("RGB")
    bg.thumbnail((width, width))
    b = io.BytesIO()
    bg.save(b, "JPEG", quality=82)
    return data_url(b.getvalue(), "image/jpeg")


# ------------------------------------------------------------------ vector boolean operations

def vector_boolean(op: str, shapes: list[list[list[list[float]]]]) -> list[list[list[float]]]:
    """unite | subtract | intersect | exclude on polygons. shapes = [[outer ring, hole, ...], ...] (bottom first).
    subtract takes the shapes on top away from the bottom one. Returns rings (outlines and holes)."""
    from functools import reduce
    from shapely.geometry import MultiPolygon, Polygon
    from shapely.ops import unary_union
    polys = []
    for rings in shapes:
        rings = [r for r in rings if len(r) >= 3]
        if rings:
            polys.append(Polygon(rings[0], rings[1:]).buffer(0))
    if len(polys) < 2:
        raise ValueError("pick at least two closed shapes")
    if op == "unite":
        g = unary_union(polys)
    elif op == "subtract":
        g = polys[0].difference(unary_union(polys[1:]))
    elif op == "intersect":
        g = reduce(lambda a, b: a.intersection(b), polys)
    elif op == "exclude":
        g = reduce(lambda a, b: a.symmetric_difference(b), polys)
    else:
        raise ValueError(f"unknown operation {op}")
    g = g.simplify(0.25, preserve_topology=True)
    parts = list(g.geoms) if hasattr(g, "geoms") else [g]
    out = []
    for p in parts:
        if isinstance(p, (Polygon, MultiPolygon)) and not p.is_empty and p.area > 0.5:
            out.append([[round(x, 2), round(y, 2)] for x, y in list(p.exterior.coords)[:-1]])
            out.extend([[round(x, 2), round(y, 2)] for x, y in list(h.coords)[:-1]] for h in p.interiors)
    return out


# ------------------------------------------------------------------ captions

def timeline_starts(spec: dict, project: str | None = None) -> list[tuple[float, float]]:
    """(start, length) of every main-track clip on the timeline, the same way render_video places them."""
    out, t, prev = [], 0.0, None
    for c in spec.get("clips", []):
        if c.get("color") or core.kind_of(str(c.get("src", ""))) == "image":
            dur = float(c.get("duration", 3))
        else:
            src = str(resolve(c["src"], project))
            dur = max(0.1, float(c.get("out") or probe(src)["duration"]) - float(c.get("in", 0)))
        dur /= float(c.get("speed", 1))
        tr = c.get("transition") if prev is not None else None
        tr = {"type": tr} if isinstance(tr, str) else tr
        td = max(0.0, min(float(tr.get("duration", 0.8)), prev - 0.05, dur - 0.05)) if tr and tr.get("type", "none") != "none" else 0.0
        t = max(0.0, t - td)
        out.append((t, dur))
        t += dur
        prev = dur
    return out


def auto_captions(spec: dict, project: str | None = None, language: str = "auto", include_audio: bool = False,
                  style: dict | None = None) -> list[dict]:
    """Caption overlays for a video timeline from the speech in its clips (and audio items marked "voice",
    or all audio items with include_audio). Offline Whisper."""
    from .. import media
    H = int(spec.get("height", 1080))
    look = {"size": max(18, round(H / 17)), "color": "#ffffff", "bg": "#000000b3", "pad": max(6, round(H / 70)), "x": "center",
            "y": "bottom", "fade": 0.08, "bold": True, "shadow": False, **(style or {})}
    caps: list[dict] = []
    for c, (st, _) in zip(spec.get("clips", []), timeline_starts(spec, project)):
        if c.get("color") or c.get("mute") or core.kind_of(str(c.get("src", ""))) != "video":
            continue
        src = str(resolve(c["src"], project))
        if not probe(src)["audio"]:
            continue
        a = float(c.get("in", 0))
        length = float(c.get("out") or probe(src)["duration"]) - a
        sp = float(c.get("speed", 1))
        for sg in media.caption_segments(src, language, a, length):
            caps.append({**look, "text": sg["text"], "start": round(st + sg["start"] / sp, 2), "end": round(st + sg["end"] / sp, 2), "caption": True})
    for m in spec.get("audio", []):
        if not (include_audio or m.get("voice")):
            continue
        a = float(m.get("in", 0))
        for sg in media.caption_segments(str(resolve(m["src"], project)), language, a, (float(m["out"]) - a) if m.get("out") else None):
            caps.append({**look, "text": sg["text"], "start": round(float(m.get("start", 0)) + sg["start"], 2),
                         "end": round(float(m.get("start", 0)) + sg["end"], 2), "caption": True})
    caps.sort(key=lambda o: o["start"])
    for x, y in zip(caps, caps[1:]):     # never show two captions at once
        x["end"] = min(x["end"], y["start"])
    return caps


def write_srt(captions: list[dict], output: str, project: str | None = None) -> dict:
    def ts(t: float) -> str:
        ms = int(round(t * 1000))
        return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"
    lines = [f"{i}\n{ts(c['start'])} --> {ts(c['end'])}\n{c['text']}\n" for i, c in enumerate(captions, 1)]
    return save_text("\n".join(lines), output, project)


# ------------------------------------------------------------------ motion graphics (keyframes)

EASE = {
    "linear": lambda u: u,
    "in": lambda u: u * u * u,
    "out": lambda u: 1 - (1 - u) ** 3,
    "ease": lambda u: u * u * (3 - 2 * u),
    "back": lambda u: 1 + 2.70158 * (u - 1) ** 3 + 1.70158 * (u - 1) ** 2,
    "bounce": lambda u: 1 - abs(math.cos(u * math.pi * 2.5)) * (1 - u) ** 2,
    "elastic": lambda u: 1 if u >= 1 else 1 - math.cos(u * math.pi * 4.5) * math.exp(-6 * u),
}


def value_at(v, t: float, ease: str = "ease"):
    """A property is a constant or keyframes [[time, value], ...] (optionally [time, value, ease])."""
    if not isinstance(v, list) or not v or not isinstance(v[0], list):
        return v
    if t <= v[0][0]:
        return v[0][1]
    for a, b in zip(v, v[1:]):
        if a[0] <= t <= b[0]:
            u = (t - a[0]) / max(1e-6, b[0] - a[0])
            e = EASE.get(b[2] if len(b) > 2 else ease, EASE["ease"])(u)
            if isinstance(a[1], str):
                ca, cb = color(a[1]), color(b[1])
                return tuple(int(x + (y - x) * e) for x, y in zip(ca, cb))
            return a[1] + (b[1] - a[1]) * e
    return v[-1][1]


@lru_cache(maxsize=128)
def _path_samples(pts: tuple) -> tuple:
    """A smooth curve through the points (Catmull-Rom), sampled with cumulative lengths."""
    P = [pts[0]] + list(pts) + [pts[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(16):
            u = k / 16
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * u + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * u * u +
                                    (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * u ** 3) for j in (0, 1)))
    out.append(tuple(pts[-1]))
    lens = [0.0]
    for a, b in zip(out, out[1:]):
        lens.append(lens[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    return tuple(out), tuple(lens)


def path_point(pts, u: float) -> tuple[float, float, float]:
    """(x, y, angle in degrees) at fraction u (0..1) of the path's length."""
    if len(pts) < 2:
        return pts[0][0], pts[0][1], 0.0
    samples, lens = _path_samples(tuple(tuple(map(float, p)) for p in pts))
    target = max(0.0, min(1.0, u)) * lens[-1]
    for i in range(1, len(lens)):
        if lens[i] >= target:
            a, b = samples[i - 1], samples[i]
            seg = max(1e-6, lens[i] - lens[i - 1])
            k = (target - lens[i - 1]) / seg
            return a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
    return samples[-1][0], samples[-1][1], 0.0


def _sprite(layer: dict, project: str | None, W: int, H: int) -> Image.Image:
    ty = layer.get("type", "text")
    if ty == "text":
        return text_image(layer.get("text", "Text"), layer.get("size", 96), layer.get("color", "#ffffff"),
                          layer.get("bold", True), layer.get("font", "Segoe UI"), layer.get("bg"), int(layer.get("pad", 0)),
                          layer.get("align", "center"), layer.get("shadow", False))
    if ty == "image":
        img = Image.open(resolve(layer["src"], project)).convert("RGBA")
        if layer.get("w"):
            w = int(layer["w"])
            img = img.resize((w, max(1, int(img.height * w / img.width))), Image.LANCZOS)
        return img
    w, h = int(layer.get("w", 200)), int(layer.get("h", 200))
    img = Image.new("RGBA", (w + 4, h + 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    fill = color(layer.get("color", "#ff7a1a")) if not isinstance(layer.get("color"), list) else color("#ffffff")
    stroke = color(layer["stroke"]) if layer.get("stroke") else None
    sw = int(layer.get("stroke_width", 0))
    box = (2, 2, w + 1, h + 1)
    if ty == "ellipse":
        d.ellipse(box, fill=None if layer.get("outline_only") else fill, outline=stroke, width=sw)
    elif ty == "rect":
        d.rounded_rectangle(box, radius=int(layer.get("radius", 0)), fill=None if layer.get("outline_only") else fill,
                            outline=stroke, width=sw)
    elif ty == "line":
        d.line((2, h // 2 + 2, w + 1, h // 2 + 2), fill=fill, width=max(2, h))
    elif ty == "star":
        cx, cy, r1, r2 = w / 2 + 2, h / 2 + 2, min(w, h) / 2, min(w, h) / 4.5
        pts = [(cx + (r1 if k % 2 == 0 else r2) * math.sin(k * math.pi / 5),
                cy - (r1 if k % 2 == 0 else r2) * math.cos(k * math.pi / 5)) for k in range(10)]
        d.polygon(pts, fill=fill, outline=stroke)
    elif ty == "triangle":
        d.polygon([(w / 2 + 2, 2), (w + 1, h + 1), (2, h + 1)], fill=fill, outline=stroke)
    return img


def _background(spec: dict, W: int, H: int, project: str | None) -> Image.Image:
    bg = spec.get("background", "#101418")
    if isinstance(bg, list):                       # vertical gradient [top, bottom] or [c1, c2, "horizontal"]
        c1, c2 = color(bg[0]), color(bg[1])
        horiz = len(bg) > 2 and bg[2] == "horizontal"
        n = W if horiz else H
        strip = Image.new("RGBA", (n, 1) if horiz else (1, n))
        for i in range(n):
            u = i / max(1, n - 1)
            strip.putpixel((i, 0) if horiz else (0, i), tuple(int(a + (b - a) * u) for a, b in zip(c1, c2)))
        return strip.resize((W, H))
    if isinstance(bg, str) and (bg.lower().endswith((".png", ".jpg", ".jpeg", ".webp"))):
        return ImageOps.fit(Image.open(resolve(bg, project)).convert("RGBA"), (W, H))
    return Image.new("RGBA", (W, H), color(bg))


def layer_effects(s: Image.Image, fx: dict, t: float = 0, ease: str = "ease") -> Image.Image:
    """Layer effects for motion graphics (the layer stays centred): blur, glow, shadow, stroke, tint.
    fx: {"blur": px, "glow": {"color", "size", "strength"}, "shadow": {"color", "dx", "dy", "blur", "opacity"},
         "stroke": {"color", "width"}, "tint": {"color", "amount"}}. blur and glow size can be keyframes."""
    blur = float(value_at(fx.get("blur", 0), t, ease) or 0)
    glow, sh, st, tint = fx.get("glow"), fx.get("shadow"), fx.get("stroke"), fx.get("tint")
    gsize = float(value_at(glow.get("size", 12), t, ease)) if glow else 0
    pad = int(max(blur * 3, gsize * 3, (abs(float(sh.get("dx", 8))) + abs(float(sh.get("dy", 8))) + float(sh.get("blur", 10)) * 3) if sh else 0,
                  float(st.get("width", 4)) + 2 if st else 0)) + 2
    W, H = s.width + 2 * pad, s.height + 2 * pad
    base = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    base.alpha_composite(s, (pad, pad))
    if tint:
        r, g, b, _ = color(tint.get("color", "#ff7a1a"))
        k = max(0.0, min(1.0, float(tint.get("amount", 0.5))))
        col = Image.new("RGBA", base.size, (r, g, b, 255))
        mixed = Image.blend(base.convert("RGBA"), col, k)
        mixed.putalpha(base.getchannel("A"))
        base = mixed
    alpha = base.getchannel("A")
    out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    if sh:
        r, g, b, _ = color(sh.get("color", "#000000"))
        a = alpha.filter(ImageFilter.GaussianBlur(float(sh.get("blur", 10)))).point(lambda v: int(v * float(sh.get("opacity", 0.6))))
        layer = Image.new("RGBA", (W, H), (r, g, b, 0))
        layer.putalpha(a)
        out = ImageChops_offset(out, layer, int(float(sh.get("dx", 8))), int(float(sh.get("dy", 8))))
    if glow and gsize > 0:
        r, g, b, _ = color(glow.get("color", "#ffd27a"))
        a = alpha.filter(ImageFilter.GaussianBlur(gsize)).point(lambda v: min(255, int(v * float(glow.get("strength", 1.6)))))
        layer = Image.new("RGBA", (W, H), (r, g, b, 0))
        layer.putalpha(a)
        out.alpha_composite(layer)
    if st:
        r, g, b, _ = color(st.get("color", "#ffffff"))
        wdt = max(1, int(float(st.get("width", 4))))
        a = alpha.filter(ImageFilter.MaxFilter(wdt * 2 + 1))
        layer = Image.new("RGBA", (W, H), (r, g, b, 0))
        layer.putalpha(a)
        out.alpha_composite(layer)
    out.alpha_composite(base)
    if blur > 0.05:
        out = out.filter(ImageFilter.GaussianBlur(blur))
    return out


def ImageChops_offset(dst: Image.Image, layer: Image.Image, dx: int, dy: int) -> Image.Image:
    """Composite `layer` shifted by (dx, dy) onto dst (both the same size)."""
    tmp = Image.new("RGBA", dst.size, (0, 0, 0, 0))
    tmp.alpha_composite(layer.crop((max(0, -dx), max(0, -dy), layer.width - max(0, dx), layer.height - max(0, dy))), (max(0, dx), max(0, dy)))
    out = dst.copy()
    out.alpha_composite(tmp)
    return out


def motion_frame(spec: dict, t: float, project: str | None = None, cache: dict | None = None,
                 base: Image.Image | None = None, boxes: list | None = None) -> Image.Image:
    W, H = int(spec.get("width", 1920)), int(spec.get("height", 1080))
    cache = {} if cache is None else cache
    frame = (base or _background(spec, W, H, project)).copy()
    for i, L in enumerate(spec.get("layers", [])):
        if L.get("hidden") or not (float(L.get("start", 0)) <= t <= float(L.get("end", 1e9))):
            continue
        ease = L.get("ease", "ease")
        lt = t - float(L.get("start", 0)) if L.get("relative") else t
        key = (i, json.dumps({k: v for k, v in L.items() if k in ("type", "text", "size", "color", "font", "bold", "src",
                                                                    "w", "h", "radius", "stroke", "stroke_width", "bg",
                                                                    "pad", "shadow", "align", "outline_only")}))
        if key not in cache:
            cache[key] = _sprite(L, project, W, H)
        spr = cache[key]
        col = value_at(L.get("color"), lt, ease) if isinstance(L.get("color"), list) else None
        if col is not None:                       # animated colour: tint the sprite
            tint = Image.new("RGBA", spr.size, col)
            tint.putalpha(spr.getchannel("A"))
            spr = tint
        sc = float(value_at(L.get("scale", 1), lt, ease))
        sx = sc * float(value_at(L.get("scale_x", 1), lt, ease))
        sy = sc * float(value_at(L.get("scale_y", 1), lt, ease))
        rot = float(value_at(L.get("rotation", 0), lt, ease))
        mirror_x = mirror_y = False
        if L.get("flip_y") is not None:            # 3D turn around the vertical axis (card flip)
            cy = math.cos(math.radians(float(value_at(L["flip_y"], lt, ease))))
            sx *= abs(cy); mirror_x = cy < 0
        if L.get("flip_x") is not None:            # 3D turn around the horizontal axis
            cx = math.cos(math.radians(float(value_at(L["flip_x"], lt, ease))))
            sy *= abs(cx); mirror_y = cx < 0
        path_xy = None
        if L.get("path") and len(L["path"]) >= 2:  # follow a motion path
            st, en = float(L.get("start", 0)), float(L.get("end", spec.get("duration", 5)))
            prog = L.get("progress")
            u = float(value_at(prog, lt, ease)) if prog is not None else EASE.get(ease, EASE["ease"])(max(0.0, min(1.0, (t - st) / max(1e-6, en - st))))
            px, py, ang = path_point(L["path"], u)
            path_xy = (px, py)
            if L.get("orient"):
                rot += ang
        op = max(0.0, min(1.0, float(value_at(L.get("opacity", 1), lt, ease))))
        if op <= 0.003 or sx <= 0.003 or sy <= 0.003:
            continue
        s = spr
        if mirror_x:
            s = ImageOps.mirror(s)
        if mirror_y:
            s = ImageOps.flip(s)
        if sx <= 0.003 or sy <= 0.003:
            continue
        if abs(sx - 1) > 0.002 or abs(sy - 1) > 0.002:
            s = s.resize((max(1, int(s.width * sx)), max(1, int(s.height * sy))), Image.BILINEAR)
        if abs(rot) > 0.05:
            s = s.rotate(-rot, Image.BICUBIC, expand=True)
        if op < 0.999:
            a = s.getchannel("A").point(lambda p: int(p * op))
            s = s.copy()
            s.putalpha(a)
        reveal = L.get("reveal")                   # wipe-on: fraction of width shown, keyframed 0..1
        if reveal is not None:
            r = max(0.0, min(1.0, float(value_at(reveal, lt, ease))))
            mask = Image.new("L", s.size, 0)
            ImageDraw.Draw(mask).rectangle((0, 0, int(s.width * r), s.height), fill=255)
            s = s.copy()
            s.putalpha(Image.composite(s.getchannel("A"), mask, mask))
        if L.get("fx"):
            s = layer_effects(s, L["fx"], lt, ease)
        if path_xy:
            x, y = path_xy
        else:
            x = float(value_at(L.get("x", W / 2), lt, ease))
            y = float(value_at(L.get("y", H / 2), lt, ease))
        frame.alpha_composite(s, (int(x - s.width / 2), int(y - s.height / 2)))
        if boxes is not None:
            boxes.append({"i": i, "x": round(x - s.width / 2), "y": round(y - s.height / 2), "w": s.width, "h": s.height})
    return frame


def render_motion(spec: dict, output: str, project: str | None = None) -> dict:
    """Keyframed motion graphics -> MP4 (or .gif / .png still). See SPEC_HELP['motion']."""
    W, H = int(spec.get("width", 1920)), int(spec.get("height", 1080))
    fps, dur = int(spec.get("fps", 30)), float(spec.get("duration", 5))
    out = out_path(output, project)
    cache: dict = {}
    base = _background(spec, W, H, project)
    if out.suffix.lower() == ".png":
        motion_frame(spec, float(spec.get("still_at", dur / 2)), project, cache, base).save(out)
        return {"ok": True, "path": str(out)}
    args = [_ff(), "-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{W}x{H}", "-r", str(fps), "-i", "-"]
    if spec.get("audio"):
        args += ["-i", str(resolve(spec["audio"], project))]
    if out.suffix.lower() == ".gif":
        args += ["-vf", f"fps={min(fps, 20)},scale={min(W, 800)}:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse"]
    else:
        args += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", *X264_LIGHT, "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
        if spec.get("audio"):
            args += ["-c:a", "aac", "-shortest", "-af", f"afade=t=out:st={max(0, dur - 1)}:d=1"]
    args.append(str(out))
    log = tempfile.TemporaryFile()
    p = subprocess.Popen(args, stdin=subprocess.PIPE, stderr=log, creationflags=NOWIN)
    try:
        try:
            for k in range(int(dur * fps)):
                fr = motion_frame(spec, k / fps, project, cache, base).convert("RGB")
                for y0 in range(0, H, 120):            # small bands: low peak memory on small PCs
                    p.stdin.write(fr.crop((0, y0, W, min(H, y0 + 120))).tobytes())
                del fr
            p.stdin.close()
        except OSError:
            pass                                    # FFmpeg stopped: its log says why
        if p.wait(timeout=600):
            log.seek(0)
            raise RuntimeError("FFmpeg: " + log.read().decode(errors="replace")[-600:])
    finally:
        if p.poll() is None:
            p.kill()
    return {"ok": True, "path": str(out), "duration": dur, "frames": int(dur * fps), "size": f"{W}x{H}"}


_mcache: dict = {}


def motion_preview(spec: dict, t: float, project: str | None = None, width: int = 960) -> dict:
    """A preview frame plus where every layer is (for the editor's handles)."""
    if len(_mcache) > 200:
        _mcache.clear()
    boxes: list = []
    img = motion_frame(spec, t, project, _mcache, None, boxes).convert("RGB")
    img.thumbnail((width, width))
    b = io.BytesIO()
    img.save(b, "JPEG", quality=80)
    return {"img": data_url(b.getvalue(), "image/jpeg"), "boxes": boxes}


# ------------------------------------------------------------------ audio

def audio_fx(fx: dict | None) -> str:
    """Effects rack as an FFmpeg filter chain (leading comma, or '' when there is nothing to do).
    fx: eq_low / eq_mid / eq_high (dB, -12..12), compress (0..1), reverb (0..1), denoise (bool or 0..1),
    lowcut (Hz), pitch (semitones, -12..12), gain (dB)."""
    if not fx:
        return ""
    parts = ["aresample=48000"]
    if fx.get("denoise"):
        parts.append(f"afftdn=nr={10 + 20 * (1 if fx['denoise'] is True else float(fx['denoise'])):.0f}:nf=-30")
    if fx.get("lowcut"):
        parts.append(f"highpass=f={float(fx['lowcut']):.0f}")
    for key, freq, kind in (("eq_low", 120, "lowshelf"), ("eq_mid", 1000, "equalizer"), ("eq_high", 8000, "highshelf")):
        g = float(fx.get(key) or 0)
        if g:
            parts.append(f"{kind}=f={freq}:g={g:.1f}" + (":t=q:w=1" if kind == "equalizer" else ""))
    if fx.get("compress"):
        a = max(0.0, min(1.0, float(fx["compress"])))
        parts.append(f"acompressor=threshold={10 ** ((-10 - 20 * a) / 20):.4f}:ratio={2 + 6 * a:.1f}:attack=5:release=150:makeup={1 + 3 * a:.2f}")
    if fx.get("pitch"):
        k = 2 ** (max(-12.0, min(12.0, float(fx["pitch"]))) / 12)
        parts.append(f"asetrate={48000 * k:.0f},aresample=48000,atempo={1 / k:.5f}")
    if fx.get("reverb"):
        r = max(0.0, min(1.0, float(fx["reverb"])))
        parts.append(f"aecho=0.85:0.85:{40 + 60 * r:.0f}|{90 + 120 * r:.0f}|{150 + 200 * r:.0f}:{0.25 * r + 0.05:.2f}|{0.18 * r + 0.03:.2f}|{0.12 * r + 0.02:.2f}")
    if fx.get("gain"):
        parts.append(f"volume={float(fx['gain']):.1f}dB")
    return "," + ",".join(parts) if len(parts) > 1 else ""


def render_audio(spec: dict, output: str, project: str | None = None) -> dict:
    """Clips on a timeline -> one mixed audio file (wav / mp3 / m4a). See SPEC_HELP['audio']."""
    ins, fil, labels = [], [], []
    for i, c in enumerate(spec.get("clips", [])):
        src = str(resolve(c["src"], project))
        a = float(c.get("in", 0))
        ins += ["-ss", str(a), *(["-t", str(float(c["out"]) - a)] if c.get("out") else []), "-i", src]
        f = f"[{i}:a]volume={c.get('volume', 1)}{audio_fx(c.get('fx'))}"
        if c.get("speed", 1) != 1:
            f += f",atempo={min(2, max(0.5, float(c['speed'])))}"
        if c.get("fade_in"):
            f += f",afade=t=in:st=0:d={c['fade_in']}"
        if c.get("fade_out"):
            length = (float(c["out"]) - a) if c.get("out") else probe(src)["duration"] - a
            f += f",afade=t=out:st={max(0, length - float(c['fade_out']))}:d={c['fade_out']}"
        if c.get("reverse"):
            f += ",areverse"
        f += f",adelay={int(float(c.get('start', 0)) * 1000)}:all=1[a{i}]"
        fil.append(f)
        labels.append(f"[a{i}]")
    if not labels:
        raise ValueError("no audio clips")
    mix = "".join(labels) + f"amix=inputs={len(labels)}:normalize=0:duration=longest"
    if spec.get("normalize", True):
        mix += ",loudnorm=I=-16:TP=-1.5:LRA=11"
    fil.append(mix + "[out]")
    out = out_path(output, project)
    codec = {".mp3": ["-c:a", "libmp3lame", "-b:a", "192k"], ".m4a": ["-c:a", "aac", "-b:a", "192k"]}.get(
        out.suffix.lower(), ["-c:a", "pcm_s16le"])
    _run_ff([*ins, "-filter_complex", ";".join(fil), "-map", "[out]", "-ar", "48000", *codec, str(out)])
    return {"ok": True, "path": str(out), "duration": probe(str(out))["duration"]}


def waveform(path: str, points: int = 1200) -> dict:
    """Peaks for drawing a waveform."""
    r = subprocess.run([_ff(), "-v", "error", "-i", str(path), "-ac", "1", "-ar", "4000", "-f", "s16le", "-"],
                       capture_output=True, timeout=120, creationflags=NOWIN, stdin=subprocess.DEVNULL)
    import array
    a = array.array("h", r.stdout[: len(r.stdout) // 2 * 2])
    n = len(a)
    step = max(1, n // points)
    peaks = [round(max((abs(x) for x in a[i:i + step]), default=0) / 32768, 3) for i in range(0, n, step)]
    return {"peaks": peaks, "duration": round(n / 4000, 3)}


def tone(output: str, project: str | None = None, seconds: float = 8, kind: str = "pad") -> dict:
    """Make a simple music bed / sound effect from nothing (no samples needed)."""
    gens = {
        "pad": f"sine=f=220:d={seconds},volume=0.25[a];sine=f=277.18:d={seconds},volume=0.2[b];sine=f=329.63:d={seconds},volume=0.2[c];[a][b][c]amix=3:normalize=0,tremolo=f=0.5:d=0.3,volume=1.6,afade=t=in:d=1,alimiter=limit=0.9",
        "pulse": f"sine=f=110:d={seconds},volume=0.7,tremolo=f=4:d=0.9",
        "whoosh": f"anoisesrc=d={seconds}:c=pink:a=0.4,bandpass=f=1200:w=900,afade=t=in:d={seconds / 2},afade=t=out:st={seconds / 2}:d={seconds / 2}",
        "beep": f"sine=f=880:d={seconds},volume=0.5",
        "noise": f"anoisesrc=d={seconds}:c=brown:a=0.3",
    }
    out = out_path(output, project)
    raw = out.with_name(out.stem + ".raw.wav")
    _run_ff(["-f", "lavfi", "-i", gens.get(kind, gens["pad"]), "-ar", "48000", str(raw)])
    # measure the loudest peak, then bring it to -3 dB so generated sounds sit at a usable level
    r = subprocess.run([_ff(), "-nostdin", "-hide_banner", "-i", str(raw), "-af", "volumedetect", "-f", "null", "-"],
                       capture_output=True, text=True, timeout=120, creationflags=NOWIN, stdin=subprocess.DEVNULL)
    m = re.search(r"max_volume:\s*(-?[\d.]+) dB", r.stderr or "")
    gain = min(40.0, -3.0 - float(m.group(1))) if m else 0.0
    _run_ff(["-i", str(raw), "-af", f"volume={gain:.2f}dB", "-ar", "48000", str(out)])
    raw.unlink(missing_ok=True)
    return {"ok": True, "path": str(out), "gain_db": round(gain, 1)}


# ------------------------------------------------------------------ photo

def photo_edit(src: str | None, ops: list[dict], output: str, project: str | None = None) -> dict:
    """Pillow edit chain. src None = start from {'op':'canvas'}. See SPEC_HELP['photo']."""
    img = Image.open(resolve(src, project)).convert("RGBA") if src else Image.new("RGBA", (1920, 1080), (255, 255, 255, 255))
    for o in ops:
        op = o.get("op")
        if op == "canvas":
            img = Image.new("RGBA", (int(o.get("width", 1920)), int(o.get("height", 1080))), color(o.get("color", "#ffffff")))
        elif op == "resize":
            w = int(o.get("width") or img.width * float(o.get("height", img.height)) / img.height)
            h = int(o.get("height") or img.height * w / img.width)
            img = img.resize((w, h), Image.LANCZOS)
        elif op == "fit":
            img = ImageOps.fit(img, (int(o["width"]), int(o["height"])), Image.LANCZOS)
        elif op == "crop":
            img = img.crop((int(o["x"]), int(o["y"]), int(o["x"]) + int(o["width"]), int(o["y"]) + int(o["height"])))
        elif op == "rotate":
            img = img.rotate(-float(o.get("degrees", 90)), Image.BICUBIC, expand=True)
        elif op == "flip":
            img = ImageOps.mirror(img) if o.get("direction", "horizontal") == "horizontal" else ImageOps.flip(img)
        elif op in ("brightness", "contrast", "saturation", "sharpness"):
            enh = {"brightness": ImageEnhance.Brightness, "contrast": ImageEnhance.Contrast,
                   "saturation": ImageEnhance.Color, "sharpness": ImageEnhance.Sharpness}[op]
            a = img.getchannel("A")
            img = enh(img.convert("RGB")).enhance(float(o.get("value", 1.2))).convert("RGBA")
            img.putalpha(a)
        elif op == "blur":
            img = img.filter(ImageFilter.GaussianBlur(float(o.get("radius", 4))))
        elif op == "sharpen":
            img = img.filter(ImageFilter.UnsharpMask(2, int(o.get("amount", 120)), 3))
        elif op in ("grayscale", "sepia", "invert"):
            a = img.getchannel("A")
            rgb = img.convert("RGB")
            if op == "grayscale":
                rgb = ImageOps.grayscale(rgb).convert("RGB")
            elif op == "invert":
                rgb = ImageOps.invert(rgb)
            else:
                rgb = ImageOps.colorize(ImageOps.grayscale(rgb), "#2e1f0f", "#f3e2c4")
            img = rgb.convert("RGBA")
            img.putalpha(a)
        elif op == "grade":
            img = grade_image(img, {k: v for k, v in o.items() if k != "op"})
        elif op == "vignette":
            mask = Image.new("L", img.size, 0)
            ImageDraw.Draw(mask).ellipse((-img.width * 0.15, -img.height * 0.15, img.width * 1.15, img.height * 1.15), fill=255)
            mask = mask.filter(ImageFilter.GaussianBlur(min(img.size) / 6))
            dark = Image.new("RGBA", img.size, (0, 0, 0, int(255 * float(o.get("strength", 0.6)))))
            img = Image.composite(img, Image.alpha_composite(img, dark), mask)
        elif op == "gradient":
            g = _background({"background": [o.get("from", "#000000"), o.get("to", "#ffffff"),
                                             *(["horizontal"] if o.get("horizontal") else [])]}, *img.size, None)
            if float(o.get("opacity", 1)) < 1:
                g.putalpha(int(255 * float(o["opacity"])))
            img = Image.alpha_composite(img, g)
        elif op == "rect" or op == "ellipse":
            layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
            d = ImageDraw.Draw(layer)
            box = (int(o["x"]), int(o["y"]), int(o["x"]) + int(o["width"]), int(o["y"]) + int(o["height"]))
            fill = color(o.get("color", "#ff7a1a"))
            if op == "rect":
                d.rounded_rectangle(box, int(o.get("radius", 0)), fill=fill, outline=color(o["stroke"]) if o.get("stroke") else None,
                                    width=int(o.get("stroke_width", 0)))
            else:
                d.ellipse(box, fill=fill)
            img = Image.alpha_composite(img, layer)
        elif op == "text":
            ti = text_image(o.get("text", ""), o.get("size", 64), o.get("color", "#ffffff"), o.get("bold", True),
                            o.get("font", "Segoe UI"), o.get("bg"), int(o.get("pad", 0)), o.get("align", "left"), o.get("shadow", False))
            x = (img.width - ti.width) // 2 if o.get("x", "center") == "center" else int(o["x"])
            y = (img.height - ti.height) // 2 if o.get("y", "center") == "center" else int(o["y"])
            img.alpha_composite(ti, (x, y))
        elif op == "overlay":
            ov = Image.open(resolve(o["src"], project)).convert("RGBA")
            if o.get("width"):
                ov = ov.resize((int(o["width"]), int(ov.height * int(o["width"]) / ov.width)), Image.LANCZOS)
            if float(o.get("opacity", 1)) < 1:
                ov.putalpha(ov.getchannel("A").point(lambda p: int(p * float(o["opacity"]))))
            x = (img.width - ov.width) // 2 if o.get("x", "center") == "center" else int(o["x"])
            y = (img.height - ov.height) // 2 if o.get("y", "center") == "center" else int(o["y"])
            img.alpha_composite(ov, (x, y))
        elif op == "remove_white":                  # simple background removal for flat white backgrounds
            px = img.load()
            thr = int(o.get("threshold", 235))
            for yy in range(img.height):
                for xx in range(img.width):
                    r, g, b, a = px[xx, yy]
                    if r > thr and g > thr and b > thr:
                        px[xx, yy] = (r, g, b, 0)
        else:
            raise ValueError(f"unknown photo op: {op}")
    out = out_path(output, project)
    if out.suffix.lower() in (".jpg", ".jpeg"):
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.getchannel("A"))
        bg.save(out, quality=92)
    elif out.suffix.lower() == ".pdf":
        img.convert("RGB").save(out, resolution=150)
    else:
        img.save(out)
    return {"ok": True, "path": str(out), "size": f"{img.width}x{img.height}"}


# ------------------------------------------------------------------ PDF

def pdf_info(path: str) -> dict:
    from pypdf import PdfReader
    r = PdfReader(str(path))
    pages = [{"w": float(p.mediabox.width), "h": float(p.mediabox.height), "rotate": int(p.get("/Rotate", 0) or 0)} for p in r.pages]
    text = ""
    try:
        text = (r.pages[0].extract_text() or "")[:400] if r.pages else ""
    except Exception:  # noqa: BLE001
        pass
    return {"pages": len(pages), "sizes": pages, "first_text": text}


def pdf_page_image(path: str, page: int = 1, dpi: int = 72) -> str:
    r = subprocess.run([_gs(), "-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=png16m", f"-r{int(dpi)}",
                        "-dTextAlphaBits=4", "-dGraphicsAlphaBits=4", f"-dFirstPage={page}", f"-dLastPage={page}",
                        "-sOutputFile=-", str(path)], capture_output=True, timeout=60, creationflags=NOWIN, stdin=subprocess.DEVNULL)
    if not r.stdout:
        raise RuntimeError("could not render page: " + r.stderr.decode(errors="replace")[-300:])
    return data_url(r.stdout, "image/png")


def pdf_text(path: str) -> list[str]:
    from pypdf import PdfReader
    return [(p.extract_text() or "") for p in PdfReader(str(path)).pages]


def pdf_build(pages: list[dict], output: str, project: str | None = None, annotations: list[dict] | None = None,
              fields: dict | None = None) -> dict:
    """Make a PDF from pages of any PDFs or images, in any order, rotated as asked; then add notes.
    pages: [{"src": "a.pdf", "page": 1, "rotate": 90} | {"src": "photo.png"}]. Covers merge, split,
    extract, delete, reorder, rotate and images-to-PDF. fields: {"Name": "value", "Agree": true} fills the form."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import NameObject
    w = PdfWriter()
    readers: dict = {}
    for pg in pages:
        src = resolve(pg["src"], project)
        if core.kind_of(str(src)) == "image":
            b = io.BytesIO()
            Image.open(src).convert("RGB").save(b, "PDF", resolution=float(pg.get("dpi", 150)))
            b.seek(0)
            p = PdfReader(b).pages[0]
        else:
            rd = readers.setdefault(str(src), PdfReader(str(src)))
            p = rd.pages[int(pg.get("page", 1)) - 1]
        added = w.add_page(p)
        if pg.get("rotate"):
            added.rotate(int(pg["rotate"]))
    for rd in readers.values():          # keep a source's form so its fields stay fillable
        form = rd.trailer["/Root"].get("/AcroForm")
        if form is not None and "/AcroForm" not in w._root_object:
            w._root_object[NameObject("/AcroForm")] = form.get_object().clone(w)
    filled = _fill_fields(w, fields) if fields else 0
    edits = [a for a in (annotations or []) if a.get("type") in PAGE_EDITS]
    if edits:
        _stamp(w, edits)
    _annotate(w, [a for a in (annotations or []) if a.get("type") not in PAGE_EDITS])
    out = out_path(output, project)
    with open(out, "wb") as f:
        w.write(f)
    return {"ok": True, "path": str(out), "pages": len(w.pages), **({"fields_filled": filled} if fields else {})}


def _page_png(path: str, page: int, dpi: int) -> Image.Image:
    return Image.open(io.BytesIO(from_data_url(pdf_page_image(path, page, dpi)))).convert("RGB")


def pdf_ocr(path: str, output: str | None = None, project: str | None = None, dpi: int = 200) -> dict:
    """Scan & OCR: read the text of every page (also scans and photos of paper). With output, writes a
    searchable PDF: the same pages with an invisible text layer, so the text can be found, selected and copied."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
    from .. import media
    r = PdfReader(str(path))
    pages_text, w = [], PdfWriter() if output else None
    for i, page in enumerate(r.pages, 1):
        img = _page_png(path, i, dpi)
        with tempfile.TemporaryDirectory() as tmp:
            ip = pathlib.Path(tmp) / "p.png"
            img.save(ip)
            words = media.ocr_words(ip)
        pages_text.append(" ".join(x["text"] for x in words))
        if w is not None:
            added = w.add_page(page)
            mb = added.mediabox
            kx, ky = float(mb.width) / img.width, float(mb.height) / img.height
            ops = []
            for x in words:                         # invisible text (render mode 3) exactly over each word
                size = max(4.0, x["h"] * ky * 0.95)
                tw = max(1.0, x["w"] * kx)
                est = max(1e-3, 0.5 * size * len(x["text"]))
                ops.append(b"BT 3 Tr /F1 " + f"{size:.2f} Tf {100 * tw / est:.1f} Tz {float(mb.left) + x['x'] * kx:.2f} {float(mb.bottom) + float(mb.height) - (x['y'] + x['h']) * ky + size * 0.15:.2f} Td ".encode()
                           + _pdf_str(x["text"]) + b" Tj ET")
            if ops:
                font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                                         NameObject("/BaseFont"): NameObject("/Helvetica"), NameObject("/Encoding"): NameObject("/WinAnsiEncoding")})
                from pypdf import PageObject
                ov = PageObject.create_blank_page(width=float(mb.width), height=float(mb.height))
                ov.mediabox = mb
                ov[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})})
                st = DecodedStreamObject()
                st.set_data(b"\n".join(ops))
                ov[NameObject("/Contents")] = w._add_object(st)
                added.merge_page(ov)
    out = {"ok": True, "pages": len(pages_text), "text": pages_text, "words": sum(len(t.split()) for t in pages_text)}
    if w is not None:
        dest = out_path(output, project)
        with open(dest, "wb") as f:
            w.write(f)
        out["path"] = str(dest)
    return out


def pdf_protect(path: str, output: str, project: str | None = None, password: str = "", owner_password: str | None = None,
                allow_print: bool = True, allow_copy: bool = False, allow_edit: bool = False) -> dict:
    """Protect a PDF: a password to open it (AES-256) and/or limits on printing, copying and editing."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.constants import UserAccessPermissions as UP
    w = PdfWriter(clone_from=PdfReader(str(path)))
    perms = UP(0)
    for ok, flag in ((allow_print, UP.PRINT | UP.PRINT_TO_REPRESENTATION), (allow_copy, UP.EXTRACT | UP.EXTRACT_TEXT_AND_GRAPHICS),
                     (allow_edit, UP.MODIFY | UP.ADD_OR_MODIFY | UP.FILL_FORM_FIELDS | UP.ASSEMBLE_DOC)):
        if ok:
            perms |= flag
    w.encrypt(user_password=password, owner_password=owner_password or (password + "-owner-" + os.urandom(4).hex()),
              permissions_flag=perms, algorithm="AES-256")
    dest = out_path(output, project)
    with open(dest, "wb") as f:
        w.write(f)
    return {"ok": True, "path": str(dest), "needs_password": bool(password)}


def pdf_redact(path: str, boxes: list[dict], output: str, project: str | None = None, dpi: int = 200,
               keep_searchable: bool = True) -> dict:
    """Redact for real: pages with redaction boxes are turned into pictures with solid black boxes, so the
    hidden text and images underneath are gone from the file (not just covered). Other pages stay as they are."""
    from pypdf import PdfReader, PdfWriter
    r = PdfReader(str(path))
    by_page: dict = {}
    for b in boxes:
        by_page.setdefault(int(b.get("page", 1)), []).append(b)
    w = PdfWriter()
    for i, page in enumerate(r.pages, 1):
        if i not in by_page:
            w.add_page(page)
            continue
        img = _page_png(path, i, dpi)
        ph = float(page.mediabox.height)
        k = img.width / float(page.mediabox.width)
        d = ImageDraw.Draw(img)
        for b in by_page[i]:
            x, y, bw, bh = (float(b[q]) for q in ("x", "y", "width", "height"))
            d.rectangle((x * k, y * k, (x + bw) * k, (y + bh) * k), fill=color(b.get("color", "#000000"))[:3])
        buf = io.BytesIO()
        img.save(buf, "PDF", resolution=dpi)
        buf.seek(0)
        added = w.add_page(PdfReader(buf).pages[0])
        added.scale_to(float(page.mediabox.width), ph)         # same page size as before
    dest = out_path(output, project)
    with open(dest, "wb") as f:
        w.write(f)
    if keep_searchable:                          # read the remaining (visible) text back in, so the page stays searchable
        tmp = dest.with_name(dest.stem + ".ocr.pdf")
        pdf_ocr(str(dest), str(tmp), None, dpi)
        os.replace(tmp, dest)
    return {"ok": True, "path": str(dest), "redacted_pages": sorted(by_page)}


def pdf_export(path: str, fmt: str, output: str, project: str | None = None) -> dict:
    """Export a PDF to Word (.docx), plain text (.txt) or a web page (.html), keeping the text page by page
    (scanned pages are read with OCR)."""
    pages = pdf_text(path)
    if sum(len(t.strip()) for t in pages) < 20:          # no real text: a scan
        pages = pdf_ocr(path)["text"]
    if fmt == "txt":
        return save_text("\n\n".join(f"--- Page {i} ---\n{t}" for i, t in enumerate(pages, 1)), output, project)
    paras = "".join(f"<h2>Page {i}</h2>" + "".join(f"<p>{htmlmod.escape(ln)}</p>" for ln in t.splitlines() if ln.strip())
                    for i, t in enumerate(pages, 1))
    if fmt == "html":
        return save_text(f"<!doctype html><meta charset='utf-8'><title>{htmlmod.escape(pathlib.Path(path).stem)}</title><body>{paras}</body>", output, project)
    return html_to_docx(paras, output, project)


def pdf_add_fields(path: str, fields: list[dict], output: str, project: str | None = None) -> dict:
    """Prepare a form: add fillable fields. fields: [{type: text|checkbox, name, page, x, y, width, height}] (top-left points)."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import ArrayObject, BooleanObject, DecodedStreamObject, DictionaryObject, FloatObject, NameObject, NumberObject, TextStringObject
    w = PdfWriter(clone_from=PdfReader(str(path)))
    font = w._add_object(DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                                           NameObject("/BaseFont"): NameObject("/Helvetica"), NameObject("/Encoding"): NameObject("/WinAnsiEncoding")}))
    form = w._root_object.get("/AcroForm")
    if form is None:
        form = DictionaryObject({NameObject("/Fields"): ArrayObject(), NameObject("/NeedAppearances"): BooleanObject(True),
                                 NameObject("/DA"): TextStringObject("/Helv 11 Tf 0 g"),
                                 NameObject("/DR"): DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/Helv"): font})})})
        w._root_object[NameObject("/AcroForm")] = w._add_object(form)
    form = form.get_object()
    for n, f in enumerate(fields, 1):
        page = w.pages[int(f.get("page", 1)) - 1]
        ph = float(page.mediabox.height)
        x, y, fw, fh = (float(f.get(k, d)) for k, d in (("x", 72), ("y", 72), ("width", 200), ("height", 20)))
        rect = ArrayObject([FloatObject(v) for v in (x, ph - y - fh, x + fw, ph - y)])
        d = DictionaryObject({NameObject("/Type"): NameObject("/Annot"), NameObject("/Subtype"): NameObject("/Widget"),
                              NameObject("/T"): TextStringObject(f.get("name") or f"Field {n}"), NameObject("/Rect"): rect, NameObject("/F"): NumberObject(4),
                              NameObject("/P"): page.indirect_reference, NameObject("/MK"): DictionaryObject({NameObject("/BC"): ArrayObject([FloatObject(0.35)] * 3)})})
        if f.get("type") == "checkbox":
            def appearance(data: bytes):
                s = DecodedStreamObject()
                s.set_data(data)
                s[NameObject("/BBox")] = ArrayObject([FloatObject(0), FloatObject(0), FloatObject(fw), FloatObject(fh)])
                s[NameObject("/Subtype")] = NameObject("/Form")
                s[NameObject("/Type")] = NameObject("/XObject")
                return w._add_object(s)
            tick = f"0 g {fw * 0.2:.2f} {fh * 0.2:.2f} {fw * 0.6:.2f} {fh * 0.6:.2f} re f".encode()
            d[NameObject("/FT")] = NameObject("/Btn")
            d[NameObject("/AP")] = DictionaryObject({NameObject("/N"): DictionaryObject({NameObject("/Yes"): appearance(tick), NameObject("/Off"): appearance(b"")})})
            d[NameObject("/AS")] = NameObject("/Off")
            d[NameObject("/V")] = NameObject("/Off")
        else:
            d[NameObject("/FT")] = NameObject("/Tx")
            d[NameObject("/DA")] = TextStringObject(f"/Helv {max(6, min(14, fh * 0.6)):.0f} Tf 0 g")
            d[NameObject("/V")] = TextStringObject(f.get("value", ""))
        ref = w._add_object(d)
        annots = page.get("/Annots")
        if annots is None:
            page[NameObject("/Annots")] = ArrayObject([ref])
        else:
            annots.get_object().append(ref)
        form["/Fields"].append(ref)
    dest = out_path(output, project)
    with open(dest, "wb") as fh_:
        w.write(fh_)
    return {"ok": True, "path": str(dest), "fields": len(fields)}


STAMPS = {"Approved": "#1a7f37", "Rejected": "#cf222e", "Draft": "#6b7385", "Confidential": "#cf222e", "Final": "#1f6feb",
          "Paid": "#1a7f37", "For review": "#bf8700", "Copy": "#6b7385", "Signed": "#1f6feb"}


def make_test_form(output: str, project: str | None = None) -> dict:
    """A small fillable PDF (name, email, a checkbox, a signature line) for trying the form tools."""
    from pypdf import PdfWriter
    from pypdf.generic import ArrayObject, BooleanObject, DecodedStreamObject, DictionaryObject, FloatObject, NameObject, NumberObject, TextStringObject
    w = PdfWriter()
    page = w.add_blank_page(width=595, height=842)
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                             NameObject("/BaseFont"): NameObject("/Helvetica"), NameObject("/Encoding"): NameObject("/WinAnsiEncoding")})
    fref = w._add_object(font)
    page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): fref})})
    body = DecodedStreamObject()
    body.set_data(b"BT /F1 22 Tf 60 770 Td (Event sign-up form) Tj ET BT /F1 12 Tf 60 712 Td (Full name) Tj ET "
                  b"BT /F1 12 Tf 60 662 Td (Email) Tj ET BT /F1 12 Tf 85 612 Td (I agree to the terms) Tj ET "
                  b"BT /F1 12 Tf 60 520 Td (Signature) Tj ET 0.5 w 60 470 m 330 470 l S")
    page[NameObject("/Contents")] = w._add_object(body)
    widgets = []
    for name, rect, kind in (("Full name", (140, 700, 460, 722), "/Tx"), ("Email", (140, 650, 460, 672), "/Tx"), ("Agree", (60, 608, 76, 624), "/Btn")):
        d = DictionaryObject({NameObject("/Type"): NameObject("/Annot"), NameObject("/Subtype"): NameObject("/Widget"), NameObject("/FT"): NameObject(kind),
                              NameObject("/T"): TextStringObject(name), NameObject("/Rect"): ArrayObject([FloatObject(v) for v in rect]),
                              NameObject("/F"): NumberObject(4), NameObject("/P"): page.indirect_reference,
                              NameObject("/MK"): DictionaryObject({NameObject("/BC"): ArrayObject([FloatObject(0.4)] * 3)})})
        if kind == "/Tx":
            d[NameObject("/DA")] = TextStringObject("/F1 11 Tf 0 g")
            d[NameObject("/V")] = TextStringObject("")
        else:
            on = DecodedStreamObject(); on.set_data(b"0 g 3 3 10 10 re f")
            on[NameObject("/BBox")] = ArrayObject([FloatObject(0), FloatObject(0), FloatObject(16), FloatObject(16)])
            on[NameObject("/Subtype")] = NameObject("/Form"); on[NameObject("/Type")] = NameObject("/XObject")
            off = DecodedStreamObject(); off.set_data(b"")
            off[NameObject("/BBox")] = on["/BBox"]; off[NameObject("/Subtype")] = NameObject("/Form"); off[NameObject("/Type")] = NameObject("/XObject")
            d[NameObject("/AP")] = DictionaryObject({NameObject("/N"): DictionaryObject({NameObject("/Yes"): w._add_object(on), NameObject("/Off"): w._add_object(off)})})
            d[NameObject("/AS")] = NameObject("/Off"); d[NameObject("/V")] = NameObject("/Off")
        widgets.append(w._add_object(d))
    page[NameObject("/Annots")] = ArrayObject(widgets)
    w._root_object[NameObject("/AcroForm")] = w._add_object(DictionaryObject({
        NameObject("/Fields"): ArrayObject(widgets), NameObject("/NeedAppearances"): BooleanObject(True),
        NameObject("/DA"): TextStringObject("/F1 11 Tf 0 g"), NameObject("/DR"): DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): fref})})}))
    out = out_path(output, project)
    with open(out, "wb") as f:
        w.write(f)
    return {"ok": True, "path": str(out)}


PAGE_EDITS = ("whiteout", "replace", "write", "ink", "stamp", "image")


def pdf_fields(path: str) -> list[dict]:
    """The form fields of a PDF: name, kind (text / checkbox / choice / signature), current value, page, box (top-left points)."""
    from pypdf import PdfReader
    r = PdfReader(str(path))
    out = []
    for pi, page in enumerate(r.pages):
        ph = float(page.mediabox.height)
        for a in page.get("/Annots") or []:
            a = a.get_object()
            if a.get("/Subtype") != "/Widget":
                continue
            parent = a.get("/Parent")
            parent = parent.get_object() if parent is not None else None
            name = a.get("/T") or (parent.get("/T") if parent else None)
            if not name:
                continue
            ft = a.get("/FT") or (parent.get("/FT") if parent else None)
            val = a.get("/V") if a.get("/V") is not None else (parent.get("/V") if parent else None)
            x1, y1, x2, y2 = (float(v) for v in a["/Rect"])
            kind = {"/Tx": "text", "/Btn": "checkbox", "/Ch": "choice", "/Sig": "signature"}.get(str(ft), "text")
            states = [str(k) for k in (a.get("/AP", {}).get("/N", {}) or {}).keys()] if kind == "checkbox" else []
            out.append({"name": str(name), "kind": kind, "value": str(val) if val is not None else "", "page": pi + 1,
                        "x": round(min(x1, x2), 1), "y": round(ph - max(y1, y2), 1), "width": round(abs(x2 - x1), 1),
                        "height": round(abs(y2 - y1), 1), "on": next((s for s in states if s != "/Off"), "/Yes")})
    return out


def _fill_fields(w, values: dict) -> int:
    """Fill form fields by name on every page; checkboxes take true/false. Returns how many were set."""
    from pypdf.generic import NameObject
    n = 0
    for page in w.pages:
        texts, boxes = {}, []
        for a in page.get("/Annots") or []:
            a = a.get_object()
            parent = a.get("/Parent")
            nm = a.get("/T") or (parent.get_object().get("/T") if parent is not None else None)
            if nm is None or str(nm) not in values:
                continue
            v = values[str(nm)]
            ft = a.get("/FT") or (parent.get_object().get("/FT") if parent is not None else None)
            if str(ft) == "/Btn":
                on = next((str(k) for k in (a.get("/AP", {}).get("/N", {}) or {}).keys() if str(k) != "/Off"), "/Yes")
                state = NameObject(on if v in (True, "true", "yes", "on", 1, "1", on) else "/Off")
                a[NameObject("/AS")] = state
                (parent.get_object() if parent is not None else a)[NameObject("/V")] = state
                n += 1
            else:
                texts[str(nm)] = str(v)
        if texts:
            w.update_page_form_field_values(page, texts, auto_regenerate=False)
            n += len(texts)
    try:
        w.set_need_appearances_writer(True)
    except Exception:  # noqa: BLE001
        pass
    return n


def _pdf_str(t: str) -> bytes:
    b = str(t).encode("cp1252", "replace")
    return b"(" + b.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)") + b")"


def _stamp(w, edits: list[dict]) -> None:
    """Write white-outs and text INTO the page content (not comments): whiteout = white box,
    replace = white box + new text over old text, write = new text. Top-left coordinates in points."""
    from pypdf import PageObject
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
    by_page: dict = {}
    for e in edits:
        by_page.setdefault(int(e.get("page", 1)) - 1, []).append(e)
    for pi, items in by_page.items():
        page = w.pages[pi]
        mb = page.mediabox
        x0, y0, pw, ph = float(mb.left), float(mb.bottom), float(mb.width), float(mb.height)
        ops = []
        for e in items:
            x, y, wd, ht = (float(e.get(k, d)) for k, d in (("x", 50), ("y", 50), ("width", 200), ("height", 24)))
            bx, by = x0 + x, y0 + ph - y - ht
            if e["type"] == "stamp":               # a rubber-stamp: coloured frame + bold words
                label = str(e.get("text") or "Approved").upper()
                r, g, b, _ = color(e.get("color") or STAMPS.get(str(e.get("text") or "").capitalize(), "#cf222e"))
                size = max(6.0, min(ht * 0.55, wd / max(1, len(label)) * 1.65))
                ops.append(f"q {r / 255:.3f} {g / 255:.3f} {b / 255:.3f} RG {max(1.2, ht / 16):.2f} w {bx:.2f} {by:.2f} {wd:.2f} {ht:.2f} re S Q".encode())
                tx = bx + (wd - size * 0.62 * len(label)) / 2
                ops.append(b"BT /F2 " + f"{size:.1f} Tf {r / 255:.3f} {g / 255:.3f} {b / 255:.3f} rg {tx:.2f} {by + (ht - size * 0.72) / 2:.2f} Td ".encode() + _pdf_str(label) + b" Tj ET")
                continue
            if e["type"] == "image":
                continue                            # placed below, after the page content
            if e["type"] == "ink":                 # signature / drawing: vector strokes, transparent background
                r, g, b, _ = color(e.get("color", "#14286e"))
                lw = float(e.get("line_width", max(0.8, ht / 30)))
                for stroke in e.get("strokes", []):
                    if len(stroke) < 2:
                        continue
                    pts = [(bx + float(px) * wd, y0 + ph - y - float(py) * ht) for px, py in stroke]   # 0..1 inside the box
                    path = f"{pts[0][0]:.2f} {pts[0][1]:.2f} m " + " ".join(f"{px:.2f} {py:.2f} l" for px, py in pts[1:])
                    ops.append(f"q {r / 255:.3f} {g / 255:.3f} {b / 255:.3f} RG {lw:.2f} w 1 J 1 j {path} S Q".encode())
                continue
            if e["type"] in ("whiteout", "replace"):
                r, g, b, _ = color(e.get("bg", "#ffffff"))
                ops.append(f"q {r / 255:.3f} {g / 255:.3f} {b / 255:.3f} rg {bx:.2f} {by:.2f} {wd:.2f} {ht:.2f} re f Q".encode())
            if e["type"] in ("replace", "write") and e.get("text"):
                size = float(e.get("size", 12))
                r, g, b, _ = color(e.get("color", "#000000"))
                font = "/F2" if e.get("bold") else "/F1"
                lh = size * 1.2
                lines = str(e["text"]).split("\n")
                pad = max(0.0, (ht - lh * len(lines)) / 2) if e["type"] == "replace" else 0.0   # centre in the box
                for k, line in enumerate(lines):
                    ty = y0 + ph - y - pad - size * 0.95 - k * lh
                    ops.append(b"BT " + font.encode() + f" {size:.1f} Tf {r / 255:.3f} {g / 255:.3f} {b / 255:.3f} rg {bx + 1:.2f} {ty:.2f} Td ".encode()
                               + _pdf_str(line) + b" Tj ET")
        fonts = DictionaryObject()
        for name, base in (("/F1", "/Helvetica"), ("/F2", "/Helvetica-Bold")):
            fonts[NameObject(name)] = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                                                        NameObject("/BaseFont"): NameObject(base), NameObject("/Encoding"): NameObject("/WinAnsiEncoding")})
        ov = PageObject.create_blank_page(width=pw, height=ph)
        ov.mediabox = mb
        ov[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): fonts})
        st = DecodedStreamObject()
        st.set_data(b"\n".join(ops))
        ov[NameObject("/Contents")] = w._add_object(st)
        rot = int(page.get("/Rotate", 0) or 0)
        page.merge_page(ov)
        for e in items:                             # picture stamps (logos, scanned signatures)
            if e["type"] != "image" or not e.get("src"):
                continue
            from pypdf import PdfReader, Transformation
            x, y, wd, ht = (float(e.get(k, d)) for k, d in (("x", 50), ("y", 50), ("width", 120), ("height", 60)))
            im = Image.open(resolve(e["src"])).convert("RGBA")
            bg = Image.new("RGB", im.size, (255, 255, 255))
            bg.paste(im, mask=im.getchannel("A"))
            buf = io.BytesIO()
            bg.save(buf, "PDF", resolution=72)
            buf.seek(0)
            ip = PdfReader(buf).pages[0]
            sx, sy = wd / float(ip.mediabox.width), ht / float(ip.mediabox.height)
            page.merge_transformed_page(ip, Transformation().scale(sx, sy).translate(x0 + x, y0 + ph - y - ht))
        if rot:
            page[NameObject("/Rotate")] = __import__("pypdf").generic.NumberObject(rot)


def _annotate(w, annotations: list[dict]) -> None:
    from pypdf.annotations import FreeText, Highlight, Rectangle, Text
    from pypdf.generic import ArrayObject, FloatObject
    for a in annotations:
        pi = int(a.get("page", 1)) - 1
        page = w.pages[pi]
        ph = float(page.mediabox.height)
        x, y, wd, ht = (float(a.get(k, d)) for k, d in (("x", 50), ("y", 50), ("width", 200), ("height", 30)))
        rect = (x, ph - y - ht, x + wd, ph - y)          # editors use top-left coordinates
        ty = a.get("type", "text")
        if ty == "text":
            an = FreeText(text=a.get("text", ""), rect=rect, font=a.get("font", "Helvetica"),
                          font_size=f"{a.get('size', 14)}pt", font_color=a.get("color", "#000000").lstrip("#"),
                          border_color=None, background_color=(a.get("bg") or "").lstrip("#") or None)
        elif ty == "highlight":
            x1, y1, x2, y2 = rect
            quad = ArrayObject([FloatObject(v) for v in (x1, y2, x2, y2, x1, y1, x2, y1)])
            an = Highlight(rect=rect, quad_points=quad, highlight_color=a.get("color", "#ffee00").lstrip("#"))
        elif ty == "box":
            an = Rectangle(rect=rect)
        else:
            an = Text(rect=rect, text=a.get("text", ""))
        w.add_annotation(page_number=pi, annotation=an)


def pdf_to_images(path: str, folder: str, project: str | None = None, dpi: int = 150) -> dict:
    out = out_path(folder, project)
    out.mkdir(parents=True, exist_ok=True)
    subprocess.run([_gs(), "-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=png16m", f"-r{dpi}",
                    f"-sOutputFile={out / (pathlib.Path(path).stem + '-%02d.png')}", str(path)],
                   capture_output=True, timeout=300, creationflags=NOWIN, stdin=subprocess.DEVNULL)
    return {"ok": True, "files": sorted(str(p) for p in out.glob("*.png"))}


def pdf_compress(path: str, output: str, project: str | None = None, quality: str = "ebook") -> dict:
    out = out_path(output, project)
    subprocess.run([_gs(), "-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=pdfwrite", f"-dPDFSETTINGS=/{quality}",
                    f"-sOutputFile={out}", str(path)], capture_output=True, timeout=300, creationflags=NOWIN, stdin=subprocess.DEVNULL)
    return {"ok": True, "path": str(out), "before": os.path.getsize(path), "after": os.path.getsize(out)}


# ------------------------------------------------------------------ Word (docx <-> simple HTML)

def docx_to_html(path: str) -> str:
    import docx
    d = docx.Document(str(path))
    out = []
    body = d.element.body
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    from docx.text.run import Run
    notes = {}
    try:
        notes = {str(c.comment_id): (c.author or "", c.text or "") for c in d.comments}
    except Exception:  # noqa: BLE001 - documents without comments
        pass
    list_open = None
    for child in body.iterchildren():
        tag = child.tag.split("}")[-1]
        if tag == "p":
            p = Paragraph(child, d)
            style = (p.style.name or "").lower() if p.style is not None else ""
            runs = []
            items = []                      # runs and comment markers, in document order
            for el in child.iter():
                et = el.tag.split("}")[-1]
                if et == "r" and el.getparent() is not None and el.getparent().tag.split("}")[-1] in ("p", "hyperlink", "ins", "del"):
                    items.append(Run(el, p))
                elif et in ("commentRangeStart", "commentRangeEnd"):
                    items.append((et, el.get("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}id")))
            for r in items:
                if isinstance(r, tuple):
                    if r[0] == "commentRangeStart" and r[1] in notes:
                        a, txt = notes[r[1]]
                        runs.append(f'<span class="comment" data-author="{htmlmod.escape(a)}" data-comment="{htmlmod.escape(txt)}">')
                    elif r[0] == "commentRangeEnd" and r[1] in notes:
                        runs.append("</span>")
                    continue
                W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
                wrap = r._r.getparent().tag.split("}")[-1]       # a tracked insertion / deletion?
                raw = "".join(x.text or "" for x in r._r.iter() if x.tag in (W + "t", W + "delText")) if wrap == "del" else r.text
                t = htmlmod.escape(raw)
                if not t:
                    continue
                if wrap in ("ins", "del"):
                    rev = r._r.getparent()
                    t = (f'<{wrap} data-author="{htmlmod.escape(rev.get(W + "author") or "")}" '
                         f'data-date="{htmlmod.escape(rev.get(W + "date") or "")}">{t}</{wrap}>')
                css = []
                if r.font.color is not None and r.font.color.rgb is not None:
                    css.append(f"color:#{r.font.color.rgb}")
                if r.font.size:
                    css.append(f"font-size:{r.font.size.pt:.0f}pt")
                if css:
                    t = f'<span style="{";".join(css)}">{t}</span>'
                if r.bold:
                    t = f"<b>{t}</b>"
                if r.italic:
                    t = f"<i>{t}</i>"
                if r.underline:
                    t = f"<u>{t}</u>"
                runs.append(t)
            text = "".join(runs) or "<br>"
            kind = "ul" if "bullet" in style else "ol" if "number" in style else None
            if list_open and kind != list_open:
                out.append(f"</{list_open}>")
                list_open = None
            al = {1: "center", 2: "right", 3: "justify"}.get(int(p.alignment) if p.alignment is not None else 0)
            st = f' style="text-align:{al}"' if al else ""
            if kind:
                if not list_open:
                    out.append(f"<{kind}>")
                    list_open = kind
                out.append(f"<li>{text}</li>")
            elif style.startswith("heading") or style == "title":
                lvl = 1 if style == "title" else max(1, min(4, int(re.sub(r"\D", "", style) or 1)))
                out.append(f"<h{lvl}{st}>{text}</h{lvl}>")
            else:
                out.append(f"<p{st}>{text}</p>")
        elif tag == "tbl":
            if list_open:
                out.append(f"</{list_open}>")
                list_open = None
            t = Table(child, d)
            rows = "".join("<tr>" + "".join(f"<td>{htmlmod.escape(c.text)}</td>" for c in r.cells) + "</tr>" for r in t.rows)
            out.append(f"<table>{rows}</table>")
    if list_open:
        out.append(f"</{list_open}>")
    return "\n".join(out) or "<p><br></p>"


def html_to_docx(html: str, output: str, project: str | None = None) -> dict:
    """Write the editor's HTML (h1-h4, p, b/i/u/s, span colour/size, ul/ol, table, img data-URL, hr) to .docx."""
    import docx
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Pt, RGBColor, Inches
    from html.parser import HTMLParser

    d = docx.Document()
    st = d.styles["Normal"]
    st.font.name = "Calibri"
    st.font.size = Pt(11)
    ALIGN = {"center": WD_ALIGN_PARAGRAPH.CENTER, "right": WD_ALIGN_PARAGRAPH.RIGHT, "justify": WD_ALIGN_PARAGRAPH.JUSTIFY}

    class P(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.para = None
            self.fmt = []           # stack of dicts
            self.lists = []
            self.table = None
            self.row = None
            self.cell = None

        def cur_fmt(self):
            f = {}
            for x in self.fmt:
                f.update(x)
            return f

        def new_para(self, style=None, align=None):
            if self.cell is not None:
                self.para = self.cell.paragraphs[0] if not self.cell.paragraphs[0].text else self.cell.add_paragraph()
            else:
                self.para = d.add_paragraph(style=style) if style else d.add_paragraph()
            if align in ALIGN:
                self.para.alignment = ALIGN[align]

        def handle_starttag(self, tag, attrs):
            a = dict(attrs)
            css = dict(kv.split(":", 1) for kv in (a.get("style") or "").replace(" ", "").split(";") if ":" in kv)
            align = css.get("text-align")
            if tag in ("h1", "h2", "h3", "h4"):
                self.new_para(f"Heading {tag[1]}", align)
            elif tag in ("p", "div"):
                self.new_para(None, align)
            elif tag in ("ul", "ol"):
                self.lists.append(tag)
            elif tag == "li":
                self.new_para("List Bullet" if (self.lists or ["ul"])[-1] == "ul" else "List Number")
            elif tag == "br":
                if self.para is not None:
                    self.para.add_run().add_break()
            elif tag == "hr":
                d.add_paragraph("_" * 40)
            elif tag in ("b", "strong"):
                self.fmt.append({"b": True})
            elif tag in ("i", "em"):
                self.fmt.append({"i": True})
            elif tag == "u":
                self.fmt.append({"u": True})
            elif tag in ("s", "strike"):
                self.fmt.append({"s": True})
            elif tag in ("ins", "del"):                         # tracked change (suggestion)
                self.fmt.append({"rev": (tag, a.get("data-author") or "DeskPilot", a.get("data-date") or "")})
            elif tag in ("span", "font"):
                f = {}
                if css.get("color") or a.get("color"):
                    f["color"] = css.get("color") or a.get("color")
                if css.get("font-size"):
                    f["size"] = css["font-size"]
                if css.get("background-color"):
                    f["hl"] = True
                if css.get("font-weight") in ("bold", "700"):
                    f["b"] = True
                if a.get("data-comment") is not None:          # a Word comment on this text
                    key = len(getattr(self, "notes", {}))
                    self.notes = getattr(self, "notes", {})
                    self.notes[key] = {"text": a.get("data-comment") or "", "author": a.get("data-author") or "DeskPilot", "runs": []}
                    f["comment"] = key
                self.fmt.append(f)
            elif tag == "table":
                self.table = d.add_table(rows=0, cols=0)
                self.table.style = "Table Grid"
                self.trows = []
            elif tag == "tr" and self.table is not None:
                self.trows.append([])
            elif tag in ("td", "th") and self.table is not None:
                self.trows[-1].append("")
                self.cell = None
            elif tag == "img" and (a.get("src") or "").startswith("data:"):
                if self.para is None:
                    self.new_para()
                try:
                    w = float(re.sub(r"[^\d.]", "", a.get("width") or css.get("width", "") or "480") or 480)
                    self.para.add_run().add_picture(io.BytesIO(from_data_url(a["src"])), width=Inches(min(6.3, w / 96)))
                except Exception:  # noqa: BLE001
                    pass

        def handle_endtag(self, tag):
            if tag in ("b", "strong", "i", "em", "u", "s", "strike", "span", "font", "ins", "del") and self.fmt:
                f = self.fmt.pop()
                if "comment" in f:
                    n = self.notes[f["comment"]]
                    if n["runs"]:
                        initials = "".join(w[0] for w in n["author"].split()[:2]).upper() or "DP"
                        d.add_comment(n["runs"], text=n["text"], author=n["author"], initials=initials)
            elif tag in ("ul", "ol") and self.lists:
                self.lists.pop()
            elif tag in ("p", "div", "li", "h1", "h2", "h3", "h4"):
                self.para = None
            elif tag == "table" and self.table is not None:
                rows = self.trows
                cols = max((len(r) for r in rows), default=1)
                tb = self.table
                for _ in range(cols):
                    tb.add_column(Inches(6.3 / cols))
                for r in rows:
                    cells = tb.add_row().cells
                    for i, v in enumerate(r):
                        cells[i].text = v.strip()
                self.table = None

        def handle_data(self, data):
            if self.table is not None and self.trows and self.trows[-1]:
                self.trows[-1][-1] += data
                return
            if not data.strip() and self.para is None:
                return
            if self.para is None:
                self.new_para()
            r = self.para.add_run(data)
            for fx in self.fmt:
                if "comment" in fx:
                    self.notes[fx["comment"]]["runs"].append(r)
            f = self.cur_fmt()
            r.bold, r.italic, r.underline = f.get("b"), f.get("i"), f.get("u")
            if f.get("s"):
                r.font.strike = True
            col = f.get("color", "")
            m = re.match(r"#?([0-9a-fA-F]{6})$", col) or None
            rgb = re.match(r"rgb\((\d+),(\d+),(\d+)\)", col)
            if m:
                r.font.color.rgb = RGBColor.from_string(m.group(1).upper())
            elif rgb:
                r.font.color.rgb = RGBColor(*(int(v) for v in rgb.groups()))
            if f.get("size"):
                num = float(re.sub(r"[^\d.]", "", f["size"]) or 11)
                r.font.size = Pt(num * 0.75 if f["size"].endswith("px") else num)
            rev = next((fx["rev"] for fx in reversed(self.fmt) if "rev" in fx), None)
            if rev:                                             # wrap the run in <w:ins> / <w:del>
                from docx.oxml import OxmlElement
                from docx.oxml.ns import qn
                kind, author, date = rev
                self.rev_id = getattr(self, "rev_id", 0) + 1
                box = OxmlElement("w:" + kind)
                box.set(qn("w:id"), str(self.rev_id))
                box.set(qn("w:author"), author)
                box.set(qn("w:date"), date or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
                el = r._r
                el.addprevious(box)
                box.append(el)
                if kind == "del":
                    for t in el.findall(qn("w:t")):
                        dt = OxmlElement("w:delText")
                        dt.text = t.text
                        dt.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
                        t.addprevious(dt)
                        el.remove(t)

    P().feed(html)
    out = out_path(output, project)
    d.save(str(out))
    return {"ok": True, "path": str(out)}


# ------------------------------------------------------------------ Excel

def xlsx_read(path: str) -> dict:
    p = pathlib.Path(path)
    if p.suffix.lower() == ".csv":
        import csv
        rows = list(csv.reader(open(p, encoding="utf-8-sig", newline="")))
        return {"sheets": [{"name": p.stem, "cells": {f"{col_name(c)}{r + 1}": {"v": v}
                                                      for r, row in enumerate(rows) for c, v in enumerate(row) if v != ""}}]}
    import openpyxl
    wb = openpyxl.load_workbook(str(p))
    sheets = []
    for ws in wb.worksheets:
        cells = {}
        for row in ws.iter_rows():
            for c in row:
                if c.value is None:
                    continue
                v = c.value
                cell = {"v": v if isinstance(v, (int, float, str, bool)) else str(v)}
                if isinstance(v, str) and v.startswith("="):
                    cell = {"f": v}
                if c.font is not None and c.font.bold:
                    cell["b"] = True
                if c.fill is not None and c.fill.fgColor is not None and c.fill.fill_type == "solid":
                    rgb = c.fill.fgColor.rgb
                    if isinstance(rgb, str) and len(rgb) == 8:
                        cell["bg"] = "#" + rgb[2:]
                cells[c.coordinate] = cell
        sheets.append({"name": ws.title, "cells": cells,
                       "widths": {k: v.width for k, v in ws.column_dimensions.items() if v.width}})
    return {"sheets": sheets}


def col_name(i: int) -> str:
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def xlsx_write(data: dict, output: str, project: str | None = None) -> dict:
    """data = {"sheets":[{"name":..., "cells":{"A1":{"v":..}|{"f":"=SUM(A1:A3)"}, "b":true, "bg":"#hex"}, "rows":[[...]] }]}
    'rows' is a shortcut: a 2-D list written from A1 (first row bold)."""
    out = out_path(output, project)
    if out.suffix.lower() == ".csv":
        import csv
        sh = data["sheets"][0]
        grid = sh.get("rows") or _cells_to_rows(sh.get("cells", {}))
        with open(out, "w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows(grid)
        return {"ok": True, "path": str(out)}
    import openpyxl
    from openpyxl.styles import Font, PatternFill
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for sh in data.get("sheets", []):
        ws = wb.create_sheet(str(sh.get("name", "Sheet1"))[:31])
        if sh.get("rows"):
            for r, row in enumerate(sh["rows"], 1):
                for c, v in enumerate(row, 1):
                    cell = ws.cell(r, c, v)
                    if r == 1 and sh.get("header", True):
                        cell.font = Font(bold=True)
        for ref, cell in (sh.get("cells") or {}).items():
            v = cell.get("f") or cell.get("v")
            if isinstance(v, str) and not str(v).startswith("="):
                try:
                    v = float(v) if "." in v else int(v)
                except ValueError:
                    pass
            ws[ref] = v
            if cell.get("b"):
                ws[ref].font = Font(bold=True)
            if cell.get("bg"):
                ws[ref].fill = PatternFill("solid", fgColor=cell["bg"].lstrip("#").upper())
        for k, wdt in (sh.get("widths") or {}).items():
            ws.column_dimensions[k].width = wdt
    if not wb.worksheets:
        wb.create_sheet("Sheet1")
    wb.save(str(out))
    return {"ok": True, "path": str(out)}


def _cells_to_rows(cells: dict) -> list[list]:
    grid: dict = {}
    for ref, c in cells.items():
        m = re.match(r"([A-Z]+)(\d+)", ref)
        if not m:
            continue
        col = 0
        for ch in m.group(1):
            col = col * 26 + ord(ch) - 64
        grid[(int(m.group(2)) - 1, col - 1)] = c.get("v", c.get("f", ""))
    if not grid:
        return []
    R = max(r for r, _ in grid) + 1
    C = max(c for _, c in grid) + 1
    return [[grid.get((r, c), "") for c in range(C)] for r in range(R)]


# ------------------------------------------------------------------ files for the editors

def read_any(path: str) -> dict:
    """What the editor needs to open a file."""
    p = pathlib.Path(path)
    k = core.kind_of(str(p))
    ext = p.suffix.lower()
    if ext in (".obj", ".stl"):
        return {"kind": "model", "size": p.stat().st_size}
    if ext in (".dpvideo", ".dpmotion", ".dpaudio", ".dpphoto", ".dpvector", ".dpnodes", ".dp3d", ".json"):
        data = json.loads(p.read_text(encoding="utf-8"))

        def absolute(o):
            if isinstance(o, dict):
                for k, v in o.items():
                    if k in ("src", "audio", "background") and isinstance(v, str) and "." in v[-6:] and not os.path.isabs(v):
                        o[k] = str(p.parent / v)
                    else:
                        absolute(v)
            elif isinstance(o, list):
                for v in o:
                    absolute(v)
        absolute(data)
        return {"kind": ext[3:] if ext.startswith(".dp") else "json", "data": data}
    if ext == ".svg":
        return {"kind": "vector", "svg": p.read_text(encoding="utf-8")}
    if ext in RAW_EXT:
        return {**raw_info(str(p)), "preview": raw_preview(str(p), {}, 900)}
    if k == "doc":
        if ext == ".docx":
            return {"kind": "doc", "html": docx_to_html(str(p))}
        txt = p.read_text(encoding="utf-8", errors="replace")
        return {"kind": "doc", "html": "".join(f"<p>{htmlmod.escape(ln) or '<br>'}</p>" for ln in txt.splitlines())}
    if k == "sheet":
        return {"kind": "sheet", "data": xlsx_read(str(p))}
    if k == "pdf":
        return {"kind": "pdf", **pdf_info(str(p))}
    if k in ("video", "audio"):
        return {"kind": k, **probe(str(p)), "url": media_url(str(p))}
    if k == "image":
        im = Image.open(p)
        return {"kind": "image", "width": im.width, "height": im.height, "url": media_url(str(p))}
    return {"kind": "file"}


def save_text(text: str, output: str, project: str | None = None) -> dict:
    out = out_path(output, project)
    out.write_text(text, encoding="utf-8")
    return {"ok": True, "path": str(out)}


def save_data(url: str, output: str, project: str | None = None) -> dict:
    out = out_path(output, project)
    raw = from_data_url(url)
    if out.suffix.lower() in (".jpg", ".jpeg", ".pdf", ".webp") and url.startswith("data:image/png"):
        img = Image.open(io.BytesIO(raw))
        if out.suffix.lower() in (".jpg", ".jpeg", ".pdf"):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            bg.paste(img, mask=img.convert("RGBA").getchannel("A"))
            img = bg
        img.save(out, quality=92) if out.suffix.lower() != ".pdf" else img.save(out, resolution=150)
    else:
        out.write_bytes(raw)
    return {"ok": True, "path": str(out)}


def save_pages_pdf(urls: list[str], output: str, project: str | None = None) -> dict:
    """Pages exported as PNG (posters, slides) -> one PDF."""
    imgs = []
    for u in urls:
        im = Image.open(io.BytesIO(from_data_url(u))).convert("RGBA")
        bg = Image.new("RGB", im.size, (255, 255, 255))
        bg.paste(im, mask=im.getchannel("A"))
        imgs.append(bg)
    out = out_path(output, project)
    imgs[0].save(out, save_all=True, append_images=imgs[1:], resolution=150)
    return {"ok": True, "path": str(out), "pages": len(imgs)}


# ------------------------------------------------------------------ local server (UI + media with seeking)

_server = {"port": None, "token": None, "api": None}   # api: callable(name, args) for --browser mode


def media_url(path: str) -> str:
    start_server()
    return f"http://127.0.0.1:{_server['port']}/m/{_server['token']}/" + urllib.parse.quote(str(path).replace("\\", "/"))


def start_server() -> int:
    if _server["port"]:
        return _server["port"]
    import secrets
    token = secrets.token_urlsafe(12)

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _host_ok(self) -> bool:                 # refuse DNS-rebinding requests from web pages
            host = (self.headers.get("Host") or "").split(":")[0]
            return host in ("127.0.0.1", "localhost")

        def end_headers(self):
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            super().end_headers()

        def do_POST(self):
            if not self._host_ok():
                return self.send_error(403)
            origin = self.headers.get("Origin")
            if origin and not origin.startswith(("http://127.0.0.1:", "http://localhost:")):
                return self.send_error(403)
            path = self.path.split("?")[0]
            if not (path.startswith(f"/api/{token}/") and _server["api"]):
                return self.send_error(404)
            n = int(self.headers.get("Content-Length") or 0)
            args = json.loads(self.rfile.read(n) or b"[]")
            body = json.dumps(_server["api"](path.rsplit("/", 1)[1], args), default=str).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if not self._host_ok():
                return self.send_error(403)
            path = urllib.parse.unquote(self.path.split("?")[0])
            if path.startswith("/ui/"):
                f = (UI_DIR / path[4:]).resolve()
                if UI_DIR.resolve() not in f.parents:
                    return self.send_error(403)
            elif path.startswith(f"/m/{token}/"):
                f = pathlib.Path(path[len(f"/m/{token}/"):])
            else:
                return self.send_error(404)
            if not f.is_file():
                return self.send_error(404)
            size = f.stat().st_size
            ctype = mimetypes.guess_type(str(f))[0] or "application/octet-stream"
            rng = self.headers.get("Range")
            start, end = 0, size - 1
            if rng and rng.startswith("bytes="):
                a, _, b = rng[6:].partition("-")
                start = int(a) if a else max(0, size - int(b))
                end = int(b) if a and b else size - 1
                self.send_response(206)
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            else:
                self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            try:
                with open(f, "rb") as fh:
                    fh.seek(start)
                    left = end - start + 1
                    while left > 0:
                        chunk = fh.read(min(262144, left))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        left -= len(chunk)
            except (ConnectionError, OSError):
                pass

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    _server.update(port=srv.server_address[1], token=token)
    return _server["port"]


# ------------------------------------------------------------------ open-request channel (agents -> editors window)

def open_request_file(studio: str) -> pathlib.Path:
    """Where a studio window looks for files to open (one file per studio, so each takes only its own)."""
    return pathlib.Path.home() / ".deskpilot" / f"suite-open-{studio}.json"


def request_open(path: str, editor: str | None = None, studio: str | None = None) -> pathlib.Path:
    from . import studios
    q = open_request_file(studio or studios.studio_for_file(str(path)))
    q.parent.mkdir(exist_ok=True)
    q.write_text(json.dumps({"path": str(path), "editor": editor, "at": os.path.getmtime(path) if os.path.exists(path) else 0,
                             "id": os.urandom(4).hex(), "ts": time.time()}), encoding="utf-8")
    return q


SPEC_HELP = {
    "video": {
        "about": "Timeline video. clips play one after another on the main track; overlays sit on top; audio is mixed in.",
        "example": {"width": 1920, "height": 1080, "fps": 30,
                    "clips": [{"src": "intro.png", "duration": 3, "zoom": 1.1, "fade_in": 0.5},
                              {"src": "shot.mp4", "in": 2, "out": 8, "fade_out": 0.5, "volume": 0.8},
                              {"color": "black", "duration": 1}],
                    "overlays": [{"text": "CORE BOLT", "size": 110, "x": "center", "y": "lower-third", "start": 0.5, "end": 3},
                                 {"src": "logo.png", "width": 220, "x": "right", "y": "top", "start": 0, "end": 12, "opacity": 0.9}],
                    "audio": [{"src": "music.wav", "start": 0, "volume": 0.6, "fade_out": 2}]},
        "keys": "clip: src|color, in, out, duration (images), speed, fill, zoom, grade (colour grade: look, exposure, contrast, saturation, temperature, tint, lift/gamma/gain wheels {m, h, a}), transition (how it enters: {type: fade|dissolve|fadeblack|wipeleft|slideleft|circleopen|radial|zoomin|pixelize..., duration}), brightness, contrast, saturation, fade_in, fade_out, volume, mute. overlay: text|src, size, color, font, bold, bg, pad, width, x, y (number, ffmpeg expression or center/left/right/top/bottom/lower-third), start, end, opacity, fade.",
    },
    "motion": {
        "about": "Keyframed motion graphics. Any property can be a constant or keyframes [[time, value], ...] or [[t, v, 'ease']]; x,y are the layer centre. Eases: linear in out ease back bounce elastic.",
        "example": {"width": 1920, "height": 1080, "fps": 30, "duration": 5, "background": ["#0b1020", "#1b2a6b"],
                    "layers": [{"type": "ellipse", "w": 420, "h": 420, "color": "#ff7a1a", "x": 1400, "y": [[0, 1300], [1.2, 420, "back"]]},
                               {"type": "text", "text": "CORE BOLT", "size": 140, "x": 760, "y": 520,
                                "opacity": [[0.4, 0], [1, 1]], "scale": [[0.4, 0.6], [1.1, 1, "back"]]},
                               {"type": "rect", "w": 600, "h": 10, "color": "#ff7a1a", "x": 760, "y": 640, "reveal": [[1, 0], [1.8, 1]]}]},
        "keys": "layer: type text|rect|ellipse|star|triangle|line|image, text, size, font, bold, color (or keyframed colours), src, w, h, radius, stroke, stroke_width, x, y, scale, scale_x, scale_y, rotation, opacity, reveal, flip_y / flip_x (3D turn, degrees), path [[x,y],...] with progress 0..1 (keyframes; default eases over start..end) and orient (turn along the path), start, end, ease, hidden. spec: background colour|[top,bottom]|image, audio, still_at (for .png output). Output .mp4, .gif or .png.",
    },
    "audio": {"about": "Clips placed on a timeline and mixed (loudness normalised).",
              "example": {"clips": [{"src": "voice.wav", "start": 0.5, "volume": 1}, {"src": "music.mp3", "start": 0, "volume": 0.35, "fade_out": 2}]},
              "keys": "src, start, in, out, volume, speed, fade_in, fade_out, reverse, fx {eq_low, eq_mid, eq_high (dB), compress 0..1, reverb 0..1, denoise, lowcut Hz, pitch semitones, gain dB}. Output .wav .mp3 .m4a"},
    "photo": {"about": "Pillow edit chain applied in order to src (or a blank canvas).",
              "example": [{"op": "canvas", "width": 1080, "height": 1350, "color": "#101418"},
                          {"op": "gradient", "from": "#1b2a6b", "to": "#0b1020"},
                          {"op": "ellipse", "x": 640, "y": 120, "width": 320, "height": 320, "color": "#ff7a1a"},
                          {"op": "text", "text": "SUMMER SALE", "size": 120, "x": "center", "y": 900}],
              "keys": "ops: canvas resize fit crop rotate flip brightness contrast saturation sharpness blur sharpen grayscale sepia invert vignette gradient rect ellipse text overlay remove_white grade (look: Teal & orange|Warm film|Cool night|Bleach bypass|Vintage|Noir|Vivid, exposure, contrast, saturation, temperature, tint, lift/gamma/gain {m, h, a})"},
    "pdf": {"about": "Build a PDF from pages of PDFs and images (merge, split, reorder, rotate, delete = leave out) plus notes.",
            "example": {"pages": [{"src": "a.pdf", "page": 1}, {"src": "b.pdf", "page": 3, "rotate": 90}, {"src": "photo.jpg"}],
                        "annotations": [{"page": 1, "type": "text", "text": "Approved", "x": 400, "y": 40, "width": 150, "height": 30, "color": "#cc0000"},
                                        {"page": 1, "type": "replace", "text": "New price: $49", "x": 72, "y": 100, "width": 200, "height": 18, "size": 12}]},
            "keys": "annotation types: text (comment note), highlight, box, note; page edits written into the page: whiteout, replace (white box + new text), write (new text). x, y, width, height in points from the top-left; size, color, bg, bold."},
    "doc": {"about": "Word document from simple HTML: h1-h4, p, b, i, u, s, span style colour/font-size, ul/ol/li, table, img (data URL), hr."},
    "sheet": {"about": "Excel workbook.", "example": {"sheets": [{"name": "Budget", "rows": [["Item", "Cost"], ["Camera", 1200], ["Total", "=SUM(B2:B2)"]]}]}},
}
