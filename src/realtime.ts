// Temps réel des trains (GTFS-RT SNCF via transport.data.gouv.fr).
// Le flux couvre toute la France (~900 Ko) : on ne le charge que lorsqu'un écran l'utilise,
// puis toutes les minutes tant qu'il reste affiché. En production, un serveur le filtrerait.
import { useEffect, useState } from 'preact/hooks'
import { decodeAlerts, decodeTripUpdates, type RtStop, type RtTrip } from './gtfsrt'

const URL = 'https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-trip-updates'
const REFRESH_MS = 60_000

export interface RealtimeState {
  /** Courses indexées par « numéro de train|AAAAMMJJ ». */
  trips: Map<string, RtTrip>
  /** Heure du flux (secondes Unix) et de notre dernier chargement (ms). */
  feedTime: number
  fetchedAt: number
  loading: boolean
  error?: string
}

let state: RealtimeState = { trips: new Map(), feedTime: 0, fetchedAt: 0, loading: false }
const listeners = new Set<(s: RealtimeState) => void>()
let subscribers = 0
let timer: ReturnType<typeof setInterval> | null = null

const emit = () => listeners.forEach(l => l(state))

async function refresh() {
  if (state.loading) return
  state = { ...state, loading: true }
  emit()
  try {
    const res = await fetch(URL, { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const feed = decodeTripUpdates(new Uint8Array(await res.arrayBuffer()))
    const trips = new Map<string, RtTrip>()
    for (const t of feed.trips) {
      const num = t.tripId.match(/SN(\d+)F/)?.[1]
      if (num) trips.set(`${num}|${t.startDate ?? ''}`, t)
    }
    state = { trips, feedTime: feed.timestamp, fetchedAt: Date.now(), loading: false }
  } catch (e) {
    state = { ...state, loading: false, error: (e as Error).message, fetchedAt: Date.now() }
  }
  emit()
}

/** Abonne le composant au temps réel des trains (chargement à la demande, rafraîchi chaque minute). */
export function useTrainRealtime(active = true): RealtimeState {
  const [s, setS] = useState(state)
  useEffect(() => {
    if (!active) return
    listeners.add(setS)
    subscribers++
    if (Date.now() - state.fetchedAt > REFRESH_MS - 5000) refresh()
    if (!timer) timer = setInterval(refresh, REFRESH_MS)
    return () => {
      listeners.delete(setS)
      if (--subscribers === 0 && timer) { clearInterval(timer); timer = null }
    }
  }, [active])
  return s
}

/** Heure prévue (secondes Unix) d'un passage du flux : heure annoncée moins le retard. */
function scheduled(s: RtStop, kind: 'dep' | 'arr'): number | undefined {
  const [time, delay] = kind === 'dep' ? [s.depTime ?? s.arrTime, s.depTime != null ? s.depDelay : s.arrDelay] : [s.arrTime ?? s.depTime, s.arrTime != null ? s.arrDelay : s.depDelay]
  return time != null ? time - (delay ?? 0) : undefined
}

export type TrainStatus = { kind: 'canceled' | 'skipped' | 'late' | 'ontime'; delay: number }

/**
 * Statut temps réel d'un passage : train identifié par son numéro et sa date de circulation,
 * gare par ses codes UIC ou, à défaut, par l'heure prévue du passage (secondes Unix). Renvoie null si le flux ne parle pas de ce train (donc : horaire théorique).
 */
export function trainStatus(rt: RealtimeState, number: string, date: string, uics: string[], kind: 'dep' | 'arr', at?: number): TrainStatus | null {
  const t = rt.trips.get(`${number}|${date.replace(/-/g, '')}`)
  if (!t) return null
  if (t.canceled) return { kind: 'canceled', delay: 0 }
  const st = t.stops.find(s => uics.some(u => s.stopId.endsWith(u))) ?? (at != null ? t.stops.find(s => scheduled(s, kind) === at) : undefined)
  if (st?.skipped) return { kind: 'skipped', delay: 0 }
  const delay = (kind === 'dep' ? st?.depDelay ?? st?.arrDelay : st?.arrDelay ?? st?.depDelay) ?? t.delay
  if (delay == null) return null
  return { kind: delay >= 60 ? 'late' : 'ontime', delay }
}

// ------------------------------------------------------------------ perturbations SNCF

// Messages SNCF (suppressions, travaux, affluence…), rattachés aux numéros de train. Flux national (~550 Ko) :
// chargé seulement quand un tableau de trains ou un itinéraire en train est affiché, puis toutes les 5 minutes.
const ALERTS_URL = 'https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-service-alerts'
const ALERTS_REFRESH_MS = 5 * 60_000

export interface TrainAlert { titre: string; texte: string; periods: [number, number][] }

let alerts: { byTrain: Map<string, TrainAlert[]>; fetchedAt: number; loading: boolean } = { byTrain: new Map(), fetchedAt: 0, loading: false }
const alertListeners = new Set<(s: typeof alerts) => void>()
let alertSubscribers = 0
let alertTimer: ReturnType<typeof setInterval> | null = null

/** Texte brut d'une description HTML (paragraphes en lignes, sans balises ni styles). */
function texteBrut(html: string): string {
  const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n'), 'text/html')
  return (doc.body.textContent ?? '').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n[\s]*/g, '\n').trim()
}

async function refreshAlerts() {
  if (alerts.loading) return
  alerts = { ...alerts, loading: true }
  try {
    const res = await fetch(ALERTS_URL, { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const byTrain = new Map<string, TrainAlert[]>()
    for (const a of decodeAlerts(new Uint8Array(await res.arrayBuffer())).alerts) {
      const texte = texteBrut(a.description)
      // titres sans contenu (« Plus d'informations : ») : le texte suffit
      const titre = /^(plus d.informations?|informations?)?\s*:?\s*$/i.test(a.header.trim()) ? '' : a.header.trim().replace(/\s*:$/, '')
      if (!titre && !texte) continue
      const item = { titre, texte, periods: a.periods }
      for (const id of a.trips) {
        const num = id.match(/SN(\d+)F/)?.[1]
        if (!num) continue
        const l = byTrain.get(num) ?? []
        if (!l.some(x => x.titre === titre && x.texte === texte)) l.push(item)
        byTrain.set(num, l)
      }
    }
    alerts = { byTrain, fetchedAt: Date.now(), loading: false }
  } catch {
    alerts = { ...alerts, loading: false, fetchedAt: Date.now() }  // pas de message : les horaires restent affichés
  }
  alertListeners.forEach(l => l(alerts))
}

/**
 * Messages SNCF en vigueur pour un train (numéro) partant à un instant donné (date AAAA-MM-JJ, secondes depuis minuit).
 * Un message vaut pour les circulations comprises dans l'une de ses périodes.
 */
export function useTrainAlerts(number: string, date: string, sec: number): TrainAlert[] {
  return trainAlertsFor(useAlertsState(), number, date, sec)
}

type AlertsState = typeof alerts

/** Abonnement au flux des messages SNCF : chargé au premier abonné, rafraîchi toutes les 5 minutes tant qu'il en reste. */
export function useAlertsState(active = true): AlertsState {
  const [s, setS] = useState(alerts)
  useEffect(() => {
    if (!active) return
    alertListeners.add(setS)
    alertSubscribers++
    if (Date.now() - alerts.fetchedAt > ALERTS_REFRESH_MS - 5000) refreshAlerts()
    if (!alertTimer) alertTimer = setInterval(refreshAlerts, ALERTS_REFRESH_MS)
    return () => {
      alertListeners.delete(setS)
      if (--alertSubscribers === 0 && alertTimer) { clearInterval(alertTimer); alertTimer = null }
    }
  }, [active])
  return s
}

/** Messages en vigueur pour un train dans un état donné du flux (voir useTrainAlerts). */
export function trainAlertsFor(s: AlertsState, number: string, date: string, sec: number): TrainAlert[] {
  const list = s.byTrain.get(number)
  if (!list) return []
  const at = new Date(`${date}T00:00:00`).getTime() / 1000 + sec
  return list.filter(a => !a.periods.length || a.periods.some(([d, f]) => (!d || d <= at + 1800) && (!f || f >= at)))
}
