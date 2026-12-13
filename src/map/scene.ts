import type { ReactNode } from 'react'
import type {
  Anchor,
  Exact,
  Gap,
  Payloads,
  Polygon,
  Position,
  Proposal,
  Result,
  Source,
  Zone,
} from '../data/contracts'
import { polygons } from '../data/contracts'
import { circle } from '../data/geo'

export const layerNames = {
  boundary: 'Search Boundary',
  broader: 'Broader',
  core: 'Core',
  exclusions: 'Hard exclusions',
  branches: 'Alternate branches',
  anchor: 'Anchors / landmarks',
  entrance: 'Delivery Entrance',
  stop: 'Vehicle Stop',
  reference: 'Area Reference',
  pin: 'Gate DIGIPIN',
  road: 'Directed road edges',
  route: 'Ordered waypoints',
  zone: 'Coverage zone',
  heat: 'Coverage gap demand',
}
export type LayerKey = keyof typeof layerNames
export type MapProps = {
  mode?: 'work' | 'overview' | 'mini' | 'hub' | 'pick' | 'compare' | 'diff' | 'card'
  result?: Result | Exact
  gap?: Gap
  proposal?: Proposal
  cells?: Payloads['gaps']['cells']
  source?: Source
  marker?: Position
  onPick?: (p: Position) => void
  onCandidate?: (index: number) => void
  highlight?: string
  baseline?: Position
  showBaseline?: boolean
  children?: ReactNode
  className?: string
  focus?: Position
  label?: string
  onExpand?: () => void
}
export type Shape = {
  key: LayerKey
  path: Position[] | Polygon
  color: string
  width: number
  fill?: number
  dashed?: boolean
  hatch?: boolean
  delay?: number
}
export type Pin = {
  position: Position
  type:
    | 'number'
    | 'main'
    | 'landmark'
    | 'stop'
    | 'entrance'
    | 'branch'
    | 'candidate'
    | 'person'
    | 'ghost'
    | 'baseline'
    | 'location'
    | 'cluster'
    | 'crosshair'
    | 'gate'
  name: string
  text?: string
  anchor?: Anchor
  status?: string
  id?: string
  index?: number
}
export type Scene = { pins: Pin[]; shapes: Shape[]; bounds: Position[]; description: string; noArea: boolean }
export function makeScene(props: MapProps, zone: Zone, hidden: Set<LayerKey>, dark: boolean): Scene {
  const { mode, result: r, proposal, gap, cells, marker, baseline, showBaseline, highlight } = props
  const color = dark ? '#719aff' : '#3469fe',
    rose = '#ef496b',
    ink = dark ? '#e6e8ed' : '#121620'
  const shapes: Shape[] = [],
    pins: Pin[] = [],
    bounds: Position[] = []
  const noArea = r?.reason_code === 'CONTRADICTORY_CONSTRAINTS'
  if (r?.status === 'UNRESOLVABLE' || r?.status === 'TEMPORARILY_UNAVAILABLE')
    return { pins, shapes, bounds, description: r.reason_code, noArea }
  const compact = mode === 'overview' || mode === 'compare'
  function draw(s: Shape) {
    if (!hidden.has(s.key)) shapes.push({ ...s, width: s.width + (highlight === s.key ? 2 : 0) })
  }
  if (!compact && mode !== 'mini') {
    const outside: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [180, 0],
          [180, 83],
          [0, 83],
          [0, 0],
        ],
        ...zone.boundary.coordinates,
      ],
    }
    draw({ key: 'zone', path: outside, width: 0, fill: 0.1, color: '#1d2d50' })
    draw({ key: 'zone', path: zone.boundary, width: 2, dashed: true, color })
  }
  const landmark = (a: Anchor) => {
    if (!hidden.has('anchor'))
      pins.push({ position: a.point, type: 'landmark', anchor: a, status: a.status, name: a.name })
  }
  const description = [zone.name]
  if (r) {
    if (r.anchor) description.push(r.anchor.name)
    description.push(...r.waypoints.map((x) => x.name))
    if (r.status === 'RESOLVED' && r.rings && r.center) {
      const rings = r.rings
      polygons(rings.boundary).forEach((p) => bounds.push(...p.coordinates[0]))
      for (const [key, fill, width, delay] of [
        ['boundary', 0.08, 1.8, 0],
        ['broader', 0.18, 1.5, 220],
        ['core', 0.35, 2, 440],
      ] as const) {
        for (const path of polygons(rings[key]))
          draw({ key, path, width, color, fill, delay, dashed: key === 'boundary' })
      }
      description.push(
        ...rings.areas.map((a, i) => `${['Core', 'Broader', 'Search Boundary'][i]}: ${a} square meters`),
      )
      if (!compact) {
        if (r.entrance?.point && !hidden.has('entrance') && (!r.digipin || hidden.has('pin')))
          pins.push({
            name: 'Delivery Entrance',
            position: r.entrance.point,
            type: 'entrance',
            status: r.entrance.status,
          })
        if (r.stop?.point && !hidden.has('stop') && (!r.anchor?.source || r.stop.status !== 'unknown'))
          pins.push({ name: 'Vehicle Stop', position: r.stop.point, type: 'stop', status: r.stop.status })
      }
      const gate =
        r.reason_code === 'EXACT_GATE_VERIFIED' &&
        r.entrance?.status === 'verified' &&
        !!r.entrance.evidence &&
        !!r.digipin
      // The live source already paints a precise pin here. Avoid covering its
      // provenance ring with a number, truck and crosshair at the same location.
      const coincident =
        r.anchor?.source &&
        Math.hypot(r.center[0] - r.anchor.point[0], r.center[1] - r.anchor.point[1]) < 0.00018
      if ((!coincident || gate || hidden.has('anchor')) && !hidden.has(gate ? 'pin' : 'reference'))
        pins.push({
          name: gate ? 'Verified entrance' : 'Area Reference',
          type: compact ? 'main' : gate ? 'gate' : 'crosshair',
          position: gate ? r.entrance!.point! : r.center,
          status: rings.areas[0] < 50 ? 'Tight match' : undefined,
        })
    }
    if (r.status === 'RESOLVED') {
      if (r.route.length > 1) {
        bounds.push(...r.route)
        if (!compact)
          for (const road of r.roads) draw({ key: 'road', path: road, width: 1.7, color: '#6674ac' })
        draw({
          key: 'route',
          path: r.route,
          color: noArea ? rose : color,
          width: compact ? 4.3 : 5,
          dashed: true,
          delay: 0,
        })
        if (!noArea && !hidden.has('route'))
          r.waypoints.forEach((node, i) => {
            if (r.anchor?.source && String(node.point) === String(r.anchor.point)) return
            pins.push({
              name: node.name,
              type: 'number',
              text: String(i + 1),
              position: node.point,
              anchor: i === 0 && !r.anchor?.source ? r.anchor : undefined,
              index: i,
            })
          })
      }
      if (!compact && r.anchor && !r.anchor.source && hidden.has('route')) landmark(r.anchor)
    }
    if (r.status === 'NEEDS_CLARIFICATION' && 'clarification' in r) {
      r.clarification?.candidates.forEach((c, i) => {
        bounds.push(c.point)
        if (!r.branches.length)
          pins.push({
            type: 'candidate',
            name: c.label,
            id: c.id,
            index: i,
            position: c.point,
            text: String(i + 1),
          })
      })
      r.branches.forEach((b, i) => {
        bounds.push(...b.region.coordinates[0])
        description.push('Alternate branch ' + b.label)
        draw({
          key: 'branches',
          path: b.region,
          width: 1.6,
          fill: 0.22,
          color: ['#9460ff', '#09ac9c', '#f39328'][i % 3],
        })
        if (!hidden.has('branches'))
          pins.push({
            type: 'branch',
            position: b.center,
            name: b.label,
            id: r.clarification?.candidate_ids[i],
            index: i,
            text: b.label,
          })
      })
    }
    if (r.status === 'RESOLVED')
      r.exclusions.forEach((area) => {
        bounds.push(...area.coordinates[0])
        description.push('Hard exclusion applies')
        draw({
          key: 'exclusions',
          path: area,
          width: 1.7,
          color: rose,
          hatch: true,
          fill: 0.13,
          delay: noArea ? 0 : 600,
        })
      })
    if (!bounds.length && r.center) bounds.push(r.center)
  } else {
    if (!cells && !proposal && mode !== 'pick') zone.anchors.filter((a) => !a.source).forEach(landmark)
    if (cells && !proposal) {
      const max = Math.max(...cells.map((c) => c.demand), 1)
      cells.forEach((c) => {
        if (c.zone === zone.name)
          draw({
            key: 'heat',
            path: c.region,
            width: 1.5,
            color: '#5b54ec',
            fill: 0.12 + (0.58 * c.demand) / max,
          })
      })
    }
    if (gap?.point) {
      bounds.push(gap.point)
      draw({ key: 'boundary', path: circle(gap.point, 270), color, width: 2, fill: 0.08, dashed: true })
      pins.push({ name: gap.name, position: gap.point, type: 'main' })
    }
    if (proposal) {
      const { before, after, duplicates } = proposal
      const group = mode === 'diff' || before ? [...(before ? [before.point] : [])] : []
      if (before) pins.push({ type: 'ghost', position: before.point, name: 'Before: ' + before.name })
      if (mode !== 'diff')
        duplicates.forEach((d) => {
          group.push(d.point)
          pins.push({ position: d.point, type: 'landmark', name: d.name })
        })
      for (const point of group)
        draw({ key: 'route', path: [after.point, point], width: 3.5, dashed: true, color: ink })
      pins.push({ position: after.point, type: 'main', name: after.name })
      bounds.push(after.point, ...group)
    }
    if (marker) {
      pins.push({ name: props.label || 'Selected location', position: marker, type: 'main' })
      bounds.push(marker)
    }
    const person = proposal?.teammate || gap?.teammate
    const location = proposal?.after.point || gap?.point
    if (mode === 'hub' && location && person)
      pins.push({ type: 'person', position: location, name: person.name })
    if (!bounds.length && mode !== 'mini') bounds.push(zone.center)
  }
  if (baseline) {
    bounds.push(baseline)
    if (showBaseline) {
      shapes.length = 0
      pins.length = 0
      pins.push({ position: baseline, type: 'baseline', name: 'Baseline pin' })
    }
  }
  return { pins, shapes, bounds, description: description.join('. '), noArea: !!noArea }
}

export function camera(
  { bounds }: Scene,
  zone: Zone,
  mode: MapProps['mode'],
  width: number,
  height: number,
  mobile: boolean,
) {
  let center = zone.center,
    zoom = mode === 'mini' ? 11.8 : mode === 'hub' ? 12.25 : 12.6
  if (bounds.length > 0) {
    const x = bounds.map((p) => p[0]),
      y = bounds.map((p) => p[1])
    const dx = Math.max(...x) - Math.min(...x),
      dy = Math.max(...y) - Math.min(...y)
    if (dx + dy < 0.00001) {
      center = bounds[0]
      if (String(center) !== String(zone.center)) zoom = mode === 'hub' ? 13.5 : 15.5
    } else {
      const overview = mode === 'overview',
        bottom = !mobile && mode === 'hub' ? 115 : 0
      const vh = Math.max(height - bottom, 100)
      const extra = mode === 'work' && !mobile && width > 760 ? 175 : 0
      const cw = Math.max(120, width - extra)
      const factor = Math.min(
        (cw * (overview ? 0.68 : mode === 'hub' ? 0.61 : 0.72)) / Math.max(dx, 0.0001),
        (vh * 0.58 * Math.cos((zone.center[1] * Math.PI) / 180)) / Math.max(dy, 0.0001),
      )
      zoom = Math.min(17, Math.max(10, Math.log2((factor * 360) / 512)))
      const scale = (512 * 2 ** zoom) / 360
      center = [
        Math.min(...x) + dx / 2 + extra / 2 / scale,
        Math.min(...y) +
          dy / 2 -
          ((bottom / 2 + (overview && width > 410 ? 17 : 0)) / scale) *
            Math.cos((zone.center[1] * Math.PI) / 180),
      ]
    }
  }
  return { center, zoom }
}
