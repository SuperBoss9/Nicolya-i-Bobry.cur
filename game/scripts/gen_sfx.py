"""Rebuild the original foley and forest beds. Requires NumPy."""
import wave
from pathlib import Path

import numpy as np

RATE = 24_000
OUT = Path(__file__).resolve().parents[1] / "public" / "audio" / "sfx"
rng = np.random.default_rng(413683)


def timeline(seconds):
    return np.arange(round(seconds * RATE)) / RATE


def noise(t, low, high):
    white = rng.normal(size=t.size)
    freqs = np.fft.rfftfreq(t.size, 1 / RATE)
    shape = (freqs / (freqs + low + 0.01)) ** 3 / (1 + (freqs / high) ** 6)
    band = np.fft.irfft(np.fft.rfft(white) * shape, n=t.size)
    return band / np.sqrt(np.mean(band ** 2))


def tone(t, frequency):
    return np.sin(2 * np.pi * np.cumsum(np.broadcast_to(frequency, t.shape)) / RATE)


def hit(t, when, attack, decay):
    dt = np.maximum(0, t - when)
    return (1 - np.exp(-dt / attack)) * np.exp(-dt / decay)


def mix_at(dest, src, when, gain=1):
    start = round(when * RATE)
    stop = min(len(dest), start + len(src))
    dest[start:stop] += src[:stop - start] * gain


def finish(signal, peak, loop=False):
    if not loop:
        edge = timeline(0.012)
        weight = np.sin(edge * np.pi / (2 * 0.012)) ** 2
        signal[:len(edge)] *= weight
        signal[-len(edge):] *= weight[::-1]
    signal = np.tanh(signal * 0.9)
    return signal * (peak / np.max(np.abs(signal)))


def write(key, signal, peak=0.65, loop=False):
    signal = finish(signal, peak, loop)
    with wave.open(str(OUT / f"{key}.wav"), "wb") as stream:
        stream.setparams((1 if signal.ndim == 1 else signal.shape[1], 2, RATE, 0, "NONE", "not compressed"))
        stream.writeframes((signal * 32767).astype("<i2").tobytes())


def step(kind):
    wet = kind in {"water", "swamp"}
    t = timeline(rng.uniform(0.25, 0.38) if wet else rng.uniform(0.16, 0.25))
    heel = 0.38 * tone(t, 58 + 76 * np.exp(-25 * t)) * hit(t, 0.012, 0.007, 0.036)
    if wet:
        base = 0.42 * noise(t, 220, 2300) * hit(t, 0.029, 0.012, 0.06)
        base += 0.22 * noise(t, 490, 2600) * hit(t, t[-1] * 0.52, 0.02, 0.055)
        for _ in range(9 if kind == "water" else 6):
            at = rng.uniform(0.026, 0.19)
            freq = rng.uniform(460, 1470) if kind == "water" else rng.uniform(125, 580)
            base += rng.uniform(0.09, 0.2) * tone(t, freq * (1 + 0.6 * np.exp(-100 * np.maximum(t - at, 0)))) * hit(t, at, 0.0015, 0.016)
        return (0.25 if kind == "water" else 0.72) * heel + base

    grit = {"road": (420, 4700), "trail": (340, 3100), "grass": (650, 5400)}[kind]
    rough = noise(t, *grit)
    crush = noise(t, 105, 900) * hit(t, 0.012, 0.0045, 0.054)
    accents = np.zeros_like(t)
    for when in np.sort(rng.uniform(0.018, 0.130, 9)):
        accents += rng.uniform(0.05, 0.19) * hit(t, when, 0.0015, rng.uniform(0.008, 0.024))
    toe = 0.7 if kind == "grass" else 0.45
    return heel + 0.30 * crush + rough * (accents + toe * hit(t, 0.073, 0.017, 0.040))


def grunt(t, f0, length):
    a = t / length
    f = f0 * (1.2 - 0.47 * a + 0.10 * np.sin(a * 13)) + 6 * np.sin(a * 42)
    carrier = tone(t, f) + 0.62 * tone(t, f * 2.05) + 0.33 * tone(t, f * 3.17)
    breath = noise(t, 135, 1250) * (0.48 + 0.23 * tone(t, f * 0.53))
    return (0.44 * carrier + breath) * hit(t, 0.012, 0.012, length * 0.27)


def bark(t, frequency):
    f = frequency * (0.58 + 0.82 * np.exp(-17 * t))
    throat = tone(t, f) + 0.63 * tone(t, 2 * f + 6) + 0.35 * tone(t, 3 * f + 17)
    rasp = noise(t, 450, 3200) * (0.65 + 0.35 * tone(t, f))
    return (0.47 * throat + 0.43 * rasp) * hit(t, 0.004, 0.006, 0.054)


def strike(kind):
    t = timeline(0.46)
    swish = noise(t, 390, 3500) * hit(t, 0.014, 0.028, 0.045)
    if kind == "axe-brush":
        leaves = noise(t, 850, 6200)
        return 0.53 * swish + leaves * (0.64 * hit(t, 0.085, 0.002, 0.07) + 0.34 * hit(t, 0.17, 0.01, 0.05))
    if kind == "axe-defend":
        return 0.74 * swish + 0.35 * noise(t, 180, 1250) * hit(t, 0.104, 0.006, 0.06)
    f0 = 112 if kind == "axe-wood" else 63
    crack = noise(t, 560, 5000) * hit(t, 0.101, 0.001, 0.022)
    thud = tone(t, f0 + 80 * np.exp(-55 * np.maximum(t - 0.10, 0))) * hit(t, 0.10, 0.003, 0.047)
    body = noise(t, 115, 1250) * hit(t, 0.1, 0.002, 0.064)
    return 0.3 * swish + 0.44 * crack + 0.57 * thud + 0.55 * body


def ambient(night):
    t = timeline(20)
    left = noise(t, 64, 1700)
    right = noise(t, 64, 1600)
    common = noise(t, 75, 970)
    wind = (0.52 + 0.22 * np.sin(2 * np.pi * (1 / 20) * t + 0.8)
            + 0.13 * np.sin(2 * np.pi * (3 / 20) * t))
    air = np.column_stack((left * 0.32 + common * 0.68, right * 0.32 + common * 0.68))
    air *= wind[:, None] * (0.11 if night else 0.15)
    for i, when in enumerate([1.45, 4.52, 8.15, 11.30, 14.35, 17.50]):
        pan = rng.uniform(0.18, 0.82)
        for j in range(3 if night else rng.integers(2, 5)):
            u = timeline(0.18 if night else rng.uniform(0.11, 0.24))
            f = rng.uniform(3250, 4350) if night else rng.uniform(1420, 3150)
            glide = f * (1 + 0.21 * np.sin((u / u[-1]) * 2.7 + j * 0.4) - 0.20 * u / u[-1])
            call = tone(u, glide) * np.sin(np.pi * u / u[-1]) ** 2
            call *= 0.033 if night else (0.061 if i % 2 == 0 else 0.049)
            at = when + j * (0.20 if night else 0.24)
            mix_at(air[:, 0], call, at, pan)
            mix_at(air[:, 1], call, at, 1 - pan)
    return air


def generate():
    OUT.mkdir(parents=True, exist_ok=True)
    for kind in ("road", "trail", "grass", "swamp", "water"):
        for i in range(1, 5):
            write(f"step-{kind}-{i}", step(kind), 0.43)
    for index in range(1, 4):
        boar = np.zeros_like(timeline(0.86))
        for j, at in enumerate([0.025, 0.27, 0.50]):
            length = rng.uniform(0.16, 0.29)
            mix_at(boar, grunt(timeline(length), rng.uniform(77, 132) - j * 9, length), at, 1 - j * 0.18)
        write(f"boar-{index}", boar)
        dog = np.zeros_like(timeline(0.82))
        for at in [0.023, 0.24, 0.45]:
            mix_at(dog, bark(timeline(0.20), rng.uniform(235, 320)), at)
        write(f"dog-{index}", dog)
    t = timeline(0.49)
    charge = 0.71 * grunt(t, 93, 0.45) + 0.36 * noise(t, 270, 2100) * hit(t, 0.13, 0.022, 0.10)
    write("boar-charge", charge, 0.77)
    for kind in ("axe-brush", "axe-wood", "axe-defend", "kick", "impact"):
        write(kind, strike(kind))
    t = timeline(0.56)
    cough = noise(t, 140, 1800)
    cough = cough * (hit(t, 0.04, 0.004, 0.07) + 0.72 * hit(t, 0.26, 0.004, 0.09))
    cough += tone(t, 117 + 15 * np.sin(27 * t)) * 0.36 * hit(t, 0.04, 0.007, 0.12)
    write("cough", cough, 0.46)
    t = timeline(1.40)
    rumble = tone(t, 41 + 24 * np.exp(-3.2 * t) + 6 * np.sin(t * 34))
    flutter = tone(t, 85 + 9 * np.sin(t * 58)) * 0.27 + noise(t, 85, 390) * 0.27
    write("fart", (rumble + flutter) * (0.68 + 0.32 * np.sin(47 * t)) * hit(t, 0.018, 0.041, 0.33))
    t = timeline(0.14)
    shutter = noise(t, 870, 6300) * (hit(t, 0.016, 0.001, 0.015) + hit(t, 0.05, 0.001, 0.011))
    write("photo", shutter, 0.53)
    t = timeline(0.24)
    write("swing", noise(t, 540, 3000) * hit(t, 0.01, 0.032, 0.049), 0.52)
    t = timeline(1.03)
    write("ignite", noise(t, 380, 4200) * (hit(t, 0.011, 0.002, 0.025) + hit(t, 0.13, 0.035, 0.17)), 0.45)
    t = timeline(7)
    crackle = noise(t, 90, 1100) * 0.038
    for _ in range(34):
        at = rng.uniform(0.17, 6.85)
        pop_t = timeline(0.12)
        pop = noise(pop_t, rng.uniform(225, 850), 5300) * hit(pop_t, 0.007, 0.0007, rng.uniform(0.008, 0.03))
        mix_at(crackle, pop, at, rng.uniform(0.07, 0.39))
    write("fire", crackle, 0.42, loop=True)
    write("forest-day", ambient(False), 0.35, loop=True)
    write("forest-night", ambient(True), 0.35, loop=True)


if __name__ == "__main__":
    generate()
