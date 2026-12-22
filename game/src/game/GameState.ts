import balance from '../../config/balance.json';
import phrases from '../../config/phrases.json';
import { RNG } from '../utils/rng';
import { clamp, dist } from '../utils/math';
import { generateWorld, getTile, axeObstacle, travelPass, canSqueezeTree } from '../world/WorldGenerator';
import { findPath, terrainCost } from '../world/Pathfinding';
import { trailDirections, type WorldData, type Tile } from '../world/types';
import {
  type Inventory,
  ITEMS,
  SUPPLY_IDS,
  packWeight,
  canMakeFire,
  selectedKnife,
  knifePower,
} from './items';
import {
  type AchievementId,
  resetUnlocked,
  saveUnlocked,
  achievementById,
} from './achievements';

export type DistractKind = 'look' | 'wrong' | 'stuck' | 'wander';

export interface CompanionDistract {
  kind: DistractKind;
  /** Шаги отряда с момента отвлечения */
  steps: number;
  tx: number;
  ty: number;
}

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
  /** Скорость относительно Коли (~0.9..1.1) */
  speedMul: number;
  /** Примерный район потери на карте */
  lostArea?: { x: number; y: number; r: number };
  /** Отвлёкся / уходит не туда — ещё в отряде, но не идёт за Колей */
  distract?: CompanionDistract;
  supplies: Record<string, number>;
  /** Коля уже видел этого зомби — можно показывать на карте */
  spotted?: boolean;
  /** Зомби уже учтён в статистике */
  counted?: boolean;
  /** Сам идёт к Коле (клич или запах мозгов) */
  coming?: boolean;
  /** Соседняя клетка, к которой сейчас шагает */
  step?: { x: number; y: number };
  /** Направление последнего шага — для поворота модели */
  facing?: { x: number; y: number };
}

/** Дальше этого от Коли идущие к нему теряют след */
const WALK_FIELD_RADIUS = 20;

export interface Boar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  /** Атакующий кабан (на одинокого Колю) */
  hostile?: boolean;
  retreating?: boolean;
  /** Когда нанести урон, если не отогнали (performance.now) */
  biteAt?: number;
}

/** Белка, перебегающая просеку */
export interface Squirrel {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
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
  beaversSeen: number;
  gnawPhotos: number;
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
  trail: { x: number; y: number; gps: boolean }[] = [];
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
  squirrels: Squirrel[] = [];
  private squirrelCooldown = 0;
  private squirrelSeenLog = false;
  /** Живой бобр у просеки (скрытый порог баллов 300–500) */
  beaver: { x: number; y: number; facing: number } | null = null;
  private beaverSpawned = false;
  beaverMet = false;
  /** Случайный порог бобробаллов; игроку не показывается */
  private beaverPointThreshold = 500;
  /** Свежие ачивки для тоста в UI */
  pendingAchievements: AchievementId[] = [];
  unlockedAchievements = resetUnlocked();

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
  /** Травма 0..100 — замедляет и жрёт силы, лечится аптечкой */
  injury = 0;
  /** Натянутая верёвка через воду: клетки переправы до берега */
  ropeBridge: { cells: { x: number; y: number }[]; ax: number; ay: number; bx: number; by: number } | null =
    null;
  private swampSpoken = false;
  private lastStuckLogAt = -Infinity;
  private lastSwearAt = -Infinity;
  private lastVoiceKey = '';
  private forestSteps = 0;
  /** Не терять снова сразу после воссоединения */
  private lossCooldownSteps = 0;
  private aloneBoarCheckAt = 0;
  raining = false;
  private rainEndsAt = 0;
  private rainDayUsed = 0;
  private lastWeatherHour = -1;
  /** Собака гонит кабана — для визуала */
  dogChase: { x: number; y: number; until: number } | null = null;
  needBattleSfx: { hitBoss: boolean; hitKolya: boolean } | null = null;
  needAxeSfx: 'axe-brush' | 'axe-wood' | 'axe-defend' | null = null;
  needKickSfx = false;
  needBurpSfx = false;
  private lastSnackAt = -Infinity;
  needDogBark = false;
  needBoarAttackSfx = false;
  /** После ухода из лагеря не открывать диалог, пока не отойдёшь */
  campDismissed = false;

  gpsX: number;
  gpsY: number;
  gpsBad = false;
  gpsRadius = 0;

  logs: LogEntry[] = [];
  lastEvent = 0;
  effectUntil = 0;
  /** Пока рассудок на нуле — ломаная навигация */
  sanityBroken = false;
  /** Пять одинаковых «стрелок» компаса (радианы) */
  sanityCompassAngles: number[] = [];
  /** Фейковые метки на карте */
  sanityFakeMarks: { x: number; y: number }[] = [];
  /** Смещение курса HUD-стрелки */
  sanityCourseBias = 0;
  private sanityChaosAt = 0;
  private sanityLieAt = 0;
  fartUntil = 0;
  canThrowUntil = 0;
  coughUntil = 0;
  chopUntil = 0;
  anim: AnimState = 'idle';
  animUntil = 0;
  /** Отлетающие цифры урона/эффектов (экран) */
  floatPops: { text: string; x: number; y: number; color: string; t0: number }[] = [];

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
  chopping: { x: number; y: number; until: number; mins: number } | null = null;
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
    this.beaverPointThreshold = this.rng.int(300, 500);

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
      beaversSeen: 0,
      gnawPhotos: 0,
    };

    for (let i = 0; i < 6; i++) {
      this.trail.push({ x: start.x, y: start.y + 3 - Math.floor(i / 2), gps: true });
    }
    this.trail.push({ ...start, gps: true });
    for (let i = 0; i < 24; i++) this.followTrail.push({ x: start.x, y: start.y });

    const dogId = this.rng.pick([1, 2, 3]);
    this.party = [1, 2, 3].map((id) => ({
      id,
      name: `Спутник ${id}`,
      x: start.x - id,
      y: start.y,
      rx: start.x - id,
      ry: start.y,
      dog: id === dogId,
      speedMul: this.randomCompanionSpeed(),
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

  unlockAchievement(id: AchievementId) {
    if (this.unlockedAchievements.has(id)) return;
    this.unlockedAchievements.add(id);
    saveUnlocked(this.unlockedAchievements);
    this.pendingAchievements.push(id);
    const a = achievementById(id);
    this.log(`Ачивка: ${a.icon} ${a.title}`, false);
  }

  private checkCommonAchievements() {
    if (this.stats.km >= 1) this.unlockAchievement('first_km');
    if (this.stats.points >= 500) this.unlockAchievement('five_hundred');
    this.trySpawnBeaver();
    if (this.stats.fungi >= 5) this.unlockAchievement('fungi_five');
    if (this.stats.cleared >= 10) this.unlockAchievement('woodcutter');
    if (this.sanity <= 0) this.unlockAchievement('mind_blown');
    if (this.raining && this.stats.steps > 0) this.unlockAchievement('rain_hike');
  }

  /** Бобр у просеки: 15–30 клеток от цели (человек в Гарсингах) */
  trySpawnBeaver() {
    if (this.beaverSpawned || this.stats.points < this.beaverPointThreshold) return;
    const { goal } = this.world.meta;
    const candidates: { x: number; y: number; facing: number }[] = [];
    for (let y = 8; y < balance.mapSize - 8; y++) {
      for (let x = 8; x < balance.mapSize - 8; x++) {
        const dGoal = dist(x, y, goal.x, goal.y);
        if (dGoal < 15 || dGoal > 30) continue;
        const t = getTile(this.world, x, y);
        if (!t || t.kind === 'water' || t.kind === 'swamp' || t.border) continue;
        if (!this.nearRoad(x, y, 2)) continue;
        // Нужно дерево рядом — «грызёт»
        let tree: { x: number; y: number } | null = null;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const n = getTile(this.world, x + dx, y + dy);
          if (n?.obj === 'tree' && !n.cleared) {
            tree = { x: n.x, y: n.y };
            break;
          }
        }
        if (!tree) continue;
        const facing = Math.atan2(tree.y - y, tree.x - x);
        candidates.push({ x, y, facing });
      }
    }
    if (!candidates.length) return;
    this.beaver = this.rng.pick(candidates);
    this.beaverSpawned = true;
    this.log('Где-то у просеки слышен хруст — бобр грызёт дерево.');
  }

  private tickBeaverMeet() {
    if (!this.beaver || this.beaverMet) return;
    if (dist(this.rx, this.ry, this.beaver.x, this.beaver.y) > 5.5) return;
    if (!this.inSight(this.beaver.x, this.beaver.y)) return;
    this.beaverMet = true;
    this.stats.beaversSeen++;
    this.unlockAchievement('beaver_meet');
    this.log('Живой бобр! Грызёт ствол у просеки. Тише — не спугни.', true, 'Ого, бобёр!');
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
    if (this.voiceQueue.includes(line)) return;
    this.lastVoiceKey = line;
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

  private randomCompanionSpeed() {
    return 1 + this.rng.range(-0.1, 0.1);
  }

  initPartySupplies() {
    for (const m of this.party) m.supplies = {};
    let offset = 0;
    for (const id of SUPPLY_IDS) {
      let n = Math.floor((this.initialInv[id] || 0) / balance.partySupplyDivisor);
      // Сникерсы и орехи у спутников — +30%
      if (id === 'snickers' || id === 'nuts') n = Math.ceil(n * 1.3);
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

  /** Клетка в пределах maxD от просеки */
  private nearRoad(x: number, y: number, maxD = 2): boolean {
    for (let dy = -maxD; dy <= maxD; dy++) {
      for (let dx = -maxD; dx <= maxD; dx++) {
        if (Math.hypot(dx, dy) > maxD + 0.01) continue;
        const t = getTile(this.world, x + dx, y + dy);
        if (t?.kind === 'road') return true;
      }
    }
    return false;
  }

  spawnZombies() {
    const { start, goal } = this.world.meta;
    // Один зомби на ~день пути (~12 км по карте)
    const mapKm = (balance.mapSize * balance.cellMeters) / 1000;
    const count = Math.max(1, Math.round(mapKm / 12));
    this.zombies = [];
    const route = findPath(this.world, start, goal, { planner: true });
    const spots = this.zombieSpots(route);
    for (let z = 0; z < count; z++) {
      const free = spots.filter((s) => this.zombies.every((o) => dist(s.x, s.y, o.x, o.y) > 35));
      const { x, y } = this.rng.pick(free.length ? free : spots);
      this.zombies.push({
        id: 99 + z,
        name: count > 1 ? `Турист-зомби ${z + 1}` : 'Турист-зомби',
        x,
        y,
        rx: x,
        ry: y,
        zombie: true,
        speedMul: this.randomCompanionSpeed(),
        supplies: {},
      });
    }
    this.zombie = this.zombies[0] ?? null;
  }

  /** Свободные клетки сбоку от маршрута, откуда до него можно дойти пешком */
  private zombieSpots(route: { x: number; y: number }[]): { x: number; y: number }[] {
    const { start, goal } = this.world.meta;
    const N = balance.mapSize;
    const min = balance.zombieRouteMin;
    const onRoute = new Set(route.map((p) => p.y * N + p.x));
    const steps = new Map<number, number>();
    const queue: { x: number; y: number }[] = [];
    for (const p of route) {
      if (!this.walkable(p.x, p.y)) continue;
      steps.set(p.y * N + p.x, 0);
      queue.push(p);
    }
    const awayFromRoute = (x: number, y: number) => {
      for (let dy = -min; dy <= min; dy++) {
        for (let dx = -min; dx <= min; dx++) {
          if (Math.hypot(dx, dy) < min && onRoute.has((y + dy) * N + x + dx)) return false;
        }
      }
      return true;
    };
    const spots: { x: number; y: number }[] = [];
    for (let i = 0; i < queue.length; i++) {
      const c = queue[i];
      const d = steps.get(c.y * N + c.x)!;
      const t = getTile(this.world, c.x, c.y)!;
      if (
        d >= min &&
        t.kind !== 'swamp' &&
        (!t.obj || t.obj === 'fern' || t.obj === 'mushroom') &&
        dist(c.x, c.y, start.x, start.y) > 28 &&
        dist(c.x, c.y, goal.x, goal.y) > 22 &&
        awayFromRoute(c.x, c.y)
      ) {
        spots.push({ x: c.x, y: c.y });
      }
      if (d >= balance.zombieRouteMax) continue;
      for (const [dx, dy] of trailDirections) {
        const x = c.x + dx;
        const y = c.y + dy;
        if (steps.has(y * N + x) || !this.walkable(x, y)) continue;
        steps.set(y * N + x, d + 1);
        queue.push({ x, y });
      }
    }
    if (spots.length) return spots;
    // Запасной вариант: проходимая клетка маршрута ближе к середине
    const mid = queue.filter((p) => onRoute.has(p.y * N + p.x));
    return [mid[Math.floor(mid.length / 2)] ?? start];
  }

  /** Куда может ступить тот, кто идёт к Коле сам: без воды, завалов и толстых деревьев */
  private walkable(x: number, y: number): boolean {
    const t = getTile(this.world, x, y);
    return !!t && t.kind !== 'water' && travelPass(t);
  }

  private walkField = new Map<number, { x: number; y: number; steps: number }>();
  private walkFieldKey = -1;

  /** Для клеток вокруг Коли — следующий шаг к нему. Пересчёт только при смене клетки. */
  private fieldToKolya() {
    const N = balance.mapSize;
    const key = this.y * N + this.x;
    if (key === this.walkFieldKey) return this.walkField;
    this.walkFieldKey = key;
    this.walkField = new Map([[key, { x: this.x, y: this.y, steps: 0 }]]);
    const queue = [{ x: this.x, y: this.y }];
    for (let i = 0; i < queue.length; i++) {
      const c = queue[i];
      const { steps } = this.walkField.get(c.y * N + c.x)!;
      for (const [dx, dy] of trailDirections) {
        const x = c.x + dx;
        const y = c.y + dy;
        if (Math.max(Math.abs(x - this.x), Math.abs(y - this.y)) > WALK_FIELD_RADIUS) continue;
        if (this.walkField.has(y * N + x) || !this.walkable(x, y)) continue;
        this.walkField.set(y * N + x, { x: c.x, y: c.y, steps: steps + 1 });
        queue.push({ x, y });
      }
    }
    return this.walkField;
  }

  /** Следующая клетка по пути к Коле или null, если прохода нет */
  private nextStepToKolya(m: Companion): { x: number; y: number } | null {
    const N = balance.mapSize;
    const field = this.fieldToKolya();
    const cx = Math.round(m.x);
    const cy = Math.round(m.y);
    const here = field.get(cy * N + cx);
    if (here) return { x: here.x, y: here.y };
    // Застрял в дереве — сначала выбраться на соседнюю клетку
    let best: { x: number; y: number } | null = null;
    let bestSteps = Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const f = field.get((cy + dy) * N + cx + dx);
        if (!f || f.steps >= bestSteps) continue;
        bestSteps = f.steps;
        best = { x: cx + dx, y: cy + dy };
      }
    }
    return best;
  }

  /** Шаг к Коле по проходимым клеткам, без скачков */
  private walkToKolya(m: Companion, speed: number, dt: number) {
    if (dist(m.x, m.y, this.x, this.y) <= 1.5) {
      m.coming = false;
      m.step = undefined;
      return;
    }
    m.step ??= this.nextStepToKolya(m) ?? undefined;
    if (!m.step) {
      m.coming = false;
      return;
    }
    const dx = m.step.x - m.x;
    const dy = m.step.y - m.y;
    const d = Math.hypot(dx, dy);
    const move = Math.min(d, speed * m.speedMul * dt);
    if (d > 0.001) {
      m.x += (dx / d) * move;
      m.y += (dy / d) * move;
      m.facing = { x: dx / d, y: dy / d };
    }
    if (d - move < 0.001) m.step = undefined;
    m.rx = m.x;
    m.ry = m.y;
  }

  /** Зомби бредут на запах мозгов, потеряшки — на клич */
  private tickWalkers(dt: number) {
    if (this.sleeping || this.done) return;
    for (const z of this.zombies) {
      if (!z.spotted && this.inSight(z.x, z.y)) z.spotted = true;
      const d = dist(z.x, z.y, this.x, this.y);
      if (d <= balance.zombieNoticeRadius) z.coming = true;
      else if (d > WALK_FIELD_RADIUS) z.coming = false;
      if (z.coming) this.walkToKolya(z, balance.zombieWalkSpeed, dt);
    }
    for (const m of this.lost) {
      if (!m.coming) continue;
      this.walkToKolya(m, balance.callWalkSpeed, dt);
      if (m.lostArea) m.lostArea = { ...m.lostArea, x: Math.round(m.x), y: Math.round(m.y) };
    }
  }

  /** База по просеке: пустой 8 / 10 кг → 5 / макс → 2 км/ч */
  packRoadSpeedKmh(): number {
    const w = this.weight;
    const empty = balance.backpackBaseKg;
    const mid = balance.speedMidKg;
    const max = balance.speedMaxKg;
    const vEmpty = balance.speedKmhEmpty;
    const vMid = balance.speedKmhMid;
    const vMax = balance.speedKmhMax;
    if (w <= empty) return vEmpty;
    if (w <= mid) {
      const t = (w - empty) / Math.max(0.01, mid - empty);
      return vEmpty + (vMid - vEmpty) * t;
    }
    const t = Math.min(1, (w - mid) / Math.max(0.01, max - mid));
    return vMid + (vMax - vMid) * t;
  }

  /** Итоговая скорость похода, км/ч */
  hikeSpeedKmh(): number {
    let s = this.packRoadSpeedKmh();
    // Состояние: эталон — энергия ≥ половины запаса
    const eRatio = clamp(this.energy / balance.maxEnergy, 0, 1);
    if (eRatio < 0.5) s *= 0.55 + 0.45 * (eRatio / 0.5);
    if (this.stamina < 25) s *= 0.55 + this.stamina / 50;
    if (this.water < 25) s *= 0.75;
    if (this.wet > 50) s *= 0.85;
    if (this.raining && !this.inv.rain) s *= 0.9;
    if (this.darkness() > 0.6 && !this.hasAnyLight()) s *= 0.7;

    const t = getTile(this.world, this.x, this.y);
    const terrain = balance.terrainSpeedMul as Record<string, number>;
    if (t) {
      if (t.kind === 'swamp') s *= terrain.swamp ?? 0.5;
      else if (t.kind === 'water') s *= terrain.water ?? 0.42;
      else if (t.kind === 'road') s *= terrain.road ?? 1;
      else if (t.foot) s *= terrain.foot ?? 0.9;
      else s *= terrain.grass ?? 0.78;

      const thicket =
        this.isThicket(t) || t.obj === 'bush' || t.obj === 'fern' || canSqueezeTree(t);
      if (thicket) {
        let thick = balance.thicketSpeedMul;
        if (this.inv.shoe1) thick *= 1.2; // берцы лучше в буреломе
        s *= thick;
      }
    }

    // Обувь: кроссовки быстры на сухом, сапоги — в мокром
    if (this.inv.shoe0) {
      if (t && (t.kind === 'swamp' || t.kind === 'water')) s *= 0.82;
      else s *= 1.08;
    } else if (this.inv.shoe2) {
      if (t && (t.kind === 'swamp' || t.kind === 'water')) s *= 1.18;
      else s *= 0.9;
    } else if (this.inv.shoe1) {
      s *= 0.97;
    }

    if (this.injury > 20) s *= 1 - Math.min(0.45, this.injury / 180);
    if (this.running) s *= 1.55;
    return clamp(s, 0.35, 12);
  }

  /** Относительный множитель для анимации (~1.0 при 5 км/ч) */
  speedMul(): number {
    return this.hikeSpeedKmh() / balance.speedKmhMid;
  }

  averageSpeedKmh(): number {
    if (this.minutes < 0.05) return 0;
    return this.stats.km / (this.minutes / 60);
  }

  currentSpeedKmh(): number {
    const moving =
      this.path.length > 0 ||
      this.running ||
      Math.hypot(this.x - this.rx, this.y - this.ry) > 0.05;
    if (!moving || this.sleeping || this.restOpen || this.done) return 0;
    return this.hikeSpeedKmh();
  }

  tripTimeLabel(): string {
    const total = Math.max(0, Math.floor(this.minutes));
    const h = Math.floor(total / 60);
    const m = total % 60;
    return `${h} ч ${String(m).padStart(2, '0')} мин`;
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
          this.log(this.inv.axe ? 'Толстое дерево. «Топор» (X) или обход.' : 'Толстое дерево — не пролезть. Обойти.', true, 'Застрял, блин!');
        } else if (t.obj === 'log') {
          const windfall = t.species === 'spruce';
          this.log(
            this.inv.axe
              ? windfall
                ? 'Завал из упавших ёлок. Нажмите «Топор» (X).'
                : 'Завал. Нажмите «Топор» (X).'
              : windfall
                ? 'Завал из упавших ёлок. Нужен топор или обход через лес.'
                : 'Завал. Нужен топор или обход.',
            true,
            'Застрял, блин!',
          );
        } else {
          this.log(this.inv.axe ? 'Путь закрыт. Нажмите «Топор» (X).' : 'Путь закрыт. Надо обойти.', true, 'Застрял, блин!');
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
    const kmh = Math.max(0.35, this.hikeSpeedKmh());
    this.minutes += (balance.cellMeters / 1000) / (kmh / 60);
    this.addIrritation(thicket);

    const wetTerrain =
      t.kind === 'swamp' || (t.kind === 'water' && t.obj !== 'dam');
    if (wetTerrain) {
      if (t.kind === 'swamp') {
        this.wet = clamp(this.wet + (this.inv.shoe2 ? 5 : 10), 0, 100);
        if (!this.swampSpoken) {
          this.swampSpoken = true;
          const line = this.rng.pick(phrases.swamp);
          this.log(`Коля: «${line}»`, true, line);
        }
      } else if (this.isRopeCell(this.x, this.y)) {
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
      this.swampSpoken = false;
    }

    this.checkCommonAchievements();
  }

  afterStep() {
    this.reveal();
    this.updateCompanions();
    this.tickWeather();
    this.maybeEvents();
    this.maybeAloneBoarAttack();
    this.updateGps();
    this.trail.push({ x: this.x, y: this.y, gps: !this.gpsBad });
    if (this.trail.length > 2000) this.trail.shift();
    this.checkCamp();
    this.checkFinish();
    this.checkCommonAchievements();
    if (this.stamina < 20 && this.rng.chance(0.05)) {
      this.log('Коля: «Уф, тяжеловато.»', true, 'Уф, тяжеловато.');
    }
  }

  /** Кабан на одинокого Колю: 1/16; отбиться топором, пинком или ночной вспышкой. */
  private maybeAloneBoarAttack() {
    if (this.party.length > 0 || this.done || this.restOpen || this.sleeping) return;
    if (this.stats.steps - this.aloneBoarCheckAt < 12) return;
    this.aloneBoarCheckAt = this.stats.steps;
    if (!this.rng.chance(balance.boarAttackChance)) return;
    const ang = this.rng.range(0, Math.PI * 2);
    // Спаун сбоку и рывок К Коле (не от него)
    const attacker: Boar = {
      x: this.rx + Math.cos(ang) * 2.4,
      y: this.ry + Math.sin(ang) * 2.4,
      vx: -Math.cos(ang) * 2.6,
      vy: -Math.sin(ang) * 2.6,
      life: 6,
      hostile: true,
      biteAt: performance.now() + 1200,
    };
    this.boars.push(attacker);
    this.stats.boarCount++;
    this.needBoarAttackSfx = true;
    this.swear(phrases.boarAttack);
    // ачивка за отгон — в repelBoar
    const defend = this.inv.axe ? '«Топор» (X) или «Действие» (E)' : '«Действие» (E)';
    const flash = this.darkness() >= 0.4 && this.phone > 0 ? ', вспышка (F)' : '';
    this.log(`Кабан бросился! ${defend}${flash}.`);
  }

  /** Экранная цифра над клеткой (урон и т.п.) */
  spawnFloat(text: string, color = '#ff6a4a', x = this.rx, y = this.ry) {
    this.floatPops.push({ text, x, y, color, t0: performance.now() });
    if (this.floatPops.length > 12) this.floatPops.shift();
  }

  private resolveHostileBoarBite(b: Boar) {
    if (!b.hostile || this.done) return;
    const bite = this.stamina * balance.boarAttackStaminaFrac;
    const shown = Math.max(1, Math.round(bite));
    this.stamina = Math.max(0, this.stamina - bite);
    this.injury = clamp(this.injury + 10, 0, 100);
    b.hostile = false;
    b.retreating = true;
    b.biteAt = undefined;
    b.life = Math.min(b.life, 0.8);
    const dx = b.x - this.rx;
    const dy = b.y - this.ry;
    const len = Math.hypot(dx, dy) || 1;
    b.vx = (dx / len) * 3.5;
    b.vy = (dy / len) * 3.5;
    this.spawnFloat(`−${shown}`, '#ff6a4a', this.rx, this.ry);
    this.log(`Кабан отъел силы (−${shown}).`);
  }

  /** Вспышка телефона ночью отпугивает кабанов */
  scareBoarsWithFlash(): number {
    if (this.darkness() < 0.4 || this.phone <= 0) return 0;
    const before = this.boars.length;
    this.boars = this.boars.filter((b) => Math.hypot(b.x - this.rx, b.y - this.ry) >= 7);
    const n = before - this.boars.length;
    if (n) this.log(`Вспышка! Кабаны шарахнулись (${n}).`);
    return n;
  }

  private nearbyBoar(radius: number): Boar | undefined {
    let nearest: Boar | undefined;
    let bestDistance = radius;
    for (const b of this.boars) {
      if (b.retreating) continue;
      const d = Math.hypot(b.x - this.rx, b.y - this.ry);
      if (d >= radius || (nearest?.hostile && !b.hostile)) continue;
      if (b.hostile === nearest?.hostile && d >= bestDistance) continue;
      nearest = b;
      bestDistance = d;
    }
    return nearest;
  }

  private repelBoar(boar: Boar, speed: number) {
    const wasHostile = !!boar.hostile;
    const dx = boar.x - this.rx;
    const dy = boar.y - this.ry;
    const length = Math.hypot(dx, dy);
    boar.hostile = false;
    boar.retreating = true;
    boar.biteAt = undefined;
    boar.vx = (length ? dx / length : this.heading.x) * speed;
    boar.vy = (length ? dy / length : this.heading.y) * speed;
    boar.life = Math.min(boar.life, 1.1);
    if (wasHostile) this.unlockAchievement('boar_kick');
  }

  kickBoar(): boolean {
    if (this.restOpen || this.sleeping || this.done) return false;
    const boar = this.nearbyBoar(3.4);
    if (!boar) return false;
    this.repelBoar(boar, 4);
    this.needKickSfx = true;
    this.anim = 'chop';
    this.animUntil = performance.now() + 420;
    this.stamina = Math.max(0, this.stamina - 4);
    this.log('Отпинался от кабана!');
    return true;
  }

  /** Отпинать зомби — и свободного, и уже в группе */
  kickZombie(): boolean {
    if (this.restOpen || this.sleeping || this.done) return false;
    const inParty = this.party.find(
      (p) => p.zombie && Math.hypot(p.rx - this.rx, p.ry - this.ry) < 3.4,
    );
    const free = this.zombies.find((z) => dist(this.x, this.y, z.x, z.y) < 3.4);
    const z = inParty || free;
    if (!z) return false;

    if (inParty) {
      this.party = this.party.filter((p) => p.id !== z.id);
      if (this.zombie?.id === z.id) this.zombieFound = false;
    } else {
      this.zombies = this.zombies.filter((o) => o.id !== z.id);
    }

    const ang = Math.atan2(z.y - this.ry, z.x - this.rx) || this.rng.range(0, Math.PI * 2);
    const landing = this.kickLanding(this.rx + Math.cos(ang) * 5.5, this.ry + Math.sin(ang) * 5.5);
    if (landing) {
      z.x = landing.x;
      z.y = landing.y;
    }
    z.rx = z.x;
    z.ry = z.y;
    z.step = undefined;
    z.speedMul = this.randomCompanionSpeed();
    if (!this.zombies.some((o) => o.id === z.id)) this.zombies.push(z);
    if (!this.zombie || this.zombie.id === z.id) this.zombie = z;

    this.needKickSfx = true;
    this.anim = 'chop';
    this.animUntil = performance.now() + 420;
    this.stamina = Math.max(0, this.stamina - 4);
    this.log(inParty ? 'Отпинался от зомби — отвалил в чащу.' : 'Отпинался от зомби!');
    return true;
  }

  /** Ближайшая к точке проходимая клетка, но не вплотную к Коле */
  private kickLanding(tx: number, ty: number): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (let y = this.y - 9; y <= this.y + 9; y++) {
      for (let x = this.x - 9; x <= this.x + 9; x++) {
        const d = dist(x, y, tx, ty);
        if (d >= bestD || dist(x, y, this.x, this.y) <= 4.5 || !this.walkable(x, y)) continue;
        bestD = d;
        best = { x, y };
      }
    }
    return best;
  }

  /** Сам прибивается к группе в пределах 4 клеток; встаёт первым (ближе к Коле) */
  private tryAbsorbZombies() {
    for (const z of [...this.zombies]) {
      if (dist(this.x, this.y, z.x, z.y) > 4) continue;
      this.joinZombie(z);
    }
  }

  private joinZombie(z: Companion) {
    this.zombies = this.zombies.filter((o) => o.id !== z.id);
    z.speedMul = z.speedMul || this.randomCompanionSpeed();
    this.party = this.party.filter((p) => p.id !== z.id);
    this.party.unshift(z);
    if (!this.zombieFound || !this.zombie) {
      this.zombie = z;
      this.zombieFound = true;
    }
    z.spotted = true;
    z.coming = false;
    z.step = undefined;
    if (!z.counted) {
      z.counted = true;
      this.stats.zombieJoined++;
    }
    this.unlockAchievement('zombie_pal');
    this.log('Коля: «Это ещё кто такой?»', true, 'Это ещё кто такой?');
    this.log('Турист-зомби ковыляет следом. Палатка волочится. Рассудок подтачивает.');
  }

  chopAhead(): boolean {
    if (!this.inv.axe || this.restOpen || this.sleeping || this.done) return false;
    const boar = this.nearbyBoar(3.4);
    if (boar) {
      const cost = balance.axeDefendStamina;
      if (this.stamina < cost) {
        this.log('Не хватает сил для взмаха топором. Попробуйте «Действие» (E).');
        return false;
      }
      this.repelBoar(boar, 6);
      this.stamina -= cost;
      this.path = [];
      this.running = false;
      this.needAxeSfx = 'axe-defend';
      this.anim = 'chop';
      this.chopUntil = Math.max(this.chopUntil, performance.now() + 420);
      this.animUntil = this.chopUntil;
      this.log(`Коля отогнал кабана топором. −${cost} выносливости.`);
      return true;
    }
    if (this.chopping || performance.now() < this.chopUntil) return false;
    // Выбираем препятствие в направлении взгляда среди соседних клеток.
    let target: Tile | null = null;
    let best = 0;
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
    let duration = 290;
    if (t.obj === 'tree') {
      cost = balance.chopTreeStamina;
      mins = balance.chopTreeMinutes;
      duration = 440;
    } else if (t.obj === 'log') {
      cost = balance.chopLogStamina;
      mins = balance.chopLogMinutes;
      duration = 560;
    }
    if (this.stamina < cost) {
      this.log('Не хватает сил рубить.');
      return false;
    }
    this.path = [];
    this.running = false;
    this.stamina -= cost;
    this.heading = { x: t.x - this.x, y: t.y - this.y };
    this.anim = 'chop';
    this.chopUntil = performance.now() + duration;
    this.animUntil = this.chopUntil;
    this.chopping = { x: t.x, y: t.y, until: this.chopUntil, mins };
    this.needAxeSfx = t.obj === 'bush' || t.obj === 'fern' ? 'axe-brush' : 'axe-wood';
    return true;
  }

  finishChop() {
    if (!this.chopping) return;
    const { x, y, mins } = this.chopping;
    this.chopping = null;
    const t = getTile(this.world, x, y);
    if (!t) return;
    this.minutes += mins;
    t.obj = null;
    t.cleared = true;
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
      this.log('Цель выбрана. Нажмите «Топор» (X).');
      return 'stopped';
    }
    const path = findPath(
      this.world,
      { x: this.x, y: this.y },
      { x: tx, y: ty },
      {
        local: true,
        hasAxe: false,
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
      // Пока газы — поза пердежа даже в движении
      if (performance.now() < this.fartUntil) this.anim = 'fart';
      else this.anim = this.running ? 'walk' : this.stamina < 30 ? 'tired' : 'walk';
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
        let mdx = Math.sign(next.x - this.x);
        let mdy = Math.sign(next.y - this.y);
        // Нулевой рассудок — иногда шаг в сторону
        if (this.sanityBroken && (mdx || mdy) && this.rng.chance(0.12)) {
          const dirs = [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ].filter(([x, y]) => x !== mdx || y !== mdy);
          const pick = this.rng.pick(dirs);
          mdx = pick[0];
          mdy = pick[1];
        }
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
        if (m.distract) {
          this.driftDistract(m, dt);
          continue;
        }
        const spd = m.speedMul || 1;
        const lag = Math.max(3, Math.round((8 + i * 6) / spd));
        const ti = Math.max(0, this.followTrail.length - 1 - lag);
        const target = this.followTrail[ti];
        const pull = Math.min(1, dt * 3.5 * spd);
        m.x += (target.x - m.x) * pull;
        m.y += (target.y - m.y) * pull;
      }
    } else {
      for (const m of this.party) {
        if (m.distract) this.driftDistract(m, dt);
      }
    }
    this.syncCompanionVisuals(dt);
    this.tickFauna(dt);
    // Зомби — сами; живых потеряшек только по E / верёвке
    if (!this.sleeping && !this.restOpen && !this.done) this.tryAbsorbZombies();
  }

  private tickSanityBreak() {
    if (this.sanity <= 0) {
      this.unlockAchievement('mind_blown');
      if (!this.sanityBroken) this.beginSanityBreak();
      else {
        const now = performance.now();
        if (now >= this.sanityLieAt) {
          this.sanityLieAt = now + 220;
          this.refreshSanityLies();
        }
      }
      this.tickSanityChaos();
    } else if (this.sanityBroken) {
      this.clearSanityBreak(false);
    }
  }

  private beginSanityBreak() {
    this.sanityBroken = true;
    const now = performance.now();
    this.effectUntil = Math.max(this.effectUntil, now + 30_000);
    this.rollSanityLies();
    this.sanityLieAt = now + 220;
    this.sanityChaosAt = now + 4000;
    this.log('Рассудок сдал. Теперь решения принимает лес.');
    this.swear('Рассудок — лишний груз. Выкинь.');
  }

  private clearSanityBreak(silent: boolean) {
    this.sanityBroken = false;
    this.sanityCompassAngles = [];
    this.sanityFakeMarks = [];
    this.sanityCourseBias = 0;
    if (!silent) this.log('Голова проясняется. Стрелки снова имеют смысл.');
  }

  private rollSanityLies() {
    const N = balance.mapSize;
    this.sanityCompassAngles = Array.from({ length: 5 }, () => this.rng.range(0, Math.PI * 2));
    this.sanityFakeMarks = Array.from({ length: 4 }, () => ({
      x: this.rng.int(2, N - 3),
      y: this.rng.int(2, N - 3),
    }));
    this.sanityCourseBias = this.rng.range(-1.1, 1.1);
  }

  private refreshSanityLies() {
    // Медленный дрейф «ложных» направлений, чтобы компас не замирал
    for (let i = 0; i < this.sanityCompassAngles.length; i++) {
      this.sanityCompassAngles[i] =
        (this.sanityCompassAngles[i] + this.rng.range(-0.02, 0.02) + Math.PI * 2) % (Math.PI * 2);
    }
    this.sanityCourseBias += this.rng.range(-0.03, 0.03);
    if (Math.abs(this.sanityCourseBias) > 1.4) this.sanityCourseBias *= 0.85;
  }

  private tickSanityChaos() {
    const now = performance.now();
    if (now < this.sanityChaosAt) return;
    this.sanityChaosAt = now + this.rng.range(5500, 12000);
    this.rage = clamp(this.rage + this.rng.range(4, 10), 0, 100);
    this.swear();
    // Иногда сбивает маршрут / пинает ближайшего зомби «от нервов»
    if (this.rng.chance(0.45) && this.path.length) {
      this.path = [];
      this.running = false;
      this.followBudget = 0;
      this.log('Шаг не туда. Ноги сами решают.');
    } else if (this.rng.chance(0.35)) {
      this.kickZombie();
    }
  }

  /** Кабаны / собака / зомби-санity — всегда, даже во время рубки */
  private tickFauna(dt: number) {
    if (this.party.some((p) => p.zombie)) {
      this.sanity = Math.max(0, this.sanity - balance.zombieSanityDrainPerSec * dt);
    }
    this.tickSanityBreak();
    this.tickWalkers(dt);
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

    const now = performance.now();
    for (const b of this.boars) {
      // Атакующий держит курс на Колю, пока не отогнали
      if (b.hostile && !b.retreating) {
        const dx = this.rx - b.x;
        const dy = this.ry - b.y;
        const d = Math.hypot(dx, dy) || 1;
        const rush = 2.8;
        b.vx = (dx / d) * rush;
        b.vy = (dy / d) * rush;
        if (b.biteAt != null && now >= b.biteAt) {
          this.resolveHostileBoarBite(b);
        } else if (d < 0.85) {
          // Догнали в упор — кусь сразу
          this.resolveHostileBoarBite(b);
        }
      }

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
        }
      }
    }
    this.boars = this.boars.filter((b) => b.life > 0);
    this.tickSquirrels(dt);
    this.tickBeaverMeet();
  }

  private isWetTile(x: number, y: number): boolean {
    const t = getTile(this.world, Math.round(x), Math.round(y));
    return !t || t.kind === 'water' || t.kind === 'swamp';
  }

  /** Белки после 5 грибов; чем больше грибов — тем чаще перебегают просеку */
  private tickSquirrels(dt: number) {
    for (const s of this.squirrels) {
      const nx = s.x + s.vx * dt;
      const ny = s.y + s.vy * dt;
      if (this.isWetTile(nx, ny)) {
        // Не лезут в воду — разворот вдоль берега или конец пробежки
        s.vx *= -1;
        s.vy *= -1;
        s.life = Math.min(s.life, 0.45);
        continue;
      }
      s.x = nx;
      s.y = ny;
      s.life -= dt;
    }
    this.squirrels = this.squirrels.filter((s) => s.life > 0);

    if (this.fungi < 5 || this.done || this.sleeping || this.restOpen) return;
    this.squirrelCooldown = Math.max(0, this.squirrelCooldown - dt);
    if (this.squirrelCooldown > 0 || this.squirrels.length >= 3) return;

    // База после 5-го гриба, дальше растёт
    const excess = this.fungi - 4;
    const chancePerSec = Math.min(0.55, 0.035 + excess * 0.028);
    if (!this.rng.chance(chancePerSec * dt)) return;

    if (!this.trySpawnSquirrel()) return;
    this.squirrelCooldown = Math.max(2.5, 14 - excess * 0.55);
  }

  private trySpawnSquirrel(): boolean {
    // Ищем клетку просеки рядом с Колей
    const roads: { x: number; y: number }[] = [];
    for (let dy = -10; dy <= 10; dy++) {
      for (let dx = -10; dx <= 10; dx++) {
        if (Math.hypot(dx, dy) < 3.5 || Math.hypot(dx, dy) > 11) continue;
        const t = getTile(this.world, this.x + dx, this.y + dy);
        if (t?.kind === 'road' && this.inSight(t.x, t.y)) roads.push({ x: t.x, y: t.y });
      }
    }
    if (!roads.length) {
      for (let dy = -8; dy <= 8; dy++) {
        for (let dx = -8; dx <= 8; dx++) {
          const t = getTile(this.world, this.x + dx, this.y + dy);
          if (t?.kind === 'road') roads.push({ x: t.x, y: t.y });
        }
      }
    }
    if (!roads.length) return false;

    // Несколько попыток: сухой старт и сухой путь через просеку
    for (let attempt = 0; attempt < 8; attempt++) {
      const road = this.rng.pick(roads);
      const nRoad =
        (getTile(this.world, road.x + 1, road.y)?.kind === 'road' ? 1 : 0) +
        (getTile(this.world, road.x - 1, road.y)?.kind === 'road' ? 1 : 0);
      let acrossX = 0;
      let acrossY = 0;
      if (nRoad >= 1) {
        acrossX = 0;
        acrossY = this.rng.chance(0.5) ? 1 : -1;
      } else {
        acrossX = this.rng.chance(0.5) ? 1 : -1;
        acrossY = 0;
      }
      const startDist = 2.2 + this.rng.range(0, 1.2);
      const sx = road.x - acrossX * startDist + this.rng.range(-0.3, 0.3);
      const sy = road.y - acrossY * startDist + this.rng.range(-0.3, 0.3);
      if (this.isWetTile(sx, sy)) continue;
      // Проверяем коридор через просеку на сушу
      let wetPath = false;
      for (let i = 0; i <= 5; i++) {
        const px = sx + acrossX * (startDist * 2 * (i / 5));
        const py = sy + acrossY * (startDist * 2 * (i / 5));
        if (this.isWetTile(px, py)) {
          wetPath = true;
          break;
        }
      }
      if (wetPath) continue;

      const speed = 3.4 + this.rng.range(0, 1.4);
      this.squirrels.push({
        x: sx,
        y: sy,
        vx: acrossX * speed,
        vy: acrossY * speed,
        life: 3.2 + this.rng.range(0, 1.2),
      });
    if (!this.squirrelSeenLog) {
      this.squirrelSeenLog = true;
      this.log('Рыжая белка метнулась через просеку. После грибов лес оживает…');
      this.unlockAchievement('squirrel_dawn');
    }
    return true;
  }
    return false;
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
      if (m.distract) {
        this.stepDistract(m);
        continue;
      }
      const spd = m.speedMul || 1;
      const lag = Math.max(2, Math.round((6 + i * 5) / spd));
      const idx = Math.max(0, this.followTrail.length - 1 - lag);
      const target = this.followTrail[idx] || { x: this.rx, y: this.ry };
      const pull = 0.45 * spd;
      m.x = m.x + (target.x - m.x) * pull;
      m.y = m.y + (target.y - m.y) * pull;
      // Не обгонять Колю
      if (dist(m.x, m.y, this.rx, this.ry) < 0.55 + i * 0.15) {
        m.x = this.rx - this.heading.x * (0.7 + i * 0.55);
        m.y = this.ry - this.heading.y * (0.7 + i * 0.55);
      }
    }

    const t = getTile(this.world, this.x, this.y);
    if (this.lossCooldownSteps > 0) this.lossCooldownSteps--;
    // Уже есть отвлечённый — не запускаем второго
    if (this.party.some((p) => p.distract)) return;

    const canLose = this.party.filter((p) => !p.zombie && !p.distract);
    if (!canLose.length || !t) return;
    const inForest = t.kind === 'grass' && !t.foot;
    const onTrail = !!t.foot && t.kind !== 'road';
    if (!inForest && !onTrail) {
      this.forestSteps = 0;
      return;
    }
    if (this.lossCooldownSteps > 0) return;

    this.forestSteps++;
    const minSteps = inForest ? 6 : 14;
    if (this.forestSteps < minSteps) return;
    const pLose =
      (inForest ? 0.16 : 0.05) +
      this.darkness() * 0.08 +
      (this.running ? 0.1 : 0) +
      (this.party.length > 2 ? 0.03 : 0);
    const forced = inForest && this.forestSteps >= 22;
    if (!forced && !this.rng.chance(pLose)) return;

    this.forestSteps = 0;
    this.beginDistract(canLose[canLose.length - 1]);
  }

  private beginDistract(m: Companion) {
    const hx = this.heading.x || 1;
    const hy = this.heading.y || 0;
    const side = this.rng.chance(0.5) ? 1 : -1;
    const roll = this.rng.next();
    let kind: DistractKind = 'wander';
    if (roll < 0.28) kind = 'look';
    else if (roll < 0.55) kind = 'wrong';
    else if (roll < 0.78) kind = 'stuck';
    else kind = 'wander';

    let tx = m.x;
    let ty = m.y;
    if (kind === 'look') {
      tx = m.x + hy * side * this.rng.range(1.2, 2.2);
      ty = m.y - hx * side * this.rng.range(1.2, 2.2);
    } else if (kind === 'wrong') {
      // Назад и вбок — явно не за Колей
      tx = m.x - hx * this.rng.range(3, 6) + hy * side * this.rng.range(2, 5);
      ty = m.y - hy * this.rng.range(3, 6) - hx * side * this.rng.range(2, 5);
    } else if (kind === 'stuck') {
      const tree = this.findNearbyTree(m.x, m.y, 4) || {
        x: m.x + hy * side * 2,
        y: m.y - hx * side * 2,
      };
      tx = tree.x;
      ty = tree.y;
    } else {
      tx = m.x - hx * this.rng.range(2, 4) + hy * side * this.rng.range(3, 6);
      ty = m.y - hy * this.rng.range(2, 4) - hx * side * this.rng.range(3, 6);
    }
    tx = clamp(tx, 2, balance.mapSize - 3);
    ty = clamp(ty, 2, balance.mapSize - 3);
    m.distract = { kind, steps: 0, tx, ty };

    const line =
      kind === 'look'
        ? `${m.name} засмотрелся в сторону и сбавил шаг.`
        : kind === 'wrong'
          ? `${m.name} свернул не туда.`
          : kind === 'stuck'
            ? `${m.name} полез между деревьями и застрял.`
            : `${m.name} отвлёкся и ушёл с тропы.`;
    this.log(line);
  }

  private findNearbyTree(x: number, y: number, r: number): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestD = r + 1;
    const cx = Math.round(x);
    const cy = Math.round(y);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const t = getTile(this.world, cx + dx, cy + dy);
        if (!t || t.obj !== 'tree' || t.cleared) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestD) {
          bestD = d;
          best = { x: t.x, y: t.y };
        }
      }
    }
    return best;
  }

  /** Плавное движение отвлечённого между шагами */
  private driftDistract(m: Companion, dt: number) {
    const d = m.distract;
    if (!d) return;
    if (d.kind === 'stuck' && d.steps >= 2) {
      // Топчется у дерева
      m.x += Math.sin(performance.now() / 280 + m.id) * 0.01;
      m.y += Math.cos(performance.now() / 310 + m.id) * 0.01;
      return;
    }
    if (d.kind === 'look' && d.steps < 3) return;
    const spd = (d.kind === 'wrong' ? 1.6 : 1.15) * (m.speedMul || 1);
    const dx = d.tx - m.x;
    const dy = d.ty - m.y;
    const len = Math.hypot(dx, dy) || 1;
    const step = Math.min(len, spd * dt);
    m.x += (dx / len) * step;
    m.y += (dy / len) * step;
  }

  private stepDistract(m: Companion) {
    const d = m.distract;
    if (!d) return;
    d.steps++;

    if (d.kind === 'look' && d.steps === 3) {
      // После паузы — уходит вбок
      d.kind = 'wander';
      const hx = this.heading.x || 1;
      const hy = this.heading.y || 0;
      const side = this.rng.chance(0.5) ? 1 : -1;
      d.tx = clamp(m.x - hx * 4 + hy * side * 4, 2, balance.mapSize - 3);
      d.ty = clamp(m.y - hy * 4 - hx * side * 4, 2, balance.mapSize - 3);
      this.log(`${m.name} так и не догнал отряд.`);
    }

    if (d.kind === 'stuck') {
      const tree = getTile(this.world, Math.round(d.tx), Math.round(d.ty));
      if (tree?.obj === 'tree' && !tree.cleared && dist(m.x, m.y, d.tx, d.ty) < 1.2) {
        m.x = d.tx * 0.3 + m.x * 0.7;
        m.y = d.ty * 0.3 + m.y * 0.7;
        if (d.steps === 4) this.log(`${m.name} вязнет в ветках. «Подождите!»`);
      } else if (d.steps >= 3) {
        // Не дошёл до дерева — всё равно «застрял» на месте
        d.tx = m.x;
        d.ty = m.y;
      }
    } else if (d.kind !== 'look') {
      // Подшагиваем к цели каждый ход Коли
      const dx = Math.sign(d.tx - m.x);
      const dy = Math.sign(d.ty - m.y);
      if (dx || dy) {
        m.x += dx * 0.85;
        m.y += dy * 0.85;
      }
      // Иногда меняет направление ещё раз
      if (d.steps === 5 && this.rng.chance(0.55)) {
        const side = this.rng.chance(0.5) ? 1 : -1;
        d.tx = clamp(m.x + side * this.rng.range(3, 5), 2, balance.mapSize - 3);
        d.ty = clamp(m.y + this.rng.range(-4, 4), 2, balance.mapSize - 3);
        this.log(`${m.name} снова свернул — уже не видать.`);
      }
    }

    const dKolya = dist(this.x, this.y, m.x, m.y);
    // Застрял — остаётся на месте; потеря, когда отряд ушёл
    if (d.kind === 'stuck') {
      if (d.steps >= 5 && dKolya > 3.2) this.finalizeLost(m);
      return;
    }
    // Ушёл в сторону / из виду → потеря на текущей клетке (без телепорта)
    if (dKolya > 5.8 || d.steps >= 12) this.finalizeLost(m);
  }

  private finalizeLost(m: Companion) {
    if (!this.party.some((p) => p.id === m.id)) return;
    const wasStuck = m.distract?.kind === 'stuck';
    delete m.distract;
    this.party = this.party.filter((p) => p.id !== m.id);
    // Остаётся где отстал / застрял — без скачка по карте
    m.rx = m.x;
    m.ry = m.y;
    const lx = Math.round(m.x);
    const ly = Math.round(m.y);
    m.lostArea = { x: lx, y: ly, r: wasStuck ? 2 + this.rng.range(0, 2) : 4 + this.rng.range(0, 3) };
    this.lost.push(m);
    this.stats.lossCount++;
    this.log(
      wasStuck
        ? `${m.name} так и остался в чаще. Подойдите и нажмите E (или верёвка).`
        : `${m.name} пропал из виду. Подойдите и нажмите E (или верёвка).`,
    );
  }

  private reuniteCompanion(m: Companion, byRope: boolean) {
    this.lost = this.lost.filter((l) => l.id !== m.id);
    this.party = this.party.filter((p) => p.id !== m.id);
    delete m.distract;
    m.coming = false;
    m.step = undefined;
    this.party.unshift(m);
    this.stats.reunions++;
    this.lossCooldownSteps = 18;
    this.forestSteps = 0;
    this.unlockAchievement('reunite');
    this.log(
      byRope ? `Вытащили ${m.name} верёвкой.` : `${m.name} снова с отрядом.`,
      true,
      'О! Живой!',
    );
  }

  recoverParty(forceNear = false, ropeReach = false): boolean {
    const reach = ropeReach && this.inv.rope ? 7.5 : forceNear ? 2.5 : 1.8;
    // Отвлечённый / застрявший ещё в «партии» — тоже только по E
    for (const m of this.party) {
      if (!m.distract) continue;
      if (dist(this.x, this.y, m.x, m.y) > reach) continue;
      delete m.distract;
      this.party = this.party.filter((p) => p.id !== m.id);
      this.party.unshift(m);
      this.lossCooldownSteps = 14;
      this.forestSteps = 0;
      this.unlockAchievement('reunite');
      this.log(`${m.name} снова с отрядом.`, true, 'О! Живой!');
      return true;
    }
    for (const m of [...this.lost]) {
      if (dist(this.x, this.y, m.x, m.y) <= reach) {
        this.reuniteCompanion(m, !!(ropeReach && this.inv.rope));
        return true;
      }
    }
    // Свободный зомби рядом — тоже можно взять по E (автоjoin отдельно)
    for (const z of [...this.zombies]) {
      if (dist(this.x, this.y, z.x, z.y) > 2.2) continue;
      this.joinZombie(z);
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
    this.unlockAchievement('call_echo');
    this.log('Коля: «Ааааа-уууууу!»', true, phrases.call);
    const r = balance.callRadius;
    let any = false;
    let blocked = false;
    for (const m of [...this.lost, ...this.zombies]) {
      if (dist(this.x, this.y, m.x, m.y) > r) continue;
      if (this.nextStepToKolya(m)) {
        m.coming = true;
        any = true;
      } else blocked = true;
    }
    // Зомби уже в партии тоже «слышат» — подтягиваются ближе (уже в follow)
    if (any) this.log('Кто-то отозвался и идёт на голос.');
    else if (blocked) this.log('Кто-то отозвался, но пройти к вам не может.');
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
      this.gpsRadius = 16 + this.rng.range(0, 12);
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

  /** Два перекуса за 2 секунды → отрыжка */
  afterSnack() {
    const now = performance.now();
    if (now - this.lastSnackAt < 2000) {
      this.needBurpSfx = true;
      this.anim = 'cough';
      this.animUntil = now + 500;
      this.log('Коля рыгнул.');
    }
    this.lastSnackAt = now;
  }

  eatOnMove(): boolean {
    if (this.inv.snickers) {
      this.inv.snickers--;
      this.energy = Math.min(balance.maxEnergy, this.energy + 245);
      this.stats.snacks++;
      this.anim = 'eat';
      this.animUntil = performance.now() + 400;
      this.log('Сникерс. +245 ккал.');
      this.afterSnack();
      if (!this.inv.snickers) {
        if (this.rage > 60) this.swear('Сникерсы кончились. Вот блин!');
        else this.log('Сникерсы кончились.');
      }
      return true;
    }
    if (this.inv.nuts) {
      this.inv.nuts--;
      this.energy = Math.min(balance.maxEnergy, this.energy + 600);
      this.stats.snacks++;
      this.anim = 'eat';
      this.animUntil = performance.now() + 400;
      this.log('Орехи. +600 ккал.');
      this.afterSnack();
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
    this.log('Коля: «Огонь есть. Уже лучше.»', true, 'Огонь есть. Уже лучше.');
    if (this.rng.chance(0.5)) {
      this.coughUntil = performance.now() + 2000;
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
    this.checkCommonAchievements();
    this.energy = Math.min(balance.maxEnergy, this.energy + balance.mushroomKcal);
    this.stamina = clamp(this.stamina + balance.mushroomStamina, 0, 100);

    const blockIndex = Math.floor((this.fungi - 1) / 10);
    while (this.fungusBadSlots.length <= blockIndex) this.fungusBadSlots.push(this.rng.int(1, 10));
    const posInBlock = ((this.fungi - 1) % 10) + 1;
    const bad = posInBlock === this.fungusBadSlots[blockIndex];

    if (bad) {
      this.stats.indigestion++;
      this.unlockAchievement('gas_crisis');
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
      this.effectUntil = Math.max(this.effectUntil, performance.now() + 8000);
      this.sanity = Math.max(0, this.sanity - 8);
      this.log('Странные видения: огромные бобры в тумане...');
      this.tickSanityBreak();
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
      if (this.sanityBroken) this.clearSanityBreak(true);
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
      this.stats.gnawPhotos++;
      this.unlockAchievement('gnaw_shot');
      this.checkCommonAchievements();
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
    this.unlockAchievement('finish_line');
    this.log(`Человек в Гарсингах: «${phrases.final}»`, true, phrases.final);
  }

  interact(): string | null {
    if (this.done) return null;
    if (this.kickBoar()) return 'boar';
    // Гриб рядом + зомби в группе → есть гриб, а не пинать зомби
    const mushNear = this.nearObj('mushroom', 2.5);
    const zombieInParty = this.party.some((p) => p.zombie);
    if (mushNear && zombieInParty) {
      this.eatMushroom();
      return mushNear.obj ? null : 'mushroom';
    }
    if (this.kickZombie()) return 'zombie';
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
    if (mushNear) {
      this.eatMushroom();
      return mushNear.obj ? null : 'mushroom';
    }
    return null;
  }

  beginCampEncounter() {
    if (this.bossHp == null) {
      this.path = [];
      this.running = false;
      this.campDone = false;
      this.log('Главарь: «Это моё место, давай, уходи отсюда!»');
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
      this.unlockAchievement('camp_champ');
      this.checkCommonAchievements();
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
    if (this.sanity > 0 && this.sanityBroken) this.clearSanityBreak(true);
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
