// Modèle de données du réseau + fonctions horaires (prochains départs, calendriers).
// Toutes les heures sont en secondes depuis minuit, heure de Paris.
import { useEffect, useState } from 'preact/hooks'
import { contenusUrl, dataUrl } from './tenant'
import { couleurLisible, type CarteCommune } from './couleurCommune'
import { PICTO_CATEGORIE } from './pictos'

export type Kind = 'urbain' | 'scolaire' | 'tad' | 'region' | 'train'

export interface Route {
  i: number; short: string; long: string; color: string; text: string; kind: Kind; agency: string
  /** Code d'origine du GTFS (pour les TER, code interne SNCF non affiché aux voyageurs). */
  code: string
}

/**
 * Les codes de ligne du GTFS SNCF (K4, K64, P4…) ne sont pas les numéros affichés aux voyageurs
 * (TER Auvergne-Rhône-Alpes numérote ses lignes 01 à 76) et un même code sert dans plusieurs régions.
 * On affiche donc « TER » et le parcours en clair.
 */
const GARE_FIX: [RegExp, string][] = [
  [/\bLyon[ -]P(?:art)?[ -]?D(?:ieu)?\b/g, 'Lyon Part-Dieu'], [/\bLyon-Perrache\b/g, 'Lyon Perrache'],
  [/\bChambery\b/g, 'Chambéry'], [/\bBriancon\b/g, 'Briançon'], [/\bBourg En Bresse\b/g, 'Bourg-en-Bresse'],
  [/\bBourg St-Maurice\b/g, 'Bourg-Saint-Maurice'], [/\bSt-Gervais Les Bains\b/g, 'Saint-Gervais-les-Bains'],
  [/\bLe Puy En Velay\b/g, 'Le Puy-en-Velay'], [/\bVillefranche Sur Saône\b/g, 'Villefranche-sur-Saône'],
]
function trainLong(s: string) {
  s = s.replace(/\s+FT$/, '').replace(/\b[A-ZÉÈ]{3,}\b/g, w => w[0] + w.slice(1).toLowerCase())
  for (const [re, to] of GARE_FIX) s = s.replace(re, to)
  return s.replace(/\s+-\s+/g, ' – ')
}

/** Clé stable d'une ligne (favoris, dédoublonnage) : le parcours pour les TER, le numéro sinon. */
// trains suisses : le numéro (IR90) identifie la ligne ; une catégorie seule (IR, EC) en regroupe plusieurs, on garde le parcours
// (TER : « train:parcours », format des favoris déjà enregistrés)
export const routeKey = (r: Route) => r.kind !== 'train' ? `${r.kind}:${r.short}`
  : r.short === 'TER' ? `train:${r.long}` : /\d/.test(r.short) ? `train:${r.short}` : `train:${r.short}:${r.long}`

/** Lignes d'une liste sans doublon d'affichage (plusieurs TER ne font qu'une pastille « TER »). */
export function distinctRoutes(net: Network, ids: number[]) {
  const seen = new Set<string>()
  return ids.filter(i => { const r = net.routes[i]; const k = r.kind === 'train' && r.short === 'TER' ? 'train' : routeKey(r); return seen.has(k) ? false : (seen.add(k), true) })
}
export interface Stop { i: number; name: string; lat: number; lon: number; place: number; feed: Kind }
export interface Place { i: number; name: string; lat: number; lon: number; feeds: Kind[]; stops: number[]; routes: number[]; /** gares à distance de marche : [gare, mètres] */ stations: [number, number][] }
/** Gare ferroviaire en correspondance avec au moins un arrêt du réseau. */
export interface Station { i: number; name: string; lat: number; lon: number; uic: string; segment: string; /** pôles reliés : [pôle, mètres] */ links: [number, number][] }
export interface Trip {
  i: number; route: number; service: number; headsign: string; dir: number; stops: number[]; arr: number[]; dep: number[]; booking: boolean
  /** Code que le flux donnait comme direction (numéro de train SNCF, numéro de course), remplacé par le terminus */
  code?: string
}
export interface FeedReport {
  id: string; name: string; kind: Kind; licence: string; page: string; url: string; last_modified: string | null
  start: string | null; end: string | null; days_left: number | null; fixes: Record<string, number>; checks: Record<string, number | null>
}
export interface Booking { deadline_day_before: string; phone: string; confirm_window: string; fare: string }

export interface Network {
  generatedAt: string
  tenant: {
    tenant: string; name: string; territory: string; center: [number, number]; bbox: number[]; links: Record<string, string | undefined>
    default_place?: { name: string; lat: number; lon: number }; data_gaps?: string[]; credits?: string; fares_note?: string
    /** vrai quand le territoire publie un fichier de tarifs (fares.json) */
    fares?: boolean
  }
  booking: Record<string, Booking>
  windowStart: string
  windowDays: number
  feeds: FeedReport[]
  reconciliation: { stops: number; places: number; cross_feed_merges: number }
  /** Recalage des tracés droits sur la voirie OSM (si effectué par le pipeline). */
  shapes?: { snapped_features: number; kept_straight: number; service: string }
  /** Qualité des tracés après appariement sur la chaussée, par ligne (index de route). */
  shapesQuality?: Record<string, { median_m: number; p95_m: number; max_m: number; blocks: number; kept_original: number }>
  stations: Station[]
  stationsSource: { name: string; licence: string; page: string } | null
  /** Passages de trains par gare (index de Station). */
  trains: Record<number, TrainRow[]>
  trainServices: string[]
  trainsSource: { name: string; licence: string; page: string } | null
  /** Flux dont le temps réel est servi par le relais (/api/tr/<territoire>.json). */
  realtime: string[]
  routes: Route[]
  stops: Stop[]
  places: Place[]
  trips: Trip[]
  services: string[]
  /** footpaths[stop] = [[toStop, seconds], ...] */
  foot: [number, number][][]
  /** tripsAt[stop] = [[trip, position], ...] */
  tripsAt: [number, number][][]
}

export async function loadNetwork(): Promise<Network> {
  const res = await fetch(dataUrl('network.json'))
  if (!res.ok) throw new Error(`Données indisponibles (${res.status})`)
  return parseNetwork(await res.json())
}

export function parseNetwork(raw: any): Network {
  // trains : pastille « TER » (codes SNCF non affichés aux voyageurs) ou numéro fourni par le pipeline (CFF : IR90, RE33, L1…)
  const routes: Route[] = raw.routes.map((r: any[], i: number) => r[4] === 'train'
    ? { i, short: r[6] ?? 'TER', long: r[6] ? r[1].replace(/\s+-\s+/g, ' – ') : trainLong(r[1]), code: r[0], color: '#' + r[2], text: '#' + r[3], kind: r[4], agency: r[5] }
    : { i, short: r[0], long: r[1], code: r[0], color: '#' + r[2], text: '#' + r[3], kind: r[4], agency: r[5] })
  const stops: Stop[] = raw.stops.map((s: any[], i: number) => ({ i, name: s[0], lat: s[1], lon: s[2], place: s[3], feed: s[4] }))
  // p[3] : identifiants des flux de l'arrêt. Un territoire peut avoir plusieurs flux du même type
  // (deux réseaux urbains) : on garde le type de ligne, seul utilisé par la carte et la recherche.
  const kindOf: Record<string, Kind> = Object.fromEntries((raw.feeds ?? []).map((f: any) => [f.id, f.kind]))
  const kinds = (ids: string[]) => [...new Set(ids.map(f => kindOf[f] ?? (f as Kind)))]
  const places: Place[] = raw.places.map((p: any[], i: number) => ({ i, name: p[0], lat: p[1], lon: p[2], feeds: kinds(p[3]), stops: [], routes: [], stations: [] }))
  const stations: Station[] = (raw.stations ?? []).map((x: any[], i: number) => ({ i, name: x[0], lat: x[1], lon: x[2], uic: x[3], segment: x[4], links: x[5] }))
  for (const st of stations) for (const [pl, m] of st.links) places[pl].stations.push([st.i, m])
  const trips: Trip[] = raw.trips.map((t: any[], i: number) => ({ i, route: t[0], service: t[1], headsign: t[2], dir: t[3], stops: t[4], arr: t[5], dep: t[6], booking: !!t[7] }))
  stops.forEach(s => places[s.place].stops.push(s.i))
  // Directions illisibles dans certains flux (numéros de course Oùra, codes TAD) → nom du terminus
  for (const t of trips) {
    // boucle (même pôle au départ et à l'arrivée) : « Boucle via … » plutôt que « direction <là où l'on est> »
    const first = stops[t.stops[0]].place, last = stops[t.stops[t.stops.length - 1]].place
    if (first === last && t.stops.length > 2) {
      t.headsign = `Boucle via ${places[stops[t.stops[Math.floor(t.stops.length / 2)]].place].name}`
      continue
    }
    const code = /^[A-Za-z]{0,3}\d+[A-Za-z]{0,3}$/.test(t.headsign) // ex. « 59604 », « G09r »
    if (code) t.code = t.headsign
    // « Premier arrêt > Dernier arrêt » (certains cars scolaires) : souvent faux dans le flux, le vrai terminus de la course fait foi
    if (!t.headsign || code || / > /.test(t.headsign) || /^tad\b/i.test(t.headsign)) t.headsign = places[stops[t.stops[t.stops.length - 1]].place].name
  }
  const tripsAt: [number, number][][] = stops.map(() => [])
  trips.forEach(t => t.stops.forEach((s, k) => tripsAt[s].push([t.i, k])))
  const placeRoutes = places.map(() => new Set<number>())
  trips.forEach(t => t.stops.forEach(s => placeRoutes[stops[s].place].add(t.route)))
  places.forEach(p => { p.routes = [...placeRoutes[p.i]].sort((a, b) => a - b) })
  const foot: [number, number][][] = stops.map(() => [])
  for (const [a, b, sec] of raw.footpaths) foot[a].push([b, sec])
  return {
    generatedAt: raw.generated_at, tenant: raw.tenant, booking: raw.booking, windowStart: raw.window_start, windowDays: raw.window_days,
    feeds: raw.feeds, reconciliation: raw.reconciliation, shapes: raw.shapes, shapesQuality: raw.shapes_quality, stations, stationsSource: raw.stations_source ?? null,
    trains: Object.fromEntries(Object.entries(raw.trains ?? {}).map(([k, rows]: [string, any]) => [Number(k), rows.map((r: any[]) => ({
      dep: r[0], arr: r[1], svc: r[2], mode: r[3], line: r[4], number: r[5], from: r[6], to: r[7], noPickup: !!r[8], noDrop: !!r[9],
    }))])),
    trainServices: raw.train_services ?? [], trainsSource: raw.trains_source ?? null, realtime: raw.realtime ?? [], routes, stops, places, trips, services: raw.services, foot, tripsAt,
  }
}

// ------------------------------------------------------------------ temps

const TZ = 'Europe/Paris'

/** Date (AAAA-MM-JJ) et secondes depuis minuit, à Paris. */
export function parisNow(d = new Date()): { date: string; sec: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map(p => [p.type, p.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, sec: +parts.hour * 3600 + +parts.minute * 60 + +parts.second }
}

/** Jours restants avant la fin d'un flux, comptés aujourd'hui (le nombre calculé à la construction des données vieillit
 * si elles ne sont pas reconstruites). */
export function joursRestants(f: { end: string | null; days_left: number | null }): number | null {
  if (!f.end) return f.days_left
  return Math.round((Date.parse(f.end + 'T12:00:00Z') - Date.parse(parisNow().date + 'T12:00:00Z')) / 86400000)
}

/** Quand un arrêt n'a aucun départ dans les 48 h parce que les horaires publiés par le réseau s'arrêtent avant : la phrase
 *  à afficher (« Les horaires publiés par le réseau s'arrêtent le 2 janvier… »), sinon null. Un arrêt sans bus ce jour-là
 *  (dimanche, jour férié) garde le message habituel. `jours` : durée regardée à partir de `date` (0 : ce jour-là seul). */
export function horairesNonPublies(net: Network, routes: number[], date: string, jours = 2): string | null {
  const kinds = new Set<string>(routes.map(r => net.routes[r].kind).filter(k => k !== 'train'))
  const fins = net.feeds.filter(f => kinds.has(f.kind)).map(f => f.end)
  if (!fins.length || fins.some(e => !e)) return null
  const fin = (fins as string[]).sort().at(-1)!
  if (fin >= addDays(date, jours)) return null
  const jour = new Date(fin + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  return `Les horaires publiés par le réseau ${fin < parisNow().date ? 's’arrêtaient' : 's’arrêtent'} le ${jour}. Les suivants ne sont pas encore en ligne : ils s’afficheront dès leur publication.`
}

/** Itinéraire : sources de bus dont les horaires publiés s'arrêtent avant la fin de la recherche (48 h), pour dire
 *  pourquoi des trajets manquent au lieu de laisser croire qu'il n'y a pas de bus ; null si tout est couvert.
 *  `passees` : une source au moins ne couvre déjà plus le jour demandé. */
export function sourcesFinies(net: Network, date: string): { texte: string; kinds: Set<Kind>; passees: boolean } | null {
  const fins = net.feeds.filter(f => f.kind !== 'train' && f.end && f.end < addDays(date, 2)).sort((a, b) => a.end!.localeCompare(b.end!))
  if (!fins.length) return null
  const jour = (e: string) => new Date(e + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  const liste = fins.map(f => `${f.name} jusqu’au ${jour(f.end!)}`).join(', ')
  return {
    texte: `Horaires publiés par le réseau : ${liste}. Les suivants ne sont pas encore en ligne : ces trajets ne peuvent pas être proposés au-delà.`,
    kinds: new Set(fins.map(f => f.kind as Kind)),
    passees: fins.some(f => f.end! < date),
  }
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function dayIndex(net: Network, date: string): number {
  return Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(net.windowStart + 'T12:00:00Z')) / 86400000)
}

export function serviceActive(net: Network, service: number, date: string): boolean {
  const k = dayIndex(net, date)
  return k >= 0 && k < net.windowDays && net.services[service][k] === '1'
}

export function inWindow(net: Network, date: string): boolean {
  const k = dayIndex(net, date)
  return k >= 1 && k < net.windowDays
}

export function fmtHM(sec: number): string {
  const s = ((sec % 86400) + 86400) % 86400
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`
}

export function fmtDuration(sec: number): string {
  const m = Math.round(sec / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

export function fmtDay(date: string, ref: string): string {
  if (date === ref) return "aujourd'hui"
  if (date === addDays(ref, 1)) return 'demain'
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'))
}

// ------------------------------------------------------------------ départs

export interface Departure { trip: Trip; pos: number; date: string; time: number; /** secondes absolues depuis minuit de `from.date` */ abs: number }

/**
 * Prochains départs depuis un ensemble d'arrêts, à partir d'un instant donné,
 * en regardant jusqu'à `horizonDays` jours en avant (réseaux peu fréquents).
 */
export function departures(net: Network, stopIds: number[], from: { date: string; sec: number }, opts: { limit?: number; horizonDays?: number; routes?: Set<number> } = {}): Departure[] {
  const limit = opts.limit ?? 30
  const out: Departure[] = []
  for (let d = -1; d <= (opts.horizonDays ?? 2); d++) {
    const date = addDays(from.date, d)
    for (const s of stopIds) {
      for (const [ti, pos] of net.tripsAt[s]) {
        const t = net.trips[ti]
        if (pos === t.stops.length - 1) continue // terminus : pas de départ
        if (opts.routes && !opts.routes.has(t.route)) continue
        if (!serviceActive(net, t.service, date)) continue
        const abs = t.dep[pos] + d * 86400
        if (abs < from.sec) continue
        out.push({ trip: t, pos, date, time: t.dep[pos], abs })
      }
    }
    if (out.length >= limit && d >= 0) break
  }
  out.sort((a, b) => a.abs - b.abs)
  return out.slice(0, limit)
}

/** Une ligne et sa direction pour rentrer après un événement : premier et dernier départ prévus après l'heure donnée. */
export interface Retour { route: number; headsign: string; premier: Departure; dernier: Departure; n: number; booking: boolean }

/**
 * « Rentrer après » : départs prévus (GTFS) depuis des arrêts entre `sec` (fin d'un événement, en secondes depuis
 * minuit du jour `date`, au-delà de 24 h s'il finit après minuit) et 4 h du matin, par ligne et direction,
 * sans les lignes scolaires (réservées aux élèves, écartées aussi par défaut du calcul d'itinéraire).
 * Sans départ, `avant` donne le dernier départ de la journée parti avant la fin.
 */
export function retoursApres(net: Network, stopIds: number[], date: string, sec: number): { retours: Retour[]; avant?: Departure } {
  const NUIT = 28 * 3600
  const jour = departures(net, stopIds, { date, sec: 0 }, { limit: Infinity, horizonDays: 1 })
    .filter(d => d.abs < NUIT && net.routes[d.trip.route].kind !== 'scolaire')
  const groupes = new Map<string, Retour>()
  for (const d of jour) {
    if (d.abs < sec) continue
    const k = `${d.trip.route}|${d.trip.headsign}`
    const g = groupes.get(k)
    if (!g) groupes.set(k, { route: d.trip.route, headsign: d.trip.headsign, premier: d, dernier: d, n: 1, booking: d.trip.booking })
    else { g.dernier = d; g.n++ }
  }
  const retours = [...groupes.values()]
  const avant = retours.length ? undefined : jour.filter(d => d.abs < sec).pop()
  return { retours, avant }
}

/** Courses d'une ligne actives à une date, par sens, triées par heure de départ. */
export function tripsOfRoute(net: Network, route: number, date: string): Trip[][] {
  const dirs: Trip[][] = [[], []]
  for (const t of net.trips) {
    if (t.route === route && serviceActive(net, t.service, date)) (dirs[t.dir] ?? dirs[0]).push(t)
  }
  dirs.forEach(d => d.sort((a, b) => a.dep[0] - b.dep[0]))
  return dirs
}

/** Course « type » d'une ligne pour un sens (celle qui dessert le plus d'arrêts). */
export function referenceTrip(net: Network, route: number, dir: number): Trip | undefined {
  let best: Trip | undefined
  for (const t of net.trips) if (t.route === route && t.dir === dir && (!best || t.stops.length > best.stops.length)) best = t
  return best
}

// ------------------------------------------------------------------ géo

export function distance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371000, toR = Math.PI / 180
  const dphi = (lat2 - lat1) * toR, dl = (lon2 - lon1) * toR
  const a = Math.sin(dphi / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dl / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(a))
}

/** Temps de marche estimé (détour 1,25 ; 4,3 km/h). */
export const walkSeconds = (meters: number) => Math.round((meters * 1.25) / 1.2)

export function nearestPlaces(net: Network, lat: number, lon: number, max = 6, radius = 1500) {
  return net.places
    .map(p => ({ p, d: distance(lat, lon, p.lat, p.lon) }))
    .filter(x => x.d <= radius && x.p.stops.some(s => net.tripsAt[s].length))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
}

export const KIND_LABEL: Record<Kind, string> = { urbain: 'Urbain', scolaire: 'Scolaire', tad: 'Transport à la demande', region: 'Car Région', train: 'Train' }

// ------------------------------------------------------------------ tarifs

export interface Fare { category: 'ticket' | 'abonnement'; name: string; price_eur: number; transfers: boolean; conditions: string }
export interface Fares { source: string; source_url: string; retrieved: string; note: string; fares: Fare[] }

export async function loadFares(): Promise<Fares | null> {
  try {
    const res = await fetch(dataUrl('fares.json'))
    return res.ok ? await res.json() : null
  } catch { return null }
}

// ------------------------------------------------------------------ lieux utiles (OpenStreetMap, pipeline/build_pois.py)

/** pratique : couche pratique (défibrillateurs, toilettes, parkings…), masquée par défaut et visible seulement de près */
export interface PoiCategory { id: string; label: string; color: string; pratique?: boolean }
export interface Poi {
  i: number; name: string; cat: string; type: string; commune: string; lat: number; lon: number
  hours?: string; phone?: string; web?: string; access?: 'yes' | 'limited' | 'no'
  /** d'où viennent les horaires : 'osm', un annuaire (clé de POI_SOURCES), 'mairie' ; absent : inconnu (données anciennes) */
  hoursSrc?: string
  /** annuaire public qui a fourni ou complété la fiche ('sp' Service-Public.fr, 'edu' éducation, 'finess' santé, 'ademe' déchèteries, 'dt' offices de tourisme) */
  src?: string
  /** fiche complétée ou corrigée par la mairie (espace mairie) : nom de la commune, description, photo et son crédit */
  /** mairieAgglo : la fiche est publiée ou complétée par l'intercommunalité (mairie : son nom) */
  mairie?: string; mairieAgglo?: boolean; desc?: string; photo?: string; photoCredit?: string
  /** lieu créé par la mairie elle-même (pas une fiche OpenStreetMap corrigée) */
  ajout?: boolean
  /** signalé « nouveau » par la mairie jusqu'à cette date incluse (commerce, association, service ouvert récemment) */
  nouveau?: string
  /** couche pratique (catégorie marquée « pratique ») et ses renseignements OpenStreetMap (places, prises, emplacement…) */
  pratique?: boolean; details?: string[]
  /** salle louée par la commune (espace mairie) : capacité, tarifs, liens vers le règlement et la réservation */
  salle?: Salle
  /** accessibilité déclarée sur acceslibre (pipeline/acceslibre.py) : identifiant de la fiche et constats (codes de CONSTATS_ACCES) */
  acces?: { id: string; constats: string[] }
}
/** Constats d'accessibilité repris d'acceslibre : libellé, et « attention » pour ce qui gêne (marches, porte étroite…). */
const CONSTATS_ACCES: Record<string, [string, boolean?]> = {
  'plain-pied': ['Entrée de plain-pied'], ascenseur: ['Ascenseur ou élévateur à l’entrée'], rampe: ['Rampe à l’entrée'],
  'rampe-amovible': ['Rampe amovible à l’entrée'], marches: ['Marches à l’entrée', true],
  'chemin-marches': ['Marches sur le chemin jusqu’à l’entrée', true], 'accueil-marches': ['Marches entre l’entrée et l’accueil', true],
  'porte-etroite': ['Porte de moins de 80 cm de large', true], appel: ['Sonnette ou bouton d’appel à l’entrée'],
  stationnement: ['Place de stationnement réservée sur place'], 'stationnement-proche': ['Place de stationnement réservée à proximité'],
  toilettes: ['Toilettes adaptées'], 'toilettes-non': ['Toilettes non adaptées', true],
  boucle: ['Boucle magnétique pour les personnes malentendantes'], malentendants: ['Accueil adapté aux personnes sourdes ou malentendantes'],
  'personnel-forme': ['Personnel formé à l’accueil des personnes handicapées'],
}
/** Constats en phrases, dans l'ordre de la fiche ; les codes inconnus (données plus récentes que l'application) sont ignorés. */
export function constatsAcces(codes: string[]): { texte: string; attention: boolean }[] {
  return codes.flatMap(c => {
    const m = /^marches:(\d+)$/.exec(c)
    if (m) return [{ texte: `${m[1]} marche${+m[1] > 1 ? 's' : ''} à l’entrée`, attention: true }]
    const x = CONSTATS_ACCES[c]
    return x ? [{ texte: x[0], attention: !!x[1] }] : []
  })
}
export const FICHE_ACCESLIBRE = (id: string) => `https://acceslibre.beta.gouv.fr/uuid/${encodeURIComponent(id)}/`
export interface Salle { capacite?: number; tarifs?: string; reglement?: string; reservation?: string; equipements?: string[] }
/** Équipements d'une salle à louer : mêmes identifiants et libellés que le serveur (EQUIPEMENTS_SALLE). */
export const EQUIPEMENTS_SALLE: Record<string, string> = {
  fauteuil: 'Accessible en fauteuil roulant', cuisine: 'Cuisine équipée', sono: 'Sonorisation', videoprojecteur: 'Vidéoprojecteur',
  tables: 'Tables et chaises', exterieur: 'Espace extérieur', parking: 'Parking',
}
type ChampsSalle = { a_louer?: boolean; capacite?: number; tarifs?: string; reglement?: string; reservation?: string; equipements?: string[] }
/** Salle à louer d'une fiche de la mairie : case cochée, ou (saisie plus ancienne) au moins un champ rempli. */
function salleDe(c: ChampsSalle): Salle | undefined {
  const equipements = (c.equipements ?? []).filter(x => x in EQUIPEMENTS_SALLE)
  const s: Salle = { capacite: c.capacite || undefined, tarifs: c.tarifs || undefined, reglement: c.reglement || undefined, reservation: c.reservation || undefined,
    equipements: equipements.length ? equipements : undefined }
  return c.a_louer || s.capacite || s.tarifs || s.reglement || s.reservation || s.equipements ? s : undefined
}
/** Lieu encore « nouveau » ce jour-là. */
export const estNouveau = (p: Poi, today: string) => !!p.nouveau && p.nouveau >= today
/** Nom affiché de chaque annuaire public (pipeline/lieux_publics.py). */
export const POI_SOURCES: Record<string, string> = {
  sp: 'Service-Public.fr', edu: 'Annuaire de l’éducation', finess: 'FINESS (ministère de la Santé)',
  ademe: 'annuaire des déchèteries de l’ADEME', dt: 'DATAtourisme',
}
export interface Pois { source: string; categories: PoiCategory[]; pois: Poi[] }

export async function loadPois(): Promise<Pois | null> {
  try {
    const [res, extra] = await Promise.all([fetch(dataUrl('pois.json')), loadLieuxMairie()])
    if (!res.ok) return null
    const d = await res.json()
    if (!Array.isArray(d?.pois)) return null
    // lieux masqués par une mairie (clé nom|lat|lon, nom d'origine si le nom affiché a été précisé) et lieux qu'elle a ajoutés
    const masques = new Set(extra.masques.map(m => m.cle))
    const cle = ([name, , , , lat, lon, x]: any[]) => `${x?.n ?? name}|${lat.toFixed(5)}|${lon.toFixed(5)}`
    const osm = d.pois.filter((p: any[]) => !masques.has(cle(p)))
    const cats: PoiCategory[] = d.categories
    // couches des mairies : couleur gardée lisible sous le dessin blanc (3:1), dessin choisi enregistré pour la catégorie
    for (const c of extra.couches) {
      cats.push({ id: c.id, label: c.label, color: couleurLisible(c.color, 3), pratique: c.pratique || undefined })
      PICTO_CATEGORIE[c.id] = c.picto
    }
    const corr = new Map(extra.corrections.map(c => [c.cle, c]))
    const pois: Poi[] = osm.map((p: any[], i: number) => {
      const [name, cat, type, commune, lat, lon, x] = p
      const poi: Poi = { i, name, cat, type, commune, lat, lon, hours: x?.h, hoursSrc: x?.h ? (x.hs ?? (d.horaires_sources || !x?.s ? 'osm' : undefined)) : undefined, phone: x?.t, web: x?.w, access: x?.a, src: x?.s, details: Array.isArray(x?.d) ? x.d : undefined,
        acces: Array.isArray(x?.al) && typeof x.al[0] === 'string' && Array.isArray(x.al[1]) ? { id: x.al[0], constats: x.al[1] } : undefined }
      const c = corr.get(cle(p))
      return c ? appliquerCorrection(poi, c, cats) : poi
    })
    for (const a of extra.ajouts) {
      pois.push({ i: pois.length, name: a.nom, cat: a.cat, type: a.type || (cats.find(c => c.id === a.cat)?.label ?? a.cat), commune: a.agglo ? '' : a.commune_nom ?? '',
        lat: a.lat, lon: a.lon, hours: a.horaires || undefined, hoursSrc: 'mairie', phone: a.tel || undefined, web: a.web || undefined,
        ajout: true, mairie: a.commune_nom || a.commune, mairieAgglo: a.agglo, desc: a.description || undefined,
        photo: a.photo ? contenusUrl(`photos/${a.photo}`) : undefined, photoCredit: a.photo ? a.photo_credit : undefined, nouveau: a.nouveau_jusqu || undefined, salle: salleDe(a) })
    }
    const pratiques = new Set(cats.filter(c => c.pratique).map(c => c.id))
    for (const p of pois) if (pratiques.has(p.cat)) p.pratique = true
    return { source: d.source, categories: cats, pois }
  } catch { return null }
}

/** Fiche d'un lieu corrigée par sa mairie : les champs qu'elle a changés remplacent ceux d'OpenStreetMap. */
export function appliquerCorrection(poi: Poi, c: CorrectionLieu, cats: PoiCategory[]): Poi {
  const p = { ...poi, mairie: c.commune_nom || c.commune, mairieAgglo: c.agglo }
  if (c.nom) p.name = c.nom
  if (c.cat) { p.cat = c.cat; p.type = cats.find(k => k.id === c.cat)?.label ?? c.cat }
  if (c.lat != null && c.lon != null) { p.lat = c.lat; p.lon = c.lon }
  if (c.horaires != null) { p.hours = c.horaires || undefined; p.hoursSrc = 'mairie' }
  if (c.tel != null) p.phone = c.tel || undefined
  if (c.web != null) p.web = c.web || undefined
  if (c.description) p.desc = c.description
  if (c.photo) { p.photo = contenusUrl(`photos/${c.photo}`); p.photoCredit = c.photo_credit }
  if (c.nouveau_jusqu) p.nouveau = c.nouveau_jusqu
  const salle = salleDe(c)
  if (salle) p.salle = salle
  return p
}

// ------------------------------------------------------------------ contenus des mairies (espace mairie)

/** Auteur d'un contenu de l'espace de gestion : « la mairie d’Ornex », ou l'intercommunalité à son nom (agglo). */
export function parAuteur(nom?: string, agglo?: boolean, majuscule = false): string {
  const s = !nom ? 'la mairie' : agglo ? nom : `la mairie ${/^[aeiouyhàâéèêëîïôöûü]/i.test(nom) ? 'd’' : 'de '}${nom}`
  return majuscule ? s[0].toUpperCase() + s.slice(1) : s
}

export interface MairieMessage {
  id: string; commune: string; commune_nom: string; titre: string; texte: string; debut: string; fin: string
  /** publié par l'intercommunalité (commune_nom : son nom) ; communes : celles dont l'encart l'affiche */
  agglo?: boolean; communes?: string[]
  /** alerte : vigilance météo, coupure d'eau, consigne de sécurité ; affichée en tête de l'accueil */
  gravite: 'info' | 'perturbation' | 'alerte'; lignes: string[]; arrets: string[]; lien: string
}
/** Ordre d'urgence des messages : alerte, perturbation, information. */
export const RANG_GRAVITE: Record<string, number> = { alerte: 0, perturbation: 1, info: 2 }
/** Correction d'un lieu OpenStreetMap par une mairie : seuls les champs changés (ODbL, ADR-032). */
export interface CorrectionLieu { commune: string; commune_nom?: string; agglo?: boolean; cle: string; nom?: string; cat?: string; lat?: number; lon?: number
  horaires?: string; tel?: string; web?: string; description?: string; photo?: string; photo_credit?: string; nouveau_jusqu?: string
  capacite?: number; tarifs?: string; reglement?: string; reservation?: string }
interface LieuxMairie { ajouts: { nom: string; cat: string; type?: string; lat: number; lon: number; horaires: string; tel: string; web: string; commune: string; commune_nom?: string; agglo?: boolean
    description?: string; photo?: string; photo_credit?: string; nouveau_jusqu?: string
    capacite?: number; tarifs?: string; reglement?: string; reservation?: string }[]
  masques: { commune: string; cle: string }[]; corrections: CorrectionLieu[]
  /** couches créées par les mairies : des catégories en plus, dont les points sont parmi les lieux ajoutés */
  couches: { id: string; label: string; color: string; picto: string; pratique: boolean }[] }

async function loadLieuxMairie(): Promise<LieuxMairie> {
  try {
    const r = await fetch(contenusUrl('lieux.json'), { cache: 'no-cache' })
    if (r.ok) { const d = await r.json(); return { ajouts: d.ajouts ?? [], masques: d.masques ?? [], corrections: d.corrections ?? [], couches: d.couches ?? [] } }
  } catch { /* pas de contenu publié */ }
  return { ajouts: [], masques: [], corrections: [], couches: [] }
}

/** Identité publiée par la mairie (rubrique « Identité ») : nom affiché, couleur, logo et carte proposée. */
export interface IdentiteCommune { commune: string; commune_nom: string; nom?: string; couleur?: string; logo?: string; carte?: Partial<CarteCommune>
  icones?: { forme?: 'rond' | 'carre'; cats?: Record<string, { couleur?: string; picto?: string }> }
  /** message d'accueil : texte simple (200 caractères au plus), lien https facultatif avec son intitulé */
  accueil?: { texte?: string; lien?: string; intitule?: string }
  /** mesure d'audience choisie par la mairie : Matomo (transmis par le serveur), Google Analytics (après accord) */
  mesure?: { outil?: 'matomo' | 'ga'; id?: string }
  insee?: string }
const normeNom = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
let identitesOnce: Promise<IdentiteCommune[]> | null = null
/** Identité de la commune ouverte (null : aucune, ou pas de commune). */
export function useIdentite(nomCommune: string | undefined): IdentiteCommune | null {
  const [l, setL] = useState<IdentiteCommune[]>([])
  useEffect(() => {
    if (!nomCommune) return
    (identitesOnce ??= fetch(contenusUrl('identites.json'), { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : { communes: [] })).then(d => (Array.isArray(d.communes) ? d.communes : [])).catch(() => [])).then(setL)
  }, [nomCommune])
  if (!nomCommune) return null
  return l.find(x => normeNom(x.commune_nom ?? '') === normeNom(nomCommune)) ?? null
}

/** Travaux publiés par les mairies (contenus/<territoire>/travaux.json) : gêne, période et emplacement. */
export interface Travaux { id: string; commune: string; commune_nom?: string; agglo?: boolean; titre: string; texte: string; gene: 'barree' | 'alternee' | 'genee' | 'pietons'; gene_label: string
  debut: string; fin: string; lat: number; lon: number; adresse: string; lien: string
  /** tronçon tracé par la mairie le long de la route ([lon, lat]), et sa rue : dessiné sur la carte, envoyé à Waze */
  troncon?: [number, number][]; rue?: string
  /** travaux repris d'une source publique (data/<territoire>/travaux.json) : « DiaLog », « Bison Futé » ; absente pour ceux des mairies */
  source?: string; source_detail?: string }
const lireTravaux = (url: string): Promise<Travaux[]> => fetch(url, { cache: 'no-cache' })
  .then(r => (r.ok ? r.json() : { travaux: [] })).then(d => (Array.isArray(d.travaux) ? d.travaux : [])).catch(() => [])
/** Travaux repris des sources publiques, sauf ceux que la mairie a masqués et ceux qu'elle a déjà publiés
 * (à moins de 150 m d'un de ses chantiers, sur des dates qui se chevauchent). */
export function fusionTravaux(mairie: Travaux[], publics: Travaux[], masques = new Set<string>()): Travaux[] {
  const doublon = (t: Travaux) => mairie.some(m => m.debut <= t.fin && t.debut <= m.fin && distance(m.lat, m.lon, t.lat, t.lon) < 150)
  return [...mairie, ...publics.filter(t => !masques.has(`travaux:${t.id}`) && !doublon(t))]
}
let travauxOnce: Promise<Travaux[]> | null = null
/** Travaux en cours ou à venir (fin non dépassée), chargés une fois : ceux des mairies, puis ceux des arrêtés publics. */
export function useTravaux(): Travaux[] {
  const [t, setT] = useState<Travaux[]>([])
  useEffect(() => {
    (travauxOnce ??= Promise.all([lireTravaux(contenusUrl('travaux.json')), lireTravaux(dataUrl('travaux.json')), masquesImports()])
      .then(([m, p, x]) => fusionTravaux(m, p, x))).then(setT)
  }, [])
  const today = parisNow().date
  return t.filter(x => x.fin >= today)
}

let messagesOnce: Promise<MairieMessage[]> | null = null
/** Messages des mairies en cours ou à venir (fin non dépassée), chargés une fois. */
export function useMessages(): MairieMessage[] {
  const [m, setM] = useState<MairieMessage[]>([])
  useEffect(() => {
    (messagesOnce ??= fetch(contenusUrl('messages.json'), { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : { messages: [] })).then(d => (Array.isArray(d.messages) ? d.messages : [])).catch(() => [])).then(setM)
  }, [])
  const today = parisNow().date
  return m.filter(x => x.fin >= today)
}

export interface Parcours { id: string; nom: string; texte: string; usage: 'pied' | 'velo' | 'mixte'; metres: number; forme: 'boucle' | 'aller-retour' | 'simple'; commune_nom?: string; agglo?: boolean; verifie_le?: string; coords: [number, number][]
  /** profil d'altitude [mètres depuis le départ, altitude], montée et descente cumulées (IGN), quand ils ont pu être calculés */
  profil?: [number, number][]; montee?: number; descente?: number
  /** balade reprise d'une source publique (data/<territoire>/balades.json) : office de tourisme ou « OpenStreetMap » ; absente pour celles des mairies */
  source?: string; lien?: string
  /** false : tracé inconnu, coords ne contient que le point de départ */
  trace?: false
  /** balade reprise que la mairie met en avant (publiée avec ses parcours) */
  avant?: boolean
  /** photos publiées par la mairie (contenus/<territoire>/photos/), la première sert de vignette ; crédit commun */
  photos?: { photo: string; legende: string }[]; photo_credit?: string }
const lireParcours = (url: string): Promise<Parcours[]> => fetch(url, { cache: 'no-cache' })
  .then(r => (r.ok ? r.json() : { parcours: [] })).then(d => (Array.isArray(d.parcours) ? d.parcours : [])).catch(() => [])
/** Contenus repris des sources publiques que les mairies ont masqués (contenus/<territoire>/imports.json) : « evenement:<id> », « balade:<id> », « travaux:<id> ». */
let masquesOnce: Promise<Set<string>> | null = null
const masquesImports = () => (masquesOnce ??= fetch(contenusUrl('imports.json'), { cache: 'no-cache' })
  .then(r => (r.ok ? r.json() : { masques: [] }))
  .then(d => new Set<string>((Array.isArray(d.masques) ? d.masques : []).map((m: { type: string; id: string }) => `${m.type}:${m.id}`)))
  .catch(() => new Set<string>()))

/** Une balade reprise d'une source publique déjà proposée par la mairie (mise en avant, ou nom en commun et départ à moins de 1 km)
 * n'est pas répétée ; celles que la mairie a masquées sont retirées. */
export function fusionParcours(mairie: Parcours[], publiques: Parcours[], masques = new Set<string>()): Parcours[] {
  const ids = new Set(mairie.map(m => m.id))
  const doublon = (b: Parcours) => ids.has(b.id) || mairie.some(m => distance(m.coords[0][1], m.coords[0][0], b.coords[0][1], b.coords[0][0]) < 1000
    && [...motsTitre(b.nom)].some(w => motsTitre(m.nom).has(w)))
  return [...mairie, ...publiques.filter(b => b.coords?.length && !masques.has(`balade:${b.id}`) && !doublon(b))]
}
let parcoursOnce: Promise<Parcours[]> | null = null
/** Parcours des mairies (contenus/<territoire>/parcours.json), puis balades des sources publiques (data/<territoire>/balades.json). */
export function useParcours(): Parcours[] {
  const [p, setP] = useState<Parcours[]>([])
  useEffect(() => {
    (parcoursOnce ??= Promise.all([lireParcours(contenusUrl('parcours.json')), lireParcours(dataUrl('balades.json')), masquesImports()]).then(([m, b, x]) => fusionParcours(m, b, x))).then(setP)
  }, [])
  return p
}

export interface Evenement {
  id: string; titre: string; texte: string; cat: string; cat_label: string; debut: string; fin: string; heure_debut: string; heure_fin: string
  lieu: string; adresse: string; lat: number; lon: number; prix: string; lien: string; commune_nom?: string; agglo?: boolean
  /** autres communes du territoire qui ont saisi le même événement (un seul exemplaire publié) */
  aussi?: { commune: string; commune_nom: string; agglo?: boolean }[]
  /** événement repris d'une source publique : son auteur (office de tourisme, « Site de la mairie (domaine) », « OpenAgenda : agenda (openagenda.com) ») ; absent pour ceux saisis par les mairies */
  source?: string
  /** « site » : repris de l'agenda du site de la mairie (ou de son agenda OpenAgenda) ; absent : DATAtourisme (ou saisi par la mairie, sans source) */
  origine?: 'site'
  /** licence des contenus repris d'OpenAgenda (« Licence Ouverte v2.0 »), à citer avec la source */
  licence?: string
  /** « commune » : le site ne donne pas de lieu précis, l'événement est rattaché à la commune (position = centre de la commune) */
  position?: 'commune'
  /** commune où a lieu un événement relayé par le site d'une commune voisine (commune_nom : celle qui le publie) */
  ville?: string
  /** événement repris que la mairie met en avant (publié avec ses événements) */
  avant?: boolean
  /** photo publiée par la mairie (contenus/<territoire>/photos/) et son crédit */
  photo?: string; photo_credit?: string
}
const lireEvenements = (url: string): Promise<Evenement[]> => fetch(url, { cache: 'no-cache' })
  .then(r => (r.ok ? r.json() : { evenements: [] })).then(d => (Array.isArray(d.evenements) ? d.evenements : [])).catch(() => [])
/** L'événement a une position précise (pas seulement le centre de sa commune) : il se place sur la carte et près des lieux. */
export const lieuPrecis = (e: Evenement) => e.position !== 'commune'
const motsTitre = (s: string) => new Set(s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 5))
/** Un événement repris (office de tourisme, site de la mairie) déjà publié par la mairie (mis en avant, ou même jour, au même endroit ou de même titre)
 * n'est pas répété ; ceux que la mairie a masqués sont retirés. */
export function fusionAgenda(mairie: Evenement[], tourisme: Evenement[], masques = new Set<string>()): Evenement[] {
  const ids = new Set(mairie.map(m => m.id))
  const doublon = (t: Evenement) => ids.has(t.id) || mairie.some(m => m.debut === t.debut && ((lieuPrecis(t) && distance(m.lat, m.lon, t.lat, t.lon) < 300)
    || [...motsTitre(t.titre)].some(w => motsTitre(m.titre).has(w))))
  return [...mairie, ...tourisme.filter(t => !masques.has(`evenement:${t.id}`) && !doublon(t))]
}
let evtOnce: Promise<Evenement[]> | null = null
/** Événements publiés par les mairies (contenus/<territoire>/evenements.json) et repris des offices de tourisme
 * (data/<territoire>/agenda.json), pas encore terminés, du plus proche au plus lointain. */
export function useEvenements(): Evenement[] {
  const [e, setE] = useState<Evenement[]>([])
  useEffect(() => {
    (evtOnce ??= Promise.all([lireEvenements(contenusUrl('evenements.json')), lireEvenements(dataUrl('agenda.json')), masquesImports()]).then(([m, t, x]) => fusionAgenda(m, t, x)))
      .then((l: Evenement[]) => setE(l.filter(x => x.fin >= parisNow().date).sort((a, b) => a.debut.localeCompare(b.debut) || (a.heure_debut || '99').localeCompare(b.heure_debut || '99'))))
  }, [])
  return e
}

let poisOnce: Promise<Pois | null> | null = null
/** Lieux utiles, chargés une seule fois (null tant qu'ils ne sont pas arrivés ou s'ils manquent). */
export function usePois(): Pois | null {
  const [p, setP] = useState<Pois | null>(null)
  useEffect(() => { (poisOnce ??= loadPois()).then(setP) }, [])
  return p
}

/** Horaires OSM (« Mo-Fr 08:30-12:00; Sa off ») en clair, une ligne par règle : « lun.-ven. 08:30-12:00 », « sam. fermé ». */
export function hoursLabel(h: string): string[] {
  const days: Record<string, string> = { Mo: 'lun.', Tu: 'mar.', We: 'mer.', Th: 'jeu.', Fr: 'ven.', Sa: 'sam.', Su: 'dim.', PH: 'jours fériés' }
  const mois: Record<string, string> = { Jan: 'janv.', Feb: 'févr.', Mar: 'mars', Apr: 'avr.', May: 'mai', Jun: 'juin', Jul: 'juil.', Aug: 'août', Sep: 'sept.', Oct: 'oct.', Nov: 'nov.', Dec: 'déc.' }
  const an = Number(parisNow().date.slice(0, 4))
  return h.split(/\s*;\s*/).filter(Boolean)
    // exceptions datées déjà passées (« 2024 May 20 off ») : retirées
    .filter(r => { const ans = [...r.matchAll(/\b(\d{4}) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g)].map(x => Number(x[1])); return !ans.length || Math.max(...ans) >= an })
    .map(r => r.replace(/\b(\d{4}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\b/g, (_, y, m, d) => `${Number(d)} ${mois[m]} ${y}`)
      .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, m => mois[m]).replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, d => days[d])
      .replace(/\b(off|closed)\b/g, 'fermé').replace(/24\/7/, '24 h/24, 7 j/7').replace(/,(?=\d)/g, ', ').replace(/\.,(?=\S)/g, '., ').replace(/(\S)-(\d{1,2} \S+ \d{4})/g, '$1 au $2'))
}

// ouvert ou fermé maintenant, d'après les horaires OSM, dans leurs formes courantes : jours et plages (« Mo-Fr 08:30-12:00,14:00-18:00 ;
// Sa 09:00-12:00 ; Su,PH off »), mois (« Mar-Oct Sa 08:30-18:00 », « Sep-Jun: Su 14:00-18:00 »), dates d'exception
// (« 2026 Sep 01-2026 Nov 18 closed »), « 24/7 ». Au-delà (lever du soleil, semaines, règles de repli « || », commentaires),
// rien n'est affiché plutôt qu'un état deviné.
const JOUR_OSM = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const JOUR_NOM = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const MOIS_OSM = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const J_OSM = '(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)', M_OSM = `(?:${MOIS_OSM.join('|')})`
const RE_JOURS = new RegExp(`^(${J_OSM}(?:-${J_OSM})?(?:,${J_OSM}(?:-${J_OSM})?)*):?(?:\\s+|$)`)
const RE_MOIS = new RegExp(`^(${M_OSM}(?:-${M_OSM})?(?:,${M_OSM}(?:-${M_OSM})?)*):?(?:\\s+|$)`)
const RE_DATES = new RegExp(`^(\\d{4}) (${M_OSM}) (\\d{1,2})(?:-(?:(\\d{4}) )?(?:(${M_OSM}) )?(\\d{1,2}))?:?(?:\\s+|$)`)
const RE_PLAGES = /^\d{1,2}:\d{2}-\d{1,2}:\d{2}(?:,\d{1,2}:\d{2}-\d{1,2}:\d{2})*$/

type Plages = [number, number][]
/** Une règle des horaires : à quels mois, dates, jours elle s'applique (absent : tous), et ses plages en minutes depuis
 *  minuit (une plage qui passe minuit finit après 1440 ; vide : fermé). */
interface RegleOsm { mois?: Set<number>; du?: string; au?: string; jours?: Set<number>; ph: boolean; sansJours: boolean; plages: Plages; ajout?: boolean }

/** Plage cyclique d'indices (« Sep-Jun » : de septembre à juin en passant par janvier). */
const cycle = (a: number, b: number, n: number) => { const r: number[] = []; for (let i = a; ; i = (i + 1) % n) { r.push(i); if (i === b) break } return r }
const iso = (an: string, mois: string, jour: string) => `${an}-${String(MOIS_OSM.indexOf(mois) + 1).padStart(2, '0')}-${jour.padStart(2, '0')}`

function reglesOsm(h: string): RegleOsm[] | null {
  if (/\|\||"|\[|\bweek\b/.test(h)) return null
  if (h.trim() === '24/7') return [{ ph: true, sansJours: true, plages: [[0, 1440]] }]
  // « Th, Fr » : une seule liste de jours ; « …, Sa 10:00-17:00 » : une règle de plus
  const texte = h.replace(new RegExp(`\\b(${J_OSM}),\\s+(?=${J_OSM}\\b)`, 'g'), '$1,')
  const regles: RegleOsm[] = []
  // « ; » : la règle remplace les précédentes pour ses jours ; « , » : elle ajoute ses plages (« Mo-Th 11:30-13:30, Mo 16:00-19:30 »)
  const morceaux = texte.split(new RegExp(`(\\s*;\\s*|,\\s+(?=(?:${J_OSM}|${M_OSM}|\\d{4})\\b))`))
  for (let m = 0; m < morceaux.length; m += 2) {
    let r = morceaux[m].trim()
    if (!r) continue
    const regle: RegleOsm = { ph: false, sansJours: true, plages: [], ajout: m > 0 && morceaux[m - 1].trim() === ',' }
    const dt = r.match(RE_DATES)
    if (dt) {
      regle.du = iso(dt[1], dt[2], dt[3])
      regle.au = dt[6] ? iso(dt[4] ?? dt[1], dt[5] ?? dt[2], dt[6]) : regle.du
      r = r.slice(dt[0].length)
    }
    const mo = r.match(RE_MOIS)
    if (mo) {
      regle.mois = new Set(mo[1].split(',').flatMap(x => { const [a, b = a] = x.split('-').map(m => MOIS_OSM.indexOf(m)); return cycle(a, b, 12) }))
      r = r.slice(mo[0].length)
    }
    const jo = r.match(RE_JOURS)
    if (jo) {
      regle.sansJours = false
      const jours = new Set<number>()
      for (const x of jo[1].split(',')) {
        if (x === 'PH') { regle.ph = true; continue }
        const [a, b = a] = x.split('-').map(j => JOUR_OSM.indexOf(j))
        if (a < 0 || b < 0) return null
        cycle(a, b, 7).forEach(j => jours.add(j))
      }
      if (jours.size) regle.jours = jours
      r = r.slice(jo[0].length)
    }
    const plages = r.replace(/\s+/g, '')
    if (plages !== 'off' && plages !== 'closed') {
      if (!RE_PLAGES.test(plages)) return null
      regle.plages = plages.split(',').map(x => {
        const [s, e] = x.split('-').map(t => { const [hh, mm] = t.split(':').map(Number); return hh * 60 + mm })
        return [s, e <= s ? e + 1440 : e]
      })
    }
    regles.push(regle)
  }
  return regles.length ? regles : null
}

/** Plages d'une date : la dernière règle qui s'y applique l'emporte (règle OSM). Un jour férié n'a d'horaires que si une
 *  règle le vise (« PH », ou sans jour précisé), une période que si une règle la couvre ; sinon : inconnu (null). */
function plagesOsm(regles: RegleOsm[], date: string): Plages | null {
  const ferie = jourFerie(date), jour = new Date(`${date}T12:00:00Z`).getUTCDay(), mois = Number(date.slice(5, 7)) - 1
  const vaut = (r: RegleOsm) => (!r.mois || r.mois.has(mois)) && (!r.du || (date >= r.du && date <= r.au!))
  // horaires donnés seulement pour d'autres mois (« Mar-Oct … » en décembre) : la période n'est pas décrite, rien n'est déduit
  if (!regles.some(vaut)) return null
  let res: Plages | null = ferie ? null : []
  for (const r of regles) {
    if (!vaut(r)) continue
    if (ferie ? r.ph || r.sansJours : r.sansJours || r.jours?.has(jour)) res = r.ajout && r.plages.length ? [...(res ?? []), ...r.plages] : r.plages
  }
  return res
}

/** Jours fériés nationaux d'une année (dates ISO) : dates fixes, lundi de Pâques, Ascension, lundi de Pentecôte. */
const feriesAnnee = new Map<number, Set<string>>()
export function jourFerie(date: string): boolean {
  const an = Number(date.slice(0, 4))
  let f = feriesAnnee.get(an)
  if (!f) {
    // dimanche de Pâques (calendrier grégorien, méthode de Meeus)
    const a = an % 19, b = Math.floor(an / 100), c = an % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25)
    const hh = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - hh - k) % 7
    const m = Math.floor((a + 11 * hh + 19 * l) / 433), mois = Math.floor((hh + l - 7 * m + 90) / 25), jour = (hh + l - 7 * m + 33 * mois + 19) % 32
    const paques = `${an}-${String(mois).padStart(2, '0')}-${String(jour).padStart(2, '0')}`
    f = new Set([...['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map(x => `${an}-${x}`),
      addDays(paques, 1), addDays(paques, 39), addDays(paques, 50)])
    feriesAnnee.set(an, f)
  }
  return f.has(date)
}

const heureMin = (m: number) => { m %= 1440; const h = Math.floor(m / 60), mm = m % 60; return m === 0 ? 'minuit' : `${h} h${mm ? ` ${String(mm).padStart(2, '0')}` : ''}` }

/** « Ouvert · ferme à 18 h », « Fermé · ouvre lundi à 9 h », ou null si les horaires ne se lisent pas avec certitude.
 *  Un jour férié dont les horaires ne disent rien n'est pas deviné : rien ce jour-là, et la prochaine ouverture n'est pas
 *  annoncée au-delà. */
export function etatOuverture(h: string, date: string, sec: number): { ouvert: boolean; suite: string } | null {
  const regles = reglesOsm(h)
  if (!regles || regles.every(r => !r.plages.length)) return null
  const auj = plagesOsm(regles, date), veille = plagesOsm(regles, addDays(date, -1)) ?? []
  if (!auj) return null
  const t = Math.floor(sec / 60) % 1440
  const enCours = [...auj, ...veille.filter(([, e]) => e > 1440).map(([s, e]): [number, number] => [s - 1440, e - 1440])].find(([s, e]) => s <= t && t < e)
  if (enCours) return { ouvert: true, suite: enCours[1] - enCours[0] >= 1440 ? '24 h/24' : `ferme à ${heureMin(enCours[1])}` }
  for (let k = 0; k < 8; k++) {
    const d = addDays(date, k), p = k === 0 ? auj : plagesOsm(regles, d)
    if (!p) break
    const debut = p.map(([s]) => s).filter(s => k > 0 || s > t).sort((a, b) => a - b)[0]
    if (debut != null) return { ouvert: false, suite: `ouvre ${k === 0 ? '' : k === 1 ? 'demain ' : `${JOUR_NOM[new Date(`${d}T12:00:00Z`).getUTCDay()]} `}à ${heureMin(debut)}` }
  }
  return { ouvert: false, suite: '' }
}

/** Semaine type, du lundi au dimanche, jours aux horaires identiques regroupés : [« Lundi – jeudi », « 11 h 30 – 13 h 30,
 *  16 h – 19 h 30 », aujourd'hui ?]. Chaque jour est lu sur sa prochaine date non fériée (période en cours) ; les exceptions
 *  datées et les jours fériés restent dans le libellé brut. null si un jour ne se lit pas avec certitude. */
export function semaineOsm(h: string, date: string): { jours: string; plages: string; auj: boolean }[] | null {
  const regles = reglesOsm(h)?.filter(r => !r.du)
  if (!regles?.length || regles.every(r => !r.plages.length)) return null
  const today = new Date(`${date}T12:00:00Z`).getUTCDay()
  const ligne = (p: Plages) => (!p.length ? 'Fermé' : p.some(([s, e]) => e - s >= 1440) ? '24 h/24'
    : p.slice().sort((x, y) => x[0] - y[0]).map(([s, e]) => `${heureMin(s)} – ${heureMin(e)}`).join(', '))
  const jours: { j: number; plages: string }[] = []
  for (const j of [1, 2, 3, 4, 5, 6, 0]) {
    let d = date
    for (let k = 0; k < 14; k++) { d = addDays(date, k); if (new Date(`${d}T12:00:00Z`).getUTCDay() === j && !jourFerie(d)) break }
    const p = plagesOsm(regles, d)
    if (!p) return null
    jours.push({ j, plages: ligne(p) })
  }
  const nom = (j: number) => JOUR_NOM[j][0].toUpperCase() + JOUR_NOM[j].slice(1)
  const out: { jours: string; plages: string; auj: boolean }[] = []
  for (let i = 0; i < 7;) {
    let k = i
    while (k + 1 < 7 && jours[k + 1].plages === jours[i].plages) k++
    const groupe = jours.slice(i, k + 1)
    out.push({ jours: k === i ? nom(jours[i].j) : k === 6 && i === 0 ? 'Tous les jours' : `${nom(jours[i].j)} – ${JOUR_NOM[jours[k].j]}`, plages: jours[i].plages, auj: groupe.some(x => x.j === today) })
    i = k + 1
  }
  return out
}

export const fmtEur =(v: number) => (v === 0 ? 'Gratuit' : v.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }))

/** « Gare du Péage-de-Roussillon », « Gare de Valence », « Gare des Arcs », « Gare de la Part-Dieu »… */
export function stationLabel(name: string): string {
  if (/^Le /.test(name)) return `Gare du ${name.slice(3)}`
  if (/^Les /.test(name)) return `Gare des ${name.slice(4)}`
  if (/^La /.test(name)) return `Gare de la ${name.slice(3)}`
  if (/^L'/.test(name)) return `Gare de l'${name.slice(2)}`
  return `Gare de ${name}`
}

// ------------------------------------------------------------------ trains

export interface TrainRow { dep: number; arr: number; svc: number; mode: string; line: string; number: string; from: string; to: string; noPickup: boolean; noDrop: boolean }
export interface TrainPass extends TrainRow { abs: number; date: string }

export const TRAIN_MODE: Record<string, { label: string; color: string }> = {
  'Train TER': { label: 'TER', color: '#1e3a8a' },
  'TGV INOUI': { label: 'TGV', color: '#8a1538' },
  'OUIGO': { label: 'OUIGO', color: '#d6006f' },
  'INTERCITES': { label: 'IC', color: '#00577d' },
  'INTERCITES de nuit': { label: 'IC Nuit', color: '#2b2b6b' },
  'ICE': { label: 'ICE', color: '#5b6770' },
}

/** Prochains départs (ou arrivées) de trains dans une gare, à partir d'un instant, sur quelques jours. */
export function trainPasses(net: Network, station: number, from: { date: string; sec: number }, opts: { kind?: 'dep' | 'arr'; limit?: number; horizonDays?: number; modes?: Set<string> } = {}): TrainPass[] {
  const rows = net.trains[station] ?? []
  const kind = opts.kind ?? 'dep'
  const name = net.stations[station]?.name
  const out: TrainPass[] = []
  for (let d = -1; d <= (opts.horizonDays ?? 1); d++) {
    const date = addDays(from.date, d)
    const k = dayIndex(net, date)
    if (k < 0 || k >= net.windowDays) continue
    for (const r of rows) {
      if (net.trainServices[r.svc][k] !== '1') continue
      if (opts.modes && !opts.modes.has(r.mode)) continue
      if (kind === 'dep' && (r.noPickup || r.to === name)) continue
      if (kind === 'arr' && (r.noDrop || r.from === name)) continue
      const t = kind === 'dep' ? r.dep : r.arr
      const abs = t + d * 86400
      if (abs < from.sec) continue
      out.push({ ...r, abs, date })
    }
  }
  out.sort((a, b) => a.abs - b.abs)
  return out.slice(0, opts.limit ?? 10)
}
