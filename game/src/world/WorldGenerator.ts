import { RNG } from '../utils/rng';
import { trailDirections, type Tile, type WorldData, type WorldMeta, type TreeSpecies } from './types';
import balance from '../../config/balance.json';

type Point = { x: number; y: number };
type Layout = WorldMeta['layout'];
const N = balance.mapSize;
const BORDER = 6;
const LAYOUTS: Layout[] = ['ridge', 'horseshoe', 'crossroads', 'meander'];

const idx = (x: number, y: number) => y * N + x;
const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;
const interior = (v: number) => Math.round(Math.max(BORDER + 3, Math.min(N - BORDER - 4, v)));

function box(tiles: Tile[], x1: number, y1: number, x2: number, y2: number, paint: (tile: Tile) => void) {
  for (let y = Math.max(0, Math.floor(y1)); y <= Math.min(N - 1, Math.ceil(y2)); y++) {
    for (let x = Math.max(0, Math.floor(x1)); x <= Math.min(N - 1, Math.ceil(x2)); x++) {
      paint(tiles[idx(x, y)]);
    }
  }
}

function clearProp(t: Tile) {
  t.obj = null;
  t.species = null;
}

function dry(t: Tile, kind: 'grass' | 'road') {
  clearProp(t);
  t.kind = kind;
  t.deep = false;
  t.river = false;
}

function makeTile(x: number, y: number, density: number, rng: RNG): Tile {
  const v = rng.next();
  let obj: Tile['obj'] = null;
  let species: TreeSpecies | null = null;
  if (v < density) {
    obj = 'tree';
    const s = rng.next();
    species = s < 0.38 ? 'pine' : s < 0.62 ? 'spruce' : s < 0.88 ? 'birch' : 'oak';
  } else if (v < density + 0.07) obj = 'bush';
  else if (v < density + 0.10) obj = 'fern';
  else if (v < density + 0.115) obj = 'mushroom';
  else if (v < density + 0.122) obj = 'rock';
  return {
    x, y, kind: 'grass', obj, v, forest: density, species,
    seen: false, photo: false, foot: false, trailLinks: 0, deep: false, river: false,
    scale: rng.range(0.75, 1.30), rot: rng.range(0, Math.PI * 2), cleared: false, border: false,
  };
}

/** Частые точки сплайна — для ручьёв и узких троп. */
function curve(points: Point[]): Point[] {
  const result: Point[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[i];
    const c = points[i + 1];
    const d = points[Math.min(i + 2, points.length - 1)];
    const steps = Math.max(1, Math.ceil(Math.hypot(c.x - b.x, c.y - b.y) * 4));
    const cubic = (p: number, q: number, r: number, s: number, t: number) =>
      q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) - p + s)));
    for (let j = 0; j < steps; j++) {
      const t = j / steps;
      result.push({ x: cubic(a.x, b.x, c.x, d.x, t), y: cubic(a.y, b.y, c.y, d.y, t) });
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

function paintBand(tiles: Tile[], points: Point[], radius: number, paint: (t: Tile, distance: number) => void) {
  for (const p of points) {
    box(tiles, p.x - radius, p.y - radius, p.x + radius, p.y + radius, (t) => {
      const d = Math.hypot(t.x - p.x, t.y - p.y);
      if (d <= radius) paint(t, d);
    });
  }
}

/** Превращает сплайн в цепочку клеток, связанных сторонами. */
function gridLine(points: Point[]): Point[] {
  const first = points[0];
  const cells = [{ x: Math.round(first.x), y: Math.round(first.y) }];
  for (const p of points) {
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    const last = cells[cells.length - 1];
    if (last.x === x && last.y === y) continue;
    if (last.x !== x && last.y !== y) {
      cells.push(Math.abs(p.x - last.x) >= Math.abs(p.y - last.y) ? { x, y: last.y } : { x: last.x, y });
    }
    cells.push({ x, y });
  }
  return cells;
}

function footpath(tiles: Tile[], points: Point[], keepDry = false) {
  let previous: Tile | undefined;
  for (const p of gridLine(curve(points))) {
    const t = inBounds(p.x, p.y) ? tiles[idx(p.x, p.y)] : undefined;
    if (!t || t.border || (t.kind === 'water' && !keepDry)) {
      previous = undefined;
      continue;
    }
    if (t.kind !== 'road') {
      if (keepDry) dry(t, 'grass');
      else clearProp(t);
      t.foot = true;
    }
    if (previous) {
      const direction = trailDirections.find(([dx, dy]) => t.x - previous!.x === dx && t.y - previous!.y === dy);
      if (direction) {
        previous.trailLinks |= direction[2];
        t.trailLinks |= direction[3];
      }
    }
    previous = t;
  }
}

function bodyOfWater(t: Tile, deep: boolean, river: boolean) {
  clearProp(t);
  t.kind = 'water';
  t.river = river;
  t.deep = deep;
}

function blockedForRoad(t: Tile): boolean {
  return t.border || t.kind === 'water';
}

function wetCost(t: Tile): number {
  if (t.border || t.kind === 'water') return 8;
  if (t.kind === 'swamp') return 3;
  return 0;
}

function paintRoadCell(tiles: Tile[], x: number, y: number) {
  if (!inBounds(x, y)) return;
  const t = tiles[idx(x, y)];
  if (blockedForRoad(t)) return;
  dry(t, 'road');
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    const n = inBounds(x + dx, y + dy) ? tiles[idx(x + dx, y + dy)] : null;
    if (n && n.kind !== 'road' && n.kind !== 'water' && (n.obj === 'tree' || n.obj === 'bush')) clearProp(n);
  }
}

function paintRoadWidth(
  tiles: Tile[],
  x: number,
  y: number,
  width: number,
  axis: 'ns' | 'ew' | 'diag',
  side = 1,
) {
  if (axis === 'diag') {
    paintRoadCell(tiles, x, y);
    paintRoadCell(tiles, x + 1, y);
    paintRoadCell(tiles, x, y + 1);
    return;
  }
  const offsets = width <= 1 ? [0] : width === 2 ? [0, side] : [-1, 0, 1];
  for (const d of offsets) {
    if (axis === 'ns') paintRoadCell(tiles, x + d, y);
    else paintRoadCell(tiles, x, y + d);
  }
}

type WidthPlan = { base: number; side: number; pinches: { from: number; to: number; w: number }[] };

function makeWidthPlan(rng: RNG): WidthPlan {
  const base = rng.chance(0.34) ? 2 : 3;
  const pinches: WidthPlan['pinches'] = [];
  if (rng.chance(0.62)) {
    const n = rng.int(1, 3);
    for (let i = 0; i < n; i++) {
      const from = rng.int(BORDER + 16, N - BORDER - 40);
      pinches.push({ from, to: from + rng.int(10, 26), w: rng.chance(0.4) ? 1 : 2 });
    }
  }
  return { base, side: rng.chance(0.5) ? 1 : -1, pinches };
}

function widthAt(plan: WidthPlan, along: number): number {
  let w = plan.base;
  for (const p of plan.pinches) {
    if (along >= p.from && along <= p.to) w = Math.min(w, p.w);
  }
  return w;
}

/** Сдвиг линии из-за реки/болота: ближайшая сухая полоса. */
function justifyAxis(tiles: Tile[], nominal: number, along: number, axis: 'ns' | 'ew', maxShift: number): number {
  let best = nominal;
  let bestScore = Infinity;
  for (let d = -maxShift; d <= maxShift; d++) {
    const x = axis === 'ns' ? nominal + d : along;
    const y = axis === 'ew' ? nominal + d : along;
    if (!inBounds(x, y)) continue;
    const score = wetCost(tiles[idx(x, y)]) * 10 + Math.abs(d);
    if (score < bestScore) {
      bestScore = score;
      best = axis === 'ns' ? x : y;
    }
  }
  return best;
}

/** Короткий плавный изгиб просеки: только на части линий и только на отрезке. */
function lineBend(rng: RNG): { amp: number; freq: number; phase: number; from: number; to: number } | null {
  if (!rng.chance(0.5)) return null;
  const len = rng.int(34, 86);
  const from = rng.int(BORDER + 14, Math.max(BORDER + 15, N - BORDER - 18 - len));
  return {
    amp: rng.range(1.5, 3.4),
    freq: rng.range(0.038, 0.072),
    phase: rng.range(0, Math.PI * 2),
    from,
    to: from + len,
  };
}

function bendOffset(bend: ReturnType<typeof lineBend>, along: number): number {
  if (!bend || along < bend.from || along > bend.to) return 0;
  const t = (along - bend.from) / Math.max(1, bend.to - bend.from);
  const env = Math.sin(Math.PI * t);
  return Math.round(Math.sin(along * bend.freq + bend.phase) * bend.amp * env);
}

function connectOrtho(tiles: Tile[], a: Point, b: Point, width: number, axis: 'ns' | 'ew', side = 1) {
  let x = a.x;
  let y = a.y;
  paintRoadWidth(tiles, x, y, width, axis, side);
  while (x !== b.x || y !== b.y) {
    if (axis === 'ns') {
      if (x !== b.x) x += Math.sign(b.x - x);
      else y += Math.sign(b.y - y);
    } else if (y !== b.y) y += Math.sign(b.y - y);
    else x += Math.sign(b.x - x);
    paintRoadWidth(tiles, x, y, width, axis, side);
  }
}

function gridPositions(rng: RNG, spacing: number): number[] {
  const start = BORDER + 10 + rng.int(0, Math.max(1, spacing - 8));
  const lines: number[] = [];
  for (let v = start; v <= N - BORDER - 10; v += spacing) {
    lines.push(interior(v + rng.int(-1, 1)));
  }
  return lines;
}

function nearestRoad(tiles: Tile[], from: Point): Point {
  let best: Point | null = null;
  let bestD = Infinity;
  for (let r = 0; r < 40; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = from.x + dx;
        const y = from.y + dy;
        if (!inBounds(x, y)) continue;
        const t = tiles[idx(x, y)];
        if (t.kind !== 'road') continue;
        const d = Math.hypot(dx, dy);
        if (d < bestD) {
          bestD = d;
          best = { x, y };
        }
      }
    }
    if (best) return best;
  }
  return from;
}

function canLayWindfall(t: Tile | undefined): t is Tile {
  if (!t || t.border) return false;
  if (t.kind === 'water' || t.river) return false;
  if (t.obj === 'camp' || t.obj === 'friend' || t.obj === 'dam' || t.obj === 'shelter') return false;
  return true;
}

function layFallenSpruce(t: Tile, rng: RNG, rot: number) {
  t.obj = 'log';
  t.species = 'spruce';
  t.scale = rng.range(0.95, 1.25);
  t.rot = rot + rng.range(-0.18, 0.18);
  t.cleared = false;
  t.foot = false;
  t.trailLinks = 0;
}

function roadSpan(tiles: Tile[], x: number, y: number, dx: number, dy: number, cap = 14) {
  let n = 0;
  while (n < cap && inBounds(x + dx, y + dy) && tiles[idx(x + dx, y + dy)].kind === 'road') {
    n++;
    x += dx;
    y += dy;
  }
  return n;
}

/** Ствол лежит поперёк ближайшей просеки: вдоль X на север–юг, вдоль Z на запад–восток. */
export function fallenSpruceAcrossRot(tiles: Tile[], x: number, y: number): number {
  let rx = x;
  let ry = y;
  let best = tiles[idx(x, y)]?.kind === 'road' ? 0 : 99;
  if (best !== 0) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        if (!inBounds(x + dx, y + dy) || tiles[idx(x + dx, y + dy)].kind !== 'road') continue;
        const d = Math.hypot(dx, dy);
        if (d < best) {
          best = d;
          rx = x + dx;
          ry = y + dy;
        }
      }
    }
  }
  if (best === 99) return 0;

  const vert = 1 + roadSpan(tiles, rx, ry, 0, -1) + roadSpan(tiles, rx, ry, 0, 1);
  const horz = 1 + roadSpan(tiles, rx, ry, -1, 0) + roadSpan(tiles, rx, ry, 1, 0);
  const diag = 1 + roadSpan(tiles, rx, ry, 1, 1, 8) + roadSpan(tiles, rx, ry, -1, -1, 8);
  const anti = 1 + roadSpan(tiles, rx, ry, 1, -1, 8) + roadSpan(tiles, rx, ry, -1, 1, 8);

  if (vert >= horz + 2 && vert >= diag && vert >= anti) return 0;
  if (horz >= vert + 2 && horz >= diag && horz >= anti) return Math.PI / 2;
  if (diag >= anti + 1 && diag >= 3 && diag >= vert && diag >= horz) return Math.PI / 4;
  if (anti >= 3 && anti >= vert && anti >= horz) return -Math.PI / 4;
  return vert >= horz ? 0 : Math.PI / 2;
}

function alignFallenSpruces(tiles: Tile[], rng: RNG) {
  for (const t of tiles) {
    if (!t || t.border || t.obj !== 'log' || t.species !== 'spruce') continue;
    t.rot = fallenSpruceAcrossRot(tiles, t.x, t.y) + rng.range(-0.16, 0.16);
  }
}

function placeRoadBlockades(tiles: Tile[], rng: RNG, keepClear: Point[]) {
  const placed: Point[] = [];
  const farEnough = (p: Point) =>
    keepClear.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 10) &&
    placed.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 18);

  const roadRun = (x: number, y: number, dx: number, dy: number) => {
    let n = 0;
    while (inBounds(x + dx, y + dy) && tiles[idx(x + dx, y + dy)].kind === 'road') {
      n++;
      x += dx;
      y += dy;
    }
    return n;
  };

  const roadBand = (x: number, y: number, axis: 'ns' | 'ew') => {
    let lo = 0;
    let hi = 0;
    if (axis === 'ns') {
      while (inBounds(x + lo - 1, y) && tiles[idx(x + lo - 1, y)].kind === 'road') lo--;
      while (inBounds(x + hi + 1, y) && tiles[idx(x + hi + 1, y)].kind === 'road') hi++;
    } else {
      while (inBounds(x, y + lo - 1) && tiles[idx(x, y + lo - 1)].kind === 'road') lo--;
      while (inBounds(x, y + hi + 1) && tiles[idx(x, y + hi + 1)].kind === 'road') hi++;
    }
    return { lo, hi };
  };

  const tryBarrier = (x: number, y: number, axis: 'ns' | 'ew') => {
    const t = tiles[idx(x, y)];
    if (t.kind !== 'road' || t.obj === 'log') return;
    if (!farEnough({ x, y })) return;

    const depth = rng.int(2, 3);
    const spill = rng.int(2, 3);
    const rot = axis === 'ns' ? 0 : Math.PI / 2;
    let laid = 0;
    for (let along = 0; along < depth; along++) {
      const cx0 = axis === 'ns' ? x : x + along;
      const cy0 = axis === 'ns' ? y + along : y;
      if (!inBounds(cx0, cy0) || tiles[idx(cx0, cy0)].kind !== 'road') continue;
      const probe = roadBand(cx0, cy0, axis);
      if (probe.hi - probe.lo > 4) return;
    }
    for (let along = 0; along < depth; along++) {
      const cx0 = axis === 'ns' ? x : x + along;
      const cy0 = axis === 'ns' ? y + along : y;
      if (!inBounds(cx0, cy0) || tiles[idx(cx0, cy0)].kind !== 'road') continue;
      const band = roadBand(cx0, cy0, axis);
      for (let side = band.lo - spill; side <= band.hi + spill; side++) {
        const cx = axis === 'ns' ? cx0 + side : cx0;
        const cy = axis === 'ns' ? cy0 : cy0 + side;
        if (!inBounds(cx, cy)) continue;
        const cell = tiles[idx(cx, cy)];
        if (!canLayWindfall(cell)) continue;
        layFallenSpruce(cell, rng, rot);
        laid++;
      }
    }
    if (laid < 4) return;
    placed.push({ x, y });
  };

  for (let y = BORDER + 8; y < N - BORDER - 8; y++) {
    for (let x = BORDER + 8; x < N - BORDER - 8; x++) {
      const t = tiles[idx(x, y)];
      if (t.kind !== 'road') continue;
      const vert = 1 + roadRun(x, y, 0, -1) + roadRun(x, y, 0, 1);
      const horz = 1 + roadRun(x, y, -1, 0) + roadRun(x, y, 1, 0);
      if (Math.min(vert, horz) > 4) continue;
      const axis: 'ns' | 'ew' | null = vert >= horz && vert >= 3 ? 'ns' : horz > vert && horz >= 3 ? 'ew' : null;
      if (axis && rng.chance(0.0045)) tryBarrier(x, y, axis);
    }
  }
}

function roadConnected(tiles: Tile[], from: Point, to: Point): boolean {
  const seen = new Uint8Array(N * N);
  const queue = [idx(from.x, from.y)];
  seen[queue[0]] = 1;
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    const t = tiles[key];
    if (t.x === to.x && t.y === to.y) return true;
    for (const [dx, dy] of trailDirections) {
      const nx = t.x + dx;
      const ny = t.y + dy;
      if (!inBounds(nx, ny)) continue;
      const n = tiles[idx(nx, ny)];
      if (n.kind !== 'road') continue;
      const next = idx(nx, ny);
      if (seen[next]) continue;
      seen[next] = 1;
      queue.push(next);
    }
  }
  return false;
}

function generateOnce(seed: number): WorldData {
  const rng = new RNG(seed);
  const layout = rng.pick(LAYOUTS);
  const tiles: Tile[] = [];
  const phase = rng.range(0, Math.PI * 2);
  const phaseY = rng.range(0, Math.PI * 2);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const wave = 0.12 * Math.sin(x * 0.057 + phase) * Math.cos(y * 0.045 + phaseY);
      const groves = 0.09 * Math.sin((x + y) * 0.13 + phaseY);
      tiles.push(makeTile(x, y, 0.51 + wave + groves, rng));
    }
  }

  const point = (x: number, y: number): Point => ({ x: interior(x), y: interior(y) });
  const offset = (p: Point, dx: number, dy: number) => point(p.x + dx, p.y + dy);

  // Сначала вода и низины — просеки потом подстраиваются под препятствия.
  const wetlands: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const a = point(rng.range(0.16, 0.84) * N, rng.range(0.14, 0.40) * N);
    const b = offset(a, rng.range(-62, 62), rng.range(59, 115));
    const middle = offset({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, rng.range(16, 28), rng.range(-12, 12));
    const river = curve([a, middle, offset(middle, rng.range(-39, -21), rng.range(12, 26)), b]);
    paintBand(tiles, river, 2.05 + i * 0.22, (t, d) => {
      bodyOfWater(t, t.deep || d < 1.05, true);
    });
    wetlands.push(middle, a, b);
  }
  for (let i = 0; i < 17; i++) {
    const center = i < wetlands.length ? offset(wetlands[i], rng.range(-14, 14), rng.range(-14, 14))
      : point(rng.range(0.12, 0.88) * N, rng.range(0.12, 0.88) * N);
    const rx = rng.range(5, 12);
    const ry = rng.range(3, 10);
    const angle = rng.range(0, Math.PI);
    const co = Math.cos(angle);
    const si = Math.sin(angle);
    const span = Math.max(rx, ry) * 1.2;
    box(tiles, center.x - span, center.y - span, center.x + span, center.y + span, (t) => {
      if (t.kind !== 'grass') return;
      let nearRiver = false;
      for (let dy = -2; dy <= 2 && !nearRiver; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const n = tiles[idx(t.x + dx, t.y + dy)];
          if (n?.river || n?.kind === 'water') {
            nearRiver = true;
            break;
          }
        }
      }
      if (nearRiver) return;
      const x = t.x - center.x;
      const y = t.y - center.y;
      const r = Math.hypot((x * co - y * si) / rx, (x * si + y * co) / ry);
      if (r < 1 + 0.14 * Math.sin(x * 0.78 + y * 0.93 + angle)) {
        clearProp(t);
        t.kind = 'swamp';
      }
    });
  }

  const spacing =
    layout === 'ridge' ? rng.int(46, 54)
      : layout === 'crossroads' ? rng.int(38, 44)
        : layout === 'horseshoe' ? rng.int(42, 50)
          : rng.int(40, 48);
  const xs = gridPositions(rng, spacing);
  const ys = gridPositions(rng, spacing + rng.int(-1, 1));

  const y0 = BORDER + 8;
  const y1 = N - BORDER - 9;
  const x0 = BORDER + 8;
  const x1 = N - BORDER - 9;

  for (const nominalX of xs) {
    let prev: Point | null = null;
    const dead = layout === 'horseshoe' && rng.chance(0.28);
    const stopY = dead ? rng.int(y0 + 40, y1 - 20) : y1;
    const bend = lineBend(rng);
    const widthPlan = makeWidthPlan(rng);
    for (let y = y0; y <= stopY; y++) {
      const bent = nominalX + bendOffset(bend, y);
      const x = justifyAxis(tiles, bent, y, 'ns', 5);
      const width = widthAt(widthPlan, y);
      if (tiles[idx(x, y)].kind === 'water') {
        let ford = 0;
        while (y + ford <= stopY && tiles[idx(justifyAxis(tiles, bent, y + ford, 'ns', 5), y + ford)].kind === 'water') {
          ford++;
        }
        if (ford > 0 && ford <= 4 && y + ford <= stopY) {
          for (let k = 0; k < ford; k++) {
            const fx = justifyAxis(tiles, bent, y + k, 'ns', 5);
            dry(tiles[idx(fx, y + k)], 'road');
            paintRoadWidth(tiles, fx, y + k, widthAt(widthPlan, y + k), 'ns', widthPlan.side);
            const cur = { x: fx, y: y + k };
            if (prev) connectOrtho(tiles, prev, cur, widthAt(widthPlan, y + k), 'ns', widthPlan.side);
            prev = cur;
          }
          y += ford - 1;
          continue;
        }
        prev = null;
        continue;
      }
      const cur = { x, y };
      if (prev) connectOrtho(tiles, prev, cur, width, 'ns', widthPlan.side);
      else paintRoadWidth(tiles, x, y, width, 'ns', widthPlan.side);
      prev = cur;
    }
  }

  for (const nominalY of ys) {
    let prev: Point | null = null;
    const dead = layout === 'meander' && rng.chance(0.22);
    const stopX = dead ? rng.int(x0 + 40, x1 - 20) : x1;
    const bend = lineBend(rng);
    const widthPlan = makeWidthPlan(rng);
    for (let x = x0; x <= stopX; x++) {
      const bent = nominalY + bendOffset(bend, x);
      const y = justifyAxis(tiles, bent, x, 'ew', 5);
      const width = widthAt(widthPlan, x);
      if (tiles[idx(x, y)].kind === 'water') {
        let ford = 0;
        while (x + ford <= stopX && tiles[idx(x + ford, justifyAxis(tiles, bent, x + ford, 'ew', 5))].kind === 'water') {
          ford++;
        }
        if (ford > 0 && ford <= 4 && x + ford <= stopX) {
          for (let k = 0; k < ford; k++) {
            const fy = justifyAxis(tiles, bent, x + k, 'ew', 5);
            dry(tiles[idx(x + k, fy)], 'road');
            paintRoadWidth(tiles, x + k, fy, widthAt(widthPlan, x + k), 'ew', widthPlan.side);
            const cur = { x: x + k, y: fy };
            if (prev) connectOrtho(tiles, prev, cur, widthAt(widthPlan, x + k), 'ew', widthPlan.side);
            prev = cur;
          }
          x += ford - 1;
          continue;
        }
        prev = null;
        continue;
      }
      const cur = { x, y };
      if (prev) connectOrtho(tiles, prev, cur, width, 'ew', widthPlan.side);
      else paintRoadWidth(tiles, x, y, width, 'ew', widthPlan.side);
      prev = cur;
    }
  }

  // Редкие диагонали под 45°.
  const diagCount = layout === 'meander' ? rng.int(1, 2) : rng.chance(0.55) ? 1 : 0;
  for (let d = 0; d < diagCount && xs.length > 1 && ys.length > 1; d++) {
    const i = rng.int(0, xs.length - 2);
    const j = rng.int(0, ys.length - 2);
    const flip = rng.chance(0.5);
    let x = xs[i];
    let y = ys[j];
    const xEnd = xs[i + 1];
    const yEnd = flip ? ys[j + 1] : ys[j];
    const yStart = flip ? ys[j] : ys[j + 1];
    y = yStart;
    const sx = Math.sign(xEnd - x) || 1;
    const sy = Math.sign(yEnd - y) || 1;
    while (x !== xEnd || y !== yEnd) {
      paintRoadWidth(tiles, x, y, 1, 'diag');
      // Лесенка по сторонам клеток — 45° читается, ходить можно WASD
      if (x !== xEnd) {
        x += sx;
        paintRoadWidth(tiles, x, y, 1, 'diag');
      }
      if (y !== yEnd) {
        y += sy;
        paintRoadWidth(tiles, x, y, 1, 'diag');
      }
    }
  }

  const startHint = point(rng.range(0.12, 0.28) * N, rng.range(0.12, 0.30) * N);
  const goalHint = point(rng.range(0.70, 0.88) * N, rng.range(0.68, 0.88) * N);
  const start = nearestRoad(tiles, startHint);
  const goal = nearestRoad(tiles, goalHint);
  if (!roadConnected(tiles, start, goal)) {
    connectOrtho(tiles, start, { x: goal.x, y: start.y }, 3, 'ew');
    connectOrtho(tiles, { x: goal.x, y: start.y }, goal, 3, 'ns');
  }
  const pond = offset(goal, rng.chance(0.5) ? 14 : -14, 11);

  for (let i = 0; i < 14; i++) {
    const p = i === 0 ? pond : offset(rng.pick(wetlands), rng.range(-25, 25), rng.range(-20, 20));
    const r = i === 0 ? 8 : rng.int(3, 6);
    box(tiles, p.x - r, p.y - r, p.x + r, p.y + r, (t) => {
      const d = Math.hypot(t.x - p.x, (t.y - p.y) * 1.18);
      if (d <= r && t.kind !== 'road' && !t.river) bodyOfWater(t, d < r * 0.6, false);
    });
  }
  const dam = tiles[idx(pond.x, pond.y + 3)];
  if (dam.kind === 'water') {
    dam.obj = 'dam';
    dam.deep = false;
  }
  for (const p of wetlands) {
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const crossing: Tile[] = [];
      for (let dist = -4; dist <= 4; dist++) {
        const t = inBounds(p.x + dist * dx, p.y + dist * dy) ? tiles[idx(p.x + dist * dx, p.y + dist * dy)] : null;
        if (t?.river) crossing.push(t);
      }
      if (crossing.length < 2 || crossing.length > 4) continue;
      const first = crossing[0];
      const last = crossing[crossing.length - 1];
      if (last.x - first.x + last.y - first.y !== crossing.length - 1) continue;
      for (const t of crossing) {
        t.obj = 'dam';
        t.deep = false;
      }
      break;
    }
  }

  const campExit = nearestRoad(tiles, point((start.x + goal.x) / 2 + rng.range(-30, 30), (start.y + goal.y) / 2));
  const camp = offset(campExit, rng.range(12, 21), rng.range(-26, -17));

  const junctions: Point[] = [];
  for (const x of xs) for (const y of ys) junctions.push(nearestRoad(tiles, { x, y }));
  for (let i = 0; i < junctions.length; i++) {
    const a = junctions[i];
    const b = junctions[(i + 3) % junctions.length];
    footpath(tiles, [a, offset(a, rng.range(-18, 18), rng.range(10, 24)), b]);
  }

  box(tiles, camp.x - 3, camp.y - 3, camp.x + 3, camp.y + 2, (t) => dry(t, t.kind === 'road' ? 'road' : 'grass'));
  footpath(tiles, [campExit, offset(campExit, (camp.x - campExit.x) * 0.72, -7), camp], true);
  box(tiles, camp.x - 6, camp.y - 6, camp.x + 6, camp.y + 5, (t) => {
    const d = Math.hypot(t.x - camp.x, t.y - camp.y);
    if (d > 3.5 && d < 6.2 && t.kind === 'grass' && !t.foot && rng.chance(0.72)) {
      t.obj = 'tree';
      t.species = rng.pick<TreeSpecies>(['pine', 'spruce', 'birch']);
    }
  });

  for (let i = 0; i < 210; i++) {
    const center = i < 90 ? pond : rng.pick(wetlands);
    const p = offset(center, rng.range(-41, 41), rng.range(-41, 41));
    const t = tiles[idx(p.x, p.y)];
    if (t.kind !== 'grass' || t.foot || t.obj === 'gnaw') continue;
    t.obj = i % 5 === 0 ? 'log' : 'gnaw';
    t.species = t.obj === 'gnaw' ? 'birch' : null;
  }
  for (const p of [start, goal]) {
    box(tiles, p.x - 2, p.y - 2, p.x + 2, p.y + 2, (t) => {
      if (t.kind === 'water') return;
      dry(t, t.kind === 'road' ? 'road' : 'grass');
    });
    tiles[idx(p.x, p.y)].kind = 'road';
    tiles[idx(p.x, p.y)].obj = null;
  }

  placeRoadBlockades(tiles, rng, [start, goal, camp, campExit]);

  const landmark = (dx: number, dy: number, obj: Tile['obj']) => {
    const t = tiles[idx(camp.x + dx, camp.y + dy)];
    t.obj = obj;
  };
  landmark(0, 0, 'camp');
  landmark(-1, 0, 'shelter');
  landmark(-2, 1, 'frame');
  landmark(2, 1, 'frame');
  landmark(-1, 1, 'stump');
  landmark(1, 1, 'stump');
  tiles[idx(goal.x, goal.y)].obj = 'friend';

  const flipX = rng.chance(0.5);
  const flipY = rng.chance(0.5);
  const swap = rng.chance(0.5);
  const orient = (x: number, y: number): Point => {
    const a = flipX ? N - 1 - x : x;
    const b = flipY ? N - 1 - y : y;
    return swap ? { x: b, y: a } : { x: a, y: b };
  };
  const oriented: Tile[] = new Array(tiles.length);
  for (const t of tiles) {
    const p = orient(t.x, t.y);
    let links = 0;
    for (const [dx, dy, bit] of trailDirections) {
      if (!(t.trailLinks & bit)) continue;
      const next = orient(t.x + dx, t.y + dy);
      links |= trailDirections.find(([a, b]) => next.x - p.x === a && next.y - p.y === b)![2];
    }
    Object.assign(t, p, { trailLinks: links });
    if (swap && t.obj === 'log' && t.species === 'spruce') t.rot += Math.PI / 2;
    oriented[idx(p.x, p.y)] = t;
    if (Math.min(p.x, p.y, N - 1 - p.x, N - 1 - p.y) < BORDER) {
      dry(t, 'grass');
      t.border = true;
      t.obj = 'tree';
      t.species = rng.pick<TreeSpecies>(['pine', 'spruce', 'pine', 'oak']);
      t.scale = rng.range(1.3, 1.8);
      t.forest = 0.85;
      t.foot = false;
      t.trailLinks = 0;
    }
  }
  for (const t of oriented) {
    if (!t?.trailLinks) continue;
    for (const [dx, dy, bit, opposite] of trailDirections) {
      if (!(t.trailLinks & bit)) continue;
      const n = inBounds(t.x + dx, t.y + dy) ? oriented[idx(t.x + dx, t.y + dy)] : null;
      if (!n || n.border || !(n.trailLinks & opposite)) t.trailLinks &= ~bit;
    }
  }
  alignFallenSpruces(oriented, rng);
  const mapPoint = (p: Point) => orient(p.x, p.y);
  return { tiles: oriented, meta: {
    seed, layout, size: N, start: mapPoint(start), goal: mapPoint(goal), camp: mapPoint(camp), campExit: mapPoint(campExit),
  } };
}

function reachable(world: WorldData, from: Point, targets: Point[]): boolean {
  const seen = new Uint8Array(N * N);
  const pending = new Set(targets.map((t) => idx(t.x, t.y)));
  const queue = [idx(from.x, from.y)];
  seen[queue[0]] = 1;
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    pending.delete(key);
    if (!pending.size) return true;
    const t = world.tiles[key];
    for (const [dx, dy] of trailDirections) {
      const n = getTile(world, t.x + dx, t.y + dy);
      if (!n || !travelPass(n)) continue;
      const next = idx(n.x, n.y);
      if (seen[next]) continue;
      seen[next] = 1;
      queue.push(next);
    }
  }
  return false;
}

export function generateWorld(seed: number, maxAttempts = 40): WorldData {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const world = generateOnce((seed + attempt * 9973) >>> 0);
    const { start, goal, camp, campExit } = world.meta;
    if (reachable(world, start, [goal, camp, campExit]) && roadConnected(world.tiles, start, goal)) {
      world.meta.seed = seed;
      return world;
    }
  }
  return generateOnce(seed);
}

export function getTile(world: WorldData, x: number, y: number): Tile | null {
  return inBounds(x, y) ? world.tiles[idx(x, y)] : null;
}

export function canSqueezeTree(t: Tile): boolean {
  return !t.border && t.obj === 'tree' && !t.cleared && t.species !== 'oak' && t.scale <= balance.squeezeTreeMaxScale;
}

export function travelPass(t: Tile, hasAxe = false, hasRope = false): boolean {
  if (t.border) return false;
  if (t.obj === 'dam') return hasRope;
  if (t.kind === 'water' && (t.river || t.deep)) return false;
  if (t.obj === 'log') return hasAxe;
  if (t.obj === 'tree' && !t.cleared) return hasAxe || canSqueezeTree(t);
  return true;
}

export function axeObstacle(t: Tile | null): boolean {
  return !!t && !t.border && (t.obj === 'log' || t.obj === 'bush' || t.obj === 'fern' || (t.obj === 'tree' && !t.cleared));
}
