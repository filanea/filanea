// Parcours à pied et à vélo publiés par les mairies : liste, fiche, arrêts proches et prochains départs.
import { useMemo } from 'preact/hooks'
import { distance, type Network, type Parcours, type Poi, type Pois } from '../net'
import { PoiBadge } from '../poiIcons'
import { Header, Icon } from '../ui'
import { PlaceCard } from './explore'

const USAGE = { pied: 'À pied', velo: 'À vélo', mixte: 'À pied et à vélo' }
export const km = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`)
/** Temps indicatif : 4 km/h à pied, 14 km/h à vélo, sans le dénivelé. */
const minutes = (m: number, kmh: number) => Math.max(1, Math.round(m / 1000 / kmh * 60))
export const temps = (p: Parcours) => [p.usage !== 'velo' && `${minutes(p.metres, 4)} min à pied`, p.usage !== 'pied' && `${minutes(p.metres, 14)} min à vélo`].filter(Boolean).join(' · ')

export function ParcoursList({ parcours, onOpen }: { parcours: Parcours[]; onOpen: (id: string) => void }) {
  if (!parcours.length) return null
  return (
    <section aria-labelledby="parcours-title">
      <h3 class="section-title" id="parcours-title">Parcours à pied et à vélo</h3>
      {parcours.map(p => (
        <button key={p.id} class="row-btn parcours-row" onClick={() => onOpen(p.id)}>
          <span class={`parcours-trait ${p.usage}`} aria-hidden="true" />
          <span class="loc-body"><strong>{p.nom}</strong><span class="muted small">{USAGE[p.usage]} · {km(p.metres)} · {temps(p)}</span></span>
        </button>
      ))}
    </section>
  )
}

/** Distance au tracé et avancement le long du tracé. */
export function auTrace(p: Parcours, at0: { lat: number; lon: number }) {
  let d = Infinity, at = 0
  p.coords.forEach(([lon, lat], k) => {
    const [x, y] = p.coords[Math.max(0, k - 1)]
    const n = Math.max(1, Math.ceil(distance(y, x, lat, lon) / 25))
    for (let i = 0; i <= n; i++) { const q = distance(at0.lat, at0.lon, y + (lat - y) * i / n, x + (lon - x) * i / n); if (q < d) { d = q; at = k + i / n } }
  })
  return { d, at }
}

export function ParcoursView({ net, p, pois, onPoi, now, onBack, onPlace }: { net: Network; p: Parcours; pois: Pois | null; onPoi: (x: Poi) => void; now: { date: string; sec: number }; onBack: () => void; onPlace: (i: number) => void }) {
  /** Arrêts à moins de 250 m du tracé, les extrémités d'abord. */
  const stops = useMemo(() => net.places.map(pl => {
    const { d, at } = auTrace(p, pl)
    const [a, b] = [p.coords[0], p.coords[p.coords.length - 1]]
    return { i: pl.i, d, at, e: Math.min(distance(pl.lat, pl.lon, a[1], a[0]), distance(pl.lat, pl.lon, b[1], b[0])) }
  }).filter(s => s.d <= 250).sort((s, t) => s.e - t.e).slice(0, 4).sort((s, t) => s.at - t.at), [net, p])
  const lieux = useMemo(() => (pois?.pois ?? []).map(x => ({ x, ...auTrace(p, x) })).filter(l => l.d <= 90).sort((a, b) => a.at - b.at).slice(0, 12), [pois, p])
  return (
    <div class="sheet-body">
      <Header title={p.nom} onBack={onBack} sub={<>{USAGE[p.usage]}{p.forme !== 'simple' ? ` · ${p.forme}` : ''}{p.commune_nom ? ` · proposé par la mairie (${p.commune_nom})` : ''}</>} />
      <p class="parcours-chiffres"><strong>{km(p.metres)}</strong><span>{temps(p)}</span></p>
      {p.texte && <p>{p.texte}</p>}
      <section>
        <h3 class="section-title"><Icon name="bus" size={16} /> Arrêts sur le parcours</h3>
        {stops.length ? stops.map(s => <PlaceCard key={s.i} net={net} place={s.i} now={now} dist={s.d} onOpen={onPlace} />) : <p class="muted">Aucun arrêt à moins de 250 m.</p>}
      </section>
      {lieux.length > 0 && <section>
        <h3 class="section-title"><Icon name="pin" size={16} /> Lieux sur le parcours</h3>
        {lieux.map(({ x }) => <button key={x.i} class="row-btn parcours-row" onClick={() => onPoi(x)}><PoiBadge cat={x.cat} color={pois!.categories.find(c => c.id === x.cat)?.color} size={26} /><span class="loc-body"><strong>{x.name}</strong><span class="muted small">{x.type} · s’y rendre en bus</span></span></button>)}
      </section>}
      <p class="notice"><Icon name="info" size={16} /> Temps indicatifs, sans le dénivelé (4 km/h à pied, 14 km/h à vélo). {p.verifie_le ? `Parcours vérifié sur le terrain le ${new Date(p.verifie_le + 'T12:00:00').toLocaleDateString('fr-FR')}. ` : ''}Restez prudent et respectez le code de la route.</p>
      <p class="muted small">Parcours proposé par {p.commune_nom ? `la mairie ${/^[aeiouyhàâéèêëîïôöûü]/i.test(p.commune_nom) ? 'd’' : 'de '}${p.commune_nom}` : 'la mairie'}, tracé sur les chemins d’OpenStreetMap · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">contributeurs OpenStreetMap<span class="sr-only"> (nouvel onglet)</span></a>, licence ODbL.</p>
    </div>
  )
}
