import itemsJson from '../../config/items.json';
import balance from '../../config/balance.json';

export type ItemDef = (typeof itemsJson)[number];
export const ITEMS = itemsJson as ItemDef[];
export const SUPPLY_IDS = ['snickers', 'nuts', 'stew', 'water'] as const;
export type SupplyId = (typeof SUPPLY_IDS)[number];

export type Inventory = Record<string, number>;

export function defaultInventory(): Inventory {
  const inv: Inventory = {};
  for (const i of ITEMS) inv[i.id] = i.def ?? 0;
  return inv;
}

/** Случайный стартовый набор для экрана сборов (один раз при открытии) */
export function randomStarterInventory(): Inventory {
  const inv: Inventory = {};
  for (const i of ITEMS) inv[i.id] = 0;

  const roll = () => Math.random();
  const rollInt = (a: number, b: number) => a + Math.floor(roll() * (b - a + 1));

  // Провизия — разумные случайные количества
  inv.snickers = rollInt(2, 8);
  inv.stew = rollInt(0, 3);
  inv.nuts = rollInt(0, 3);
  inv.water = rollInt(1, 4);

  // Ножи / обувь — ровно один вариант
  const knives = ITEMS.filter((i) => i.group === 'Ножи');
  const shoes = ITEMS.filter((i) => i.group === 'Обувь');
  inv[knives[rollInt(0, knives.length - 1)].id] = 1;
  inv[shoes[rollInt(0, shoes.length - 1)].id] = 1;

  // Одежда и снаряжение — каждый пункт независимо
  for (const i of ITEMS) {
    if (i.group !== 'Одежда' && i.group !== 'Снаряжение') continue;
    if (i.kind !== 'check') continue;
    // Чуть чаще полезные вещи, реже тяжёлые
    let p = 0.55;
    if (i.id === 'tent' || i.id === 'chair') p = 0.35;
    if (i.id === 'axe' || i.id === 'torch' || i.id === 'matches' || i.id === 'med') p = 0.7;
    if (i.id === 'pot' || i.id === 'bank' || i.id === 'socks' || i.id === 'pants') p = 0.65;
    if (roll() < p) inv[i.id] = 1;
  }

  // Хотя бы один способ развести огонь
  if (!inv.matches && !inv.turbo && !inv.stove && !inv.lighter) {
    inv.matches = 1;
  }
  return inv;
}

export function packWeight(inv: Inventory): number {
  return (
    balance.backpackBaseKg +
    ITEMS.reduce((s, i) => s + (inv[i.id] || 0) * i.w, 0)
  );
}

export function packCalories(inv: Inventory): number {
  return ITEMS.reduce((s, i) => s + (inv[i.id] || 0) * ((i as { k?: number }).k || 0), 0);
}

export function takeAllPreset(): Inventory {
  const inv = defaultInventory();
  for (const i of ITEMS) {
    if (i.kind === 'qty') inv[i.id] = i.max ?? 0;
    else if (i.kind === 'check') inv[i.id] = 1;
    else if (i.kind === 'radio') {
      // leave defaults for radios — set one of each group
    }
  }
  inv.knife2 = 1;
  inv.knife0 = 0;
  inv.knife1 = 0;
  inv.knife3 = 0;
  inv.shoe1 = 1;
  inv.shoe0 = 0;
  inv.shoe2 = 0;
  inv.turbo = 1;
  inv.torch = 1;
  inv.tent = 1;
  inv.axe = 1;
  inv.compass = 1;
  inv.stove = 1;
  inv.bank = 1;
  inv.hat = 1;
  inv.jacket = 1;
  inv.rain = 1;
  inv.chair = 1;
  inv.rope = 1;
  inv.lighter = 0;
  return inv;
}

export function lightPreset(): Inventory {
  const inv: Inventory = {};
  for (const i of ITEMS) inv[i.id] = 0;
  inv.snickers = 2;
  inv.water = 1;
  inv.shoe0 = 1;
  inv.knife0 = 1;
  inv.matches = 1;
  return inv;
}

export function selectedKnife(inv: Inventory): string | null {
  for (const id of ['knife0', 'knife1', 'knife2', 'knife3']) if (inv[id]) return id;
  return null;
}

export function knifePower(inv: Inventory): number {
  const id = selectedKnife(inv);
  if (!id) return 0;
  const item = ITEMS.find((i) => i.id === id) as { power?: number } | undefined;
  return item?.power ?? 0;
}

export function canMakeFire(inv: Inventory, wet: number): boolean {
  if (inv.turbo || inv.stove) return true;
  if (inv.matches && wet < 60) return true;
  return false;
}
