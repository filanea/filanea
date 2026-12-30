// Piste B : l'accueil en grandes cartes sur petit écran, avec le prochain bus et les prochaines sorties en résumé
// court (« 1 · 9 min ») et, pour le lecteur d'écran, en phrase complète.
import { addDays, departures, fmtDay, fmtHM, nearestPlaces, type Evenement, type Network } from '../net'
import { dansPeriode, type Periode } from '../agenda'
import { Icon } from '../ui'

type Now = { date: string; sec: number }

/** Prochain passage, en clair : « dans 9 min », « à 14:07 », « demain à 07:37 », « lundi à 07:37 ». */
function quand(abs: number, now: Now): { court: string; long: string } {
  const min = Math.round((abs - now.sec) / 60)
  if (min < 1) return { court: 'à l’arrêt', long: 'maintenant' }
  if (min < 60) return { court: `${min} min`, long: `dans ${min} min` }
  const jour = Math.floor(abs / 86400)
  if (jour === 0) return { court: fmtHM(abs), long: `à ${fmtHM(abs)}` }
  const nom = jour === 1 ? 'demain' : fmtDay(addDays(now.date, jour), now.date).split(' ')[0]
  return { court: `${jour === 1 ? 'demain' : nom.slice(0, 3) + '.'} ${fmtHM(abs)}`, long: `${nom} à ${fmtHM(abs)}` }
}

/** Prochain départ de l'arrêt le plus proche qui en a un (horaires GTFS). */
export function prochainBus(net: Network, now: Now, pos: { lat: number; lon: number }): { texte: string; label: string } | null {
  for (const { p } of nearestPlaces(net, pos.lat, pos.lon, 8, 1500)) {
    const x = departures(net, p.stops, now, { limit: 1, horizonDays: 2 })[0]
    if (!x) continue
    const r = net.routes[x.trip.route], q = quand(x.abs, now)
    return { texte: `${r.short} · ${q.court}`, label: `Arrêt ${p.name} : ligne ${r.short} vers ${x.trip.headsign}, ${q.long}, horaire théorique` }
  }
  return null
}

/** Sorties de ce week-end, sinon de cette semaine. */
export function prochainesSorties(evenements: Evenement[], today: string): { texte: string; periode: Periode } | null {
  for (const [periode, nom] of [['weekend', 'ce week-end'], ['semaine', 'cette semaine']] as const) {
    const n = evenements.filter(e => dansPeriode(e, periode, today)).length
    if (n) return { texte: `${n} sortie${n > 1 ? 's' : ''} ${nom}`, periode }
  }
  return null
}

export interface CarteAccueil { id: string; rubrique: string; icone: string; titre: string; valeur: string; label?: string; principal?: boolean; onClick: () => void }

/** Petit écran (zoom à 200 % ou 400 %, téléphone à l'horizontale) : l'accueil en grandes cartes, la carte à la demande. */
export function AccueilCompact({ nom, cartes, onCarte }: { nom: string; cartes: CarteAccueil[]; onCarte: () => void }) {
  return (
    <div class="sheet-body accueil-compact">
      <h2 class="accueil-compact-titre">{nom}</h2>
      <ul class="cartes-accueil">
        {cartes.map(c => (
          <li key={c.id}>
            <button class={`carte-accueil${c.principal ? ' principal' : ''}`} data-r={c.rubrique} onClick={c.onClick} aria-label={c.label}>
              <span class="carte-accueil-ic" aria-hidden="true"><Icon name={c.icone} size={24} /></span>
              <span class="carte-accueil-txt"><strong>{c.titre}</strong><span class="carte-accueil-val">{c.valeur}</span></span>
            </button>
          </li>
        ))}
      </ul>
      <button class="btn primary block voir-carte-compact" onClick={onCarte}><Icon name="map" size={20} /> Voir la carte</button>
    </div>
  )
}
