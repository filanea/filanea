// Espace mairie : petite carte pour placer un lieu (point à déplacer à la souris ou d'un clic) ou tracer un tronçon de travaux.
// Chargée à la demande, comme l'éditeur de parcours : les autres rubriques restent légères.
import { Map as MLMap, Marker, LngLatBounds, type GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { detaillerFond } from './fondDetaille'

export interface PointCarte {
  placer: (lon: number, lat: number) => void
  fermer: () => void
  /** Clics réservés au tracé d'un tronçon de travaux (null : un clic déplace de nouveau le point). */
  capter: (f: ((lon: number, lat: number) => void) | null) => void
  /** Tronçon dessiné (null : effacé) et ses bouts déjà choisis. */
  troncon: (coords: [number, number][] | null, bouts: [number, number][]) => void
}

/** origine : position d'origine montrée en repère discret (null : aucune, nouvel élément). */
export function pointCarte(el: HTMLElement, depart: [number, number], origine: [number, number] | null, bouge: (lon: number, lat: number) => void): PointCarte {
  const m = new MLMap({ container: el, style: 'https://tiles.openfreemap.org/styles/positron', center: depart, zoom: 17, attributionControl: false })
  // tronçon de travaux : trait orange en tirets bordé de blanc (lisible sans la couleur), bouts en pastilles
  let ligne: [number, number][] | null = null, charge = false, capte: ((lon: number, lat: number) => void) | null = null
  const reperes: Marker[] = []
  const dessiner = () => {
    if (!charge) return
    const data = { type: 'FeatureCollection' as const, features: ligne ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: ligne } }] : [] }
    const src = m.getSource('troncon') as GeoJSONSource | undefined
    if (src) { src.setData(data); return }
    m.addSource('troncon', { type: 'geojson', data })
    m.addLayer({ id: 'troncon-bord', type: 'line', source: 'troncon', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 11 } })
    m.addLayer({ id: 'troncon', type: 'line', source: 'troncon', layout: { 'line-join': 'round' }, paint: { 'line-color': '#c2410c', 'line-width': 6, 'line-dasharray': [1.6, 0.8] } })
  }
  m.on('load', () => { detaillerFond(m); charge = true; dessiner() }) // numéros et contours des bâtiments : placer un lieu à la bonne porte
  // position d'origine (OpenStreetMap) en repère discret, position retenue en marqueur déplaçable
  if (origine) {
    const o = document.createElement('div')
    o.className = 'c-origine'
    o.title = 'Position d’origine'
    new Marker({ element: o }).setLngLat(origine).addTo(m)
  }
  const mk = new Marker({ draggable: true, color: '#3348d6' }).setLngLat(depart).addTo(m)
  mk.on('dragend', () => { const p = mk.getLngLat(); bouge(p.lng, p.lat) })
  m.on('click', e => { if (capte) return capte(e.lngLat.lng, e.lngLat.lat); mk.setLngLat(e.lngLat); bouge(e.lngLat.lng, e.lngLat.lat) })
  return {
    placer: (lon, lat) => { mk.setLngLat([lon, lat]); m.easeTo({ center: [lon, lat] }) },
    fermer: () => m.remove(),
    capter: f => { capte = f; m.getCanvas().style.cursor = f ? 'crosshair' : '' },
    troncon: (coords, bouts) => {
      ligne = coords
      dessiner()
      reperes.splice(0).forEach(r => r.remove())
      bouts.forEach((b, i) => {
        const el = document.createElement('div')
        el.className = 'c-bout'
        el.textContent = i ? 'B' : 'A'
        el.title = i ? 'Fin du tronçon' : 'Début du tronçon'
        reperes.push(new Marker({ element: el }).setLngLat(b).addTo(m))
      })
      if (coords) m.fitBounds(coords.reduce((bb, c) => bb.extend(c), new LngLatBounds(coords[0], coords[0])), { padding: 48, maxZoom: 18 })
    },
  }
}
