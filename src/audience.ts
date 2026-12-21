// Mesure d'audience choisie par la mairie (espace mairie, rubrique Statistiques ; ADR-038).
// Matomo : rien ici, c'est le serveur qui transmet les pages vues à l'outil de la mairie, sans cookie ni identifiant.
// Google Analytics : chargé seulement après l'accord de l'habitant, jamais dans les encarts. Le choix est gardé sur
// l'appareil (stockage local, propre à la commune), et se change dans le panneau « Bêta ». Ne Pas Pister (Do Not
// Track) et Global Privacy Control valent refus : rien n'est demandé ni chargé.
import { useEffect, useState } from 'preact/hooks'

export type Choix = 'oui' | 'non'
interface Etat { gaId: string | null; commune: string; nom: string; choix: Choix | null }

const etat: Etat = { gaId: null, commune: '', nom: '', choix: null }
const abonnes = new Set<() => void>()
const prevenir = () => abonnes.forEach(f => f())
const cle = (commune: string) => `filanea-mesure-ga:${commune}`

export const refusNavigateur = () =>
  navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true

/** La commune ouverte et son outil : appelé par l'application quand l'identité de la commune est connue. */
export function regler(commune: string, nom: string, gaId: string | undefined) {
  const id = gaId && /^G-[A-Z0-9]{4,12}$/.test(gaId) && !refusNavigateur() ? gaId : null
  if (id === etat.gaId && commune === etat.commune) return
  let choix: Choix | null = null
  try { const v = localStorage.getItem(cle(commune)); choix = v === 'oui' || v === 'non' ? v : null } catch { /* stockage refusé : on redemande */ }
  Object.assign(etat, { gaId: id, commune, nom, choix })
  if (id && choix === 'oui') chargerGA(id)
  prevenir()
}

/** Accord ou refus de l'habitant. Un refus après accord efface les cookies de Google Analytics et recharge la carte. */
export function choisir(c: Choix) {
  etat.choix = c
  try { localStorage.setItem(cle(etat.commune), c) } catch { /* choix valable pour cette visite seulement */ }
  if (c === 'oui' && etat.gaId) chargerGA(etat.gaId)
  if (c === 'non' && charge) {  // déjà chargé dans cette page : on efface ses cookies et on repart sans lui
    for (const nom of document.cookie.split(';').map(x => x.split('=')[0].trim()).filter(n => n === '_ga' || n.startsWith('_ga_'))) {
      const domaines = ['', location.hostname, `.${location.hostname.split('.').slice(-2).join('.')}`]
      for (const d of domaines) document.cookie = `${nom}=; Max-Age=0; path=/${d ? `; domain=${d}` : ''}`
    }
    location.reload()
    return
  }
  prevenir()
}

/** Revenir sur son choix : le bandeau s'affiche de nouveau. */
export function redemander() { etat.choix = null; prevenir() }

/** État courant (bandeau, panneau « Bêta ») : se met à jour avec les choix. */
export function useAudience(): Etat {
  const [, maj] = useState(0)
  useEffect(() => { const f = () => maj(n => n + 1); abonnes.add(f); return () => { abonnes.delete(f) } }, [])
  return etat
}

let charge = false
function chargerGA(id: string) {
  if (charge) return
  charge = true
  const w = window as unknown as { dataLayer: unknown[]; gtag: (...a: unknown[]) => void }
  w.dataLayer = w.dataLayer || []
  // eslint-disable-next-line prefer-rest-params
  w.gtag = function () { w.dataLayer.push(arguments) }
  w.gtag('js', new Date())
  // une page vue à chaque écran (titre de la page), pas de signaux publicitaires
  w.gtag('config', id, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false })
  const vue = () => w.gtag('event', 'page_view', { page_title: document.title, page_location: location.href })
  const s = document.createElement('script')
  s.async = true
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`
  document.head.appendChild(s)
  vue()
  let dernier = document.title
  const titre = document.querySelector('title')
  if (titre) new MutationObserver(() => { if (document.title !== dernier) { dernier = document.title; vue() } }).observe(titre, { childList: true })
}
