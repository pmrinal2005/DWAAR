import { polygons as parts, type Card, type Exact, type Position } from '../data/contracts'
import { codeLabel, verified } from './Handoff'
import { download } from '../utils/browser'
import { shareWarning, t } from './messages'

function escape(text: string) {
  return text.replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
}
// A tile-free schematic. Geometry goes through a numeric projection, never raw markup.
function drawing(card: Exact, active: number, focus?: Position) {
  const { route, rings, center } = card
  const pts = [...route, ...(rings ? parts(rings.boundary).flatMap((p) => p.coordinates[0]) : []), center]
  const lons = pts.map((p) => p[0]),
    lats = pts.map((p) => p[1])
  const minX = Math.min(...lons),
    minY = Math.min(...lats),
    maxX = Math.max(...lons),
    maxY = Math.max(...lats)
  const scale = Math.min(286 / Math.max(0.0001, maxX - minX), 158 / Math.max(0.0001, maxY - minY))
  const project = ([x, y]: Position) =>
    `${(180 + (x - (minX + maxX) / 2) * scale).toFixed(2)},${(109 - (y - (minY + maxY) / 2) * scale).toFixed(2)}`
  const path = (ps: Position[]) => (ps.length ? 'M' + ps.map(project).join('L') : '')
  const roads = card.roads
    .map(
      (road) =>
        `<path d="${path(road)}" fill="none" stroke="#fff" stroke-width="10" stroke-linejoin="round"/>`,
    )
    .join('')
  const polygons = rings
    ? (['boundary', 'broader', 'core'] as const)
        .map(
          (name, i) =>
            `<path d="${parts(rings[name])
              .flatMap((p) => p.coordinates)
              .map((p) => path(p) + 'Z')
              .join(
                ' ',
              )}" stroke="#3669fb" ${i === 0 ? 'stroke-dasharray="5 4"' : ''} stroke-width="1.6" fill="#3a72ff" fill-opacity="${[0.08, 0.18, 0.35][i]}" fill-rule="evenodd"/>`,
        )
        .join('')
    : ''
  const exclusions = card.exclusions
    .map(
      (p) =>
        `<path d="${p.coordinates.map((a) => path(a) + 'Z').join(' ')}" stroke="#df4665" fill="url(#hatch)"/>`,
    )
    .join('')
  const nodes = [card.anchor?.point || route[0], card.waypoints[1]?.point, card.entrance?.point || center]
  const segments = nodes.map((p, i) =>
    Math.max(0, route.findIndex((q) => String(p) === String(q)) || (i === 2 ? route.length - 1 : 0)),
  )
  const selected = route.slice(segments[active] || 0, active === 2 ? undefined : segments[active + 1] + 1)
  const marks = nodes
    .map((p, i) =>
      p
        ? `<g transform="translate(${project(p)})"><circle r="${active === i ? 14 : 11}" fill="${active === i ? '#2356ee' : '#fff'}" stroke="#386bfb" stroke-width="2"/><text text-anchor="middle" fill="${active === i ? '#fff' : '#2554e1'}" font-size="12" font-weight="bold" y="4">${i + 1}</text></g>`
        : '',
    )
    .join('')
  const vehicle = card.stop?.point
    ? `<g transform="translate(${project(card.stop.point)})"><rect x="-9" y="-7" width="18" height="14" rx="4" fill="#112a51"/><path d="M-6 3v-6h6v6m0-4h3l3 3v1H-6" fill="none" stroke="white"/></g>`
    : ''
  return `<g transform="translate(${project(center)})"><circle r="132" fill="#4580fd" opacity=".045"/><circle r="96" fill="#4580fd" opacity=".055"/><circle r="66" fill="#4580fd" opacity=".09"/></g>${roads}${polygons}${exclusions}<path d="${path(route)}" fill="none" stroke="#6391ff" stroke-dasharray="5 4" stroke-width="3.5"/><path d="${path(selected)}" fill="none" stroke="#2356f1" stroke-linejoin="round" stroke-width="4"/>${vehicle}${marks}${focus ? `<g transform="translate(${project(focus)})"><circle r="18" fill="none" stroke="#2759ee" stroke-width="3"/></g>` : ''}`
}
export function schematic(card: Card, active = 0, focus?: Position) {
  if (card.svg) return card.svg
  const body =
    card.tier === 'Exact'
      ? drawing(card, active, focus)
      : `<circle cx="180" cy="105" r="82" fill="#5586ff" opacity=".08"/><circle cx="180" cy="105" r="62" fill="#5586ff" opacity=".12"/><text x="180" y="110" fill="#2e59bf" font-size="15" text-anchor="middle">${escape(card.area)}</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 230" font-family="Arial, sans-serif" role="img" aria-label="${escape(card.title)}"><defs><linearGradient id="back" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#e3f4ff"/><stop offset="1" stop-color="#e1e6ff"/></linearGradient><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 6L6 0" stroke="#df4665"/></pattern></defs><rect width="360" height="230" rx="18" fill="url(#back)"/>${body}<text x="350" y="222" text-anchor="end" font-size="10" fill="#384a70">&#169; OpenStreetMap contributors</text></svg>`
}
// Server markup stays in an image context, including downloaded cards.
const imageUrl = (svg: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
export function Schematic({ card, active = 0, focus }: { card: Card; active?: number; focus?: Position }) {
  if (card.svg)
    return (
      <div className="schematic">
        <img
          className="w-full h-full object-contain"
          src={imageUrl(card.svg)}
          alt={card.title + ', OpenStreetMap contributors'}
        />
      </div>
    )
  return <div className="schematic" dangerouslySetInnerHTML={{ __html: schematic(card, active, focus) }} />
}
export function minimalCard(card: Card) {
  return [
    card.title,
    card.id,
    card.tier,
    card.zone,
    card.tier === 'Exact'
      ? [
          ...card.steps.map((s) => s.text),
          codeLabel(card),
          verified(card) ? card.digipin : card.reference,
        ].join('\n')
      : card.area,
    'Expires: ' + card.expires_at,
  ].join('\n')
}
export function downloadCard(card: Card, source: string) {
  const brief =
    card.tier === 'Exact'
      ? [...card.steps.map((s) => s.text), card.entrance?.description, card.stop?.description]
          .filter(Boolean)
          .map((x) => `<p>${escape(x!)}</p>`)
          .join('') +
        `<h3>${escape(t(codeLabel(card)))}</h3><code>${escape((verified(card) ? card.digipin : card.reference) || '')}</code>`
      : `<p>${escape(card.area)}</p>`
  const html = `<!doctype html><html lang="${card.lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PataMesh Drop Card</title><style>body{font:16px/1.6 system-ui;max-width:420px;margin:auto;padding:20px;color:#112043;background:#f5f8ff}svg{width:100%}code{font-size:18px}small{display:block;margin-bottom:16px}</style><h2>PataMesh · ${escape(t('Drop Card'))}</h2><h3>${escape(card.title)}</h3>${escape(card.id)} · ${card.tier} · ${escape(source)}<small>Expires: ${escape(card.expires_at)}. Saved copies may be outdated.</small>${card.svg ? `<img width="100%" src="${imageUrl(card.svg)}" alt="OpenStreetMap contributors">` : schematic(card)}${brief}<p>${escape(t(shareWarning))}</p></html>`
  download(card.id + '.html', new Blob([html], { type: 'text/html;charset=utf-8' }))
}
