import type { Map as GLMap, GeoJSONSource } from 'maplibre-gl'
import type { Position } from '../data/contracts'
import { reduced } from '../utils/browser'
import type { Shape } from './scene'

function hatch(map: GLMap) {
  if (map.hasImage('pm-hatch')) return
  const data = new Uint8ClampedArray(12 * 12 * 4)
  for (let i = 0; i < 144; i++)
    if (((i % 12) + Math.floor(i / 12)) % 12 < 3) data.set([232, 50, 89, 190], i * 4)
  map.addImage('pm-hatch', { width: 12, height: 12, data })
}

export function paintScene(map: GLMap, shapes: Shape[], animate: boolean, exact = false) {
  if ('renderVectors' in map) {
    ;(map.renderVectors as (shapes: Shape[]) => void)(shapes)
    return
  }
  const pending: number[] = [],
    layers: string[] = [],
    sources: string[] = []
  const motion = animate && !reduced()
  const frames: number[] = []
  shapes.forEach((s, i) => {
    const id = 'pm-shape-' + i
    const line = Array.isArray(s.path),
      isRoad = s.key === 'road',
      isRoute = line && s.key === 'route'
    const animateRoute = motion && isRoute && shapes.some((p) => p.key === 'core')
    const geometry: import('geojson').Geometry = Array.isArray(s.path)
      ? { type: 'LineString', coordinates: animateRoute ? s.path.slice(0, 2) : s.path }
      : s.path
    const fade = motion && s.delay != null && s.fill != null
    const ring =
      !exact && fade && ['boundary', 'core', 'broader'].includes(s.key) && geometry.type === 'Polygon'
    map.addSource(id, { type: 'geojson', data: { type: 'Feature', properties: {}, geometry }, tolerance: 0 })
    sources.push(id)
    if (s.fill != null) {
      map.addLayer({
        id,
        type: 'fill',
        source: id,
        paint: {
          'fill-color': s.color,
          'fill-opacity': fade ? 0 : s.fill,
          'fill-opacity-transition': { duration: fade ? 340 : 0 },
        },
      })
      layers.push(id)
      if (s.hatch) {
        hatch(map)
        map.addLayer({
          id: id + '-pattern',
          type: 'fill',
          source: id,
          paint: { 'fill-pattern': 'pm-hatch', 'fill-opacity': fade ? 0 : 1 },
        })
        layers.push(id + '-pattern')
      }
    }
    if (s.width > 0) {
      if (isRoute) {
        map.addLayer({
          id: id + '-base',
          type: 'line',
          source: id,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#fff', 'line-width': s.width + 2.8, 'line-opacity': 0.85 },
        })
        layers.push(id + '-base')
      }
      map.addLayer({
        id: id + '-line',
        type: 'line',
        source: id,
        minzoom: isRoad ? 16 : 0,
        layout: { 'line-join': 'round', 'line-cap': isRoute ? 'round' : 'butt' },
        paint: {
          'line-color': s.color,
          'line-width': s.width,
          'line-opacity': fade ? 0 : 1,
          'line-opacity-transition': { duration: fade ? 300 : 0 },
          ...(s.dashed ? { 'line-dasharray': isRoute ? [1.72, 1.92] : [3.5, 2.5] } : {}),
        },
      })
      layers.push(id + '-line')
      if (isRoad) {
        map.addLayer({
          id: id + '-arrows',
          type: 'symbol',
          source: id,
          minzoom: 16,
          layout: {
            'symbol-placement': 'line',
            'symbol-spacing': 65,
            'text-field': '> |',
            'text-font': ['Noto Sans Bold'],
            'text-size': 16,
            'text-keep-upright': false,
          },
          paint: { 'text-color': s.color, 'text-halo-color': '#fff', 'text-halo-width': 1 },
        })
        layers.push(id + '-arrows')
      }
    }
    if (ring && geometry.type === 'Polygon') {
      const pts = geometry.coordinates[0],
        mx = pts.reduce((a, p) => a + p[0], 0) / pts.length,
        my = pts.reduce((a, p) => a + p[1], 0) / pts.length
      for (const [offset, scale] of [
        [0, 0.94],
        [132, 0.982],
        [240, 1],
      ])
        pending.push(
          window.setTimeout(
            () => {
              const coordinates = geometry.coordinates.map((loop) =>
                loop.map(([x, y]) => [mx + (x - mx) * scale, my + (y - my) * scale]),
              )
              ;(map.getSource(id) as GeoJSONSource | undefined)?.setData({
                type: 'Feature',
                properties: {},
                geometry: { type: 'Polygon', coordinates },
              })
            },
            offset + (s.delay || 0),
          ),
        )
    }
    if (fade)
      pending.push(
        window.setTimeout(
          () => {
            if (!map.getLayer(id)) return
            map.setPaintProperty(id, 'fill-opacity', s.fill)
            if (s.hatch) map.setPaintProperty(id + '-pattern', 'fill-opacity', 1)
            if (s.width > 0) map.setPaintProperty(id + '-line', 'line-opacity', 1)
          },
          (s.delay || 0) + 32,
        ),
      )
    if (animateRoute) {
      const route = s.path as Position[],
        start = performance.now()
      const draw = (ts: number) => {
        const p = Math.max(0, Math.min(1, (ts - start) / 720)) * (route.length - 1),
          n = Math.floor(p),
          curr = route.slice(0, n + 1)
        if (n < route.length - 1)
          curr.push([
            route[n][0] + (route[n + 1][0] - route[n][0]) * (p - n),
            route[n][1] + (route[n + 1][1] - route[n][1]) * (p - n),
          ])
        ;(map.getSource(id) as GeoJSONSource | undefined)?.setData({
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: curr },
        })
        if (n < route.length - 1) frames.push(requestAnimationFrame(draw))
      }
      frames.push(requestAnimationFrame(draw))
    }
  })
  return () => {
    pending.forEach(clearTimeout)
    frames.forEach(cancelAnimationFrame)
    if (!map.style) return
    for (const id of layers.reverse()) if (map.getLayer(id)) map.removeLayer(id)
    for (const id of sources) if (map.getSource(id)) map.removeSource(id)
  }
}
