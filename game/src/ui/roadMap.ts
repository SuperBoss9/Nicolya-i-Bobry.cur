import type { Tile } from '../world/types';

function roadAt(tiles: Tile[], n: number, x: number, y: number) {
  return x >= 0 && y >= 0 && x < n && y < n && tiles[y * n + x].kind === 'road';
}

function hSpan(tiles: Tile[], n: number, x: number, y: number): [number, number] {
  let a = x;
  let b = x;
  while (roadAt(tiles, n, a - 1, y)) a--;
  while (roadAt(tiles, n, b + 1, y)) b++;
  return [a, b];
}

function vSpan(tiles: Tile[], n: number, x: number, y: number): [number, number] {
  let a = y;
  let b = y;
  while (roadAt(tiles, n, x, a - 1)) a--;
  while (roadAt(tiles, n, x, b + 1)) b++;
  return [a, b];
}

function nearbyNsMid(tiles: Tile[], n: number, x: number, y: number): number | null {
  for (let d = 1; d <= 8; d++) {
    for (const yy of [y - d, y + d]) {
      for (let xx = x - 3; xx <= x + 3; xx++) {
        if (!roadAt(tiles, n, xx, yy)) continue;
        const [a, b] = hSpan(tiles, n, xx, yy);
        if (b - a + 1 <= 4) return Math.round((a + b) / 2);
      }
    }
  }
  return null;
}

function nearbyEwMid(tiles: Tile[], n: number, x: number, y: number): number | null {
  for (let d = 1; d <= 8; d++) {
    for (const xx of [x - d, x + d]) {
      for (let yy = y - 3; yy <= y + 3; yy++) {
        if (!roadAt(tiles, n, xx, yy)) continue;
        const [a, b] = vSpan(tiles, n, xx, yy);
        if (b - a + 1 <= 4) return Math.round((a + b) / 2);
      }
    }
  }
  return null;
}

/** Одна клетка ширины на карте: широкая и узкая просека выглядят одинаково. */
export function buildRoadMapMask(tiles: Tile[], n: number): Uint8Array {
  const mask = new Uint8Array(n * n);

  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!roadAt(tiles, n, x, y)) {
        x++;
        continue;
      }
      let x1 = x;
      while (roadAt(tiles, n, x1 + 1, y)) x1++;
      if (x1 - x + 1 <= 4) mask[y * n + Math.round((x + x1) / 2)] = 1;
      x = x1 + 1;
    }
  }

  for (let x = 0; x < n; x++) {
    let y = 0;
    while (y < n) {
      if (!roadAt(tiles, n, x, y)) {
        y++;
        continue;
      }
      let y1 = y;
      while (roadAt(tiles, n, x, y1 + 1)) y1++;
      if (y1 - y + 1 <= 4) {
        const mid = Math.round((y + y1) / 2);
        const [hx0, hx1] = hSpan(tiles, n, x, mid);
        if (hx1 - hx0 + 1 > 4) mask[mid * n + x] = 1;
      }
      y = y1 + 1;
    }
  }

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!roadAt(tiles, n, x, y) || mask[y * n + x]) continue;
      const [x0, x1] = hSpan(tiles, n, x, y);
      const [y0, y1] = vSpan(tiles, n, x, y);
      if (x1 - x0 + 1 <= 4 || y1 - y0 + 1 <= 4) continue;
      const nsMid = nearbyNsMid(tiles, n, x, y);
      const ewMid = nearbyEwMid(tiles, n, x, y);
      if ((nsMid !== null && x === nsMid) || (ewMid !== null && y === ewMid)) mask[y * n + x] = 1;
    }
  }

  return mask;
}
