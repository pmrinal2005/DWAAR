import { t } from '../ui/messages'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Map as GLMap } from 'maplibre-gl'
import {
  ChevronDown,
  Compass,
  Crosshair,
  DoorOpen,
  Focus,
  Info,
  Landmark,
  Layers,
  LocateFixed,
  MapPin,
  MapPinCheck,
  Maximize2,
  Minus,
  Navigation,
  Plus,
  Search,
  Truck,
  X,
  type LucideIcon,
} from 'lucide-react'
import { config, useRepo } from '../data/client'
import type { Anchor, Position } from '../data/contracts'
import { useApp } from '../ui/context'
import { formatDate, langOf, loadScript, reduced } from '../utils/browser'
import { Avatar, IconButton, Link, ModalView, Popover, Provenance, Skeleton } from '../ui/base'
import { layerNames, makeScene, camera, type LayerKey, type MapProps, type Pin } from './scene'
import { styleFor, tileUrl, transformRequest } from './style'
import { paintScene } from './paint'
import { showAnchors } from './anchors'

type GL = typeof import('maplibre-gl')
function maplibre() {
  return (window as unknown as { maplibregl: GL }).maplibregl
}
async function loadMap() {
  if (!document.getElementById('maplibre-css')) {
    const css = document.createElement('link')
    css.id = 'maplibre-css'
    css.rel = 'stylesheet'
    css.href = '/vendor/maplibre-gl.css'
    document.head.append(css)
  }
  if (!maplibre()) await loadScript('/vendor/maplibre-gl.js')
  return maplibre()
}
export function RingLegend({ full = false }: { full?: boolean }) {
  return (
    <div className={'map-legend ' + (full ? 'detailed' : '')}>
      <span>
        <i className="core" />
        {t('Core')}
      </span>
      <span>
        <i className="broader" />
        {t('Broader')}
      </span>
      <span>
        <i className="boundary" />
        {t('Search Boundary')}
      </span>
      {full && (
        <>
          <span>
            <i className="exclusion" />
            {t('Hard exclusions')}
          </span>
          <span>
            <b>A/B/C</b> {t('Alternate branches')}
          </span>
          <span>
            <DoorOpen /> {t('Delivery Entrance')}
          </span>
          <span>
            <Truck /> {t('Vehicle Stop')}
          </span>
          <span>
            <Crosshair /> {t('Area Reference')}
          </span>
          <span>
            <MapPinCheck /> {t('Verified entrance')}
          </span>
        </>
      )}
    </div>
  )
}
function AnchorPopup({ anchor, close }: { anchor: Anchor; close: () => void }) {
  const { draft } = useApp(),
    obs = useRepo('observations'),
    cards = useRepo('cards')
  const card = cards.data?.find((c) => c.tier === 'Exact' && c.anchor?.name === anchor.name)
  const days = anchor.last_verified ? (Date.now() - Date.parse(anchor.last_verified)) / 86400000 : Infinity
  return (
    <div className="anchor-popup glass">
      <div className="between">
        <Provenance source={obs.source} />
        <IconButton className="tiny" label={t('Close')} icon={X} onClick={close} />
      </div>
      <h3 lang={anchor.lang}>{anchor.name}</h3>
      <div className="wrap-row">
        <span className="chip info">{anchor.status}</span>
        {anchor.aliases.map((n) => (
          <span className="chip" lang={langOf(n)} key={n}>
            {n}
          </span>
        ))}
      </div>
      <small>
        {anchor.last_verified ? 'Last verified ' + formatDate(anchor.last_verified) : 'Not yet verified'}
      </small>
      <progress max="1" value={2 ** (-days / anchor.half_life_days)} aria-label={t('Evidence freshness')} />
      <div className="row">
        {card && (
          <Link className="text-link" href={'/c/' + card.id}>
            {t('View on card')}
          </Link>
        )}
        <button className="text-link" onClick={() => draft({ anchor, source: obs.source })}>
          {t('Propose edit')}
        </button>
      </div>
    </div>
  )
}
function Markers({
  pins,
  map,
  onPin,
  active,
  selected,
  highlight,
  preview,
  zoom,
}: {
  pins: Pin[]
  map: GLMap
  onPin: (p: Pin) => void
  active?: string
  selected?: Anchor
  highlight?: string
  preview: boolean
  zoom: number
}) {
  const root = useRef<HTMLDivElement>(null)
  const clustered: Pin[] = []
  for (const pin of pins) {
    if (pin.type !== 'landmark' || zoom >= 13.5) {
      clustered.push(pin)
      continue
    }
    const prev = clustered.find(
      (p) =>
        (p.type === 'landmark' || p.type === 'cluster') &&
        map.project(p.position).dist(map.project(pin.position)) < 35,
    )
    if (!prev) clustered.push({ ...pin })
    else {
      prev.type = 'cluster'
      prev.text = String(Number(prev.text || 1) + 1)
      prev.name = `${prev.text} landmarks`
    }
  }
  useEffect(() => {
    const draw = () => {
      if (!root.current) return
      clustered.slice(0, 100).forEach((p, i) => {
        const el = root.current?.children.item(i) as HTMLElement
        if (!el) return
        const pos = map.project(p.position)
        el.style.transform = `translate3d(${pos.x}px,${pos.y}px,0)`
      })
    }
    draw()
    map.on('move', draw)
    map.on('resize', draw)
    return () => {
      map.off('move', draw)
      map.off('resize', draw)
    }
  })
  return (
    <div ref={root} className="map-markers">
      {clustered.slice(0, 100).map((p, i) => {
        const focused =
          p.name === active ||
          (p.anchor?.name === selected?.name && !!p.anchor) ||
          (p.id && p.id === highlight) ||
          (highlight === 'anchor' && p.anchor) ||
          (highlight === 'core' && ['crosshair', 'main', 'gate'].includes(p.type))
        const Icon: LucideIcon =
          (
            {
              stop: Truck,
              entrance: DoorOpen,
              gate: MapPinCheck,
              landmark: Landmark,
              crosshair: Crosshair,
              location: Navigation,
            } as Record<string, LucideIcon>
          )[p.type] || MapPin
        return (
          <div
            className={'marker-spot ' + p.type + (p.type === 'branch' ? ' choice-' + p.text : '')}
            key={p.type + i}
          >
            <button
              type="button"
              className={`pin ${p.type} ${p.status || ''} ${focused ? 'focused' : ''} ${preview ? 'compact' : ''}`}
              aria-label={p.name}
              title={p.name + (p.status ? ' · ' + p.status : '')}
              onClick={() => onPin(p)}
            >
              {p.type === 'person' ? <Avatar name={p.name} index={1} /> : p.text || <Icon size={18} />}{' '}
              {p.type === 'crosshair' && <span>{t('Area Reference')}</span>}
            </button>
          </div>
        )
      })}
    </div>
  )
}
function DescribedArea({ children, description }: { description: string; children: ReactNode }) {
  return (
    <div role="region" aria-label={t('Map')} className="map-stage">
      <span className="sr-only">
        {t('Describe this area:')} {description}
      </span>
      {children}
    </div>
  )
}
export default function MapView(props: MapProps) {
  const { theme, zone, open, mobile, notify, demo } = useApp()
  const observations = useRepo('observations')
  const { mode = 'work', result: r, source, highlight, onPick, onCandidate, focus, children } = props
  const [map, setMap] = useState<GLMap>(),
    [failed, setFailed] = useState(false),
    [ready, setReady] = useState(false)
  const [hidden, setHidden] = useState<Set<LayerKey>>(new Set()),
    [zoom, setZoom] = useState(13),
    [anchor, setAnchor] = useState<Anchor>(),
    [locating, setLocating] = useState(false),
    [me, setMe] = useState<Position>(),
    [expanded, expand] = useState(false)
  const host = useRef<HTMLDivElement>(null),
    frame = useRef<HTMLDivElement>(null),
    cameraMemo = useRef(''),
    pick = useRef(onPick),
    sceneId = useRef('')
  const mini = mode === 'mini',
    overview = mode === 'overview',
    work = mode === 'work' || mode === 'hub',
    small = mini || mode === 'compare' || mode === 'diff' || mode === 'pick',
    dark = theme === 'dark'
  const scene = useMemo(
    () => (zone ? makeScene(props, zone, hidden, dark) : null),
    [
      zone,
      dark,
      mode,
      r,
      hidden,
      props.proposal,
      props.gap,
      props.cells,
      props.marker,
      props.baseline,
      props.showBaseline,
      highlight,
    ],
  )
  const current = useRef(scene),
    dragging = useRef(false)
  current.current = scene
  pick.current = onPick
  const key = [r?.id, props.gap?.id, props.proposal?.id, zone?.name, props.marker?.join(',')].join('-')
  const refit = useCallback(
    (instant = false) => {
      const view = current.current,
        el = host.current
      if (!view || !el || !zone || !map || dragging.current || map.isRotating()) return
      if (r?.status === 'RESOLVED' && r.bbox && (mode === 'work' || overview) && !('renderVectors' in map)) {
        const width = el.offsetWidth,
          height = el.offsetHeight
        if (width > 180 && height > 150) {
          const padding =
            !mobile && width >= 520 && height >= 240
              ? { top: 80, left: 360, bottom: 110, right: 80 }
              : { top: Math.min(60, height / 4), left: 32, bottom: Math.min(92, height / 3), right: 72 }
          map.fitBounds(r.bbox, { padding, maxZoom: 17, duration: instant || reduced() ? 0 : 620 })
          return
        }
      }
      const next = camera(view, zone, mode, el.offsetWidth, el.offsetHeight, mobile)
      if (instant || reduced()) map.jumpTo(next)
      else map.flyTo({ ...next, duration: 700, essential: false })
    },
    [map, mode, zone, mobile, r, overview],
  )
  useEffect(() => {
    const el = host.current
    if (!el || !zone) return
    let live = true,
      instance: GLMap | undefined,
      ro: ResizeObserver | undefined
    setReady(false)
    setFailed(false)
    setMap(undefined)
    loadMap()
      .then((gl) => {
        if (!live || !current.current) return
        const initial = camera(current.current, zone, mode, el.offsetWidth, el.offsetHeight, mobile)
        const m = new gl.Map({
          container: el,
          style: styleFor(dark, zone, !demo),
          ...initial,
          minZoom: 6,
          maxZoom: 20,
          attributionControl: false,
          transformRequest,
          interactive: mode !== 'compare',
          cooperativeGestures: !work && mode !== 'pick',
          scrollZoom: work || mode === 'pick',
          dragRotate: work,
          renderWorldCopies: false,
          fadeDuration: 120,
          canvasContextAttributes: { antialias: true },
          locale: { 'CooperativeGesturesHandler.MobileHelpMessage': 'Use two fingers to move the map' },
        })
        instance = m
        setZoom(initial.zoom)
        setMap(m)
        cameraMemo.current = ''
        if (work) m.addControl(new gl.ScaleControl({ maxWidth: 85 }), 'bottom-left')
        m.on('style.load', () => {
          if (live) setReady(true)
        })
        m.on('error', (e) => {
          if (live && !e.error?.message?.includes('glyph')) setFailed(true)
        })
        m.on('zoomend', () => {
          if (live) setZoom(m.getZoom())
        })
        m.on('dragstart', () => {
          dragging.current = true
        })
        m.on('dragend', () => {
          dragging.current = false
        })
        m.on('click', (e) => {
          setAnchor(undefined)
          pick.current?.([e.lngLat.lng, e.lngLat.lat])
        })
        ro = new ResizeObserver(() => {
          if (!live) return
          m.resize()
          if (!m.isMoving() && small && current.current) {
            m.jumpTo(camera(current.current, zone, mode, el.offsetWidth, el.offsetHeight, mobile))
          }
        })
        ro.observe(el)
      })
      .catch(async () => {
        if (!live || !current.current) return
        try {
          await Promise.all(['/vendor/vector.js', '/vendor/renderer.js'].map(loadScript))
          if (!live || !current.current) return
          const initial = camera(current.current, zone, mode, el.offsetWidth, el.offsetHeight, mobile)
          const { pmSoftware } = window as unknown as {
            pmSoftware: (
              el: HTMLElement,
              c: typeof initial,
              z: typeof zone,
              url: typeof tileUrl,
              d: boolean,
              fail: () => void,
              pick: (p: Position) => void,
            ) => GLMap
          }
          const m = pmSoftware(
            el,
            initial,
            zone,
            tileUrl,
            dark,
            () => setFailed(true),
            (p) => pick.current?.(p),
          )
          instance = m
          setMap(m)
          setZoom(initial.zoom)
          setReady(true)
          cameraMemo.current = key
          m.on('zoomend', () => setZoom(m.getZoom()))
          ro = new ResizeObserver(() => m.resize())
          ro.observe(el)
        } catch {
          if (live) setFailed(true)
        }
      })
    return () => {
      live = false
      ro?.disconnect()
      instance?.remove()
    }
  }, [zone?.name, dark, mode, demo])
  useEffect(() => {
    if (!map || !ready || !scene) return
    if (cameraMemo.current !== key) {
      setAnchor(undefined)
      refit()
      cameraMemo.current = key
    }
    const dispose = paintScene(map, scene.shapes, sceneId.current !== key, !!r?.bbox)
    sceneId.current = key
    return dispose
  }, [map, ready, scene, key, refit])
  useEffect(() => {
    if (!map || !ready || !host.current || (!overview && mode !== 'work')) return
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => refit(true))
    })
    observer.observe(host.current)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [map, ready, overview, mode, refit])
  const abstained = r?.status === 'UNRESOLVABLE' || r?.status === 'TEMPORARILY_UNAVAILABLE'
  useEffect(() => {
    if (!map || !ready || hidden.has('anchor') || abstained || observations.source !== 'Live' || mini) return
    return showAnchors(map, observations.data ?? [], r?.anchor, setAnchor)
  }, [map, ready, hidden, abstained, observations, r?.anchor, mini])
  const pan = useCallback(
    (position: Position, atZoom = 16) => {
      if (!map || dragging.current || map.isRotating()) return
      map.flyTo({ center: position, zoom: atZoom, duration: reduced() ? 0 : 640 })
    },
    [map],
  )
  useEffect(() => {
    if (focus && ready) pan(focus)
  }, [focus?.join(','), ready, pan])
  useEffect(() => {
    if (!map || !work) return
    const handler = (e: Event) => {
      const next = (e as CustomEvent<Anchor>).detail
      setAnchor(next)
      pan(next.point, 15)
    }
    window.addEventListener('pm-anchor', handler)
    return () => window.removeEventListener('pm-anchor', handler)
  }, [map, work, pan])
  useEffect(() => {
    const exit = () => {
      if (!document.fullscreenElement) expand(false)
    }
    document.addEventListener('fullscreenchange', exit)
    return () => document.removeEventListener('fullscreenchange', exit)
  }, [])
  const full = () => {
    if (props.onExpand) return props.onExpand()
    if (expanded) {
      expand(false)
      if (document.fullscreenElement) void document.exitFullscreen()
    } else {
      expand(true)
      void frame.current?.requestFullscreen?.().catch(() => {})
    }
  }
  const pinClick = (p: Pin) => {
    if (p.type === 'cluster') return pan(p.position, zoom + 2)
    if (p.anchor) {
      setAnchor(p.anchor)
      if (!small) pan(p.position, Math.max(14.4, zoom))
      return
    }
    if (p.id && p.index != null) onCandidate?.(p.index)
    if (p.type === 'main' && overview) return refit()
    pan(p.position, Math.max(zoom, 15.8))
    notify({ text: p.name, type: 'info' })
  }
  const locate = () => {
    setLocating(false)
    if (!navigator.geolocation) return notify({ text: 'Location is unavailable.', type: 'error' })
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const point: Position = [coords.longitude, coords.latitude]
        setMe(point)
        pan(point)
      },
      () => notify({ text: 'Location unavailable. Check browser permissions.', type: 'error' }),
      { timeout: 12000 },
    )
  }
  if (!scene || !zone) return <Skeleton height={180} />
  const pins: Pin[] = [...scene.pins]
  if (
    map &&
    'renderVectors' in map &&
    observations.source === 'Live' &&
    !hidden.has('anchor') &&
    !abstained
  ) {
    for (const a of observations.data ?? []) {
      pins.push({ type: 'landmark', name: a.name, position: a.point, anchor: a, status: a.source })
    }
  }
  if (me && !abstained) pins.push({ position: me, name: 'Your location', type: 'location' })
  const toggles = Object.entries(layerNames).filter(([key]) => key !== 'heat' || mode === 'hub') as [
    LayerKey,
    string,
  ][]
  return (
    <div
      className={`map-view map-${mode} ${expanded ? 'expanded' : ''} ${props.className || ''}`}
      ref={frame}
    >
      <DescribedArea description={scene.description}>
        <div className="map-host" ref={host} />
        {!ready && !failed && <div className="map-loading skeleton" />}
        {failed && <span className="map-failed">{t('Basemap unavailable')}</span>}
        {!demo && !failed && observations.error && (
          <span className="map-failed">Public anchors unavailable</span>
        )}
        {map && (
          <Markers
            pins={pins}
            map={map}
            onPin={pinClick}
            selected={anchor}
            highlight={highlight}
            preview={mini}
            zoom={zoom}
          />
        )}
        {!abstained && anchor && <AnchorPopup anchor={anchor} close={() => setAnchor(undefined)} />}
        {scene.noArea && <span className="chip bad no-area">{t('No feasible area')}</span>}
        {source && work && (
          <div className="map-source">
            <Provenance source={source} />
          </div>
        )}
        {!small && (
          <div className="map-buttons">
            {work && (
              <div className="map-btn-group">
                <IconButton label={t('Search landmarks')} icon={Search} onClick={() => open('anchors')} />
                <IconButton label={t('Locate me')} icon={LocateFixed} onClick={() => setLocating(true)} />
              </div>
            )}
            <div className="map-btn-group">
              <Popover
                className="layer-control"
                label={t('Map layers')}
                buttonClass="icon-btn"
                trigger={<Layers size={18} />}
                stay
              >
                <div className="layer-options">
                  <div className="between">
                    <h3>{t('Map layers')}</h3>
                    <button className="text-link" onClick={() => setHidden(new Set())}>
                      {t('Reset')}
                    </button>
                  </div>
                  {toggles.map(([k, label]) => (
                    <label key={k} className="check">
                      <input
                        type="checkbox"
                        checked={!hidden.has(k)}
                        onChange={() => {
                          const copy = new Set(hidden)
                          if (hidden.has(k)) copy.delete(k)
                          else copy.add(k)
                          setHidden(copy)
                        }}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </Popover>
              {work && <IconButton label={t('Recenter result')} icon={Focus} onClick={() => refit()} />}
            </div>
            <div className="map-btn-group zoom-control">
              <IconButton
                label={t('Zoom in')}
                icon={Plus}
                onClick={() => map?.zoomIn({ duration: reduced() ? 0 : 220 })}
              />
              <IconButton
                label={t('Zoom out')}
                icon={Minus}
                onClick={() => map?.zoomOut({ duration: reduced() ? 0 : 220 })}
              />
            </div>
            {work && (
              <div className="map-btn-group auxiliary">
                <IconButton label={t('Reset north')} icon={Compass} onClick={() => map?.resetNorth()} />
                {!mobile && (
                  <IconButton label={t('Toggle fullscreen')} icon={expanded ? X : Maximize2} onClick={full} />
                )}
              </div>
            )}
          </div>
        )}
        {(mini || (overview && expanded)) && (
          <IconButton
            label={expanded ? 'Exit fullscreen' : 'Expand map'}
            icon={expanded ? X : Maximize2}
            className="map-expand box"
            onClick={full}
          />
        )}
        {overview && (
          <div className="floating-legend">
            <RingLegend />
          </div>
        )}
        {(work || overview || mode === 'card') && (
          <Popover
            stay
            align="left"
            className="legend-control up"
            buttonClass="legend-trigger"
            label={t('Map legend and area description')}
            trigger={
              <>
                <Info size={16} />
                {!overview && (
                  <>
                    {t('Legend')}
                    <ChevronDown size={14} />
                  </>
                )}
              </>
            }
          >
            <div className="p-2 stack">
              <RingLegend full />
              <details>
                <summary>{t('Describe this area')}</summary>
                <p className="small-text">{scene.description}</p>
              </details>
            </div>
          </Popover>
        )}
        {children}
        <div className="attribution">
          {config.attribution || (
            <>
              <a href="https://openfreemap.org" target="_blank" rel="noreferrer">
                {t('OpenFreeMap')}
              </a>{' '}
              ·{' '}
              <a href="https://openmaptiles.org" target="_blank" rel="noreferrer">
                {t('© OpenMapTiles')}
              </a>
            </>
          )}{' '}
          ·{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            {t('© OpenStreetMap contributors')}
          </a>
        </div>
      </DescribedArea>
      {locating && (
        <ModalView title={t('Use your location?')} onClose={() => setLocating(false)}>
          <div className="stack">
            <p>
              {t(
                'Center this map on your device. Your location stays here and is never submitted with a request.',
              )}
            </p>
            <button className="btn primary" onClick={locate}>
              <LocateFixed />
              {t('Continue')}
            </button>
          </div>
        </ModalView>
      )}
    </div>
  )
}
