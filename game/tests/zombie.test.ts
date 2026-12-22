import { describe, expect, it, vi } from 'vitest';
import { GameState } from '../src/game/GameState';
import { defaultInventory } from '../src/game/items';
import { MapRenderer } from '../src/ui/MapRenderer';
import { findPath } from '../src/world/Pathfinding';
import { getTile, travelPass } from '../src/world/WorldGenerator';
import balance from '../config/balance.json';

/** Открытая поляна 41×41 вокруг Коли, чтобы рельеф не влиял на проверку */
function meadow() {
  const g = new GameState(42, 9, defaultInventory());
  g.x = g.rx = 144;
  g.y = g.ry = 144;
  for (let y = 124; y <= 164; y++) {
    for (let x = 124; x <= 164; x++) {
      Object.assign(getTile(g.world, x, y)!, { kind: 'grass', obj: null, river: false, deep: false, border: false });
    }
  }
  const z = g.zombies[0];
  const put = (x: number, y: number) => {
    z.x = z.rx = x;
    z.y = z.ry = y;
  };
  put(280, 280);
  return { g, z, put };
}

function wall(g: GameState, x: number, kind: 'water' | 'grass', obj: 'log' | null) {
  for (let y = 124; y <= 164; y++) Object.assign(getTile(g.world, x, y)!, { kind, obj, deep: kind === 'water' });
}

describe('Зомби', () => {
  it('spawns on a clear cell beside the start→goal route on 30 maps', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const g = new GameState(seed * 7919, 9, defaultInventory());
      const { start, goal } = g.world.meta;
      const route = findPath(g.world, start, goal, { planner: true });
      expect(g.zombies).toHaveLength(1);
      const [z] = g.zombies;
      const t = getTile(g.world, z.x, z.y)!;
      expect(travelPass(t)).toBe(true);
      expect(['water', 'swamp']).not.toContain(t.kind);
      expect([null, 'fern', 'mushroom']).toContain(t.obj);
      const d = Math.min(...route.map((p) => Math.hypot(p.x - z.x, p.y - z.y)));
      expect(d).toBeGreaterThanOrEqual(balance.zombieRouteMin);
      expect(d).toBeLessThanOrEqual(balance.zombieRouteMax);
    }
  }, 30_000);

  it('shuffles toward Kolya around a windfall and joins', () => {
    const { g, z, put } = meadow();
    put(154, 144);
    wall(g, 149, 'grass', 'log');
    getTile(g.world, 149, 148)!.obj = null;
    for (let i = 0; i < 600 && g.zombies.length; i++) {
      const before = { x: z.x, y: z.y };
      g.tickMovement(0.05);
      if (!g.zombies.length) break;
      expect(Math.hypot(z.x - before.x, z.y - before.y)).toBeLessThan(0.2);
      expect(travelPass(getTile(g.world, Math.round(z.x), Math.round(z.y))!)).toBe(true);
    }
    expect(g.party[0]).toBe(z);
  });

  it('ignores Kolya beyond its notice radius', () => {
    const { g, z, put } = meadow();
    put(144 + balance.zombieNoticeRadius + 2, 144);
    g.tickMovement(0.5);
    expect(z.x).toBe(144 + balance.zombieNoticeRadius + 2);
  });

  it('is kicked onto a walkable cell and counted once after coming back', () => {
    const { g, z, put } = meadow();
    put(147, 144);
    g.tickMovement(0.016);
    expect(g.stats.zombieJoined).toBe(1);
    wall(g, 149, 'water', null);
    wall(g, 150, 'water', null);
    expect(g.kickZombie()).toBe(true);
    const t = getTile(g.world, z.x, z.y)!;
    expect(t.kind).not.toBe('water');
    expect(travelPass(t)).toBe(true);
    expect(Math.hypot(z.x - g.x, z.y - g.y)).toBeGreaterThan(4);

    put(147, 144);
    g.tickMovement(0.016);
    expect(g.party).toContain(z);
    expect(g.stats.zombieJoined).toBe(1);
  });

  it('call makes a lost companion walk over without teleporting; E still needed', () => {
    const { g } = meadow();
    const m = g.party.pop()!;
    m.x = m.rx = 152;
    m.y = m.ry = 144;
    m.lostArea = { x: 152, y: 144, r: 4 };
    g.lost.push(m);
    g.callOut();
    expect(m.x).toBe(152);
    for (let i = 0; i < 200; i++) {
      const x = m.x;
      g.tickMovement(0.05);
      expect(Math.abs(m.x - x)).toBeLessThan(0.2);
    }
    expect(Math.hypot(m.x - g.x, m.y - g.y)).toBeLessThanOrEqual(1.5);
    expect(m.lostArea!.x).toBe(Math.round(m.x));
    expect(g.lost).toContain(m);
    expect(g.recoverParty(true)).toBe(true);
    expect(g.party).toContain(m);
  });

  it('call does not pull anyone across deep water', () => {
    const { g } = meadow();
    const m = g.party.pop()!;
    m.x = m.rx = 152;
    m.y = m.ry = 144;
    g.lost.push(m);
    wall(g, 148, 'water', null);
    // Перекрыть обход за краем поляны
    for (const t of g.world.tiles) if (t.x === 148) Object.assign(t, { kind: 'water', obj: null, deep: true });
    g.callOut();
    g.tickMovement(0.5);
    expect(m.x).toBe(152);
  });

  it('map marks a free zombie only after Kolya has seen it', () => {
    vi.stubGlobal('window', { addEventListener: () => undefined });
    const { g, z, put } = meadow();
    const fills: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (o, k: string) =>
        k in o ? o[k] : k === 'fillRect' ? () => fills.push(String(o.fillStyle)) : () => undefined,
      set: (o, k: string, v) => ((o[k] = v), true),
    });
    const canvas = {
      getContext: () => ctx,
      addEventListener: () => undefined,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 288, height: 288 }),
    } as unknown as HTMLCanvasElement;
    const map = new MapRenderer(canvas);
    g.tickMovement(0.016);
    map.draw(g);
    expect(fills).not.toContain('#5a6a4a');

    put(158, 144);
    g.tickMovement(0.016);
    expect(z.spotted).toBe(true);
    map.draw(g);
    expect(fills).toContain('#5a6a4a');
    vi.unstubAllGlobals();
  });
});
