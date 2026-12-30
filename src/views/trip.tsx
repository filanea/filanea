// Onglet Itinéraire : saisie, résultats, détail, réservation TAD (renvoi vers le canal officiel).
import { BRAND } from '../brand'
import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Fares, Kind, Network, fmtHM, fmtDuration, fmtDay, addDays, fmtEur } from '../net'
import { Journey, Leg, PlanResult, Point, plan, planArriveBy, tadBookable, walkFirst } from '../router'
import { Suggestion, searchAddress, searchLocal, searchPois } from '../search'
import { Empty, Header, Icon, Pill, TheoNotice } from '../ui'
import { RtLabel, RtNote, TrainAlerts, TrainRowView, connectingTrains } from '../trains'
import { type TrainAlert, type TrainStatus, trainAlertsFor, trainStatus, useAlertsState, useTrainRealtime } from '../realtime'
import { refineWalks } from '../geometry'
import { LOCATION_META, type SavedLocation } from '../store'
import { PoiBadge } from '../poiIcons'
import { distance, sourcesFinies, stationLabel, usePois } from '../net'

type Now = { date: string; sec: number }

export interface TripState {
  from: Point | null // null = ma position
  to: Point | null
  when: { date: string; sec: number } | null // null = maintenant
  /** 'depart' : partir à `when` ; 'arrive' : arriver avant `when`. */
  mode: 'depart' | 'arrive'
  scolaire: boolean
  tad: boolean
  train: boolean
  result: PlanResult | null
  searchedAt: { date: string; sec: number } | null
  selected: number | null
  booking: number | null
  focusTo: number // incrémenté pour donner le focus au champ destination
}

export const initialTrip: TripState = { from: null, to: null, when: null, scolaire: false, tad: true, train: true, result: null, searchedAt: null, selected: null, booking: null, focusTo: 0, mode: 'depart' }

/** Lieu enregistré → point d'itinéraire. */
export const locationPoint = (l: SavedLocation): Point => ({ lat: l.lat, lon: l.lon, label: l.name })

export function PlaceInput({ net, label, value, placeholder, onPick, near, autoFocusKey, allowMyPos, saved = [] }: {
  net: Network; label: string; value: Point | null; placeholder: string; onPick: (p: Point | null) => void
  near: { lat: number; lon: number }; autoFocusKey?: number; allowMyPos?: boolean
  /** Lieux enregistrés, proposés en premier. */
  saved?: SavedLocation[]
}) {
  const [q, setQ] = useState(value?.label ?? '')
  const [open, setOpen] = useState(false)
  const [sugg, setSugg] = useState<Suggestion[]>([])
  const [active, setActive] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  // choix fait au clavier (Entrée) : le focus reste dans le champ ; au doigt ou à la souris, le champ le rend pour fermer le clavier
  const parClavier = useRef(false)
  const rendre = () => { if (!parClavier.current) input.current?.blur() }
  const pois = usePois()
  useEffect(() => setQ(value?.label ?? ''), [value?.label])
  useEffect(() => { if (autoFocusKey) input.current?.focus() }, [autoFocusKey])
  useEffect(() => {
    if (!open) return
    // arrêts et gares d'abord, puis lieux utiles (mairie, école…), puis adresses
    const local = [...searchLocal(net, q, near, 40).filter(s => s.kind === 'place' || s.kind === 'station').slice(0, 3), ...searchPois(pois, q, near)]
    setSugg(local)
    // une requête par champ, annulée si l'usager continue de taper ; une annulation ne vide pas la liste
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      const addr = await searchAddress(q, near, ctrl.signal, net)
      if (addr && !ctrl.signal.aborted) setSugg([...local, ...addr.slice(0, 4)])
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [q, open, pois])
  const close = () => { setOpen(false); setActive(-1) }
  const pick = (s: Suggestion) => {
    onPick({ lat: s.lat!, lon: s.lon!, label: s.kind === 'address' ? `${s.label}, ${s.detail}` : s.kind === 'poi' ? poiLabel(s) : s.label })
    close()
    rendre()
  }
  // toutes les options de la liste, dans l'ordre affiché : la navigation au clavier les parcourt
  const options: { key: string; select: () => void; body: ComponentChildren }[] = []
  if (open) {
    if (allowMyPos) options.push({ key: 'me', select: () => { onPick(null); setQ(''); close() }, body: <><Icon name="locate" size={16} /> Ma position</> })
    for (const l of saved.filter(l => !q || q === value?.label || normalizeQ(`${l.name} ${l.label}`).includes(normalizeQ(q)))) {
      options.push({ key: `s${l.id}`, select: () => { onPick(locationPoint(l)); close(); rendre() },
        body: <><Icon name={LOCATION_META[l.kind].icon} size={16} /><span><strong>{l.name}</strong><small>{l.label}</small></span></> })
    }
    sugg.forEach((s, k) => options.push({ key: `g${k}`, select: () => pick(s), body: <>
      {s.kind === 'poi'
        ? <PoiBadge cat={s.cat ?? ''} color={s.color} size={20} />
        : <Icon name={s.kind === 'address' ? 'map' : s.kind === 'station' || s.rail ? 'train' : 'bus'} size={16} />}
      <span><strong>{s.label}</strong><small>{s.kind === 'address' ? `Adresse · ${s.detail}` : s.detail}</small></span>
    </> }))
  }
  // nouvelle liste (frappe, adresses arrivées) : plus d'option active
  useEffect(() => setActive(-1), [q, sugg])
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => { if (active >= 0) listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' }) }, [active])
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) { setOpen(true); return }
      if (!options.length) return
      const d = e.key === 'ArrowDown' ? 1 : -1
      setActive(a => (a < 0 ? (d > 0 ? 0 : options.length - 1) : (a + d + options.length) % options.length))
    } else if (e.key === 'Enter' && open && options.length) {
      e.preventDefault()
      parClavier.current = true
      options[active >= 0 ? active : 0].select()
      parClavier.current = false
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      close()
    }
  }
  const id = `in-${label}`
  const listId = `${id}-list`
  return (
    <div class="place-input">
      <label for={id}>{label}</label>
      <input id={id} ref={input} value={q} placeholder={placeholder} autocomplete="off" role="combobox" aria-expanded={open}
        aria-autocomplete="list" aria-controls={listId} aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        onInput={e => { setQ((e.target as HTMLInputElement).value); setOpen(true) }} onKeyDown={onKey}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => { if (document.activeElement !== input.current) close() }, 200)} />
      {open && (
        <ul class="suggest" role="listbox" id={listId} ref={listRef} aria-label={`Suggestions pour ${label.toLowerCase()}`}>
          {options.map((o, k) => (
            <li key={o.key} id={`${listId}-${k}`} role="option" aria-selected={k === active} class={k === active ? 'active' : undefined}
              onMouseDown={e => e.preventDefault()} onMouseEnter={() => setActive(k)} onClick={o.select}>{o.body}</li>
          ))}
          {q.length >= 3 && sugg.length === 0 && <li class="muted small pad" role="presentation">Aucun résultat</li>}
        </ul>
      )}
    </div>
  )
}

/** « Mairie de Bourg » reste tel quel ; « École des Tilleuls » devient « École des Tilleuls, Bourg ». */
const poiLabel = (s: Suggestion) => {
  const commune = s.detail.split(' · ').pop() ?? ''
  return commune && !s.label.toLowerCase().includes(commune.toLowerCase()) ? `${s.label}, ${commune}` : s.label
}

const normalizeQ = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

export function TripView({ net, now, pos, state, setState, fares, saved = [], onManageLocations }: {
  net: Network; now: Now; pos: { lat: number; lon: number; simulated: boolean; at?: string }; fares: Fares | null
  saved?: SavedLocation[]; onManageLocations?: () => void
  state: TripState; setState: (u: (s: TripState) => TripState) => void
}) {
  const [busy, setBusy] = useState(false)
  // position non partagée : le champ montre le point de départ lui-même (la mairie), plus court et plus juste que « Ma position (simulée…) »
  const myPos: Point = { lat: pos.lat, lon: pos.lon, label: pos.simulated ? pos.at ?? 'Pôle principal du réseau' : 'Ma position' }

  const run = (s: TripState) => {
    if (!s.to) return
    setBusy(true)
    setTimeout(() => {
      const at = s.when ?? now
      const o = { includeScolaire: s.scolaire, includeTad: s.tad, includeTrain: s.train, now }
      const result = s.mode === 'arrive' && s.when
        ? planArriveBy(net, s.from ?? myPos, s.to!, at.date, at.sec, o)
        : plan(net, s.from ?? myPos, s.to!, at.date, at.sec, o)
      setState(st => ({ ...st, result, searchedAt: at, selected: null, booking: null }))
      setBusy(false)
      // marche recalculée sur les rues (asynchrone) : on remplace le résultat s'il est toujours affiché
      const all = [...result.journeys, ...(result.directWalk ? [result.directWalk] : [])]
      refineWalks(all).then(refined => {
        const journeys = refined.slice(0, result.journeys.length)
        const directWalk = result.directWalk ? refined[refined.length - 1] : undefined
        setState(st => st.result === result ? { ...st, result: { ...result, journeys, directWalk, routedWalk: true } } : st)
      })
    }, 10)
  }
  // relance automatique quand les paramètres changent
  useEffect(() => { if (state.to) run(state) }, [state.from?.lat, state.from?.lon, state.to?.lat, state.to?.lon, state.when?.date, state.when?.sec, state.scolaire, state.tad, state.train, state.mode])

  if (state.booking != null && state.result) {
    return <TadBooking net={net} now={now} journey={state.result.journeys[state.booking]} date={state.searchedAt!.date}
      onBack={() => setState(s => ({ ...s, booking: null }))} />
  }
  if (state.selected != null && state.result) {
    const j = state.selected === -1 ? state.result.directWalk! : state.result.journeys[state.selected]
    return <JourneyDetail net={net} now={now} journey={j} date={state.searchedAt!.date} fares={fares}
      onBack={() => setState(s => ({ ...s, selected: null }))} onBook={() => setState(s => ({ ...s, booking: s.selected }))} />
  }

  const whenValue = state.when ? `${state.when.date}T${fmtHM(state.when.sec)}` : ''
  // options proposées selon ce que le réseau contient vraiment
  const a = (k: Kind) => net.routes.some(r => r.kind === k)
  const aTad = a('tad'), aTrain = a('train'), aScolaire = a('scolaire')
  return (
    <div class="sheet-body">
      <h2 class="sr-only">Itinéraire</h2>
      <div class="trip-form">
        <PlaceInput net={net} label="Départ" value={state.from ?? { ...myPos }} placeholder="Ma position" near={pos} allowMyPos saved={saved}
          onPick={p => setState(s => ({ ...s, from: p }))} />
        <button class="icon-btn swap" aria-label="Inverser départ et arrivée"
          onClick={() => setState(s => ({ ...s, from: s.to, to: s.from ?? myPos }))}><Icon name="swap" /></button>
        <PlaceInput net={net} label="Arrivée" value={state.to} placeholder="Adresse, arrêt, lieu…" near={pos} autoFocusKey={state.focusTo} saved={saved}
          onPick={p => setState(s => ({ ...s, to: p }))} />
        <div class="loc-shortcuts" role="group" aria-label="Aller vers un lieu enregistré">
          {saved.map(l => (
            <button key={l.id} class={`chip loc${state.to?.lat === l.lat && state.to?.lon === l.lon ? ' on' : ''}`} onClick={() => setState(s => ({ ...s, to: locationPoint(l) }))}>
              <Icon name={LOCATION_META[l.kind].icon} size={16} /> {l.name}
            </button>
          ))}
          {onManageLocations && saved.length < 3 && (
            <button class="chip loc add" onClick={onManageLocations}><Icon name="plus" size={16} /> {saved.length ? 'Ajouter un lieu' : 'Enregistrer domicile, travail…'}</button>
          )}
        </div>
        <div class="when-row">
          <select aria-label="Moment du trajet" value={!state.when ? 'now' : state.mode === 'arrive' ? 'arrive' : 'at'}
            onChange={e => {
              const v = (e.target as HTMLSelectElement).value
              const soon = { date: now.date, sec: now.sec - (now.sec % 300) + (v === 'arrive' ? 3600 : 300) }
              setState(s => ({ ...s, mode: v === 'arrive' ? 'arrive' : 'depart', when: v === 'now' ? null : (s.when ?? soon) }))
            }}>
            <option value="now">Partir maintenant</option>
            <option value="at">Partir à…</option>
            <option value="arrive">Arriver avant…</option>
          </select>
          {state.when && (
            <input type="datetime-local" aria-label="Date et heure de départ" value={whenValue}
              onChange={e => {
                const v = (e.target as HTMLInputElement).value
                if (!v) return
                const [d, t] = v.split('T'); const [h, m] = t.split(':').map(Number)
                setState(s => ({ ...s, when: { date: d, sec: h * 3600 + m * 60 } }))
              }} />
          )}
        </div>
        {(aTad || aTrain || aScolaire) && <details class="options">
          <summary>Options <small>({[state.tad && aTad && 'TAD', state.train && aTrain && 'trains', state.scolaire && aScolaire && 'scolaires'].filter(Boolean).join(', ') || 'aucune'})</small></summary>
        <div class="toggles">
          {aTad && <label class="toggle"><input type="checkbox" checked={state.tad} onChange={e => setState(s => ({ ...s, tad: (e.target as HTMLInputElement).checked }))} /> Transport à la demande</label>}
          {aTrain && <label class="toggle"><input type="checkbox" checked={state.train} onChange={e => setState(s => ({ ...s, train: (e.target as HTMLInputElement).checked }))} /> Trains</label>}
          {aScolaire && <label class="toggle"><input type="checkbox" checked={state.scolaire} onChange={e => setState(s => ({ ...s, scolaire: (e.target as HTMLInputElement).checked }))} /> Lignes scolaires <small>(jours d'école)</small></label>}
        </div>
        </details>}
      </div>

      {!state.to && <Empty icon="route" title="Où voulez-vous aller ?">Saisissez une adresse, un arrêt ou un lieu. Le calcul combine {[...new Set(net.routes.map(r => KIND_PHRASE[r.kind]))].join(', ').replace(/, ([^,]*)$/, ' et $1')}.</Empty>}
      {busy && <p class="muted pad">Calcul en cours…</p>}
      {state.result && !busy && <Results net={net} now={now} res={state.result} at={state.searchedAt!} fares={fares} onOpen={k => setState(s => ({ ...s, selected: k }))} />}
    </div>
  )
}

function legIcons(net: Network, j: Journey) {
  return j.legs.map((l, k) => l.type === 'walk'
    ? (l.meters > 60 ? <span key={k} class="leg-walk" role="img" aria-label={`${Math.max(1, Math.round((l.arr - l.dep) / 60))} minute${Math.round((l.arr - l.dep) / 60) > 1 ? 's' : ''} à pied`}><Icon name="walk" size={16} />{Math.max(1, Math.round((l.arr - l.dep) / 60))} min</span> : null)
    : <Pill key={k} route={net.routes[l.trip.route]} small />)
}


const KIND_PHRASE: Record<Kind, string> = { urbain: 'bus urbains', tad: 'transport à la demande', scolaire: 'lignes scolaires', region: 'cars Région', train: 'trains' }
function Results({ net, now, res, at, fares, onOpen }: { net: Network; now: Now; res: PlanResult; at: { date: string; sec: number }; fares: Fares | null; onOpen: (k: number) => void }) {
  const isToday = at.date === now.date
  const finies = sourcesFinies(net, at.date)
  // l'avis passe devant quand il explique un manque le jour demandé ; sinon les trajets d'abord, l'avis ensuite
  const avisFin = finies && <p class="notice warn">{finies.texte}</p>
  const avisDabord = finies?.passees || !res.journeys.length
  // la marche passe en tête seulement si elle est courte ou nettement plus rapide ; sinon après les transports
  const aPiedDabord = walkFirst(res.directWalk, res.journeys)
  const carteAPied = res.directWalk && (
    <li>
      <button class="card journey" onClick={() => onOpen(-1)}>
        <span class="j-top"><span class="j-times"><Icon name="walk" size={18} /> À pied</span><span class="j-dur">{fmtDuration(res.directWalk.arr - res.directWalk.dep)}</span></span>
        <span class="j-meta muted">{res.directWalk.walkMeters < 1000 ? `${Math.round(res.directWalk.walkMeters / 10) * 10} m` : `${(res.directWalk.walkMeters / 1000).toFixed(1).replace('.', ',')} km`}</span>
      </button>
    </li>
  )
  // sur téléphone, le formulaire remplit le panneau : un résultat tout neuf est amené à l'écran, sauf pendant une saisie
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = ref.current, actif = document.activeElement
    if (!el || (actif instanceof HTMLElement && actif.closest('.trip-form') && /^(INPUT|SELECT|TEXTAREA)$/.test(actif.tagName))) return
    if (el.getBoundingClientRect().top > innerHeight * 0.7)
      el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [res])
  return (
    <section ref={ref} class="trip-results" aria-label="Résultats">
      {res.notes.map((n, k) => <p key={k} class="notice">{n}</p>)}
      {avisDabord && avisFin}
      {res.journeys.length === 0 && !res.directWalk && (
        <Empty icon="clock" title="Aucun trajet trouvé dans les 48 h">
          {net.routes.some(r => r.kind === 'tad') && !finies?.kinds.has('tad') ? "Essayez d'activer le transport à la demande. " : 'Essayez un autre horaire. '}
          {net.tenant.links.phone && <>Vous pouvez aussi contacter l'agence au {net.tenant.links.phone}.</>}
        </Empty>
      )}
      <p class="sr-only" role="status" aria-live="polite">
        {res.journeys.length ? `${res.journeys.length} itinéraire${res.journeys.length > 1 ? 's' : ''} trouvé${res.journeys.length > 1 ? 's' : ''}` : res.directWalk ? 'Trajet à pied proposé' : 'Aucun itinéraire trouvé'}
      </p>
      <ul class="results">
        {aPiedDabord && carteAPied}
        {res.journeys.map((j, k) => {
          const inMin = Math.round((j.dep - now.sec) / 60)
          const day = Math.floor(j.dep / 86400)
          return (
            <li key={j.key}>
              <button class="card journey" onClick={() => onOpen(k)}>
                <span class="j-top">
                  <span class="j-times">{fmtHM(j.dep)} → {fmtHM(j.arr)}</span>
                  <span class="j-dur">{fmtDuration(j.arr - j.dep)}</span>
                </span>
                <span class="j-legs">{legIcons(net, j)}</span>
                <span class="j-meta">
                  {day > 0 && <span class="badge">{fmtDay(addDays(at.date, day), now.date)}</span>}
                  {isToday && day === 0 && inMin >= 0 && inMin <= 60 && <span class="leave">{inMin <= 1 ? 'Partez maintenant' : `Partez dans ${inMin} min`}</span>}
                  <span class="muted">{j.transfers ? `${j.transfers} corresp.` : 'Direct'} · {j.walkMeters < 1000 ? `${Math.max(10, Math.round(j.walkMeters / 10) * 10)} m` : `${(j.walkMeters / 1000).toFixed(1).replace('.', ',')} km`} à pied</span>
                  {j.hasBooking && <span class="badge-tad">Réservation requise</span>}
                  <JourneyTrainBadges net={net} j={j} date={at.date} />
                  {(() => { const p = fareEstimate(net, fares, j); return p && !p.region ? <span class="muted">· {p.text.split('= ')[1]}</span> : null })()}
                </span>
              </button>
            </li>
          )
        })}
        {res.directWalk && !aPiedDabord && carteAPied}
      </ul>
      {!avisDabord && avisFin}
      <TheoNotice net={net} />
    </section>
  )
}

type Ride = Extract<Leg, { type: 'ride' }>

/** Numéro d'un train (les flux SNCF le donnent à la place de la direction), sinon null. */
function trainNumber(net: Network, l: Ride): string | null {
  return net.routes[l.trip.route].kind === 'train' && /^\d{3,6}$/.test(l.trip.code ?? '') ? l.trip.code! : null
}

function legLabel(net: Network, l: Leg) {
  if (l.type === 'walk') return `Marcher ${l.meters} m jusqu'à ${l.to.label}`
  const r = net.routes[l.trip.route]
  const num = trainNumber(net, l)
  if (num) return `${r.short} n° ${num} direction ${l.trip.headsign}`
  return `${r.short} direction ${l.trip.headsign}`
}

/** Codes UIC de la gare la plus proche d'un arrêt de l'étape (pour retrouver le passage dans le temps réel SNCF). */
function stopUics(net: Network, l: Ride, pos: number): string[] {
  const gares = net.places[net.stops[l.trip.stops[pos]].place].stations
  const proche = gares.length ? gares.reduce((a, b) => (b[1] < a[1] ? b : a)) : null
  return proche ? [net.stations[proche[0]].uic] : []
}

/** Heure en secondes Unix d'un horaire compté depuis minuit (heure locale) du jour de recherche. */
const unix = (date: string, sec: number) => new Date(`${date}T00:00:00`).getTime() / 1000 + sec

/** Précise que les étapes en train, elles, suivent le temps réel SNCF (la note générale parle du réseau local). */
function TrainsRtNote({ trains }: { trains: Map<number, TrainInfo> }) {
  const rt = useTrainRealtime(trains.size > 0)
  if (![...trains.values()].some(i => i.dep || i.arr) || !rt.feedTime) return null
  const t = new Date(rt.feedTime * 1000)
  return <p class="small muted">Trains : retards et suppressions annoncés par la SNCF, mis à jour à {fmtHM(t.getHours() * 3600 + t.getMinutes() * 60)}.</p>
}

interface TrainInfo { msgs: TrainAlert[]; dep: TrainStatus | null; arr: TrainStatus | null }

/**
 * Temps réel et messages SNCF des trains d'un itinéraire, par étape. Les deux flux ne sont chargés que si
 * l'itinéraire prend un train ; sans nouvelles du flux, l'horaire reste théorique.
 */
function useJourneyTrains(net: Network, j: Journey, date: string): Map<number, TrainInfo> {
  const trains = j.legs.flatMap((l, k) => l.type === 'ride' && trainNumber(net, l) ? [{ k, l, num: trainNumber(net, l)! }] : [])
  const alerts = useAlertsState(trains.length > 0)
  const rt = useTrainRealtime(trains.length > 0)
  return new Map(trains.map(({ k, l, num }) => [k, {
    msgs: trainAlertsFor(alerts, num, date, l.dep),
    dep: trainStatus(rt, num, l.date, stopUics(net, l, l.fromPos), 'dep', unix(date, l.dep)),
    arr: trainStatus(rt, num, l.date, stopUics(net, l, l.toPos), 'arr', unix(date, l.arr)),
  }]))
}

/** Pastilles d'un résultat : train supprimé, arrêt non desservi, retard d'au moins 5 min, message SNCF. */
function JourneyTrainBadges({ net, j, date }: { net: Network; j: Journey; date: string }) {
  const infos = [...useJourneyTrains(net, j, date).values()]
  const st = infos.flatMap(i => [i.dep, i.arr])
  const retard = Math.max(0, ...st.map(s => (s?.kind === 'late' ? s.delay : 0)))
  return (
    <>
      {st.some(s => s?.kind === 'canceled') ? <span class="badge-bad">Train supprimé</span>
        : st.some(s => s?.kind === 'skipped') ? <span class="badge-bad">Arrêt non desservi</span>
        : retard >= 300 && <span class="badge-alert">Train +{Math.round(retard / 60)} min</span>}
      {infos.some(i => i.msgs.length) && <span class="badge-alert"><Icon name="alert" size={14} />Info SNCF</span>}
    </>
  )
}

/**
 * Tarif indicatif d'un itinéraire à partir de la grille relevée :
 * ticket unitaire (45 min, 1 correspondance) ou ticket TAD (1 h, valable aussi sur l'urbain).
 * Les cars Région ont leur propre tarification (non intégrée).
 */
export function fareEstimate(net: Network, fares: Fares | null, j: Journey): { text: string; region: boolean } | null {
  if (!fares) return null
  const rides = j.legs.filter(l => l.type === 'ride') as Extract<Leg, { type: 'ride' }>[]
  const kindOf = (r: Extract<Leg, { type: 'ride' }>) => net.routes[r.trip.route].kind
  const local = rides.filter(r => kindOf(r) !== 'region' && kindOf(r) !== 'train')
  const region = rides.some(r => kindOf(r) === 'region')
  // trains SNCF (pastille « TER ») et trains suisses (CFF : IR90, RE33…) : billets distincts
  const ter = rides.some(r => kindOf(r) === 'train' && net.routes[r.trip.route].short === 'TER')
  const cff = rides.some(r => kindOf(r) === 'train' && net.routes[r.trip.route].short !== 'TER')
  const extras = [region && 'car Région (tarif Région)', ter && 'billet TER (tarif SNCF)', cff && 'billet CFF (tarif suisse)'].filter(Boolean).join(' + ')
  if (!local.length) return extras ? { text: extras.charAt(0).toUpperCase() + extras.slice(1), region: true } : null
  const tad = local.some(r => r.booking)
  const fare = fares.fares.find(f => f.name === (tad ? 'Ticket TAD' : 'Ticket unitaire'))
  if (!fare) return null
  const validity = tad ? 3600 : 45 * 60
  let tickets = 0, start = -Infinity, used = 0
  for (const r of local) {
    if (r.dep - start > validity || used >= 2) { tickets++; start = r.dep; used = 0 }
    used++
  }
  const text = `${tickets} × ${fare.name.toLowerCase()} = ${fmtEur(tickets * fare.price_eur)}`
  return { text: extras ? `${text} + ${extras}` : text, region: !!extras }
}

export function JourneyDetail({ net, now, journey, date, fares, onBack, onBook }: { net: Network; now: Now; journey: Journey; date: string; fares: Fares | null; onBack: () => void; onBook: () => void }) {
  const price = fareEstimate(net, fares, journey)
  const bookingLeg = journey.legs.find(l => l.type === 'ride' && l.booking) as Extract<Leg, { type: 'ride' }> | undefined
  const tripDate = bookingLeg ? addDays(date, Math.floor(bookingLeg.dep / 86400)) : date
  const bookable = bookingLeg ? tadBookable(net, tripDate, now) : false
  const trains = useJourneyTrains(net, journey, date)
  return (
    <div class="sheet-body">
      <Header title={`${fmtHM(journey.dep)} → ${fmtHM(journey.arr)}`} onBack={onBack}
        sub={`${fmtDuration(journey.arr - journey.dep)} · ${journey.transfers ? journey.transfers + ' correspondance(s)' : 'direct'} · ${fmtDay(addDays(date, Math.floor(journey.dep / 86400)), now.date)}`} />
      {price && <p class="fare-line"><Icon name="ticket" size={16} /> <span>Tarif indicatif : <strong>{price.text}</strong> · ou carte bancaire à bord</span></p>}
      {journey.tightWalk && <p class="notice warn">Par les rues, la marche de correspondance est plus longue que prévu : la correspondance risque d'être manquée.</p>}
      {bookingLeg && (
        <div class="callout tad">
          <strong>Ce trajet comprend un transport à la demande</strong>
          <p>Il ne circule que s'il est réservé la veille avant 15 h. {bookable ? '' : 'Le délai est dépassé pour ce jour.'}</p>
          {bookable && <button class="btn primary" onClick={onBook}>Réserver ce trajet</button>}
        </div>
      )}
      <ol class="legs">
        {journey.legs.map((l, k) => {
          if (l.type === 'walk') {
            if (l.meters < 25 && k !== 0) return null
            return (
              <li key={k} class="leg walk">
                <span class="leg-time">{fmtHM(l.dep)}</span>
                <span class="leg-icon"><Icon name="walk" size={18} /></span>
                <div><strong>{k === 0 ? `Départ : ${l.from.label}` : 'À pied'}</strong>{l.meters >= 25 && <div class="muted small">{legLabel(net, l)} · {Math.max(1, Math.round((l.arr - l.dep) / 60))} min{l.geom || l.meters < 100 ? '' : ' · distance estimée à vol d\'oiseau'}</div>}</div>
              </li>
            )
          }
          const r = net.routes[l.trip.route]
          const stops = l.trip.stops.slice(l.fromPos, l.toPos + 1)
          return (
            <li key={k} class="leg ride" style={{ '--route': r.color } as any}>
              <span class="leg-time">{fmtHM(l.dep)}</span>
              <span class="leg-icon"><Pill route={r} small /></span>
              <div>
                <strong>{net.places[net.stops[stops[0]].place].name}</strong>
                <div class="muted small">{legLabel(net, l)} · {stops.length - 1} arrêt(s) · {fmtDuration(l.arr - l.dep)}{l.booking ? ' · sur réservation' : ''}</div>
                {trains.get(k)?.dep && <div><RtLabel st={trains.get(k)!.dep!} abs={l.dep} /></div>}
                {!!trains.get(k)?.msgs.length && <TrainAlerts msgs={trains.get(k)!.msgs} />}
                <div class="leg-end"><span class="leg-time-inline">{fmtHM(l.arr)}</span> Descendre à <strong>{net.places[net.stops[stops[stops.length - 1]].place].name}</strong>
                  {trains.get(k)?.arr && trains.get(k)!.dep?.kind !== 'canceled' && <> <RtLabel st={trains.get(k)!.arr!} abs={l.arr} /></>}</div>
              </div>
            </li>
          )
        })}
        <li class="leg end"><span class="leg-time">{fmtHM(journey.arr)}</span><span class="leg-icon"><Icon name="check" size={18} /></span><div><strong>Arrivée</strong></div></li>
      </ol>
      <ArrivalTrains net={net} now={now} journey={journey} date={date} />
      <TheoNotice net={net} />
      <TrainsRtNote trains={trains} />
    </div>
  )
}

/** Si l'itinéraire se termine près d'une gare : trains au départ après l'arrivée. */
function ArrivalTrains({ net, now, journey, date }: { net: Network; now: Now; journey: Journey; date: string }) {
  const last = journey.legs[journey.legs.length - 1]
  const end = last.type === 'walk' ? last.to : net.stops[last.trip.stops[last.toPos]]
  let best: { i: number; d: number } | null = null
  for (const st of net.stations) {
    const d = distance(end.lat, end.lon, st.lat, st.lon)
    if (d <= 500 && (!best || d < best.d)) best = { i: st.i, d }
  }
  const rt = useTrainRealtime()
  if (!best || !(net.trains[best.i]?.length)) return null
  const trains = connectingTrains(net, best.i, date, journey.arr, Math.round(best.d))
  const uic = net.stations[best.i].uic
  return (
    <section class="train-board">
      <div class="train-board-head"><Icon name="train" size={20} /><span><strong>Trains en correspondance · {stationLabel(net.stations[best.i].name)}</strong>
        <small>départs après votre arrivée, marche et 5 min de marge comprises</small></span></div>
      {trains.length === 0 ? <p class="muted small">Aucun train dans les 24 h suivant votre arrivée.</p>
        : <ul class="train-list">{trains.map(t => <TrainRowView key={`${t.number}${t.abs}`} t={t} now={now} kind="dep" uic={uic} />)}</ul>}
      <RtNote rt={rt} fallback="Horaires théoriques des trains, sans garantie de correspondance : vérifiez sur SNCF Connect ou l’application CFF." />
    </section>
  )
}

function TadBooking({ net, now, journey, date, onBack }: { net: Network; now: Now; journey: Journey; date: string; onBack: () => void }) {
  const leg = journey.legs.find(l => l.type === 'ride' && l.booking) as Extract<Leg, { type: 'ride' }>
  const tripDate = addDays(date, Math.floor(leg.dep / 86400))
  const b = net.booking['tad']
  const from = net.places[net.stops[leg.trip.stops[leg.fromPos]].place].name
  const to = net.places[net.stops[leg.trip.stops[leg.toPos]].place].name
  const route = net.routes[leg.trip.route]
  return (
    <div class="sheet-body">
      <Header title="Réserver le transport à la demande" onBack={onBack} sub={`${fmtDay(tripDate, now.date)} · ${route.long}`} />
      <div class="card static">
        <div class="dep-row"><Pill route={route} small /><strong>{fmtHM(leg.dep)}</strong> {from}</div>
        <div class="dep-row"><span class="pill-spacer" /><strong>{fmtHM(leg.arr)}</strong> {to}</div>
        {b?.fare && <div class="muted small">Tarif : {b.fare}</div>}
      </div>
      <div class="callout tad">
        <strong>La réservation se fait auprès du réseau</strong>
        <p>{b ? <>Appelez au plus tard la veille avant {b.deadline_day_before.replace(':', ' h ')}. L'horaire exact vous est confirmé {b.confirm_window}.</> : "Contactez le réseau pour réserver."}</p>
        {b?.phone && <a class="btn primary block" href={`tel:${b.phone.replace(/\s/g, '')}`}><Icon name="phone" size={18} /> Appeler le {b.phone}</a>}
      </div>
      <h3 class="section-title">À indiquer au téléphone</h3>
      <ul class="small">
        <li>la ligne : {route.short} · {route.long}</li>
        <li>le jour : {fmtDay(tripDate, now.date)}, départ à {fmtHM(leg.dep)}</li>
        <li>l'arrêt de départ : {from} ; l'arrêt d'arrivée : {to}</li>
        <li>le nombre de passagers, votre nom et un numéro où vous joindre</li>
      </ul>
      <p class="small muted">{BRAND.name} ne transmet aucune demande : seule la réservation auprès du réseau compte.</p>
    </div>
  )
}
