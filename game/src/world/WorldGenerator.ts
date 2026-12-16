import { RNG } from '../utils/rng';
import type { Tile, WorldData, WorldMeta, TreeSpecies } from './types';
import balance from '../../config/balance.json';

const N = balance.mapSize;

function idx(x: number, y: number) {
  return y * N + x;
}

function inBounds(x: number, y: number) {
  return x >= 0 && y >= 0 && x < N && y < N;
}

function canWalkNoAxe(t: Tile): boolean {
  // Генерация мира: плотины считаем проходимыми, реки — нет (обход)
  if (t.border) return false;
  if (t.obj === 'dam') return true;
  if (t.kind === 'water' && (t.deep || t.river)) return false;
  if (t.obj === 'log') return false;
  if (t.obj === 'tree' && !t.cleared) return false;
  return true;
}

function bfsReachable(tiles: Tile[], from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  const seen = new Uint8Array(N * N);
  const qx: number[] = [from.x];
  const qy: number[] = [from.y];
  seen[idx(from.x, from.y)] = 1;
  let head = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (head < qx.length) {
    const x = qx[head];
    const y = qy[head++];
    if (x === to.x && y === to.y) return true;
    for (const [dx, dy] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny)) continue;
      const i = idx(nx, ny);
      if (seen[i]) continue;
      if (!canWalkNoAxe(tiles[i])) continue;
      seen[i] = 1;
      qx.push(nx);
      qy.push(ny);
    }
  }
  return false;
}

function makeTile(x: number, y: number, density: number, rng: RNG): Tile {
  const v = rng.next();
  let obj: Tile['obj'] = null;
  let species: TreeSpecies | null = null;
  if (v < density) {
    obj = 'tree';
    const s = rng.next();
    species = s < 0.38 ? 'pine' : s < 0.62 ? 'spruce' : s < 0.88 ? 'birch' : 'oak';
  } else if (v < density + 0.07) {
    obj = 'bush';
  } else if (v < density + 0.1) {
    obj = 'fern';
  } else if (v < density + 0.115) {
    obj = 'mushroom';
  } else if (v < density + 0.122) {
    obj = 'rock';
  }
  return {
    x,
    y,
    kind: 'grass',
    obj,
    v,
    forest: density,
    seen: false,
    photo: false,
    foot: false,
    footAxis: null,
    deep: false,
    river: false,
    species,
    scale: 0.75 + rng.next() * 0.55,
    rot: rng.next() * Math.PI * 2,
    cleared: false,
    border: false,
  };
}

function box(tiles: Tile[], x1: number, y1: number, x2: number, y2: number, f: (t: Tile) => void) {
  for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) {
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) {
      if (inBounds(x, y)) f(tiles[idx(x, y)]);
    }
  }
}

/** width 2..4 — качество просеки */
function carveRoad(
  tiles: Tile[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width = 2,
) {
  const w = Math.max(2, Math.min(4, Math.floor(width)));
  const alongDominantX = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
  let x = x1;
  let y = y1;
  while (true) {
    for (let s = 0; s < w; s++) {
      const ox = alongDominantX ? 0 : s - Math.floor((w - 1) / 2);
      const oy = alongDominantX ? s - Math.floor((w - 1) / 2) : 0;
      const cx = x + ox;
      const cy = y + oy;
      if (!inBounds(cx, cy)) continue;
      const t = tiles[idx(cx, cy)];
      t.kind = 'road';
      t.obj = null;
      t.species = null;
      t.deep = false;
    }
    // Обочины
    for (let s = -1; s <= w; s++) {
      const ox = alongDominantX ? 0 : s - Math.floor((w - 1) / 2);
      const oy = alongDominantX ? s - Math.floor((w - 1) / 2) : 0;
      const sx = x + ox;
      const sy = y + oy;
      if (!inBounds(sx, sy)) continue;
      const side = tiles[idx(sx, sy)];
      if (side.kind === 'road') continue;
      if (side.obj === 'tree' || side.obj === 'bush' || side.obj === 'log') {
        side.obj = null;
        side.species = null;
        side.kind = 'grass';
      }
    }
    if (x === x2 && y === y2) break;
    if (x !== x2) x += Math.sign(x2 - x);
    else y += Math.sign(y2 - y);
  }
}

function clearArea(tiles: Tile[], x1: number, y1: number, x2: number, y2: number) {
  box(tiles, x1, y1, x2, y2, (t) => {
    t.obj = null;
    t.species = null;
    if (t.kind !== 'road' && t.kind !== 'water') t.kind = 'grass';
  });
}

function footpath(tiles: Tile[], x1: number, y1: number, x2: number, y2: number, width = 1) {
  let x = x1;
  let y = y1;
  const alongX = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
  while (true) {
    for (let w = 0; w < width; w++) {
      const ox = alongX ? 0 : w - Math.floor((width - 1) / 2);
      const oy = alongX ? w - Math.floor((width - 1) / 2) : 0;
      const cx = x + ox;
      const cy = y + oy;
      if (!inBounds(cx, cy)) continue;
      const t = tiles[idx(cx, cy)];
      if (t.kind === 'water' || t.obj === 'dam' || t.obj === 'friend' || t.obj === 'camp') continue;
      if (t.kind === 'road') continue;
      t.kind = t.kind === 'swamp' ? 'swamp' : 'grass';
      t.obj = null;
      t.species = null;
      t.foot = true;
      t.footAxis = alongX ? 'x' : 'y';
      t.deep = false;
    }
    if (x === x2 && y === y2) break;
    if (x !== x2) x += Math.sign(x2 - x);
    else y += Math.sign(y2 - y);
  }
}

function safeCorridor(tiles: Tile[], a: { x: number; y: number }, b: { x: number; y: number }) {
  let x = a.x;
  let y = a.y;
  while (true) {
    if (inBounds(x, y)) {
      const t = tiles[idx(x, y)];
      t.obj = null;
      t.deep = false;
      if (t.kind === 'water') t.kind = 'grass';
      else if (t.kind !== 'road') t.kind = 'grass';
    }
    if (x === b.x && y === b.y) break;
    if (x !== b.x) x += Math.sign(b.x - x);
    else y += Math.sign(b.y - y);
  }
}

function generateOnce(seed: number): WorldData {
  const rng = new RNG(seed);
  const tiles: Tile[] = [];

  // Quarter densities — natural variation
  const dens = [
    [0.42 + rng.range(-0.05, 0.08), 0.48 + rng.range(-0.06, 0.1)],
    [0.5 + rng.range(-0.08, 0.08), 0.44 + rng.range(-0.05, 0.1)],
  ];

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const qx = x < N / 2 ? 0 : 1;
      const qy = y < N / 2 ? 0 : 1;
      const base = dens[qy][qx];
      const wave = 0.08 * Math.sin(x * 0.09 + seed) * Math.cos(y * 0.07);
      tiles.push(makeTile(x, y, clamp01(base + wave), rng));
    }
  }

  const margin = Math.floor(N * 0.06);
  // Старт/финиш — разные углы карты, не всегда СЗ→ЮВ
  const cornerPads = [
    { x: rng.int(margin, margin + 18), y: rng.int(margin, margin + 24) },
    { x: rng.int(N - margin - 24, N - margin), y: rng.int(margin, margin + 24) },
    { x: rng.int(margin, margin + 18), y: rng.int(N - margin - 28, N - margin) },
    { x: rng.int(N - margin - 24, N - margin), y: rng.int(N - margin - 28, N - margin) },
  ];
  const startCorner = rng.int(0, 3);
  const opposite = (startCorner + 2) % 4;
  const sideA = (startCorner + 1) % 4;
  const sideB = (startCorner + 3) % 4;
  const goalCorner = rng.chance(0.7) ? opposite : rng.chance(0.5) ? sideA : sideB;
  const start = { ...cornerPads[startCorner] };
  const goal = {
    x: Math.max(margin, Math.min(N - margin - 1, cornerPads[goalCorner].x + rng.int(-2, 4))),
    y: Math.max(margin, Math.min(N - margin - 1, cornerPads[goalCorner].y + rng.int(-2, 4))),
  };

  const lerp = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);
  const jitter = (span: number) => rng.int(-span, span);
  const x1 = Math.max(margin, Math.min(N - margin - 1, lerp(start.x, goal.x, 0.22) + jitter(28)));
  const y1 = Math.max(margin, Math.min(N - margin - 1, lerp(start.y, goal.y, 0.2) + jitter(32)));
  const x2 = Math.max(margin, Math.min(N - margin - 1, lerp(start.x, goal.x, 0.48) + jitter(36)));
  const y2 = Math.max(margin, Math.min(N - margin - 1, lerp(start.y, goal.y, 0.45) + jitter(36)));
  const x3 = Math.max(margin, Math.min(N - margin - 1, lerp(start.x, goal.x, 0.74) + jitter(28)));
  const y3 = Math.max(margin, Math.min(N - margin - 1, lerp(start.y, goal.y, 0.72) + jitter(30)));
  const x0 = start.x;
  const y0 = start.y;

  const campSide = rng.chance(0.5) ? 1 : -1;
  const camp = {
    x: Math.max(margin + 4, Math.min(N - margin - 4, x2 + campSide * rng.int(8, 22))),
    y: Math.max(margin + 4, Math.min(N - margin - 4, y2 + rng.int(-18, -6) * (rng.chance(0.5) ? 1 : -1))),
  };
  const campExit = { x: Math.round((camp.x + x2) / 2), y: Math.round((camp.y + y2) / 2) };

  // Main road network — not a single diagonal
  const roads: [number, number, number, number][] = [
    [x0, y0, x1, y1],
    [x1, y1, x2, y2],
    [x2, y2, x3, y3],
    [x3, y3, goal.x, goal.y],
    [x1, y1, x1 + rng.int(10, 28), y1 - rng.int(12, 30)],
    [x2, y2, x2 - rng.int(16, 40), y2 + rng.int(10, 28)],
    [x3, y3, x3 + rng.int(8, 24), y3 - rng.int(14, 32)],
    [x2 - 20, y2 + 14, x2 + 24, y2 + 14],
    [x1 + 8, y1, x1 + 8, y1 + rng.int(20, 40)],
  ];

  // Dead-end spur
  const deadX = rng.int(Math.floor(N * 0.25), Math.floor(N * 0.7));
  const deadY = rng.int(Math.floor(N * 0.25), Math.floor(N * 0.7));
  roads.push([deadX, deadY, deadX + rng.int(-18, 18), deadY + rng.int(12, 28)]);

  // Fading road that becomes grass
  const fade = roads[rng.int(4, roads.length - 1)];
  // Главный ход — широкая просека, ответвления уже, тупики узкие
  const roadWidths = [4, 3, 3, 4, 2, 2, 2, 3, 2, 2];
  carveRoad(tiles, fade[0], fade[1], fade[2], fade[3], 2);
  roads.forEach(([a, b, c, d], i) => carveRoad(tiles, a, b, c, d, roadWidths[i] ?? 2));

  // Soften a fading segment back to grass with footpath
  box(tiles, fade[2] - 2, fade[3] - 2, fade[2] + 2, fade[3] + 2, (t) => {
    if (t.kind === 'road' && rng.chance(0.55)) {
      t.kind = 'grass';
      t.foot = true;
    }
  });

  // Прудики / озерца
  for (let i = 0; i < 22; i++) {
    const cx = rng.int(18, N - 18);
    const cy = rng.int(18, N - 18);
    const r = rng.int(2, 6);
    box(tiles, cx - r, cy - r, cx + r, cy + r, (t) => {
      if (t.kind === 'road') return;
      const d = Math.hypot(t.x - cx, t.y - cy);
      if (d <= r) {
        t.kind = 'water';
        t.obj = null;
        t.deep = d < r * 0.55;
        t.river = false;
      }
    });
  }

  // Речки / канавы (на карте) + бобровые плотины-переправы
  const rivers: [number, number, number, number][] = [
    [x1 + 4, y1 - 18, x2 - 6, y2 + 22],
    [x2 + 10, y2 - 30, x3 - 8, y3 + 18],
    [x3 + 4, y3 - 22, goal.x - 10, goal.y + 8],
    [rng.int(40, N - 60), rng.int(30, N - 80), rng.int(80, N - 30), rng.int(90, N - 20)],
  ];
  for (const [ax, ay, bx, by] of rivers) {
    carveRiver(tiles, ax, ay, bx, by, rng);
  }

  // Болота — кочки и другая трава
  for (let i = 0; i < 18; i++) {
    const cx = rng.int(20, N - 20);
    const cy = rng.int(20, N - 20);
    const r = rng.int(3, 7);
    box(tiles, cx - r, cy - r, cx + r, cy + r, (t) => {
      if (t.kind === 'road' || t.kind === 'water') return;
      const d = Math.hypot(t.x - cx, t.y - cy);
      if (d <= r && rng.chance(0.82)) {
        t.kind = 'swamp';
        t.obj = null;
        t.deep = false;
        t.v = Math.min(t.v, 0.35);
      }
    });
  }

  // Beaver pond near goal
  const px = goal.x - rng.int(10, 18);
  const py = goal.y - rng.int(6, 14);
  box(tiles, px - 6, py - 5, px + 6, py + 4, (t) => {
    if (t.kind === 'road') return;
    t.kind = 'water';
    t.obj = null;
    t.deep = Math.hypot(t.x - px, t.y - py) < 3.2;
    t.river = false;
  });
  placeDam(tiles, px - 4, py);
  placeDam(tiles, px + 3, py - 1);

  // Logs / windfall
  for (let i = 0; i < 36; i++) {
    const lx = rng.int(12, N - 12);
    const ly = rng.int(12, N - 12);
    const t = tiles[idx(lx, ly)];
    if ((t.kind === 'grass' || t.kind === 'swamp') && t.obj !== 'camp') {
      t.obj = 'log';
      t.species = null;
    }
  }

  // Бобровые погрызы — +30% и тяга к воде
  for (let i = 0; i < 130; i++) {
    const gx = rng.int(8, N - 8);
    const gy = rng.int(8, N - 8);
    const t = tiles[idx(gx, gy)];
    const nearGoal = Math.hypot(gx - goal.x, gy - goal.y);
    const nearWater = nearWaterScore(tiles, gx, gy);
    let chance = nearGoal < 50 ? 0.62 : nearGoal < 90 ? 0.34 : 0.16;
    chance *= 1.3; // +30%
    chance += nearWater * 0.28;
    if (
      (t.kind === 'grass' || t.kind === 'swamp') &&
      t.obj !== 'camp' &&
      t.obj !== 'friend' &&
      rng.chance(Math.min(0.92, chance))
    ) {
      t.obj = 'gnaw';
      t.species = 'birch';
      t.scale = 0.7 + rng.next() * 0.35;
    }
  }

  // Тропинки через лес (могут теряться взглядом ночью)
  footpath(tiles, x1, y1, x2 - 5, y2 + 8, 2);
  footpath(tiles, x2, y2, campExit.x, campExit.y, 2);
  footpath(tiles, x3 - 10, y3, goal.x - 6, goal.y - 4, 2);
  footpath(tiles, x1 + 8, y1 - 12, x2 + 10, y2 - 8, 1);
  footpath(tiles, x2 - 18, y2 + 6, x3 - 14, y3 + 4, 1);
  footpath(tiles, x2 + 4, y2 + 16, x3 + 8, y3 - 10, 1);
  // Случайные лесные тропки
  for (let i = 0; i < 8; i++) {
    const ax = rng.int(margin + 10, N - margin - 10);
    const ay = rng.int(margin + 10, N - margin - 10);
    const bx = Math.max(margin, Math.min(N - margin, ax + rng.int(-35, 35)));
    const by = Math.max(margin, Math.min(N - margin, ay + rng.int(-35, 35)));
    footpath(tiles, ax, ay, bx, by, 1);
  }

  // Camp pocket
  clearArea(tiles, camp.x - 3, camp.y - 3, camp.x + 3, camp.y + 2);
  clearArea(tiles, campExit.x - 1, campExit.y - 1, camp.x + 1, camp.y + 1);
  // Surround with trees to hide
  box(tiles, camp.x - 6, camp.y - 6, camp.x + 6, camp.y + 5, (t) => {
    const d = Math.hypot(t.x - camp.x, t.y - camp.y);
    if (d > 3.5 && d < 6.2 && t.kind === 'grass' && rng.chance(0.72)) {
      t.obj = 'tree';
      t.species = rng.pick(['pine', 'spruce', 'birch'] as TreeSpecies[]);
    }
  });
  // Ensure corridors first, then place landmarks so they are not wiped
  safeCorridor(tiles, start, { x: x1, y: y1 });
  safeCorridor(tiles, { x: x1, y: y1 }, { x: x2, y: y2 });
  safeCorridor(tiles, campExit, camp);
  safeCorridor(tiles, campExit, { x: x2, y: y2 });
  safeCorridor(tiles, { x: x2, y: y2 }, { x: x3, y: y3 });
  safeCorridor(tiles, { x: x3, y: y3 }, goal);

  // Clear start/goal pads
  clearArea(tiles, start.x - 2, start.y - 2, start.x + 2, start.y + 2);
  clearArea(tiles, goal.x - 2, goal.y - 2, goal.x + 2, goal.y + 2);

  tiles[idx(camp.x, camp.y)].obj = 'camp';
  tiles[idx(camp.x, camp.y)].kind = 'grass';
  tiles[idx(camp.x, camp.y)].deep = false;
  if (inBounds(camp.x - 1, camp.y)) {
    tiles[idx(camp.x - 1, camp.y)].obj = 'shelter';
    tiles[idx(camp.x - 1, camp.y)].kind = 'grass';
  }
  // Два остова под палатки (жерди)
  if (inBounds(camp.x - 2, camp.y + 1)) {
    tiles[idx(camp.x - 2, camp.y + 1)].obj = 'frame';
    tiles[idx(camp.x - 2, camp.y + 1)].kind = 'grass';
  }
  if (inBounds(camp.x + 2, camp.y + 1)) {
    tiles[idx(camp.x + 2, camp.y + 1)].obj = 'frame';
    tiles[idx(camp.x + 2, camp.y + 1)].kind = 'grass';
  }
  if (inBounds(camp.x + 1, camp.y + 1)) tiles[idx(camp.x + 1, camp.y + 1)].obj = 'stump';
  if (inBounds(camp.x - 1, camp.y + 1)) tiles[idx(camp.x - 1, camp.y + 1)].obj = 'stump';

  tiles[idx(goal.x, goal.y)].obj = 'friend';
  tiles[idx(goal.x, goal.y)].kind = 'grass';
  tiles[idx(goal.x, goal.y)].deep = false;

  // Берег у финиша — «за» целью относительно старта
  {
    const wx = Math.sign(goal.x - start.x) || 1;
    const wy = Math.sign(goal.y - start.y) || 1;
    const xA = goal.x + (wx > 0 ? -1 : -3);
    const xB = goal.x + (wx > 0 ? 2 : 1);
    const yA = goal.y + (wy > 0 ? 1 : -4);
    const yB = goal.y + (wy > 0 ? 4 : -1);
    box(tiles, xA, yA, xB, yB, (t) => {
      if (t.obj !== 'friend') {
        t.kind = 'water';
        t.deep = false;
        t.obj = null;
      }
    });
  }

  const meta: WorldMeta = { seed, start, goal, camp, campExit, size: N };
  const oriented = orientWorld({ tiles, meta }, rng);
  plantBorderWall(oriented.tiles, rng);
  return oriented;
}

/** Плотная стена леса по периметру — до горизонта, без обхода и рубки */
function plantBorderWall(tiles: Tile[], rng: RNG, depth = 6) {
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const d = Math.min(x, y, N - 1 - x, N - 1 - y);
      if (d >= depth) continue;
      const t = tiles[idx(x, y)];
      if (t.obj === 'friend' || t.obj === 'camp' || t.obj === 'shelter') continue;
      t.border = true;
      t.kind = 'grass';
      t.obj = 'tree';
      t.species = rng.pick(['pine', 'spruce', 'pine', 'oak'] as TreeSpecies[]);
      t.scale = 1.15 + rng.next() * 0.55 + (depth - d) * 0.06;
      t.cleared = false;
      t.foot = false;
      t.footAxis = null;
      t.deep = false;
      t.river = false;
      t.forest = 0.85;
      t.photo = false;
    }
  }
}

/** Зеркала/поворот квадратной карты — ещё больше разнообразия расклада */
function orientWorld(world: WorldData, rng: RNG): WorldData {
  const mode = rng.int(0, 7);
  if (mode === 0) return world;
  const flipX = !!(mode & 1);
  const flipY = !!(mode & 2);
  const swap = !!(mode & 4);
  const map = (x: number, y: number) => {
    let nx = flipX ? N - 1 - x : x;
    let ny = flipY ? N - 1 - y : y;
    if (swap) {
      const t = nx;
      nx = ny;
      ny = t;
    }
    return { x: nx, y: ny };
  };
  const next: Tile[] = new Array(N * N);
  for (const t of world.tiles) {
    const p = map(t.x, t.y);
    const copy: Tile = { ...t, x: p.x, y: p.y };
    if (copy.footAxis === 'x' && swap) copy.footAxis = 'y';
    else if (copy.footAxis === 'y' && swap) copy.footAxis = 'x';
    next[idx(p.x, p.y)] = copy;
  }
  const m = world.meta;
  const start = map(m.start.x, m.start.y);
  const goal = map(m.goal.x, m.goal.y);
  const camp = map(m.camp.x, m.camp.y);
  const campExit = map(m.campExit.x, m.campExit.y);
  return { tiles: next, meta: { ...m, start, goal, camp, campExit } };
}

function clamp01(v: number) {
  return Math.max(0.15, Math.min(0.72, v));
}

export function generateWorld(seed: number, maxAttempts = 40): WorldData {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const s = (seed + attempt * 9973) >>> 0;
    const world = generateOnce(s);
    const { start, goal, camp, campExit } = world.meta;
    const ok =
      bfsReachable(world.tiles, start, goal) &&
      bfsReachable(world.tiles, campExit, camp) &&
      bfsReachable(world.tiles, camp, campExit) &&
      bfsReachable(world.tiles, start, campExit);
    if (ok) {
      world.meta.seed = seed;
      return world;
    }
  }
  // Last resort — still return something playable
  return generateOnce(seed);
}

export function getTile(world: WorldData, x: number, y: number): Tile | null {
  if (!inBounds(x, y)) return null;
  return world.tiles[idx(x, y)];
}

/** Можно ли пролезть через дерево без топора (не везде — только тонкие/молодые) */
export function canSqueezeTree(t: Tile): boolean {
  if (t.border) return false;
  if (t.obj !== 'tree' || t.cleared) return false;
  if (t.species === 'oak') return false;
  return t.scale <= balance.squeezeTreeMaxScale;
}

export function travelPass(t: Tile, hasAxe = false, hasRope = false): boolean {
  if (t.border) return false;
  // Бобровая плотина — только с верёвкой
  if (t.obj === 'dam') return !!hasRope;
  // Реки непроходимы без плотины; глубокая вода тоже
  if (t.kind === 'water' && (t.river || t.deep)) return false;
  if (t.obj === 'log') return !!hasAxe;
  if (t.obj === 'tree' && !t.cleared) return !!hasAxe || canSqueezeTree(t);
  return true;
}

function placeDam(tiles: Tile[], x: number, y: number) {
  if (!inBounds(x, y)) return;
  const t = tiles[idx(x, y)];
  t.obj = 'dam';
  t.kind = 'water';
  t.deep = false;
  t.river = true;
  // К плотине — только натоптанная тропинка, не просека
  for (const [dx, dy] of [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-2, 0],
    [2, 0],
    [0, -2],
    [0, 2],
  ] as const) {
    if (!inBounds(x + dx, y + dy)) continue;
    const n = tiles[idx(x + dx, y + dy)];
    if (n.kind === 'road') {
      n.kind = 'grass';
      n.foot = true;
    } else if (n.kind === 'grass' || n.kind === 'swamp') {
      n.foot = true;
      if (n.obj === 'tree' || n.obj === 'bush') {
        n.obj = null;
        n.species = null;
      }
    }
  }
}

function nearWaterScore(tiles: Tile[], x: number, y: number): number {
  let best = 99;
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      if (!inBounds(x + dx, y + dy)) continue;
      const t = tiles[idx(x + dx, y + dy)];
      if (t.kind === 'water' || t.river) best = Math.min(best, Math.hypot(dx, dy));
    }
  }
  if (best >= 5) return 0;
  return 1 - best / 5;
}

function linePoints(x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  let x = x0;
  let y = y0;
  while (true) {
    pts.push({ x, y });
    if (x === x1 && y === y1) break;
    if (x !== x1) x += Math.sign(x1 - x);
    else y += Math.sign(y1 - y);
  }
  return pts;
}

function carveRiver(tiles: Tile[], x0: number, y0: number, x1: number, y1: number, rng: RNG) {
  const pts = linePoints(x0, y0, x1, y1);
  const damEvery = rng.int(18, 28);
  pts.forEach((p, i) => {
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= (oy === 0 ? 1 : 0); ox++) {
        const x = p.x + ox;
        const y = p.y + oy;
        if (!inBounds(x, y)) continue;
        const t = tiles[idx(x, y)];
        if (t.kind === 'road') continue;
        t.kind = 'water';
        t.river = true;
        t.deep = Math.abs(ox) + Math.abs(oy) === 0;
        if (t.obj !== 'dam') t.obj = null;
      }
    }
    if (i > 0 && i % damEvery === 0) placeDam(tiles, p.x, p.y);
  });
  if (pts.length > 6) {
    const mid = pts[Math.floor(pts.length / 2)];
    placeDam(tiles, mid.x, mid.y);
  }
}

export function axeObstacle(t: Tile | null): boolean {
  if (!t || t.border) return false;
  return t.obj === 'log' || t.obj === 'bush' || (t.obj === 'tree' && !t.cleared);
}
