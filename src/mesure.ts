// Bilan d'usage pour la mairie, sans traceur : l'application compte ce qui est ouvert (fiche d'un lieu, d'un événement,
// d'une balade, « Comment y aller ») et les recherches restées sans résultat. Rien n'est lu ni écrit sur l'appareil,
// aucun identifiant n'est envoyé : des lots anonymes que le serveur ajoute à des compteurs mensuels (mairie/serveur.py,
// « consultations »). Ne Pas Pister (Do Not Track) et Global Privacy Control sont respectés : rien n'est envoyé.
import { COMMUNE, TENANT } from './tenant'

export type Mesure = { type: 'lieu' | 'evenement' | 'balade' | 'itineraire' | 'recherche'; cle: string; libelle?: string }

const file: Mesure[] = []
const vus = new Set<string>()
let minuteur: ReturnType<typeof setTimeout> | undefined

const refus = () => navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true

/** Compte une ouverture, une fois par chargement de la carte pour un même élément. */
export function compter(m: Mesure) {
  // recherche : ni chiffres (numéro de rue, téléphone) ni adresse e-mail ne quittent l'appareil
  if (m.type === 'recherche') m = { type: 'recherche', cle: m.cle.includes('@') ? '' : m.cle.replace(/[0-9]+/g, ' ').replace(/\s+/g, ' ').trim() }
  if (!TENANT || m.cle.length < (m.type === 'recherche' ? 3 : 1) || refus()) return
  const k = `${m.type}|${m.cle}`
  if (vus.has(k)) return
  vus.add(k)
  file.push({ type: m.type, cle: m.cle.slice(0, 80), libelle: m.libelle?.slice(0, 80) })
  clearTimeout(minuteur)
  if (file.length >= 20) envoyer()
  else minuteur = setTimeout(envoyer, 15000)
}

function envoyer() {
  clearTimeout(minuteur)
  if (!file.length) return
  const evts = file.splice(0, 30)
  fetch('/api/mairie/mesure', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, credentials: 'same-origin',
    body: JSON.stringify({ territoire: TENANT, commune: COMMUNE ?? '', evts }),
  }).catch(() => { /* bilan sans importance pour l'habitant : rien n'est réessayé */ })
}

// carte quittée ou mise en arrière-plan : le lot part tout de suite
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') envoyer() })
