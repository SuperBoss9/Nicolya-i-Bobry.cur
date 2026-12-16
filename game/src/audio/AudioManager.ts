import phrases from '../../config/phrases.json';

export class AudioManager {
  private ac: AudioContext | null = null;
  private master = 1;
  private voiceGain = 0.9;
  private sfxGain = 0.5;
  private ambGain = 0.35;
  muted = false;
  private voice: HTMLAudioElement | null = null;
  private lastVoiceAt = 0;
  private stepLast = 0;
  private ambNodes: AudioBufferSourceNode[] = [];
  private unlocked = false;
  private queue: string[] = [];
  private speaking = false;
  private lastBoarAt = 0;
  private lastBarkAt = 0;

  volumes = { voice: 0.9, sfx: 0.5, amb: 0.35 };

  unlock() {
    if (this.unlocked) return;
    try {
      this.ac = this.ac || new AudioContext();
      this.ac.resume();
      this.unlocked = true;
      this.startAmbient();
    } catch {
      /* ignore */
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (m) {
      if (this.voice) {
        this.voice.pause();
        this.voice = null;
      }
      try {
        speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
      this.speaking = false;
      this.queue = [];
    }
  }

  setVolumes(v: { voice?: number; sfx?: number; amb?: number }) {
    if (v.voice != null) this.voiceGain = v.voice;
    if (v.sfx != null) this.sfxGain = v.sfx;
    if (v.amb != null) this.ambGain = v.amb;
    this.volumes = { voice: this.voiceGain, sfx: this.sfxGain, amb: this.ambGain };
  }

  private ctx() {
    this.ac = this.ac || new AudioContext();
    return this.ac;
  }

  /** Поставить реплику в очередь — не перебивать текущую */
  enqueue(text: string) {
    if (this.muted || !text.trim()) return;
    const t = text.trim();
    // Не копить дубли и не раздувать очередь — фразы не наезжают
    if (this.queue.includes(t)) return;
    if (this.queue.length >= 3) return;
    this.queue.push(t);
    this.pump();
  }

  say(text: string, _force = false) {
    // force больше не обрывает текущую реплику — только в очередь
    this.enqueue(text);
  }

  private pump() {
    if (this.muted || this.speaking || !this.queue.length) return;
    // Пауза между фразами, чтобы не сливались
    if (performance.now() - this.lastVoiceAt < 280) {
      setTimeout(() => this.pump(), 300);
      return;
    }
    const text = this.queue.shift()!;
    this.speaking = true;
    this.lastVoiceAt = performance.now();

    const map = phrases.voiceFiles as Record<string, string>;
    const key = map[text];
    const finish = () => {
      this.speaking = false;
      this.voice = null;
      this.lastVoiceAt = performance.now();
      setTimeout(() => this.pump(), 220);
    };
    const tryPlay = (ext: string): boolean => {
      if (!key) return false;
      const a = new Audio(`./audio/voice/${key}.${ext}`);
      a.volume = this.voiceGain * this.master;
      this.voice = a;
      a.onended = finish;
      a.onerror = () => {
        if (ext === 'wav') this.ttsFallback(text);
        else if (!tryPlay('wav')) this.ttsFallback(text);
      };
      a.play().catch(() => {
        if (ext === 'wav') this.ttsFallback(text);
        else if (!tryPlay('wav')) this.ttsFallback(text);
      });
      return true;
    };

    // WAV предпочтительнее (качественная перегенерация); mp3 — запасной
    if (key && tryPlay('wav')) return;
    if (key && tryPlay('mp3')) return;
    this.ttsFallback(text);
  }

  private ttsFallback(text: string) {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ru-RU';
      u.rate = 0.82;
      u.pitch = 0.55; // ниже — «бородатый» тембр
      u.volume = this.voiceGain;
      const voices = speechSynthesis.getVoices();
      const ru =
        voices.find((v) => /dmitry|pavel|male|муж/i.test(v.name) && v.lang.startsWith('ru')) ||
        voices.find((v) => v.lang.startsWith('ru'));
      if (ru) u.voice = ru;
      u.onend = () => {
        this.speaking = false;
        this.lastVoiceAt = performance.now();
        setTimeout(() => this.pump(), 220);
      };
      u.onerror = () => {
        this.speaking = false;
        setTimeout(() => this.pump(), 120);
      };
      speechSynthesis.speak(u);
    } catch {
      this.speaking = false;
    }
  }

  flushQueue(queue: string[]) {
    while (queue.length) this.enqueue(queue.shift()!);
  }

  step(kind: 'road' | 'grass' | 'water' | 'swamp' | 'bump') {
    if (this.muted) return;
    const now = performance.now();
    const gap = kind === 'water' || kind === 'swamp' ? 170 : 220;
    if (now - this.stepLast < gap) return;
    this.stepLast = now;
    if (kind === 'water' || kind === 'swamp') {
      this.squelch();
      return;
    }
    this.noise(kind);
  }

  /** Хлюп по болоту / луже — короткий чавкающий удар, не гул */
  squelch() {
    if (this.muted) return;
    try {
      this.unlock();
      const ac = this.ctx();
      const now = ac.currentTime;
      const count = Math.floor(ac.sampleRate * 0.14);
      const b = ac.createBuffer(1, count, ac.sampleRate);
      const d = b.getChannelData(0);
      let last = 0;
      for (let i = 0; i < count; i++) {
        const n = Math.random() * 2 - 1;
        last = last * 0.55 + n * 0.45;
        const t = i / count;
        const env = t < 0.12 ? t / 0.12 : Math.exp(-9 * (t - 0.12));
        // «чавк»: шум + короткий низкий щелчок
        const pop = Math.sin(2 * Math.PI * (90 + 40 * t) * t) * Math.exp(-28 * t);
        d[i] = (last * 0.55 + pop * 0.7) * env;
      }
      const src = ac.createBufferSource();
      const f = ac.createBiquadFilter();
      const g = ac.createGain();
      src.buffer = b;
      f.type = 'lowpass';
      f.frequency.value = 900;
      g.gain.value = 0.42 * this.sfxGain;
      src.connect(f);
      f.connect(g);
      g.connect(ac.destination);
      src.start();
    } catch {
      /* ignore */
    }
  }

  /** Клич Тарзана — долгий громкий вой */
  tarzanYell() {
    if (this.muted) return;
    try {
      this.unlock();
      const ac = this.ctx();
      const now = ac.currentTime;
      const dur = 2.4;
      const o = ac.createOscillator();
      const o2 = ac.createOscillator();
      const g = ac.createGain();
      const f = ac.createBiquadFilter();
      o.type = 'sawtooth';
      o2.type = 'triangle';
      o.frequency.setValueAtTime(220, now);
      o.frequency.linearRampToValueAtTime(480, now + 0.45);
      o.frequency.linearRampToValueAtTime(160, now + 1.1);
      o.frequency.linearRampToValueAtTime(420, now + 1.7);
      o.frequency.exponentialRampToValueAtTime(90, now + dur);
      o2.frequency.setValueAtTime(110, now);
      o2.frequency.linearRampToValueAtTime(240, now + 0.5);
      o2.frequency.exponentialRampToValueAtTime(70, now + dur);
      f.type = 'bandpass';
      f.frequency.value = 700;
      f.Q.value = 0.8;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.55 * this.sfxGain, now + 0.08);
      g.gain.setValueAtTime(0.5 * this.sfxGain, now + 1.2);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      o.connect(f);
      o2.connect(f);
      f.connect(g);
      g.connect(ac.destination);
      o.start(now);
      o2.start(now);
      o.stop(now + dur + 0.05);
      o2.stop(now + dur + 0.05);
    } catch {
      /* ignore */
    }
  }

  boarOink() {
    if (this.muted) return;
    const now = performance.now();
    if (now - this.lastBoarAt < 900) return;
    this.lastBoarAt = now;
    this.noise('boar');
  }

  dogBark() {
    if (this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastBarkAt < 380) return;
    this.lastBarkAt = nowMs;
    try {
      this.unlock();
      const ac = this.ctx();
      const now = ac.currentTime;
      // Громкое «тяв-тяв-тяв»
      for (let k = 0; k < 3; k++) {
        const o = ac.createOscillator();
        const o2 = ac.createOscillator();
        const g = ac.createGain();
        const f = ac.createBiquadFilter();
        o.type = 'sawtooth';
        o2.type = 'square';
        const t0 = now + k * 0.13;
        o.frequency.setValueAtTime(640 - k * 30, t0);
        o.frequency.exponentialRampToValueAtTime(220, t0 + 0.09);
        o2.frequency.setValueAtTime(880 - k * 40, t0);
        o2.frequency.exponentialRampToValueAtTime(300, t0 + 0.08);
        f.type = 'bandpass';
        f.frequency.value = 1200;
        f.Q.value = 3.5;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.48 * this.sfxGain, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
        o.connect(f);
        o2.connect(f);
        f.connect(g);
        g.connect(ac.destination);
        o.start(t0);
        o2.start(t0);
        o.stop(t0 + 0.12);
        o2.stop(t0 + 0.12);
      }
    } catch {
      /* ignore */
    }
  }

  /** A swish, followed by a short percussive accent for each successful hit. */
  battle(hitBoss: boolean, hitKolya: boolean) {
    if (this.muted || !this.sfxGain) return;
    this.unlock();
    const ac = this.ac;
    if (!ac) return;
    const samples = ac.createBuffer(1, Math.ceil(ac.sampleRate * 0.65), ac.sampleRate);
    const data = samples.getChannelData(0);
    const impacts = [];
    if (hitBoss) impacts.push({ start: 0.105, frequency: 84 });
    if (hitKolya) impacts.push({ start: 0.32, frequency: 65 });
    let wind = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / ac.sampleRate;
      const n = Math.random() * 2 - 1;
      wind = wind * 0.8 + n * 0.2;
      if (t < 0.17) data[i] = wind * Math.sin(Math.PI * t / 0.17) ** 2;
      for (const { start, frequency } of impacts) {
        const u = t - start;
        if (u < 0 || u > 0.28) continue;
        const tone = Math.sin(2 * Math.PI * (u * frequency + 1.6 * (1 - Math.exp(-70 * u))));
        data[i] += 0.58 * tone * Math.exp(-23 * u) + 0.38 * n * Math.exp(-70 * u);
      }
    }
    const src = ac.createBufferSource();
    const gain = ac.createGain();
    gain.gain.value = this.sfxGain;
    src.buffer = samples;
    src.connect(gain).connect(ac.destination);
    src.start();
  }

  noise(kind: string) {
    if (this.muted) return;
    try {
      this.unlock();
      const ac = this.ctx();
      if (kind === 'boar') {
        this.synthBoar(ac);
        return;
      }
      const lens: Record<string, number> = {
        road: 0.095,
        grass: 0.15,
        water: 0.32,
        bump: 0.28,
        cough: 0.35,
        fire: 0.09,
        fart: 1.15,
        axe: 0.2,
        photo: 0.08,
      };
      const len = lens[kind] || 0.12;
      const count = Math.floor(ac.sampleRate * len);
      const b = ac.createBuffer(1, count, ac.sampleRate);
      const d = b.getChannelData(0);
      let last = 0;
      for (let i = 0; i < count; i++) {
        const n = Math.random() * 2 - 1;
        last = last * 0.74 + n * 0.26;
        let sample = last;
        if (kind === 'road') sample = n * 0.5 + last * 0.5;
        if (kind === 'water') sample = last * 0.85 + Math.sin(i * 0.04) * 0.35 + n * 0.25;
        if (kind === 'fart') {
          const t = i / count;
          const buzz = Math.sin(2 * Math.PI * (55 + 25 * Math.sin(t * 9)) * t * 8);
          sample = last * 0.55 + buzz * 0.55 + Math.sin(i * 0.012) * 0.35;
        }
        d[i] = sample * Math.sin((Math.PI * i) / count) ** 0.65;
      }
      const src = ac.createBufferSource();
      const f = ac.createBiquadFilter();
      const g = ac.createGain();
      src.buffer = b;
      f.type = kind === 'road' || kind === 'photo' ? 'highpass' : 'lowpass';
      const freqs: Record<string, number> = {
        road: 850,
        grass: 520,
        water: 520,
        bump: 210,
        cough: 650,
        fire: 1700,
        fart: 180,
        axe: 400,
        photo: 2000,
      };
      f.frequency.value = freqs[kind] || 500;
      const base =
        kind === 'bump'
          ? 0.38
          : kind === 'fart'
            ? 0.62
            : kind === 'water'
              ? 0.32
              : kind === 'cough'
                ? 0.27
                : kind === 'fire'
                  ? 0.035
                  : 0.14;
      g.gain.value = base * this.sfxGain;
      src.connect(f);
      f.connect(g);
      g.connect(ac.destination);
      src.start();
    } catch {
      /* ignore */
    }
  }

  /** Хрюканье кабана: глубже, грязнее, узнаваемее */
  private synthBoar(ac: AudioContext) {
    const now = ac.currentTime;
    for (let k = 0; k < 3; k++) {
      const o = ac.createOscillator();
      const o2 = ac.createOscillator();
      const g = ac.createGain();
      const f = ac.createBiquadFilter();
      o.type = 'sawtooth';
      o2.type = 'triangle';
      const start = now + k * 0.16;
      o.frequency.setValueAtTime(95 - k * 12, start);
      o.frequency.exponentialRampToValueAtTime(48, start + 0.14);
      o2.frequency.setValueAtTime(62 - k * 8, start);
      o2.frequency.exponentialRampToValueAtTime(32, start + 0.14);
      f.type = 'lowpass';
      f.frequency.value = 280;
      f.Q.value = 2.2;
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(0.34 * this.sfxGain, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.15);
      o.connect(f);
      o2.connect(f);
      f.connect(g);
      g.connect(ac.destination);
      o.start(start);
      o2.start(start);
      o.stop(start + 0.17);
      o2.stop(start + 0.17);
    }
    const count = Math.floor(ac.sampleRate * 0.35);
    const b = ac.createBuffer(1, count, ac.sampleRate);
    const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < count; i++) {
      const n = Math.random() * 2 - 1;
      last = last * 0.78 + n * 0.22;
      const env = Math.sin((Math.PI * i) / count);
      d[i] = (last * 0.85 + n * 0.2) * env * env;
    }
    const src = ac.createBufferSource();
    const nf = ac.createBiquadFilter();
    const ng = ac.createGain();
    src.buffer = b;
    nf.type = 'bandpass';
    nf.frequency.value = 380;
    nf.Q.value = 1.1;
    ng.gain.value = 0.4 * this.sfxGain;
    src.connect(nf);
    nf.connect(ng);
    ng.connect(ac.destination);
    src.start(now + 0.02);
  }

  private startAmbient() {
    try {
      const ac = this.ctx();
      const len = ac.sampleRate * 4;
      const b = ac.createBuffer(1, len, ac.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.02;
      const src = ac.createBufferSource();
      src.buffer = b;
      src.loop = true;
      const f = ac.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1200;
      const g = ac.createGain();
      g.gain.value = 0.15 * this.ambGain;
      src.connect(f);
      f.connect(g);
      g.connect(ac.destination);
      src.start();
      this.ambNodes.push(src);
    } catch {
      /* ignore */
    }
  }
}
