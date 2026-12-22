/**
 * Щипок двумя пальцами. onPinch получает отношение расстояний между кадрами (>1 — пальцы разводят)
 * и середину щипка в координатах окна. Возвращает функцию: идёт ли (или только что был) жест.
 */
export function attachPinch(
  el: HTMLElement,
  onPinch: (ratio: number, midX: number, midY: number) => void,
): () => boolean {
  const points = new Map<number, { x: number; y: number }>();
  let dist = 0;
  let endedAt = -Infinity;

  const spread = () => {
    const [a, b] = [...points.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (points.size === 2) dist = spread().d;
  });

  window.addEventListener('pointermove', (e) => {
    if (!points.has(e.pointerId)) return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (points.size !== 2) return;
    const s = spread();
    if (dist > 0 && s.d > 0) onPinch(s.d / dist, s.x, s.y);
    dist = s.d;
  });

  const release = (e: PointerEvent) => {
    if (!points.has(e.pointerId)) return;
    if (points.size >= 2) endedAt = performance.now();
    points.delete(e.pointerId);
    if (points.size === 2) dist = spread().d;
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);

  return () => points.size >= 2 || performance.now() - endedAt < 350;
}
