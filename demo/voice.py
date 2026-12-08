"""Narration: one ElevenLabs request per scene, with character timestamps for captions.

Writes work/voice/<scene>.mp3 and work/timeline.json ({scene: {duration, words: [[start, end, word]]}}).
Key is read from ~/.config/elevenlabs/api_key_deepanshu1422 (override: EL_KEY_FILE) and never printed.
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.join(HERE, "work")
MODEL = os.environ.get("EL_MODEL", "eleven_v4")


def synth(text: str, voice: str) -> dict:
    key = open(os.path.expanduser(os.environ.get("EL_KEY_FILE", "~/.config/elevenlabs/api_key_deepanshu1422"))).read().strip()
    body = json.dumps({
        "text": text,
        "model_id": MODEL,
        "voice_settings": {"stability": 0.55, "similarity_boost": 0.8, "style": 0.15, "speed": 1.0},
    }).encode()
    url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice}/with-timestamps?output_format=mp3_44100_192"
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, data=body, headers={"xi-api-key": key, "Content-Type": "application/json"})
            return json.load(urllib.request.urlopen(req, timeout=180))
        except Exception as e:  # noqa: BLE001
            print("retry", attempt, getattr(e, "code", e), file=sys.stderr)
            time.sleep(4 * (attempt + 1))
    raise RuntimeError("ElevenLabs failed")


def words_from_alignment(al: dict) -> list:
    chars, starts, ends = al["characters"], al["character_start_times_seconds"], al["character_end_times_seconds"]
    out, cur, s0 = [], "", None
    for c, s, e in zip(chars, starts, ends):
        if c.isspace():
            if cur:
                out.append([s0, last_e, cur])
            cur, s0 = "", None
            continue
        if not cur:
            s0 = s
        cur += c
        last_e = e
    if cur:
        out.append([s0, last_e, cur])
    return out


def main(only: set[str]):
    script = json.load(open(os.path.join(HERE, "script.json")))
    os.makedirs(os.path.join(WORK, "voice"), exist_ok=True)
    tl_path = os.path.join(WORK, "timeline.json")
    timeline = json.load(open(tl_path)) if os.path.exists(tl_path) else {}
    for sc in script["scenes"]:
        if only and sc["id"] not in only and sc["id"] in timeline:
            continue
        if not only and sc["id"] in timeline and timeline[sc["id"]].get("text") == sc["text"]:
            continue
        res = synth(sc["text"], script["voice"])
        mp3 = os.path.join(WORK, "voice", sc["id"] + ".mp3")
        open(mp3, "wb").write(base64.b64decode(res["audio_base64"]))
        dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp3],
                                   capture_output=True, text=True, check=True).stdout)
        timeline[sc["id"]] = {"text": sc["text"], "duration": dur, "words": words_from_alignment(res["alignment"])}
        json.dump(timeline, open(tl_path, "w"), indent=1)
        print(f"{sc['id']}: {dur:.1f}s")
    print("total", round(sum(v["duration"] for v in timeline.values()), 1), "s")


if __name__ == "__main__":
    main(set(sys.argv[1:]))
