import { OrthographicCamera } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { GameState } from '../src/game/GameState';
import { defaultInventory } from '../src/game/items';
import { bearing, clockDirection } from '../src/ui/Compass';
import { getTile } from '../src/world/WorldGenerator';

function hike(hour = 9) {
  return new GameState(42, hour, { ...defaultInventory(), axe: 1, tent: 1, torch: 1, rope: 1 });
}

describe('Поход', () => {
  it('compass matches screen axes, not the map axes', () => {
    const camera = new OrthographicCamera();
    camera.position.set(18, 22, 18);
    camera.lookAt(0, 0.5, 0);
    const read = (dx: number, dy: number) => clockDirection(bearing(camera, dx, dy));
    expect(read(-1, -1)).toBe('12:00');
    expect(read(1, -1)).toBe('3:00');
    expect(read(1, 1)).toBe('6:00');
    expect(read(-1, 1)).toBe('9:00');
    expect(read(0, 0)).toBe('Здесь');
    expect(read(1, 0)).not.toBe(read(0, 1));
  });

  it('torch extends farther forward with a soft halo around', () => {
    const g = hike(22);
    g.heading = { x: 1, y: 1 };
    const side = g.visibility();
    g.toggleTorch();
    const fwd = g.beamRadius(1, 1);
    const back = g.beamRadius(-1, -1);
    expect(fwd).toBe(8);
    expect(fwd).toBeGreaterThan(back);
    expect(back).toBeGreaterThan(side);
    expect(g.beamRadius(1, 0)).toBeLessThan(fwd);
  });

  it('without a torch item, phone lights give a short glow and drain battery', () => {
    const g = new GameState(42, 22, { ...defaultInventory(), axe: 1 });
    expect(g.inv.torch).toBeFalsy();
    expect(g.phoneLightActive()).toBe(true);
    expect(g.visibility()).toBeCloseTo(1.85, 5);
    const before = g.phone;
    g.tickPhoneLight(10);
    expect(g.phone).toBeLessThan(before);
  });

  it('owned but off torch does not use phone flashlight', () => {
    const g = hike(22);
    expect(g.inv.torch).toBeTruthy();
    expect(g.torchOn).toBe(false);
    expect(g.phoneLightActive()).toBe(false);
    expect(g.visibility()).toBeLessThan(1.5);
  });

  it('walking uses energy before stamina, except in undergrowth', () => {
    const g = hike();
    const t = getTile(g.world, g.x, g.y)!;
    g.applyStepCost({ ...t, kind: 'road', obj: null });
    expect(g.stamina).toBe(100);
    g.applyStepCost({ ...t, kind: 'grass', obj: null, forest: 0.2 });
    expect(g.stamina).toBe(100);
    expect(g.rage).toBe(0);
    g.applyStepCost({ ...t, kind: 'grass', obj: 'bush' });
    expect(g.rage).toBeGreaterThan(0);
    expect(g.stamina).toBeLessThan(100);
    const before = g.stamina;
    g.energy = 0;
    g.applyStepCost({ ...t, kind: 'road', obj: null });
    expect(g.stamina).toBeLessThan(before);
  });

  it('empty pack walks fast and burns little; heavy pack is much slower and costlier', () => {
    const empty = new GameState(42, 9, { ...defaultInventory() });
    for (const id of Object.keys(empty.inv)) empty.inv[id] = 0;
    const heavy = hike();
    heavy.inv = { ...defaultInventory(), tent: 1, axe: 1, stew: 8, water: 6, nuts: 4, pot: 1 };
    const t = getTile(empty.world, empty.x, empty.y)!;
    const road = { ...t, kind: 'road' as const, obj: null, foot: false };
    expect(empty.weight).toBeLessThan(1.5);
    expect(heavy.weight).toBeGreaterThan(empty.weight * 4);
    expect(empty.speedMul()).toBeGreaterThan(heavy.speedMul() * 1.8);
    const e0 = empty.energy;
    const h0 = heavy.energy;
    empty.applyStepCost(road);
    heavy.applyStepCost(road);
    const burnEmpty = e0 - empty.energy;
    const burnHeavy = h0 - heavy.energy;
    expect(burnEmpty).toBeLessThan(4);
    expect(burnHeavy).toBeGreaterThan(burnEmpty * 6);
  });

  it('thin trees can be squeezed without an axe; thick oaks cannot', () => {
    const g = new GameState(42, 9, { ...defaultInventory(), shoe0: 1 });
    const thin = getTile(g.world, g.x, g.y - 1)!;
    Object.assign(thin, { obj: 'tree', cleared: false, deep: false, kind: 'grass', scale: 0.85, species: 'birch' });
    expect(g.tryMove(0, -1)).toBe(true);
    const oak = getTile(g.world, g.x, g.y - 1)!;
    Object.assign(oak, { obj: 'tree', cleared: false, deep: false, kind: 'grass', scale: 1.2, species: 'oak' });
    expect(g.tryMove(0, -1)).toBe(false);
  });

  it('axe repels a boar before clearing nearby brush and costs much more than a kick', () => {
    const g = hike();
    const brush = getTile(g.world, g.x, g.y - 1)!;
    Object.assign(brush, { obj: 'bush', kind: 'grass', deep: false, river: false });
    g.heading = { x: 0, y: -1 };
    g.boars.push({ x: g.rx + 1, y: g.ry, vx: 0, vy: 0, life: 5, hostile: true });
    const start = g.stamina;
    expect(g.chopAhead()).toBe(true);
    expect(g.stamina).toBeLessThanOrEqual(start - 20);
    expect(g.boars[0].hostile).toBe(false);
    expect(brush.obj).toBe('bush');
    expect(g.chopping).toBeNull();
    g.boars.push({ x: g.rx - 1, y: g.ry, vx: 0, vy: 0, life: 5, hostile: true });
    g.stamina = 10;
    expect(g.chopAhead()).toBe(false);
    expect(g.kickBoar()).toBe(true);
    expect(g.boars[1].hostile).toBe(false);
    expect(g.stamina).toBe(6);
  });

  it.each(['water', 'stamina', 'energy', 'phone'] as const)('irritation from empty %s respects the strict threshold and cooldown', key => {
    const g = hike();
    const road = { ...getTile(g.world, g.x, g.y)!, kind: 'road' as const, obj: null };
    g[key] = 0;
    g.rage = 57;
    g.applyStepCost(road);
    expect(g.rage).toBe(60);
    expect(g.stats.swears).toBe(0);
    g.applyStepCost(road);
    g.applyStepCost(road);
    expect(g.stats.swears).toBe(1);
  });

  it.each(['log', 'tree', 'bush', 'fern'] as const)('one fast axe swing clears %s and moves onto its tile', obj => {
    const g = hike();
    const t = getTile(g.world, g.x, g.y - 1)!;
    Object.assign(t, { obj, cleared: false, deep: false, river: false, kind: 'grass', species: 'oak', scale: 1.3 });
    if (obj === 'log' || obj === 'tree') {
      for (let i = 0; i < 30; i++) expect(g.tryMove(0, -1)).toBe(false);
      expect(g.stats.stuck).toBe(1);
      expect(g.stamina).toBe(100);
    }
    g.setTarget(t.x, t.y);
    expect(g.chopping).toBeNull();
    expect(g.chopAhead()).toBe(true);
    expect(g.chopAhead()).toBe(false);
    expect(g.chopping!.until - performance.now()).toBeLessThan(600);
    expect(g.stamina).toBeLessThanOrEqual(84);
    g.finishChop();
    expect(t.obj).toBeNull();
    expect([g.x, g.y]).toEqual([t.x, t.y]);
    expect(g.stats.cleared).toBe(1);
    expect(g.stamina).toBeLessThan(100);
  });

  it('queues the friend’s final line once when Kolya reaches the goal', () => {
    const g = hike();
    g.voiceQueue.length = 0;
    g.x = g.world.meta.goal.x;
    g.y = g.world.meta.goal.y;
    g.checkFinish();
    g.checkFinish();
    expect(g.done).toBe(true);
    expect(g.voiceQueue).toEqual(['Ну, Коля, блин, я тут уже полчаса сижу, где ты ходишь?']);
  });

  it('loses companions even when another event happened recently, then recovers them with rope', () => {
    const g = hike();
    vi.spyOn(g.rng, 'chance').mockReturnValue(false);
    for (let step = 1; step <= 50; step++) {
      g.x++;
      const t = getTile(g.world, g.x, g.y)!;
      Object.assign(t, { kind: 'grass', foot: false });
      g.trail.push({ x: g.x, y: g.y, gps: true });
      g.lastEvent = g.stats.steps = step;
      g.updateCompanions();
      if (g.lost.length) break;
    }
    expect(g.lost).toHaveLength(1);
    expect(g.party.filter((p) => !p.distract).length).toBe(2);
    // Потеряшка уходит дальше зоны автоподбора — подходим для верёвки
    const lost = g.lost[0];
    g.x = lost.x + 2;
    g.y = lost.y;
    expect(g.useRope()).toBe(true);
    expect(g.party).toHaveLength(3);
    expect(g.lost).toHaveLength(0);
  });

  it('throws out a spoiled can and swears', () => {
    const g = hike();
    g.startRest();
    vi.spyOn(g.rng, 'chance').mockReturnValue(true);
    const energy = g.energy;
    g.eatStew(false);
    expect(g.inv.stew).toBe(0);
    expect(g.energy).toBe(energy);
    expect(g.anim).toBe('throw');
    expect(g.stats.swears).toBe(1);
    expect(g.stats.badCans).toBe(1);
  });

  it.each([0, 1])('sleep advances the clock through midnight and respects matches=%i', matches => {
    const g = hike(22);
    g.inv.matches = matches;
    expect(g.startSleep()).toBe(true);
    expect(g.restFire).toBe(!!matches);
    g.tickSleep(2.5);
    expect(g.clock).toBe('02:00');
    expect(g.day).toBe(2);
    expect(g.tickSleep(2.5)).toBe(true);
    expect(g.clock).toBe('06:00');
    expect(g.restFire).toBe(false);
  });

  it('the final encounter result persists without restarting or duplicating rewards', () => {
    const g = hike();
    g.beginCampEncounter();
    g.bossHp = 1;
    vi.spyOn(g.rng, 'next').mockReturnValue(0);
    expect(g.resolveCamp('fight')).toBe('done');
    const cans = g.inv.stew;
    expect(cans).toBeGreaterThan(1);
    g.beginCampEncounter();
    g.resolveCamp('fight');
    expect(g.bossHp).toBe(0);
    expect(g.inv.stew).toBe(cans);
  });
});
