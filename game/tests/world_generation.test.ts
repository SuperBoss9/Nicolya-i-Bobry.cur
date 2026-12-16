import { describe, it, expect } from 'vitest';
import { generateWorld, getTile, travelPass } from '../src/world/WorldGenerator';
import { trailDirections } from '../src/world/types';
import { findPath } from '../src/world/Pathfinding';
import balance from '../config/balance.json';

function reachable(
  tiles: ReturnType<typeof generateWorld>['tiles'],
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const N = balance.mapSize;
  const seen = new Uint8Array(N * N);
  const q = [from.x, from.y];
  seen[from.y * N + from.x] = 1;
  let h = 0;
  while (h < q.length) {
    const x = q[h++];
    const y = q[h++];
    if (x === to.x && y === to.y) return true;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
      const i = ny * N + nx;
      if (seen[i]) continue;
      if (!travelPass(tiles[i], false)) continue;
      seen[i] = 1;
      q.push(nx, ny);
    }
  }
  return false;
}

describe('world generation', () => {
  it('produces different layouts for different seeds', () => {
    const a = generateWorld(1);
    const b = generateWorld(2);
    expect(a.meta.start).not.toEqual(b.meta.start);
    expect(a.meta.goal).not.toEqual(b.meta.goal);
  });

  it('keeps start→goal and camp entry/exit walkable without axe for 30 seeds', () => {
    let ok = 0;
    const layouts = new Set<string>();
    for (let seed = 1000; seed < 1030; seed++) {
      const w = generateWorld(seed);
      const { start, goal, camp, campExit } = w.meta;
      layouts.add(w.meta.layout);
      const pass =
        reachable(w.tiles, start, goal) &&
        reachable(w.tiles, campExit, camp) &&
        reachable(w.tiles, camp, campExit);
      if (pass) ok++;
      expect(getTile(w, camp.x, camp.y)?.obj).toBe('camp');
      expect(getTile(w, goal.x, goal.y)?.obj).toBe('friend');
      expect(findPath(w, start, goal, { planner: true }).length).toBeGreaterThan(0);
    }
    expect(ok).toBe(30);
    expect(layouts.size).toBe(4);
  });

  it('keeps trail bends connected after map rotations and reflections', () => {
    for (const seed of [42, 170, 901, 1207]) {
      const { tiles } = generateWorld(seed);
      const trails = tiles.filter((t) => t.foot);
      let bends = 0;
      let broken = 0;
      for (const t of trails) {
        if ((t.trailLinks & 3) && (t.trailLinks & 12)) bends++;
        for (const [dx, dy, bit, opposite] of trailDirections) {
          if (!(t.trailLinks & bit)) continue;
          const next = tiles[(t.y + dy) * balance.mapSize + t.x + dx];
          if (!(next?.trailLinks & opposite)) broken++;
        }
      }
      expect(bends).toBeGreaterThan(20);
      expect(broken).toBe(0);
    }
  });
});
