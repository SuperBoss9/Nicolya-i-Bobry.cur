import phrases from '../../config/phrases.json';

type Surface = 'road' | 'trail' | 'grass' | 'water' | 'swamp';
type Effect =
  | 'axe-brush'
  | 'axe-wood'
  | 'axe-defend'
  | 'kick'
  | 'cough'
  | 'burp'
  | 'fart'
  | 'photo'
  | 'ignite'
  | 'swing'
  | 'impact';
type Bed = 'forest-day' | 'forest-night' | 'fire';
type Volumes = { voice: number; sfx: number; amb: number };
type Sample = Effect | Bed | 'boar-charge' | `boar-${number}` | `dog-${number}` | `step-${Surface}-${number}`;

const voiceFiles: Readonly<Record<string, string>> = phrases.voiceFiles;
const urgent = new Set([phrases.final, phrases.call, phrases.boarAttack]);
const audioRoot = `${import.meta.env.BASE_URL}audio/`;

export class AudioManager {
  private ac: AudioContext | null = null;
  private sfxBus: GainNode | null = null;
  private ambBus: GainNode | null = null;
  private beds = new Map<Bed, GainNode>();
  private buffers = new Map<Sample, Promise<AudioBuffer | null>>();
  private voice: HTMLAudioElement | null = null;
  private queue: string[] = [];
  private nextVoice: number | undefined;
  private lastStepAt = -Infinity;
  private lastBoarAt = -Infinity;
  private lastBarkAt = -Infinity;
  private lastVariant = new Map<string, number>();
  private voiceLine = '';
  private voiceAt = -Infinity;
  private consecutiveVoice = '';
  private playGeneration = 0;
  private bedLevels: Record<Bed, number> = { 'forest-day': 1, 'forest-night': 0, fire: 0 };
  muted = false;
  volumes: Volumes = { voice: 0.9, sfx: 0.5, amb: 0.35 };

  unlock() {
    try {
      if (!this.ac) {
        this.ac = new AudioContext();
        const limiter = this.ac.createDynamicsCompressor();
        limiter.threshold.value = -13;
        limiter.ratio.value = 6;
        limiter.attack.value = 0.004;
        limiter.release.value = 0.14;
        limiter.connect(this.ac.destination);
        this.sfxBus = this.ac.createGain();
        this.ambBus = this.ac.createGain();
        this.sfxBus.connect(limiter);
        this.ambBus.connect(limiter);
        this.updateVolumes();
        for (const bed of ['forest-day', 'forest-night', 'fire'] as const) void this.startBed(bed, this.ac);
      }
      if (this.ac.state === 'suspended') void this.ac.resume().catch(() => undefined);
    } catch {
      // The game can play its dialogue clips even if Web Audio is unavailable.
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) {
      this.playGeneration++;
      this.queue = [];
      window.clearTimeout(this.nextVoice);
      this.nextVoice = undefined;
      this.stopVoice();
    }
    this.updateVolumes();
  }

  setVolumes(volumes: Partial<Volumes>) {
    this.volumes = { ...this.volumes, ...volumes };
    this.updateVolumes();
  }

  private updateVolumes() {
    if (this.voice) this.voice.volume = this.volumes.voice;
    if (!this.ac) return;
    this.sfxBus?.gain.setTargetAtTime(this.muted ? 0 : this.volumes.sfx, this.ac.currentTime, 0.025);
    this.ambBus?.gain.setTargetAtTime(this.muted ? 0 : this.volumes.amb, this.ac.currentTime, 0.065);
  }

  private stopVoice() {
    if (this.voice) {
      this.voice.onended = this.voice.onerror = null;
      this.voice.pause();
    }
    this.voice = null;
    this.voiceLine = '';
  }

  flushQueue(lines: string[]) {
    for (const line of lines.splice(0)) {
      if (this.muted || !Object.hasOwn(voiceFiles, line) || this.queue.includes(line) || line === this.voiceLine) continue;
      if (urgent.has(line)) {
        this.queue = [line];
        this.stopVoice();
        window.clearTimeout(this.nextVoice);
        this.nextVoice = undefined;
      } else {
        if (line === this.consecutiveVoice && performance.now() - this.voiceAt < 4800) continue;
        if (this.queue.length >= 2) this.queue.shift();
        this.queue.push(line);
      }
      this.playVoice();
    }
  }

  private playVoice() {
    if (this.muted || this.voice || this.nextVoice != null) return;
    const line = this.queue.shift();
    if (!line) return;
    const voice = new Audio(`${audioRoot}voice/${voiceFiles[line]}.wav`);
    this.voice = voice;
    this.voiceLine = this.consecutiveVoice = line;
    this.voiceAt = performance.now();
    voice.volume = this.volumes.voice;
    const finish = () => {
      if (this.voice !== voice) return;
      this.stopVoice();
      this.nextVoice = window.setTimeout(() => {
        this.nextVoice = undefined;
        this.playVoice();
      }, 170);
    };
    voice.onended = voice.onerror = finish;
    void voice.play().catch(finish);
  }

  private load(key: Sample, ac: AudioContext): Promise<AudioBuffer | null> {
    const existing = this.buffers.get(key);
    if (existing) return existing;
    const pending = fetch(`${audioRoot}sfx/${key}.wav`)
      .then((response) => {
        if (!response.ok) throw new Error(`Audio sample ${key}: ${response.status}`);
        return response.arrayBuffer();
      })
      .then((data) => ac.decodeAudioData(data))
      .catch(() => {
        this.buffers.delete(key);
        return null;
      });
    this.buffers.set(key, pending);
    return pending;
  }

  private async sample(key: Sample, gain: number, rate = 1, delay = 0) {
    const ac = this.ac;
    const bus = this.sfxBus;
    if (this.muted || !this.volumes.sfx || !ac || !bus) return;
    const generation = this.playGeneration;
    const buffer = await this.load(key, ac);
    if (!buffer || this.muted || generation !== this.playGeneration) return;
    const source = ac.createBufferSource();
    const level = ac.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    level.gain.value = gain;
    source.connect(level).connect(bus);
    source.start(ac.currentTime + delay);
  }

  private variant(group: string, count: number) {
    const previous = this.lastVariant.get(group) ?? 0;
    let number = 1 + Math.floor(Math.random() * (count - (previous ? 1 : 0)));
    if (previous && number >= previous) number++;
    this.lastVariant.set(group, number);
    return number;
  }

  step(surface: Surface, running: boolean) {
    const now = performance.now();
    const wet = surface === 'swamp' || surface === 'water';
    const gap = running ? 155 : wet ? 305 : 245;
    if (now - this.lastStepAt < gap) return;
    this.lastStepAt = now;
    const key = `step-${surface}` as const;
    void this.sample(`${key}-${this.variant(key, 4)}`, running ? 0.82 : 0.62, 0.94 + Math.random() * 0.12);
  }

  effect(kind: Effect) {
    const gain = kind === 'fart' ? 0.68 : kind === 'burp' ? 0.78 : 0.83;
    void this.sample(kind, gain, kind === 'burp' ? 0.92 + Math.random() * 0.12 : 1);
  }

  boarOink(distance: number, charge = false) {
    const now = performance.now();
    if (!charge && now - this.lastBoarAt < 1550) return;
    this.lastBoarAt = now;
    if (charge) {
      void this.sample('boar-charge', 0.92);
    } else {
      void this.sample(`boar-${this.variant('boar', 3)}`, Math.max(0.19, 0.82 - distance * 0.067));
    }
  }

  dogBark() {
    const now = performance.now();
    if (now - this.lastBarkAt < 1500) return;
    this.lastBarkAt = now;
    void this.sample(`dog-${this.variant('dog', 3)}`, 0.74);
  }

  battle(hitBoss: boolean, hitKolya: boolean) {
    void this.sample('swing', 0.75);
    if (hitBoss) void this.sample('impact', 0.95, 1.04, 0.06);
    if (hitKolya) void this.sample('impact', 0.9, 0.83, 0.28);
  }

  private async startBed(key: Bed, ac: AudioContext) {
    const buffer = await this.load(key, ac);
    if (!buffer || !this.ambBus) return;
    const source = ac.createBufferSource();
    const level = ac.createGain();
    source.buffer = buffer;
    source.loop = true;
    level.gain.value = this.bedLevels[key];
    source.connect(level).connect(this.ambBus);
    this.beds.set(key, level);
    source.start();
  }

  setEnvironment(darkness: number, fire: boolean) {
    if (!this.ac) return;
    const night = Math.min(1, Math.max(0, (darkness - 0.12) / 0.67));
    const levels = { 'forest-day': 0.65 * (1 - night), 'forest-night': 0.70 * night, fire: fire ? 0.83 : 0 };
    for (const key of ['forest-day', 'forest-night', 'fire'] as const) {
      if (Math.abs(levels[key] - this.bedLevels[key]) < 0.009) continue;
      this.bedLevels[key] = levels[key];
      this.beds.get(key)?.gain.setTargetAtTime(levels[key], this.ac.currentTime, key === 'fire' ? 0.23 : 0.65);
    }
  }
}
