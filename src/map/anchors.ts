import type { Map as GLMap, MapMouseEvent } from 'maplibre-gl'
import type { Anchor } from '../data/contracts'

export function showAnchors(
  map: GLMap,
  anchors: Anchor[],
  selected: Anchor | undefined,
  onClick: (a: Anchor) => void,
) {
  if ('renderVectors' in map || !anchors.length) return
  const source = 'pm-anchors'
  const points = anchors.slice()
  if (selected?.source && !points.some((a) => a.id === selected.id)) points.push(selected)
  map.addSource(source, {
    type: 'geojson',
    tolerance: 0,
    data: {
      type: 'FeatureCollection',
      features: points.map((a, index) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: a.point },
        properties: {
          index,
          source: a.source,
          active: !!a.id && a.id === selected?.id,
          label: a.source === 'hub_verified' ? `${a.name}\nHealed \u00b7 rev #${a.graph_revision}` : a.name,
        },
      })),
    },
  })
  map.addLayer({
    id: source,
    source,
    type: 'circle',
    paint: {
      'circle-radius': ['case', ['get', 'active'], 7, ['==', ['get', 'source'], 'hub_verified'], 6, 4],
      'circle-color': ['match', ['get', 'source'], 'hub_verified', '#223323', '#455eac'],
      'circle-stroke-width': [
        'case',
        ['==', ['get', 'source'], 'hub_verified'],
        4,
        ['get', 'active'],
        2.5,
        1.5,
      ],
      'circle-stroke-color': ['match', ['get', 'source'], 'hub_verified', '#b5fc51', '#fff'],
    },
  })
  for (const active of [false, true]) {
    map.addLayer({
      id: source + Number(active),
      source,
      type: 'symbol',
      filter: ['==', ['get', 'active'], active],
      layout: {
        'text-field': ['get', 'label'],
        'text-font': ['Noto Sans Bold'],
        'text-size': active ? 13 : 11,
        'text-max-width': 11,
        'text-anchor': 'top',
        'text-offset': [0, active ? 2.2 : 0.9],
        'text-allow-overlap': active,
        'text-padding': 5,
      },
      paint: { 'text-color': '#2c4066', 'text-halo-color': '#fff', 'text-halo-width': 1.75 },
    })
  }
  const click = (event: MapMouseEvent) => {
    const feature = map.queryRenderedFeatures(event.point, {
      layers: [source, source + '0', source + '1'],
    })[0]
    if (feature) onClick(points[feature.properties.index])
  }
  map.on('click', click)
  return () => {
    map.off('click', click)
    if (!map.style) return
    for (const name of [source + '1', source + '0', source]) if (map.getLayer(name)) map.removeLayer(name)
    if (map.getSource(source)) map.removeSource(source)
  }
}
