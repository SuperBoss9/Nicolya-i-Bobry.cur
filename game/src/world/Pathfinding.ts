import type { Tile, WorldData } from './types';
import { getTile, travelPass } from './WorldGenerator';
import balance from '../../config/balance.json';

const N = balance.mapSize;
const dirs = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export interface PathOpts {
  hasAxe?: boolean;
  hasRope?: boolean;
  /** Клетки натянутой верёвки */
  ropePass?: (x: number, y: number) => boolean;
  /** Map planner: только просеки/дороги, без автопрохода по лесу */
  planner?: boolean;
  allowUnseenRoad?: boolean;
  /** Локальный клик по миру — можно идти по разведанной проходимой клетке */
  local?: boolean;
}

function passable(world: WorldData, x: number, y: number, opts: PathOpts): boolean {
  const t = getTile(world, x, y);
  if (!t) return false;
  if (opts.ropePass?.(x, y)) return true;
  if (opts.planner) {
    // На карте маршрут только по просекам (нанесённым дорогам)
    if (t.kind !== 'road') return false;
    if (t.seen && (t.obj === 'log' || (t.obj === 'dam' && !opts.hasRope))) return false;
    if (!t.seen && opts.allowUnseenRoad === false) return false;
    return true;
  }
  if (opts.local) {
    if (!t.seen && t.kind !== 'road') return false;
    return travelPass(t, !!opts.hasAxe, !!opts.hasRope);
  }
  return travelPass(t, !!opts.hasAxe, !!opts.hasRope);
}

export function findPath(
  world: WorldData,
  from: { x: number; y: number },
  to: { x: number; y: number },
  opts: PathOpts = {},
): { x: number; y: number }[] {
  if (from.x === to.x && from.y === to.y) return [];
  const startKey = from.y * N + from.x;
  const goalKey = to.y * N + to.x;
  const came = new Int32Array(N * N).fill(-1);
  const gScore = new Float32Array(N * N).fill(Infinity);
  gScore[startKey] = 0;
  const open: number[] = [startKey];
  const fScore = new Float32Array(N * N).fill(Infinity);
  fScore[startKey] = Math.hypot(to.x - from.x, to.y - from.y);

  while (open.length) {
    let bestI = 0;
    for (let i = 1; i < open.length; i++) if (fScore[open[i]] < fScore[open[bestI]]) bestI = i;
    const current = open[bestI];
    open[bestI] = open[open.length - 1];
    open.pop();
    if (current === goalKey) {
      const path: { x: number; y: number }[] = [];
      let c = current;
      while (c !== startKey) {
        path.push({ x: c % N, y: Math.floor(c / N) });
        c = came[c];
      }
      path.reverse();
      return path;
    }
    const cx = current % N;
    const cy = Math.floor(current / N);
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!passable(world, nx, ny, opts) && !(nx === to.x && ny === to.y)) continue;
      // Allow stepping onto goal even if friend tile
      const nk = ny * N + nx;
      const tent = gScore[current] + 1;
      if (tent < gScore[nk]) {
        came[nk] = current;
        gScore[nk] = tent;
        fScore[nk] = tent + Math.hypot(to.x - nx, to.y - ny);
        if (!open.includes(nk)) open.push(nk);
      }
    }
  }
  return [];
}

export function terrainCost(t: Tile): number {
  if (t.kind === 'road') return balance.kcalPerCell.road;
  if (t.kind === 'water') return balance.kcalPerCell.water;
  if (t.kind === 'swamp') return balance.kcalPerCell.swamp;
  if (t.foot) return balance.kcalPerCell.foot;
  return balance.kcalPerCell.grass;
}
