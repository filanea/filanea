import type { Map as MLMap } from 'maplibre-gl'

/**
 * Plan plus détaillé au zoom fort, posé sur le style « positron » d'OpenFreeMap (tuiles OpenMapTiles) :
 * noms en français, noms de rues plus contrastés, rues fines bordées, contours des bâtiments,
 * emprise des établissements publics et numéros de maison. Les couleurs de l'ambiance (fond, parcs,
 * eau, bâtiments) ne sont pas touchées.
 */

/** Nom français s'il existe, sinon le nom local (le style d'origine préfère l'anglais : « Geneva »). */
const NOM_FR = ['coalesce', ['get', 'name:fr'], ['get', 'name']]

/** Gris des noms de rues : 8,8:1 sur le fond du plan (numéros et chemins : 6,1:1), au-delà du seuil RGAA de 4,5:1. */
const TEXTE_RUE = '#44443f'
const ROUTE = 'openmaptiles'

/** Établissements publics dont l'emprise est teintée (classes « landuse » d'OpenMapTiles). */
const EQUIPEMENTS = ['school', 'kindergarten', 'college', 'university', 'hospital', 'stadium']

export function detaillerFond(m: MLMap) {
  if (!m.getSource(ROUTE)) return
  for (const l of m.getStyle().layers) {
    if (l.type === 'symbol' && l.layout?.['text-field'] && JSON.stringify(l.layout['text-field']).includes('name_en')) {
      m.setLayoutProperty(l.id, 'text-field', NOM_FR)
    }
  }
  const taille = ['interpolate', ['linear'], ['zoom'], 13, 11.5, 16, 13, 18, 15]
  for (const id of ['highway-name-minor', 'highway-name-major', 'highway-name-path']) {
    if (!m.getLayer(id)) continue
    m.setPaintProperty(id, 'text-color', id === 'highway-name-path' ? '#5b5b55' : TEXTE_RUE)
    m.setPaintProperty(id, 'text-halo-color', '#ffffff')
    m.setPaintProperty(id, 'text-halo-width', 1.6)
    m.setPaintProperty(id, 'text-halo-blur', 0)
    m.setLayoutProperty(id, 'text-size', taille)
  }
  const avant = (id: string) => (m.getLayer(id) ? id : undefined)
  // rues fines : bordure grise dessous et intérieur blanc, pour qu'elles se détachent du fond clair
  if (m.getLayer('highway_minor')) {
    m.addLayer({ id: 'detail-rue-bord', type: 'line', source: ROUTE, 'source-layer': 'transportation', minzoom: 14,
      filter: ['all', ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false], ['match', ['get', 'class'], ['minor', 'service'], true, false]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#cfcfc8', 'line-width': ['interpolate', ['exponential', 1.55], ['zoom'], 14, 3.2, 20, 23] } }, 'highway_minor')
    m.setPaintProperty('highway_minor', 'line-color', ['interpolate', ['linear'], ['zoom'], 13.9, 'hsl(0,0%,88%)', 14, '#ffffff'])
    m.setPaintProperty('highway_minor', 'line-opacity', 1)
  }
  // emprise des écoles, hôpitaux et stades : teinte légère et bord, sous les bâtiments
  m.addLayer({ id: 'detail-equipements', type: 'fill', source: ROUTE, 'source-layer': 'landuse', minzoom: 14,
    filter: ['match', ['get', 'class'], EQUIPEMENTS, true, false],
    paint: { 'fill-color': '#e7e9f8', 'fill-outline-color': '#b9bfe8', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } }, avant('building'))
  // contour des bâtiments : la forme du bâti se lit au zoom de la rue
  m.addLayer({ id: 'detail-batiments', type: 'line', source: ROUTE, 'source-layer': 'building', minzoom: 15,
    paint: { 'line-color': '#bdbcb4', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.4, 18, 1] } }, avant('tunnel_motorway_casing'))
  // numéros de maison, à l'échelle d'une rue
  m.addLayer({ id: 'detail-numeros', type: 'symbol', source: ROUTE, 'source-layer': 'housenumber', minzoom: 17,
    layout: { 'text-field': ['get', 'housenumber'], 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 17, 10, 19, 12], 'text-padding': 2 },
    paint: { 'text-color': '#5b5b55', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 } }, avant('highway-name-path'))
}
