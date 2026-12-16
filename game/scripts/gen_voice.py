"""Rebuild the Russian voice clips with Piper and FFmpeg.

python -m pip install piper-tts numpy
python -m piper_tts.download_voices ru_RU-denis-medium
python scripts/gen_voice.py ru_RU-denis-medium.onnx
"""
import argparse
import json
import subprocess
import wave
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from piper_tts import PiperVoice, SynthesisConfig

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "audio" / "voice"

# Sentences for synthesis which need a different pause or pronunciation from the subtitles.
DIRECTION = {
    "kolya_intro": "До бобров тут недалеко. Я дорогу знаю.",
    "kolya_call": "А-а-а! У-у-у!",
    "kolya_axe": "Рубим. Путь свободен.",
    "kolya_bushes": "Да ёб твою мать! Опять кусты!",
    "kolya_cutlet": "А в тюрьме сейчас котлетка... с пюрешкой.",
    "kolya_stew_hot": "М-м-м. Вкуснятина!",
    "kolya_mushroom_bad": "Ой. Это от грибов. Сейчас будет концерт.",
}
SHORT = {"kolya_boar", "kolya_axe", "kolya_squelch", "kolya_knee", "kolya_alive"}


def synthesize(voice, key, text):
    calls = key == "kolya_call"
    settings = SynthesisConfig(
        length_scale=1.16 if calls else (0.90 if key in SHORT else 0.97),
        noise_scale=0.46,
        noise_w_scale=0.28,
    )
    rate = voice.config.sample_rate
    parts = []
    for chunk in voice.synthesize(DIRECTION.get(key, text), settings):
        samples = chunk.audio_float_array
        voiced = np.flatnonzero(np.abs(samples) > 0.009)
        if not len(voiced):
            continue
        first = max(0, voiced[0] - int(0.026 * rate))
        end = min(len(samples), voiced[-1] + int(0.068 * rate))
        parts.append(samples[first:end].copy())
        parts.append(np.zeros(int(rate * (0.09 if calls else 0.145)), dtype=np.float32))
    if not parts:
        raise ValueError(f"No speech generated for {key}")
    audio = np.concatenate(parts)
    if not np.all(np.isfinite(audio)) or np.max(np.abs(audio)) < 0.05:
        raise ValueError(f"Invalid speech generated for {key}")
    return (np.clip(audio, -1, 1) * 32767).astype("<i2")


def generate(model, only):
    voice = PiperVoice.load(model)
    rate = voice.config.sample_rate
    phrases = json.loads((ROOT / "config/phrases.json").read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as temp_dir:
        temp = Path(temp_dir)
        source = temp / "input.wav"
        for text, key in phrases["voiceFiles"].items():
            if not key.startswith("kolya_"):
                continue
            if only and key not in only:
                continue
            with wave.open(str(source), "wb") as stream:
                stream.setparams((1, 2, rate, 0, "NONE", "not compressed"))
                stream.writeframes(synthesize(voice, key, text).tobytes())
            low_rate = round(rate * (0.90 if key == "kolya_call" else 0.935))
            filters = (
                f"asetrate={low_rate},aresample=24000,"
                "highpass=f=68,equalizer=f=165:t=q:w=0.9:g=2.2,"
                "equalizer=f=3300:t=q:w=1:g=-1.8,"
                "acompressor=threshold=0.13:ratio=2.5:attack=7:release=90,"
                "volume=1.55,alimiter=limit=0.85:level=0:latency=1"
            )
            target = temp / f"{key}.wav"
            subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-i", str(source), "-af", filters, str(target)],
                check=True,
            )
            (OUT / target.name).write_bytes(target.read_bytes())
            print(key, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("only", nargs="*")
    args = parser.parse_args()
    generate(args.model, set(args.only))
