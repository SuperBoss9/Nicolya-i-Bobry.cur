import balance from '../../config/balance.json';
import phrases from '../../config/phrases.json';
import { RNG } from '../utils/rng';
import { clamp, dist } from '../utils/math';
import { generateWorld, getTile, axeObstacle, travelPass, canSqueezeTree } from '../world/WorldGenerator';
import { findPath, terrainCost } from '../world/Pathfinding';
import type { WorldData, Tile } from '../world/types';
import {
  type Inventory,
  ITEMS,
  SUPPLY_IDS,
  packWeight,
  canMakeFire,
  selectedKnife,
  knifePower,
} from './items';

export interface Companion {
  id: number;
  name: string;
  x: number;
  y: number;
  rx: number;
  ry: number;
  zombie?: boolean;
  /** Мелкая белая собака у одного походника */
  dog?: boolean;
  /** Примерный район потери на карте */
  lostArea?: { x: number; y: number; r: number };
  supplies: Record<string, number>;
}

export interface Boar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  /** Атакующий кабан (на одинокого Колю) */
  hostile?: boolean;
}

export interface LogEntry {
  time: string;
  text: string;
}

export interface GameStats {
  snacks: number;
  fungi: number;
  indigestion: number;
  badCans: number;
  hotMeals: number;
  coldMeals: number;
  waterDrunk: number;
  falls: number;
  stuck: number;
  swears: number;
  lossCount: number;
  reunions: number;
  boarCount: number;
  zombieJoined: number;
  sleepCount: number;
  restCount: number;
  chargeCount: number;
  sharedTotal: number;
  sharedByType: Record<string, number>;
  photos: number;
  points: number;
  steps: number;
  km: number;
  burn: number;
  cleared: number;
}

export type AnimState =
  | 'idle'
  | 'walk'
  | 'tired'
  | 'sit'
  | 'eat'
  | 'drink'
  | 'chop'
  | 'photo'
  | 'sleep'
  | 'cough'
  | 'fart'
  | 'throw'
  | 'splash';

export class GameState {
  world: WorldData;
  rng: RNG;
  startHour: number;
  minutes = 0;
  inv: Inventory;
  initialInv: Inventory;

  x: number;
  y: number;
  rx: number;
  ry: number;
  heading = { x: 1, y: 0 };
  path: { x: number; y: number }[] = [];
  trail: { x: number; y: number }[] = [];
  plannedDest: { x: number; y: number } | null = null;
  plannedPath: { x: number; y: number }[] = [];
  routeError = '';
  followBudget = 0;

  energy: number;
  stamina: number;
  water: number;
  wet = 0;
  rage = 0;
  sanity: number;
  phone: number;
  torchOn = false;
  bankUsed = false;

  party: Companion[] = [];
  lost: Companion[] = [];
  zombie: Companion | null = null;
  zombies: Companion[] = [];
  zombieFound = false;
  boars: Boar[] = [];

  restOpen = false;
  restFire = false;
  restStarted = 0;
  sleeping = false;
  sleepProgress = 0;
  sleepWakeHour = 6;
  sleepTargetMinutes = 240;
  campSeen = false;
  campDone = false;
  /** HP главаря в бою (0..100), null если бой не начат */
  bossHp: number | null = null;
  kolyaFightHp = 100;
  campTradeDone = false;
  done = false;
  finalLinePlayed = false;
  /** Травма 0..100 — замедляет и жрёт силы, лечится аптечкой */
  injury = 0;
  /** Натянутая верёвка через воду: клетки переправы до берега */
  ropeBridge: { cells: { x: number; y: number }[]; ax: number; ay: number; bx: number; by: number } | null =
    null;
  /** Слэп по болоту вместо повторных реплик */
  swampSquelch = false;
  private swampSpoken = false;
  private lastStuckLogAt = -Infinity;
  private lastSwearAt = -Infinity;
  private lastVoiceKey = '';
  private lastVoiceAt = -Infinity;
  private forestSteps = 0;
  private aloneBoarCheckAt = 0;
  /** Отпинывание кабана (Действие), не топор */
  private kickDefendUntil = 0;
  raining = false;
  private rainEndsAt = 0;
  private rainDayUsed = 0;
  private lastWeatherHour = -1;
  /** Собака гонит кабана — для визуала */
  dogChase: { x: number; y: number; until: number } | null = null;
  needBattleSfx: { hitBoss: boolean; hitKolya: boolean } | null = null;
  needDogBark = false;
  needBoarAttackSfx = false;
  needTarzanCall = false;
  /** После ухода из лагеря не открывать диалог, пока не отойдёшь */
  campDismissed = false;

  gpsX: number;
  gpsY: number;
  gpsBad = false;
  gpsRadius = 0;

  logs: LogEntry[] = [];
  lastEvent = 0;
  effectUntil = 0;
  fartUntil = 0;
  canThrowUntil = 0;
  coughUntil = 0;
  chopUntil = 0;
  anim: AnimState = 'idle';
  animUntil = 0;

  fungi = 0;
  badFungusAt: number;
  /** One indigestion slot (1..10) per block of 10 mushrooms */
  fungusBadSlots: number[] = [];

  stats: GameStats;
  get day() {
    return 1 + Math.floor((this.startHour * 60 + this.minutes) / 1440);
  }
  moveCooldown = 0;
  mapOpenSeconds = 0;

  voiceQueue: string[] = [];
  running = false;
  lastLogText = '';
  lastLogAt = 0;
  chopping: { x: number; y: number; until: number; cost: number; mins: number } | null = null;
  /** Trail of recent positions for companion follow */
  followTrail: { x: number; y: number }[] = [];

  constructor(seed: number, startHour: number, inv: Inventory) {
    this.rng = new RNG(seed);
    this.world = generateWorld(seed);
    this.startHour = startHour;
    this.inv = { ...inv };
    this.initialInv = { ...inv };
    const { start } = this.world.meta;
    this.x = start.x;
    this.y = start.y;
    this.rx = start.x;
    this.ry = start.y;
    this.gpsX = start.x;
    this.gpsY = start.y;
    this.energy = balance.startEnergy;
    this.stamina = balance.startStamina;
    this.water = balance.startWater;
    this.sanity = balance.startSanity;
    this.phone = balance.startPhone;
    this.badFungusAt = this.rng.int(1, 10);
    this.fungusBadSlots = [this.badFungusAt];

    this.stats = {
      snacks: 0,
      fungi: 0,
      indigestion: 0,
      badCans: 0,
      hotMeals: 0,
      coldMeals: 0,
      waterDrunk: 0,
      falls: 0,
      stuck: 0,
      swears: 0,
      lossCount: 0,
      reunions: 0,
      boarCount: 0,
      zombieJoined: 0,
      sleepCount: 0,
      restCount: 0,
      chargeCount: 0,
      sharedTotal: 0,
      sharedByType: {},
      photos: 0,
      points: 0,
      steps: 0,
      km: 0,
      burn: 0,
      cleared: 0,
    };

    for (let i = 0; i < 6; i++) {
      this.trail.push({ x: start.x, y: start.y + 3 - Math.floor(i / 2) });
    }
    this.trail.push({ ...start });
    for (let i = 0; i < 24; i++) this.followTrail.push({ x: start.x, y: start.y });

    this.party = [1, 2, 3].map((id) => ({
      id,
      name: `Спутник ${id}`,
      x: start.x - id,
      y: start.y,
      rx: start.x - id,
      ry: start.y,
      dog: id === 1,
      supplies: {},
    }));
    this.initPartySupplies();
    this.spawnZombies();
    this.reveal();
    this.log('Коля: «До бобров тут недалеко. Я дорогу знаю».', true, 'До бобров тут недалеко. Я дорогу знаю.');
  }

  get weight() {
    return packWeight(this.inv);
  }

  get hour() {
    return (this.startHour + this.minutes / 60) % 24;
  }

  get clock(): string {
    const m = this.startHour * 60 + Math.floor(this.minutes);
    const total = ((m % (24 * 60)) + 24 * 60) % (24 * 60);
    const h = Math.floor(total / 60);
    const mm = total % 60;
    return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  darkness(): number {
    const h = this.hour;
    if (h >= 22 || h < 5) return 1;
    if (h >= 19) return (h - 19) / 3;
    if (h < 7) return (7 - h) / 2;
    return 0;
  }

  beamActive() {
    return !!(this.inv.torch && this.torchOn);
  }

  /** Фонарик телефона: только если нет походного фонаря и есть заряд */
  phoneLightActive() {
    return (
      this.darkness() > 0.35 &&
      !this.inv.torch &&
      this.phone > 0 &&
      !this.sleeping &&
      !this.done
    );
  }

  /** Зажигалка ночью, если нет фонаря и сел телефон */
  lighterLightActive() {
    return (
      this.darkness() > 0.35 &&
      !this.inv.torch &&
      this.phone <= 0 &&
      !!(this.inv.turbo || this.inv.lighter) &&
      !this.sleeping &&
      !this.done
    );
  }

  lighterRadius(): number {
    if (this.inv.turbo) return balance.turboLighterRadius;
    return balance.lighterRadius;
  }

  hasAnyLight(): boolean {
    return this.beamActive() || this.phoneLightActive() || this.lighterLightActive();
  }

  beamRadius(dx: number, dy: number): number {
    const d = this.darkness();
    const side = balance.visibilityDay * (1 - d) + balance.visibilityNight * d;
    const bare = balance.visibilityDay * (1 - d) + balance.visibilityNightBare * d;
    const fire = this.restFire ? balance.fireRadius : 0;
    if (this.beamActive()) {
      const len = Math.hypot(dx, dy) || 1;
      const hx = Math.hypot(this.heading.x, this.heading.y) || 1;
      const dot = (dx * this.heading.x + dy * this.heading.y) / (len * hx);
      const edge = Math.cos(balance.torchHalfAngle);
      const f = clamp(
        (dot - edge) / (Math.cos(balance.torchHalfAngle * 0.6) - edge),
        0,
        1,
      );
      const s = f * f * (3 - 2 * f);
      const cone = side + balance.torchForwardBonus * d * s;
      const halo = balance.visibilityNight + balance.torchHalo * d;
      return Math.max(cone, halo, fire);
    }
    // Есть фонарь, но выключен — телефоном/зажигалкой не светят
    if (this.inv.torch) return Math.max(bare, fire);
    if (this.phoneLightActive()) {
      return Math.max(bare, balance.phoneLightRadius, fire);
    }
    if (this.lighterLightActive()) {
      return Math.max(bare, this.lighterRadius(), fire);
    }
    return Math.max(bare, fire);
  }

  /** Расход батареи от фонарика телефона */
  tickPhoneLight(dt: number) {
    if (!this.phoneLightActive()) return;
    this.phone = Math.max(0, this.phone - balance.phoneLightDrainPerSec * dt);
    if (this.phone === 0) {
      this.addIrritation();
      if (this.lighterLightActive()) {
        this.log(
          this.inv.turbo
            ? 'Телефон сел. Зажёг турбозажигалку.'
            : 'Телефон сел. Зажёг зажигалку.',
        );
      }
    }
  }

  /** Дождь: ≤1 раза в день, шанс 13%/час, длительность до часа */
  tickWeather(dt = 0) {
    if (this.done || this.sleeping) return;
    if (this.raining && this.minutes >= this.rainEndsAt) {
      this.raining = false;
      this.log('Дождь закончился.');
    }
    if (this.raining && !this.inv.rain && dt > 0) {
      this.wet = clamp(this.wet + dt * 1.8, 0, 100);
    }
    const hourIndex = Math.floor(this.startHour + this.minutes / 60);
    if (hourIndex === this.lastWeatherHour) return;
    this.lastWeatherHour = hourIndex;
    if (this.raining) return;
    if (this.rainDayUsed === this.day) return;
    if (!this.rng.chance(balance.rainChancePerHour)) return;
    const dur = this.rng.range(balance.rainMinMinutes, balance.rainMaxMinutes);
    this.raining = true;
    this.rainDayUsed = this.day;
    this.rainEndsAt = this.minutes + dur;
    this.log(`Пошёл дождь (≈${Math.round(dur)} мин).`);
  }

  visibility(): number {
    return this.beamRadius(this.heading.x, this.heading.y);
  }

  inSight(x: number, y: number): boolean {
    const dx = x - this.rx;
    const dy = y - this.ry;
    return Math.hypot(dx, dy) <= this.beamRadius(dx, dy);
  }

  reveal() {
    const r = Math.ceil(this.visibility()) + 1;
    for (let y = Math.floor(this.ry) - r; y <= Math.ceil(this.ry) + r; y++) {
      for (let x = Math.floor(this.rx) - r; x <= Math.ceil(this.rx) + r; x++) {
        const t = getTile(this.world, x, y);
        if (t && this.inSight(x, y)) t.seen = true;
      }
    }
  }

  log(text: string, show = true, voice?: string) {
    const now = performance.now();
    // Не дублировать одинаковые сообщения подряд (например «Не хватает сил рубить»)
    if (text === this.lastLogText && now - this.lastLogAt < 4000) return false;
    this.lastLogText = text;
    this.lastLogAt = now;
    this.logs.unshift({ time: this.clock, text });
    this.logs = this.logs.slice(0, 150);
    const line =
      voice ??
      (text.startsWith('Коля: «') && text.endsWith('»') ? text.slice(7, -1) : undefined);
    if (line) this.enqueueVoice(line);
    return show;
  }

  private enqueueVoice(line: string) {
    const now = performance.now();
    // Никогда не повторять ту же реплику подряд
    if (line === this.lastVoiceKey) return;
    if (this.voiceQueue.length && this.voiceQueue[this.voiceQueue.length - 1] === line) return;
    if (this.voiceQueue.includes(line)) return;
    if (now - this.lastVoiceAt < 6000 && line === this.lastVoiceKey) return;
    this.lastVoiceKey = line;
    this.lastVoiceAt = now;
    this.voiceQueue.push(line);
  }

  private addIrritation(thicket = false) {
    const empty = [this.energy, this.stamina, this.water, this.phone].filter(v => v <= 0).length;
    if (!empty && !thicket) return;
    const snag = thicket ? (this.inv.pants ? 4 : 6) : 0;
    this.rage = clamp(this.rage + empty * 3 + snag, 0, 100);
    this.swear();
  }

  private swear(phrase?: string) {
    const now = performance.now();
    const forced = !!phrase;
    if (!forced && this.rage <= 60) return;
    if (now - this.lastSwearAt < (forced ? 2500 : 11000)) return;
    this.lastSwearAt = now;
    this.stats.swears++;
    let p = phrase ?? this.rng.pick(phrases.swears);
    // Не та же фраза подряд
    if (!phrase) {
      let guard = 0;
      while (p === this.lastVoiceKey && guard++ < 8) p = this.rng.pick(phrases.swears);
    }
    if (p === this.lastVoiceKey && !forced) return;
    this.log(`Коля: «${p}»`, true, p);
  }

  initPartySupplies() {
    for (const m of this.party) m.supplies = {};
    let offset = 0;
    for (const id of SUPPLY_IDS) {
      const n = Math.floor((this.initialInv[id] || 0) / balance.partySupplyDivisor);
      for (let i = 0; i < n; i++) {
        const m = this.party[offset++ % this.party.length];
        m.supplies[id] = (m.supplies[id] || 0) + 1;
      }
    }
  }

  partyAvailable(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const id of SUPPLY_IDS) {
      out[id] = this.party
        .filter((m) => !m.zombie)
        .reduce((n, m) => n + (m.supplies?.[id] || 0), 0);
    }
    return out;
  }

  shareSupplies(): string | null {
    if (this.done || this.sleeping) return null;
    const received: string[] = [];
    for (const id of SUPPLY_IDS) {
      let n = 0;
      for (const m of this.party) {
        if (m.zombie) continue;
        n += m.supplies?.[id] || 0;
        if (m.supplies) m.supplies[id] = 0;
      }
      if (n) {
        this.inv[id] = (this.inv[id] || 0) + n;
        this.stats.sharedByType[id] = (this.stats.sharedByType[id] || 0) + n;
        this.stats.sharedTotal += n;
        const name = ITEMS.find((i) => i.id === id)?.name || id;
        received.push(`${name} × ${n}`);
      }
    }
    if (!received.length) {
      this.log('У спутников нет доступных припасов.');
      return null;
    }
    this.log(`Припасы от спутников: ${received.join(', ')}.`);
    return received.join(', ');
  }

  spawnZombies() {
    const { start, goal } = this.world.meta;
    // Один зомби на ~день пути (~12 км по карте)
    const mapKm = (balance.mapSize * balance.cellMeters) / 1000;
    const count = Math.max(1, Math.round(mapKm / 12));
    this.zombies = [];
    for (let z = 0; z < count; z++) {
      let x = 0;
      let y = 0;
      for (let i = 0; i < 50; i++) {
        x = this.rng.int(20, balance.mapSize - 20);
        y = this.rng.int(20, balance.mapSize - 20);
        const t = getTile(this.world, x, y);
        const farStart = dist(x, y, start.x, start.y) > 28 + z * 10;
        const farGoal = dist(x, y, goal.x, goal.y) > 22;
        const farOthers = this.zombies.every((o) => dist(x, y, o.x, o.y) > 35);
        if (t && t.kind !== 'water' && t.kind !== 'swamp' && farStart && farGoal && farOthers) break;
      }
      this.zombies.push({
        id: 99 + z,
        name: count > 1 ? `Турист-зомби ${z + 1}` : 'Турист-зомби',
        x,
        y,
        rx: x,
        ry: y,
        zombie: true,
        supplies: {},
      });
    }
    this.zombie = this.zombies[0] ?? null;
  }

  speedMul(): number {
    const w = this.weight;
    const empty = balance.backpackBaseKg;
    // Пустой рюкзак — очень быстро; вес бьёт по скорости сильнее линейного
    const load = Math.max(0, w - empty);
    let s =
      balance.speedAtEmpty /
      (1 + balance.weightSpeedFactor * Math.pow(load, balance.weightSpeedPower));
    // Чем меньше энергии — тем медленнее (плавно от полного до нуля)
    const eRatio = clamp(this.energy / balance.maxEnergy, 0, 1);
    s *= 0.42 + 0.58 * Math.sqrt(eRatio);
    if (this.stamina < 25) s *= 0.55 + this.stamina / 50;
    if (this.water < 25) s *= 0.75;
    if (this.wet > 50) s *= 0.85;
    if (this.raining && !this.inv.rain) s *= 0.9;
    if (this.darkness() > 0.6 && !this.hasAnyLight()) s *= 0.7;
    // Сопротивление грунта и чащи
    const t = getTile(this.world, this.x, this.y);
    if (t) {
      if (t.kind === 'swamp') s *= 0.62;
      else if (t.kind === 'water') s *= 0.55;
      else if (t.kind === 'grass' && !t.foot) s *= 0.82;
      else if (t.kind === 'road') s *= 1.08;
      if (t.foot) s *= 0.95;
      if (this.isThicket(t) || t.obj === 'bush' || t.obj === 'fern' || canSqueezeTree(t)) {
        s *= balance.thicketSpeedMul;
      }
    }
    if (this.inv.shoe0) s *= 1.08;
    if (this.inv.shoe1) s *= 0.95;
    if (this.inv.shoe2) s *= 0.9;
    if (this.injury > 20) s *= 1 - Math.min(0.45, this.injury / 180);
    if (this.running) s *= 1.65;
    return clamp(s, 0.18, 2.1);
  }

  /** Не принимать новый шаг, пока визуально не дошли до текущей клетки */
  canAcceptStep(): boolean {
    return Math.hypot(this.x - this.rx, this.y - this.ry) < 0.28;
  }

  tryMove(dx: number, dy: number, clearPath = true): boolean {
    if (!dx && !dy) return false;
    if (this.done || this.sleeping || this.restOpen || this.chopping || this.chopUntil > performance.now())
      return false;
    if (!this.canAcceptStep()) return false;
    if (this.heading.x !== dx || this.heading.y !== dy) {
      this.heading = { x: dx, y: dy };
      if (this.hasAnyLight() && this.darkness() > 0.15) this.reveal();
    }
    const nx = this.x + dx;
    const ny = this.y + dy;
    const t = getTile(this.world, nx, ny);
    if (!t) return false;

    const snag = this.inv.rain && t.obj === 'bush' && this.rng.chance(0.15);
    const hasRope = !!this.inv.rope;
    if (t.obj === 'dam' && !hasRope) {
      this.log('Бобровая плотина. Нужна верёвка для переправы.');
      this.running = false;
      return false;
    }
    const onRope = this.isRopeCell(nx, ny);
    if (t.kind === 'water' && (t.river || t.deep) && t.obj !== 'dam' && !onRope) {
      this.log(
        hasRope
          ? 'Река. Натяни верёвку (V) или ищи бобровую плотину по тропинке.'
          : 'Река непереходима. Нужна верёвка или бобровая плотина.',
      );
      this.running = false;
      return false;
    }
    if (t.border) {
      const now = performance.now();
      if (now - this.lastStuckLogAt >= 9000) {
        this.lastStuckLogAt = now;
        this.stats.stuck++;
        this.log('Стена леса до горизонта. Не обойти и не прорубить.');
      }
      this.running = false;
      return false;
    }
    const pass = travelPass(t, false, hasRope) || onRope;
    if (!pass || snag) {
      const now = performance.now();
      if (axeObstacle(t) && now - this.lastStuckLogAt >= 9000) {
        this.lastStuckLogAt = now;
        this.stats.stuck++;
        if (t.obj === 'tree' && !canSqueezeTree(t)) {
          this.log(this.inv.axe ? 'Толстое дерево. «Рубить» (X) или обойти.' : 'Толстое дерево — не пролезть. Обойти.');
        } else if (t.obj === 'log') {
          this.log(this.inv.axe ? 'Завал. Нажмите «Рубить» (X).' : 'Завал. Нужен топор или обход.');
        } else {
          this.log(this.inv.axe ? 'Путь закрыт. Нажмите «Рубить» (X).' : 'Путь закрыт. Надо обойти.');
        }
      }
      this.running = false;
      return false;
    }
    if (canSqueezeTree(t) && !this.inv.axe) {
      this.running = false;
      if (performance.now() - this.lastStuckLogAt >= 14000) {
        this.lastStuckLogAt = performance.now();
        this.log('Пробирается сквозь чащу…');
      }
    }
    if (t.obj === 'dam' && hasRope) {
      this.log('Переправа по бобровой плотине (верёвка).');
    }

    this.x = nx;
    this.y = ny;
    if (clearPath) {
      this.path = [];
      this.running = false;
    }
    this.applyStepCost(t);
    this.afterStep();
    return true;
  }

  private isThicket(t: Tile): boolean {
    if (t.obj === 'bush' || t.obj === 'fern') return true;
    if (t.kind !== 'grass' || t.foot || t.cleared || t.forest < 0.45) return false;
    // Не считать открытую поляну зарослями только из-за плотности леса в этом районе.
    let trees = 0;
    for (let y = t.y - 1; y <= t.y + 1; y++) {
      for (let x = t.x - 1; x <= t.x + 1; x++) {
        if (getTile(this.world, x, y)?.obj === 'tree') trees++;
      }
    }
    return trees >= 4;
  }

  applyStepCost(t: Tile) {
    const w = this.weight;
    const hungry = this.energy <= 0;
    const thicket = this.isThicket(t);
    const runMul = this.running ? 1.85 : 1;
    const staminaMul = this.running ? 2.4 : 1;
    const base = terrainCost(t);
    // Калории: почти ничего с пустым рюкзаком, резко растут с весом
    const loadRatio = Math.max(w, balance.backpackBaseKg) / balance.energyWeightRef;
    const kcal =
      base *
      (balance.energyEmptyFrac + Math.pow(loadRatio, balance.energyWeightPower)) *
      runMul;
    this.energy = Math.max(0, this.energy - kcal);
    this.stats.burn += kcal;
    if (hungry || thicket || this.running) {
      const fatigue = (0.4 + balance.weightFatigueFactor * w * 0.22) * staminaMul;
      this.stamina = Math.max(0, this.stamina - fatigue - (thicket ? 1 : 0));
    }
    if (this.running && this.stamina < 8) {
      this.running = false;
      this.log('Запыхался — перехожу на шаг.');
    }
    this.water = Math.max(0, this.water - (0.18 + balance.weightWaterFactor * w * 0.1));
    const phoneMul = this.plannedDest ? 2 : 1;
    this.phone = Math.max(0, this.phone - balance.phoneDrainPerCell * phoneMul);
    this.stats.km += balance.cellMeters / 1000;
    this.stats.steps = Math.round((this.stats.km * 1000) / balance.stepMeters);
    this.minutes += balance.minutesPerCellBase / this.speedMul();
    this.addIrritation(thicket);

    const wetTerrain =
      t.kind === 'swamp' || (t.kind === 'water' && t.obj !== 'dam');
    if (wetTerrain) {
      this.swampSquelch = true;
      if (t.kind === 'swamp') {
        this.wet = clamp(this.wet + (this.inv.shoe2 ? 5 : 10), 0, 100);
        if (!this.swampSpoken) {
          this.swampSpoken = true;
          const line = this.rng.pick(phrases.swamp);
          this.log(`Коля: «${line}»`, true, line);
        }
      } else if (this.isRopeCell(this.x, this.y)) {
        this.swampSquelch = false;
      } else {
        this.wet = clamp(this.wet + (this.inv.shoe2 ? 8 : this.inv.jacket ? 14 : 22), 0, 100);
        this.stats.falls++;
        this.injury = clamp(this.injury + (this.rng.chance(0.35) ? 12 : 4), 0, 100);
        this.anim = 'splash';
        this.animUntil = performance.now() + 500;
        if (!this.swampSpoken) {
          this.swampSpoken = true;
          this.log('Коля: «Хлюп. Мокро.»', true, 'Хлюп. Мокро.');
        }
      }
    } else {
      if (this.ropeBridge && !this.isRopeCell(this.x, this.y)) {
        // Вышли на берег — мост можно оставить для спутников ещё чуть-чуть, потом снять
        const stillOn = this.party.some((p) => this.isRopeCell(Math.round(p.x), Math.round(p.y)));
        if (!stillOn) this.ropeBridge = null;
      }
      if (this.swampSpoken || this.swampSquelch) {
        this.swampSpoken = false;
        this.swampSquelch = false;
      }
    }

    this.trail.push({ x: this.x, y: this.y });
    if (this.trail.length > 2000) this.trail.shift();
  }

  afterStep() {
    this.reveal();
    this.updateGps();
    this.updateCompanions();
    this.tickWeather();
    this.maybeEvents();
    this.maybeAloneBoarAttack();
    this.checkCamp();
    this.checkFinish();
    if (this.stamina < 20 && this.rng.chance(0.05)) {
      this.log('Коля: «Уф, тяжеловато.»', true, 'Уф, тяжеловато.');
    }
  }

  flashDefendUntil = 0;

  /** Кабан на одинокого Колю: 1/16; отбиться Действием или вспышкой ночью */
  private maybeAloneBoarAttack() {
    if (this.party.length > 0 || this.done || this.restOpen || this.sleeping) return;
    if (this.stats.steps - this.aloneBoarCheckAt < 12) return;
    this.aloneBoarCheckAt = this.stats.steps;
    if (!this.rng.chance(balance.boarAttackChance)) return;
    const ang = this.rng.range(0, Math.PI * 2);
    this.boars.push({
      x: this.rx + Math.cos(ang) * 2.2,
      y: this.ry + Math.sin(ang) * 2.2,
      vx: Math.cos(ang + Math.PI) * 1.8,
      vy: Math.sin(ang + Math.PI) * 1.8,
      life: 8,
      hostile: true,
    });
    this.stats.boarCount++;
    this.needBoarAttackSfx = true;
    this.swear(phrases.boarAttack);
    if (this.darkness() > 0.45 && this.phone > 0) {
      this.log('Кабан бросился! «Действие» (E) — отпинать, или вспышка (F).');
    } else {
      this.log('Кабан бросился! «Действие» (E) — отпинать.');
    }
    const stamp = performance.now();
    window.setTimeout(() => {
      if (this.done) return;
      if (this.kickDefendUntil > stamp || this.flashDefendUntil > stamp) {
        this.log(this.flashDefendUntil > stamp ? 'Вспышка ослепила кабана!' : 'Отпинался от кабана!');
        this.boars = this.boars.filter((b) => !b.hostile);
        return;
      }
      const bite = this.stamina * balance.boarAttackStaminaFrac;
      this.stamina = Math.max(0, this.stamina - bite);
      this.injury = clamp(this.injury + 10, 0, 100);
      this.boars = this.boars.filter((b) => !b.hostile);
      this.log(`Кабан отъел силы (−${Math.round(bite)}).`);
    }, 1200);
  }

  /** Вспышка телефона ночью отпугивает кабанов */
  scareBoarsWithFlash(): number {
    if (this.darkness() < 0.4 || this.phone <= 0) return 0;
    const before = this.boars.length;
    this.boars = this.boars.filter((b) => {
      if (Math.hypot(b.x - this.rx, b.y - this.ry) < 7) {
        if (b.hostile) this.flashDefendUntil = performance.now() + 1600;
        return false;
      }
      return true;
    });
    const n = before - this.boars.length;
    if (n) this.log(`Вспышка! Кабаны шарахнулись (${n}).`);
    return n;
  }

  /** Отпинывание кабана — Действие (E), не топор */
  kickBoar(): boolean {
    if (this.restOpen || this.sleeping || this.done) return false;
    const nearHostile = this.boars.find(
      (b) => Math.hypot(b.x - this.rx, b.y - this.ry) < 3.4,
    );
    if (!nearHostile) return false;
    this.kickDefendUntil = performance.now() + 1800;
    nearHostile.hostile = false;
    nearHostile.vx = (nearHostile.x - this.rx) * 3.8;
    nearHostile.vy = (nearHostile.y - this.ry) * 3.8;
    nearHostile.life = Math.min(nearHostile.life, 1.1);
    this.anim = 'chop';
    this.animUntil = performance.now() + 420;
    this.stamina = Math.max(0, this.stamina - 4);
    this.log('Отпинался от кабана!');
    return true;
  }

  /** Топором — только отшить зомби-походника, не кабанов */
  defendStrike(): boolean {
    if (!this.inv.axe || this.restOpen || this.sleeping || this.done) return false;
    const nearZombie = this.party.find(
      (p) => p.zombie && Math.hypot(p.rx - this.rx, p.ry - this.ry) < 1.8,
    );
    if (nearZombie) {
      this.party = this.party.filter((p) => p.id !== nearZombie.id);
      this.lost.push(nearZombie);
      nearZombie.x = this.x + this.rng.int(-3, 3);
      nearZombie.y = this.y + this.rng.int(-3, 3);
      nearZombie.rx = nearZombie.x;
      nearZombie.ry = nearZombie.y;
      this.anim = 'chop';
      this.animUntil = performance.now() + 500;
      this.log('Отшил зомби-походника топориком. Он отвалил в чащу.');
      return true;
    }
    return false;
  }

  chopAhead(): boolean {
    if (!this.inv.axe || this.chopping || this.restOpen || this.sleeping || this.done) return false;
    if (this.defendStrike()) return true;
    // Сначала цель прямо перед Колей, затем ближайшая по углу в соседних клетках.
    let target: Tile | null = null;
    let best = -Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const t = getTile(this.world, this.x + dx, this.y + dy);
        if (!t || !axeObstacle(t) || t.deep) continue;
        const score = (dx * this.heading.x + dy * this.heading.y) / Math.hypot(dx, dy);
        if (score > best) {
          target = t;
          best = score;
        }
      }
    }
    if (!target) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const wall = getTile(this.world, this.x + dx, this.y + dy);
          if (wall?.border) {
            this.log('Стена леса до горизонта. Не обойти и не прорубить.');
            return false;
          }
        }
      }
      this.log('Рядом нечего рубить.');
      return false;
    }
    const t = target;
    let cost = balance.chopBushStamina;
    let mins = 1;
    let duration = 1100;
    if (t.obj === 'tree') {
      cost = balance.chopTreeStamina;
      mins = balance.chopTreeMinutes;
      duration = 2800;
    } else if (t.obj === 'log') {
      cost = balance.chopLogStamina;
      mins = balance.chopLogMinutes;
      duration = 3600;
    } else if (t.obj === 'bush') {
      duration = 900;
    }
    if (this.stamina < cost) {
      this.log('Не хватает сил рубить.');
      return false;
    }
    this.path = [];
    this.running = false;
    this.heading = { x: t.x - this.x, y: t.y - this.y };
    this.anim = 'chop';
    this.chopUntil = performance.now() + duration;
    this.animUntil = this.chopUntil;
    this.chopping = { x: t.x, y: t.y, until: this.chopUntil, cost, mins };
    this.log('Коля рубит...');
    return true;
  }

  finishChop() {
    if (!this.chopping) return;
    const { x, y, cost, mins } = this.chopping;
    this.chopping = null;
    const t = getTile(this.world, x, y);
    if (!t) return;
    this.stamina = Math.max(0, this.stamina - cost);
    this.minutes += mins;
    t.obj = null;
    t.cleared = true;
    t.foot = true;
    t.species = null;
    this.stats.cleared++;
    this.log('Коля: «Рубим. Путь свободен.»', true, 'Рубим. Путь свободен.');
    this.x = t.x;
    this.y = t.y;
    this.applyStepCost(t);
    this.afterStep();
  }

  /** Клик по локации: маршрут или остановка. run=true при двойном клике. */
  setTarget(tx: number, ty: number, run = false): 'started' | 'stopped' | 'failed' {
    if (this.path.length) {
      this.path = [];
      this.running = false;
      this.followBudget = 0;
      return 'stopped';
    }
    const tile = getTile(this.world, tx, ty);
    if (this.inv.axe && axeObstacle(tile) && Math.max(Math.abs(tx - this.x), Math.abs(ty - this.y)) === 1) {
      this.heading = { x: tx - this.x, y: ty - this.y };
      this.reveal();
      this.log('Цель выбрана. Нажмите «Рубить» (X).');
      return 'stopped';
    }
    const path = findPath(
      this.world,
      { x: this.x, y: this.y },
      { x: tx, y: ty },
      {
        local: true,
        hasAxe: !!this.inv.axe,
        hasRope: !!this.inv.rope,
        ropePass: (x, y) => this.isRopeCell(x, y),
      },
    );
    if (!path.length && (tx !== this.x || ty !== this.y)) {
      this.log('Туда не пройти.');
      return 'failed';
    }
    this.path = path;
    this.running = run && path.length > 0;
    if (this.running) this.log('Бегом!');
    return 'started';
  }

  tickMovement(dt: number) {
    if (this.done || this.sleeping) {
      this.tickFauna(dt);
      return;
    }
    if (this.restOpen) {
      if (performance.now() >= this.animUntil) this.anim = 'sit';
      this.tickFauna(dt);
      return;
    }

    if (this.chopping) {
      this.anim = 'chop';
      if (performance.now() >= this.chopping.until) this.finishChop();
      this.syncCompanionVisuals(dt);
      this.tickFauna(dt); // кабаны не замирают во время рубки
      return;
    }

    const speed = 3.2 * this.speedMul();
    const dx = this.x - this.rx;
    const dy = this.y - this.ry;
    const d = Math.hypot(dx, dy);
    if (d > 0.001) {
      const step = Math.min(d, speed * dt);
      this.rx += (dx / d) * step;
      this.ry += (dy / d) * step;
      this.anim = this.running ? 'walk' : this.stamina < 30 ? 'tired' : 'walk';
    } else {
      this.rx = this.x;
      this.ry = this.y;
      if (performance.now() > this.animUntil) {
        if (performance.now() < this.fartUntil) this.anim = 'fart';
        else if (performance.now() < this.coughUntil) this.anim = 'cough';
        else this.anim = 'idle';
      }
      if (this.path.length && this.canAcceptStep()) {
        const next = this.path[0];
        const mdx = Math.sign(next.x - this.x);
        const mdy = Math.sign(next.y - this.y);
        if (mdx || mdy) {
          if (this.tryMove(mdx, mdy, false)) {
            if (this.x === next.x && this.y === next.y) this.path.shift();
            if (this.followBudget > 0) {
              this.followBudget--;
              if (this.followBudget <= 0) {
                this.path = [];
                this.running = false;
              }
            }
            if (!this.path.length) this.running = false;
          } else {
            this.path = [];
            this.followBudget = 0;
            this.running = false;
          }
        } else {
          this.path.shift();
        }
      }
    }

    const last = this.followTrail[this.followTrail.length - 1];
    if (!last || Math.hypot(last.x - this.rx, last.y - this.ry) > 0.12) {
      this.followTrail.push({ x: this.rx, y: this.ry });
      if (this.followTrail.length > 80) this.followTrail.shift();
      for (let i = 0; i < this.party.length; i++) {
        const m = this.party[i];
        const lag = 8 + i * 6;
        const ti = Math.max(0, this.followTrail.length - 1 - lag);
        const target = this.followTrail[ti];
        m.x += (target.x - m.x) * Math.min(1, dt * 3.5);
        m.y += (target.y - m.y) * Math.min(1, dt * 3.5);
      }
    }
    this.syncCompanionVisuals(dt);
    this.tickFauna(dt);
  }

  /** Кабаны / собака / зомби-санity — всегда, даже во время рубки */
  private tickFauna(dt: number) {
    if (this.party.some((p) => p.zombie)) {
      this.sanity = Math.max(0, this.sanity - balance.zombieSanityDrainPerSec * dt);
    }
    const dogOwner = this.party.find((p) => p.dog && !p.zombie);
    if (dogOwner && this.boars.length) {
      let chased: Boar | null = null;
      for (const b of this.boars) {
        if (Math.hypot(b.x - dogOwner.rx, b.y - dogOwner.ry) < 5.5) {
          const dx = b.x - dogOwner.rx;
          const dy = b.y - dogOwner.ry;
          const d = Math.hypot(dx, dy) || 1;
          b.vx = (dx / d) * 3.2;
          b.vy = (dy / d) * 3.2;
          b.hostile = false;
          b.life = Math.min(b.life, 2.5);
          chased = b;
        }
      }
      if (chased) {
        this.needDogBark = true;
        this.dogChase = { x: chased.x, y: chased.y, until: performance.now() + 900 };
      }
    }
    if (this.dogChase && performance.now() > this.dogChase.until) this.dogChase = null;

    for (const b of this.boars) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      const bodies = [
        { x: this.rx, y: this.ry, r: 0.55 },
        ...this.party.map((p) => ({ x: p.rx, y: p.ry, r: 0.5 })),
      ];
      for (const body of bodies) {
        const dx = b.x - body.x;
        const dy = b.y - body.y;
        const d = Math.hypot(dx, dy);
        if (d < body.r && d > 0.001) {
          const push = (body.r - d) / body.r;
          b.x += (dx / d) * push * 0.9;
          b.y += (dy / d) * push * 0.9;
          const nx = dx / d;
          const ny = dy / d;
          const dot = b.vx * nx + b.vy * ny;
          if (dot < 0) {
            b.vx -= 2 * dot * nx;
            b.vy -= 2 * dot * ny;
          }
          b.vx += nx * 1.2;
          b.vy += ny * 1.2;
          if (body === bodies[0] && b.hostile && this.rng.chance(0.08 * dt * 60)) {
            this.injury = clamp(this.injury + 6, 0, 100);
            this.stamina = Math.max(0, this.stamina - 4);
          }
        }
      }
    }
    this.boars = this.boars.filter((b) => b.life > 0);
  }

  private syncCompanionVisuals(dt: number) {
    for (const m of this.party) {
      m.rx += (m.x - m.rx) * Math.min(1, dt * 5);
      m.ry += (m.y - m.ry) * Math.min(1, dt * 5);
    }
    for (const m of this.lost) {
      m.rx = m.x;
      m.ry = m.y;
    }
    for (const z of this.zombies) {
      z.rx = z.x;
      z.ry = z.y;
    }
  }

  updateCompanions() {
    // Плестись по следу Коли — без телепортов вперёд
    this.followTrail.push({ x: this.rx, y: this.ry });
    if (this.followTrail.length > 80) this.followTrail.shift();

    for (let i = 0; i < this.party.length; i++) {
      const m = this.party[i];
      const lag = 6 + i * 5;
      const idx = Math.max(0, this.followTrail.length - 1 - lag);
      const target = this.followTrail[idx] || { x: this.rx, y: this.ry };
      // Плавно тянем логическую позицию к точке следа
      const pull = 0.45;
      m.x = m.x + (target.x - m.x) * pull;
      m.y = m.y + (target.y - m.y) * pull;
      // Не обгонять Колю
      if (dist(m.x, m.y, this.rx, this.ry) < 0.55 + i * 0.15) {
        m.x = this.rx - this.heading.x * (0.7 + i * 0.55);
        m.y = this.ry - this.heading.y * (0.7 + i * 0.55);
      }
    }

    const t = getTile(this.world, this.x, this.y);
    if (!this.party.length || !t || t.kind !== 'grass' || t.foot) return;
    // Сбои GPS и кабаны не обнуляют риск отставания. Ночью и на бегу потеряться проще.
    this.forestSteps++;
    if (this.forestSteps < 10) return;
    if (this.forestSteps < 30 && !this.rng.chance(0.08 + this.darkness() * 0.06 + (this.running ? 0.08 : 0))) return;
    this.forestSteps = 0;
    const m = this.party.pop()!;
    const behind = this.trail[Math.max(0, this.trail.length - 5)];
    m.x = m.rx = behind.x;
    m.y = m.ry = behind.y;
    m.lostArea = {
      x: behind.x + this.rng.range(-4, 4),
      y: behind.y + this.rng.range(-4, 4),
      r: 5 + this.rng.range(0, 4),
    };
    this.lost.push(m);
    this.stats.lossCount++;
    this.log(`${m.name} отстал в чаще. Вернитесь по следу и нажмите E или используйте верёвку.`);
  }

  recoverParty(forceNear = false, ropeReach = false): boolean {
    const reach = ropeReach && this.inv.rope ? 7.5 : forceNear ? 2.5 : 1.8;
    for (const m of [...this.lost]) {
      if (dist(this.x, this.y, m.x, m.y) <= reach) {
        this.lost = this.lost.filter((l) => l.id !== m.id);
        this.party.push(m);
        this.stats.reunions++;
        this.log(
          ropeReach && this.inv.rope
            ? `Вытащили ${m.name} верёвкой.`
            : `Нашли ${m.name}.`,
          true,
          'О! Живой!',
        );
        return true;
      }
    }
    for (const z of [...this.zombies]) {
      if (dist(this.x, this.y, z.x, z.y) > 2.2) continue;
      this.zombies = this.zombies.filter((o) => o.id !== z.id);
      this.party.push(z);
      if (z === this.zombie || !this.zombieFound) {
        this.zombie = z;
        this.zombieFound = true;
      }
      this.stats.zombieJoined++;
      this.log('Коля: «Это ещё кто такой?»', true, 'Это ещё кто такой?');
      this.log('Турист-зомби ковыляет следом. Палатка волочится. Рассудок подтачивает.');
      return true;
    }
    return false;
  }

  tipUntil = 0;
  currentTip = '';

  nextPartyTip(): string | null {
    if (!this.party.length) {
      this.currentTip = '';
      return null;
    }
    if (performance.now() < this.tipUntil && this.currentTip) return this.currentTip;
    this.tipUntil = performance.now() + 14000 + this.rng.range(0, 8000);
    const hasZombie = this.party.some((p) => p.zombie);
    const live = this.party.some((p) => !p.zombie);
    if (hasZombie && (!live || this.rng.chance(0.55))) {
      this.currentTip = this.rng.pick(phrases.zombieTips as string[]);
    } else {
      this.currentTip = this.rng.pick(phrases.tips as string[]);
    }
    return this.currentTip;
  }

  /** Клич: потеряшки и зомби в радиусе 10 клеток идут к Коле */
  callOut(): boolean {
    if (this.done || this.sleeping || this.restOpen) return false;
    this.needTarzanCall = true;
    this.log('Коля: «Ааааа-уууууу!»', true, phrases.call);
    const r = balance.callRadius;
    let any = false;
    for (const m of this.lost) {
      if (dist(this.x, this.y, m.x, m.y) <= r) {
        m.x = this.x + this.rng.range(-1.2, 1.2);
        m.y = this.y + this.rng.range(-1.2, 1.2);
        m.rx = m.x;
        m.ry = m.y;
        any = true;
      }
    }
    for (const z of this.zombies) {
      if (dist(this.x, this.y, z.x, z.y) <= r) {
        z.x = this.x + this.rng.range(-1.5, 1.5);
        z.y = this.y + this.rng.range(-1.5, 1.5);
        z.rx = z.x;
        z.ry = z.y;
        any = true;
      }
    }
    // Зомби уже в партии тоже «слышат» — подтягиваются ближе (уже в follow)
    if (any) this.log('Кто-то отозвался и идёт на голос.');
    else this.log('Тишина. Никто не отозвался.');
    return true;
  }

  maybeEvents() {
    if (this.stats.steps - this.lastEvent < 25) return;
    const t = getTile(this.world, this.x, this.y);
    if (!t) return;

    if (t.kind !== 'road' && this.rng.chance(0.09)) {
      const n = this.rng.chance(0.4) ? 2 : this.rng.chance(0.5) ? 3 : 1;
      for (let i = 0; i < n; i++) {
        const ang = this.rng.range(0, Math.PI * 2);
        const distSpawn = 2.6 + this.rng.range(0, 1.8);
        const flee = ang + Math.PI + this.rng.range(-0.5, 0.5);
        this.boars.push({
          x: this.rx + Math.cos(ang) * distSpawn,
          y: this.ry + Math.sin(ang) * distSpawn,
          vx: Math.cos(flee) * 1.85,
          vy: Math.sin(flee) * 1.85,
          life: 11,
        });
      }
      this.stats.boarCount += n;
      this.lastEvent = this.stats.steps;
      this.log('Хрюк-хрюк! Кабаны сорвались с места.');
    }

    if (t.kind !== 'road' && this.rng.chance(0.03)) {
      this.gpsBad = true;
      this.lastEvent = this.stats.steps;
    }
  }

  updateGps() {
    const t = getTile(this.world, this.x, this.y);
    if (t?.kind === 'road') {
      this.gpsBad = false;
      this.gpsX = this.x;
      this.gpsY = this.y;
      this.gpsRadius = 0;
    } else if (this.gpsBad || this.rng.chance(0.02)) {
      this.gpsBad = true;
      this.gpsRadius = 4 + this.rng.range(0, 8);
      this.gpsX = this.x + this.rng.range(-this.gpsRadius, this.gpsRadius);
      this.gpsY = this.y + this.rng.range(-this.gpsRadius, this.gpsRadius);
    } else {
      this.gpsX = this.x + this.rng.range(-0.3, 0.3);
      this.gpsY = this.y + this.rng.range(-0.3, 0.3);
      this.gpsRadius = 1.5;
    }
  }

  onMapOpen(): string | null {
    if (this.phone <= 0) return 'Телефон сел. Карта недоступна.';
    if (this.gpsBad) {
      const p = this.rage > 60 ? this.rng.pick(phrases.gps) : 'GPS сбоит. Положение приблизительное.';
      if (this.rage > 60) this.swear(p);
      else this.log(p);
      return p;
    }
    return null;
  }

  drainPhoneMap(dt: number) {
    if (this.phone <= 0) return true;
    const mul = this.plannedDest ? 2 : 1;
    this.phone = Math.max(0, this.phone - balance.phoneMapDrainPerSec * mul * dt);
    if (this.phone === 0) this.addIrritation();
    this.mapOpenSeconds += dt;
    return this.phone <= 0;
  }

  chargePhone(): boolean {
    if (this.bankUsed || !this.inv.bank) {
      this.log(this.bankUsed ? 'Пауэрбанк уже использован.' : 'Нет пауэрбанка.');
      return false;
    }
    this.bankUsed = true;
    this.phone = 100;
    this.stats.chargeCount++;
    this.log('Телефон заряжен на 100%.');
    return true;
  }

  toggleTorch() {
    if (!this.inv.torch) {
      this.log('Фонарика нет.');
      return;
    }
    this.torchOn = !this.torchOn;
    this.log(this.torchOn ? 'Фонарь включён.' : 'Фонарь выключен.');
    this.reveal();
  }

  eatOnMove(): boolean {
    if (this.inv.snickers) {
      this.inv.snickers--;
      this.energy = Math.min(balance.maxEnergy, this.energy + 245);
      this.stats.snacks++;
      this.anim = 'eat';
      this.animUntil = performance.now() + 400;
      this.log('Сникерс. +245 ккал.');
      if (!this.inv.snickers) {
        if (this.rage > 60) this.swear('Сникерсы кончились. Вот блин!');
        else this.log('Сникерсы кончились.');
      }
      return true;
    }
    if (this.inv.nuts) {
      this.inv.nuts--;
      this.energy = Math.min(balance.maxEnergy, this.energy + 600);
      this.anim = 'eat';
      this.animUntil = performance.now() + 400;
      this.log('Орехи. +600 ккал.');
      return true;
    }
    if (this.inv.stew) this.log('На ходу нечего есть. Тушёнка — на привале (R).');
    else this.log('Еды нет.');
    return false;
  }

  drink(): boolean {
    if (this.water >= 99) {
      this.log('Коля пока не хочет пить.');
      return false;
    }
    if (!this.inv.water) {
      this.log('Вода кончилась.');
      return false;
    }
    this.inv.water--;
    this.water = Math.min(100, this.water + balance.waterRestore);
    this.stats.waterDrunk++;
    this.anim = 'drink';
    this.animUntil = performance.now() + 400;
    this.log('Коля выпил воду.');
    return true;
  }

  startRest(): boolean {
    if (this.sleeping || this.done || this.chopping) return false;
    if (this.restOpen) return true;
    const t = getTile(this.world, this.x, this.y);
    if (!t || t.kind === 'water' || t.kind === 'swamp' || this.isRopeCell(this.x, this.y)) {
      this.log('Привал нельзя устроить в пруду, реке или на болоте.');
      return false;
    }
    this.restOpen = true;
    this.path = [];
    this.running = false;
    this.followBudget = 0;
    this.restStarted = performance.now();
    this.anim = 'sit';
    this.stats.restCount++;
    if (canMakeFire(this.inv, this.wet)) {
      this.restFire = true;
      this.log('Развели костёр. Все живые уселись рядом.');
    } else if (this.stamina < 5) {
      this.log('Привал. Сил почти нет — хорошо бы поесть и отдохнуть.');
    } else {
      this.log(`Привал. Спутников рядом: ${this.party.length}.`);
    }
    // Рассадить спутников вокруг Коли
    this.party.forEach((m, i) => {
      const ang = (Math.PI * 2 * i) / Math.max(1, this.party.length) + 0.4;
      m.x = this.x + Math.cos(ang) * 1.15;
      m.y = this.y + Math.sin(ang) * 1.15;
      m.rx = m.x;
      m.ry = m.y;
    });
    return true;
  }

  endRest() {
    this.restOpen = false;
    this.anim = 'idle';
    this.minutes += balance.restMinutes;
    const chairBonus = this.inv.chair ? 22 : 0;
    const restore =
      8 +
      (this.energy / balance.maxEnergy) * 10 +
      (this.water / 100) * 8 +
      chairBonus +
      (this.restFire ? 10 : 0) -
      this.weight * 0.4;
    this.stamina = clamp(this.stamina + restore, 0, 100);
    if (this.restFire) this.wet = Math.max(0, this.wet - 40);
    this.restFire = false;
    this.log(
      this.inv.chair
        ? `Пора идти. Стул помог восстановить силы (+${Math.round(restore)}).`
        : 'Пора идти.',
    );
  }

  discardItem(id: string, amount = 1): boolean {
    const item = ITEMS.find((i) => i.id === id);
    if (!item || !this.inv[id]) {
      this.log('Нечего выбрасывать.');
      return false;
    }
    // Нельзя выбросить единственную обувь/обязательное — но по ТЗ можно выкинуть что угодно из рюкзака
    if (item.kind === 'qty') {
      const n = Math.min(amount, this.inv[id]);
      this.inv[id] -= n;
      if (this.inv[id] <= 0) this.inv[id] = 0;
      this.log(`Выбросил: ${item.name} × ${n}.`);
    } else {
      this.inv[id] = 0;
      if (id === 'torch' && this.torchOn) this.torchOn = false;
      this.log(`Выбросил: ${item.name}.`);
    }
    return true;
  }

  lightFire(): boolean {
    if (!canMakeFire(this.inv, this.wet)) {
      this.log('Нечем развести костёр. Обычная зажигалка не годится.');
      return false;
    }
    if (this.darkness() < 0.25) {
      this.log('Днём костёр не обязателен, но ладно...');
    }
    this.restFire = true;
    this.coughUntil = performance.now() + 2000;
    this.log('Коля: «Огонь есть. Уже лучше.»', true, 'Огонь есть. Уже лучше.');
    if (this.rng.chance(0.5)) {
      this.log('Коля: «Тьфу, дым в глаза!»', true, 'Тьфу, дым в глаза!');
      this.anim = 'cough';
    }
    this.reveal();
    return true;
  }

  eatStew(hot: boolean): boolean {
    if (!this.restOpen) {
      this.log('Тушёнка — только на привале.');
      return false;
    }
    if (!this.inv.stew) {
      this.log('Тушёнки нет.');
      return false;
    }
    if (hot && (!this.inv.pot || (!this.restFire && !this.inv.stove))) {
      this.log('Для горячей тушёнки нужны котелок и огонь.');
      return false;
    }
    this.inv.stew--;
    if (this.rng.chance(balance.badStewChance)) {
      this.stats.badCans++;
      this.swear('Да ёб твою мать, тухлая тушёнка!');
      this.log('Коля выбросил испорченную банку. +0 ккал.');
      this.canThrowUntil = performance.now() + 900;
      this.anim = 'throw';
      this.animUntil = this.canThrowUntil;
      return true;
    }
    const kcal = hot ? 750 : 440;
    this.energy = Math.min(balance.maxEnergy, this.energy + kcal);
    if (hot) this.stats.hotMeals++;
    else this.stats.coldMeals++;
    this.stamina = clamp(this.stamina + (hot ? 18 : 8), 0, 100);
    this.anim = 'eat';
    this.animUntil = performance.now() + 700;
    if (hot) {
      this.log('Коля: «Ммммм. Вкуснятина!»', true, 'Ммммм. Вкуснятина!');
      this.log(`Горячая тушёнка. +${kcal} ккал.`);
    } else {
      this.log('Коля: «Гадость... Дайте две.»', true, 'Гадость... Дайте две.');
      this.log(`Холодная тушёнка. +${kcal} ккал.`);
    }
    return true;
  }

  /** @returns съеденная клетка для обновления меша, или null */
  eatMushroom(): Tile | null {
    const near = this.nearObj('mushroom', 2.5);
    if (!near) {
      this.log('Рядом нет грибов.');
      return null;
    }
    near.obj = null;
    near.cleared = true;
    this.fungi++;
    this.stats.fungi++;
    this.energy = Math.min(balance.maxEnergy, this.energy + balance.mushroomKcal);
    this.stamina = clamp(this.stamina + balance.mushroomStamina, 0, 100);

    const blockIndex = Math.floor((this.fungi - 1) / 10);
    while (this.fungusBadSlots.length <= blockIndex) this.fungusBadSlots.push(this.rng.int(1, 10));
    const posInBlock = ((this.fungi - 1) % 10) + 1;
    const bad = posInBlock === this.fungusBadSlots[blockIndex];

    if (bad) {
      this.stats.indigestion++;
      this.fartUntil = performance.now() + 5700;
      this.stamina = Math.max(0, this.stamina - 8);
      this.anim = 'fart';
      this.animUntil = performance.now() + 5700;
      this.log(
        'Коля: «Ой… это от грибов. Сейчас будет концерт.»',
        true,
        'Ой… это от грибов. Сейчас будет концерт.',
      );
      this.log('Из Коли с характерным басом вырывается облако. Несварение.');
    } else {
      this.anim = 'eat';
      this.animUntil = performance.now() + 500;
      this.log('Коля: «Грибочек. Ну, понеслась.»', true, 'Грибочек. Ну, понеслась.');
    }

    if (this.rng.chance(balance.hallucinationChance)) {
      this.effectUntil = performance.now() + 8000;
      this.sanity = Math.max(0, this.sanity - 8);
      this.log('Странные видения: огромные бобры в тумане...');
    }
    return near;
  }

  nearObj(obj: string, r: number): Tile | null {
    let best: Tile | null = null;
    let bestD = r + 1;
    for (let y = this.y - Math.ceil(r); y <= this.y + Math.ceil(r); y++) {
      for (let x = this.x - Math.ceil(r); x <= this.x + Math.ceil(r); x++) {
        const t = getTile(this.world, x, y);
        if (t && t.obj === obj) {
          const d = dist(this.x, this.y, x, y);
          if (d < bestD) {
            bestD = d;
            best = t;
          }
        }
      }
    }
    return best;
  }

  startSleep(): boolean {
    if (this.sleeping || this.restOpen || this.chopping || this.done) return false;
    if (!this.inv.tent) {
      this.log('Без палатки не переночуешь.');
      return false;
    }
    const t = getTile(this.world, this.x, this.y);
    if (!t || t.kind === 'water') {
      this.log('Здесь нельзя ставить палатку.');
      return false;
    }
    this.sleeping = true;
    this.restFire = canMakeFire(this.inv, this.wet);
    this.running = false;
    this.path = [];
    this.torchOn = false;
    this.sleepProgress = 0;
    const h = this.hour;
    if (h >= 18 || h < 6) {
      const minsNow = (this.startHour * 60 + this.minutes) % (24 * 60);
      let wake = 6 * 60;
      if (minsNow >= wake) wake += 24 * 60;
      this.sleepWakeHour = 6;
      this.sleepTargetMinutes = wake - minsNow;
    } else {
      this.sleepWakeHour = (h + 4) % 24;
      this.sleepTargetMinutes = 4 * 60;
    }
    this.log('Коля: «Спать. Потом разберёмся.»', true, 'Спать. Потом разберёмся.');
    this.anim = 'sleep';
    return true;
  }

  tickSleep(dt: number): boolean {
    if (!this.sleeping) return false;
    const elapsed = Math.min(1 - this.sleepProgress, dt / 5);
    this.sleepProgress += elapsed;
    this.minutes += elapsed * this.sleepTargetMinutes;
    if (this.sleepProgress >= 1) {
      this.minutes = Math.round(this.minutes);
      this.restFire = false;
      this.stamina = 100;
      this.water = 100;
      this.sanity = 100;
      this.wet = 0;
      this.rage = 0;
      this.effectUntil = 0;
      this.fartUntil = 0;
      this.sleeping = false;
      this.stats.sleepCount++;
      this.anim = 'idle';
      this.log(`Подъём ${this.clock}. Силы восстановлены (энергия и телефон без изменений).`);
      this.reveal();
      return true;
    }
    return false;
  }

  /**
   * Фото в любом месте (вспышка). Баллы — только за бобровый погрыз.
   * @returns артефакт для анимации или null (обычный кадр)
   */
  takePhoto(): Tile | null {
    if (this.phone <= 0) {
      this.log('Телефон сел — фото невозможно.');
      return null;
    }
    this.phone = Math.max(0, this.phone - balance.phonePhotoDrain);
    if (this.phone === 0) this.addIrritation();
    this.anim = 'photo';
    this.animUntil = performance.now() + 700;
    this.stats.photos++;
    this.scareBoarsWithFlash();

    const gnaw = this.nearObj('gnaw', Math.min(4.5, this.visibility()));
    if (gnaw && this.inSight(gnaw.x, gnaw.y) && !gnaw.photo) {
      gnaw.photo = true;
      gnaw.obj = null;
      gnaw.cleared = true;
      const pts = this.rng.int(50, 130);
      this.stats.points += pts;
      this.log(`Фото погрыза! +${pts} бобробаллов.`, true, 'Щёлк. Бобровый шедевр.');
      return gnaw;
    }
    this.log('Щёлк — вспышка. Красиво, но бобробаллов нет.');
    return null;
  }

  planRoute(tx: number, ty: number): boolean {
    const path = findPath(
      this.world,
      { x: this.x, y: this.y },
      { x: tx, y: ty },
      { planner: true, allowUnseenRoad: true, hasRope: !!this.inv.rope },
    );
    this.plannedDest = { x: tx, y: ty };
    if (!path.length) {
      this.plannedPath = [];
      this.routeError = 'Маршрут не строится — идите по стрелке.';
      this.log('Точка на карте. Маршрута нет — ориентируйтесь по стрелке.');
      return true;
    }
    this.plannedPath = [{ x: this.x, y: this.y }, ...path];
    this.routeError = '';
    this.log(`Маршрут: ${path.length} клеток. Батарея тратится быстрее.`);
    return true;
  }

  replanMap() {
    // Красный пунктир на карте не двигается за игроком — только стрелка на поле
  }

  clearPlan() {
    this.plannedDest = null;
    this.plannedPath = [];
    this.routeError = '';
    this.log('Маршрут сброшен.');
  }

  followPlan() {
    if (!this.plannedDest) return;
    const p: { x: number; y: number }[] = [];
    const from = this.plannedPath.findIndex((s) => s.x === this.x && s.y === this.y);
    const rest = from >= 0 ? this.plannedPath.slice(from + 1) : this.plannedPath;
    for (const step of rest) {
      const cell = getTile(this.world, step.x, step.y);
      if (
        p.length >= balance.followPlanMaxCells ||
        !cell?.seen ||
        !travelPass(cell, false, !!this.inv.rope)
      )
        break;
      p.push(step);
    }
    if (!p.length) {
      this.routeError = 'Дальше путь не разведан или непроходим.';
      this.log(this.routeError);
      return;
    }
    this.path = p;
    this.followBudget = p.length;
  }

  checkCamp() {
    const { camp } = this.world.meta;
    const d = dist(this.x, this.y, camp.x, camp.y);
    if (d < 2.2) this.campSeen = true;
    if (d > 4.5) this.campDismissed = false;
  }

  checkFinish() {
    if (this.done) return;
    const { goal } = this.world.meta;
    if (dist(this.x, this.y, goal.x, goal.y) <= balance.finishDistance) {
      this.finish();
    }
  }

  finish() {
    if (this.done) return;
    this.done = true;
    this.path = [];
    this.restOpen = false;
    this.log(
      'Коля: «Ну, Коля, блин...» — нет, это говорит человек в Гарсингах.',
    );
    this.voiceQueue.push('Ну, Коля, блин, я тут уже полчаса сижу, где ты ходишь?');
    this.finalLinePlayed = false;
  }

  interact(): string | null {
    if (this.done) return null;
    if (this.kickBoar()) return 'boar';
    const { goal, camp } = this.world.meta;
    if (dist(this.x, this.y, goal.x, goal.y) <= 3) {
      this.finish();
      return 'finish';
    }
    if (this.recoverParty(true)) return 'party';
    if (dist(this.x, this.y, camp.x, camp.y) < 2.2 && !this.campDismissed) {
      this.campSeen = true;
      this.campDone = false;
      // Повторный визит — можно снова драться / меняться
      if (this.bossHp != null && this.bossHp <= 0) this.bossHp = null;
      this.campTradeDone = false;
      return 'camp';
    }
    const mush = this.nearObj('mushroom', 2.5);
    if (mush) {
      this.eatMushroom();
      return mush.obj ? null : 'mushroom';
    }
    return null;
  }

  beginCampEncounter() {
    if (this.bossHp == null) {
      this.path = [];
      this.running = false;
      this.campDone = false;
      this.log('Главарь: «Это моё место, давай, уходи отсюда!»', true, 'Это моё место, давай, уходи отсюда!');
      this.bossHp = 100;
      this.kolyaFightHp = clamp(55 + this.stamina * 0.35 - this.injury * 0.2, 35, 100);
    }
  }

  /**
   * Лагерь денисовцев: бой / торговля / уход.
   * @returns 'ongoing' если бой продолжается, 'done' если встреча окончена
   */
  resolveCamp(choice: string): 'ongoing' | 'done' {
    if (this.campDone && choice !== 'fight' && choice !== 'trade') return 'done';
    this.campDone = false;
    this.beginCampEncounter();
    if (choice === 'fight') {
      if (this.bossHp != null && this.bossHp <= 0) {
        // Победа в этой стычке — повторный бой после возвращения (bossHp сбросят при входе)
        this.log('Главарь уже сидит на пенёчке. Можно уйти и вернуться позже.');
        this.campDone = true;
        return 'done';
      }
      return this.resolveCampFight();
    }
    if (choice === 'trade') {
      if (this.campTradeDone) {
        // При повторном визите можно снова поменяться
        this.campTradeDone = false;
      }
      if (!this.inv.snickers) {
        this.log('Сникерсов нет. Неловко.');
        return 'ongoing';
      }
      this.inv.snickers--;
      this.campTradeDone = true;
      const offer = this.rng.pick(['stew', 'water', 'nuts', 'matches'] as const);
      if (offer === 'stew') {
        this.inv.stew = (this.inv.stew || 0) + 1;
        this.log('Обмен: сникерс → банка тушёнки. Главарь довольно хмыкнул.');
      } else if (offer === 'water') {
        this.inv.water = (this.inv.water || 0) + 1;
        this.log('Обмен: сникерс → бутылка воды.');
      } else if (offer === 'nuts') {
        this.inv.nuts = (this.inv.nuts || 0) + 1;
        this.log('Обмен: сникерс → горсть орехов (подозрительных, но съедобных).');
      } else {
        this.inv.matches = 1;
        this.log('Обмен: сникерс → сухие спички.');
      }
      return 'ongoing';
    }
    if (choice === 'talk') {
      if (this.rng.chance(0.25 + knifePower(this.inv) / 200)) {
        this.log('Договорились: Колю пропускают, но смотрят в спину.');
        this.campDone = true;
        return 'done';
      }
      this.log('Договориться не вышло. Хозяин непреклонен.');
      return 'ongoing';
    }
    if (choice === 'argue') {
      this.bossHp = clamp((this.bossHp ?? 100) + 8, 0, 100);
      this.log('Спор разозлил главаря. Он сильнее стискивает лопату.');
      return 'ongoing';
    }
    // leave
    this.log('Коля мудро ретируется.');
    this.finishCampEncounter(false);
    return 'done';
  }

  private resolveCampFight(): 'ongoing' | 'done' {
    const power = knifePower(this.inv);
    const knife = selectedKnife(this.inv);
    const knifeName = knife ? ITEMS.find((i) => i.id === knife)?.name : 'кулаки';
    const staminaFactor = this.stamina / 100;
    const injuryPenalty = this.injury / 100;
    // Шанс удачного раунда и урон
    const hitChance = clamp(0.35 + power / 100 + staminaFactor * 0.25 - injuryPenalty * 0.2, 0.15, 0.92);
    const kolyaHit = this.rng.next() < hitChance;
    const bossHit = this.rng.next() < clamp(0.55 - power / 180 - staminaFactor * 0.15, 0.25, 0.75);

    if (kolyaHit) {
      const dmg = 12 + power * 0.55 + this.rng.range(0, 10) + staminaFactor * 8;
      this.bossHp = Math.max(0, (this.bossHp ?? 100) - dmg);
      this.log(`Коля бьёт (${knifeName})! Главарь −${Math.round(dmg)}.`);
    } else {
      this.log('Промах — кривая лопата свистнула мимо рюкзака.');
    }
    if (bossHit && (this.bossHp ?? 0) > 0) {
      const dmg = 10 + this.rng.range(0, 14) + (1 - staminaFactor) * 8;
      this.kolyaFightHp = Math.max(0, this.kolyaFightHp - dmg);
      this.stamina = Math.max(0, this.stamina - 8);
      this.injury = clamp(this.injury + 8, 0, 100);
      this.log(`Главарь ответил кривой лопатой. Коля −${Math.round(dmg)}.`);
    }
    this.needBattleSfx = { hitBoss: kolyaHit, hitKolya: bossHit && (this.bossHp ?? 0) > 0 };

    this.stamina = Math.max(0, this.stamina - 5);

    if ((this.bossHp ?? 0) <= 0) {
      const cans = this.rng.int(2, 4);
      this.inv.stew = (this.inv.stew || 0) + cans;
      this.log(`Победа! Главарь сел на пенёк. Трофей: тушёнка ×${cans}.`);
      this.stats.points += 40;
      this.finishCampEncounter(true);
      return 'done';
    }
    if (this.kolyaFightHp <= 0) {
      this.log('Коля сдал. Главарь выгнал всех лопатой. Нужна аптечка.');
      this.injury = clamp(this.injury + 25, 0, 100);
      this.stamina = Math.max(0, this.stamina - 20);
      this.finishCampEncounter(false);
      return 'done';
    }
    return 'ongoing';
  }

  private finishCampEncounter(won: boolean) {
    this.campDone = true;
    this.campDismissed = true;
    if (!won) {
      this.bossHp = null;
      const { campExit } = this.world.meta;
      this.setTarget(campExit.x, campExit.y);
    } else {
      this.bossHp = 0;
    }
  }

  dismissCamp() {
    this.campDone = true;
    this.campDismissed = true;
  }

  isRopeCell(x: number, y: number): boolean {
    return !!this.ropeBridge?.cells.some((c) => c.x === x && c.y === y);
  }

  /** Верёвка: вытащить спутника, плотина или видимый мост до берега */
  useRope(): boolean {
    if (!this.inv.rope) {
      this.log('Верёвки нет.');
      return false;
    }
    if (this.recoverParty(true, true)) return true;
    const dam = this.nearObj('dam', 1.6);
    if (dam) {
      this.ropeBridge = {
        cells: [{ x: dam.x, y: dam.y }],
        ax: this.x,
        ay: this.y,
        bx: dam.x,
        by: dam.y,
      };
      this.log('Верёвка натянута через бобровую плотину — можно переходить.');
      return true;
    }
    const bridge = this.buildRopeBridge();
    if (bridge) {
      this.ropeBridge = bridge;
      this.log(`Верёвка до другого берега (${bridge.cells.length} кл.). Идите по ней — спутники следом.`);
      return true;
    }
    const bush = this.nearObj('bush', 1.2);
    if (bush) {
      bush.obj = null;
      bush.cleared = true;
      this.log('Верёвкой оттянули куст — проход свободен.');
      return true;
    }
    this.log('Некого вытаскивать и некуда натягивать. Подойдите к реке.');
    return false;
  }

  /** Луч от Коли через воду до противоположного берега */
  private buildRopeBridge(): {
    cells: { x: number; y: number }[];
    ax: number;
    ay: number;
    bx: number;
    by: number;
  } | null {
    const dirs = [
      [this.heading.x || 1, this.heading.y || 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];
    for (const [dx, dy] of dirs) {
      if (!dx && !dy) continue;
      const sx = Math.sign(dx);
      const sy = Math.sign(dy);
      const first = getTile(this.world, this.x + sx, this.y + sy);
      if (!first || first.kind !== 'water') continue;
      const cells: { x: number; y: number }[] = [];
      let x = this.x + sx;
      let y = this.y + sy;
      let guard = 0;
      while (guard++ < 40) {
        const t = getTile(this.world, x, y);
        if (!t) break;
        if (t.kind === 'water' || t.obj === 'dam') {
          cells.push({ x, y });
          x += sx;
          y += sy;
          continue;
        }
        // берег
        if (cells.length) {
          return { cells, ax: this.x, ay: this.y, bx: x, by: y };
        }
        break;
      }
    }
    return null;
  }

  nearWater(r: number): Tile | null {
    for (let y = this.y - Math.ceil(r); y <= this.y + Math.ceil(r); y++) {
      for (let x = this.x - Math.ceil(r); x <= this.x + Math.ceil(r); x++) {
        const t = getTile(this.world, x, y);
        if (t && t.kind === 'water' && dist(this.x, this.y, x, y) <= r) return t;
      }
    }
    return null;
  }

  useMedkit(): boolean {
    if (!this.inv.med) {
      this.log('Аптечки нет.');
      return false;
    }
    if (this.injury < 5 && this.stamina > 70 && this.fartUntil < performance.now()) {
      this.log('Пока не к чему — аптечку бережём.');
      return false;
    }
    this.inv.med = 0;
    const healed = this.injury;
    this.injury = 0;
    this.stamina = clamp(this.stamina + 35, 0, 100);
    this.wet = Math.max(0, this.wet - 15);
    this.rage = Math.max(0, this.rage - 25);
    this.sanity = clamp(this.sanity + 12, 0, 100);
    this.fartUntil = 0;
    this.effectUntil = 0;
    this.kolyaFightHp = clamp(this.kolyaFightHp + 25, 0, 100);
    this.log(
      healed > 0
        ? `Аптечка: обработали травму (−${Math.round(healed)}). Силы и рассудок поднялись.`
        : 'Аптечка: перевязка и таблетка. Чуть легче.',
    );
    return true;
  }

  changeSocks() {
    if (!this.inv.socks) return;
    this.wet = Math.max(0, this.wet - 35);
    this.rage = Math.max(0, this.rage - 10);
    this.log('Носки сменены. Влажность снизилась.');
  }
}
