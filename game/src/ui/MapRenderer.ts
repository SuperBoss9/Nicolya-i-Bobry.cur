import type { GameState } from '../game/GameState';
import { trailDirections } from '../world/types';
import balance from '../../config/balance.json';

export class MapRenderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  zoom = 1;
  panX = 0;
  panY = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom *= e.deltaY > 0 ? 0.9 : 1.1;
      this.zoom = Math.max(0.35, Math.min(4, this.zoom));
    });
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.panX += e.clientX - this.lastX;
      this.panY += e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    canvas.addEventListener('pointerup', () => {
      this.dragging = false;
    });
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

  draw(g: GameState) {
    const ctx = this.ctx;
    const r = this.canvas.getBoundingClientRect();
    const N = balance.mapSize;
    ctx.clearRect(0, 0, r.width, r.height);
    ctx.fillStyle = '#0c1210';
    ctx.fillRect(0, 0, r.width, r.height);

    const base = Math.min(r.width, r.height) / N;
    const s = base * this.zoom;
    const ox = (r.width - N * s) / 2 + this.panX;
    const oy = (r.height - N * s) / 2 + this.panY;

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const t = g.world.tiles[y * N + x];
        let col = '#1a261c';
        if (t.border) col = '#0a1a0c';
        else if (t.kind === 'road') col = '#7a6a4e';
        else if (t.kind === 'water' || t.river) col = t.river ? '#2f7aa0' : '#3a6f8e';
        else if (t.kind === 'swamp') col = t.v > 0.4 ? '#54757a' : '#405a63';
        else {
          // Лес по плотности — зелень, не путать с болотом
          const dens = t.forest;
          const gch = Math.floor(40 + dens * 55);
          const trees = t.obj === 'tree' ? 18 : 0;
          col = `rgb(${22 + dens * 12 + trees},${gch},${28 + dens * 10})`;
        }
        ctx.fillStyle = col;
        ctx.fillRect(ox + x * s, oy + y * s, s + 0.5, s + 0.5);

        if (t.seen) {
          if (t.obj === 'log' || t.obj === 'dam') {
            ctx.fillStyle = '#5a3a28';
            ctx.fillRect(ox + x * s + s * 0.2, oy + y * s + s * 0.35, s * 0.6, s * 0.3);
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
      ctx.font = `${Math.max(9, 10 * this.zoom)}px Manrope, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('?', ox + (a.x + 0.5) * s, oy + (a.y + 0.5) * s);
    }

    // Пройденный маршрут — жирный синий пунктир
    if (g.trail.length > 1) {
      ctx.beginPath();
      ctx.setLineDash([7, 5]);
      ctx.lineWidth = Math.max(3.5, s * 0.85);
      ctx.strokeStyle = '#061018';
      for (let i = 0; i < g.trail.length; i++) {
        const p = g.trail[i];
        const px = ox + (p.x + 0.5) * s;
        const py = oy + (p.y + 0.5) * s;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.strokeStyle = '#3d9fff';
      ctx.lineWidth = Math.max(2.4, s * 0.55);
      ctx.stroke();
      ctx.setLineDash([]);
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

    // GPS
    ctx.strokeStyle = '#88aacc88';
    ctx.beginPath();
    ctx.arc(ox + (g.gpsX + 0.5) * s, oy + (g.gpsY + 0.5) * s, Math.max(g.gpsRadius, 1) * s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#9ec9ff';
    ctx.fillRect(ox + g.gpsX * s, oy + g.gpsY * s, s, s);

    // Коля — крупная яркая метка с обводкой
    {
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

    // Party / lost / zombies
    for (const m of g.party) {
      ctx.fillStyle = m.zombie ? '#7a8a6a' : '#a0c090';
      ctx.fillRect(ox + m.x * s + s * 0.2, oy + m.y * s + s * 0.2, s * 0.6, s * 0.6);
    }
    for (const m of g.lost) {
      ctx.fillStyle = '#c07040';
      ctx.fillRect(ox + m.x * s + s * 0.25, oy + m.y * s + s * 0.25, s * 0.5, s * 0.5);
    }
    for (const z of g.zombies) {
      ctx.fillStyle = '#5a6a4a';
      ctx.fillRect(ox + z.x * s + s * 0.25, oy + z.y * s + s * 0.25, s * 0.5, s * 0.5);
    }
  }
}
