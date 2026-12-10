// Espace mairie : petite carte pour placer un lieu (point à déplacer à la souris ou d'un clic).
// Chargée à la demande, comme l'éditeur de parcours : les autres rubriques restent légères.
import { Map as MLMap, Marker } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { detaillerFond } from './fondDetaille'

export interface PointCarte { placer: (lon: number, lat: number) => void; fermer: () => void }

/** origine : position d'origine montrée en repère discret (null : aucune, nouvel élément). */
export function pointCarte(el: HTMLElement, depart: [number, number], origine: [number, number] | null, bouge: (lon: number, lat: number) => void): PointCarte {
  const m = new MLMap({ container: el, style: 'https://tiles.openfreemap.org/styles/positron', center: depart, zoom: 17, attributionControl: false })
  m.on('load', () => detaillerFond(m)) // numéros et contours des bâtiments : placer un lieu à la bonne porte
  // position d'origine (OpenStreetMap) en repère discret, position retenue en marqueur déplaçable
  if (origine) {
    const o = document.createElement('div')
    o.className = 'c-origine'
    o.title = 'Position d’origine'
    new Marker({ element: o }).setLngLat(origine).addTo(m)
  }
  const mk = new Marker({ draggable: true, color: '#3348d6' }).setLngLat(depart).addTo(m)
  mk.on('dragend', () => { const p = mk.getLngLat(); bouge(p.lng, p.lat) })
  m.on('click', e => { mk.setLngLat(e.lngLat); bouge(e.lngLat.lng, e.lngLat.lat) })
  return {
    placer: (lon, lat) => { mk.setLngLat([lon, lat]); m.easeTo({ center: [lon, lat] }) },
    fermer: () => m.remove(),
  }
}
