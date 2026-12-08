"""Composite recorded shots + caption band + narration into the final 1080p60 MP4.

    python build.py                 -> work/../out/stormline-demo.mp4
    python build.py s02 s03         -> out/preview.mp4 with only those scenes
"""
import json
import os
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.join(HERE, "work")
OUT = os.path.join(HERE, "out")
FONTS = os.path.join(WORK, "fonts")
W, H, CONTENT_H, FPS = 1920, 1080, 990, 60
PRE, TAIL = 0.35, 0.65  # must match record.mjs
PAPER, INK, MUTED, LINE, SIGNAL = (246, 244, 239), (28, 31, 35), (107, 111, 118), (227, 224, 216), (217, 98, 43)
SR = 44100


def font(name, size, variation=None):
    f = ImageFont.truetype(os.path.join(FONTS, name), size)
    if variation:
        f.set_variation_by_name(variation)
    return f


CAPTION = font("IBMPlexSans-VF.ttf", 30, "Medium")
CHAPTER = font("IBMPlexMono-Medium.ttf", 16)
BRAND = font("IBMPlexMono-Medium.ttf", 15)


def chunks(words):
    """Split narration into caption lines at punctuation, ~4-10 words each."""
    out, cur = [], []
    for w in words:
        cur.append(w)
        text = " ".join(x[2] for x in cur)
        if (len(cur) >= 4 and w[2][-1] in ",.;:?!") or len(cur) >= 10 or len(text) > 64:
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    spans = []
    for i, c in enumerate(out):
        start = c[0][0]
        end = out[i + 1][0][0] if i + 1 < len(out) else c[-1][1] + 0.5
        spans.append((start, end, " ".join(x[2] for x in c)))
    return spans


_band_cache = {}


def band(chapter: str, caption: str) -> Image.Image:
    key = (chapter, caption)
    if key in _band_cache:
        return _band_cache[key]
    im = Image.new("RGB", (W, H - CONTENT_H), PAPER)
    d = ImageDraw.Draw(im)
    d.line([(0, 0), (W, 0)], fill=LINE, width=1)
    # chapter tag, left
    num, _, rest = chapter.partition(" · ")
    x = 40
    if rest:
        d.text((x, 45), num, font=CHAPTER, fill=SIGNAL, anchor="lm")
        x += d.textlength(num + " ", font=CHAPTER) + 4
        d.text((x, 45), "· " + rest.upper(), font=CHAPTER, fill=MUTED, anchor="lm")
    else:
        d.text((x, 45), chapter.upper(), font=CHAPTER, fill=MUTED, anchor="lm")
    # brand, right
    bx = W - 40 - d.textlength("STORMLINE", font=BRAND)
    d.text((bx, 45), "STORMLINE", font=BRAND, fill=MUTED, anchor="lm")
    for i, (yy, x0, x1, col) in enumerate([(37, 0, 18, (29, 58, 95)), (44, 0, 7, (29, 58, 95)), (44, 11, 18, SIGNAL), (51, 0, 18, (29, 58, 95))]):
        d.rounded_rectangle([bx - 30 + x0, yy - 1.5, bx - 30 + x1, yy + 1.5], radius=1, fill=col)
    # caption, centred
    if caption:
        f = CAPTION
        while d.textlength(caption, font=f) > 1180 and f.size > 22:
            f = font("IBMPlexSans-VF.ttf", f.size - 1, "Medium")
        d.text((W / 2, 45), caption, font=f, fill=INK, anchor="mm")
    _band_cache[key] = im
    return im


def decode_audio(path: str) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def main(filters):
    script = json.load(open(os.path.join(HERE, "script.json")))
    timeline = json.load(open(os.path.join(WORK, "timeline.json")))
    shots = json.load(open(os.path.join(WORK, "shots.json")))
    scenes = [s for s in script["scenes"] if not filters or any(f in s["id"] for f in filters)]
    os.makedirs(OUT, exist_ok=True)
    name = "stormline-demo.mp4" if not filters else "preview.mp4"
    out_path = os.path.join(OUT, name)

    # ---- narration track
    audio = []
    for sc in scenes:
        tl = timeline[sc["id"]]
        total = int(round((PRE + tl["duration"] + TAIL) * SR))
        voice = decode_audio(os.path.join(WORK, "voice", sc["id"] + ".mp3"))
        buf = np.zeros(total, dtype=np.float32)
        start = int(PRE * SR)
        n = min(len(voice), total - start)
        buf[start:start + n] = voice[:n]
        audio.append(buf)
    wav = os.path.join(WORK, "narration.f32")
    np.concatenate(audio).tofile(wav)

    enc = subprocess.Popen([
        "ffmpeg", "-y", "-v", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", wav,
        "-af", "loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000",
        "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-tune", "animation",
        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", out_path,
    ], stdin=subprocess.PIPE)

    frame = Image.new("RGB", (W, H), PAPER)
    for sc in scenes:
        tl = timeline[sc["id"]]
        words = [(s + PRE, e + PRE, w) for s, e, w in tl["words"]]
        caps = chunks(words)
        scene_shots = [s for s in shots if s["scene"] == sc["id"]]
        scene_dur = PRE + tl["duration"] + TAIL
        n_frames = int(round(scene_dur * FPS))
        print(f"{sc['id']}: {scene_dur:.1f}s", flush=True)
        loaded = {}
        for i in range(n_frames):
            t = i / FPS
            shot = next((s for s in scene_shots if s["start"] <= t < s["start"] + s["dur"]), scene_shots[-1])
            meta = loaded.get(shot["dir"])
            if meta is None:
                meta = json.load(open(os.path.join(shot["dir"], "frames.json")))
                meta["rel"] = [ts - meta["start"] for _, ts in meta["frames"]]
                meta["cur"] = None
                loaded[shot["dir"]] = meta
            u = t - shot["start"]
            k = max(0, int(np.searchsorted(meta["rel"], u, side="right")) - 1)
            fname = meta["frames"][k][0]
            if meta["cur"] != fname:
                img = Image.open(os.path.join(shot["dir"], fname)).convert("RGB")
                if img.size != (W, CONTENT_H):
                    img = img.resize((W, CONTENT_H), Image.LANCZOS)
                frame.paste(img, (0, 0))
                meta["cur"] = fname
                for other in loaded.values():
                    if other is not meta:
                        other["cur"] = None
            cap = next((c for s, e, c in caps if s <= t < e), "")
            frame.paste(band(sc.get("chapter", ""), cap), (0, CONTENT_H))
            enc.stdin.write(frame.tobytes())
    enc.stdin.close()
    enc.wait()
    print("wrote", out_path)


if __name__ == "__main__":
    main(sys.argv[1:])
