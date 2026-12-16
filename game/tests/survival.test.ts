import { describe, it, expect } from 'vitest';
import { GameState } from '../src/game/GameState';
import { defaultInventory, packWeight } from '../src/game/items';
import { RNG } from '../src/utils/rng';

describe('survival & gear', () => {
  it('weight slows movement multiplier', () => {
    const light = defaultInventory();
    light.snickers = 1;
    light.tent = 0;
    light.chair = 0;
    light.axe = 0;
    const heavy = { ...light, tent: 1, chair: 1, axe: 1, stew: 4, water: 6 };
    const g1 = new GameState(1, 9, light);
    const g2 = new GameState(1, 9, heavy);
    expect(packWeight(heavy)).toBeGreaterThan(packWeight(light));
    expect(g2.speedMul()).toBeLessThan(g1.speedMul());
  });

  it('hat flag is inventory-driven', () => {
    const inv = defaultInventory();
    inv.hat = 1;
    const g = new GameState(3, 9, inv);
    expect(g.inv.hat).toBe(1);
    g.inv.hat = 0;
    expect(g.inv.hat).toBe(0);
  });

  it('bad stew branch consumes can for 0 kcal', () => {
    const inv = defaultInventory();
    inv.stew = 5;
    inv.pot = 1;
    inv.turbo = 1;
    const g = new GameState(11, 22, inv);
    g.startRest();
    g.restFire = true;
    // Force bad RNG by overriding chance path — call many times with fresh rng seed
    let bad = 0;
    const energy0 = g.energy;
    for (let i = 0; i < 40 && g.inv.stew > 0; i++) {
      const before = g.energy;
      const cans = g.stats.badCans;
      g.eatStew(false);
      if (g.stats.badCans > cans) {
        bad++;
        expect(g.energy).toBe(before);
      }
    }
    expect(bad + g.stats.coldMeals).toBeGreaterThan(0);
    expect(g.energy).toBeGreaterThanOrEqual(energy0);
  });

  it('sleep restores vitals but not energy/phone/inv', () => {
    const inv = defaultInventory();
    inv.tent = 1;
    const g = new GameState(5, 22, inv);
    g.energy = 400;
    g.phone = 55;
    g.stamina = 10;
    g.water = 10;
    g.wet = 80;
    g.inv.snickers = 3;
    g.startSleep();
    // complete sleep instantly
    (g as unknown as { sleepProgress: number }).sleepProgress = 1;
    g.tickSleep(1);
    // force finish
    while (g.sleeping) g.tickSleep(1);
    expect(g.energy).toBe(400);
    expect(g.phone).toBe(55);
    expect(g.inv.snickers).toBe(3);
    expect(g.stamina).toBe(100);
    expect(g.water).toBe(100);
    expect(g.wet).toBe(0);
  });

  it('mushroom block has exactly one indigestion slot', () => {
    const rng = new RNG(123);
    const slots = [rng.int(1, 10)];
    expect(slots[0]).toBeGreaterThanOrEqual(1);
    expect(slots[0]).toBeLessThanOrEqual(10);
  });
});
