// Agenda : filtres (période, jour, type, mot-clé) et regroupement des événements par lieu.
import { addDays, distance, lieuPrecis, type Evenement, type Pois } from './net'
import { normalize } from './search'
import { lieuDeLEvenement } from './views/lieu'

/** « jour » : un jour choisi au calendrier (date). */
export type Periode = 'tout' | 'auj' | 'weekend' | 'semaine' | 'jour'
export const PERIODES: [Exclude<Periode, 'jour'>, string][] = [['tout', 'Tout'], ['auj', 'Aujourd’hui'], ['weekend', 'Week-end'], ['semaine', '7 jours']]

/** Filtres de l'agenda, partagés par la liste et la carte. La date ne sert qu'avec la période « jour ». */
export interface FiltreAgenda { periode: Periode; date: string; cat: string; q: string }
export const FILTRE_VIDE: FiltreAgenda = { periode: 'tout', date: '', cat: '', q: '' }
export const filtreActif = (f: FiltreAgenda) =>
  (f.periode === 'jour' ? !!f.date : f.periode !== 'tout') || !!f.cat || !!f.q.trim()

/** Samedi et dimanche de ce week-end (le week-end en cours si l'on y est déjà). */
export function weekend(today: string): [string, string] {
  const j = new Date(today + 'T12:00:00').getDay() // 0 dimanche … 6 samedi
  const sam = j === 0 ? addDays(today, -1) : addDays(today, 6 - j)
  return [sam < today ? today : sam, addDays(sam, 1)]
}

/** L'événement a lieu (au moins un jour) dans la période. */
export function dansPeriode(e: Evenement, p: Periode, today: string) {
  if (p === 'tout' || p === 'jour') return true
  const [a, b] = p === 'auj' ? [today, today] : p === 'semaine' ? [today, addDays(today, 6)] : weekend(today)
  return e.debut <= b && e.fin >= a
}

/** L'événement passe tous les filtres : période ou jour choisi, type, mots (titre, lieu, adresse, commune, texte). */
export function filtrerEvenement(e: Evenement, f: FiltreAgenda, today: string) {
  if (f.periode === 'jour' ? !!f.date && !(e.debut <= f.date && e.fin >= f.date) : !dansPeriode(e, f.periode, today)) return false
  if (f.cat && e.cat !== f.cat) return false
  const mots = normalize(f.q).split(/\s+/).filter(Boolean)
  if (!mots.length) return true
  const texte = normalize([e.titre, e.lieu, e.adresse, e.commune_nom ?? '', e.cat_label, e.texte].join(' '))
  return mots.every(m => texte.includes(m))
}

/** Lieu où ont lieu des événements : un lieu de la carte quand on le reconnaît, sinon le lieu saisi par la mairie. */
export interface Salle { cle: string; nom: string; adresse: string; lat: number; lon: number; poi?: number; evts: Evenement[] }

export function salles(evts: Evenement[], pois: Pois | null): Salle[] {
  const res: Salle[] = []
  // sans lieu précis (rattaché à la commune), un événement n'a pas d'épingle sur la carte
  for (const e of evts.filter(lieuPrecis)) {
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
