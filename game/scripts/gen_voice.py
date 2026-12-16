"""Offline Kolya voice: pip install piper-tts numpy scipy
python -m piper_tts.download_voices ru_RU-denis-medium
python scripts/gen_voice.py ru_RU-denis-medium.onnx
"""
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from piper_tts import PiperVoice, SynthesisConfig
from scipy import signal
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "audio" / "voice"


def generate(model):
    voice = PiperVoice.load(model)
    rate = voice.config.sample_rate
    config = SynthesisConfig(length_scale=0.95, noise_scale=0.5, noise_w_scale=0.333,
                             sentence_silence=0.16)
    phrases = json.loads((ROOT / "config/phrases.json").read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    import shutil

    with TemporaryDirectory(dir=OUT) as tmp:
        only = set(sys.argv[2:]) if len(sys.argv) > 2 else None
        for text, key in phrases["voiceFiles"].items():
            if only is not None and key not in only:
                continue
            raw = np.concatenate([c.audio_float_array for c in voice.synthesize(text, config)])
            # Kolya: lower register; friend/camp: slightly different
            if key.startswith("kolya_"):
                audio = signal.resample_poly(raw, 112, 100)
                lows = signal.butter(2, [80, 250], fs=rate, btype="bandpass", output="sos")
                audio = np.tanh(1.65 * (audio + 0.38 * signal.sosfilt(lows, audio)))
            elif key.startswith("friend_"):
                audio = signal.resample_poly(raw, 100, 100)
                lows = signal.butter(2, [100, 400], fs=rate, btype="bandpass", output="sos")
                audio = np.tanh(1.35 * (audio + 0.22 * signal.sosfilt(lows, audio)))
            else:
                audio = signal.resample_poly(raw, 105, 100)
                lows = signal.butter(2, [90, 320], fs=rate, btype="bandpass", output="sos")
                audio = np.tanh(1.45 * (audio + 0.28 * signal.sosfilt(lows, audio)))
            peak = np.max(np.abs(audio))
            if not np.isfinite(peak) or peak < 0.05 or len(audio) < rate * 0.25:
                raise ValueError(f"Empty or invalid speech: {key}")
            dest = Path(tmp) / f"{key}.wav"
            wavfile.write(dest, rate, np.int16(audio * (29000 / peak)))
            print(key, round(len(audio) / rate, 2))
        for path in Path(tmp).glob("*.wav"):
            target = OUT / path.name
            try:
                path.replace(target)
            except OSError:
                shutil.copy2(path, target)


if __name__ == "__main__":
    generate(sys.argv[1])
