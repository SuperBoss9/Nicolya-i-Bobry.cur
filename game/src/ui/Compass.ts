import { Vector3, type OrthographicCamera } from 'three';
import { THEME } from './theme';

const turn = 2 * Math.PI;

/** Screen-space clock bearing; the orthographic camera's X and Y axes have equal pixel scale. */
export function bearing(camera: OrthographicCamera, dx: number, dy: number) {
  if (Math.hypot(dx, dy) < 0.01) return null;
  const local = new Vector3(dx, 0, dy).applyQuaternion(camera.quaternion.clone().invert());
  return (Math.atan2(local.x, local.y) + turn) % turn;
}

export function clockDirection(angle: number | null) {
  if (angle === null) return 'Здесь';
  const minutes = Math.round(angle / turn * 720) % 720;
  return `${Math.floor(minutes / 60) || 12}:${String(minutes % 60).padStart(2, '0')}`;
}

export type CompassNeedle = { angle: number | null; length: number; color: string };

export function drawDial(canvas: HTMLCanvasElement, needles: CompassNeedle[]) {
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(2, 0, 0, 2, 280, 280);
  ctx.clearRect(-140, -140, 280, 280);
  ctx.fillStyle = THEME.inset;
  ctx.strokeStyle = THEME.brass;
  ctx.beginPath();
  ctx.arc(0, 0, 135, 0, turn);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 16px ${THEME.fontNum}`;
  for (let i = 0; i < 60; i++) {
    const angle = (turn * i) / 60;
    ctx.save();
    ctx.rotate(angle);
    ctx.fillStyle = i % 5 ? THEME.line : THEME.brass;
    ctx.fillRect(-1, -130, 2, i % 5 ? 4 : 9);
    ctx.restore();
    if (i % 5 === 0) {
      ctx.fillStyle = THEME.text;
      ctx.fillText(String(i / 5 || 12), Math.sin(angle) * 108, -Math.cos(angle) * 108);
    }
  }
  // Different lengths keep arrowheads readable even at identical bearings.
  function needle(angle: number | null, length: number, color: string) {
    if (angle === null) return;
    ctx.save();
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -length);
    ctx.lineTo(8, 17 - length);
    ctx.lineTo(2, 14 - length);
    ctx.lineTo(2, 0);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-2, 14 - length);
    ctx.lineTo(-8, 17 - length);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  for (const n of needles) needle(n.angle, n.length, n.color);
  ctx.fillStyle = THEME.text;
  ctx.beginPath();
  ctx.arc(0, 0, 5, 0, turn);
  ctx.fill();
}
