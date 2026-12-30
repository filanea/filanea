import { BRAND } from './brand'
// Encart « prochains départs » à intégrer dans le site d'une commune (iframe).
// Page autonome et légère : ni carte ni calcul d'itinéraire, seulement les passages aux arrêts
// de la commune (data/<territoire>/widget-<commune>.json, produit par pipeline/build_widget.py).
//
// Paramètres d'adresse : ?reseau=<territoire>&commune=<commune>
//   &format=complet (défaut) | compact (bandeau d'accueil) | venir (« Comment venir » à un lieu, avec &lieu=<nom>)
//          | agenda (événements de la mairie, en liste) | grille (les mêmes, en cartes) ; &n=<nombre d'événements>
//   &couleur=<hexadécimal sans #> (couleur de la commune) · &id=<identifiant de l'iframe> (plusieurs encarts par page)
//   &lien=<adresse https du calculateur> · &liens=non (application pas encore ouverte au public : liens vers elle masqués)
import './widget.css'
import { surveillerTypographie } from './typographie'

interface WRoute { short: string; long: string; color: string; text: string; kind: string }
interface WStop { name: string; lat: number; lon: number; deps: [number, number, number, string][] }
interface WData {
  name: string; generated_at: string; window_start: string; window_days: number; valid_until?: string | null; operator_url?: string | null; territory?: string | null
  /** mention de la source de chaque flux affiché (encarts construits depuis décembre 2026) */
  sources?: string[]
  /** fin des horaires publiés, par type de réseau (encarts construits depuis le 18/12/2026) */
  fins?: Record<string, string>
  routes: WRoute[]; services: string[]; stops: WStop[]
  /** lieux de la commune (OpenStreetMap) : [nom, catégorie, type, lat, lon] */
  lieux?: [string, string, string, number, number][]
}

const params = new URLSearchParams(location.search)
const slug = (v: string | null, d: string) => (v && /^[a-z0-9-]+$/.test(v) ? v : d)
const reseau = slug(params.get('reseau'), 'paysdegex')
const commune = slug(params.get('commune'), 'ornex')
const format = (['complet', 'compact', 'venir', 'agenda', 'grille'] as const).find(f => f === params.get('format')) ?? 'complet'
const lieuParam = (params.get('lieu') ?? '').slice(0, 120)
const frameId = (params.get('id') ?? commune).replace(/[^a-z0-9-]/gi, '').slice(0, 40) || commune
// couleur de la commune : liens, temps d'attente, bouton (hexadécimal seul : rien d'autre n'entre dans la feuille de style)
const couleur = /^[0-9a-f]{6}$/i.test(params.get('couleur') ?? '') ? `#${params.get('couleur')}` : null
if (couleur) {
  document.documentElement.style.setProperty('--accent', couleur)
  // texte du bouton : blanc ou noir selon la clarté de la couleur (contraste lisible)
  const [r, g, b] = [1, 3, 5].map(i => parseInt(couleur.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  document.documentElement.style.setProperty('--accent-ink', 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#111' : '#fff')
}
document.documentElement.dataset.format = format
// lien fourni par la commune (page publique) : remplace aussi le bouton « Itinéraire jusqu'ici » (sans préremplissage)
const lienFourni = /^https:\/\//.test(params.get('lien') ?? '')
const lien = (() => {
  const v = params.get('lien')
  try { if (v && /^https:\/\//.test(v)) return new URL(v).toString() } catch { /* adresse invalide */ }
  return new URL(`./?reseau=${reseau}&src=encart&commune=${commune}`, location.href).toString()
})()
// sans page publique, et tant que l'application est privée (extension WordPress) : aucun lien vers elle
const sansLiens = params.get('liens') === 'non' && !lienFourni

const root = document.getElementById('widget')!
const TZ = 'Europe/Paris'
const HORIZON = 3 * 3600 // au-delà de 3 h, on n'affiche plus que le prochain départ de chaque direction

function parisNow(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map(x => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, sec: +p.hour * 3600 + +p.minute * 60 + +p.second }
}
const dayIndex = (start: string, date: string) => Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(start + 'T12:00:00Z')) / 86400000)
const hm = (sec: number) => { const s = ((sec % 86400) + 86400) % 86400; return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` }
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/** Passages à venir d'un arrêt, en secondes depuis maintenant (veille après minuit, aujourd'hui, demain). */
function upcoming(data: WData, stop: WStop, now: { date: string; sec: number }) {
  const k = dayIndex(data.window_start, now.date)
  const runs = (svc: number, day: number) => day >= 0 && data.services[svc][day] === '1'
  const out: { wait: number; at: number; route: number; head: string }[] = []
  for (const [sec, svc, route, head] of stop.deps) {
    for (const [day, shift] of [[k - 1, -86400], [k, 0], [k + 1, 86400]] as const) {
      const wait = sec + shift - now.sec
      if (wait >= -30 && wait < 86400 && runs(svc, day)) out.push({ wait, at: sec + shift, route, head })
    }
  }
  return out.sort((a, b) => a.wait - b.wait)
}

function when(wait: number, at: number) {
  if (wait < 60) return '<b>à l’approche</b>'
  if (wait < 3600) return `<b>${Math.floor(wait / 60)} min</b>`
  return at >= 86400 ? `demain ${hm(at)}` : hm(at)
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot((a.lat - b.lat) * 111_000, (a.lon - b.lon) * 111_000 * Math.cos(a.lat * Math.PI / 180))
const shortName = (data: WData, stop: WStop) => stop.name.replace(new RegExp(`^${data.name},\\s*`, 'i'), '')
const pill = (r: WRoute) => `<span class="w-pill" style="background:${esc(r.color)};color:${esc(r.text)}"><span class="sr">Ligne </span>${esc(r.short)}</span>`

/** Départs d'un arrêt regroupés par ligne et direction (au plus 2 par groupe dans les 3 h), les plus proches d'abord. */
function groupsOf(data: WData, stop: WStop, now: { date: string; sec: number }) {
  const groups = new Map<string, { route: number; head: string; next: { wait: number; at: number }[] }>()
  for (const d of upcoming(data, stop, now)) {
    const key = `${d.route}|${d.head}`
    const g = groups.get(key) ?? { route: d.route, head: d.head, next: [] }
    if (!g.next.length || (g.next.length < 2 && d.wait < HORIZON)) g.next.push(d)
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => a.next[0].wait - b.next[0].wait)
}

function rowsHtml(data: WData, groups: ReturnType<typeof groupsOf>, max = 99) {
  return groups.slice(0, max).map(g => `<li class="w-row">
        ${pill(data.routes[g.route])}
        <span class="w-head"><span class="sr">vers </span>${esc(g.head)}</span>
        <span class="w-when">${g.next.map(n => when(n.wait, n.at)).join('<span class="w-sep" aria-hidden="true"> · </span><span class="sr">, puis </span>')}</span>
      </li>`).join('')
}

// source des horaires : celle de chaque flux affiché ; encarts plus anciens : la collectivité du territoire
const source = (data: WData) => data.sources?.length ? data.sources.map(esc).join(' · ')
  : data.territory ? `${esc(data.territory)} (Licence Ouverte)` : 'données ouvertes (Licence Ouverte)'
const credit = (data: WData) => `<p class="w-muted w-credit">Horaires théoriques, sans retards en temps réel. Données : ${source(data)} · <a href="./a-propos.html" target="_blank" rel="noopener">${BRAND.name}, service indépendant<span class="sr"> (nouvel onglet)</span></a>.</p>`
const linkHtml = (href: string, label: string, cls = 'w-link') =>
  `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener">${label}<span class="sr"> (nouvel onglet)</span> ↗</a>`
/** Lien vers l'application (ou la page publique de la commune) : rien quand il est masqué (&liens=non). */
const appli = (href: string, label: string, cls = 'w-link') => (sansLiens ? '' : linkHtml(href, label, cls))

/** Arrêt sans départ parce que les horaires publiés par le réseau s'arrêtent avant demain : la phrase à afficher, sinon
 *  null (un dimanche sans bus garde « aucun départ »). */
function nonPublies(data: WData, stop: WStop, date: string): string | null {
  if (!data.fins) return null
  const fins = [...new Set(stop.deps.map(d => data.routes[d[2]].kind))].map(k => data.fins![k])
  if (!fins.length || fins.some(f => !f)) return null
  const fin = fins.sort().at(-1)!
  const demain = new Date(date + 'T12:00:00Z'); demain.setUTCDate(demain.getUTCDate() + 1)
  if (fin >= demain.toISOString().slice(0, 10)) return null
  const jour = new Date(fin + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  return `Horaires publiés par le réseau jusqu’au ${jour} ; les suivants ne sont pas encore en ligne.`
}

/** Bandeau compact (page d'accueil, colonne) : une ligne par arrêt, prochain départ de chaque direction. */
function renderCompact(data: WData, now: { date: string; sec: number }) {
  const rows = data.stops.map(stop => {
    // un départ par direction (la ligne la plus tôt), pour tenir en une ligne par arrêt
    const seen = new Set<string>()
    const items = groupsOf(data, stop, now).filter(g => (seen.has(g.head) ? false : (seen.add(g.head), true))).slice(0, 2).map(g => {
      const r = data.routes[g.route]
      return `<span class="w-chip">${pill(r)}<span class="sr">vers </span><span class="w-dir">${esc(g.head.replace(/^Genève, gare Cornavin$/, 'Genève Cornavin'))}</span> ${when(g.next[0].wait, g.next[0].at)}</span>`
    })
    return `<li class="w-crow"><span class="w-cstop">${esc(shortName(data, stop))}</span>${items.length ? items.join('') : `<span class="w-muted">${nonPublies(data, stop, now.date) ? 'horaires pas encore publiés' : 'pas de départ avant demain'}</span>`}</li>`
  }).join('')
  root.innerHTML = `
    <div class="w-ctop"><h1>Prochains bus à ${esc(data.name)}</h1>${appli(lien, 'Itinéraire', 'w-link w-small')}</div>
    <ul class="w-clist">${rows}</ul>`
}

/** « Comment venir » à un lieu de la commune : arrêts les plus proches, marche, départs, itinéraire prérempli. */
function renderVenir(data: WData, now: { date: string; sec: number }) {
  const q = norm(lieuParam)
  const l = q ? (data.lieux ?? []).find(x => norm(x[0]) === q) ?? (data.lieux ?? []).find(x => norm(x[0]).includes(q)) : undefined
  if (!l) {
    root.innerHTML = `<p class="w-muted">Lieu introuvable${lieuParam ? ` : « ${esc(lieuParam)} »` : ''}. ${appli(lien, 'Calculer un itinéraire')}</p>`
    return
  }
  const [nom, , type, lat, lon] = l
  const near = data.stops.map(s => ({ s, m: metres({ lat, lon }, s) })).sort((a, b) => a.m - b.m).slice(0, 2)
    .filter((x, k) => k === 0 || x.m < 900)
  const walk = (m: number) => Math.max(1, Math.round(m * 1.3 / 75)) // détour des rues ≈ × 1,3 ; 4,5 km/h
  const vers = lienFourni ? lien
    : new URL(`./?reseau=${reseau}&src=encart-venir&commune=${commune}&vers=${lat.toFixed(5)},${lon.toFixed(5)},${encodeURIComponent(nom)}`, location.href).toString()
  const blocks = near.map(({ s, m }) => `<section class="w-stop" aria-label="Arrêt ${esc(s.name)}">
      <h2>${esc(shortName(data, s))} <span class="w-walk">· ${walk(m)} min à pied</span></h2>
      <ul>${rowsHtml(data, groupsOf(data, s, now), 4) || `<li class="w-muted">${nonPublies(data, s, now.date) ?? 'Aucun départ dans les prochaines 24 h.'}</li>`}</ul>
    </section>`).join('')
  root.innerHTML = `
    <header class="w-top"><h1>Venir en bus · ${esc(nom)}</h1><p class="w-muted">${esc(type)}</p></header>
    ${blocks}
    <footer class="w-foot">
      ${appli(vers, 'Itinéraire jusqu’ici', 'w-btn')}
      ${credit(data)}
    </footer>`
}

function render(data: WData) {
  const now = parisNow()
  // données expirées (flux GTFS échu ou fenêtre précalculée dépassée) : on ne fait pas croire qu'il n'y a pas de bus
  // tous les réseaux de l'encart échus (fin connue pour chacun) : message général ; sinon, arrêt par arrêt
  const fins = data.fins ? data.routes.map(r => data.fins![r.kind]) : []
  const finTout = !data.fins ? data.valid_until : fins.length && fins.every(Boolean) ? fins.sort().at(-1) : null
  if ((finTout && now.date > finTout) || dayIndex(data.window_start, now.date) >= data.window_days) {
    root.innerHTML = `
      <header class="w-top"><h1>Prochains départs à ${esc(data.name)}</h1></header>
      <p class="w-muted">${finTout && now.date > finTout ? `Les horaires publiés par le réseau s’arrêtaient le ${new Date(finTout + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })} ; les suivants ne sont pas encore en ligne.` : 'Les horaires sont en cours de mise à jour.'}${data.operator_url ? ' En attendant, consultez le site du transporteur.' : ''}</p>
      ${data.operator_url && /^https:\/\//.test(data.operator_url) ? `<footer class="w-foot"><a class="w-link" href="${esc(data.operator_url)}" target="_blank" rel="noopener">Site du transporteur<span class="sr"> (nouvel onglet)</span> ↗</a></footer>` : ''}`
    root.removeAttribute('aria-busy')
    return
  }
  if (format !== 'complet') {
    if (format === 'compact') renderCompact(data, now)
    else renderVenir(data, now)
    root.removeAttribute('aria-busy')
    return
  }
  const stops = data.stops.map(stop => {
    const groups = new Map<string, { route: number; head: string; next: { wait: number; at: number }[] }>()
    for (const d of upcoming(data, stop, now)) {
      const key = `${d.route}|${d.head}`
      const g = groups.get(key) ?? { route: d.route, head: d.head, next: [] }
      if (!g.next.length || (g.next.length < 2 && d.wait < HORIZON)) g.next.push(d)
      groups.set(key, g)
    }
    const rows = [...groups.values()].sort((a, b) => a.next[0].wait - b.next[0].wait).map(g => {
      const r = data.routes[g.route]
      return `<li class="w-row">
        <span class="w-pill" style="background:${esc(r.color)};color:${esc(r.text)}"><span class="sr">Ligne </span>${esc(r.short)}</span>
        <span class="w-head"><span class="sr">vers </span>${esc(g.head)}</span>
        <span class="w-when">${g.next.map(n => when(n.wait, n.at)).join('<span class="w-sep" aria-hidden="true"> · </span><span class="sr">, puis </span>')}</span>
      </li>`
    }).join('')
    const short = stop.name.replace(new RegExp(`^${data.name},\\s*`, 'i'), '')
    return `<section class="w-stop" aria-label="Arrêt ${esc(stop.name)}">
      <h2>${esc(short)}</h2>
      ${rows ? `<ul>${rows}</ul>` : `<p class="w-muted">${nonPublies(data, stop, now.date) ?? 'Aucun départ dans les prochaines 24 h.'}</p>`}
    </section>`
  }).join('')
  root.innerHTML = `
    <header class="w-top">
      <h1>Prochains départs à ${esc(data.name)}</h1>
      <p class="w-muted">Mis à jour à ${hm(now.sec)}</p>
    </header>
    ${stops}
    <footer class="w-foot">
      ${appli(lien, 'Calculer un itinéraire')}
      <p class="w-muted">Horaires théoriques, sans retards en temps réel. Données : ${source(data)} · <a href="./a-propos.html" target="_blank" rel="noopener">${BRAND.name}, service indépendant<span class="sr"> (nouvel onglet)</span></a>.</p>
    </footer>`
  root.removeAttribute('aria-busy')
}

// hauteur transmise au site qui intègre l'encart (ajustement automatique de l'iframe), à chaque
// changement de taille du contenu : rendu, polices, largeur de la colonne du site hôte
let lastHeight = 0
new ResizeObserver(() => {
  const height = Math.ceil(root.getBoundingClientRect().height)
  if (height > 0 && height !== lastHeight && window.parent !== window) {
    lastHeight = height
    window.parent.postMessage({ type: 'maillage-widget-height', commune: frameId, height }, '*')
  }
}).observe(root)

// Messages et lieux publiés par la mairie (espace mairie) : contenus/<territoire>/messages.json, lieux.json
interface WMessage { commune: string; communes?: string[]; titre: string; texte: string; debut: string; fin: string; gravite: string; arrets: string[]; lien: string }
let messages: WMessage[] = []
const RANG: Record<string, number> = { alerte: 0, perturbation: 1, info: 2 }
const contenu = (f: string) => fetch(`./contenus/${reseau}/${f}`, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null)

function bannerHtml(data: WData) {
  const today = parisNow().date
  const names = new Set(data.stops.map(s => s.name))
  const active = messages.filter(m => m.debut <= today && m.fin >= today && (m.commune === commune || m.communes?.includes(commune) || m.arrets.some(a => names.has(a))))
    .sort((a, b) => (RANG[a.gravite] ?? 2) - (RANG[b.gravite] ?? 2))
  if (!active.length) return ''
  return `<section class="w-msgs" aria-label="Messages de la mairie">${active.map(m => `<div class="w-msg${m.gravite === 'alerte' ? ' danger' : m.gravite === 'perturbation' ? ' warn' : ''}">
    <strong>${m.gravite === 'alerte' ? 'Alerte · ' : ''}${esc(m.titre)}</strong>${format !== 'compact' && m.texte ? `<span>${esc(m.texte)}</span>` : ''}${m.lien && format !== 'compact' ? ` <a class="w-link" href="${esc(m.lien)}" target="_blank" rel="noopener">En savoir plus ↗<span class="sr"> (nouvel onglet)</span></a>` : ''}</div>`).join('')}</section>`
}

function draw(data: WData) {
  render(data)
  const b = bannerHtml(data)
  if (b) root.insertAdjacentHTML('afterbegin', b)
}

// ------------------------------------------------------------------ agenda de la commune (événements de l'espace mairie)

interface WEvt { id: string; commune: string; commune_nom?: string; aussi?: { commune: string }[]; titre: string; texte: string; cat_label: string; debut: string; fin: string
  heure_debut: string; heure_fin: string; lieu: string; adresse: string; lat: number; lon: number; prix: string; lien: string
  /** événements repris des agendas publics (data/<territoire>/agenda.json) : auteur, licence, commune où il a lieu, origine */
  source?: string; licence?: string; ville?: string; origine?: string; position?: string
  /** « Aux alentours » : distance au centre de la commune de l'encart */
  km?: number }
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
const heureFr = (h: string) => h.replace(/^0(?=\d)/, '').replace(':', ' h ').replace(/ h 00$/, ' h')
const jourFr = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
function quandEvt(e: WEvt, today: string) {
  if (e.fin !== e.debut) return e.debut <= today ? `jusqu’au ${jourFr(e.fin)}` : `du ${jourFr(e.debut)} au ${jourFr(e.fin)}`
  return `${jourFr(e.debut)}${e.heure_debut ? `, ${heureFr(e.heure_debut)}${e.heure_fin ? ` – ${heureFr(e.heure_fin)}` : ''}` : ''}`
}

async function renderAgenda(grille: boolean) {
  const max = Math.min(20, Math.max(1, Number(params.get('n')) || 6))
  const json = (u: string) => fetch(u, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null)
  const [evts, w, agenda, imports] = await Promise.all([contenu('evenements.json'), json(`./data/${reseau}/widget-${commune}.json`), json(`./data/${reseau}/agenda.json`), contenu('imports.json')])
  const today = parisNow().date
  const tousMairie: WEvt[] = (Array.isArray(evts?.evenements) ? evts.evenements : []).filter((e: WEvt) => e.fin >= today)
  const mairie = tousMairie.filter(e => e.commune === commune || e.aussi?.some(a => a.commune === commune))
  // événements repris des agendas publics (office de tourisme, site de la mairie) qui ont lieu dans la commune, ou que le site de la
  // mairie relaie ; ni ceux que la mairie a masqués, ni ceux qu'elle a déjà publiés (même jour, et même lieu ou même titre)
  const cle = (s?: string) => norm(s || '')
  const mots = (s: string) => new Set(cle(s).split(' ').filter(m => m.length >= 5))
  const ici = cle(w?.name)
  const masques = new Set((Array.isArray(imports?.masques) ? imports.masques : []).map((m: { type: string; id: string }) => `${m.type}:${m.id}`))
  type Pt = { lat: number; lon: number }
  const metres = (a: Pt, b: Pt) => Math.hypot((a.lat - b.lat) * 111000, (a.lon - b.lon) * 111000 * Math.cos(a.lat * Math.PI / 180))
  const doublon = (t: WEvt, parmi: WEvt[]) => parmi.some(m => m.id === t.id || (m.debut === t.debut && ((t.position !== 'commune' && metres(m, t) < 300) || [...mots(t.titre)].some(x => mots(m.titre).has(x)))))
  const reprisTous: WEvt[] = (Array.isArray(agenda?.evenements) ? agenda.evenements : []).filter((e: WEvt) => e.fin >= today && !masques.has(`evenement:${e.id}`))
  const repris = !ici ? [] : reprisTous.filter(e => (cle(e.ville || e.commune_nom) === ici || (e.origine === 'site' && cle(e.commune_nom) === ici)) && !doublon(e, mairie))
  const parDate = (a: WEvt, b: WEvt) => a.debut.localeCompare(b.debut) || (a.heure_debut || '99').localeCompare(b.heure_debut || '99') || (a.km ?? 0) - (b.km ?? 0)
  let liste = [...mairie, ...repris].sort(parDate)
  // rien de prévu dans la commune : les prochains événements des communes voisines (15 km au plus), plutôt qu'un encart vide
  let alentours = false
  if (!liste.length && ici) {
    const communes = await json('./data/communes.json')
    const c = (Array.isArray(communes?.communes) ? communes.communes : []).find((x: unknown[]) => x[3] === reseau && cle(String(x[1])) === ici)
    const centre: Pt | undefined = c ? { lat: Number(c[4]), lon: Number(c[5]) } : w?.stops?.[0]
    if (centre) {
      liste = [...tousMairie, ...reprisTous.filter(e => !doublon(e, tousMairie))].filter(e => Number.isFinite(e.lat) && Number.isFinite(e.lon))
        .map(e => ({ ...e, km: metres(centre, e) / 1000 })).filter(e => e.km <= 15).sort(parDate)
      alentours = liste.length > 0
    }
  }
  const nom = mairie[0]?.commune_nom || w?.name || commune
  document.title = `Agenda · ${nom}`
  const items = liste.slice(0, max).map(e => {
    const d = new Date((e.debut < today ? today : e.debut) + 'T12:00:00')
    const aller = lienFourni ? lien : new URL(`./?reseau=${reseau}&src=encart-agenda&commune=${commune}&evenement=${encodeURIComponent(e.id)}`, location.href).toString()
    const desc = e.texte ? esc(e.texte.length > 160 ? e.texte.slice(0, 157).trimEnd() + '…' : e.texte) : ''
    const liens = `${appli(aller, `Comment y aller<span class="sr"> : ${esc(e.titre)}</span>`, 'w-link w-small')}${e.lien ? ` ${linkHtml(e.lien, `En savoir plus<span class="sr"> sur ${esc(e.titre)}</span>`, 'w-link w-small')}` : ''}`
    const ou = `${esc(e.lieu)}${e.km !== undefined ? `, ${esc(e.ville || e.commune_nom || '')} (${e.km < 1 ? 'moins de 1 km' : `${Math.round(e.km)} km`})` : ''}`
    const source = e.source ? `<p class="w-muted w-source">Source : ${esc(e.source)}${e.licence ? `, ${esc(e.licence)}` : ''}</p>` : ''
    if (grille) {
      // carte « billet » : talon daté (décoratif, la date complète est dans le texte), puis le détail
      const f = new Date(e.fin + 'T12:00:00')
      const jour = d.toLocaleDateString('fr-FR', { weekday: 'short' })
      return `<li class="w-carte">
      <div class="w-talon" aria-hidden="true">
        <b>${d.getDate()}</b><span>${esc(jour)}<br />${MOIS[d.getMonth()]}</span>
        ${e.fin !== e.debut ? `<small>→ ${f.getDate()} ${MOIS[f.getMonth()]}</small>` : ''}
      </div>
      <div class="w-carte-txt">
        ${e.cat_label ? `<p class="w-cat">${esc(e.cat_label)}</p>` : ''}
        <h2>${esc(e.titre)}</h2>
        <p class="w-quand">${esc(quandEvt(e, today))}</p>
        <p class="w-ou">${ou}${e.prix ? ` · <span class="w-prix">${esc(e.prix)}</span>` : ''}</p>
        ${desc ? `<p class="w-evt-desc">${desc}</p>` : ''}
        ${source}
        <p class="w-evt-liens">${liens}</p>
      </div>
    </li>`
    }
    return `<li class="w-evt">
      <span class="w-evt-date" aria-hidden="true"><b>${d.getDate()}</b>${MOIS[d.getMonth()]}</span>
      <div class="w-evt-txt">
        <h2>${esc(e.titre)}</h2>
        <p class="w-muted">${esc(quandEvt(e, today))} · ${ou}${e.prix ? ` · ${esc(e.prix)}` : ''}</p>
        ${desc ? `<p class="w-evt-desc">${desc}</p>` : ''}
        ${source}
        <p class="w-evt-liens">${liens}</p>
      </div>
    </li>`
  }).join('')
  const ics = new URL(`./contenus/${reseau}/agenda-${commune}.ics`, location.href).toString()
  root.innerHTML = `
    <header class="w-top"><h1>Agenda · ${esc(nom)}</h1>${liste.length > max ? `<p class="w-muted">${max} sur ${liste.length}</p>` : ''}</header>
    ${alentours ? `<p class="w-alentours">Rien de prévu à ${esc(nom)} pour le moment. <strong>Aux alentours :</strong></p>` : ''}
    ${items ? `<ul class="${grille ? 'w-grille' : 'w-evts'}">${items}</ul>` : '<p class="w-muted w-vide">Aucun événement à venir pour le moment.</p>'}
    <footer class="w-foot">
      ${appli(lien, 'Voir sur la carte', 'w-link')}
      <p class="w-muted w-credit">${alentours ? 'Événements publiés par les mairies et repris des agendas publics' : repris.length ? 'Événements publiés par la mairie et repris des agendas publics' : 'Événements publiés par la mairie'} · <a href="${esc(ics)}" rel="noopener">${alentours || repris.length ? 's’abonner aux événements de la mairie' : 's’abonner'} (calendrier iCal)</a> · <a href="./a-propos.html" target="_blank" rel="noopener">${BRAND.name}, service indépendant<span class="sr"> (nouvel onglet)</span></a>.</p>
    </footer>`
  root.removeAttribute('aria-busy')
}

async function main() {
  if (format === 'agenda' || format === 'grille') {
    try { await renderAgenda(format === 'grille') } catch {
      root.innerHTML = '<p class="w-muted">Agenda indisponible pour le moment.</p>'
      root.removeAttribute('aria-busy')
    }
    return
  }
  try {
    const [res, msg, lieux] = await Promise.all([fetch(`./data/${reseau}/widget-${commune}.json`, { cache: 'no-cache' }), contenu('messages.json'), contenu('lieux.json')])
    if (!res.ok) throw new Error(String(res.status))
    const data: WData = await res.json()
    messages = Array.isArray(msg?.messages) ? msg.messages : []
    if (lieux) {
      const masques = new Set((lieux.masques ?? []).filter((m: any) => m.commune === commune).map((m: any) => m.cle))
      // corrections de la mairie (nom, catégorie, position) appliquées par la même clé que le masquage
      const corr = new Map<string, any>((lieux.corrections ?? []).filter((c: any) => c.commune === commune).map((c: any) => [c.cle, c]))
      data.lieux = (data.lieux ?? []).filter(([n, , , lat, lon]) => !masques.has(`${n}|${lat.toFixed(5)}|${lon.toFixed(5)}`))
        .map(l => { const c = corr.get(`${l[0]}|${l[3].toFixed(5)}|${l[4].toFixed(5)}`); return c ? [c.nom ?? l[0], c.cat ?? l[1], l[2], c.lat ?? l[3], c.lon ?? l[4]] as typeof l : l })
      for (const a of lieux.ajouts ?? []) if (a.commune === commune || a.aussi?.some((x: any) => x.commune === commune)) data.lieux.push([a.nom, a.cat, a.cat, a.lat, a.lon])
    }
    draw(data)
    setInterval(() => draw(data), 30_000)
  } catch {
    root.innerHTML = `<h1 class="sr">Prochains départs</h1><p class="w-muted">Horaires indisponibles pour le moment. ${appli(lien, 'Ouvrir la carte')}</p>`
    root.removeAttribute('aria-busy')
  }
}
surveillerTypographie()
main()
