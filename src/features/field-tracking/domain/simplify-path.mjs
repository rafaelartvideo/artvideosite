// Simplificação de trajetos longos só para desenhar (Douglas–Peucker). Os pontos originais
// continuam gravados e são usados nas contas de distância, paradas e tempo.
const METERS_PER_DEGREE = 111320;

export function simplifyPath(points, toleranceMeters = 6) {
  if (points.length < 3) return points;
  const scale = Math.cos((points[0][0] * Math.PI) / 180);
  const xy = points.map(([lat, lon]) => [lon * METERS_PER_DEGREE * scale, lat * METERS_PER_DEGREE]);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const limit = toleranceMeters * toleranceMeters;
  while (stack.length) {
    const [first, last] = stack.pop();
    const [ax, ay] = xy[first];
    const dx = xy[last][0] - ax;
    const dy = xy[last][1] - ay;
    const length = dx * dx + dy * dy;
    let farthest = -1;
    let distance = limit;
    for (let i = first + 1; i < last; i++) {
      const t = length ? Math.max(0, Math.min(1, ((xy[i][0] - ax) * dx + (xy[i][1] - ay) * dy) / length)) : 0;
      const ex = xy[i][0] - (ax + t * dx);
      const ey = xy[i][1] - (ay + t * dy);
      const d = ex * ex + ey * ey;
      if (d > distance) { distance = d; farthest = i; }
    }
    if (farthest < 0) continue;
    keep[farthest] = 1;
    stack.push([first, farthest], [farthest, last]);
  }
  return points.filter((_, i) => keep[i]);
}
