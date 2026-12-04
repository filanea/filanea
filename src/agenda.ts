// Agenda : période choisie (aujourd'hui, ce week-end) et regroupement des événements par lieu.
import { addDays, distance, type Evenement, type Pois } from './net'
import { normalize } from './search'
import { lieuDeLEvenement } from './views/lieu'

export type Periode = 'tout' | 'auj' | 'weekend'
export const PERIODES: [Periode, string][] = [['tout', 'Tout'], ['auj', 'Aujourd’hui'], ['weekend', 'Ce week-end']]

/** Samedi et dimanche de ce week-end (le week-end en cours si l'on y est déjà). */
export function weekend(today: string): [string, string] {
  const j = new Date(today + 'T12:00:00').getDay() // 0 dimanche … 6 samedi
  const sam = j === 0 ? addDays(today, -1) : addDays(today, 6 - j)
  return [sam < today ? today : sam, addDays(sam, 1)]
}

/** L'événement a lieu (au moins un jour) dans la période. */
export function dansPeriode(e: Evenement, p: Periode, today: string) {
  if (p === 'tout') return true
  const [a, b] = p === 'auj' ? [today, today] : weekend(today)
  return e.debut <= b && e.fin >= a
}

/** Lieu où ont lieu des événements : un lieu de la carte quand on le reconnaît, sinon le lieu saisi par la mairie. */
export interface Salle { cle: string; nom: string; adresse: string; lat: number; lon: number; poi?: number; evts: Evenement[] }

export function salles(evts: Evenement[], pois: Pois | null): Salle[] {
  const res: Salle[] = []
  for (const e of evts) {
    const p = lieuDeLEvenement(e, pois)
    const cle = p ? `poi:${p.i}` : `evt:${normalize(e.lieu)}`
    // même nom de lieu saisi, à moins de 150 m : même salle
    let s = res.find(x => x.cle.split('@')[0] === cle && distance(x.lat, x.lon, e.lat, e.lon) <= 150)
    if (!s) {
      s = { cle: p ? cle : `${cle}@${e.lat.toFixed(3)},${e.lon.toFixed(3)}`, nom: p?.name ?? e.lieu, adresse: e.adresse, lat: p?.lat ?? e.lat, lon: p?.lon ?? e.lon, poi: p?.i, evts: [] }
      res.push(s)
    }
    s.evts.push(e)
  }
  return res
}
