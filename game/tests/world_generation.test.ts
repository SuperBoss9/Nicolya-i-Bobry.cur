import { describe, it, expect } from 'vitest';
import { generateWorld, getTile, travelPass } from '../src/world/WorldGenerator';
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
    for (let seed = 1000; seed < 1030; seed++) {
      const w = generateWorld(seed);
      const { start, goal, camp, campExit } = w.meta;
      const pass =
        reachable(w.tiles, start, goal) &&
        reachable(w.tiles, campExit, camp) &&
        reachable(w.tiles, camp, campExit);
      if (pass) ok++;
      expect(getTile(w, camp.x, camp.y)?.obj).toBe('camp');
      expect(getTile(w, goal.x, goal.y)?.obj).toBe('friend');
    }
    expect(ok).toBe(30);
  });
});
