// Onglet Explorer : « autour de moi », fiches arrêt et ligne.
import { Fragment, type ComponentChildren } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import {
  Network, Kind, KIND_LABEL, type Departure, etatOuverture, useMessages, estNouveau, stationLabel, departures, nearestPlaces, tripsOfRoute, referenceTrip, fmtHM, fmtDay, addDays, horairesNonPublies, distance, inWindow, fmtDuration, routeKey, type Route, type Trip
} from '../net'
import { Bloc, BusWhen, Empty, Header, Icon, MairieMessages, MessageAccueil, Pill, ReportLink, RubriqueTete, TheoNotice, usePreview, Liste } from '../ui'
import { busStatus, useBusRealtime } from '../busRealtime'
import { TrainBoard } from '../trains'
import { INTERFACE_B } from '../interface'
import { plan, walkFirst, type Journey } from '../router'
import { LOCATION_META, type SavedLocation } from '../store'
import { lineScheme, schemeWorthShowing, shareLabel, type Scheme, type Variant } from '../lineScheme'
import type { Favorites } from '../store'
import { BaladesCartes, ParcoursList } from './parcours'
import { EvenementsList, EvtRow } from './evenements'
import { TravauxProches } from './travaux'
import type { Evenement, IdentiteCommune, Parcours, Pois, Travaux } from '../net'
import { PoiBadge } from '../poiIcons'
import type { FiltreAgenda } from '../agenda'

type Now = { date: string; sec: number }
type Pos = { lat: number; lon: number; simulated: boolean; reason?: string; at?: string }

/** Regroupe les départs par ligne + direction, en gardant les 2 prochains. */
function grouped(net: Network, stops: number[], now: Now, limit = 40) {
  const deps = departures(net, stops, now, { limit, horizonDays: 2 })
  const groups = new Map<string, { route: number; headsign: string; items: typeof deps; booking: boolean }>()
  for (const d of deps) {
    const k = `${d.trip.route}|${d.trip.headsign}`
    const g = groups.get(k) ?? { route: d.trip.route, headsign: d.trip.headsign, items: [], booking: d.trip.booking }
    if (g.items.length < 2) g.items.push(d)
    groups.set(k, g)
  }
  return [...groups.values()].sort((a, b) => a.items[0].abs - b.items[0].abs)
}

function DepLineButton({ route, onRoute, children }: { route: number; onRoute: (i: number) => void; children: any }) {
  const h = usePreview(route)
  return <button class="dep-line" onClick={() => onRoute(route)} {...h}>{children}</button>
}

function PillButton({ net, route, onRoute, label }: { net: Network; route: number; onRoute: (i: number, from?: number) => void; label: string }) {
  const h = usePreview(route)
  return <button class="pill-btn" onClick={() => onRoute(route)} aria-label={label} {...h}><Pill route={net.routes[route]} /></button>
}

/** Ligne TER : pastille « TER » et parcours en clair (les codes SNCF ne sont pas ceux affichés aux voyageurs). */
function TerRow({ r, onRoute }: { r: Route; onRoute: (i: number) => void }) {
  const h = usePreview(r.i)
  return <button class="ter-row" onClick={() => onRoute(r.i)} {...h}><Pill route={r} small /><span>{r.long}</span></button>
}

function DepRow({ route, children, ...rest }: { route: number; children: any; class?: string }) {
  const h = usePreview(route)
  return <span {...rest} onMouseEnter={h.onMouseEnter} onMouseLeave={h.onMouseLeave}>{children}</span>
}

/** Carte d'un lieu enregistré : meilleur trajet maintenant depuis la position. */
function LocationCard({ net, loc, now, pos, onGo }: { net: Network; loc: SavedLocation; now: Now; pos: Pos; onGo: (l: SavedLocation) => void }) {
  const minute = Math.floor(now.sec / 60)
  const res = useMemo(() => {
    if (distance(pos.lat, pos.lon, loc.lat, loc.lon) < 150) return { here: true as const }
    const r = plan(net, { lat: pos.lat, lon: pos.lon, label: 'Ma position' }, { lat: loc.lat, lon: loc.lon, label: loc.name }, now.date, now.sec,
      { includeScolaire: false, includeTad: true, now })
    const best: Journey | undefined = [...r.journeys].sort((a, b) => a.arr - b.arr)[0]
    return { best, walk: r.directWalk }
  }, [net, loc.id, loc.lat, loc.lon, pos.lat, pos.lon, now.date, minute])
  let body
  if ('here' in res) body = <span class="muted">Vous y êtes</span>
  else if (res.walk && walkFirst(res.walk, res.best ? [res.best] : [])) body = <span>À pied · <strong>{fmtDuration(res.walk.arr - res.walk.dep)}</strong></span>
  else if (res.best) {
    const inMin = Math.round((res.best.dep - now.sec) / 60)
    const rides = res.best.legs.filter(l => l.type === 'ride') as any[]
    const later = res.best.dep >= 86400
    body = (
      <span class="loc-next">
        <span class={later ? 'muted' : 'leave'}>{later ? `Demain ${fmtHM(res.best.dep)}` : inMin <= 1 ? 'Partez maintenant' : inMin < 60 ? `Partez dans ${inMin} min` : `Départ ${fmtHM(res.best.dep)}`}</span>
        <span class="loc-pills">{rides.slice(0, 3).map((l, k) => <Pill key={k} route={net.routes[l.trip.route]} small />)}</span>
        <span class="muted">arrivée {fmtHM(res.best.arr)}</span>
      </span>
    )
  } else body = <span class="muted">Pas de trajet dans les prochaines heures</span>
  return (
    <button class="card loc-card" onClick={() => onGo(loc)}>
      <span class="loc-icon"><Icon name={LOCATION_META[loc.kind].icon} size={20} /></span>
      <span class="loc-body"><strong><span class="sr-only">Itinéraire vers </span>{loc.name}</strong>{body}</span>
      <Icon name="route" size={18} />
    </button>
  )
}

/** Thèmes de l'écran Explorer : un résumé « autour de moi », puis un thème à la fois (la carte suit le même choix). */
export type Theme = 'accueil' | 'transports' | 'lieux' | 'agenda' | 'balades'
export type UsageBalade = 'tout' | 'pied' | 'velo'
export const THEMES: [Theme, string][] = [['accueil', 'Près d’ici'], ['transports', 'Transports'], ['lieux', 'Lieux'], ['agenda', 'Agenda'], ['balades', 'Balades']]

/** Lien « voir tout » d'un résumé vers son thème. */
function VoirTout({ label, onClick }: { label: string; onClick: () => void }) {
  return <button class="link voir-tout" onClick={onClick}>{label} <span aria-hidden="true">›</span></button>
}

export function Explore({ net, now, pos, fav, onPlace, onRoute, onSearch, onGoLocation, onManageLocations, parcours, onParcours, evenements, evtsTous, filtre, setFiltre, onEvenement, pois, poiHidden, onPoi, onCategories, theme, setTheme, usageBalade, setUsageBalade, travaux, onTravaux, identite, rechercheEnHaut = false, sousNav, onItineraire, onVoirCarte, avisPosition = false }: {
  net: Network; now: Now; pos: Pos; fav: Favorites; onPlace: (i: number) => void; onRoute: (i: number) => void; onSearch: () => void
  /** l'avis de position est déjà affiché sur la carte : pas de rappel dans le volet */
  avisPosition?: boolean
  onGoLocation: (l: SavedLocation) => void; onManageLocations: () => void; parcours: Parcours[]; onParcours: (id: string) => void
  evenements: Evenement[]; evtsTous: Evenement[]; filtre: FiltreAgenda; setFiltre: (f: FiltreAgenda) => void; onEvenement: (id: string) => void
  pois: Pois | null; poiHidden: string[]; onPoi: (i: number) => void; onCategories: () => void
  theme: Theme; setTheme: (t: Theme) => void
  usageBalade: UsageBalade; setUsageBalade: (u: UsageBalade) => void
  travaux: Travaux[]; onTravaux: (id: string) => void
  /** identité de la commune ouverte (son message d'accueil) ; null sur la vue du territoire */
  identite: IdentiteCommune | null
  /** piste B : la recherche est dans la pastille en haut de l'écran, pas dans le panneau */
  rechercheEnHaut?: boolean
  /** piste B, rubrique Bus : boutons Départs, Itinéraire, Info trafic (sous le champ « Où allez-vous ? ») */
  sousNav?: ComponentChildren; onItineraire?: () => void
  /** piste B : réduit le panneau pour montrer la carte (lieux, balades) */
  onVoirCarte?: () => void
}) {
  const [showTrains, setShowTrains] = useState(false)
  // alertes des mairies (vigilance, coupure d'eau…) : en tête de toutes les rubriques, le temps de leur publication
  const messagesEnCours = useMessages().filter(m => m.debut <= now.date)
  const alertes = messagesEnCours.filter(m => m.gravite === 'alerte')
  // les autres messages (marché, coupure, arrêt déplacé…) : sur l'accueil, avant l'agenda
  const infosMairie = messagesEnCours.filter(m => m.gravite !== 'alerte')
  const [plusLieux, setPlusLieux] = useState(false)
  const [plusBalades, setPlusBalades] = useState(false)
  const [plusSalles, setPlusSalles] = useState(false)
  // piste B, rubrique Lieux : catégorie choisie dans les tuiles
  const [catLieux, setCatLieux] = useState<string | null>(null)
  useEffect(() => setCatLieux(null), [theme])
  // une pastille par numéro de ligne (le GTFS SNCF a plusieurs « routes » pour un même numéro)
  const uniqueRoutes = (k: Kind) => {
    const seen = new Set<string>()
    return net.routes.filter(r => r.kind === k && (seen.has(routeKey(r)) ? false : (seen.add(routeKey(r)), true)))
  }
  const near = useMemo(() => nearestPlaces(net, pos.lat, pos.lon, 3, 900), [net, pos.lat, pos.lon])
  // lieux utiles proches (catégories masquées sur la carte écartées aussi de la liste)
  const procheLieux = useMemo(() => (pois?.pois ?? []).filter(x => !poiHidden.includes(x.cat))
    .map(x => ({ x, d: distance(pos.lat, pos.lon, x.lat, x.lon) })).filter(l => l.d <= 1500).sort((a, b) => a.d - b.d), [pois, poiHidden, pos.lat, pos.lon])
  // lieux signalés « nouveaux » par la mairie : en tête de la rubrique, quelle que soit la distance
  const nouveaux = useMemo(() => (pois?.pois ?? []).filter(x => estNouveau(x, now.date) && !poiHidden.includes(x.cat))
    .map(x => ({ x, d: distance(pos.lat, pos.lon, x.lat, x.lon) })).sort((a, b) => a.d - b.d), [pois, poiHidden, pos.lat, pos.lon, now.date])
  // résumé : une seule fois par catégorie d'abord, pour varier (sans les couches pratiques : parkings, toilettes…)
  // « À venir » de Près d'ici : d'abord ce qui a lieu à moins de 10 km (par date), puis le reste du plus proche au plus loin ;
  // sans coordonnées (événement saisi pour la commune), l'événement compte comme proche
  const evtsResume = useMemo(() => {
    const d = (e: (typeof evtsTous)[number]) => (e.lat && e.lon ? distance(pos.lat, pos.lon, e.lat, e.lon) : 0)
    const proches = evtsTous.filter(e => d(e) <= 10000)
    return [...proches, ...evtsTous.filter(e => d(e) > 10000).sort((x, y) => d(x) - d(y))].slice(0, 2)
  }, [evtsTous, pos.lat, pos.lon])
  const lieuxResume = useMemo(() => {
    const vus = new Set<string>(), sorties = procheLieux.filter(l => !l.x.pratique)
    const un = sorties.filter(l => (vus.has(l.x.type) ? false : (vus.add(l.x.type), true)))
    return [...un, ...sorties.filter(l => !un.includes(l))].slice(0, 3).sort((a, b) => a.d - b.d)
  }, [procheLieux])
  // salles louées par les communes (espace mairie), à toute distance : il y en a peu, et on se déplace pour une fête
  const salles = useMemo(() => (pois?.pois ?? []).filter(x => x.salle)
    .map(x => ({ x, d: distance(pos.lat, pos.lon, x.lat, x.lon) })).sort((a, b) => a.d - b.d), [pois, pos.lat, pos.lon])
  // catégories retirées par l'habitant (les couches pratiques, masquées tant qu'il ne les a pas activées, ne comptent pas)
  const nbMasquees = poiHidden.filter(c => !pois?.categories.find(k => k.id === c)?.pratique).length
  const balades = useMemo(() => parcours.map(p => ({ p, d: Math.min(...p.coords.map(([lon, lat]) => distance(pos.lat, pos.lon, lat, lon))) })).sort((a, b) => a.d - b.d).map(x => x.p), [parcours, pos.lat, pos.lon])
  const dist = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`)
  const fallback = useMemo(() => (near.length ? [] : nearestPlaces(net, pos.lat, pos.lon, 2, 30000)), [near, pos.lat, pos.lon])
  const favPlaces = net.places.filter(p => fav.places.includes(p.name)).slice(0, 4)
  const outOfData = !inWindow(net, now.date)
  const themes = THEMES.filter(([t]) => (t === 'lieux' ? !!pois?.pois.length : t === 'agenda' ? evtsTous.length > 0 : t === 'balades' ? parcours.length > 0 : true))
  const actif = themes.some(([t]) => t === theme) ? theme : 'accueil'

  const lieuRow = ({ x, d }: { x: Pois['pois'][number]; d: number }) => (
    <button key={x.i} class="row-btn parcours-row" onClick={() => onPoi(x.i)}>
      <PoiBadge cat={x.cat} color={pois!.categories.find(c => c.id === x.cat)?.color} size={26} />
      <span class="loc-body"><strong>{x.name}{estNouveau(x, now.date) && <> <span class="badge nouveau">Nouveau</span></>}</strong><span class="muted small">{x.type} · {dist(d)}</span></span>
    </button>
  )
  const blocSalles = salles.length > 0 && (
    <Bloc id="lieux-salles" icon="pin" titre="Salles à louer" sous="Pour une fête, une réunion ou une association : capacité, tarifs et réservation sur chaque fiche">
      <Liste>{(plusSalles ? salles : salles.slice(0, 5)).map(({ x, d }) => (
        <button key={x.i} class="row-btn parcours-row" onClick={() => onPoi(x.i)}>
          <PoiBadge cat={x.cat} color={pois!.categories.find(c => c.id === x.cat)?.color} size={26} />
          <span class="loc-body"><strong>{x.name}</strong><span class="muted small">{x.salle!.capacite ? `Jusqu’à ${x.salle!.capacite.toLocaleString('fr-FR')} pers. · ` : ''}{x.salle!.equipements?.includes('fauteuil') ? 'accessible en fauteuil · ' : ''}{dist(d)}</span></span>
        </button>
      ))}</Liste>
      {salles.length > 5 && <button class="link evt-plus" onClick={() => setPlusSalles(v => !v)} aria-expanded={plusSalles}>{plusSalles ? 'Voir moins' : `Voir les ${salles.length} salles`}</button>}
    </Bloc>
  )
  const departs = (n: number) => (
    <>
      <Liste>{near.slice(0, n).map(({ p, d }) => <PlaceCard key={p.i} net={net} place={p.i} now={now} dist={d} onOpen={onPlace} />)}</Liste>
      {!near.length && (
        <Empty icon="bus" title="Aucun arrêt à moins de 900 m">
          {fallback.length > 0 && <>Le plus proche : <button class="link" onClick={() => onPlace(fallback[0].p.i)}>{fallback[0].p.name}</button> à {(fallback[0].d / 1000).toFixed(1).replace('.', ',')} km.</>}
        </Empty>
      )}
    </>
  )

  // en-tête de la rubrique : son nom et ce qu'elle contient (le détail des blocs suit)
  const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`
  const jour = new Date(`${now.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  const tete = actif === 'accueil' ? <RubriqueTete icon="locate" titre="Près d’ici" beta surtitre={jour.charAt(0).toUpperCase() + jour.slice(1)} sous="Sorties, lieux, balades et départs autour de vous" />
    : actif === 'transports' ? (rechercheEnHaut ? <RubriqueTete icon="bus" titre="Bus et trajets" sous="Arrêts proches · prochains départs" />
      : <RubriqueTete icon="bus" titre="Transports" sous={`Départs, lignes et gares · ${net.tenant.name}`} />)
    : actif === 'lieux' ? <RubriqueTete icon="pin" titre="Lieux" sous={`${procheLieux.length} lieu${procheLieux.length > 1 ? 'x' : ''} à moins de 1,5 km${nbMasquees ? ` · ${pluriel(nbMasquees, 'catégorie')} masquée${nbMasquees > 1 ? 's' : ''}` : ''}`} />
    : actif === 'agenda' ? <RubriqueTete icon="calendar" titre="Agenda" sous={rechercheEnHaut && filtre.periode !== 'tout'
        ? `${({ jour: 'Ce jour-là', auj: 'Aujourd’hui', weekend: 'Ce week-end', semaine: 'Ces 7 jours' } as Record<string, string>)[filtre.periode] ?? ''} · ${evenements.length ? pluriel(evenements.length, 'sortie') : 'aucune sortie'}`
        : `${pluriel(evtsTous.length, 'événement')} à venir`} />
    : <RubriqueTete icon="walk" titre="Balades" sous={`${pluriel(balades.length, 'balade')} à pied et à vélo, des plus proches aux plus lointaines`} />

  let panneau
  if (actif === 'accueil') panneau = (
    <>
      {/* messages de la mairie, puis sorties, lieux et balades ; les transports (trajets enregistrés, départs, travaux) ensuite */}
      {infosMairie.length > 0 && (
        <Bloc id="msgs-resume" icon="megaphone" titre={infosMairie.every(m => !m.agglo && m.commune_nom === infosMairie[0].commune_nom) ? 'Infos de la mairie' : 'Infos des mairies'}>
          <MairieMessages messages={infosMairie} dansBloc />
        </Bloc>
      )}
      {evtsTous.length > 0 && (
        <Bloc id="evts-resume" icon="calendar" titre="À venir" action={<VoirTout label={`Agenda (${evtsTous.length})`} onClick={() => setTheme('agenda')} />}>
          <Liste>{evtsResume.map(e => <EvtRow key={e.id} e={e} today={now.date} onOpen={onEvenement} />)}</Liste>
        </Bloc>
      )}
      {lieuxResume.length > 0 && (
        <Bloc id="lieux-resume" icon="pin" titre="Lieux utiles près d’ici" action={<VoirTout label="Tout voir" onClick={() => setTheme('lieux')} />}>
          <Liste>{lieuxResume.map(lieuRow)}</Liste>
        </Bloc>
      )}
      {balades.length > 0 && (
        <Bloc id="balade-resume" icon="walk" titre="Balade la plus proche" action={balades.length > 1 && <VoirTout label={`Les ${balades.length}`} onClick={() => setTheme('balades')} />}>
          <ParcoursList parcours={balades.slice(0, 1)} onOpen={onParcours} titre={false} />
        </Bloc>
      )}
      {fav.locations.length > 0 && (
        <Bloc id="myloc-title" icon="home" titre="Mes lieux">
          <Liste>{fav.locations.slice(0, 4).map(l => <LocationCard key={l.id} net={net} loc={l} now={now} pos={pos} onGo={onGoLocation} />)}</Liste>
        </Bloc>
      )}
      <Bloc id="deps-proches" icon="bus" titre="Prochains départs" action={<VoirTout label="Tout voir" onClick={() => setTheme('transports')} />}>
        {departs(2)}
      </Bloc>
      <TravauxProches travaux={travaux} today={now.date} pos={pos} onOpen={onTravaux} />
      {!fav.locations.length && <button class="row-btn loc-invite" onClick={onManageLocations}><Icon name="home" size={18} /> Enregistrer domicile, travail ou école pour voir le prochain trajet en tête de liste</button>}
    </>
  )
  else if (actif === 'transports') panneau = (
    <>
      <Bloc id="deps-autour" icon="bus" titre="Prochains départs" sous="Aux arrêts les plus proches">
        {departs(3)}
      </Bloc>
      {favPlaces.length > 0 && (
        <Bloc id="mes-arrets" icon="star" titre="Mes arrêts">
          <Liste>{favPlaces.map(p => <PlaceCard key={p.i} net={net} place={p.i} now={now} onOpen={onPlace} />)}</Liste>
        </Bloc>
      )}
      <Bloc id="toutes-lignes" icon="route" titre="Toutes les lignes">
        {(['urbain', 'tad', 'region', 'scolaire', 'train'] as Kind[]).filter(k => net.routes.some(r => r.kind === k)).map(k => (
          <div class="line-group" key={k}>
            <div class="line-group-label">{KIND_LABEL[k]}{k === 'scolaire' ? " · jours d'école" : k === 'train' ? ` · en correspondance (${net.routes.some(r => r.kind === 'train' && r.short !== 'TER') ? 'SNCF et CFF' : 'SNCF'})` : ''}</div>
            {k === 'train' && !showTrains
              ? <button class="btn ghost" onClick={() => setShowTrains(true)} aria-expanded={false}>Afficher les {uniqueRoutes('train').length} lignes de train</button>
              : k === 'train' ? <ul class="ter-list">
              {uniqueRoutes(k).sort((a, b) => a.long.localeCompare(b.long, 'fr')).map(r => (
                <li key={r.i}><TerRow r={r} onRoute={onRoute} /></li>
              ))}
            </ul> : <Liste class="pills-wrap">
              {uniqueRoutes(k).map(r => (
                <PillButton key={r.i} route={r.i} net={net} onRoute={onRoute} label={`Ligne ${r.short}, ${r.long}`} />
              ))}
            </Liste>}
          </div>
        ))}
      </Bloc>
      <TheoNotice net={net} live />
      {rechercheEnHaut && <button class="row-btn" onClick={onManageLocations}><Icon name="home" size={18} /> Mes trajets : domicile, travail, arrêts favoris</button>}
    </>
  )
  else if (actif === 'lieux' && rechercheEnHaut) {
    // piste B : tuiles par catégorie (lieux à moins de 1,5 km), ouverts maintenant, tous les lieux sur la carte
    // catégories sans aucun lieu à moins de 30 km (aéroports, titres de transport… selon le territoire) : pas de tuile
    const avecLieu = new Set((pois?.pois ?? []).filter(x => distance(pos.lat, pos.lon, x.lat, x.lon) <= 30000).map(x => x.cat))
    const cats = (pois?.categories ?? []).filter(c => !c.pratique && avecLieu.has(c.id))
    const tousProches = (pois?.pois ?? []).filter(x => !x.pratique).map(x => ({ x, d: distance(pos.lat, pos.lon, x.lat, x.lon) })).filter(l => l.d <= 1500).sort((a, b) => a.d - b.d)
    const parCat = (c: string) => tousProches.filter(l => l.x.cat === c)
    // aucun à moins de 1,5 km (déchetteries…) : les plus proches, à toute distance
    const plusProches = (c: string) => (pois?.pois ?? []).filter(x => x.cat === c).map(x => ({ x, d: distance(pos.lat, pos.lon, x.lat, x.lon) })).sort((a, b) => a.d - b.d).slice(0, 5)
    const ouverts = tousProches.map(l => ({ ...l, e: l.x.hours ? etatOuverture(l.x.hours, now.date, now.sec) : null })).filter(l => l.e?.ouvert).slice(0, 3)
    const cat = catLieux ? cats.find(c => c.id === catLieux) : null
    panneau = cat ? (
      <>
        <button class="link retour-cats" onClick={() => { const c = catLieux; setCatLieux(null); requestAnimationFrame(() => document.querySelector<HTMLElement>(`.tuile-lieu[data-cat="${c}"]`)?.focus()) }}><Icon name="back" size={18} /> Toutes les catégories</button>
        <Bloc id="lieux-cat" icon="pin" titre={cat.label} sous={`${parCat(cat.id).length} lieu${parCat(cat.id).length > 1 ? 'x' : ''} à moins de 1,5 km, du plus proche au plus loin`}>
          <Liste>{(plusLieux ? parCat(cat.id) : parCat(cat.id).slice(0, 15)).map(lieuRow)}</Liste>
          {!parCat(cat.id).length && <><p class="muted small">Aucun à moins de 1,5 km. Les plus proches :</p><Liste>{plusProches(cat.id).map(lieuRow)}</Liste></>}
          {parCat(cat.id).length > 15 && <button class="link evt-plus" onClick={() => setPlusLieux(v => !v)} aria-expanded={plusLieux}>{plusLieux ? 'Voir moins' : `Voir les ${parCat(cat.id).length} lieux`}</button>}
        </Bloc>
      </>
    ) : (
      <>
        <ul class="tuiles-lieux" aria-label="Catégories de lieux">
          {cats.map(c => (
            <li key={c.id}>
              <button class="tuile-lieu" data-cat={c.id} onClick={() => { setCatLieux(c.id); setPlusLieux(false); requestAnimationFrame(() => document.querySelector<HTMLElement>('.retour-cats')?.focus()) }}>
                <PoiBadge cat={c.id} color={c.color} size={36} />
                <span><strong>{c.label}</strong>{parCat(c.id).length
                  ? <span class="tuile-n">{parCat(c.id).length}<span class="sr-only"> à moins de 1,5 km</span></span>
                  : <span class="tuile-loin">le plus proche à {dist(plusProches(c.id)[0].d)}</span>}</span>
              </button>
            </li>
          ))}
        </ul>
        {nouveaux.length > 0 && (
          <Bloc id="lieux-nouveaux" icon="pin" titre="Nouveaux dans la commune" sous="Ouverts récemment, signalés par la mairie">
            <Liste>{nouveaux.map(lieuRow)}</Liste>
          </Bloc>
        )}
        {ouverts.length > 0 && (
          <Bloc id="lieux-ouverts" icon="clock" titre="Ouverts maintenant, près de vous">
            <Liste>{ouverts.map(({ x, d, e }) => (
              <button key={x.i} class="row-btn parcours-row" onClick={() => onPoi(x.i)}>
                <PoiBadge cat={x.cat} color={pois!.categories.find(c => c.id === x.cat)?.color} size={26} />
                <span class="loc-body"><strong>{x.name}</strong><span class="muted small">Ouvert · {e!.suite} · {dist(d)}</span></span>
              </button>
            ))}</Liste>
          </Bloc>
        )}
        {blocSalles}
        {onVoirCarte && tousProches.length > 0 && <button class="btn block voir-carte" onClick={onVoirCarte}><Icon name="pin" size={18} /> Voir les lieux sur la carte</button>}
        {pois?.pois.some(x => x.pratique) && <p class="muted small lieux-pratiques">Défibrillateurs, toilettes, parkings, bornes de recharge… <button class="link" onClick={onCategories}>Choisir les couches pratiques</button></p>}
      </>
    )
  }
  else if (actif === 'lieux') panneau = (
    <>
    {nouveaux.length > 0 && (
      <Bloc id="lieux-nouveaux" icon="pin" titre="Nouveaux dans la commune" sous="Ouverts récemment, signalés par la mairie">
        <Liste>{nouveaux.map(lieuRow)}</Liste>
      </Bloc>
    )}
    <Bloc id="lieux-title" icon="pin" titre="Lieux utiles" discret={!nouveaux.length && !salles.length} sous={`À moins de 1,5 km, du plus proche au plus loin${nbMasquees ? ` · ${nbMasquees} catégorie${nbMasquees > 1 ? 's' : ''} masquée${nbMasquees > 1 ? 's' : ''}` : ''}`}
      action={<button class="link voir-tout" onClick={onCategories}>Catégories</button>}>
      {(plusLieux ? procheLieux : procheLieux.slice(0, 15)).map(lieuRow)}
      {!procheLieux.length && <p class="muted">Aucun lieu utile à moins de 1,5 km. Cherchez-en un par son nom avec la recherche.</p>}
      {procheLieux.length > 15 && <button class="link evt-plus" onClick={() => setPlusLieux(v => !v)} aria-expanded={plusLieux}>{plusLieux ? 'Voir moins' : `Voir les ${procheLieux.length} lieux`}</button>}
      {pois?.pois.some(x => x.pratique) && <p class="muted small lieux-pratiques">Défibrillateurs, toilettes, parkings, bornes de recharge… <button class="link" onClick={onCategories}>Choisir les couches pratiques</button></p>}
    </Bloc>
    {blocSalles}
    </>
  )
  else if (actif === 'agenda') panneau = <EvenementsList evts={evenements} tous={evtsTous} today={now.date} onOpen={onEvenement} filtre={filtre} setFiltre={setFiltre} discret videGuide={rechercheEnHaut} />
  else {
    const filtrees = balades.filter(p => usageBalade === 'tout' || p.usage === usageBalade || p.usage === 'mixte')
    const aVelo = balades.some(p => p.usage !== 'pied'), aPied = balades.some(p => p.usage !== 'velo')
    panneau = (
      <Bloc id="balades-title" icon="walk" titre="Balades à pied et à vélo" discret>
        {aVelo && aPied && (
          <div class="segmented small-seg evt-periodes" role="group" aria-label="Type de balade (la carte suit le même choix)">
            {([['tout', 'Toutes'], ['pied', 'À pied'], ['velo', 'À vélo']] as const).map(([u, label]) => (
              <button key={u} class={usageBalade === u ? 'on' : ''} aria-pressed={usageBalade === u} onClick={() => { setUsageBalade(u); setPlusBalades(false) }}>{label}</button>
            ))}
          </div>
        )}
        <p class="sr-only" role="status">{filtrees.length} balade{filtrees.length > 1 ? 's' : ''}</p>
        {rechercheEnHaut
          ? <BaladesCartes net={net} parcours={plusBalades ? filtrees : filtrees.slice(0, 12)} onOpen={onParcours} />
          : <ParcoursList parcours={plusBalades ? filtrees : filtrees.slice(0, 12)} onOpen={onParcours} titre={false} />}
        {filtrees.length > 12 && <button class="link evt-plus" onClick={() => setPlusBalades(v => !v)} aria-expanded={plusBalades}>{plusBalades ? 'Voir moins' : `Voir les ${filtrees.length} balades`}</button>}
        {rechercheEnHaut && <p class="small muted balades-sources">Tracés publiés par {[...new Set(balades.map(p => !p.source ? 'la mairie' : p.source === 'OpenStreetMap' ? 'OpenStreetMap (itinéraires balisés)' : p.source))].join(', ')}.</p>}
      </Bloc>
    )
  }

  return (
    <div class="sheet-body">
      {tete}
      {rechercheEnHaut && actif === 'transports' && <>
        <button class="search-pill" onClick={onItineraire}>
          <Icon name="search" /> <span>Où allez-vous ? Itinéraire</span>
        </button>
        {sousNav}
      </>}
      {!rechercheEnHaut && <button class="search-pill" onClick={onSearch} aria-label="Rechercher dans la commune : lieu, arrêt, événement, adresse">
        <Icon name="search" /> <span>Lieu, arrêt, événement, adresse…</span>
      </button>}
      {pos.simulated && !avisPosition && <p class="notice"><Icon name="locate" size={16} /> {pos.reason ?? 'Position simulée'} : départ affiché depuis {pos.at ?? 'le pôle principal du réseau'}.</p>}
      <MairieMessages messages={alertes} />
      {actif === 'accueil' && identite?.accueil?.texte && <MessageAccueil identite={identite} />}
      {/* horaires gardés par l'appareil (page restée ouverte, mise à jour du serveur en retard) : dire quoi faire, sans jargon */}
      {outOfData && <div class="notice warn" role="status">
        <p>Les horaires chargés ne couvrent pas aujourd’hui : les prochains départs ne peuvent pas s’afficher. Rechargez la page pour récupérer les derniers horaires ; si ce message reste, ils seront remis à jour très bientôt.</p>
        <button class="btn" onClick={() => location.reload()}><Icon name="clock" size={18} /> Recharger les horaires</button>
      </div>}
      <div id="theme-panel">
        {panneau}
      </div>
    </div>
  )
}

/** Arrêt sans départ dans les 48 h : dire si c'est faute d'horaires publiés par le réseau, pour ne pas faire croire
 *  que les bus ne passent plus. */
function AucunDepart({ net, routes, date }: { net: Network; routes: number[]; date: string }) {
  const nonPublies = horairesNonPublies(net, routes, date)
  return nonPublies
    ? <Empty icon="clock" title="Horaires pas encore publiés">{nonPublies}</Empty>
    : <Empty icon="clock" title="Aucun départ dans les 48 prochaines heures" />
}

/** `autreJour` : départs d'un autre jour (fiche d'un événement) : heures fixes, sans compte à rebours ni temps réel. */
export function PlaceCard({ net, place, now, dist, onOpen, autreJour = false }: { net: Network; place: number; now: Now; dist?: number; onOpen: (i: number) => void; autreJour?: boolean }) {
  const p = net.places[place]
  const groups = useMemo(() => grouped(net, p.stops, now, 30).slice(0, 4), [net, place, now.sec, now.date])
  const rt = useBusRealtime(net)
  return (
    <button class="card place-card" onClick={() => onOpen(place)}>
      <span class="card-head">
        <strong>{p.name}</strong>
        {dist != null && <span class="muted">{dist < 1000 ? `${Math.round(dist / 10) * 10} m` : `${(dist / 1000).toFixed(1).replace('.', ',')} km`}</span>}
      </span>
      {groups.length === 0 && <span class="muted small">{horairesNonPublies(net, p.routes, now.date) ?? 'Aucun départ dans les 48 h'}</span>}
      {groups.map(g => (
        <DepRow class="dep-row" key={g.route + g.headsign} route={g.route}>
          <Pill route={net.routes[g.route]} small />
          <span class="dep-head">{g.headsign}</span>
          {g.booking && <span class="badge-tad" title="Sur réservation">Résa</span>}
          <span class="dep-times">{g.items.map((d, k) => <Fragment key={k}>{k > 0 && <span class="then">puis</span>}{autreJour ? <span class="when">{fmtHM(d.abs)}</span> : <BusWhen st={busStatus(rt, d)} abs={d.abs} now={now} theoretical={k === 0 || busStatus(rt, g.items[0]) != null} />}</Fragment>)}</span>
        </DepRow>
      ))}
    </button>
  )
}

/** Piste B, fiche arrêt : une ligne et sa direction, ses 3 prochains passages et le dernier départ du jour. */
function LigneArret({ net, g, now, rt, dernier, onOpen }: {
  net: Network; g: { route: number; headsign: string; items: Departure[]; booking: boolean }; now: Now
  rt: ReturnType<typeof useBusRealtime>; dernier?: number; onOpen: () => void
}) {
  const h = usePreview(g.route)
  const r = net.routes[g.route]
  return (
    <button class="arret-ligne" onClick={onOpen} {...h}>
      <span class="arret-ligne-tete">
        <Pill route={r} /><span class="dep-head">vers {g.headsign}</span>
        {g.booking && <span class="badge-tad">Sur réservation</span>}
        <Icon name="back" size={18} />
      </span>
      <span class="arret-ligne-heures">
        {g.items.map((x, k) => <span key={k} class={`heure${k === 0 ? ' prochaine' : ''}`}><BusWhen st={busStatus(rt, x)} abs={x.abs} now={now} theoretical={k === 0 || busStatus(rt, g.items[0]) != null} /></span>)}
      </span>
      <span class="arret-ligne-dernier">{dernier != null ? `Dernier départ aujourd’hui : ${fmtHM(dernier)}` : 'Plus de départ aujourd’hui'}</span>
    </button>
  )
}

export function PlaceView({ net, id, now, pos, fav, toggleFav, onBack, onRoute, onGo, onFrom }: {
  net: Network; id: number; now: Now; pos: Pos; fav: Favorites; toggleFav: (k: 'places', key: string) => void
  onBack: () => void; onRoute: (i: number, from?: number, dir?: number) => void; onGo: (i: number) => void; onFrom: (i: number) => void
}) {
  const p = net.places[id]
  const [more, setMore] = useState(false)
  const [allLines, setAllLines] = useState(false)
  const deps = useMemo(() => departures(net, p.stops, now, { limit: 30, horizonDays: 2 }), [net, id, now.sec, now.date])
  const rt = useBusRealtime(net)
  const shown = more ? deps : deps.slice(0, 8)
  const isFav = fav.places.includes(p.name)
  const d = distance(pos.lat, pos.lon, p.lat, p.lon)
  const LINES_MAX = 8
  const busLines = p.routes.filter(r => net.routes[r].kind !== 'train')
  const terLines = p.routes.filter(r => net.routes[r].kind === 'train')
  const lines = allLines ? busLines : busLines.slice(0, LINES_MAX)
  let lastDay = -1
  const msgs = useMessages().filter(m => m.arrets.includes(p.name))
  // piste B : départs par ligne et direction (les 3 prochains), avec le dernier départ de la journée (horaires du GTFS)
  const [toutes, setToutes] = useState(false)
  const groupes = useMemo(() => {
    if (!INTERFACE_B) return []
    const g = new Map<string, { route: number; dir: number; headsign: string; items: Departure[]; booking: boolean }>()
    for (const x of deps) {
      const k = `${x.trip.route}|${x.trip.headsign}`
      const v = g.get(k) ?? { route: x.trip.route, dir: x.trip.dir, headsign: x.trip.headsign, items: [], booking: x.trip.booking }
      if (v.items.length < 3) v.items.push(x)
      g.set(k, v)
    }
    return [...g.values()]
  }, [deps])
  const derniers = useMemo(() => {
    const m = new Map<string, number>()
    if (INTERFACE_B) for (const x of departures(net, p.stops, now, { limit: 5000, horizonDays: 0 })) {
      if (x.date !== now.date) continue
      const k = `${x.trip.route}|${x.trip.headsign}`
      m.set(k, Math.max(m.get(k) ?? 0, x.abs))
    }
    return m
  }, [net, id, now.sec, now.date])
  if (INTERFACE_B) {
    const MAX = 6
    const noms = busLines.map(r => net.routes[r].short)
    const lignes = noms.length === 0 ? '' : noms.length > 4 ? `${noms.length} lignes`
      : `${noms.length > 1 ? 'Lignes' : 'Ligne'} ${noms.length > 1 ? `${noms.slice(0, -1).join(', ')} et ${noms[noms.length - 1]}` : noms[0]}`
    // distance : seulement depuis une vraie position (sinon « à 0 m » du point de départ simulé)
    const loin = !pos.simulated && d < 20000 ? `à ${d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`}` : ''
    const sansDepart = busLines.filter(r => !groupes.some(g => g.route === r))
    // à côté d'autres lignes qui roulent : celles dont le réseau n'a pas encore publié la suite, à ne pas confondre avec
    // des lignes sans bus (quand tout l'arrêt est dans ce cas, AucunDepart le dit déjà)
    const nonPubliees = groupes.length ? sansDepart.filter(r => horairesNonPublies(net, [r], now.date)) : []
    return (
      <div class="sheet-body">
        <Header title={p.name} onBack={onBack} icon="bus" sub={[lignes, loin].filter(Boolean).join(' · ')} />
        <MairieMessages messages={msgs} />
        {groupes.length === 0 && <AucunDepart net={net} routes={busLines} date={now.date} />}
        <ul class="arret-lignes" aria-label="Prochains départs par ligne">
          {(toutes ? groupes : groupes.slice(0, MAX)).map(g => (
            <li key={`${g.route}|${g.headsign}`}>
              <LigneArret net={net} g={g} now={now} rt={rt} dernier={derniers.get(`${g.route}|${g.headsign}`)} onOpen={() => onRoute(g.route, id, g.dir)} />
            </li>
          ))}
        </ul>
        {groupes.length > MAX && <button class="btn ghost block" onClick={() => setToutes(!toutes)} aria-expanded={toutes}>{toutes ? 'Moins de lignes' : `Toutes les lignes et directions (${groupes.length})`}</button>}
        <div class="actions fiche-actions">
          <button class="btn primary" onClick={() => onGo(id)}><Icon name="route" size={18} /> Y aller</button>
          <button class="btn" onClick={() => onFrom(id)}>Itinéraire d'ici</button>
          <button class={`btn favori${isFav ? ' on' : ''}`} onClick={() => toggleFav('places', p.name)} aria-pressed={isFav}><Icon name="star" size={18} filled={isFav} /> Favori</button>
        </div>
        {sansDepart.length > 0 && (
          <section aria-labelledby="sans-depart">
            <h3 class="section-title" id="sans-depart">Sans départ d'ici 48 h</h3>
            <Liste class="pills-wrap">{sansDepart.map(r => <PillButton key={r} route={r} net={net} onRoute={rr => onRoute(rr, id)} label={`Ligne ${net.routes[r].short}, ${net.routes[r].long}`} />)}</Liste>
            {nonPubliees.length > 0 && <p class="small muted">{nonPubliees.length < sansDepart.length ? `${nonPubliees.map(r => net.routes[r].short).join(', ')} : l` : 'L'}{horairesNonPublies(net, nonPubliees, now.date)!.slice(1)}</p>}
          </section>
        )}
        {terLines.length > 0 && <ul class="ter-list">{terLines.map(r => <li key={r}><TerRow r={net.routes[r]} onRoute={rr => onRoute(rr, id)} /></li>)}</ul>}
        {p.stations.map(([si, m]) => <TrainBoard key={si} net={net} station={si} now={now} walkMeters={m} />)}
        {deps.some(x => x.trip.booking) && <p class="notice">Les courses « Sur réservation » (TAD) ne circulent que si elles ont été réservées la veille avant 15 h.</p>}
        <p class="small muted">Accessibilité de l'arrêt : non renseignée par le réseau.</p>
        <ReportLink subject={`Signalement — arrêt ${p.name}`}
          context={`Arrêt : ${p.name} (${p.lat.toFixed(5)}, ${p.lon.toFixed(5)})\nLignes : ${p.routes.map(r => net.routes[r].kind === 'train' ? `TER ${net.routes[r].long}` : net.routes[r].short).join(', ')}`} />
        <TheoNotice net={net} live />
      </div>
    )
  }
  return (
    <div class="sheet-body">
      <Header title={p.name} onBack={onBack}
        sub={<>{d < 20000 ? (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`) : ''} · {p.routes.length} ligne{p.routes.length > 1 ? 's' : ''}</>}
        right={<button class={`icon-btn${isFav ? ' active' : ''}`} onClick={() => toggleFav('places', p.name)} aria-pressed={isFav} aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Icon name="star" filled={isFav} /></button>} />
      <MairieMessages messages={msgs} />
      <div class="actions compact">
        <button class="btn primary" onClick={() => onGo(id)}><Icon name="route" size={18} /> Y aller</button>
        <button class="btn" onClick={() => onFrom(id)}>Partir d'ici</button>
      </div>

      <section aria-labelledby="lines-title">
        <h3 class="section-title" id="lines-title">Lignes desservies</h3>
        <Liste class="pills-wrap">
          {lines.map(r => <PillButton key={r} route={r} net={net} onRoute={rr => onRoute(rr, id)} label={`Ligne ${net.routes[r].short}, ${net.routes[r].long}`} />)}
          {busLines.length > LINES_MAX && (
            <button class="chip more" onClick={() => setAllLines(!allLines)} aria-expanded={allLines}>
              {allLines ? 'Moins' : `+ ${busLines.length - LINES_MAX} lignes`}
            </button>
          )}
        </Liste>
        {terLines.length > 0 && <ul class="ter-list">{terLines.map(r => <li key={r}><TerRow r={net.routes[r]} onRoute={rr => onRoute(rr, id)} /></li>)}</ul>}
      </section>

      <section aria-labelledby="deps-title">
        <h3 class="section-title" id="deps-title">Prochains départs</h3>
        {deps.length === 0 && <AucunDepart net={net} routes={busLines} date={now.date} />}
        <ul class="dep-list">
          {shown.map((x, k) => {
            const day = Math.floor(x.abs / 86400)
            const sep = day !== lastDay && day > 0
            lastDay = day
            const r = net.routes[x.trip.route]
            return (
              <Fragment key={k}>
                {sep && <li class="day-sep">{fmtDay(addDays(now.date, day), now.date)}</li>}
                <li>
                  <DepLineButton route={r.i} onRoute={rr => onRoute(rr, id, x.trip.dir)}>
                    <Pill route={r} small />
                    <span class="dep-head">{x.trip.headsign}{x.trip.booking && <span class="badge-tad">Sur réservation</span>}</span>
                    <BusWhen st={busStatus(rt, x)} abs={x.abs} now={now} />
                  </DepLineButton>
                </li>
              </Fragment>
            )
          })}
        </ul>
        {deps.length > 8 && <button class="btn ghost block" onClick={() => setMore(!more)}>{more ? 'Afficher moins' : `Afficher plus de départs (${deps.length - 8})`}</button>}
        {deps.some(x => x.trip.booking) && <p class="notice">Les courses « Sur réservation » (TAD) ne circulent que si elles ont été réservées la veille avant 15 h.</p>}
      </section>

      {p.stations.map(([si, m]) => <TrainBoard key={si} net={net} station={si} now={now} walkMeters={m} />)}
      <p class="small muted">Accessibilité de l'arrêt : non renseignée par le réseau.</p>

      <ReportLink subject={`Signalement — arrêt ${p.name}`}
        context={`Arrêt : ${p.name} (${p.lat.toFixed(5)}, ${p.lon.toFixed(5)})\nLignes : ${p.routes.map(r => net.routes[r].kind === 'train' ? `TER ${net.routes[r].long}` : net.routes[r].short).join(', ')}`} />
      <TheoNotice net={net} live />
    </div>
  )
}

export function RouteView({ net, id, now, fav, toggleFav, onBack, onPlace, fromPlace, fromDir, onTrip, onCarte }: {
  net: Network; id: number; now: Now; fav: Favorites; toggleFav: (k: 'routes', key: string) => void; onBack: () => void; onPlace: (i: number) => void
  /** Course affichée (son parcours est tracé seul sur la carte : une ligne a souvent plusieurs variantes). */
  onTrip?: (t: { trip: Trip; date: string } | null) => void
  /** Pôle d'où l'on vient : la grille horaire est donnée à cet arrêt. */
  fromPlace?: number
  /** Sens du départ choisi (depuis une fiche arrêt). */
  fromDir?: number
  /** piste B : réduit le panneau pour montrer le tracé de la ligne sur la carte */
  onCarte?: () => void
}) {
  const r = net.routes[id]
  const placeOf = (s: number) => net.stops[s].place
  // sens par défaut : celui qui dessert l'arrêt d'origine (hors terminus)
  const servesFrom = (d: number) => fromPlace != null && !!referenceTrip(net, id, d)?.stops.slice(0, -1).some(s => placeOf(s) === fromPlace)
  const [dir, setDir] = useState(fromDir != null && referenceTrip(net, id, fromDir) ? fromDir : servesFrom(0) || !servesFrom(1) ? 0 : 1)
  const [date, setDate] = useState(now.date)
  const ref = referenceTrip(net, id, dir)
  const stopChoices = useMemo(() => {
    const seen = new Set<number>()
    return (ref?.stops.slice(0, -1) ?? []).map(placeOf).filter(pl => (seen.has(pl) ? false : (seen.add(pl), true)))
  }, [net, id, dir])
  const [atPlace, setAtPlace] = useState<number | null>(null)
  const at = atPlace != null && stopChoices.includes(atPlace) ? atPlace : fromPlace != null && stopChoices.includes(fromPlace) ? fromPlace : stopChoices[0]
  const dirs = useMemo(() => tripsOfRoute(net, id, date), [net, id, date])
  const hasDir1 = !!referenceTrip(net, id, 1)
  // horaires à l'arrêt choisi (courses qui le desservent, hors terminus)
  const rows = useMemo(() => dirs[dir]
    .map(t => { const k = t.stops.slice(0, -1).findIndex(s => placeOf(s) === at); return k < 0 ? null : { t, k, time: t.dep[k] } })
    .filter((x): x is { t: typeof dirs[0][0]; k: number; time: number } => !!x)
    .sort((a, b) => a.time - b.time), [dirs, dir, at])
  const nextIdx = date === now.date ? Math.max(0, rows.findIndex(x => x.time >= now.sec)) : 0
  const [sel, setSel] = useState<number | null>(null)
  const row = rows[sel ?? nextIdx]
  const trip = row?.t ?? ref
  useEffect(() => { onTrip?.(trip ? { trip, date } : null) }, [trip, date])
  useEffect(() => () => onTrip?.(null), [])
  const key = routeKey(r)
  const isFav = fav.routes.includes(key)
  const booking = r.kind === 'tad' ? net.booking['tad'] : null
  const dirLabel = (d: number) => { const t = referenceTrip(net, id, d); return t ? `vers ${t.headsign}` : '' }
  const msgs = useMessages().filter(m => m.lignes.includes(r.short))
  const scheme = useMemo(() => lineScheme(net, id), [net, id])
  // jour au-delà des horaires publiés : on ne sait pas si la ligne passe, on ne dit donc pas « pas de passage »
  const nonPublies = horairesNonPublies(net, [id], date, 0)
  // arrêt, jour et heure de passage (grille horaire)
  const horaires = <>
      <label class="field">
        <span>À l'arrêt</span>
        <select value={at} onChange={e => { setAtPlace(+(e.target as HTMLSelectElement).value); setSel(null) }}>
          {stopChoices.map(pl => <option key={pl} value={pl}>{net.places[pl].name}</option>)}
        </select>
      </label>
      <div class="date-row">
        <Icon name="calendar" size={16} />
        {[0, 1, 2].map(k => {
          const dd = addDays(now.date, k)
          return <button key={k} class={`chip${dd === date ? ' on' : ''}`} onClick={() => { setDate(dd); setSel(null) }}>{k === 0 ? "Aujourd'hui" : k === 1 ? 'Demain' : fmtDay(dd, now.date)}</button>
        })}
      </div>
      <h3 class="section-title">Passages à {net.places[at]?.name ?? '—'} ({rows.length})</h3>
      {rows.length === 0 && (nonPublies ? <p class="small muted">{nonPublies}</p> : <Empty icon="calendar" title="Pas de passage à cet arrêt ce jour-là" />)}
      <div class="time-chips">
        {rows.map((x, k) => (
          <button key={x.t.i} class={`chip time${(sel ?? nextIdx) === k ? ' on' : ''}${date === now.date && x.time < now.sec ? ' past' : ''}`} onClick={() => setSel(k)}>
            {fmtHM(x.time)}
          </button>
        ))}
      </div>
  </>
  const [toutesHeures, setToutesHeures] = useState(false)
  const [toutArrets, setToutArrets] = useState(false)
  useEffect(() => setToutArrets(false), [dir, at])

  if (INTERFACE_B) {
    const n = trip?.stops.length ?? 0
    const k0 = row?.k ?? 0
    const debut = toutArrets ? 0 : Math.max(0, k0 - 2), fin = toutArrets ? n : Math.min(n, k0 + 4)
    const nbArrets = ref ? new Set(ref.stops.map(placeOf)).size : 0
    const terminus = trip && n ? net.places[placeOf(trip.stops[n - 1])].name : ''
    return (
      <div class="sheet-body">
        <Header title={`Ligne ${r.short}`} onBack={onBack} icon={r.kind === 'train' ? 'train' : 'bus'} couleur={{ fond: r.color, texte: r.text }}
          sub={`${r.long}${nbArrets ? ` · ${nbArrets} arrêts` : ''}`}
          right={<button class={`icon-btn${isFav ? ' active' : ''}`} onClick={() => toggleFav('routes', key)} aria-pressed={isFav} aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Icon name="star" filled={isFav} /></button>} />
        <MairieMessages messages={msgs} />
        {booking && (
          <div class="callout tad">
            <strong>Transport à la demande</strong>
            <p>Réservation la veille avant {booking.deadline_day_before.replace(':', ' h ')} · confirmation {booking.confirm_window} · {booking.fare}.</p>
            <a class="btn" href={`tel:${booking.phone.replace(/\s/g, '')}`}><Icon name="phone" size={16} /> {booking.phone}</a>
          </div>
        )}
        {r.kind === 'scolaire' && <p class="notice warn">Ligne scolaire : elle circule les jours d'école. L'accès des voyageurs non scolaires dépend du règlement du réseau{net.tenant.links.website ? <> (<a href={net.tenant.links.website} target="_blank" rel="noopener">site officiel<span class="sr-only"> (nouvel onglet)</span></a>)</> : ''}.</p>}
        <div class="sens" role="group" aria-label="Sens">
          <button aria-pressed={dir === 0} class={dir === 0 ? 'on' : ''} onClick={() => { setDir(0); setSel(null); setAtPlace(null) }}>{dirLabel(0) || 'Sens 1'}</button>
          {hasDir1 && <button aria-pressed={dir === 1} class={dir === 1 ? 'on' : ''} onClick={() => { setDir(1); setSel(null); setAtPlace(null) }}>{dirLabel(1)}</button>}
        </div>
        {row
          ? <p class="ligne-depart">Départ de <strong>{net.places[at]?.name}</strong> à {fmtHM(row.time)}{date !== now.date ? ` (${fmtDay(date, now.date)})` : ''} · horaires théoriques</p>
          : nonPublies ? <Empty icon="clock" title="Horaires pas encore publiés">{nonPublies}</Empty>
          : <Empty icon="calendar" title={`Pas de passage à ${net.places[at]?.name ?? 'cet arrêt'} ce jour-là`} />}
        {trip && row && <>
          {debut > 0 && <button class="link ligne-plus" onClick={() => setToutArrets(true)}>{debut} arrêt{debut > 1 ? 's' : ''} avant, depuis {net.places[placeOf(trip.stops[0])].name}</button>}
          <ol class={`timeline ligne-fil${debut > 0 ? ' suite-avant' : ''}${fin < n ? ' suite-apres' : ''}`} style={{ '--route': r.color } as any}>
            {trip.stops.slice(debut, fin).map((st, j) => {
              const k = debut + j
              return (
                <li key={k} class={k === row.k ? 'here' : k < row.k ? 'before' : ''} aria-current={k === row.k ? 'location' : undefined}>
                  <span class="tl-time">{fmtHM(trip.dep[k])}</span>
                  <span class="tl-dot" />
                  <button class="link tl-name" onClick={() => onPlace(placeOf(st))}>{net.places[placeOf(st)].name}</button>
                  {k === row.k && <span class="votre-arret">{at === fromPlace ? 'votre arrêt' : 'arrêt choisi'}</span>}
                </li>
              )
            })}
          </ol>
          {fin < n && <button class="link ligne-plus" onClick={() => setToutArrets(true)}>… {n - fin} arrêt{n - fin > 1 ? 's' : ''} jusqu'à {terminus}, {fmtHM(trip.arr[n - 1])}</button>}
          {toutArrets && (debut > 0 || fin < n || k0 > 2 || n - k0 > 4) && <button class="link ligne-plus" onClick={() => setToutArrets(false)}>Réduire le parcours</button>}
        </>}
        <div class="actions fiche-actions">
          <button class="btn" aria-expanded={toutesHeures} aria-controls="ligne-horaires" onClick={() => setToutesHeures(v => !v)}>Tous les départs du jour</button>
          {onCarte && <button class="btn" onClick={onCarte}>Tracé sur la carte</button>}
        </div>
        <div id="ligne-horaires" class="ligne-horaires" hidden={!toutesHeures}>{horaires}</div>
        {schemeWorthShowing(scheme) && <LineSchemeView net={net} s={scheme} color={r.color} onPlace={onPlace} />}
        <ReportLink subject={`Signalement — ligne ${r.short}`}
          context={`Ligne : ${r.short} — ${r.long}\nSens : ${dirLabel(dir)}\nArrêt consulté : ${net.places[at]?.name ?? '—'}\nDate : ${date}`} />
        <TheoNotice net={net} />
      </div>
    )
  }

  return (
    <div class="sheet-body">
      <Header title={<span class="route-title"><Pill route={r} /> {r.long}</span>} onBack={onBack}
        sub={`${KIND_LABEL[r.kind]} · ${r.agency}`}
        right={<button class={`icon-btn${isFav ? ' active' : ''}`} onClick={() => toggleFav('routes', key)} aria-pressed={isFav} aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Icon name="star" filled={isFav} /></button>} />
      <MairieMessages messages={msgs} />
      {booking && (
        <div class="callout tad">
          <strong>Transport à la demande</strong>
          <p>Réservation la veille avant {booking.deadline_day_before.replace(':', ' h ')} · confirmation {booking.confirm_window} · {booking.fare}.</p>
          <a class="btn" href={`tel:${booking.phone.replace(/\s/g, '')}`}><Icon name="phone" size={16} /> {booking.phone}</a>
        </div>
      )}
      {r.kind === 'scolaire' && <p class="notice warn">Ligne scolaire : elle circule les jours d'école. L'accès des voyageurs non scolaires dépend du règlement du réseau{net.tenant.links.website ? <> (<a href={net.tenant.links.website} target="_blank" rel="noopener">site officiel<span class="sr-only"> (nouvel onglet)</span></a>)</> : ''}.</p>}
      <div class="segmented" role="group" aria-label="Sens">
        <button aria-pressed={dir === 0} class={dir === 0 ? 'on' : ''} onClick={() => { setDir(0); setSel(null); setAtPlace(null) }}>{dirLabel(0) || 'Sens 1'}</button>
        {hasDir1 && <button aria-pressed={dir === 1} class={dir === 1 ? 'on' : ''} onClick={() => { setDir(1); setSel(null); setAtPlace(null) }}>{dirLabel(1)}</button>}
      </div>
      {schemeWorthShowing(scheme) && <LineSchemeView net={net} s={scheme} color={r.color} onPlace={onPlace} />}
      {horaires}
      {trip && (
        <>
          <h3 class="section-title">Parcours {row ? `· passage à ${fmtHM(row.time)}` : ''}</h3>
          <ol class="timeline" style={{ '--route': r.color } as any}>
            {trip.stops.map((s, k) => (
              <li key={k} class={row && k === row.k ? 'here' : row && k < row.k ? 'before' : ''}>
                <span class="tl-time">{rows.length ? fmtHM(trip.dep[k]) : ''}</span>
                <span class="tl-dot" />
                <button class="link tl-name" onClick={() => onPlace(placeOf(s))}>{net.places[placeOf(s)].name}</button>
              </li>
            ))}
          </ol>
        </>
      )}
      <ReportLink subject={`Signalement — ligne ${r.short}`}
        context={`Ligne : ${r.short} — ${r.long}\nSens : ${dirLabel(dir)}\nArrêt consulté : ${net.places[at]?.name ?? '—'}\nDate : ${date}`} />
      <TheoNotice net={net} />
    </div>
  )
}

/** Schéma de la ligne : tronc commun, tronçons propres à l'aller ou au retour, variantes. */
function LineSchemeView({ net, s, color, onPlace }: { net: Network; s: Scheme; color: string; onPlace: (i: number) => void }) {
  const name = (p: number) => net.places[p].name
  const splits = s.blocks.filter(b => b.kind === 'split').length
  const down = `vers ${name(s.ends[1])}`, up = `vers ${name(s.ends[0])}`
  const stops = (list: number[]) => (
    <ol class="sch-stops">
      {list.length ? list.map(p => <li key={p}><span class="sch-dot" /><button class="link" onClick={() => onPlace(p)}>{name(p)}</button></li>)
        : <li class="sch-direct"><span class="sch-dot" />sans arrêt</li>}
    </ol>
  )
  const sub = [splits ? `${splits} tronçon${splits > 1 ? 's' : ''} différent${splits > 1 ? 's' : ''} à l'aller et au retour` : '',
    s.variants.length ? `${s.variants.length} variante${s.variants.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')
  return (
    <details class="options scheme" style={{ '--route': color } as any}>
      <summary><Icon name="route" size={16} /> Schéma de la ligne <small>{sub}</small></summary>
      {splits > 0 && <p class="sch-legend">Lecture de haut en bas : <strong>↓ {down}</strong>. Le retour <strong>↑ {up}</strong> se lit de bas en haut.</p>}
      <div class="sch">
        {s.blocks.map((b, k) => b.kind === 'common'
          ? <div key={k} class="sch-common">{splits > 0 && <span class="sch-tag">les deux sens</span>}{stops(b.places)}</div>
          : <div key={k} class="sch-split">
              <div class="sch-col"><span class="sch-tag">↓ {down}</span>{stops(b.aller)}</div>
              <div class="sch-col"><span class="sch-tag">↑ {up}</span>{stops(b.retour)}</div>
            </div>)}
      </div>
      {s.variants.length > 0 && (
        <>
          <h3 class="sch-h">Variantes</h3>
          <ul class="sch-var">
            {s.variants.map((v, k) => <li key={k}><span class="sch-tag">{v.dir < 0 ? 'les deux sens' : v.dir === 0 ? `↓ ${down}` : `↑ ${up}`}</span> {cap(variantText(v, name))} <small>({shareLabel(v.share)})</small></li>)}
          </ul>
        </>
      )}
    </details>
  )
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

function variantText(v: Variant, name: (p: number) => string): string {
  const list = (ps: number[]) => ps.map(name).join(', ')
  if (v.kind === 'partiel') return v.dir < 0 ? `entre ${name(v.from)} et ${name(v.to)} seulement` : `de ${name(v.from)} à ${name(v.to)} seulement`
  if (v.kind === 'prolongement') {
    if (v.to < 0) return `prolongée jusqu'à ${name(v.via[v.via.length - 1])}${v.via.length > 1 ? ` par ${list(v.via.slice(0, -1))}` : ''}`
    return `part de ${name(v.via[0])}${v.via.length > 1 ? ` par ${list(v.via.slice(1))}` : ''}`
  }
  return `passe par ${list(v.via)}, entre ${name(v.from)} et ${name(v.to)}`
}
