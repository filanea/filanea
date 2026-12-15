// Notifications de la mairie (Web Push), sans compte : l'abonnement reste sur l'appareil (Cache Storage, lu par public/sw.js)
// et, côté serveur, se limite à l'adresse donnée par le navigateur, la commune et les favoris suivis.
import { COMMUNE, TENANT } from './tenant'

const base = import.meta.env.BASE_URL
const CACHE = 'filanea-notif'
const configUrl = () => new URL(`${base}notif-config`, location.href).href

export interface NotifConfig {
  territoire: string; commune: string; alertes: boolean; perturbations: boolean; lignes: string[]; arrets: string[]
  /** espaces (commune, intercommunalité) dont les alertes concernent l'habitant ; date du dernier message notifié */
  espaces: string[]; depuis: string
}

export type EtatNotif = 'indisponible' | 'ecran-accueil' | 'bloquees' | 'possible'

const iPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const installee = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

export function etatNotif(): EtatNotif {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    return iPhone() && !installee() ? 'ecran-accueil' : 'indisponible'
  return Notification.permission === 'denied' ? 'bloquees' : 'possible'
}

export async function lireConfig(): Promise<NotifConfig | null> {
  if (!('caches' in window)) return null
  const r = await (await caches.open(CACHE)).match(configUrl())
  if (!r) return null
  const cfg = await r.json() as NotifConfig
  // abonnement d'un autre territoire : sans effet ici
  return cfg.territoire === TENANT ? cfg : null
}

async function poster(chemin: string, corps: unknown) {
  const r = await fetch(`${base}api/mairie/notif/${chemin}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.erreur || 'service indisponible, réessayez plus tard')
  return d
}

/** Abonne l'appareil (à appeler sur un geste de l'habitant : la demande d'autorisation l'exige sur iPhone). */
export async function abonner(choix: { alertes: boolean; perturbations: boolean; lignes: string[]; arrets: string[] }): Promise<NotifConfig> {
  if (!TENANT) throw new Error('choisissez d’abord votre commune')
  if (await Notification.requestPermission() !== 'granted') throw new Error('notifications refusées : rien n’a été enregistré')
  const reg = await navigator.serviceWorker.register(`${base}sw.js`, { scope: base })
  await navigator.serviceWorker.ready
  const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: (await (await fetch(`${base}api/mairie/notif/cle`)).json()).cle })
  const ancien = await lireConfig()
  const d = await poster('abonnement', { endpoint: sub.endpoint, territoire: TENANT, commune: COMMUNE ?? '', ...choix })
  const cfg: NotifConfig = { territoire: TENANT, commune: COMMUNE ?? '', ...choix, espaces: d.espaces ?? [], depuis: ancien?.depuis ?? d.depuis }
  await (await caches.open(CACHE)).put(configUrl(), new Response(JSON.stringify(cfg), { headers: { 'Content-Type': 'application/json' } }))
  return cfg
}

export async function desabonner() {
  const reg = await navigator.serviceWorker.getRegistration(base)
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await poster('desabonnement', { endpoint: sub.endpoint }).catch(() => {})
    await sub.unsubscribe()
  }
  await caches.delete(CACHE)
}

/** Favoris changés : l'abonnement suit (sans nouvelle demande d'autorisation). */
export async function suivreFavoris(lignes: string[], arrets: string[]) {
  const cfg = await lireConfig()
  if (!cfg || Notification.permission !== 'granted') return
  if (cfg.lignes.join('|') === lignes.join('|') && cfg.arrets.join('|') === arrets.join('|')) return
  if (!cfg.alertes && !lignes.length && !arrets.length) return desabonner()
  await abonner({ alertes: cfg.alertes, perturbations: cfg.perturbations, lignes, arrets })
}
