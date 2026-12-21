import { describe, it, expect } from 'vitest';
import { generateWorld, getTile, travelPass } from '../src/world/WorldGenerator';
import { trailDirections } from '../src/world/types';
import { findPath } from '../src/world/Pathfinding';
import { buildRoadMapMask } from '../src/ui/roadMap';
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

  it('lays mostly north-south and west-east просеки with some fallen-tree barriers', () => {
    let axis = 0;
    let roads = 0;
    let barriers = 0;
    for (const seed of [7, 42, 99, 501]) {
      const { tiles } = generateWorld(seed);
      const N = balance.mapSize;
      for (const t of tiles) {
        if (t.kind !== 'road' || t.border) continue;
        roads++;
        const ns = tiles[(t.y - 1) * N + t.x]?.kind === 'road' || tiles[(t.y + 1) * N + t.x]?.kind === 'road';
        const ew = tiles[t.y * N + t.x - 1]?.kind === 'road' || tiles[t.y * N + t.x + 1]?.kind === 'road';
        if (ns || ew) axis++;
        if (t.obj === 'log' && t.species === 'spruce') barriers++;
      }
    }
    expect(roads).toBeGreaterThan(280);
    expect(axis / roads).toBeGreaterThan(0.78);
    expect(barriers).toBeGreaterThan(4);
  });

  it('spills fallen-spruce windfalls off the просека by at most 3 cells', () => {
    let offRoad = 0;
    let onRoad = 0;
    let tooFar = 0;
    for (const seed of [7, 42, 99, 501]) {
      const { tiles } = generateWorld(seed);
      const N = balance.mapSize;
      for (const t of tiles) {
        if (t.obj !== 'log' || t.species !== 'spruce' || t.border) continue;
        if (t.kind === 'road') {
          onRoad++;
          continue;
        }
        offRoad++;
        let near = false;
        for (let dy = -3; dy <= 3 && !near; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) > 3) continue;
            const n = tiles[(t.y + dy) * N + t.x + dx];
            if (n?.kind === 'road') {
              near = true;
              break;
            }
          }
        }
        if (!near) tooFar++;
      }
    }
    expect(onRoad).toBeGreaterThan(8);
    expect(offRoad).toBeGreaterThan(4);
    expect(tooFar).toBe(0);

    for (const seed of [7, 42, 99, 501]) {
      const { tiles } = generateWorld(seed);
      const N = balance.mapSize;
      for (let y = 0; y < N; y++) {
        let run = 0;
        for (let x = 0; x < N; x++) {
          const t = tiles[y * N + x];
          run = t.obj === 'log' && t.species === 'spruce' ? run + 1 : 0;
          expect(run).toBeLessThan(16);
        }
      }
      for (let x = 0; x < N; x++) {
        let run = 0;
        for (let y = 0; y < N; y++) {
          const t = tiles[y * N + x];
          run = t.obj === 'log' && t.species === 'spruce' ? run + 1 : 0;
          expect(run).toBeLessThan(16);
        }
      }
    }
  });

  it('narrows some просеки to one or two cells', () => {
    let narrow = 0;
    for (const seed of [7, 42, 99, 501, 1003]) {
      const { tiles } = generateWorld(seed);
      const N = balance.mapSize;
      for (let y = 12; y < N - 12; y++) {
        for (let x = 12; x < N - 12; x++) {
          const t = tiles[y * N + x];
          if (t.kind !== 'road' || t.border) continue;
          const ns = tiles[(y - 1) * N + x]?.kind === 'road' && tiles[(y + 1) * N + x]?.kind === 'road';
          const ew = tiles[y * N + x - 1]?.kind === 'road' && tiles[y * N + x + 1]?.kind === 'road';
          if (ns === ew) continue;
          let width = 1;
          if (ns) {
            let lx = x;
            let rx = x;
            while (tiles[y * N + lx - 1]?.kind === 'road') lx--;
            while (tiles[y * N + rx + 1]?.kind === 'road') rx++;
            width = rx - lx + 1;
          } else {
            let ty = y;
            let by = y;
            while (tiles[(ty - 1) * N + x]?.kind === 'road') ty--;
            while (tiles[(by + 1) * N + x]?.kind === 'road') by++;
            width = by - ty + 1;
          }
          if (width <= 2) narrow++;
        }
      }
    }
    expect(narrow).toBeGreaterThan(40);
  });

  it('keeps some просеки slightly curved', () => {
    let mapsWithBend = 0;
    for (const seed of [7, 42, 99, 501, 1003]) {
      const { tiles } = generateWorld(seed);
      const N = balance.mapSize;
      let bent = false;
      for (let x = 8; x < N - 8 && !bent; x++) {
        for (let y = 8; y < N - 50 && !bent; y++) {
          if (tiles[y * N + x].kind !== 'road' || tiles[(y + 1) * N + x].kind !== 'road') continue;
          let cx = x;
          let steps = 0;
          let moved = false;
          for (let yy = y; yy < N - 8; yy++) {
            let next = -1;
            for (const dx of [0, 1, -1, 2, -2]) {
              const nx = cx + dx;
              if (nx < 1 || nx >= N - 1) continue;
              if (tiles[(yy + 1) * N + nx].kind === 'road') {
                next = nx;
                break;
              }
            }
            if (next < 0) break;
            if (next !== x) moved = true;
            cx = next;
            steps++;
          }
          if (steps > 40 && moved) bent = true;
        }
      }
      if (bent) mapsWithBend++;
    }
    expect(mapsWithBend).toBeGreaterThan(0);
  });

  it('lays fallen spruces across the nearest просека', () => {
    const axisDelta = (rot: number, target: number) => {
      let d = Math.abs(rot - target) % Math.PI;
      if (d > Math.PI / 2) d = Math.PI - d;
      return d;
    };
    let checked = 0;
    let across = 0;
    for (const seed of [7, 42, 99, 501, 1003]) {
      const { tiles } = generateWorld(seed);
      const N = balance.mapSize;
      for (const t of tiles) {
        if (t.obj !== 'log' || t.species !== 'spruce' || t.border) continue;
        let rx = t.x;
        let ry = t.y;
        let best = t.kind === 'road' ? 0 : 99;
        if (best !== 0) {
          for (let dy = -4; dy <= 4; dy++) {
            for (let dx = -4; dx <= 4; dx++) {
              const n = tiles[(t.y + dy) * N + t.x + dx];
              if (!n || n.kind !== 'road') continue;
              const d = Math.hypot(dx, dy);
              if (d < best) {
                best = d;
                rx = t.x + dx;
                ry = t.y + dy;
              }
            }
          }
        }
        if (best === 99) continue;
        const run = (dx: number, dy: number) => {
          let n = 0;
          let x = rx;
          let y = ry;
          while (n < 14) {
            x += dx;
            y += dy;
            if (x < 0 || y < 0 || x >= N || y >= N || tiles[y * N + x].kind !== 'road') break;
            n++;
          }
          return n;
        };
        const vert = 1 + run(0, -1) + run(0, 1);
        const horz = 1 + run(-1, 0) + run(1, 0);
        if (Math.abs(vert - horz) < 3) continue;
        checked++;
        const target = vert > horz ? 0 : Math.PI / 2;
        if (axisDelta(t.rot, target) < 0.28) across++;
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(across / checked).toBeGreaterThan(0.92);
  });

  it('draws wide and thin просеки with the same map width', () => {
    let wideRows = 0;
    let thinRows = 0;
    let mismatched = 0;
    for (const seed of [7, 42, 99, 501, 1003]) {
      const { tiles } = generateWorld(seed);
      const N = balance.mapSize;
      const mask = buildRoadMapMask(tiles, N);
      for (let y = 16; y < N - 16; y++) {
        let x = 16;
        while (x < N - 16) {
          if (tiles[y * N + x].kind !== 'road') {
            x++;
            continue;
          }
          let x1 = x;
          while (x1 + 1 < N && tiles[y * N + x1 + 1].kind === 'road') x1++;
          const width = x1 - x + 1;
          if (width <= 4) {
            let marked = 0;
            for (let xx = x; xx <= x1; xx++) marked += mask[y * N + xx];
            const ns =
              tiles[(y - 1) * N + x]?.kind === 'road' || tiles[(y + 1) * N + x]?.kind === 'road';
            if (ns) {
              if (width >= 3) wideRows++;
              if (width === 1) thinRows++;
              if (marked !== 1) mismatched++;
            }
          }
          x = x1 + 1;
        }
      }
    }
    expect(wideRows).toBeGreaterThan(20);
    expect(thinRows).toBeGreaterThan(8);
    expect(mismatched).toBe(0);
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
