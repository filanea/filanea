import { BRAND } from './brand'
import { INTERFACE_B } from './interface'
import type { ComponentChildren } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Fares, Kind, Network, Pois, type Poi, type PoiCategory, Trip, loadFares, loadNetwork, parisNow, distance, useMessages, usePois, useParcours, useEvenements, useIdentite, useTravaux, inWindow, lieuPrecis, addDays, type Evenement } from './net'
import type { Journey } from './router'
import { MapView, type Basemap } from './map'
import type { Map as MLMap } from 'maplibre-gl'
import { BandeauMesure, Icon, RoutePreview } from './ui'
import { regler as reglerAudience } from './audience'
import { RoutePreviewCard } from './preview'
import { LOCATION_META, useFavorites } from './store'
import { Explore, PlaceView, RouteView, THEMES, type Theme, type UsageBalade } from './views/explore'
import { ParcoursView } from './views/parcours'
import { EvenementView, SalleView } from './views/evenements'
import { TravauxView } from './views/travaux'
import { FILTRE_VIDE, filtrerEvenement, type Periode, salles as grouperSalles, type FiltreAgenda } from './agenda'
import { LieuView } from './views/lieu'
import { Recherche } from './views/recherche'
import { TripView, TripState, initialTrip } from './views/trip'
import { AlertsView, FaresView, MeView, SourcesView } from './views/more'
import { TraficView, useTrafic } from './views/trafic'
import { AccueilCompact, ListeCarte, useSurLaCarte, type ActionCarte, type CarteAccueil } from './views/surlacarte'
import { TENANT, COMMUNE, CHOISIR, contenusUrl, storageKey, communeMemorisee, communeHref, loadCommunes, type Commune } from './tenant'
import { CommunePicker } from './views/communes'
import { PoiBadge, definirStyleIcones } from './poiIcons'
import { couleurLisible, couleurValide, type Ambiance } from './couleurCommune'
import { compter } from './mesure'
import { useRetour } from './retour'

type Tab = 'explore' | 'trip' | 'alerts' | 'me'
type Detail = { kind: 'place'; id: number } | { kind: 'route'; id: number; from?: number; dir?: number } | { kind: 'sources' } | { kind: 'fares' } | { kind: 'parcours'; id: string } | { kind: 'evenement'; id: string } | { kind: 'poi'; id: number } | { kind: 'salle'; cle: string } | { kind: 'travaux'; id: string } | { kind: 'liste' }
type Snap = 'peek' | 'half' | 'full'
type Pos = { lat: number; lon: number; simulated: boolean; reason?: string; at?: string }

/** Navigation principale : les rubriques de la commune ; « Transports » regroupe départs, itinéraire, info trafic et trajets enregistrés. */
const SECTION_ICONE: Record<Theme, string> = { accueil: 'locate', transports: 'bus', lieux: 'pin', agenda: 'calendar', balades: 'walk' }
const SOUS_TRANSPORTS: [Tab, string][] = [['explore', 'Départs'], ['trip', 'Itinéraire'], ['alerts', 'Info trafic'], ['me', 'Mes trajets']]

const isDesktop = () => window.matchMedia('(min-width: 900px)').matches
/** Piste B : petit écran en hauteur (zoom à 200 % ou 400 %, téléphone à l'horizontale) → l'app devient une page qui défile. */
const estCompact = () => INTERFACE_B && window.innerHeight < 500

/** Piste B : les cinq rubriques du dock ; « Bus » reprend la rubrique Transports, « Trafic » l'info trafic. */
type RubriqueB = 'transports' | 'lieux' | 'agenda' | 'balades' | 'trafic'
const DOCK: [RubriqueB, string, string][] = [['transports', 'Bus', 'bus'], ['lieux', 'Lieux', 'pin'], ['agenda', 'Agenda', 'calendar'], ['balades', 'Balades', 'walk'], ['trafic', 'Trafic', 'alert']]
/** Hauteur réservée au dock sous le panneau (téléphone), marges comprises. */
const DOCK_H = 92
/** Blason par défaut : les initiales de la commune (« Ville d'Annonay » → VA, « Annonay » → AN). */
const initiales = (nom: string) => {
  const mots = nom.split(/[\s'’-]+/).filter(m => m.length > 2 || /^[A-ZÀ-Ý]/.test(m))
  return (mots.length > 1 ? mots[0][0] + mots[1][0] : nom.slice(0, 2)).toUpperCase()
}

type MapKey = Kind | 'gares' | 'lieux' | 'parcours' | 'evenements' | 'travaux'
const ALL_KINDS: MapKey[] = ['urbain', 'tad', 'scolaire', 'region', 'gares', 'lieux', 'parcours', 'evenements', 'travaux']
// v3 : ajout des lieux utiles, affichés par défaut (une préférence v2 les aurait masqués)
// v5 : ajout des événements, affichés par défaut
// v6 : carte allégée par défaut (réseau urbain et lieux) ; le reste s'active par les puces
// v7 : carte de la commune d'abord : lieux, agenda et balades affichés avec le réseau urbain
// v8 : ajout des travaux publiés par les mairies, affichés par défaut
const KINDS_KEY = storageKey('map-kinds:v8')
const DEFAULT_KINDS: MapKey[] = ['urbain', 'lieux', 'parcours', 'evenements', 'travaux']
const TRANSPORTS: MapKey[] = ['urbain', 'tad', 'scolaire', 'region', 'gares']

/** Types de lignes affichés sur la carte : le choix fait sur l'appareil, sinon ceux que propose la commune, sinon le défaut.
 *  Seul un geste de l'habitant est mémorisé, pour que la carte suive les réglages de la mairie tant qu'il n'a rien changé. */
function useMapKinds(proposes: MapKey[] | null) {
  const [choix, setChoix] = useState<MapKey[] | null>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(KINDS_KEY) || 'null')
      if (Array.isArray(v)) return ALL_KINDS.filter(k => v.includes(k))
    } catch { /* stockage indisponible */ }
    return null
  })
  const kinds = choix ?? proposes ?? DEFAULT_KINDS
  const fixer = (v: MapKey[]) => { setChoix(v); try { localStorage.setItem(KINDS_KEY, JSON.stringify(v)) } catch { /* idem */ } }
  const toggle = (k: MapKey) => fixer(basculer(kinds, k))
  const setGroup = (group: MapKey[], on: boolean) => fixer(grouper(kinds, group, on))
  return { kinds, toggle, setGroup }
}
const basculer = (cur: MapKey[], k: MapKey) => (cur.includes(k) ? cur.filter(x => x !== k) : ALL_KINDS.filter(x => x === k || cur.includes(x)))
const grouper = (cur: MapKey[], group: MapKey[], on: boolean) => ALL_KINDS.filter(x => (group.includes(x) ? on : cur.includes(x)))

/** Couches montrées par un thème de l'écran Explorer (null : les préférences de l'appareil). */
function couchesDuTheme(t: Theme, base: MapKey[]): MapKey[] | null {
  if (t === 'accueil') return null
  if (t === 'transports') { const tr = base.filter(k => TRANSPORTS.includes(k)); return tr.length ? tr : ['urbain'] }
  return [t === 'lieux' ? 'lieux' : t === 'agenda' ? 'evenements' : 'parcours']
}

const RUBRIQUE_COUCHE: Partial<Record<MapKey, Theme>> = { evenements: 'agenda', parcours: 'balades', lieux: 'lieux' }

/** Couches de la carte, dans le menu « Carte » (les rubriques choisissent déjà la leur : ce menu sert à en ajouter ou en
 * retirer) ; lieux et transports ont leur réglage fin (catégories, réseaux) dans leur légende. */
function CouchesCarte({ net, pois, parcours, evenements, travaux, kinds, toggle, setGroup, onLegende }: {
  net: Network; pois: Pois | null; parcours: boolean; evenements: boolean; travaux: boolean; kinds: MapKey[]
  toggle: (k: MapKey) => void; setGroup: (g: MapKey[], on: boolean) => void; onLegende: (m: Exclude<Menu, null>) => void
}) {
  const transports = TRANSPORTS.filter(k => (k === 'gares' ? net.stations.length > 0 : net.routes.some(r => r.kind === k)))
  const transportsOn = transports.some(k => kinds.includes(k))
  const ligne = (cle: string, on: boolean, label: string, basculer: () => void, reglage?: [string, Exclude<Menu, null>]) => (
    <li key={cle} class="couche">
      <label class="toggle"><input type="checkbox" checked={on} onChange={basculer} /><span class={`swatch swatch-${cle}`} aria-hidden="true" />{label}</label>
      {reglage && <button class="link" onClick={() => onLegende(reglage[1])} aria-label={`${reglage[0]} : ${label.toLowerCase()}`}>{reglage[0]}</button>}
    </li>
  )
  return (
    <ul class="couches">
      {pois && ligne('lieux', kinds.includes('lieux'), 'Lieux', () => toggle('lieux'), ['Catégories', 'lieux'])}
      {ligne('transports', transportsOn, 'Transports', () => setGroup(transports, !transportsOn), ['Réseaux', 'transports'])}
      {evenements && ligne('evenements', kinds.includes('evenements'), 'Agenda', () => toggle('evenements'))}
      {parcours && ligne('parcours', kinds.includes('parcours'), 'Balades', () => toggle('parcours'))}
      {travaux && ligne('travaux', kinds.includes('travaux'), 'Travaux', () => toggle('travaux'))}
    </ul>
  )
}
type Menu = 'lieux' | 'transports' | null

/** Choix des transports affichés : réseau local, cars Région, gares. */
function TransportLegend({ net, kinds, toggle, setGroup, onClose }: {
  net: Network; kinds: MapKey[]; toggle: (k: MapKey) => void; setGroup: (g: MapKey[], on: boolean) => void; onClose: () => void
}) {
  const has = (k: Kind) => net.routes.some(r => r.kind === k)
  const dispo = TRANSPORTS.filter(k => (k === 'gares' ? net.stations.length > 0 : has(k as Kind)))
  const labels: Record<string, string> = { urbain: `Bus ${net.tenant.name}`, tad: 'Transport à la demande', scolaire: 'Lignes scolaires', region: 'Cars Région', gares: 'Gares et trains' }
  const swatch = (k: MapKey) => (k === 'gares' ? '#1e3a8a' : net.routes.find(r => r.kind === k)?.color ?? '#888')
  const tous = dispo.every(k => kinds.includes(k))
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, button')?.focus()
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  return (
    <div class="poi-legend" role="dialog" aria-label="Transports sur la carte" ref={ref}>
      <div class="poi-legend-head">
        {/* une partie seulement affichée : case « mixte » (ni cochée ni vide), annoncée comme telle */}
        <label class="toggle"><input type="checkbox" checked={tous} ref={el => { if (el) el.indeterminate = !tous && dispo.some(k => kinds.includes(k)) }}
          onChange={() => setGroup(dispo, !tous)} /> <strong>Transports sur la carte</strong></label>
        <button class="tip-close" onClick={onClose} aria-label="Fermer"><Icon name="close" size={16} /></button>
      </div>
      <ul class="poi-legend-list">
        {dispo.map(k => {
          const on = kinds.includes(k)
          return (
            <li key={k}>
              <button role="checkbox" aria-checked={on} class={on ? '' : 'hidden-cat'} onClick={() => toggle(k)}>
                <span class="legend-trait" style={{ background: swatch(k) }} aria-hidden="true" />
                <span class="poi-legend-label">{labels[k]}</span>
                <span class="poi-legend-check" aria-hidden="true">{on ? <Icon name="check" size={16} /> : null}</span>
              </button>
            </li>
          )
        })}
      </ul>
      <p class="tip-src">Touchez une ligne sur la carte pour sa fiche et ses horaires.</p>
    </div>
  )
}

export function App() {
  const [net, setNet] = useState<Network | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [commune, setCommune] = useState<Commune | null | undefined>(COMMUNE ? undefined : null)
  // commune déjà choisie sur cet appareil : on la rouvre directement (sauf demande explicite de changer)
  const memo = !TENANT && !CHOISIR ? communeMemorisee() : null
  useEffect(() => { if (memo) location.replace(communeHref(memo)) }, [])
  useEffect(() => {
    if (!TENANT) return
    loadNetwork().then(setNet).catch(e => setError(String(e.message ?? e)))
    if (COMMUNE) loadCommunes().then(cs => setCommune(cs.find(c => c.code === COMMUNE && c.territoire === TENANT) ?? null)).catch(() => setCommune(null))
  }, [])
  if (!TENANT) return memo ? <div class="splash"><div class="spinner" /><p>Ouverture de votre commune…</p></div> : <CommunePicker />
  if (error) return (
    <div class="splash" role="alert"><strong>Impossible de charger les données</strong>
      <p>{navigator.onLine ? 'Les lignes et les horaires n’ont pas pu être lus. Réessayez dans un instant.' : 'Pas de connexion internet. Vérifiez le réseau mobile ou le wifi.'}</p>
      {navigator.onLine && <p class="small">Détail technique : {error}</p>}
      <button class="btn primary" onClick={() => location.reload()}>Réessayer</button>
    </div>
  )
  if (!net || commune === undefined) return <div class="splash" role="status"><div class="spinner" aria-hidden="true" /><p>Chargement des lignes et des horaires…</p></div>
  return <Shell net={net} commune={commune} />
}

function Shell({ net, commune }: { net: Network; commune: Commune | null }) {
  const [now, setNow] = useState(parisNow())
  useEffect(() => { const t = setInterval(() => setNow(parisNow()), 30000); return () => clearInterval(t) }, [])

  // position : réelle si disponible et sur le territoire, sinon simulée au pôle principal (configuration du territoire)
  const hub = useMemo(() => {
    // commune choisie : l'arrêt de bus ou de car le plus proche de son centre
    if (commune) {
      const bus = net.places.filter(p => p.feeds.some(f => f !== 'train'))
      const p = (bus.length ? bus : net.places).reduce((a, b) => (distance(commune.lat, commune.lon, b.lat, b.lon) < distance(commune.lat, commune.lon, a.lat, a.lon) ? b : a))
      return { lat: p.lat, lon: p.lon, at: p.name }
    }
    const d = net.tenant.default_place
    if (d) {
      const p = net.places.reduce((a, b) => (distance(d.lat, d.lon, b.lat, b.lon) < distance(d.lat, d.lon, a.lat, a.lon) ? b : a))
      return { lat: p.lat, lon: p.lon, at: d.name }
    }
    const p = net.places.filter(p => /gare rout/i.test(p.name)).sort((a, b) => b.feeds.length - a.feeds.length)[0] ?? net.places[0]
    return { lat: p.lat, lon: p.lon, at: p.name }
  }, [net, commune])
  const [pos, setPos] = useState<Pos>({ ...hub, simulated: true, reason: 'Localisation en attente' })
  const locate = () => {
    if (!('geolocation' in navigator)) { setPos(p => ({ ...p, reason: 'Géolocalisation indisponible' })); return }
    navigator.geolocation.getCurrentPosition(
      g => {
        const { latitude: lat, longitude: lon } = g.coords
        if (distance(lat, lon, net.tenant.center[1], net.tenant.center[0]) > 25000) setPos({ ...hub, simulated: true, reason: 'Vous êtes hors du territoire' })
        else { setPos({ lat, lon, simulated: false }); setFocus({ lat, lon, zoom: 15.5, force: true, key: Date.now() }) }
      },
      e => setPos({ ...hub, simulated: true, reason: e.code === 1 ? 'Position non partagée' : 'Position introuvable' }),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    )
  }
  useEffect(locate, [])
  // piste B : connexion perdue en cours de route (les horaires déjà chargés restent consultables)
  const [enLigne, setEnLigne] = useState(navigator.onLine)
  useEffect(() => {
    const maj = () => setEnLigne(navigator.onLine)
    addEventListener('online', maj); addEventListener('offline', maj)
    return () => { removeEventListener('online', maj); removeEventListener('offline', maj) }
  }, [])
  // piste B : avis « position non partagée » sur la carte d'accueil (masquable), choix du point de départ
  const [avisPosFerme, setAvisPosFerme] = useState(false)
  const [choixDepart, setChoixDepart] = useState(false)
  const [geoBloquee, setGeoBloquee] = useState(false)
  useEffect(() => {
    if (!pos.simulated || !navigator.permissions) return
    navigator.permissions.query({ name: 'geolocation' }).then(p => setGeoBloquee(p.state === 'denied')).catch(() => {})
  }, [pos.simulated, pos.reason])
  const partirDe = (l: { lat: number; lon: number; name: string }) => {
    setPos({ lat: l.lat, lon: l.lon, simulated: true, reason: 'Départ choisi', at: l.name })
    setFocus({ lat: l.lat, lon: l.lon, zoom: 15, force: true, key: Date.now() })
    setChoixDepart(false)
  }

  const [fares, setFares] = useState<Fares | null>(null)
  // tarifs : demandés seulement si le territoire en publie (sinon une requête en erreur à chaque chargement)
  useEffect(() => { if (net?.tenant.fares) loadFares().then(setFares) }, [net?.tenant.fares])
  const { fav, toggle, saveLocation, removeLocation } = useFavorites()
  // identité de la commune (espace mairie) : nom, couleur, logo, carte proposée à la première ouverture
  const identite = useIdentite(commune?.nom)
  const couleur = couleurValide(identite?.couleur) ? identite.couleur : undefined
  // mesure d'audience de la mairie : Google Analytics seulement après accord (bandeau), Matomo par le serveur
  useEffect(() => { reglerAudience(identite?.commune ?? '', identite?.commune_nom ?? '', identite?.mesure?.outil === 'ga' ? identite.mesure.id : undefined) }, [identite])
  useEffect(() => {
    const r = document.documentElement.style, meta = document.querySelector('meta[name=theme-color]')
    if (couleur) { const c = couleurLisible(couleur); r.setProperty('--brand', c); meta?.setAttribute('content', c) }
    else { r.removeProperty('--brand'); meta?.setAttribute('content', '#3348d6') }
  }, [couleur])
  const carte = identite?.carte
  const couchesProposees = Array.isArray(carte?.couches) ? ALL_KINDS.filter(k => (carte.couches as string[]).includes(k)) : null
  const ambiance: Ambiance = carte?.ambiance === 'nature' || carte?.ambiance === 'commune' ? carte.ambiance : 'sobre'
  const mapKinds = useMapKinds(couchesProposees)
  // thème de l'écran Explorer : la carte ne montre que ses couches, le temps de la visite (préférences de l'appareil intactes)
  const [theme, setThemeState] = useState<Theme>('accueil')
  const [themeKinds, setThemeKinds] = useState<MapKey[] | null>(null)
  // onglet Balades : à pied, à vélo ou toutes (la carte suit le même choix)
  const [usageBalade, setUsageBalade] = useState<UsageBalade>('tout')
  const setTheme = (t: Theme) => { setThemeState(t); setThemeKinds(couchesDuTheme(t, mapKinds.kinds)); setMenu(null) }
  // pastilles des lieux aux couleurs et pictogrammes choisis par la commune (couleur gardée lisible : 3:1 avec le blanc)
  const icones = identite?.icones, cleIcones = JSON.stringify(icones ?? null)
  useMemo(() => definirStyleIcones(icones?.forme === 'carre' ? 'carre' : 'rond',
    Object.fromEntries(Object.entries(icones?.cats ?? {}).flatMap(([k, v]) => (v.picto ? [[k, v.picto]] : [])))), [cleIcones])
  const poisBruts = usePois()
  const pois = useMemo(() => (poisBruts && icones?.cats ? { ...poisBruts, categories: poisBruts.categories.map(c => {
    const v = icones.cats![c.id]?.couleur
    return couleurValide(v) ? { ...c, color: couleurLisible(v, 3) } : c
  }) } : poisBruts), [poisBruts, cleIcones])
  const parcours = useParcours()
  const evenements = useEvenements()
  const travaux = useTravaux()
  // piste B : rubrique Trafic (et le nombre de gênes sur le bouton « Info trafic » de Bus)
  const trafic = useTrafic(travaux, now.date)
  const [menu, setMenu] = useState<Menu>(null)
  // agenda : filtres choisis (période ou jour, type, mot-clé ; liste et carte) et événements regroupés par lieu
  const [filtreAgenda, setFiltreAgenda] = useState<FiltreAgenda>(FILTRE_VIDE)
  const evtsPeriode = useMemo(() => evenements.filter(e => filtrerEvenement(e, filtreAgenda, now.date)), [evenements, filtreAgenda, now.date])
  const toutesSalles = useMemo(() => grouperSalles(evenements, pois), [evenements, pois])
  const sallesPeriode = useMemo(() => grouperSalles(evtsPeriode, pois), [evtsPeriode, pois])
  const POI_HIDDEN_KEY = storageKey('poi-hidden')
  const [poiHidden, setPoiHiddenState] = useState<string[]>(() => {
    try { const v = JSON.parse(localStorage.getItem(POI_HIDDEN_KEY) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
  })
  const setPoiHidden = (v: string[]) => { setPoiHiddenState(v); try { localStorage.setItem(POI_HIDDEN_KEY, JSON.stringify(v)) } catch { /* stockage indisponible */ } }
  // couches pratiques (défibrillateurs, toilettes, parkings…) : masquées tant que l'habitant ne les a pas activées
  const POI_PRATIQUES_KEY = storageKey('poi-pratiques')
  const [pratiquesOn, setPratiquesOnState] = useState<string[]>(() => {
    try { const v = JSON.parse(localStorage.getItem(POI_PRATIQUES_KEY) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
  })
  const setPratiquesOn = (v: string[]) => { setPratiquesOnState(v); try { localStorage.setItem(POI_PRATIQUES_KEY, JSON.stringify(v)) } catch { /* stockage indisponible */ } }
  /** Catégories absentes de la carte et des listes : retirées par l'habitant, ou couches pratiques non activées. */
  const poiMasquees = useMemo(() => (pois?.categories ?? []).filter(c => (c.pratique ? !pratiquesOn.includes(c.id) : poiHidden.includes(c.id))).map(c => c.id),
    [pois, poiHidden.join(','), pratiquesOn.join(',')])
  const basculerCategorie = (c: PoiCategory) => {
    if (c.pratique) setPratiquesOn(pratiquesOn.includes(c.id) ? pratiquesOn.filter(x => x !== c.id) : [...pratiquesOn, c.id])
    else setPoiHidden(poiHidden.includes(c.id) ? poiHidden.filter(x => x !== c.id) : [...poiHidden, c.id])
  }
  // fond de carte : le choix fait sur l'appareil, sinon celui que propose la commune
  const [basemapChoix, setBasemapState] = useState<Basemap | null>(() => {
    try { const v = localStorage.getItem('maillage:basemap'); if (v === 'plan' || v === 'ign' || v === 'satellite' || v === 'velo') return v } catch { /* stockage indisponible */ }
    return null
  })
  const basemap: Basemap = basemapChoix ?? (carte?.fond && carte.fond !== 'plan' ? carte.fond : 'plan')
  const setBasemap = (b: Basemap) => { setBasemapState(b); try { localStorage.setItem('maillage:basemap', b) } catch { /* idem */ } }
  const [basemapOpen, setBasemapOpen] = useState(false)
  const [mapReady, setMapReady] = useState(false)
  const [carteML, setCarteML] = useState<MLMap | null>(null)
  // piste B : Trafic ouvert avec les infos de la mairie dépliées (bulle « Mairie », liste)
  const [traficInfos, setTraficInfos] = useState(false)
  const [tab, setTab] = useState<Tab>('explore')
  const [stack, setStack] = useState<Detail[]>([])
  // recherche de l'accueil : null = fermée ; la requête reste au retour d'une fiche ouverte depuis les résultats
  const [recherche, setRecherche] = useState<string | null>(null)
  const basemapBtn = useRef<HTMLButtonElement>(null)
  const [trip, setTripState] = useState<TripState>(initialTrip)
  const setTrip = (u: (s: TripState) => TripState) => setTripState(u)
  const [focus, setFocus] = useState<{ lat: number; lon: number; zoom?: number; force?: boolean; key: number } | null>(null)
  // piste B sur téléphone : la carte d'abord, le panneau réduit
  const [snap, setSnap] = useState<Snap>(INTERFACE_B && !isDesktop() ? 'peek' : 'half')
  // aperçu d'une ligne survolée dans le panneau
  const [previewRoute, setPreviewRoute] = useState<number | null>(null)
  const finApercu = useRef(0)
  const preview = useMemo(() => ({
    enter: (r: number) => { clearTimeout(finApercu.current); setPreviewRoute(r) },
    // court délai : le temps d'amener la souris sur l'aperçu, qui reste alors affiché
    leave: (r: number) => {
      clearTimeout(finApercu.current)
      finApercu.current = window.setTimeout(() => setPreviewRoute(cur => (cur === r ? null : cur)), 400)
    },
  }), [])

  const detail = stack[stack.length - 1]
  useEffect(() => setPreviewRoute(null), [tab, stack.length, trip.selected])
  // Échap retire l'aperçu sans déplacer la souris ni le focus
  useEffect(() => {
    if (previewRoute == null) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setPreviewRoute(null) }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [previewRoute])
  const push = (d: Detail) => { setStack(s => [...s, d]); setTab('explore') }
  /** Itinéraire, info trafic ou trajets enregistrés : ils font partie de la rubrique Transports. */
  const ouvrir = (t: Tab) => { if (t !== 'explore' && theme !== 'transports') setTheme('transports'); setTab(t) }
  // piste B : fiche (travaux) ouverte depuis la rubrique Trafic ; le retour y ramène et le dock reste sur Trafic
  const [depuisTrafic, setDepuisTrafic] = useState(false)
  useEffect(() => { if (!stack.length) setDepuisTrafic(false) }, [stack.length])
  const back = () => {
    if (depuisTrafic && stack.length <= 1) { setDepuisTrafic(false); setTab('alerts') }
    // piste B : retour à la carte d'accueil, le panneau se réduit pour rendre la carte et ses bulles
    else if (INTERFACE_B && !isDesktop() && stack.length <= 1 && theme === 'accueil') setSnap('peek')
    setStack(s => s.slice(0, -1))
  }
  // ce qui montre un point ou un tracé sur la carte ouvre le panneau à mi-hauteur, jamais plus : la carte et le repère
  // restent visibles ; le plein écran ne vient que si l'on agrandit soi-même le panneau
  const openPlace = (i: number) => {
    push({ kind: 'place', id: i })
    setFocus({ lat: net.places[i].lat, lon: net.places[i].lon, key: Date.now() })
    setSnap('half')
  }
  const openRoute = (i: number, from?: number, dir?: number) => { push({ kind: 'route', id: i, from, dir }); setSnap('half') }
  const openParcours = (id: string) => {
    const p = parcours.find(x => x.id === id)
    if (p) compter({ type: 'balade', cle: p.id, libelle: p.nom })
    push({ kind: 'parcours', id }); setSnap('half')
  }
  const openPoi = (i: number) => {
    const p = pois?.pois[i]
    if (!p) return
    if (!p.pratique) compter({ type: 'lieu', cle: p.name, libelle: p.name })
    push({ kind: 'poi', id: i })
    setFocus({ lat: p.lat, lon: p.lon, zoom: 16.5, key: Date.now() })
    setSnap('half')
  }
  const goPoi = (p: Poi) => (compter({ type: 'itineraire', cle: `lieu|${p.name}`, libelle: p.name }), goLocation({ lat: p.lat, lon: p.lon, name: p.name.toLowerCase().includes(p.commune.toLowerCase()) ? p.name : `${p.name}, ${p.commune}` }))
  const openSalle = (cle: string) => {
    const x = sallesPeriode.find(y => y.cle === cle) ?? toutesSalles.find(y => y.cle === cle)
    if (!x) return
    if (x.evts.length === 1) return openEvenement(x.evts[0].id)
    if (x.poi != null) return openPoi(x.poi)
    push({ kind: 'salle', cle })
    setFocus({ lat: x.lat, lon: x.lon, zoom: 16, key: Date.now() })
    setSnap('half')
  }
  const openEvenement = (id: string) => {
    const e = evenements.find(x => x.id === id)
    if (e) compter({ type: 'evenement', cle: e.id, libelle: e.titre })
    push({ kind: 'evenement', id })
    if (e) setFocus({ lat: e.lat, lon: e.lon, zoom: lieuPrecis(e) ? 16 : 13, key: Date.now() })
    setSnap('half')
  }
  const openTravaux = (id: string) => {
    const t = travaux.find(x => x.id === id)
    push({ kind: 'travaux', id })
    if (t) setFocus({ lat: t.lat, lon: t.lon, zoom: 16, key: Date.now() })
    setSnap('half')
  }
  const goTo = (i: number) => {
    const p = net.places[i]
    setTrip(s => ({ ...s, to: { lat: p.lat, lon: p.lon, label: p.name } }))
    ouvrir('trip')
  }
  const goLocation = (l: { lat: number; lon: number; name: string }) => {
    setTrip(s => ({ ...s, from: null, to: { lat: l.lat, lon: l.lon, label: l.name }, when: null, mode: 'depart', selected: null, booking: null }))
    ouvrir('trip')
    setSnap('half')
  }
  /** « Comment y aller » : arriver pour le début de l'événement s'il a une heure et des horaires ce jour-là, sinon partir maintenant. */
  const goEvenement = (e: Evenement) => {
    compter({ type: 'itineraire', cle: `evenement|${e.id}`, libelle: e.titre })
    const jour = e.debut > now.date ? e.debut : now.date
    const sec = e.heure_debut ? Number(e.heure_debut.slice(0, 2)) * 3600 + Number(e.heure_debut.slice(3)) * 60 : null
    if (sec == null || !inWindow(net, jour) || (jour === now.date && sec <= now.sec)) return goLocation({ lat: e.lat, lon: e.lon, name: e.lieu })
    setTrip(s => ({ ...s, from: null, to: { lat: e.lat, lon: e.lon, label: e.lieu }, when: { date: jour, sec }, mode: 'arrive', selected: null, booking: null }))
    ouvrir('trip')
    setSnap('half')
  }
  /** « Calculer mon retour » : depuis le lieu de l'événement, en partant à sa fin ; la destination reste à choisir. */
  const goRetour = (e: Evenement, fin: number) => {
    const date = fin >= 86400 ? addDays(e.debut, 1) : e.debut
    setTrip(s => ({ ...s, from: { lat: e.lat, lon: e.lon, label: e.lieu }, to: null, when: { date, sec: fin % 86400 }, mode: 'depart', selected: null, booking: null, focusTo: s.focusTo + 1 }))
    ouvrir('trip')
    setSnap('half')
  }
  // lien direct vers un événement (encart « Agenda », calendrier iCal) : ?evenement=<id>, ouvert une fois les événements chargés
  const evtDemande = useRef(new URLSearchParams(location.search).get('evenement'))
  useEffect(() => {
    const id = evtDemande.current
    if (!id || !evenements.length) return
    evtDemande.current = null
    if (evenements.some(e => e.id === id)) openEvenement(id)
  }, [evenements])
  // arrivée depuis l'encart « Comment venir » : ?vers=lat,lon,nom → itinéraire déjà rempli jusqu'au lieu
  useEffect(() => {
    const v = new URLSearchParams(location.search).get('vers')
    const m = v?.match(/^(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+),(.{1,120})$/)
    if (!m) return
    const [lat, lon] = [Number(m[1]), Number(m[2])]
    if (distance(lat, lon, net.tenant.center[1], net.tenant.center[0]) > 60000) return // hors territoire : ignoré
    goLocation({ lat, lon, name: m[3] })
  }, [])
  const manageLocations = () => { setStack([]); ouvrir('me') }
  /** Itinéraire depuis un point (arrivée d'une balade) : la destination reste à choisir. */
  const goFromLocation = (l: { lat: number; lon: number; name: string }) => {
    setTrip(s => ({ ...s, from: { lat: l.lat, lon: l.lon, label: l.name }, to: null, when: null, mode: 'depart', selected: null, booking: null, focusTo: s.focusTo + 1 }))
    ouvrir('trip')
    setSnap('half')
  }
  const goFrom = (i: number) => {
    const p = net.places[i]
    setTrip(s => ({ ...s, from: { lat: p.lat, lon: p.lon, label: p.name }, focusTo: s.to ? s.focusTo : s.focusTo + 1 }))
    ouvrir('trip')
  }

  // fiche ligne : le parcours de la course choisie est tracé seul, les autres variantes restent en retrait
  const [routeTrip, setRouteTrip] = useState<{ trip: Trip; date: string } | null>(null)
  const onRouteView = tab === 'explore' && detail?.kind === 'route'
  const highlightRoute = onRouteView && !routeTrip ? detail.id : null
  const tripJourney = useMemo<Journey | null>(() => {
    if (!onRouteView || !routeTrip) return null
    const t = routeTrip.trip, last = t.stops.length - 1
    return { dep: t.dep[0], arr: t.arr[last], transfers: 0, walkMeters: 0, hasBooking: t.booking, key: `route:${t.i}`,
      legs: [{ type: 'ride', trip: t, date: routeTrip.date, fromPos: 0, toPos: last, dep: t.dep[0], arr: t.arr[last], booking: t.booking }] }
  }, [onRouteView, routeTrip])
  const journey = tab === 'trip' && trip.result && trip.selected != null
    ? (trip.selected === -1 ? trip.result.directWalk ?? null : trip.result.journeys[trip.selected] ?? null)
    : tripJourney

  // couches affichées : celles du thème (plus celle de la fiche ouverte), sinon les préférences de l'appareil
  const themeOn = tab === 'explore' && themeKinds != null
  const ficheKind: MapKey | null = detail?.kind === 'evenement' || detail?.kind === 'salle' ? 'evenements' : detail?.kind === 'poi' ? 'lieux'
    : detail?.kind === 'parcours' ? 'parcours' : detail?.kind === 'travaux' ? 'travaux' : detail?.kind === 'place' || detail?.kind === 'route' ? 'urbain' : null
  const kinds = !themeOn ? mapKinds.kinds : ficheKind && !themeKinds.includes(ficheKind) && !(ficheKind === 'urbain' && themeKinds.some(k => TRANSPORTS.includes(k)))
    ? ALL_KINDS.filter(k => k === ficheKind || themeKinds.includes(k)) : themeKinds
  const toggleKind = (k: MapKey) => (themeOn ? setThemeKinds(basculer(kinds, k)) : mapKinds.toggle(k))
  const setKindGroup = (g: MapKey[], on: boolean) => (themeOn ? setThemeKinds(grouper(kinds, g, on)) : mapKinds.setGroup(g, on))

  // hauteur de la feuille → marges de la carte
  const [sheetH, setSheetH] = useState(0)
  const [desktop, setDesktop] = useState(isDesktop())
  useEffect(() => { const f = () => setDesktop(isDesktop()); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
  const [compact, setCompact] = useState(estCompact())
  const [carteCompacte, setCarteCompacte] = useState(false)
  // zoom d'un seul doigt, à la souris ou au clavier, autour du centre de la carte visible (hors panneau)
  const zoomer = (pas: number) => {
    if (!carteML) return
    const { clientWidth: l, clientHeight: h } = carteML.getContainer()
    const x = desktop && snap !== 'peek' ? (420 + l) / 2 : l / 2, y = desktop || compact ? h / 2 : (h - sheetH) / 2
    carteML.easeTo({ zoom: carteML.getZoom() + pas, around: carteML.unproject([x, y]), duration: 300 })
  }
  useEffect(() => { const f = () => setCompact(estCompact()); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
  useEffect(() => { if (!compact) setCarteCompacte(false) }, [compact])
  // page qui défile : chaque écran repart du haut
  useEffect(() => { if (compact) window.scrollTo({ top: 0 }) }, [compact, tab, stack.length, recherche != null, theme])
  // carte à la demande : MapLibre reprend sa taille ; Échap ou « Retour » ramène à la page
  const fermerCarteCompacte = () => { setCarteCompacte(false); setTimeout(() => (document.querySelector<HTMLElement>('.voir-carte-compact') ?? document.getElementById('contenu'))?.focus(), 60) }
  useEffect(() => {
    if (!carteCompacte) return
    carteML?.resize()
    document.querySelector<HTMLElement>('.retour-page')?.focus()
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') fermerCarteCompacte() }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [carteCompacte])
  const padding = desktop ? (INTERFACE_B ? { top: 76, bottom: 100, left: snap === 'peek' ? 12 : 420 } : { top: 70, bottom: 20, left: snap === 'peek' ? 110 : 504 }) : { top: 64, bottom: Math.min(sheetH, window.innerHeight * 0.62), left: 0 }

  // titre de la page : l'écran courant, puis le territoire (RGAA 8.6)
  // rubriques proposées (celles qui ont du contenu) et rubrique en cours
  const sections = THEMES.filter(([t]) => (t === 'lieux' ? !!pois?.pois.length : t === 'agenda' ? evenements.length > 0 : t === 'balades' ? parcours.length > 0 : true))
  const dock = DOCK.filter(([r]) => r === 'transports' || r === 'trafic' || sections.some(([t]) => t === r))
  const section: Theme = tab !== 'explore' ? 'transports' : sections.some(([t]) => t === theme) ? theme : 'accueil'
  // couleur du panneau : celle de la fiche ouverte (lieu, événement, balade, arrêt), sinon celle de la rubrique
  // piste B : rubrique du dock en cours (aucune sur la carte d'accueil)
  const rubriqueB: RubriqueB | null = tab === 'alerts' || (depuisTrafic && tab === 'explore' && stack.length > 0) ? 'trafic' : section === 'accueil' ? null : section
  const rubrique: Theme | 'trafic' = INTERFACE_B && (tab === 'alerts' || detail?.kind === 'travaux') ? 'trafic' : detail?.kind === 'evenement' || detail?.kind === 'salle' ? 'agenda' : detail?.kind === 'poi' ? 'lieux' : detail?.kind === 'parcours' ? 'balades'
    : detail ? 'transports' : section
  const viewTitle = tab === 'explore'
    ? detail?.kind === 'place' ? net.places[detail.id]?.name ?? 'Arrêt'
      : detail?.kind === 'route' ? `Ligne ${net.routes[detail.id]?.short ?? ''} ${net.routes[detail.id]?.long ?? ''}`.trim()
      : detail?.kind === 'liste' ? 'La carte en liste' : detail?.kind === 'sources' ? 'Sources et qualité des données' : detail?.kind === 'fares' ? 'Tarifs' : detail?.kind === 'parcours' ? parcours.find(p => p.id === detail.id)?.nom ?? 'Parcours' : detail?.kind === 'evenement' ? evenements.find(e => e.id === detail.id)?.titre ?? 'Événement' : detail?.kind === 'poi' ? pois?.pois[detail.id]?.name ?? 'Lieu' : detail?.kind === 'salle' ? toutesSalles.find(x => x.cle === detail.cle)?.nom ?? 'Lieu' : detail?.kind === 'travaux' ? travaux.find(x => x.id === detail.id)?.titre ?? 'Travaux' : recherche != null ? 'Recherche' : INTERFACE_B && section === 'transports' ? 'Bus et trajets' : THEMES.find(([t]) => t === section)?.[1] ?? 'Explorer'
    : tab === 'trip' ? (trip.to?.label ? `Itinéraire vers ${trip.to.label}` : 'Itinéraire') : tab === 'alerts' ? (INTERFACE_B ? 'Trafic' : 'Info trafic') : 'Mes trajets'
  useEffect(() => { document.title = `${viewTitle} · ${identite?.nom || commune?.nom || net.tenant.name} · ${BRAND.name}` }, [viewTitle, identite?.nom])
  // changement d'écran : si l'élément qui avait le focus a disparu (fiche ouverte, retour), le focus va au titre du
  // nouvel écran, pour que le clavier et le lecteur d'écran ne repartent pas du haut de la page (RGAA 12.8)
  const premierEcran = useRef(true)
  useEffect(() => {
    if (premierEcran.current) { premierEcran.current = false; return }
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const h = document.querySelector<HTMLElement>('#contenu h2')
      if (!h) return
      h.tabIndex = -1
      h.focus({ preventScroll: true })
    })
  }, [viewTitle])

  // lieu d'événements mis en évidence : celui de l'événement, du lieu ou de la salle ouverts
  const salleSel = tab !== 'explore' ? null
    : detail?.kind === 'evenement' ? toutesSalles.find(x => x.evts.some(e => e.id === detail.id))?.cle ?? null
    : detail?.kind === 'poi' ? toutesSalles.find(x => x.poi === detail.id)?.cle ?? null
    : detail?.kind === 'salle' ? detail.cle : null

  const allerSection = (t: Theme) => {
    setStack([]); setRecherche(null); setTab('explore'); setTheme(t)
    // téléphone : un panneau réduit le reste (la carte change de rubrique) ; piste B : le dock ouvre la rubrique
    if (snap === 'peek' && (desktop || (INTERFACE_B && t !== 'accueil'))) setSnap('half')
  }
  /** Piste B : retour à la carte d'accueil (panneau réduit sur téléphone). */
  const retourCarte = () => { allerSection('accueil'); if (!desktop) setSnap('peek') }
  /** Piste B : bouton du dock ; la rubrique déjà ouverte (sans fiche ni recherche) se referme sur la carte d'accueil. */
  const allerRubrique = (r: RubriqueB) => {
    if (r === rubriqueB && !(tab === 'explore' && (stack.length || recherche != null))) return retourCarte()
    if (r !== 'trafic') return allerSection(r)
    setStack([]); setRecherche(null); ouvrir('alerts')
    if (snap === 'peek') setSnap('half')
  }
  // notification de la mairie touchée (public/sw.js) : ?vue=trafic ouvre l'info trafic
  useEffect(() => {
    if (new URLSearchParams(location.search).get('vue') !== 'trafic') return
    setStack([]); setRecherche(null); ouvrir('alerts')
    if (!desktop) setSnap('half')
  }, [])
  const fermerRubrique = INTERFACE_B && rubriqueB && !(tab === 'explore' && (stack.length || recherche != null))
    ? () => { retourCarte(); document.getElementById('contenu')?.focus() } : undefined
  const ouvrirRecherche = () => { setStack([]); setTab('explore'); setRecherche(''); setSnap('full') }
  const switchTab = (t: Tab) => {
    if (t === tab && t === 'explore') setStack([])
    if (t === tab && t === 'trip') setTrip(s => ({ ...s, selected: null, booking: null }))
    setRecherche(null)
    ouvrir(t)
    if (snap === 'peek' && desktop) setSnap('half')  // téléphone : un panneau réduit le reste (la carte change de rubrique)
  }
  // bouton « Retour » du téléphone ou du navigateur : l'écran d'avant, sans quitter la carte
  useRetour(JSON.stringify([tab, theme, stack, recherche != null, trip.selected, trip.booking, carteCompacte]),
    { tab, theme, stack, recherche, snap, selected: trip.selected, booking: trip.booking, depuisTrafic, carteCompacte }, e => {
      if (e.theme !== theme) setTheme(e.theme)
      setTab(e.tab); setStack(e.stack); setRecherche(e.recherche); setSnap(e.snap)
      setDepuisTrafic(e.depuisTrafic); setCarteCompacte(e.carteCompacte)
      setTrip(s => {
        // trajet choisi : seulement s'il existe encore (la recherche a pu changer entre-temps)
        const existe = e.selected != null && !!s.result && (e.selected === -1 ? !!s.result.directWalk : e.selected < s.result.journeys.length)
        return { ...s, selected: existe ? e.selected : null, booking: existe ? e.booking : null }
      })
    })
  // sous-rubriques des transports : en tête du panneau, hors fiche et recherche
  const sousNav = section === 'transports' && !(INTERFACE_B && tab === 'alerts') && !(tab === 'explore' && (stack.length || recherche != null)) && (
    <nav class="sous-nav" aria-label="Transports">
      {SOUS_TRANSPORTS.filter(([t]) => !(INTERFACE_B && t === 'me')).map(([t, label]) => (
        <button key={t} class={tab === t ? 'on' : ''} aria-current={tab === t ? 'page' : undefined} onClick={() => switchTab(t)}>
          {INTERFACE_B && t === 'alerts' && trafic.n ? `${label} · ${trafic.n}` : label}</button>
      ))}
    </nav>
  )

  // piste B : bulles de la carte d'accueil et leur liste (lots 3 et 4)
  const messages = useMessages()
  const centre = commune ? { lat: commune.lat, lon: commune.lon } : { lat: net.tenant.center[1], lon: net.tenant.center[0] }
  const surLaCarte = useSurLaCarte({ net, now, pos, centre, messages, travaux, evenements, pois, parcours })
  const accueilCarte = INTERFACE_B && tab === 'explore' && !stack.length && recherche == null && section === 'accueil' && !(!desktop && snap === 'full')
  // avis « Position non partagée » sur la carte : tant qu'il est affiché, le volet ne le répète pas
  const avisPosition = accueilCarte && pos.simulated && pos.reason !== 'Localisation en attente' && !avisPosFerme
  // petit écran, panneau à moitié ouvert : pas la place pour l'avis et les boutons de la carte ; ils reviennent quand on
  // replie le panneau ou qu'on ferme l'avis (« Changer » permet déjà d'utiliser sa position)
  const serre = avisPosition && !desktop && !compact && innerHeight - sheetH < (innerWidth < 360 ? 330 : 290)
  const ouvrirListe = () => { push({ kind: 'liste' }); setSnap(desktop ? 'half' : 'full') }
  const fermerListe = () => { back(); if (!desktop) setSnap('peek') }
  const agirCarte = (a: ActionCarte) => {
    // une fiche ouverte depuis la liste y revient par « Retour »
    if (a.kind === 'place') openPlace(a.id)
    else if (a.kind === 'travaux') openTravaux(a.id)
    else if (a.kind === 'evenement') openEvenement(a.id)
    else if (a.kind === 'poi') openPoi(a.id)
    else if (a.kind === 'parcours') openParcours(a.id)
    else if (a.kind === 'infos') { setStack([]); setRecherche(null); setTraficInfos(true); ouvrir('alerts'); setSnap(desktop ? 'half' : 'full') }
    else { setFiltreAgenda({ ...FILTRE_VIDE, periode: a.periode as Periode }); allerSection('agenda') }
  }
  useEffect(() => { if (tab !== 'alerts') setTraficInfos(false) }, [tab])

  let content: ComponentChildren
  if (tab === 'explore') {
    if (detail?.kind === 'place') content = <PlaceView key={detail.id} net={net} id={detail.id} now={now} pos={pos} fav={fav} toggleFav={toggle} onBack={back} onRoute={openRoute} onGo={goTo} onFrom={goFrom} />
    else if (detail?.kind === 'route') content = <RouteView key={`${detail.id}-${detail.from ?? ''}-${detail.dir ?? ''}`} net={net} id={detail.id} fromPlace={detail.from} fromDir={detail.dir} now={now} fav={fav} toggleFav={toggle} onBack={back} onPlace={openPlace} onTrip={setRouteTrip}
      onCarte={INTERFACE_B ? () => setSnap('peek') : undefined} />
    else if (detail?.kind === 'parcours' && parcours.some(p => p.id === detail.id)) content = <ParcoursView key={detail.id} net={net} p={parcours.find(p => p.id === detail.id)!} now={now} pos={pos} pois={pois} onPoi={p => openPoi(p.i)} onBack={back} onPlace={openPlace} evenements={evenements} onEvenement={openEvenement} onGo={l => (compter({ type: 'itineraire', cle: `balade|${detail.id}`, libelle: parcours.find(p => p.id === detail.id)?.nom }), goLocation(l))} onFrom={goFromLocation} />
    else if (detail?.kind === 'evenement' && evenements.some(e => e.id === detail.id)) content = <EvenementView key={detail.id} net={net} e={evenements.find(e => e.id === detail.id)!} now={now} pos={pos} onBack={back} onPlace={openPlace} onGo={goEvenement} onRetour={goRetour} pois={pois} onPoi={openPoi} />
    else if (detail?.kind === 'salle' && toutesSalles.some(x => x.cle === detail.cle)) content = <SalleView key={detail.cle} net={net} salle={toutesSalles.find(x => x.cle === detail.cle)!} now={now} pos={pos} onBack={back} onPlace={openPlace} onEvenement={openEvenement} onGo={goLocation} />
    else if (detail?.kind === 'poi' && pois?.pois[detail.id]) content = <LieuView key={detail.id} net={net} poi={pois.pois[detail.id]} pois={pois} evenements={evenements} parcours={parcours} now={now} pos={pos} onBack={back} onGo={goPoi} onPlace={openPlace} onEvenement={openEvenement} onParcours={openParcours} />
    else if (detail?.kind === 'travaux' && travaux.some(t => t.id === detail.id)) content = <TravauxView key={detail.id} net={net} t={travaux.find(t => t.id === detail.id)!} now={now} pos={pos} onBack={back} onPlace={openPlace} onGo={goLocation} />
    else if (detail?.kind === 'liste') content = <ListeCarte groupes={surLaCarte.groupes} onBack={fermerListe} onAction={agirCarte} />
    else if (detail?.kind === 'sources') content = <SourcesView net={net} onBack={back} />
    else if (detail?.kind === 'fares' && fares) content = <FaresView net={net} fares={fares} onBack={back} />
    else if (recherche != null) content = <Recherche net={net} pois={pois} evenements={evenements} parcours={parcours} today={now.date} near={pos} q={recherche} setQ={setRecherche}
      onClose={() => { setRecherche(null); setSnap('half'); requestAnimationFrame(() => document.querySelector<HTMLElement>('.pastille, .search-pill')?.focus()) }} onPlace={openPlace} onRoute={openRoute} onPoi={openPoi} onEvenement={openEvenement} onParcours={openParcours} onAdresse={goLocation} />
    else if (compact && section === 'accueil') {
      const bus = surLaCarte.bulles.find(b => b.icone === 'bus'), sorties = surLaCarte.bulles.find(b => b.id === 'agenda')
      const infos = messages.filter(m => m.debut <= now.date).length
      const nLieux = pois?.pois.filter(x => !x.pratique).length ?? 0
      const cartes: CarteAccueil[] = [
        ...(infos ? [{ id: 'infos', rubrique: 'transports', icone: 'megaphone', titre: 'Mairie', valeur: `${infos} info${infos > 1 ? 's' : ''}`, principal: true, onClick: () => agirCarte({ kind: 'infos' }) }] : []),
        { id: 'bus', rubrique: 'transports', icone: 'bus', titre: 'Prochain bus', valeur: bus ? `Ligne ${bus.texte}` : 'Départs et itinéraires', label: bus ? `Prochain bus : ${bus.label}` : undefined, onClick: () => allerRubrique('transports') },
        ...(evenements.length ? [{ id: 'agenda', rubrique: 'agenda', icone: 'calendar', titre: 'Agenda', valeur: sorties?.texte ?? `${evenements.length} sortie${evenements.length > 1 ? 's' : ''} à venir`, onClick: () => (sorties ? agirCarte(sorties.action) : allerRubrique('agenda')) }] : []),
        ...(nLieux ? [{ id: 'lieux', rubrique: 'lieux', icone: 'pin', titre: 'Lieux utiles', valeur: `${nLieux} lieux`, onClick: () => allerRubrique('lieux') }] : []),
        ...(parcours.length ? [{ id: 'balades', rubrique: 'balades', icone: 'walk', titre: 'Balades', valeur: `${parcours.length} balade${parcours.length > 1 ? 's' : ''}`, onClick: () => allerRubrique('balades') }] : []),
        { id: 'trafic', rubrique: 'trafic', icone: 'alert', titre: 'Trafic', valeur: trafic.n ? `${trafic.n} perturbation${trafic.n > 1 ? 's' : ''}` : 'Bus, routes et travaux', onClick: () => allerRubrique('trafic') },
      ]
      content = <AccueilCompact nom={identite?.nom || commune?.nom || net.tenant.name} cartes={cartes} onCarte={() => setCarteCompacte(true)} />
    }
    else content = <Explore net={net} now={now} pos={pos} fav={fav} onPlace={openPlace} onRoute={openRoute} onSearch={() => { setRecherche(''); setSnap('full') }} rechercheEnHaut={INTERFACE_B} avisPosition={avisPosition} onVoirCarte={INTERFACE_B ? () => (compact ? setCarteCompacte(true) : setSnap('peek')) : undefined}
      sousNav={INTERFACE_B ? sousNav : undefined} onItineraire={() => { setTrip(s => ({ ...s, focusTo: s.focusTo + 1 })); ouvrir('trip') }}
      onGoLocation={goLocation} onManageLocations={manageLocations} parcours={parcours} onParcours={openParcours} evenements={evtsPeriode} evtsTous={evenements} filtre={filtreAgenda} setFiltre={setFiltreAgenda} onEvenement={openEvenement} pois={pois} poiHidden={poiMasquees} onPoi={openPoi}
      onCategories={() => { setMenu('lieux'); setBasemapOpen(false) }} theme={theme} setTheme={setTheme} usageBalade={usageBalade} setUsageBalade={setUsageBalade} travaux={travaux} onTravaux={openTravaux} identite={identite} />
  } else if (tab === 'trip') content = <TripView net={net} now={now} pos={pos} state={trip} setState={setTrip} fares={fares} saved={fav.locations} onManageLocations={manageLocations} />
  else if (tab === 'alerts') content = INTERFACE_B ? <TraficView net={net} trafic={trafic} today={now.date} onTravaux={id => { setDepuisTrafic(true); openTravaux(id) }} infosOuvertes={traficInfos} key={traficInfos ? 'infos' : 'trafic'} /> : <AlertsView net={net} />
  else content = <MeView net={net} fav={fav} near={pos} saveLocation={saveLocation} removeLocation={removeLocation} onPlace={i => { setTheme('transports'); openPlace(i) }} onRoute={i => { setTheme('transports'); openRoute(i) }} onSources={() => { setTheme('transports'); push({ kind: 'sources' }) }} onFares={() => { setTheme('transports'); push({ kind: 'fares' }) }} hasFares={!!fares} />


  // fiche ouverte (arrêt, ligne, lieu…) sur téléphone : la barre du bas s'efface pour laisser la place à la carte,
  // la fiche a son bouton retour
  const sansBarre = !INTERFACE_B && !desktop && tab === 'explore' && detail != null

  return (
    <RoutePreview.Provider value={preview}>
    <div class={`shell${INTERFACE_B ? ' ib' : ''}${serre ? ' serre' : ''}${desktop ? ' desktop' : ''}${desktop && snap === 'peek' ? ' panneau-masque' : ''}${!desktop && snap === 'full' ? ' sheet-full' : ''}${sansBarre ? ' sans-barre' : ''}${compact ? ' compact' : ''}${carteCompacte ? ' carte-ouverte' : ''}${compact && tab === 'explore' && section === 'accueil' && !stack.length && recherche == null ? ' accueil-page' : ''}`} style={INTERFACE_B && !desktop ? { '--volet': `${sheetH}px` } as any : undefined}>
      <a class="skip-link" href="#contenu" onClick={e => { e.preventDefault(); if (snap === 'peek') setSnap('half'); document.getElementById('contenu')?.focus() }}>Aller au contenu</a>
      {!mapReady && <div class="map-loading" role="status"><div class="spinner" /> Chargement de la carte…</div>}
      <MapView net={net} start={commune ? [commune.lon, commune.lat] : undefined} basemap={basemap} ambiance={ambiance} couleur={couleur} onReady={m => { setMapReady(true); setCarteML(m) }} onDrag={() => { if (!desktop && snap !== 'peek') setSnap('peek') }} user={pos} highlightRoute={highlightRoute} previewRoute={previewRoute} journey={journey} focus={focus} padding={padding} onPlace={openPlace} onRoute={openRoute} kinds={kinds}
        parcours={themeOn && theme === 'balades' && usageBalade !== 'tout' ? parcours.filter(p => p.usage === usageBalade || p.usage === 'mixte' || (detail?.kind === 'parcours' && p.id === detail.id)) : parcours} parcoursId={tab === 'explore' && detail?.kind === 'parcours' ? detail.id : null} onParcours={openParcours}
        salles={salleSel && !sallesPeriode.some(x => x.cle === salleSel) ? [...sallesPeriode, ...toutesSalles.filter(x => x.cle === salleSel)] : sallesPeriode} salleSel={salleSel} onSalle={openSalle}
        pois={pois} poiHidden={poiMasquees} onPoi={openPoi} poiId={tab === 'explore' && detail?.kind === 'poi' ? detail.id : null}
        placeId={tab === 'explore' && detail?.kind === 'place' ? detail.id : null}
        travaux={travaux} travauxId={tab === 'explore' && detail?.kind === 'travaux' ? detail.id : null} onTravaux={openTravaux} />
      {previewRoute != null && previewRoute !== highlightRoute && <RoutePreviewCard net={net} route={previewRoute} now={now} onEnter={() => preview.enter(previewRoute)} onLeave={() => preview.leave(previewRoute)} />}
      <header class="top-zone">
      {/* piste B : titre de la page pour les lecteurs d'écran (la commune ; chaque écran a ensuite son titre de niveau 2) */}
      {INTERFACE_B && <h1 class="sr-only">{identite?.nom || commune?.nom || net.tenant.name} : carte, transports et sorties</h1>}
      {menu === 'lieux' && pois && (
        <PoiLegend pois={pois} shown={kinds.includes('lieux')} onShown={() => toggleKind('lieux')}
          masquees={poiMasquees} basculer={basculerCategorie} onClose={() => { setMenu(null); basemapBtn.current?.focus() }} />
      )}
      {menu === 'transports' && <TransportLegend net={net} kinds={kinds} toggle={toggleKind} setGroup={setKindGroup} onClose={() => { setMenu(null); basemapBtn.current?.focus() }} />}
      <div class="topbar">
        {/* piste B : la recherche en tête, au nom de la commune, avec son blason (ou ses initiales) */}
        {INTERFACE_B ? (
          <button class="pastille" onClick={ouvrirRecherche} aria-label={`${commune ? `Rechercher à ${commune.nom}` : `Rechercher : ${net.tenant.name}`} : lieu, arrêt, événement, adresse`}>
            {identite?.logo ? <img class="pastille-blason" src={contenusUrl(`logos/${identite.logo}`)} alt="" />
              : <span class="pastille-blason initiales" aria-hidden="true">{initiales(identite?.nom || commune?.nom || net.tenant.name)}</span>}
            <span class="pastille-txt">{commune ? `Rechercher à ${commune.nom}` : `Rechercher : ${net.tenant.name}`}</span>
            <Icon name="search" />
          </button>
        ) : (
        /* le client d'abord : la commune (ou le territoire), son logo ; le service en petit */
        <span class="brand">
          {identite?.logo ? <img class="brand-logo" src={contenusUrl(`logos/${identite.logo}`)} alt="" /> : <span class="brand-point" aria-hidden="true" />}
          <strong>{identite?.nom || commune?.nom || net.tenant.name}</strong><em>avec {BRAND.name}</em>
        </span>
        )}
        <div class="top-actions">
          <div class="basemap-wrap">
            <button ref={basemapBtn} class="icon-btn floating" onClick={() => setBasemapOpen(o => !o)} aria-label="Carte : fond et éléments affichés" aria-expanded={basemapOpen} aria-controls="basemap-menu"><Icon name="layers" /></button>
            {basemapOpen && (
              <div class="basemap-menu" id="basemap-menu" role="group" aria-label="Carte"
                onKeyDown={e => { if (e.key === 'Escape') { setBasemapOpen(false); basemapBtn.current?.focus() } }}>
                <p class="menu-titre">Fond de carte</p>
                <div class="basemap-grille">
                {([['plan', 'Plan', 'Rues et lieux'], ['ign', 'Plan IGN', 'Numéros, bâtiments publics'], ['satellite', 'Satellite', 'Photos aériennes IGN'], ['velo', 'Vélo', 'Pistes et bandes cyclables']] as const).map(([k, label, sub]) => (
                  <button key={k} aria-pressed={basemap === k} class={`basemap-opt${basemap === k ? ' on' : ''}`}
                    onClick={() => { setBasemap(k); setBasemapOpen(false); basemapBtn.current?.focus() }}>
                    <span class={`basemap-thumb thumb-${k}`} aria-hidden="true" />
                    <span><strong>{label}</strong><small>{sub}</small></span>
                  </button>
                ))}
                </div>
                <p class="menu-titre">Sur la carte</p>
                <CouchesCarte net={net} pois={pois} parcours={parcours.length > 0} evenements={evenements.length > 0} travaux={travaux.length > 0}
                  kinds={kinds} toggle={toggleKind} setGroup={setKindGroup} onLegende={m => { setMenu(m); setBasemapOpen(false) }} />
              </div>
            )}
          </div>
          {!INTERFACE_B && <button class="icon-btn floating" onClick={locate} aria-label="Me localiser"><Icon name="locate" /></button>}
        </div>
      </div>
      {INTERFACE_B && (!enLigne || avisPosition) && (
        <div class="etats">
          {!enLigne && (
            <p class="etat-carte hors-ligne" role="status"><Icon name="alert" size={20} />
              <span><strong>Hors connexion</strong> Les horaires déjà chargés restent affichés, sans temps réel ni mise à jour.</span></p>
          )}
          {avisPosition && (
            <div class="etat-carte position">
              <Icon name="locate" size={20} />
              <span class="etat-txt">
                <strong>{pos.reason === 'Départ choisi' ? `Départ : ${pos.at}` : pos.reason === 'Vous êtes hors du territoire' ? 'Vous êtes hors du territoire' : 'Position non partagée'}</strong>
                {pos.reason !== 'Départ choisi' && <> Distances comptées depuis {pos.at}.</>}
              </span>
              <button class="btn etat-btn" aria-expanded={choixDepart} aria-controls="choix-depart" onClick={() => setChoixDepart(v => !v)}>Changer</button>
              <button class="icon-btn etat-fermer" aria-label="Masquer cet avis" onClick={() => { setAvisPosFerme(true); setChoixDepart(false); requestAnimationFrame(() => document.querySelector<HTMLElement>('.pastille')?.focus()) }}><Icon name="close" size={18} /></button>
              {choixDepart && (
                <div class="choix-depart" id="choix-depart">
                  {geoBloquee
                    ? <p class="small">La localisation est bloquée pour ce site : autorisez-la dans les réglages du navigateur, puis rechargez la page.</p>
                    : <button class="btn" onClick={() => { locate(); setChoixDepart(false) }}><Icon name="locate" size={18} /> Utiliser ma position</button>}
                  {fav.locations.map(l => (
                    <button key={l.id} class="btn" onClick={() => partirDe({ lat: l.lat, lon: l.lon, name: l.label || l.name })}><Icon name={LOCATION_META[l.kind].icon} size={18} /> Partir de : {l.label || l.name}</button>
                  ))}
                  {pos.reason === 'Départ choisi' && <button class="btn" onClick={() => partirDe({ lat: hub.lat, lon: hub.lon, name: hub.at })}><Icon name="bus" size={18} /> Partir de : {hub.at}</button>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      </header>
      {carteCompacte && <button class="btn retour-page" onClick={fermerCarteCompacte}><Icon name="back" size={20} /> Retour à la page</button>}
      {INTERFACE_B && accueilCarte && !compact && surLaCarte.groupes.length > 0 && (
        <button class="voir-liste" onClick={ouvrirListe} style={desktop ? undefined : { bottom: `calc(${sheetH + (INTERFACE_B ? 30 : 12)}px + env(safe-area-inset-bottom))` }}>
          <Icon name="list" /> Voir en liste
        </button>
      )}
      <Sheet snap={snap} setSnap={setSnap} onHeight={setSheetH} desktop={desktop} barre={INTERFACE_B ? DOCK_H : sansBarre ? 0 : 56} rubrique={rubrique} fermer={fermerRubrique} scrollKey={`${tab}|${stack.length}|${trip.selected}|${trip.booking}`}>
        {/* piste B : dans la rubrique Bus, les boutons suivent le champ « Où allez-vous ? » (rendus par Explore) */}
        {!(INTERFACE_B && tab === 'explore') && sousNav}
        {content}
      </Sheet>
      <BandeauMesure />
      {INTERFACE_B && <>
        {/* boutons de zoom et de position au-dessus du panneau (téléphone), en bas à droite de la carte (ordinateur) */}
        <section class="commandes-carte" aria-label="Commandes de la carte">
        <div class="zoom" role="group" aria-label="Zoom de la carte" style={desktop ? undefined : { bottom: `calc(${sheetH + 30}px + env(safe-area-inset-bottom))` }}>
          <button class="icon-btn" onClick={() => zoomer(-1)} aria-label="Dézoomer"><Icon name="moins" /></button>
          <button class="icon-btn" onClick={() => zoomer(1)} aria-label="Zoomer"><Icon name="plus" /></button>
        </div>
        <button class="icon-btn floating localiser" onClick={locate} aria-label="Me localiser" style={desktop ? undefined : { bottom: `calc(${sheetH + (INTERFACE_B ? 30 : 12)}px + env(safe-area-inset-bottom))` }}><Icon name="locate" /></button>
        </section>
        <nav class="dock" aria-label="Navigation principale" style={{ '--n': dock.length }}>
          {dock.map(([r, label, icone]) => (
            <button key={r} class={rubriqueB === r ? 'on' : ''} data-r={r} aria-current={rubriqueB === r ? 'page' : undefined} onClick={() => allerRubrique(r)}>
              <span class="dock-ic"><Icon name={icone} /></span><span>{label}</span>
            </button>
          ))}
        </nav>
      </>}
      {!INTERFACE_B && <nav class="tabbar" aria-label="Navigation principale" style={{ '--n': sections.length }} inert={sansBarre} aria-hidden={sansBarre || undefined}>
        {sections.map(([t, label]) => (
          <button key={t} class={section === t ? 'on' : ''} data-r={t} aria-current={section === t ? 'page' : undefined} onClick={() => allerSection(t)}>
            <span class="tab-ic"><Icon name={SECTION_ICONE[t]} /></span><span>{label}</span>
          </button>
        ))}
      </nav>}
    </div>
    </RoutePreview.Provider>
  )
}

/** Légende des lieux utiles : pictogramme et couleur de chaque catégorie, avec choix des catégories affichées.
 * Les couches pratiques (défibrillateurs, toilettes, parkings…) forment un second groupe, masqué tant qu'on ne l'active pas. */
function PoiLegend({ pois, shown, onShown, masquees, basculer, onClose }: {
  pois: Pois; shown: boolean; onShown: () => void; masquees: string[]; basculer: (c: PoiCategory) => void; onClose: () => void
}) {
  const count = useMemo(() => { const c: Record<string, number> = {}; for (const p of pois.pois) c[p.cat] = (c[p.cat] ?? 0) + 1; return c }, [pois])
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, button')?.focus()
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  // catégories sans lieu écartées, sauf une catégorie ordinaire que l'habitant avait retirée (pour pouvoir la rétablir)
  const cats = pois.categories.filter(c => count[c.id] || (!c.pratique && masquees.includes(c.id)))
  const ligne = (c: PoiCategory) => {
    const on = !masquees.includes(c.id)
    return (
      <li key={c.id}>
        <button role="checkbox" aria-checked={on} disabled={!shown} class={on ? '' : 'hidden-cat'} onClick={() => basculer(c)}>
          <PoiBadge cat={c.id} color={c.color} size={24} />
          <span class="poi-legend-label">{c.label}</span>
          <span class="poi-legend-n">{count[c.id] ?? 0}</span>
          <span class="poi-legend-check" aria-hidden="true">{on ? <Icon name="check" size={16} /> : null}</span>
        </button>
      </li>
    )
  }
  const pratiques = cats.filter(c => c.pratique)
  return (
    <div class="poi-legend" role="dialog" aria-label="Lieux sur la carte" ref={ref}>
      <div class="poi-legend-head">
        <label class="toggle"><input type="checkbox" checked={shown} onChange={onShown} /> <strong>Lieux sur la carte</strong></label>
        <button class="tip-close" onClick={onClose} aria-label="Fermer la légende"><Icon name="close" size={16} /></button>
      </div>
      <ul class={`poi-legend-list${shown ? '' : ' off'}`}>{cats.filter(c => !c.pratique).map(ligne)}</ul>
      {pratiques.length > 0 && <>
        <h2 class="poi-legend-groupe" id="legende-pratiques">Couches pratiques <span>à activer, visibles en zoomant sur une rue</span></h2>
        <ul class={`poi-legend-list${shown ? '' : ' off'}`} aria-labelledby="legende-pratiques">{pratiques.map(ligne)}</ul>
      </>}
      <p class="tip-src">Visibles en zoomant sur un quartier. Touchez un lieu pour ses horaires et l’itinéraire. Données OpenStreetMap.</p>
    </div>
  )
}

const ORDRE: Snap[] = ['peek', 'half', 'full']
// zones du haut du panneau qui le déplacent au doigt (elles ne défilent pas verticalement)
const ZONE_HAUT = '.sheet-header, .sous-nav, .rubriques, .rubrique-tete'

/** Feuille glissante (mobile) / panneau latéral (bureau). */
function Sheet({ snap, setSnap, onHeight, desktop, barre, rubrique, scrollKey, fermer, children }: {
  snap: Snap; setSnap: (s: Snap) => void; onHeight: (h: number) => void; desktop: boolean; barre: number; rubrique: string; scrollKey: string
  /** piste B : referme la rubrique ouverte (retour à la carte d'accueil) */
  fermer?: () => void; children: ComponentChildren
}) {
  const ref = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y: number; h: number } | null>(null)
  const [dragH, setDragH] = useState<number | null>(null)
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const tabbar = barre
  // replié : la poignée et le titre de l'écran seulement, pour laisser presque toute la place à la carte
  // (nouvelle interface : titre sur une ligne, sans le texte d'introduction)
  const heights: Record<Snap, number> = { peek: INTERFACE_B ? 88 : 128, half: 0.5 * vh, full: vh - tabbar - 56 }
  const h = dragH ?? heights[snap]
  useEffect(() => { onHeight(desktop ? 0 : h + tabbar) }, [h, desktop, tabbar])
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }) }, [scrollKey])
  // replié (téléphone) : le contenu ne défile pas, il reste en haut, sur le titre
  useEffect(() => { if (snap === 'peek' && !desktop) scroller.current?.scrollTo({ top: 0 }) }, [snap, desktop])

  const borne = (v: number) => Math.max(heights.peek * 0.6, Math.min(heights.full, v))
  const etat = useRef({ snap, h, heights })
  etat.current = { snap, h, heights }
  // lâché : la hauteur la plus proche, ou le cran suivant dans le sens du geste dès 40 px (un petit coup de doigt suffit)
  const finir = (depart: Snap, cur: number, monte: number) => {
    setDragH(null)
    const H = etat.current.heights, i = ORDRE.indexOf(depart)
    let s = ORDRE.reduce((a, b) => (Math.abs(H[b] - cur) < Math.abs(H[a] - cur) ? b : a))
    if (monte < -40 && ORDRE.indexOf(s) >= i) s = ORDRE[Math.max(0, i - 1)]
    else if (monte > 40 && ORDRE.indexOf(s) <= i) s = ORDRE[Math.min(2, i + 1)]
    setSnap(s)
  }

  // languette, à la souris comme au doigt ; un glissé n'est pas un toucher
  const glisse = useRef(false)
  const down = (e: PointerEvent) => { drag.current = { y: e.clientY, h }; glisse.current = false; (e.target as HTMLElement).setPointerCapture(e.pointerId) }
  const move = (e: PointerEvent) => {
    if (!drag.current) return
    if (Math.abs(e.clientY - drag.current.y) > 4) glisse.current = true
    setDragH(borne(drag.current.h + drag.current.y - e.clientY))
  }
  const up = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    if (glisse.current) finir(snap, borne(d.h + d.y - e.clientY), d.y - e.clientY)
    else setDragH(null)
  }
  // toucher : réduit (depuis la moitié ou le plein écran) ou rouvre à moitié ; flèches haut et bas : un cran (clavier)
  const basculer = () => { if (glisse.current) { glisse.current = false; return } setSnap(snap === 'peek' ? 'half' : 'peek') }
  const touche = (e: KeyboardEvent) => {
    const i = ORDRE.indexOf(snap), j = e.key === 'ArrowUp' ? Math.min(2, i + 1) : e.key === 'ArrowDown' ? Math.max(0, i - 1) : -1
    if (j < 0) return
    e.preventDefault()
    setSnap(ORDRE[j])
  }

  // au doigt, ailleurs que sur la languette : l'en-tête et les rubriques déplacent le panneau ; le contenu aussi, vers le bas
  // quand il est remonté tout en haut, vers le haut tant que le panneau n'est pas en plein écran (sinon, le contenu défile)
  useEffect(() => {
    const el = ref.current
    if (!el || desktop) return
    let t: { x: number; y: number; h: number; snap: Snap; haut: boolean; mode: '' | 'panneau' | 'defile' } | null = null
    const debut = (e: TouchEvent) => {
      const c = e.target as HTMLElement
      t = e.touches.length !== 1 || c.closest('.handle, input, textarea, select') ? null
        : { x: e.touches[0].clientX, y: e.touches[0].clientY, h: etat.current.h, snap: etat.current.snap, haut: !!c.closest(ZONE_HAUT), mode: '' }
    }
    const bouge = (e: TouchEvent) => {
      if (!t) return
      const dx = e.touches[0].clientX - t.x, dy = e.touches[0].clientY - t.y
      if (!t.mode) {
        if (t.haut && Math.abs(dx) < 6 && Math.abs(dy) < 6) return
        const haut = !scroller.current || scroller.current.scrollTop <= 0
        // nouvelle interface : à moitié comme en grand, le doigt fait défiler le contenu (le volet s'agrandit par la poignée
        // ou l'en-tête) ; replié, tout geste vertical déplace le volet
        const agrandit = INTERFACE_B ? t.snap === 'peek' : t.snap !== 'full'
        t.mode = !e.cancelable || Math.abs(dx) > Math.abs(dy) ? 'defile'
          : t.haut || (dy > 0 && haut) || (dy < 0 && agrandit) ? 'panneau' : 'defile'
      }
      if (t.mode !== 'panneau') return
      e.preventDefault()
      setDragH(Math.max(etat.current.heights.peek * 0.6, Math.min(etat.current.heights.full, t.h - dy)))
    }
    const fin = (e: TouchEvent) => {
      if (t?.mode === 'panneau') {
        const dy = (e.changedTouches[0]?.clientY ?? t.y) - t.y
        finir(t.snap, Math.max(etat.current.heights.peek * 0.6, Math.min(etat.current.heights.full, t.h - dy)), -dy)
      }
      t = null
    }
    el.addEventListener('touchstart', debut, { passive: true })
    el.addEventListener('touchmove', bouge, { passive: false })
    el.addEventListener('touchend', fin)
    el.addEventListener('touchcancel', fin)
    return () => {
      el.removeEventListener('touchstart', debut)
      el.removeEventListener('touchmove', bouge)
      el.removeEventListener('touchend', fin)
      el.removeEventListener('touchcancel', fin)
    }
  }, [desktop])
  // au clavier, entrer dans le volet replié l'ouvre à moitié : l'élément actif ne reste jamais caché
  const entreeClavier = (e: FocusEvent) => {
    const el = e.target as HTMLElement, zone = scroller.current
    if (desktop || snap !== 'peek' || !zone || el === zone || !el.matches(':focus-visible')) return
    if (el.getBoundingClientRect().bottom + zone.scrollTop <= zone.getBoundingClientRect().bottom) return
    setSnap('half')
    setTimeout(() => { if (document.activeElement === el) el.scrollIntoView({ block: 'nearest' }) }, 300)
  }
  // ordinateur : le panneau latéral se masque (état « replié ») pour laisser toute la carte
  const masque = desktop && snap === 'peek'
  const plier = desktop && (
    <button class="sheet-plier" onClick={() => setSnap(masque ? 'half' : 'peek')} aria-controls="contenu" aria-expanded={!masque}
      aria-label={masque ? 'Afficher le panneau' : 'Masquer le panneau'} title={masque ? 'Afficher le panneau' : 'Masquer le panneau'}>
      <Icon name="back" size={18} />
    </button>
  )

  return (
    <>{plier}<div ref={ref} class={`sheet${dragH != null ? ' dragging' : ''}${masque ? ' masque' : ''}${!desktop && snap === 'peek' && dragH == null ? ' replie' : ''}`} inert={masque} data-r={rubrique} style={desktop ? undefined : { height: `${h}px` }}>
      {!desktop && (
        <div class="handle" onPointerDown={down as any} onPointerMove={move as any} onPointerUp={up} onPointerCancel={up}>
          <button class="handle-bar" onClick={basculer} onKeyDown={touche as any} aria-keyshortcuts="ArrowUp ArrowDown"
            aria-label={snap === 'peek' ? 'Agrandir le panneau' : 'Réduire le panneau'} />
        </div>
      )}
      {fermer && <button class="icon-btn sheet-fermer" onClick={fermer} aria-label="Fermer la rubrique" title="Fermer la rubrique"><Icon name="close" /></button>}
      <main class="sheet-scroll" id="contenu" tabIndex={-1} ref={scroller as any} onFocusIn={entreeClavier as any}
        onScroll={INTERFACE_B && !desktop && snap === 'peek' ? e => { if (e.currentTarget.scrollTop) e.currentTarget.scrollTop = 0 } : undefined}>{children}</main>
    </div></>
  )
}
