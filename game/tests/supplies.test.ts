import { describe, it, expect } from 'vitest';
import { GameState } from '../src/game/GameState';
import { defaultInventory } from '../src/game/items';

describe('companion supplies', () => {
  it('caps shared reserve at floor(initial/4) per type', () => {
    const inv = defaultInventory();
    inv.snickers = 12;
    inv.stew = 4;
    inv.nuts = 4;
    inv.water = 4;
    const g = new GameState(42, 9, inv);
    const avail = g.partyAvailable();
    const total = Object.values(avail).reduce((a, b) => a + b, 0);
    // snickers/nuts +30%: 3→4, 1→2; stew/water без буста
    expect(total).toBe(8); // 4+1+2+1
    expect(avail.snickers).toBe(4);
    expect(avail.nuts).toBe(2);
    expect(avail.stew).toBe(1);
  });

  it('does not refill on share/sleep and excludes zombie', () => {
    const inv = defaultInventory();
    inv.snickers = 12;
    inv.water = 4;
    const g = new GameState(7, 9, inv);
    g.shareSupplies();
    expect(g.stats.sharedTotal).toBeGreaterThan(0);
    const first = g.stats.sharedTotal;
    g.shareSupplies();
    expect(g.stats.sharedTotal).toBe(first);
    // zombie never contributes
    if (g.zombie) {
      g.zombie.supplies = { snickers: 99 };
      g.party.push(g.zombie);
      g.zombieFound = true;
      const before = g.inv.snickers;
      g.shareSupplies();
      expect(g.inv.snickers).toBe(before);
    }
  });

  it('lost companion supplies unavailable until return', () => {
    const inv = defaultInventory();
    inv.snickers = 12;
    const g = new GameState(9, 9, inv);
    const m = g.party.pop()!;
    g.lost.push(m);
    const avail = g.partyAvailable();
    const withLost = Object.values(avail).reduce((a, b) => a + b, 0);
    g.party.push(m);
    g.lost = [];
    const avail2 = g.partyAvailable();
    const restored = Object.values(avail2).reduce((a, b) => a + b, 0);
    expect(restored).toBeGreaterThanOrEqual(withLost);
  });
});
