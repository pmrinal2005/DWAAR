// Last-resort Canvas2D renderer for devices without WebGL2. It uses the same
// OSM vector source, MapLibre projection and data-bound geometry as the GL view.
window.pmSoftware = (el, camera, zone, tileURL, dark, fail, pick) => {
  const gl = window.maplibregl
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  const entries = new Map()
  const events = new Map()
  const dpr = Math.min(devicePixelRatio, 2)
  const size = () => 512 * 2 ** zoom
  const fire = (type) => events.get(type)?.forEach((fn) => fn())
  let zoom = camera.zoom,
    center = gl.MercatorCoordinate.fromLngLat(camera.center)
  let shapes = [],
    width = 0,
    height = 0,
    drag,
    frame,
    disposed = false
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:pinch-zoom;cursor:grab'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'OpenStreetMap vector map')
  el.replaceChildren(canvas)
  function project(point) {
    const p = gl.MercatorCoordinate.fromLngLat(point)
    return new gl.Point((p.x - center.x) * size() + width / 2, (p.y - center.y) * size() + height / 2)
  }
  function request() {
    cancelAnimationFrame(frame)
    if (!disposed) frame = requestAnimationFrame(draw)
  }
  function mvt(x, y, z) {
    const url = tileURL(z, x, y)
    if (!entries.has(url)) {
      entries.set(url, null)
      fetch(url)
        .then((r) => {
          if (!r.ok) throw Error()
          return r.arrayBuffer()
        })
        .then((bytes) => {
          if (disposed) return
          const tile = window.pmVector.read(new Uint8Array(bytes))
          entries.set(url, tile.layers)
          if (entries.size > 80) entries.delete(entries.keys().next().value)
          request()
        })
        .catch(() => {
          if (!disposed) fail()
        })
    }
    return entries.get(url)
  }
  function line(points, fn) {
    points.forEach((p, i) => {
      const { x, y } = fn(p)
      if (i) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    })
  }
  function label(name, x, y, font = 11) {
    ctx.font = `600 ${font}px Geist, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.strokeStyle = dark ? '#15202a' : '#fff'
    ctx.lineWidth = 3
    ctx.strokeText(name, x, y)
    ctx.fillStyle = dark ? '#a6b5c8' : '#697381'
    ctx.fillText(name, x, y)
  }
  function draw() {
    const z = Math.min(14, Math.floor(zoom)),
      n = 2 ** z,
      unit = size() / n
    const x0 = center.x * n - width / (2 * unit),
      y0 = center.y * n - height / (2 * unit)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = dark ? '#15202a' : '#ecede8'
    ctx.fillRect(0, 0, width, height)
    const roads = new Map(),
      towns = new Map()
    for (let x = Math.floor(x0); x < x0 + width / unit; x++)
      for (let y = Math.floor(y0); y < y0 + height / unit; y++) {
        const data = mvt(x, y, z)
        if (!data) continue
        ctx.save()
        ctx.beginPath()
        ctx.rect((x - x0) * unit, (y - y0) * unit, unit + 0.5, unit + 0.5)
        ctx.clip()
        for (const key of [
          'landuse',
          'landcover',
          'park',
          'water',
          'building',
          'waterway',
          'transportation',
          'place',
        ]) {
          const layer = data[key]
          if (!layer) continue
          const convert = (p) => ({
            x: (x - x0 + p.x / layer.extent) * unit,
            y: (y - y0 + p.y / layer.extent) * unit,
          })
          for (let i = 0; i < layer.length; i++) {
            const f = layer.feature(i),
              cls = f.properties.class,
              paths = f.loadGeometry()
            if (key === 'place') {
              if (f.properties.name && paths[0]?.[0] && zoom < 14)
                towns.set(f.properties.name, convert(paths[0][0]))
            } else if (key === 'transportation') {
              if (cls === 'rail') continue
              const w =
                (['motorway', 'primary', 'trunk'].includes(cls)
                  ? 8
                  : ['secondary', 'tertiary'].includes(cls)
                    ? 5
                    : cls === 'minor'
                      ? 3.5
                      : 2.2) * Math.pow(1.46, zoom - 14)
              if (!roads.has(w)) roads.set(w, [])
              paths.forEach((p) => roads.get(w).push(p.map(convert)))
            } else {
              ctx.beginPath()
              paths.forEach((path) => line(path, convert))
              if (key === 'waterway') {
                ctx.strokeStyle = dark ? '#203e58' : '#b3d8f0'
                ctx.lineWidth = 2
                ctx.stroke()
                continue
              }
              const colors = {
                landuse: dark ? '#19282f' : '#e6e9e5',
                building: dark ? '#202e3c' : '#e1e3e6',
                water: dark ? '#203e58' : '#b3d8f0',
              }
              ctx.fillStyle = colors[key] || (dark ? '#19332f' : '#cde7c7')
              ctx.fill('evenodd')
            }
          }
        }
        ctx.restore()
      }
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    for (const casing of [true, false])
      for (const [w, paths] of roads) {
        ctx.beginPath()
        paths.forEach((p) => line(p, (point) => point))
        ctx.strokeStyle = casing ? (dark ? '#182631' : '#dadfdc') : dark ? '#334355' : '#fff'
        ctx.lineWidth = w + (casing ? 1.4 : 0)
        ctx.stroke()
      }
    towns.forEach(({ x, y }, name) => label(name, x, y, 13))
    if (zoom >= 12)
      zone.labels.forEach((l) => {
        const { x, y } = project(l.point)
        label(l.name.toUpperCase(), x, y, zoom > 13 ? 11 : 9)
      })
    for (const shape of shapes) {
      if (shape.key === 'road' && zoom < 16) continue
      ctx.save()
      ctx.beginPath()
      if (shape.path.type === 'Polygon') shape.path.coordinates.forEach((r) => line(r, project))
      else line(shape.path, project)
      if (shape.fill) {
        ctx.globalAlpha = shape.fill
        ctx.fillStyle = shape.color
        ctx.fill('evenodd')
        ctx.globalAlpha = 1
      }
      if (shape.key === 'route') {
        ctx.lineWidth = shape.width + 2.8
        ctx.strokeStyle = '#fff'
        ctx.stroke()
      }
      if (shape.width) {
        ctx.lineWidth = shape.width
        ctx.strokeStyle = shape.color
        if (shape.dashed) ctx.setLineDash(shape.key === 'route' ? [9, 9] : [6, 5])
        ctx.stroke()
      }
      if (shape.hatch) {
        ctx.clip()
        ctx.beginPath()
        for (let i = -height; i < width; i += 7) {
          ctx.moveTo(i, height)
          ctx.lineTo(i + height, 0)
        }
        ctx.stroke()
      }
      ctx.restore()
    }
    fire('move')
  }
  function moveTo(options) {
    if (options.zoom != null) zoom = Math.max(8, Math.min(19, options.zoom))
    if (options.center) center = gl.MercatorCoordinate.fromLngLat(options.center)
    request()
    fire('move')
    fire('zoomend')
  }
  function resize() {
    width = el.clientWidth
    height = el.clientHeight
    canvas.width = width * dpr
    canvas.height = height * dpr
    fire('resize')
    request()
  }
  resize()
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, y: e.clientY, cx: center.x, cy: center.y }
  }
  canvas.onpointermove = (e) => {
    if (!drag) return
    center.x = drag.cx - (e.clientX - drag.x) / size()
    center.y = drag.cy - (e.clientY - drag.y) / size()
    request()
  }
  canvas.onpointerup = (e) => {
    if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) {
      const pos = new gl.MercatorCoordinate(
        center.x + (e.offsetX - width / 2) / size(),
        center.y + (e.offsetY - height / 2) / size(),
      )
      pick(pos.toLngLat().toArray())
    }
    drag = null
  }
  canvas.onpointercancel = () => {
    drag = null
  }
  canvas.onkeydown = (e) => {
    if (e.key === '+' || e.key === '-') moveTo({ zoom: zoom + (e.key === '+' ? 1 : -1) })
    if (e.key.startsWith('Arrow')) {
      e.preventDefault()
      center.x += (e.key === 'ArrowRight' ? 40 : e.key === 'ArrowLeft' ? -40 : 0) / size()
      center.y += (e.key === 'ArrowDown' ? 40 : e.key === 'ArrowUp' ? -40 : 0) / size()
      request()
    }
  }
  return {
    project,
    resize,
    renderVectors(v) {
      shapes = v
      request()
    },
    getZoom: () => zoom,
    isMoving: () => !!drag,
    isRotating: () => false,
    isZooming: () => false,
    jumpTo: moveTo,
    flyTo: moveTo,
    resetNorth: request,
    zoomIn: () => moveTo({ zoom: zoom + 1 }),
    zoomOut: () => moveTo({ zoom: zoom - 1 }),
    on(name, handler) {
      if (!events.has(name)) events.set(name, new Set())
      events.get(name).add(handler)
    },
    off(name, fn) {
      events.get(name)?.delete(fn)
    },
    remove() {
      disposed = true
      cancelAnimationFrame(frame)
      entries.clear()
      canvas.remove()
    },
  }
}
