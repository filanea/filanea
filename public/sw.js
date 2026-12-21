// Service worker de Filanea : notifications seulement (aucune mise en cache de l'application).
// La poussée reçue est vide : le texte vient des messages publics de la mairie (contenus/<territoire>/messages.json),
// filtrés ici selon l'abonnement gardé sur l'appareil (src/notif.ts). Même règle que le serveur (abonnes_concernes) :
// une perturbation qui cite des lignes ou des arrêts va à ceux qui les suivent ; une alerte, ou une perturbation
// sans ligne ni arrêt, aux habitants de la commune abonnés aux alertes.
const CACHE = 'filanea-notif'
const CONFIG = new URL('notif-config', self.registration.scope).href
const MAX = 3

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

async function lireConfig() {
  const r = await (await caches.open(CACHE)).match(CONFIG)
  return r ? r.json() : null
}

async function ecrireConfig(cfg) {
  await (await caches.open(CACHE)).put(CONFIG, new Response(JSON.stringify(cfg), { headers: { 'Content-Type': 'application/json' } }))
}

function concerne(m, cfg) {
  if (!m.notifie || m.notifie <= cfg.depuis) return false
  if (m.gravite === 'perturbation' && (m.lignes.length || m.arrets.length))
    return cfg.perturbations && (m.lignes.some(l => cfg.lignes.includes(l)) || m.arrets.some(a => cfg.arrets.includes(a)))
  return (m.gravite === 'alerte' || m.gravite === 'perturbation') && cfg.alertes && cfg.espaces.includes(m.commune)
}

async function afficher() {
  const cfg = await lireConfig()
  const lien = cfg ? `?reseau=${cfg.territoire}${cfg.commune ? `&commune=${cfg.commune}` : ''}&vue=trafic` : ''
  let msgs = []
  if (cfg) {
    try {
      const r = await fetch(new URL(`contenus/${cfg.territoire}/messages.json?t=${Date.now()}`, self.registration.scope), { cache: 'no-store' })
      if (r.ok) msgs = ((await r.json()).messages || []).filter(m => concerne(m, cfg)).sort((a, b) => (a.notifie < b.notifie ? -1 : 1))
    } catch { /* hors ligne : message générique ci-dessous */ }
  }
  if (!msgs.length) {
    // une poussée doit toujours afficher quelque chose (sinon le navigateur peut retirer l'abonnement)
    return self.registration.showNotification('Nouveau message de votre commune', { body: 'Touchez pour lire l’info trafic.', icon: 'marque/icone-192.png', data: { lien }, tag: 'filanea' })
  }
  await ecrireConfig({ ...cfg, depuis: msgs[msgs.length - 1].notifie })
  await Promise.all(msgs.slice(-MAX).map(m => self.registration.showNotification(
    `${m.gravite === 'alerte' ? 'Alerte · ' : ''}${m.titre}`,
    { body: [m.commune_nom, m.texte].filter(Boolean).join(' · ').slice(0, 180), icon: 'marque/icone-192.png', tag: m.id, data: { lien } })))
}

self.addEventListener('push', e => e.waitUntil(afficher()))

self.addEventListener('notificationclick', e => {
  e.notification.close()
  const url = new URL(e.notification.data?.lien || '', self.registration.scope).href
  e.waitUntil((async () => {
    const fenetres = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const f = fenetres.find(c => c.url.startsWith(self.registration.scope))
    if (f) { await f.focus(); return f.navigate(url) }
    return self.clients.openWindow(url)
  })())
})

// abonnement renouvelé par le navigateur : la nouvelle adresse remplace l'ancienne côté serveur
self.addEventListener('pushsubscriptionchange', e => e.waitUntil((async () => {
  const cfg = await lireConfig()
  if (!cfg) return
  const cle = await (await fetch(new URL('api/mairie/notif/cle', self.registration.scope))).json()
  const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: cle.cle })
  const ancien = e.oldSubscription?.endpoint
  if (ancien) await fetch(new URL('api/mairie/notif/desabonnement', self.registration.scope), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: ancien }) })
  await fetch(new URL('api/mairie/notif/abonnement', self.registration.scope), { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: sub.endpoint, territoire: cfg.territoire, commune: cfg.commune, alertes: cfg.alertes, perturbations: cfg.perturbations, lignes: cfg.lignes, arrets: cfg.arrets }) })
})()))
