import type { LayerSpecification, StyleSpecification } from 'maplibre-gl'
import { config } from '../data/client'
import type { Zone } from '../data/contracts'

const localBounds: Record<number, number[]> = {
  11: [1505, 893, 1508, 895],
  12: [3011, 1787, 3015, 1789],
  13: [6024, 3575, 6028, 3578],
  14: [12049, 7151, 12056, 7155],
}
export function tileUrl(z: number, x: number, y: number) {
  const range = localBounds[z]
  return range && x >= range[0] && x <= range[2] && y >= range[1] && y <= range[3]
    ? `${location.origin}/region/${z}-${x}-${y}.pbf`
    : `https://tiles.openfreemap.org/planet/latest/${z}/${x}/${y}.pbf`
}
export function transformRequest(url: string) {
  if (url.startsWith('pmtileset://')) {
    const [z, x, y] = url.slice('pmtileset://'.length).split('/').map(Number)
    return { url: tileUrl(z, x, y) }
  }
  return { url }
}
export function styleFor(dark: boolean, zone?: Zone): StyleSpecification | string {
  if (config.styleUrl) return config.styleUrl
  const land = dark ? '#15202a' : '#ecede8',
    park = dark ? '#19332f' : '#cde7c7',
    water = dark ? '#203e58' : '#b3d8f0',
    road = dark ? '#334355' : '#ffffff',
    casing = dark ? '#182631' : '#dadfdc'
  const layers: LayerSpecification[] = [{ id: 'land', type: 'background', paint: { 'background-color': land } }]
  for (const [layer, color] of Object.entries({
    landuse: dark ? '#19282f' : '#e6e9e5',
    park,
    landcover: park,
    water,
    building: dark ? '#202e3c' : '#e1e3e6',
  })) {
    layers.push({
      id: layer,
      type: 'fill',
      source: 'osm',
      'source-layer': layer,
      paint: {
        'fill-color': color,
        ...(layer === 'building' ? { 'fill-outline-color': dark ? '#27394a' : '#d9dcdf' } : {}),
      },
    })
  }
  layers.push({
    id: 'green',
    type: 'fill',
    source: 'osm',
    'source-layer': 'landuse',
    filter: [
      'in',
      'class',
      'grass',
      'park',
      'recreation_ground',
      'village_green',
      'cemetery',
      'pitch',
      'wood',
      'stadium',
      'playground',
      'garden',
    ],
    paint: { 'fill-color': park },
  })
  layers.push({
    id: 'rivers',
    type: 'line',
    source: 'osm',
    'source-layer': 'waterway',
    paint: { 'line-color': water, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 15, 3.5] },
  })
  for (const edge of [true, false]) {
    for (const [id, types, width] of [
      ['minor', ['service', 'path', 'track', 'street_limited'], 2.2],
      ['street', ['minor', 'residential', 'unclassified', 'road', 'living_street'], 3.5],
      ['secondary', ['secondary', 'tertiary'], 5.3],
      ['major', ['trunk', 'primary', 'motorway'], 8],
    ] as const) {
      const w = width + (edge ? 1.45 : 0)
      layers.push({
        id: id + (edge ? '-edge' : ''),
        type: 'line',
        source: 'osm',
        'source-layer': 'transportation',
        filter: ['in', 'class', ...types],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': edge ? casing : road,
          'line-width': [
            'interpolate',
            ['exponential', 1.45],
            ['zoom'],
            10,
            w * 0.14,
            12,
            w * 0.48,
            14,
            w,
            16,
            w * 2.2,
            18,
            w * 4.1,
          ],
        },
      })
    }
  }
  layers.push({
    id: 'rail',
    type: 'line',
    source: 'osm',
    'source-layer': 'transportation',
    filter: ['==', 'class', 'rail'],
    paint: { 'line-color': dark ? '#536579' : '#c8ccd2', 'line-width': 1.2, 'line-dasharray': [3, 2] },
  })
  const text = {
    'text-color': dark ? '#a6b5c8' : '#697381',
    'text-halo-color': dark ? '#15202a' : '#fff',
    'text-halo-width': 1.4,
  }
  const common: import('maplibre-gl').SymbolLayerSpecification['layout'] = {
    'text-font': ['Noto Sans Bold'],
    'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
    'text-padding': 9,
  }
  layers.push({
    id: 'roads-label',
    type: 'symbol',
    source: 'osm',
    'source-layer': 'transportation_name',
    minzoom: 13.6,
    layout: { ...common, 'symbol-placement': 'line', 'text-size': 10 },
    paint: { ...text, 'text-halo-width': 1 },
  } as LayerSpecification)
  layers.push({
    id: 'places',
    type: 'symbol',
    source: 'osm',
    'source-layer': 'place',
    maxzoom: 15,
    layout: { ...common, 'text-size': ['match', ['get', 'class'], 'city', 18, 12] },
    paint: text,
  } as LayerSpecification)
  layers.push({
    id: 'sectors',
    type: 'symbol',
    source: 'sectors',
    minzoom: 11.6,
    layout: {
      ...common,
      'text-transform': 'uppercase',
      'text-letter-spacing': 0.08,
      'text-size': ['interpolate', ['linear'], ['zoom'], 12, 9, 15, 12],
      'text-padding': 18,
    },
    paint: text,
  } as LayerSpecification)
  layers.push({
    id: 'landmark',
    type: 'symbol',
    source: 'osm',
    'source-layer': 'poi',
    minzoom: 13,
    filter: [
      'in',
      'class',
      'stadium',
      'park',
      'college',
      'railway',
      'bank',
      'library',
      'marketplace',
      'university',
      'attraction',
    ],
    layout: { ...common, 'text-size': 10.5, 'text-max-width': 11, 'text-padding': 17 },
    paint: { ...text, 'text-color': dark ? '#8fabb0' : '#617b77' },
  } as LayerSpecification)
  return {
    version: 8,
    glyphs: location.origin + '/region/font-{range}.pbf?f={fontstack}',
    sources: {
      osm: { type: 'vector', tiles: ['pmtileset://{z}/{x}/{y}'], maxzoom: 14 },
      sectors: {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: (zone?.labels || []).map((l) => ({
            type: 'Feature',
            properties: { name: l.name },
            geometry: { type: 'Point', coordinates: l.point },
          })),
        },
      },
    },
    layers,
  }
}
