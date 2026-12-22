import type { GameState } from '../game/GameState';
import { trailDirections } from '../world/types';
import balance from '../../config/balance.json';
import { buildRoadMapMask } from './roadMap';
import { attachPinch } from './gestures';
import { THEME } from './theme';

export class MapRenderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  zoom = 1;
  panX = 0;
  panY = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  /** Последнее касание было сдвигом или щипком, а не нажатием */
  gestured = false;
  private startX = 0;
  private startY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY > 0 ? 0.9 : 1.1, e.clientX, e.clientY);
    });
    attachPinch(canvas, (ratio, x, y) => {
      this.dragging = false;
      this.gestured = true;
      this.zoomBy(ratio, x, y);
    });
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = e.isPrimary;
      if (e.isPrimary) {
        this.gestured = false;
        this.startX = e.clientX;
        this.startY = e.clientY;
      }
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      if (Math.hypot(e.clientX - this.startX, e.clientY - this.startY) > 8) this.gestured = true;
      this.panX += e.clientX - this.lastX;
      this.panY += e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    canvas.addEventListener('pointerup', () => {
      this.dragging = false;
    });
    canvas.addEventListener('pointercancel', () => {
      this.dragging = false;
    });
  }

  /** Масштаб вокруг точки экрана (по умолчанию — центра карты) */
  zoomBy(factor: number, clientX?: number, clientY?: number) {
    const r = this.canvas.getBoundingClientRect();
    const next = Math.max(0.35, Math.min(6, this.zoom * factor));
    const f = next / this.zoom;
    const x = clientX === undefined ? 0 : clientX - r.left - r.width / 2;
    const y = clientY === undefined ? 0 : clientY - r.top - r.height / 2;
    this.panX = x - (x - this.panX) * f;
    this.panY = y - (y - this.panY) * f;
    this.zoom = next;
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  cellAt(clientX: number, clientY: number, g: GameState): { x: number; y: number } | null {
    const r = this.canvas.getBoundingClientRect();
    const N = balance.mapSize;
    const base = Math.min(r.width, r.height) / N;
    const s = base * this.zoom;
    const ox = (r.width - N * s) / 2 + this.panX;
    const oy = (r.height - N * s) / 2 + this.panY;
    const x = Math.floor((clientX - r.left - ox) / s);
    const y = Math.floor((clientY - r.top - oy) / s);
    if (x < 0 || y < 0 || x >= N || y >= N) return null;
    return { x, y };
  }

  /** Координатная сетка (крестики, чтобы не путать с просеками): 9 × 9 квадратов, А–И по горизонтали, 1–9 по вертикали */
  private drawGrid(ox: number, oy: number, s: number, N: number) {
    const ctx = this.ctx;
    const cells = 9;
    const step = (N * s) / cells;
    ctx.beginPath();
    for (let i = 0; i <= cells; i++) {
      for (let j = 0; j <= cells; j++) {
        const x = ox + i * step;
        const y = oy + j * step;
        ctx.moveTo(x - 4, y);
        ctx.lineTo(x + 4, y);
        ctx.moveTo(x, y - 4);
        ctx.lineTo(x, y + 4);
      }
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#ece8d980';
    ctx.stroke();
    ctx.font = `600 11px ${THEME.fontNum}`;
    ctx.fillStyle = '#ece8d9b0';
    ctx.textAlign = 'left';
    for (let i = 0; i < cells; i++) {
      ctx.fillText('АБВГДЕЖЗИ'[i], ox + i * step + 4, Math.max(oy, 0) + 13);
      if (i) ctx.fillText(String(i + 1), Math.max(ox, 0) + 4, oy + i * step + 13);
    }
  }

  draw(g: GameState) {
    const ctx = this.ctx;
    const r = this.canvas.getBoundingClientRect();
    const N = balance.mapSize;
    ctx.clearRect(0, 0, r.width, r.height);
    ctx.fillStyle = THEME.inset;
    ctx.fillRect(0, 0, r.width, r.height);

    const base = Math.min(r.width, r.height) / N;
    const s = base * this.zoom;
    const ox = (r.width - N * s) / 2 + this.panX;
    const oy = (r.height - N * s) / 2 + this.panY;

    const roadMask = buildRoadMapMask(g.world.tiles, N);

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const t = g.world.tiles[y * N + x];
        let col = '#1a261c';
        if (t.border) col = '#0a1a0c';
        else if (t.kind === 'road' && roadMask[y * N + x]) col = '#bdb8a6';
        else if (t.kind === 'water' || t.river) col = t.river ? '#2f7aa0' : '#3a6f8e';
        else if (t.kind === 'swamp') col = t.v > 0.4 ? '#54757a' : '#405a63';
        else {
          // Лес по плотности — зелень, не путать с болотом.
          // Обочины широкой просеки тоже лес: на карте линия одной ширины.
          const dens = t.kind === 'road' ? Math.max(t.forest, 0.35) : t.forest;
          const gch = Math.floor(40 + dens * 55);
          const trees = t.obj === 'tree' ? 18 : 0;
          col = `rgb(${22 + dens * 12 + trees},${gch},${28 + dens * 10})`;
        }
        ctx.fillStyle = col;
        ctx.fillRect(ox + x * s, oy + y * s, s + 0.5, s + 0.5);

        if (t.seen) {
          if (t.obj === 'log' || t.obj === 'dam') {
            ctx.fillStyle = t.species === 'spruce' ? '#1f4a28' : '#5a3a28';
            ctx.fillRect(ox + x * s + s * 0.15, oy + y * s + s * 0.32, s * 0.7, s * 0.36);
          }
          if (t.obj === 'tree') {
            ctx.fillStyle = '#1e3a22aa';
            ctx.fillRect(ox + x * s + s * 0.3, oy + y * s + s * 0.3, s * 0.4, s * 0.4);
          }
        }
      }
    }

    ctx.beginPath();
    for (const t of g.world.tiles) {
      if (!t.seen || !t.foot || !t.trailLinks) continue;
      const x = ox + (t.x + 0.5) * s;
      const y = oy + (t.y + 0.5) * s;
      const edges = trailDirections.filter(([, , bit]) => t.trailLinks & bit);
      if (edges.length === 2) {
        const [[ax, ay], [bx, by]] = edges;
        ctx.moveTo(x + ax * s * 0.52, y + ay * s * 0.52);
        ctx.quadraticCurveTo(x, y, x + bx * s * 0.52, y + by * s * 0.52);
      } else {
        for (const [dx, dy] of edges) {
          ctx.moveTo(x, y);
          ctx.lineTo(x + dx * s * 0.52, y + dy * s * 0.52);
        }
      }
    }
    ctx.lineWidth = Math.max(0.7, s * 0.38);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#d5ab76';
    ctx.stroke();
    ctx.lineCap = 'butt';

    this.drawGrid(ox, oy, s, N);

    // Районы потери спутников
    for (const m of g.lost) {
      if (!m.lostArea) continue;
      const a = m.lostArea;
      ctx.fillStyle = '#c0704033';
      ctx.strokeStyle = '#c0704088';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(ox + (a.x + 0.5) * s, oy + (a.y + 0.5) * s, a.r * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e8b080';
      ctx.font = `${Math.max(9, 10 * this.zoom)}px ${THEME.fontNum}`;
      ctx.textAlign = 'center';
      ctx.fillText('?', ox + (a.x + 0.5) * s, oy + (a.y + 0.5) * s);
    }

    // Пройденный маршрут — жирный синий пунктир; при сбое GPS участок пропадает
    if (g.trail.length > 1) {
      const strokeTrail = (color: string, width: number) => {
        ctx.beginPath();
        ctx.setLineDash([7, 5]);
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        let drawing = false;
        for (const p of g.trail) {
          if (!p.gps) {
            drawing = false;
            continue;
          }
          const px = ox + (p.x + 0.5) * s;
          const py = oy + (p.y + 0.5) * s;
          if (!drawing) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
          drawing = true;
        }
        ctx.stroke();
        ctx.setLineDash([]);
      };
      strokeTrail('#061018', Math.max(3.5, s * 0.85));
      strokeTrail('#3d9fff', Math.max(2.4, s * 0.55));
    }

    // Planned red — фиксированный, без привязки к текущей клетке игрока
    if (g.plannedPath.length) {
      ctx.beginPath();
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = Math.max(2, s * 0.4);
      ctx.strokeStyle = '#2c1517';
      for (let i = 0; i < g.plannedPath.length; i++) {
        const p = g.plannedPath[i];
        const px = ox + (p.x + 0.5) * s;
        const py = oy + (p.y + 0.5) * s;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.strokeStyle = '#ff3b3b';
      ctx.lineWidth = Math.max(1.2, s * 0.25);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Точка назначения — даже без построенного маршрута
    if (g.plannedDest) {
      ctx.fillStyle = '#ff3b3b';
      ctx.beginPath();
      ctx.arc(
        ox + (g.plannedDest.x + 0.5) * s,
        oy + (g.plannedDest.y + 0.5) * s,
        Math.max(3, s * 0.45),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // Ложные метки при нулевом рассудке
    if (g.sanityBroken) {
      for (const m of g.sanityFakeMarks) {
        ctx.fillStyle = '#c9b36a88';
        ctx.strokeStyle = '#c9b36acc';
        ctx.lineWidth = Math.max(1, s * 0.12);
        ctx.beginPath();
        ctx.arc(ox + (m.x + 0.5) * s, oy + (m.y + 0.5) * s, Math.max(3, s * 0.4), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // GPS: при сбое только приблизительная зона, без точной точки
    if (g.gpsBad) {
      const gx = ox + (g.gpsX + 0.5) * s;
      const gy = oy + (g.gpsY + 0.5) * s;
      const rad = Math.max(g.gpsRadius, 14) * s;
      ctx.fillStyle = '#6a90b033';
      ctx.strokeStyle = '#88aacc99';
      ctx.lineWidth = Math.max(1.4, s * 0.18);
      ctx.beginPath();
      ctx.arc(gx, gy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.strokeStyle = '#88aacc88';
      ctx.beginPath();
      ctx.arc(ox + (g.gpsX + 0.5) * s, oy + (g.gpsY + 0.5) * s, Math.max(g.gpsRadius, 1) * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#9ec9ff';
      ctx.fillRect(ox + g.gpsX * s, oy + g.gpsY * s, s, s);
    }

    // Коля — точная метка только при нормальном GPS
    if (!g.gpsBad) {
      const cx = ox + (g.x + 0.5) * s;
      const cy = oy + (g.y + 0.5) * s;
      const r = Math.max(5, s * 0.85);
      ctx.beginPath();
      ctx.arc(cx, cy, r + Math.max(2, s * 0.35), 0, Math.PI * 2);
      ctx.strokeStyle = '#fff6c8';
      ctx.lineWidth = Math.max(2, s * 0.28);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd24a';
      ctx.fill();
      ctx.strokeStyle = '#8a5a10';
      ctx.lineWidth = Math.max(1.2, s * 0.16);
      ctx.stroke();
      // Направление взгляда
      const hx = g.heading.x;
      const hy = g.heading.y;
      const hlen = Math.hypot(hx, hy) || 1;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + (hx / hlen) * r * 1.35, cy + (hy / hlen) * r * 1.35);
      ctx.strokeStyle = '#5a3010';
      ctx.lineWidth = Math.max(1.5, s * 0.2);
      ctx.stroke();
    }

    // При сбое GPS точные метки спутников тоже выдали бы клетку Коли
    if (!g.gpsBad) {
      for (const m of g.party) {
        ctx.fillStyle = m.zombie ? '#7a8a6a' : '#a0c090';
        ctx.fillRect(ox + m.x * s + s * 0.2, oy + m.y * s + s * 0.2, s * 0.6, s * 0.6);
      }
      for (const m of g.lost) {
        ctx.fillStyle = '#c07040';
        ctx.fillRect(ox + m.x * s + s * 0.25, oy + m.y * s + s * 0.25, s * 0.5, s * 0.5);
      }
      for (const z of g.zombies) {
        if (!z.spotted) continue;
        ctx.fillStyle = '#5a6a4a';
        ctx.fillRect(ox + z.x * s + s * 0.25, oy + z.y * s + s * 0.25, s * 0.5, s * 0.5);
      }
    }
  }
}
