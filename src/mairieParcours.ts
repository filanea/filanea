// Espace mairie, rubrique « Parcours » : dessin d'itinéraires à pied et à vélo.
// Chargé à la demande (carte MapLibre) : les autres rubriques restent légères.
import { Map as MLMap, Marker, LngLatBounds, type GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import './mairieParcours.css'
import { detaillerFond } from './fondDetaille'
import { demander } from './typographie'

type LngLat = [number, number]
type Usage = 'pied' | 'velo' | 'mixte'
interface Troncon { coords: LngLat[]; libre: boolean; routes: string[] }
interface Photo { photo: string; legende: string }
interface Parcours { id?: string; nom: string; texte: string; usage: Usage; publie: boolean; verifie_le: string; etapes: LngLat[]; troncons: Troncon[]; coords?: LngLat[]; metres?: number; forme?: string; photos?: Photo[]; photo_credit?: string }
interface Lieu { nom: string; lat: number; lon: number }
export interface Outils {
  slug: string; nom: string
  api: <T = any>(path: string, opts?: { method?: string; body?: unknown }) => Promise<T>
  statut: (t: string) => void
  esc: (s: unknown) => string
  /** appelé sous la liste des parcours (balades reprises des sources publiques) */
  apres?: (el: HTMLElement) => void
  /** photo réduite et envoyée au serveur : renvoie son nom ; adresse d'une photo envoyée */
  envoyerPhoto: (f: File) => Promise<string>
  photoUrl: (nom: string) => string
}
const MAX_PHOTOS = 8

const USAGE: Record<Usage, string> = { pied: 'À pied', velo: 'À vélo', mixte: 'Les deux' }
const COULEUR: Record<Usage, string> = { pied: '#b45309', velo: '#047857', mixte: '#6d28d9' }
const metres = (a: LngLat, b: LngLat) => Math.hypot((b[0] - a[0]) * 111320 * Math.cos(a[1] * Math.PI / 180), (b[1] - a[1]) * 110540)
const longueur = (c: LngLat[]) => c.slice(1).reduce((s, p, i) => s + metres(c[i], p), 0)
const km = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`)
const temps = (m: number, u: Usage) => [u !== 'velo' && `${Math.max(1, Math.round(m / 1000 / 4 * 60))} min à pied`, u !== 'pied' && `${Math.max(1, Math.round(m / 1000 / 14 * 60))} min à vélo`].filter(Boolean).join(' · ')

let carte: MLMap | null = null
let sale = false
/** Dessin en cours non enregistré ? (à vérifier avant de changer de rubrique) */
export const modifie = () => sale
export function fermer() { carte?.remove(); carte = null; sale = false; document.removeEventListener('keydown', raccourci) }
let annuler: (() => void) | null = null
function raccourci(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !(e.target as HTMLElement).closest('input, textarea, select')) { e.preventDefault(); annuler?.() }
}
window.addEventListener('beforeunload', e => { if (sale) e.preventDefault() })

export async function vueParcours(vue: HTMLElement, o: Outils, message = '') {
  fermer()
  const { parcours } = await o.api<{ parcours: Parcours[] }>(`/communes/${o.slug}/parcours`)
  const e = o.esc
  vue.innerHTML = `
    <div class="p-tete"><p class="m-intro">Dessinez les trajets à pied et à vélo que vous conseillez. Une fois publiés, ils apparaissent sur la carte avec les arrêts de bus et les lieux qu'ils desservent.</p>
      <button class="m-btn primary" id="p-neuf">Dessiner un parcours</button></div>
    ${message ? `<p class="m-badge ok" role="status">${e(message)}</p>` : ''}
    ${parcours.length ? `<ul class="m-list m-card">${parcours.map(p => `<li class="m-item">${p.photos?.length ? `<img class="p-vignette" src="${e(o.photoUrl(p.photos[0].photo))}" alt="" />` : `<div class="p-trait ${p.usage}" aria-hidden="true"></div>`}<div class="t"><strong>${e(p.nom)}</strong>
      <span class="m-small m-muted"><span class="m-badge ${p.publie ? 'ok' : 'off'}">${p.publie ? 'Publié' : 'Brouillon'}</span>${USAGE[p.usage]} · ${km(p.metres ?? 0)} · ${temps(p.metres ?? 0, p.usage)}${p.photos?.length ? ` · ${p.photos.length} photo${p.photos.length > 1 ? 's' : ''}` : ''}</span></div>
      <div class="m-actions"><button class="m-btn small" data-edit="${p.id}">Modifier<span class="m-sr"> « ${o.esc(p.nom)} »</span></button><button class="m-btn small danger" data-del="${p.id}">Supprimer<span class="m-sr"> « ${o.esc(p.nom)} »</span></button></div></li>`).join('')}</ul>`
      : `<div class="m-empty"><span>Aucun parcours pour l'instant. Commencez par un trajet que vos habitants demandent : la mairie vers l'école, l'arrêt de bus, la voie verte.</span></div>`}
    <div id="p-imports"></div>`
  o.apres?.(vue.querySelector<HTMLElement>('#p-imports')!)
  vue.querySelector<HTMLButtonElement>('#p-neuf')!.onclick = () => editeur(vue, o)
  vue.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach(b => (b.onclick = () => editeur(vue, o, parcours.find(p => p.id === b.dataset.edit))))
  vue.querySelectorAll<HTMLButtonElement>('[data-del]').forEach(b => (b.onclick = async () => {
    const p = parcours.find(x => x.id === b.dataset.del)!
    if (!demander(`Supprimer « ${p.nom} » ? Il disparaîtra de la carte.`)) return
    try { await o.api(`/communes/${o.slug}/parcours/${p.id}`, { method: 'DELETE' }); vueParcours(vue, o, 'Parcours supprimé.') } catch (err) { o.statut((err as Error).message) }
  }))
}

async function editeur(vue: HTMLElement, o: Outils, p?: Parcours) {
  const { ajouts, osm } = await o.api<{ ajouts: Lieu[]; osm: (Lieu & { masque: boolean })[] }>(`/communes/${o.slug}/lieux`)
  const lieux: Lieu[] = [...ajouts, ...osm.filter(x => !x.masque)].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
  const e = o.esc
  let etapes: LngLat[] = p ? p.etapes.map(x => [...x] as LngLat) : []
  let troncons: Troncon[] = p ? p.troncons : []
  let usage: Usage = p?.usage ?? 'pied'
  let libre = false
  let calculs = 0
  let photos: Photo[] = (p?.photos ?? []).map(x => ({ ...x }))
  const dejaPubliees = new Set(photos.map(x => x.photo))
  const de = /^[aeiouyhàâéèêëîïôöûü]/i.test(o.nom) ? 'd’' : 'de '
  const passe: { etapes: LngLat[]; troncons: Troncon[] }[] = []
  vue.innerHTML = `
    <form class="p-atelier" id="p-form">
      <div class="p-carte-zone">
        <div id="p-carte" class="p-carte" role="group" aria-label="Carte de dessin"></div>
        <div class="p-outils" role="group" aria-label="Outils de dessin">
          <div class="p-seg"><button type="button" data-mode="chemins" aria-pressed="true">Suivre les chemins</button><button type="button" data-mode="libre" aria-pressed="false">Trait libre</button></div>
          <button type="button" class="p-outil" id="p-centre" title="Au clavier : déplacez la carte avec les flèches, puis ajoutez le point visé">Point au centre</button>
          <button type="button" class="p-outil" id="p-annuler" disabled>Annuler</button>
          <button type="button" class="p-outil" id="p-retour" disabled>Revenir au départ</button>
          <button type="button" class="p-outil" id="p-vider" disabled>Tout effacer</button>
        </div>
        <span class="p-mire" aria-hidden="true"></span>
        <p class="p-aide" id="p-aide"></p>
      </div>
      <div class="p-panneau">
        <div class="p-haut"><h2>${p?.id ? 'Modifier le parcours' : 'Nouveau parcours'}</h2><button class="m-btn small ghost" type="button" id="p-quitter">Fermer</button></div>
        <div class="p-bilan" aria-live="polite"><strong id="p-km"></strong><span id="p-temps"></span></div>
        <fieldset><legend>Pour qui ?</legend><div class="m-radio">${(Object.keys(USAGE) as Usage[]).map(u => `<label><input type="radio" name="usage" value="${u}"${u === usage ? ' checked' : ''} />${USAGE[u]}</label>`).join('')}</div></fieldset>
        <label class="m-field"><span>Nom</span><input type="text" name="nom" maxlength="80" required placeholder="Ex. : De la mairie au collège" value="${e(p?.nom ?? '')}" /></label>
        <label class="m-field"><span>Description <small>(facultatif)</small></span><textarea name="texte" maxlength="400" placeholder="Revêtement, passages à connaître, éclairage…">${e(p?.texte ?? '')}</textarea></label>
        <fieldset class="p-photos"><legend>Photos <small>(facultatif, ${MAX_PHOTOS} au plus)</small></legend>
          <p class="m-small m-muted">La première sert de vignette sur la carte. La légende décrit la photo à ceux qui ne la voient pas.</p>
          <ul class="p-galerie" id="p-galerie"></ul>
          <label class="m-field" id="p-ajout"><span>Ajouter des photos <small>(JPEG, PNG ou HEIC ; réduites avant l’envoi, position GPS retirée)</small></span><input type="file" id="p-photo" accept="image/*" multiple /></label>
          <div id="p-photos-plus" hidden>
            <label class="m-field"><span>Crédit affiché</span><input type="text" name="photo_credit" maxlength="80" placeholder="Mairie ${e(de + o.nom)}" value="${e(p?.photo_credit ?? '')}" /></label>
            <label class="m-check" id="p-droits-l"><input type="checkbox" id="p-droits" /> La mairie a le droit de publier ces photos : prises par ses services, ou avec l’accord écrit de leur auteur, et personne n’y est reconnaissable sans son accord.</label>
          </div>
        </fieldset>
        <div class="p-lieu"><label class="m-field"><span>Passer par un lieu</span><select id="p-lieu"><option value="">Choisir…</option>${lieux.map((l, i) => `<option value="${i}">${e(l.nom)}</option>`).join('')}</select></label><button type="button" class="m-btn" id="p-ajouter">Ajouter</button></div>
        <h3>Points du parcours</h3>
        <ol class="p-etapes" id="p-etapes"></ol>
        <div id="p-alerte" role="status"></div>
        <label class="m-field"><span>Vérifié sur le terrain le <small>(obligatoire pour publier)</small></span><input type="date" name="verifie_le" max="${new Date().toLocaleDateString('sv')}" value="${e(p?.verifie_le ?? '')}" /></label>
        <div class="m-actions p-fin"><button class="m-btn primary" type="submit" value="publie">${p?.publie ? 'Enregistrer et garder en ligne' : 'Publier'}</button><button class="m-btn" type="submit" value="brouillon">${p?.publie ? 'Retirer de la carte' : 'Enregistrer en brouillon'}</button></div>
      </div>
    </form>`
  const $ = <T extends HTMLElement>(s: string) => vue.querySelector(s) as T
  const f = $<HTMLFormElement>('#p-form')
  f.oninput = () => { sale = true }

  const m = carte = new MLMap({ container: $('#p-carte'), style: 'https://tiles.openfreemap.org/styles/positron', center: [6.1, 46.27], zoom: 14, attributionControl: false, doubleClickZoom: false })
  const credits = document.createElement('p')
  credits.className = 'p-credits'
  credits.innerHTML = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">contributeurs OpenStreetMap<span class="m-sr"> (nouvel onglet)</span></a> · <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap<span class="m-sr"> (nouvel onglet)</span></a>'
  $('.p-carte-zone').append(credits)
  let pret = false, marqueurs: Marker[] = [], glisse = false
  const complet = () => troncons.flatMap((t, i) => (i ? t.coords.slice(1) : t.coords))
  const retenir = () => { passe.push({ etapes: etapes.map(x => [...x] as LngLat), troncons: [...troncons] }); if (passe.length > 60) passe.shift(); sale = true }

  /** Calcule le tronçon k ; un calcul périmé (points déplacés entre-temps) est ignoré. */
  async function tracer(k: number, forceLibre = false) {
    const a = etapes[k], b = etapes[k + 1]
    const prov: Troncon = { coords: [a, b], libre: true, routes: [] }
    troncons[k] = prov
    if (forceLibre || metres(a, b) < 3) return
    calculs++; rendre()
    try {
      const r = await o.api<{ coords: LngLat[]; routes: string[] }>(`/communes/${o.slug}/trace`, { body: { usage, a, b } })
      const i = troncons.indexOf(prov)
      if (i >= 0) troncons[i] = { coords: [a, ...r.coords, b].filter((c, j, t) => !j || metres(c, t[j - 1]) > 0.5) as LngLat[], libre: false, routes: r.routes }
    } catch (err) { if (troncons.includes(prov)) o.statut(`${(err as Error).message} : tronçon tracé en ligne droite`) }
    finally { calculs--; if (carte === m) rendre() }
  }
  function ajouter(c: LngLat) { retenir(); etapes.push(c); if (etapes.length > 1) tracer(etapes.length - 2, libre); rendre() }
  function inserer(k: number, c: LngLat) {
    retenir(); const l = troncons[k].libre
    etapes.splice(k + 1, 0, c); troncons.splice(k, 1, { coords: [etapes[k], c], libre: true, routes: [] }, { coords: [c, etapes[k + 2]], libre: true, routes: [] })
    tracer(k, l); tracer(k + 1, l); rendre()
  }
  function retirer(k: number) {
    retenir(); etapes.splice(k, 1)
    if (k === 0) troncons.splice(0, 1)
    else if (k === etapes.length) troncons.pop()
    else { const l = troncons[k - 1].libre && troncons[k].libre; troncons.splice(k - 1, 2, { coords: [], libre: true, routes: [] }); tracer(k - 1, l) }
    rendre()
  }
  function deplacer(k: number, c: LngLat) {
    retenir(); etapes[k] = c
    const lp = troncons[k - 1]?.libre, ls = troncons[k]?.libre
    if (k > 0) tracer(k - 1, lp)
    if (k < etapes.length - 1) tracer(k, ls)
    rendre()
  }
  annuler = () => { const s = passe.pop(); if (s) { etapes = s.etapes; troncons = s.troncons; rendre() } }

  const nomDe = (c: LngLat, k: number) => { const l = lieux.map(x => ({ x, d: metres([x.lon, x.lat], c) })).sort((a, b) => a.d - b.d)[0]; return l && l.d < 60 ? l.x.nom : k === 0 ? 'Départ' : k === etapes.length - 1 ? 'Arrivée' : `Point ${k + 1}` }

  function rendre() {
    const c = complet(), L = longueur(c)
    $('#p-km').textContent = etapes.length < 2 ? '—' : km(L)
    $('#p-temps').textContent = calculs ? 'Calcul du chemin…' : etapes.length < 2 ? 'Distance et temps calculés ici' : temps(L, usage)
    $('#p-aide').textContent = !etapes.length ? 'Cliquez sur la carte pour placer le départ.' : etapes.length === 1 ? 'Cliquez pour placer le point suivant.' : 'Cliquez pour continuer. Glissez un point pour le déplacer, cliquez sur le trait pour en ajouter un.'
    ;($('#p-annuler') as HTMLButtonElement).disabled = !passe.length
    ;($('#p-retour') as HTMLButtonElement).disabled = etapes.length < 2 || metres(etapes[0], etapes[etapes.length - 1]) < 15
    ;($('#p-vider') as HTMLButtonElement).disabled = !etapes.length
    const foc = document.activeElement?.closest<HTMLElement>('[data-ret]')?.dataset.ret
    $('#p-etapes').innerHTML = etapes.map((x, k) => `<li><span>${e(nomDe(x, k))}${troncons[k]?.libre ? ' <small>puis trait libre</small>' : ''}</span><button type="button" class="m-btn small ghost" data-ret="${k}" aria-label="Retirer ${e(nomDe(x, k))}">Retirer</button></li>`).join('') || '<li class="vide">Aucun point. Cliquez sur la carte ou choisissez un lieu ci-dessus.</li>'
    vue.querySelectorAll<HTMLButtonElement>('[data-ret]').forEach(b => (b.onclick = () => retirer(Number(b.dataset.ret))))
    if (foc) vue.querySelector<HTMLElement>(`[data-ret="${Math.min(Number(foc), etapes.length - 1)}"]`)?.focus()
    const parRoute = new Map<string, number>()
    for (const r of troncons.flatMap(t => t.routes)) { const x = r.match(/^(.+) \((\d+) m\)$/); if (x) parRoute.set(x[1], (parRoute.get(x[1]) ?? 0) + Number(x[2])) }
    const routes = [...parRoute].map(([n, d]) => `la ${n} sur ${km(d)}`)
    $('#p-alerte').innerHTML = routes.length ? `<p class="p-alerte"><strong>Ce tracé emprunte ${routes.map(e).join(', ')}.</strong> Vérifiez qu'un trottoir ou une piste y existe, ou déplacez un point pour l'éviter.</p>` : ''
    if (!pret) return
    ;(m.getSource('trace') as GeoJSONSource).setData({ type: 'FeatureCollection', features: troncons.map((t, k) => ({ type: 'Feature', properties: { k, libre: t.libre, couleur: COULEUR[usage] }, geometry: { type: 'LineString', coordinates: t.coords } })) })
    if (glisse) return
    marqueurs.forEach(x => x.remove())
    marqueurs = etapes.map((x, k) => {
      const d = document.createElement('div')
      d.className = `p-point${k === 0 ? ' depart' : k === etapes.length - 1 ? ' arrivee' : ''}`
      d.style.setProperty('--c', COULEUR[usage])
      d.setAttribute('aria-hidden', 'true') // la liste des points est l'équivalent accessible
      const mk = new Marker({ element: d, draggable: true }).setLngLat(x).addTo(m)
      mk.on('dragstart', () => { glisse = true })
      mk.on('dragend', () => { glisse = false; const q = mk.getLngLat(); deplacer(k, [q.lng, q.lat]) })
      d.addEventListener('click', ev => ev.stopPropagation())
      return mk
    })
  }
  m.on('load', () => {
    detaillerFond(m)
    m.addSource('lieux', { type: 'geojson', data: { type: 'FeatureCollection', features: lieux.map(l => ({ type: 'Feature', properties: { nom: l.nom }, geometry: { type: 'Point', coordinates: [l.lon, l.lat] } })) } })
    m.addSource('trace', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
    const rond = { 'line-cap': 'round', 'line-join': 'round' } as const
    m.addLayer({ id: 'trace-halo', type: 'line', source: 'trace', layout: rond, paint: { 'line-color': '#fff', 'line-width': 11 } })
    m.addLayer({ id: 'trace', type: 'line', source: 'trace', filter: ['!', ['get', 'libre']], layout: rond, paint: { 'line-color': ['get', 'couleur'], 'line-width': 6 } })
    m.addLayer({ id: 'trace-libre', type: 'line', source: 'trace', filter: ['get', 'libre'], layout: rond, paint: { 'line-color': ['get', 'couleur'], 'line-width': 6, 'line-dasharray': [1, 1.8] } })
    m.addLayer({ id: 'lieux', type: 'circle', source: 'lieux', paint: { 'circle-radius': 4, 'circle-color': '#3348d6', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } })
    m.addLayer({ id: 'lieux-nom', type: 'symbol', source: 'lieux', minzoom: 14, layout: { 'text-field': ['get', 'nom'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-offset': [0, 0.9], 'text-anchor': 'top' }, paint: { 'text-color': '#2638b0', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } })
    pret = true
    m.on('click', ev => {
      const t = m.queryRenderedFeatures([[ev.point.x - 6, ev.point.y - 6], [ev.point.x + 6, ev.point.y + 6]], { layers: ['trace-halo'] })[0]
      const c: LngLat = [ev.lngLat.lng, ev.lngLat.lat]
      if (t) inserer(t.properties!.k as number, c); else ajouter(c)
    })
    m.on('mousemove', ev => { m.getCanvas().style.cursor = m.queryRenderedFeatures(ev.point, { layers: ['trace-halo'] }).length ? 'copy' : 'crosshair' })
    const b = new LngLatBounds()
    ;(p ? complet() : lieux.map(l => [l.lon, l.lat] as LngLat)).forEach(x => b.extend(x))
    if (!b.isEmpty()) m.fitBounds(b, { padding: 60, maxZoom: 16, duration: 0 })
    rendre()
  })
  vue.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(b => (b.onclick = () => { libre = b.dataset.mode === 'libre'; vue.querySelectorAll('[data-mode]').forEach(x => x.setAttribute('aria-pressed', String(x === b))) }))
  $('#p-annuler').onclick = () => annuler?.()
  // sans souris : la mire marque le centre de la carte, que les flèches déplacent ; le bouton y pose un point
  $('#p-centre').onclick = () => { const c = m.getCenter(); ajouter([c.lng, c.lat]) }
  $('#p-retour').onclick = () => ajouter([...etapes[0]] as LngLat)
  $('#p-vider').onclick = () => { retenir(); etapes = []; troncons = []; rendre() }
  $('#p-ajouter').onclick = () => { const s = $<HTMLSelectElement>('#p-lieu'); if (s.value === '') return; const l = lieux[Number(s.value)]; ajouter([l.lon, l.lat]); m.easeTo({ center: [l.lon, l.lat] }); s.value = '' }
  vue.querySelectorAll<HTMLInputElement>('[name=usage]').forEach(r => (r.onchange = () => {
    const avant = usage; usage = r.value as Usage
    // le chemin conseillé diffère entre marche et vélo : on recalcule ce qui suit les chemins
    if ((avant === 'velo') !== (usage === 'velo') && etapes.length > 1) { retenir(); troncons = [...troncons]; troncons.forEach((t, k) => { if (!t.libre) tracer(k) }) }
    rendre()
  }))
  function rendrePhotos() {
    const g = $('#p-galerie')
    g.innerHTML = photos.map((x, k) => `<li class="p-ph">
      <img src="${e(o.photoUrl(x.photo))}" alt="" />
      <div class="p-ph-txt">
        ${k === 0 ? '<span class="m-badge ok">Vignette</span>' : `<button type="button" class="m-btn small ghost" data-premier="${k}">Mettre en vignette<span class="m-sr"> la photo ${k + 1}</span></button>`}
        <label class="m-sr" for="p-leg-${k}">Légende de la photo ${k + 1}</label>
        <input type="text" id="p-leg-${k}" data-leg="${k}" maxlength="120" placeholder="Légende, ex. : le lavoir de Collex" value="${e(x.legende)}" />
        <button type="button" class="m-btn small ghost" data-ret-photo="${k}">Retirer<span class="m-sr"> la photo ${k + 1}</span></button>
      </div></li>`).join('')
    g.querySelectorAll<HTMLInputElement>('[data-leg]').forEach(i => (i.oninput = () => { photos[Number(i.dataset.leg)].legende = i.value }))
    g.querySelectorAll<HTMLButtonElement>('[data-premier]').forEach(b => (b.onclick = () => { const k = Number(b.dataset.premier); photos.unshift(...photos.splice(k, 1)); sale = true; rendrePhotos(); $<HTMLButtonElement>('#p-galerie [data-ret-photo="0"]').focus() }))
    g.querySelectorAll<HTMLButtonElement>('[data-ret-photo]').forEach(b => (b.onclick = () => { photos.splice(Number(b.dataset.retPhoto), 1); sale = true; rendrePhotos(); $('#p-photo').focus() }))
    $('#p-ajout').hidden = photos.length >= MAX_PHOTOS
    $('#p-photos-plus').hidden = !photos.length
    $('#p-droits-l').hidden = !photos.some(x => !dejaPubliees.has(x.photo))
  }
  $<HTMLInputElement>('#p-photo').onchange = async ev => {
    const input = ev.target as HTMLInputElement
    const fichiers = [...(input.files ?? [])].slice(0, MAX_PHOTOS - photos.length)
    for (const [i, fi] of fichiers.entries()) {
      try {
        o.statut(`Envoi de la photo ${i + 1} sur ${fichiers.length}…`)
        const nom = await o.envoyerPhoto(fi)
        if (!photos.some(x => x.photo === nom)) photos.push({ photo: nom, legende: '' })
        sale = true; rendrePhotos()
      } catch (err) { o.statut(`${fi.name} : ${(err as Error).message || 'photo illisible, essayez une autre image.'}`); input.value = ''; return }
    }
    input.value = ''
    o.statut(fichiers.length > 1 ? 'Photos prêtes : ajoutez une légende, cochez la case des droits, puis enregistrez.' : 'Photo prête : ajoutez une légende, cochez la case des droits, puis enregistrez.')
  }
  rendrePhotos()
  $('#p-quitter').onclick = () => { if (!sale || demander('Fermer sans enregistrer vos modifications ?')) vueParcours(vue, o) }
  f.onsubmit = async ev => {
    ev.preventDefault()
    const publie = ((ev as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'publie'
    if (calculs) return o.statut('Un instant : le chemin est en cours de calcul.')
    if (etapes.length < 2) return o.statut('Placez au moins un départ et une arrivée.')
    const d = new FormData(f)
    if (publie && !d.get('verifie_le')) { o.statut('Indiquez la date de vérification sur le terrain, ou enregistrez en brouillon.'); $<HTMLInputElement>('[name=verifie_le]').focus(); return }
    if (!$('#p-droits-l').hidden && !$<HTMLInputElement>('#p-droits').checked) { o.statut('Cochez la case qui confirme le droit de publier les photos.'); $<HTMLInputElement>('#p-droits').focus(); return }
    const r5 = (c: LngLat): LngLat => [Math.round(c[0] * 1e6) / 1e6, Math.round(c[1] * 1e6) / 1e6]
    const body = { nom: String(d.get('nom')).trim(), texte: String(d.get('texte')).trim(), usage, publie, verifie_le: d.get('verifie_le'), etapes: etapes.map(r5), troncons: troncons.map(t => ({ ...t, coords: t.coords.map(r5) })),
      photos: photos.map(x => ({ photo: x.photo, legende: x.legende.trim() })), photo_credit: String(d.get('photo_credit') ?? '').trim(), photos_droits: $<HTMLInputElement>('#p-droits').checked }
    try {
      await o.api(`/communes/${o.slug}/parcours${p?.id ? '/' + p.id : ''}`, { method: p?.id ? 'PUT' : 'POST', body })
      vueParcours(vue, o, publie ? `« ${body.nom} » est publié sur la carte.` : `« ${body.nom} » est enregistré en brouillon.`)
    } catch (err) { o.statut((err as Error).message) }
  }
  document.addEventListener('keydown', raccourci)
  rendre()
  f.scrollIntoView({ block: 'start' })
}
