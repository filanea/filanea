// Recherche : arrêts, lignes et lieux utiles (OpenStreetMap) en local, adresses via la Base Adresse Nationale (BAN).
import { COMMUNE } from './tenant'
import { Network, Pois, distance, distinctRoutes, stationLabel, type Evenement, type Parcours } from './net'
import { REACH_M } from './router'

export interface Suggestion {
  kind: 'place' | 'route' | 'address' | 'station' | 'poi'
  label: string
  detail: string
  lat?: number
  lon?: number
  id?: number
  /** Couleur de la catégorie (lieux). */
  color?: string
  /** Catégorie (lieux). */
  cat?: string
  /** Pôle desservi seulement par des trains (gare suisse, Lausanne…). */
  rail?: boolean
}

export const normalize = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

export function searchLocal(net: Network, q: string, near?: { lat: number; lon: number }, limit = 6): Suggestion[] {
  const nq = normalize(q)
  if (nq.length < 2) return []
  // « Gare de Valence » doit trouver « Valence Ville » : on ignore les petits mots s'il en reste d'autres
  const all = nq.split(' ')
  const STOP = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'd', 'l', 'a', 'au'])
  const words = all.some(w => !STOP.has(w)) ? all.filter(w => !STOP.has(w)) : all
  const out: (Suggestion & { score: number })[] = []
  for (const p of net.places) {
    // un pôle regroupe des arrêts de noms différents (« Gare Routière » et « Gare Routière Faya ») :
    // on cherche aussi dans leurs noms, et on affiche celui qui correspond
    let label = p.name, n = normalize(p.name)
    if (!words.every(w => n.includes(w))) {
      const autre = p.stops.map(i => net.stops[i].name).find(nom => words.every(w => normalize(nom).includes(w)))
      if (!autre) continue
      label = autre; n = normalize(autre)
    }
    const d = near ? distance(near.lat, near.lon, p.lat, p.lon) : 0
    // l'éloignement compte, mais plafonné : une grande gare lointaine (« Lyon ») reste proposée ;
    // à nom égal, le pôle le plus desservi passe devant (« Genève » : Cornavin avant l'aéroport)
    const score = (n.startsWith(nq) ? 0 : 1) + Math.min(d / 20000, 1) + (p.routes.length ? 0 : 2) - Math.min(p.routes.length, 30) / 60 - (/\bgare\b/.test(n) && p.feeds.some(f => f.startsWith('train')) ? 0.3 : 0)
    const lines = [...new Set(distinctRoutes(net, p.routes).map(r => net.routes[r].short))].slice(0, 5).join(' · ')
    const rail = p.feeds.length > 0 && p.feeds.every(f => f.startsWith('train'))
    out.push({ kind: 'place', label, detail: `${p.feeds.some(f => f.startsWith('train')) ? 'Gare' : 'Arrêt'} · ${lines}${d > 15000 ? ` · ${Math.round(d / 1000)} km` : ''}`, lat: p.lat, lon: p.lon, id: p.i, score, rail })
  }
  for (const st of net.stations) {
    const n = normalize(`gare ${st.name}`)
    if (!words.every(w => n.includes(w))) continue
    const lines = distinctRoutes(net, [...new Set(st.links.flatMap(([pl]) => net.places[pl].routes))]).slice(0, 5).map(r => net.routes[r].short).join(' · ')
    out.push({ kind: 'station', label: stationLabel(st.name), detail: `Gare SNCF · correspondance ${lines}`, lat: st.lat, lon: st.lon, id: st.i, score: -0.5 })
  }
  // une gare trouvée remplace les quais du même nom (« Gare de Saint-Étienne Bellevue » et « Saint-Étienne Bellevue »)
  const gares = out.filter(s => s.kind === 'station')
  for (let k = out.length - 1; k >= 0; k--) {
    const s = out[k]
    if (s.kind === 'place' && s.rail && gares.some(g => distance(g.lat!, g.lon!, s.lat!, s.lon!) <= 400)) out.splice(k, 1)
  }
  // plusieurs réseaux de bus sur le territoire : le nom du réseau distingue deux lignes de même numéro
  const multi = new Set(net.routes.filter(r => r.kind !== 'train').map(r => r.agency)).size > 1
  for (const r of net.routes) {
    const n = normalize(`${r.short} ${r.long}${multi ? ' ' + r.agency : ''}`)
    if (words.every(w => n.includes(w))) out.push({ kind: 'route', label: r.kind === 'train' ? `${r.short} ${r.long}` : `Ligne ${r.short}`, detail: r.kind === 'train' ? (r.short === 'TER' ? 'Train régional SNCF' : `Train · ${r.agency}`) : multi ? `${r.agency} · ${r.long}` : r.long, id: r.i, score: normalize(r.short) === nq ? -1 : 0.5 })
  }
  return out.sort((a, b) => a.score - b.score).slice(0, limit)
}

/** Lieux utiles (mairie, école, piscine…) : nom, type et commune ; les plus proches d'abord. */
export function searchPois(pois: Pois | null, q: string, near?: { lat: number; lon: number }, limit = 4): Suggestion[] {
  // « déchetterie » et « déchèterie » sont les deux orthographes admises
  const canon = (s: string) => normalize(s).replace(/dechett/g, 'dechet')
  const nq = canon(q)
  if (!pois || nq.length < 2) return []
  const STOP = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'd', 'l', 'a', 'au'])
  const all = nq.split(' ')
  const words = all.some(w => !STOP.has(w)) ? all.filter(w => !STOP.has(w)) : all
  const color = new Map(pois.categories.map(c => [c.id, c.color]))
  const out: (Suggestion & { score: number })[] = []
  for (const p of pois.pois) {
    // le nom se cherche partout (« tilleuls » dans « École des Tilleuls ») ; le type et la commune par début de mot,
    // pour que « march » trouve les marchés sans tous les supermarchés
    const n = canon(p.name), autres = ` ${canon(`${p.type} ${p.commune}`)}`
    if (!words.every(w => n.includes(w) || autres.includes(` ${w}`))) continue
    const d = near ? distance(near.lat, near.lon, p.lat, p.lon) : 0
    // couches pratiques (« Parking de la mairie ») après les lieux, sauf si on les cherche (« parking », « toilettes »)
    const pratique = p.pratique && !words.some(w => ` ${canon(p.type)}`.includes(` ${w}`)) ? 1 : 0
    const score = (n.startsWith(nq) ? 0 : words.every(w => n.includes(w)) ? 0.5 : 1) + pratique + d / 10000
    out.push({ kind: 'poi', label: p.name, detail: `${p.type} · ${p.commune}`, lat: p.lat, lon: p.lon, id: p.i, color: color.get(p.cat), cat: p.cat, score })
  }
  return out.sort((a, b) => a.score - b.score).slice(0, limit)
}

const PETITS_MOTS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'd', 'l', 'a', 'au', 'aux', 'en', 'et'])
/** Mots significatifs d'une requête (les petits mots sont ignorés s'il en reste d'autres). */
export function mots(q: string): string[] {
  const all = normalize(q).split(' ').filter(Boolean)
  return all.some(w => !PETITS_MOTS.has(w)) ? all.filter(w => !PETITS_MOTS.has(w)) : all
}

/** Pertinence d'un nom : 0 s'il commence par la requête, 0,5 s'il contient tous les mots, 1 sinon (trouvé par un autre champ). */
const pertinence = (nom: string, nq: string, w: string[]) => {
  const n = normalize(nom)
  return n.startsWith(nq) ? 0 : w.every(x => n.includes(x)) ? 0.5 : 1
}

/** Événements à venir : titre, lieu, catégorie et commune ; les plus proches dans le temps d'abord à pertinence égale. */
export function searchEvenements(evts: Evenement[], q: string, limit = 4): (Evenement & { score: number })[] {
  const nq = normalize(q), w = mots(q)
  if (nq.length < 2) return []
  return evts
    .filter(e => { const n = normalize(`${e.titre} ${e.lieu} ${e.cat_label} ${e.commune_nom ?? ''}`); return w.every(x => n.includes(x)) })
    .map((e, k) => ({ ...e, score: pertinence(e.titre, nq, w) + k / 1000 }))
    .sort((a, b) => a.score - b.score).slice(0, limit)
}

/** Balades : nom, commune et mode (« vélo », « pied », « boucle »). */
export function searchParcours(ps: Parcours[], q: string, limit = 3): (Parcours & { score: number })[] {
  const nq = normalize(q), w = mots(q)
  if (nq.length < 2) return []
  const MODE = { pied: 'a pied randonnee', velo: 'velo cyclable', mixte: 'a pied randonnee velo cyclable' }
  return ps
    .filter(p => { const n = normalize(`${p.nom} ${p.commune_nom ?? ''} balade promenade parcours ${MODE[p.usage]} ${p.forme}`); return w.every(x => n.includes(x)) })
    .map(p => ({ ...p, score: pertinence(p.nom, nq, w) }))
    .sort((a, b) => a.score - b.score).slice(0, limit)
}

/** Adresse atteignable : dans le cadre du territoire (marge d'environ 5 km), ou à distance de marche
 * d'un arrêt desservi (cars et trains vont au-delà du territoire : grande ville, gare). */
function atteignable(net: Network, lat: number, lon: number): boolean {
  const b = net.tenant.bbox
  if (b?.length === 4 && lon >= b[0] - 0.07 && lat >= b[1] - 0.05 && lon <= b[2] + 0.07 && lat <= b[3] + 0.05) return true
  return net.stops.some(s => net.tripsAt[s.i].length > 0 && Math.abs(s.lat - lat) < 0.03 && distance(lat, lon, s.lat, s.lon) <= REACH_M)
}

/** Recherche d'adresses (BAN). Renvoie null si la requête a été annulée (frappe suivante). */
export async function searchAddress(q: string, near: { lat: number; lon: number }, signal: AbortSignal | undefined, net: Network): Promise<Suggestion[] | null> {
  if (q.trim().length < 3) return []
  const base = `https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(q)}&autocomplete=1`
  const lire = async (url: string): Promise<any[]> => {
    const res = await fetch(url, { signal })
    return res.ok ? (await res.json()).features ?? [] : []
  }
  try {
    // la BAN ne fait que favoriser les résultats proches (« rue de la Croix » sort d'abord à Montpellier) :
    // une requête limitée à la commune choisie, une autre autour de la position, sans ce qui sort du territoire
    const [ici, autour] = await Promise.all([
      COMMUNE ? lire(`${base}&limit=5&citycode=${COMMUNE}`) : Promise.resolve([]),
      lire(`${base}&limit=20&lat=${near.lat}&lon=${near.lon}`),
    ])
    const vus = new Set<string>()
    return [...ici, ...autour]
      .filter((f: any) => atteignable(net, f.geometry.coordinates[1], f.geometry.coordinates[0]))
      .filter((f: any) => (vus.has(f.properties.id) ? false : (vus.add(f.properties.id), true)))
      .slice(0, 5).map((f: any) => {
        const [lon, lat] = f.geometry.coordinates, d = distance(near.lat, near.lon, lat, lon)
        // une adresse lointaine dit sa distance, comme les arrêts : « Chemin de la boulangerie » à 40 km ne surprend plus
        return { kind: 'address' as const, label: f.properties.name, lon, lat,
          detail: `${f.properties.postcode ?? ''} ${f.properties.city ?? ''}`.trim() + (d > 15000 ? ` · ${Math.round(d / 1000)} km` : '') }
      })
  } catch (e) {
    return (e as Error)?.name === 'AbortError' ? null : []
  }
}
