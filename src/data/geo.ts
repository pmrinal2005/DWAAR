import type { Position, Polygon } from './contracts'

export function move([lon, lat]: Position, x: number, y: number): Position {
  return [lon + x / (111320 * Math.cos((lat * Math.PI) / 180)), lat + y / 110700]
}

export function polygon(points: Position[]): Polygon {
  return { type: 'Polygon', coordinates: [[...points, points[0]]] }
}

export function circle(center: Position, r: number, segments = 64, squash = 1): Polygon {
  return polygon(
    Array.from({ length: segments }, (_, i) => {
      const t = (i * Math.PI * 2) / segments
      return move(center, r * Math.cos(t), r * Math.sin(t) * squash)
    }),
  )
}

export function distance(a: Position, b: Position) {
  return Math.hypot((a[0] - b[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110700)
}

export function inside([x, y]: Position, shape: Polygon) {
  const pts = shape.coordinates[0]
  let hit = false
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = pts[i - 1],
      [c, d] = pts[i]
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) hit = !hit
  }
  return hit
}
