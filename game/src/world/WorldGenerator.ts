import { RNG } from '../utils/rng';
import { trailDirections, type Tile, type WorldData, type WorldMeta, type TreeSpecies } from './types';
import balance from '../../config/balance.json';

type Point = { x: number; y: number };
type Layout = WorldMeta['layout'];
const N = balance.mapSize;
const BORDER = 6;

const layouts: Record<Layout, [number, number][]> = {
  ridge: [[0.10, 0.77], [0.26, 0.63], [0.42, 0.39], [0.62, 0.29], [0.86, 0.20]],
  horseshoe: [[0.15, 0.72], [0.16, 0.44], [0.30, 0.23], [0.53, 0.20], [0.73, 0.33], [0.80, 0.65]],
  crossroads: [[0.11, 0.67], [0.27, 0.58], [0.48, 0.55], [0.62, 0.40], [0.84, 0.44]],
  meander: [[0.13, 0.22], [0.30, 0.27], [0.42, 0.53], [0.58, 0.63], [0.72, 0.51], [0.87, 0.73]],
};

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

/** Частые точки сплайна дают плавный изгиб без поворотов под прямым углом. */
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

function road(tiles: Tile[], points: Point[], width: number) {
  paintBand(tiles, points, width + 0.8, (t, d) => {
    if (d <= width) dry(t, 'road');
    else if (t.obj === 'tree' || t.obj === 'bush') clearProp(t);
  });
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

function generateOnce(seed: number): WorldData {
  const rng = new RNG(seed);
  const layout = rng.pick(Object.keys(layouts) as Layout[]);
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
  const anchors = layouts[layout].map(([x, y]) =>
    point((x + rng.range(-0.025, 0.025)) * N, (y + rng.range(-0.035, 0.035)) * N));
  if (rng.chance(0.5)) anchors.reverse();
  const start = anchors[0];
  const goal = anchors[anchors.length - 1];
  const junction = anchors[Math.floor(anchors.length / 2)];
  const main = curve(anchors);
  road(tiles, main, 1.85);

  // Отводы привязаны к основному ходу. Часть замыкается петлёй, часть сходит в тропку.
  const branches: { root: Point; bend: Point; end: Point }[] = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const side = i % 2 === 0 ? 1 : -1;
    const root = point(a.x + dx * 0.38, a.y + dy * 0.38);
    const bend = offset(root, -side * dy / length * rng.range(22, 38), side * dx / length * rng.range(22, 38));
    const end = offset(bend, dx * 0.48 + rng.range(-10, 10), dy * 0.48 + rng.range(-10, 10));
    road(tiles, curve([root, bend, end]), i === 0 ? 1.4 : 1.12);
    branches.push({ root, bend, end });
    if ((layout === 'crossroads' && i === 1) || (layout === 'horseshoe' && i === 0)) {
      road(tiles, curve([end, offset(b, -side * dy * 0.25, side * dx * 0.25), b]), 1.3);
    }
  }
  if (layout === 'crossroads') {
    road(tiles, curve([offset(junction, -20, -81), offset(junction, 8, -43), junction,
      offset(junction, 15, 42), offset(junction, -7, 76)]), 1.4);
  }

  const campBranch = branches[Math.floor(branches.length / 2)];
  const campExit = campBranch.end;
  const camp = offset(campExit, rng.range(12, 21), rng.range(-26, -17));
  const pond = offset(goal, goal.x > anchors[anchors.length - 2].x ? 14 : -14, 11);

  // Вода и мокрые низины группируются вокруг нескольких водосборов.
  const wetlands: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const a = point(rng.range(0.16, 0.84) * N, rng.range(0.14, 0.40) * N);
    const b = offset(a, rng.range(-62, 62), rng.range(59, 115));
    const middle = offset({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, rng.range(16, 28), rng.range(-12, 12));
    const river = curve([a, middle, offset(middle, rng.range(-39, -21), rng.range(12, 26)), b]);
    // Шире русло — иначе реку перекрывает вид болот и кажется «зелёной тропой»
    paintBand(tiles, river, 2.05 + i * 0.22, (t, d) => {
      if (t.kind !== 'road') bodyOfWater(t, t.deep || d < 1.05, true);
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
      // Не маскировать реку болотной «оливковой» лентой вдоль русла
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
  // Встроенные в поток плотины перекрывают всю ширину русла до сухого берега.
  for (const p of wetlands) {
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const crossing: Tile[] = [];
      for (let d = -4; d <= 4; d++) {
        const t = tiles[idx(p.x + d * dx, p.y + d * dy)];
        if (t.river) crossing.push(t);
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

  for (const [i, branch] of branches.entries()) {
    const next = branches[(i + 1) % branches.length];
    footpath(tiles, [branch.end, offset(branch.end, rng.range(-21, 21), rng.range(12, 27)), next.bend]);
    footpath(tiles, [branch.root, offset(branch.root, rng.range(-23, 23), rng.range(-26, -12)),
      offset(branch.bend, rng.range(-15, 15), rng.range(-14, 14))]);
  }
  // Свободный вход в лагерь по узкой тропинке.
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
    box(tiles, p.x - 2, p.y - 2, p.x + 2, p.y + 2, (t) => dry(t, t.kind === 'road' ? 'road' : 'grass'));
  }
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
    if (reachable(world, start, [goal, camp, campExit])) {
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
