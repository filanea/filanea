import { BRAND } from './brand'
// Espace mairie : messages d'info trafic, lieux utiles, statistiques et code de l'encart.
// Parle au serveur mairie/serveur.py (/api/mairie/…). Pas de bibliothèque : DOM et fetch.
import './mairie.css'
import { demander, surveillerTypographie } from './typographie'
import { PICTOS, PICTO_CATEGORIE, pastilleSvg, tracePicto, type Forme } from './pictos'
import { contrasteBlanc, couleurLisible, peintureAmbiance, PREREGLAGES, type Ambiance, type CarteCommune, type Couche, type Fond } from './couleurCommune'

/** espace de gestion : une commune, ou une intercommunalité (ses contenus à elle, et l'activation de ses communes) */
type Commune = { slug: string; nom: string; territoire: string; genre?: 'commune' | 'agglo' }
/** identité de la commune (rubrique « Identité ») : nom affiché, couleur, logo (contenus/<territoire>/logos/), message d'accueil */
type Icones = { forme: Forme; cats: Record<string, { couleur?: string; picto?: string }> }
type Accueil = { texte?: string; lien?: string; intitule?: string }
type Identite = { nom?: string; couleur?: string; logo?: string; carte?: Partial<CarteCommune>; icones?: Partial<Icones>; accueil?: Accueil }
/** longueur maximale du message d'accueil (même limite que le serveur) */
const ACCUEIL_MAX = 200
type Moi = { email: string; nom: string; communes: Commune[] }
type Ligne = { code: string; nom: string; couleur: string; texte: string }
type Contexte = { slug: string; nom: string; genre: 'commune' | 'agglo'; commune_ban: string; territoire: string; reseau: string; bbox: number[]; center: [number, number] | null; lignes: Ligne[]; arrets: string[]; categories: { id: string; label: string; color?: string }[]; couches: { id: string; label: string; color: string; picto: string; pratique: boolean }[]; evt_categories: { id: string; label: string }[]; genes: { id: string; label: string }[]
  /** ce que la commune a déjà fait (rubrique « Bien démarrer ») */
  progres: { lieux: number; evenements: number; messages: number }
  /** proposition des corrections à OpenStreetMap ouverte sur ce serveur */
  osm_envoi: boolean
  /** options de l'espace (agenda, balades, travaux et couches, salles) : retirée, sa rubrique disparaît */
  modules: Record<string, boolean>
  /** compte de l'équipe Filanea : règle les options (rubrique « Options ») */
  filanea: boolean
  /** équipements proposés pour une salle à louer (identifiant → libellé) */
  equipements_salle: Record<string, string> }
type Evenement = { id?: string; doublon?: string; titre: string; texte: string; cat: string; debut: string; fin: string; heure_debut: string; heure_fin: string; lieu: string; adresse: string; lat: number; lon: number; prix: string; lien: string; publie: boolean; modifie?: string; photo?: string; photo_credit?: string }
type Message = { id?: string; titre: string; texte: string; debut: string; fin: string; gravite: 'info' | 'perturbation' | 'alerte'; lignes: string[]; arrets: string[]; lien: string; modifie?: string; auteur?: string; notifie?: string; notifier?: boolean }
type ChampsSalle = { a_louer?: boolean; capacite?: number; tarifs?: string; reglement?: string; reservation?: string; equipements?: string[] }
type Lieu = { id?: string; doublon?: string; nom: string; cat: string; lat: number; lon: number; adresse: string; horaires: string; tel: string; web: string; description?: string; photo?: string; photo_credit?: string; nouveau_jusqu?: string } & ChampsSalle
type Correction = { nom?: string; cat?: string; lat?: number; lon?: number; horaires?: string; tel?: string; web?: string; description?: string; photo?: string; photo_credit?: string; nouveau_jusqu?: string; modifie?: string } & ChampsSalle
type Osm = { cle: string; nom: string; cat: string; type: string; lat: number; lon: number; horaires: string; tel: string; web: string; details?: string[]; masque: boolean; correction?: Correction | null
  /** correction à proposer à OpenStreetMap : texte de la note ; dernière note envoyée (état OSM : open, closed, hidden) */
  note_texte?: string; note?: { note: number; envoye: string; statut: string; ferme: string; a_jour: boolean } }
type Travaux = { id?: string; doublon?: string; titre: string; texte: string; gene: string; gene_label?: string; debut: string; fin: string; lat: number; lon: number; adresse: string; lien: string; modifie?: string; troncon?: [number, number][]; rue?: string }
/** couche libre de la commune (composteurs, boîtes à livres…) : ses points sont des lieux de la mairie, de catégorie « couche-<id> » */
type CoucheLibre = { id?: string; nom: string; picto: string; couleur: string; pratique: boolean; modifie?: string }
type Marche = { id?: string; doublon?: string; nom: string; jours: number[]; heure_debut: string; heure_fin: string; mois_debut: number | null; mois_fin: number | null; lat: number; lon: number; adresse: string; produits: string; modifie?: string }
type Importe = { id: string; origine?: 'site' | 'datatourisme'; position?: string; titre?: string; nom?: string; debut?: string; fin?: string; lieu?: string; cat_label?: string; usage?: string; metres?: number; trace?: boolean; gene_label?: string; adresse?: string; source: string; lien: string; choix: '' | 'masque' | 'avant' }
/** commune membre de l'intercommunalité (rubrique « Communes ») ; slug vide tant qu'elle n'est pas active */
type Membre = { insee: string; nom: string; slug: string; par_agglo: boolean; comptes: number; affichages: number; encart: boolean; agenda?: EtatAgendaSite }
type TypeConsultation = 'lieu' | 'evenement' | 'balade' | 'itineraire' | 'recherche'
type Stats = { mois: string; jours: { jour: string; affichages: number }[]; historique: { mois: string; affichages: number; clics: number }[]; formats: [string, number][]; sites: [string, number][]; appareils: [string, number][]
  /** bilan d'usage : ce qu'ont ouvert les habitants sur la carte de la commune (vide si la commune n'a pas de code INSEE) */
  consultations?: { top: Record<TypeConsultation, [string, number][]>; totaux: Record<TypeConsultation, number>; seuil_recherche: number } | Record<string, never> }

const app = document.getElementById('m-app')!
const compteEl = document.getElementById('m-compte')!
const statutEl = document.getElementById('m-statut')!
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = app) => root.querySelector(sel) as T
const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = app) => [...root.querySelectorAll(sel)] as T[]
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const auj = () => iso(new Date())

// image tout juste envoyée (logo, photo) : le serveur de développement met un instant à la servir et renvoie une page
// à la place ; l'aperçu réessaie quelques fois au lieu de rester cassé (les événements d'erreur ne remontent qu'en capture)
document.addEventListener('error', e => {
  const img = e.target
  if (!(img instanceof HTMLImageElement) || !img.src.includes('/contenus/')) return
  const n = Number(img.dataset.reprise ?? 0)
  if (n >= 4) return
  img.dataset.reprise = String(n + 1)
  setTimeout(() => { const u = new URL(img.src); u.searchParams.set('r', String(n + 1)); img.src = u.href }, 300 * (n + 1))
}, true)
const fmtDate = (s: string) => new Date(s + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' })
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const fmtMois = (m: string) => { const [y, k] = m.split('-').map(Number); return `${MOIS[k - 1]} ${y}` }

const ICONES: Record<string, string> = {
  alert: 'M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.8-7 11-7 11Zm0-8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  trace: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm12-10a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM6 15V9a3 3 0 0 1 6 0v6a3 3 0 0 0 6 0V9',
  chart: 'M4 20V10m6 10V4m6 16v-7m4 7H3',
  code: 'm9 18-6-6 6-6m6 0 6 6-6 6',
  check: 'M20 6 9 17l-5-5',
  clock: 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  bus: 'M6 17h12M6 17v2m12-2v2M5 6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v11H5V6Zm0 5h14M8 14h.01M16 14h.01',
  mail: 'M4 6h16v12H4V6Zm0 0 8 7 8-7',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  click: 'M9 9l11 4-5 2-2 5-4-11ZM5 3v3M3 5h3M3.5 9.5 5 8M9.5 3.5 8 5',
  percent: 'M19 5 5 19M7 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  info: 'M12 16v-4m0-4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  palette: 'M12 21a9 9 0 1 1 9-9c0 2-1.5 3-3.5 3H16a2 2 0 0 0-1.4 3.4c.6.6.4 2.6-2.6 2.6ZM7.5 11.5h.01M10 7.5h.01M15 7.5h.01M17.5 11.5h.01',
  chantier: 'M4 20h16M7 20 11 4h2l4 16M8.6 14h6.8M9.8 9h4.4',
  x: 'M18 6 6 18M6 6l12 12',
  plus: 'M12 5v14M5 12h14',
  reglages: 'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1M15 4v4M9 10v4M17 16v4',
  agents: 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm13 9v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8',
  agenda: 'M8 3v4m8-4v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 8h2m4 0h2m-8 4h2',
}
// application des voyageurs, ouverte sur la commune choisie : l'application la reconnaît à son code INSEE
// (data/communes.json) ; à défaut, sur son territoire
const appliHref = () => `./?reseau=${encodeURIComponent(commune.territoire)}`
type CommuneAppli = [string, string, string[], string]
let listeCommunes: Promise<CommuneAppli[]> | null = null
async function majLienAppli() {
  const a = document.querySelector<HTMLAnchorElement>('#m-voir')
  if (!a) return
  a.href = appliHref()
  const liste = await (listeCommunes ??= fetch('./data/communes.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : { communes: [] })).then(d => (d.communes ?? []) as CommuneAppli[]).catch((): CommuneAppli[] => []))
  const c = liste.find(x => x[3] === commune.territoire && sansAccent(x[1]) === sansAccent(commune.nom))
  if (c) a.href = `./?reseau=${encodeURIComponent(commune.territoire)}&commune=${encodeURIComponent(c[0])}`
}
/** Contenu recoupant celui d'une commune voisine du territoire (explication du serveur) : « déjà publié » en alerte, « aussi publié » en information. */
const doublon = (d?: string) => (d ? `<span class="m-small m-doublon${d.startsWith('Déjà') ? ' warn' : ''}">${esc(d)}</span>` : '')
const ic = (n: string, cls = '') => `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONES[n]}"/></svg>`
const vide = (n: string, t: string) => `<div class="m-empty">${ic(n, 'lg')}<span>${t}</span></div>`

let tStatut = 0
function statut(t: string) {
  // un temps après : si le tiroir se ferme dans la foulée (enregistrement réussi), c'est la page qui l'annonce ;
  // s'il reste ouvert (erreur), le message s'affiche aussi dans le tiroir, le reste de la page étant inerte
  setTimeout(() => {
    const tiroir = document.querySelector<HTMLElement>('dialog[open] .m-statut')
    const els = tiroir ? [statutEl, tiroir] : [statutEl]
    for (const el of els) { el.textContent = t; el.classList.add('on') }
    clearTimeout(tStatut); tStatut = window.setTimeout(() => els.forEach(el => el.classList.remove('on')), 3500)
  })
}
/** Libellé de bouton raccourci sur écran étroit ; le nom complet (qui contient le court) reste lu par les lecteurs d'écran. */
const libelle = (long: string, court: string) => `<span class="m-lib-long">${long}</span><span class="m-lib-court" aria-hidden="true">${court}</span>`
/** Ferme le tiroir aussitôt, sans attendre que la rubrique soit redessinée. */
const fermerTiroir = () => document.querySelector<HTMLDialogElement>('dialog.m-panneau[open]')?.close()

async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`/api/mairie${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'), credentials: 'same-origin',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined,
  })
  const d = await r.json().catch(() => ({}))
  if (r.status === 401) { connexion(); throw new Error(d.erreur ?? 'non connecté') }
  if (!r.ok) throw new Error(d.erreur ?? `erreur ${r.status}`)
  return d as T
}

// ------------------------------------------------------------------ connexion

/** Titre de l'onglet du navigateur : la rubrique ouverte, puis la commune. */
const titrePage = (...x: (string | undefined)[]) => { document.title = [...x.filter(Boolean), 'Espace mairie', BRAND.name].join(' · ') }

function connexion(info?: string) {
  titrePage('Connexion')
  compteEl.innerHTML = ''
  lienExport()
  app.innerHTML = `
    <div class="m-login-wrap">
      <div class="m-login-aside">
        <p class="m-login-titre">La carte de votre commune, tenue par vous</p>
        <ul>
          <li>${ic('alert')}<span><strong>Prévenez vos habitants</strong>Travaux, route barrée, alerte : votre message s'affiche sur la carte et sur votre site.</span></li>
          <li>${ic('pin')}<span><strong>Faites vivre la carte</strong>Événements, balades, lieux : chacun avec son « Comment y aller » en bus, à pied ou à vélo.</span></li>
          <li>${ic('chart')}<span><strong>Suivez l'usage</strong>Affichages de votre encart et clics vers la carte, sans cookie ni donnée personnelle.</span></li>
        </ul>
        <div class="m-tiles" aria-hidden="true">${'<i></i>'.repeat(6)}</div>
      </div>
      <section class="m-login" aria-labelledby="t-cnx">
        <h1 id="t-cnx" tabindex="-1">Espace mairie</h1>
        <p class="m-muted">Connectez-vous avec l'adresse e-mail enregistrée pour votre mairie.</p>
        ${info ? `<p class="m-badge ok" role="status">${esc(info)}</p>` : ''}
        <form id="f-cnx">
          <label class="m-field"><span>Adresse e-mail de la mairie</span><input type="email" name="email" required autocomplete="email" placeholder="accueil@mairie-exemple.fr" /></label>
          <button class="m-btn primary" type="submit">${ic('mail')}Recevoir un lien de connexion</button>
        </form>
        <p class="m-small m-muted">Pas de mot de passe : un lien valable 15 minutes vous est envoyé par e-mail. Votre adresse doit avoir été enregistrée par l'équipe ${esc(BRAND.name)}.</p>
      </section>
    </div>`
  if (info) $('#t-cnx').focus() // déconnexion ou lien expiré : le bouton utilisé a disparu
  $<HTMLFormElement>('#f-cnx').onsubmit = async e => {
    e.preventDefault()
    const email = (new FormData(e.target as HTMLFormElement).get('email') as string).trim()
    try {
      await api('/connexion', { body: { email } })
      app.innerHTML = `<section class="m-card m-login" style="max-width:560px;margin:32px auto"><div class="m-done"><span class="m-done-ic">${ic('mail')}</span><div>
        <h1 tabindex="-1" id="t-envoi">Vérifiez votre messagerie</h1>
        <p>Si l'adresse <strong>${esc(email)}</strong> est enregistrée, un lien de connexion vient de lui être envoyé. Il est valable 15 minutes.</p>
        <p class="m-small m-muted">Rien reçu après quelques minutes ? Regardez dans les indésirables, puis <a href="./mairie.html">recommencez</a> ou écrivez à ${esc(BRAND.contact)}.</p></div></div></section>`
      titrePage('Lien envoyé')
      $('#t-envoi').focus() // le bouton qui avait le focus a disparu : la suite est lue d'ici
    } catch (err) { statut((err as Error).message) }
  }
}

// ------------------------------------------------------------------ espace

let moi: Moi
let commune: Commune
let ctx: Contexte
let onglet: 'aide' | 'messages' | 'lieux' | 'evenements' | 'couches' | 'parcours' | 'stats' | 'encart' | 'identite' | 'agents' | 'communes' | 'options' = 'messages'
/** option de l'espace active (toutes le sont par défaut) */
const option = (m: string) => ctx?.modules?.[m] !== false
/** rubriques (et leurs questions d'aide, leur étape des premiers pas) qui dépendent d'une option */
const ONGLET_OPTION: Record<string, string> = { evenements: 'evenements', parcours: 'parcours', couches: 'couches' }
const ongletOuvert = (k: string) => !ONGLET_OPTION[k] || option(ONGLET_OPTION[k])
/** espace d'une intercommunalité : ni encart, ni identité, ni contenus importés à trier (ceux des communes) */
const estAgglo = () => ctx?.genre === 'agglo'
/** section de l'aide à montrer à l'ouverture de la rubrique (lien « Aide » d'une rubrique) */
let aideCible = ''
let identite: Identite = {}
const logoUrl = (n: string) => `./contenus/${ctx.territoire}/logos/${n}`

async function demarrer() {
  const m = location.hash.match(/jeton=([A-Za-z0-9_-]+)/)
  if (m) {
    history.replaceState(null, '', location.pathname) // le jeton ne reste ni dans l'adresse ni dans l'historique
    try { await api('/session', { body: { jeton: m[1] } }) } catch (e) { return connexion((e as Error).message) }
  }
  try { moi = await api<Moi>('/moi') } catch { return }
  if (!moi.communes.length) { app.innerHTML = `<p>Aucune commune n'est rattachée à ce compte. Écrivez à ${esc(BRAND.contact)}.</p>`; return }
  const choix = localStorage.getItem('maillage-mairie-commune')
  commune = moi.communes.find(c => c.slug === choix) ?? moi.communes[0]
  compteEl.innerHTML = `
    ${moi.communes.length > 1 ? `<label><span class="m-sr">Commune</span><select id="m-commune">${moi.communes.map(c => `<option value="${c.slug}"${c.slug === commune.slug ? ' selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></label>` : ''}
    <span class="m-avatar" aria-hidden="true">${esc((moi.nom || moi.email).replace(/^(mairie|ville|commune)\s+(d'|de\s+|du\s+)?/i, '').slice(0, 1).toUpperCase())}</span><span class="m-email">${esc(moi.email)}</span>
    <a class="m-btn small m-voir" id="m-voir" href="${appliHref()}" target="_blank" rel="noopener">${ic('eye')}<span class="m-voir-txt">Voir la carte</span><span class="m-sr"> des habitants (nouvel onglet)</span></a>
    <button class="m-btn small" id="m-deco">Se déconnecter</button>`
  $('#m-deco', compteEl).onclick = async () => { await api('/deconnexion', { body: {} }).catch(() => {}); connexion('Vous êtes déconnecté.') }
  const sel = $<HTMLSelectElement>('#m-commune', compteEl)
  majLienAppli()
  if (sel) sel.onchange = () => { if (!quitterDessin()) { sel.value = commune.slug; return }; commune = moi.communes.find(c => c.slug === sel.value)!; localStorage.setItem('maillage-mairie-commune', commune.slug); majLienAppli(); charger() }
  charger()
}

let enCours = 0, affichagesMois = 0, encartVu = false
async function charger() {
  ctx = await api<Contexte>(`/communes/${commune.slug}/contexte`)
  if (estAgglo()) {
    identite = {}
    enCours = (await api<{ messages: Message[] }>(`/communes/${commune.slug}/messages`).catch(() => ({ messages: [] as Message[] }))).messages.filter(x => x.debut <= auj() && x.fin >= auj()).length
    onglet = 'communes'
    return rendre()
  }
  const [m, st, id] = await Promise.all([
    api<{ messages: Message[] }>(`/communes/${commune.slug}/messages`).catch(() => ({ messages: [] as Message[] })),
    api<Stats>(`/communes/${commune.slug}/stats?mois=${auj().slice(0, 7)}`).catch(() => null),
    api<{ identite: Identite }>(`/communes/${commune.slug}/identite`).catch(() => ({ identite: {} })),
  ])
  identite = id.identite
  enCours = m.messages.filter(x => x.debut <= auj() && x.fin >= auj()).length
  affichagesMois = st ? st.jours.reduce((a, j) => a + j.affichages, 0) : 0
  encartVu = !!st?.historique.some(x => x.affichages > 0)
  // tant que les premiers pas ne sont pas faits, l'espace s'ouvre sur « Bien démarrer » (sauf si la mairie l'a écarté)
  onglet = etapes().some(e => !e.fait) && localStorage.getItem(`maillage-mairie-demarrer-${commune.slug}`) !== 'non' ? 'aide' : 'messages'
  rendre()
}

/** Agents de l'espace : la mairie donne et retire elle-même l'accès (l'équipe Filanea n'y figure pas). Pas de mot de
 *  passe : l'agent ajouté reçoit un e-mail qui lui dit où se connecter, puis demande son lien de connexion. */
async function vueAgents(vue: HTMLElement) {
  type Agent = { email: string; nom: string }
  const { agents, moi, max } = await api<{ agents: Agent[]; moi: string; max: number }>(`/communes/${commune.slug}/agents`)
  vue.innerHTML = `
    <section class="m-card" aria-labelledby="t-agents">
      <h2 id="t-agents" tabindex="-1">${ic('agents')}Agents ${esc(deNom(ctx.nom))} <span class="m-count">${agents.length}</span></h2>
      <p class="m-intro">Les personnes qui peuvent publier sur la carte. Chacune se connecte avec sa propre adresse e-mail, sans mot de passe. Retirez l’accès d’un agent qui quitte la mairie : il ne peut plus se connecter, ses publications restent.</p>
      <ul class="m-list">${agents.map(x => `<li class="m-item"><div class="t"><strong>${esc(x.nom || x.email)}</strong><span class="m-small m-muted">${esc(x.email)}${x.email === moi ? ' · vous' : ''}</span></div>
        ${x.email === moi ? '' : `<div class="m-actions"><button class="m-btn small" type="button" data-retirer="${esc(x.email)}">Retirer l’accès<span class="m-sr"> : ${esc(x.nom || x.email)}</span></button></div>`}</li>`).join('')}</ul>
    </section>
    <section class="m-card" aria-labelledby="t-ajout">
      <h2 id="t-ajout">${ic('plus')}Donner accès à un agent</h2>
      ${agents.length >= max ? `<p class="m-small">${max} agents au plus par espace : retirez d’abord un compte qui ne sert plus.</p>` : `
      <form id="f-agent" novalidate>
        <div class="m-row">
          <label class="m-field"><span>Adresse e-mail professionnelle</span><input type="email" name="email" required autocomplete="off" spellcheck="false" maxlength="200" placeholder="prenom.nom@mairie-exemple.fr" aria-describedby="agent-etat" /></label>
          <label class="m-field"><span>Nom affiché <small>(facultatif)</small></span><input type="text" name="nom" maxlength="80" placeholder="Accueil de la mairie" /></label>
        </div>
        <p id="agent-etat" class="m-small" role="status"></p>
        <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}Donner accès</button></div>
        <p class="m-small m-muted">L’agent reçoit un e-mail qui lui indique où se connecter. Préférez une adresse nominative ou de service de la mairie, jamais une adresse personnelle.</p>
      </form>`}
    </section>`
  $$<HTMLButtonElement>('[data-retirer]', vue).forEach(b => (b.onclick = async () => {
    const email = b.dataset.retirer!
    if (!demander(`Retirer l’accès de ${email} ? Il ne pourra plus se connecter à cet espace.`)) return
    try {
      await api(`/communes/${commune.slug}/agents`, { method: 'POST', body: { retirer: email } })
      statut(`Accès retiré : ${email}.`)
      await vueAgents(vue)
      $<HTMLElement>('#t-agents', vue)?.focus()
    } catch (err) { statut((err as Error).message) }
  }))
  const f = $<HTMLFormElement>('#f-agent', vue)
  if (!f) return
  const inp = f.elements.namedItem('email') as HTMLInputElement
  inp.oninput = () => inp.removeAttribute('aria-invalid')
  f.onsubmit = async ev => {
    ev.preventDefault()
    const email = inp.value.trim().toLowerCase(), nom = (f.elements.namedItem('nom') as HTMLInputElement).value.trim()
    const refus = (m: string) => { inp.setAttribute('aria-invalid', 'true'); $('#agent-etat', vue).innerHTML = `<span class="m-badge danger">Refusé</span> ${esc(m)}`; inp.focus() }
    if (!inp.checkValidity() || !email) return refus('Indiquez une adresse e-mail complète, par exemple prenom.nom@mairie-exemple.fr.')
    try {
      const r = await api<{ invite: boolean }>(`/communes/${commune.slug}/agents`, { method: 'POST', body: { ajouter: email, nom } })
      statut(r.invite ? `Accès donné à ${email} : un e-mail lui indique où se connecter.` : `Accès donné à ${email}. L’e-mail n’a pas pu partir : dites-lui de se connecter sur cette page avec son adresse.`)
      await vueAgents(vue)
    } catch (err) { refus((err as Error).message) }
  }
}

/** Pied de page : télécharger tous les contenus de l'espace ouvert (réversibilité : formats ouverts, à tout moment).
 *  Sans espace ouvert (page de connexion), le lien disparaît. */
function lienExport(slug?: string, nom?: string) {
  const foot = document.querySelector('.m-foot')
  foot?.querySelector('#m-export')?.remove()
  if (!foot || !slug) return
  const span = document.createElement('span')
  span.id = 'm-export'
  span.innerHTML = ` · <a href="/api/mairie/communes/${encodeURIComponent(slug)}/export" download>Télécharger tous les contenus ${esc(deNom(nom ?? ''))} (ZIP, formats ouverts)</a>`
  foot.append(span)
}

function rendre() {
  // chaque rubrique est un arrêt de la ligne ; l'état utile (messages en cours, affichages du mois) est porté par son arrêt
  let tabs: [typeof onglet, string, string, string][] = estAgglo() ? [
    ['communes', 'Communes', 'bus', 'actives et à activer'], ['messages', 'Messages de réseau', 'alert', enCours ? `${enCours} en cours` : 'aucun en cours'],
    ['lieux', 'Lieux', 'pin', 'déchèteries, tourisme…'], ['evenements', 'Événements', 'agenda', ''], ['couches', 'Travaux et couches', 'chantier', ''],
    ['parcours', 'Parcours', 'trace', ''], ['agents', 'Agents', 'agents', 'qui a accès']] : [
    ['messages', 'Messages', 'alert', enCours ? `${enCours} en cours` : 'aucun en cours'], ['lieux', 'Lieux utiles', 'pin', ''],
    ['evenements', 'Événements', 'agenda', ''], ['couches', 'Travaux et marchés', 'chantier', 'et vos couches'], ['parcours', 'Parcours', 'trace', ''],
    ['stats', 'Statistiques', 'chart', `${affichagesMois} affichage${affichagesMois > 1 ? 's' : ''} ce mois-ci`], ['encart', 'Encart', 'code', ''],
    ['identite', 'Identité', 'palette', identite.logo || identite.couleur ? '' : 'logo et couleur à ajouter'], ['agents', 'Agents', 'agents', 'qui a accès']]
  // premiers pas : en tête tant qu'il en reste, puis simple aide en fin de ligne
  const faits = etapes().filter(e => e.fait).length, total = etapes().length
  if (estAgglo()) { /* pas de premiers pas de commune */ } else if (faits < total) tabs.unshift(['aide', 'Bien démarrer', 'check', `${faits} étape${faits > 1 ? 's' : ''} sur ${total}`])
  else tabs.push(['aide', 'Aide', 'info', ''])
  // options retirées à l'espace : leurs rubriques disparaissent ; l'équipe Filanea a la sienne pour les régler
  tabs = tabs.filter(([k]) => ongletOuvert(k))
  if (ctx.filanea) tabs.push(['options', 'Options', 'reglages', 'réglées par Filanea'])
  if (!tabs.some(([k]) => k === onglet)) onglet = tabs[0][0]
  const n = ctx.lignes.length
  lienExport(commune.slug, identite.nom || ctx.nom)
  const vertical = matchMedia('(min-width: 60rem)').matches
  app.innerHTML = `
    <aside class="m-rail" aria-label="Commune et rubriques">
      <section class="m-hero" aria-labelledby="t-commune">
        <h1 id="t-commune">${identite.logo ? `<img class="m-logo" src="${esc(logoUrl(identite.logo))}" alt="" />` : ''}${esc(identite.nom || ctx.nom)}</h1>
        <p>${estAgglo() ? `Intercommunalité · réseau ${esc(ctx.reseau)} · ${n} ligne${n > 1 ? 's' : ''}` : `Réseau ${esc(ctx.reseau)} · ${n} ligne${n > 1 ? 's desservent' : ' dessert'} les arrêts de la commune`}</p>
        <ul class="m-lines" aria-label="Lignes">${ctx.lignes.map(l => `<li class="pill" style="background:${esc(l.couleur)};color:${esc(l.texte)}" title="${esc(l.nom)}">${esc(l.code)}</li>`).join('')}</ul>
      </section>
      <div class="m-tabs" role="tablist" aria-label="Rubriques" aria-orientation="${vertical ? 'vertical' : 'horizontal'}">${tabs.map(([k, l, i, info]) => `<button role="tab" id="tab-${k}" data-t="${k}" aria-controls="m-vue" aria-selected="${k === onglet}" tabindex="${k === onglet ? 0 : -1}"><span class="m-arret" aria-hidden="true"></span>${ic(i)}<span>${l}${info ? `<small${k === 'messages' && enCours ? ' class="chaud"' : ''}><span class="m-sr"> : </span>${info}</small>` : ''}</span></button>`).join('')}</div>
    </aside>
    <div id="m-vue" class="m-vue" role="tabpanel" aria-labelledby="tab-${onglet}"></div>`
  titrePage(tabs.find(([k]) => k === onglet)?.[1], identite.nom || ctx.nom)
  const boutons = $$<HTMLButtonElement>('[data-t]')
  const choisir = (k: string, focus = false) => { if (!quitterDessin() || !quitterPanneau()) return; panneauModifie = false; fermerCarteLieu(); onglet = k as typeof onglet; rendre(); if (focus) $<HTMLButtonElement>(`#tab-${k}`).focus() }
  boutons.forEach((b, i) => {
    b.onclick = () => choisir(b.dataset.t!)
    b.onkeydown = e => {
      const j = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (i + 1) % boutons.length : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (i - 1 + boutons.length) % boutons.length : e.key === 'Home' ? 0 : e.key === 'End' ? boutons.length - 1 : -1
      if (j >= 0) { e.preventDefault(); choisir(boutons[j].dataset.t!, true) }
    }
  })
  // ligne horizontale (téléphone) : la rubrique ouverte reste visible, même en bout de ligne
  if (!vertical) { const t = $<HTMLElement>('.m-tabs'), b = $<HTMLElement>(`#tab-${onglet}`); t.scrollLeft = b.offsetLeft - (t.clientWidth - b.offsetWidth) / 2 }
  const vue = $('#m-vue')
  ;({ aide: vueAide, messages: vueMessages, lieux: vueLieux, evenements: vueEvenements, couches: vueCouches, parcours: vueDessin, stats: vueStats, encart: vueEncart, identite: vueIdentite, agents: vueAgents, communes: vueCommunes, options: vueOptions })[onglet](vue)
}

/** Rubrique de l'équipe Filanea : options de l'espace, selon son contrat (invisible des agents). */
async function vueOptions(vue: HTMLElement) {
  type Module = { id: string; nom: string; detail: string; active: boolean }
  const { modules } = await api<{ modules: Module[] }>(`/communes/${commune.slug}/modules`)
  vue.innerHTML = `<section class="m-card m-options" aria-labelledby="t-options">
    <h2 id="t-options">Options ${estAgglo() ? 'de l’intercommunalité' : 'de la commune'}</h2>
    <p class="m-small m-muted">Rubrique réservée à l’équipe Filanea : les agents ne la voient pas. Le cœur reste toujours actif : messages, lieux, transports${estAgglo() ? '' : ', encart'}.</p>
    <form id="f-options">
      <fieldset><legend>Options comprises dans l’abonnement</legend>
        ${modules.map(m => `<label class="m-option"><input type="checkbox" name="${esc(m.id)}"${m.active ? ' checked' : ''} /><span><strong>${esc(m.nom)}</strong><span class="m-small m-muted">${esc(m.detail)}</span></span></label>`).join('')}
      </fieldset>
      <p class="m-small m-muted">Une option décochée retire sa rubrique de l’espace et ses contenus de la carte et de l’encart. Rien n’est effacé : la recocher remet tout en ligne.</p>
      <button class="m-btn primary" type="submit">Enregistrer les options</button>
    </form></section>`
  $<HTMLFormElement>('#f-options', vue).onsubmit = async e => {
    e.preventDefault()
    const f = e.target as HTMLFormElement
    const choix = Object.fromEntries(modules.map(m => [m.id, (f.elements.namedItem(m.id) as HTMLInputElement).checked]))
    try {
      ctx.modules = (await api<{ modules: Record<string, boolean> }>(`/communes/${commune.slug}/modules`, { method: 'PUT', body: { modules: choix } })).modules
      const retirees = modules.filter(m => !ctx.modules[m.id]).map(m => m.nom)
      statut(`Options enregistrées${retirees.length ? ` ; retirées : ${retirees.join(', ')}` : ' : toutes actives'}.`)
      rendre()
      $<HTMLButtonElement>('#tab-options').focus()
    } catch (err) { statut((err as Error).message) }
  }
}

let dessin: typeof import('./mairieParcours') | null = null
/** Faux si un dessin non enregistré doit être gardé à l'écran. */
function quitterDessin() {
  if (dessin?.modifie() && !demander('Quitter sans enregistrer le parcours en cours ?')) return false
  dessin?.fermer()
  return true
}
async function vueDessin(vue: HTMLElement) {
  dessin = await import('./mairieParcours')
  if (vue.isConnected) await dessin.vueParcours(vue, {
    slug: commune.slug, nom: ctx.nom, api, statut, esc, apres: el => { if (!estAgglo()) sectionImports(el, 'balade') },
    envoyerPhoto: async f => (await api<{ photo: string }>(`/communes/${commune.slug}/photos`, { body: { image: await photoJpeg(f) } })).photo,
    photoUrl: n => `./contenus/${ctx.territoire}/photos/${n}`,
  })
}

// ------------------------------------------------------------------ rubriques à deux volets : la liste, et le formulaire dans un panneau

// Grand écran : liste à gauche, panneau à droite qui reste visible en défilant (formulaire de création par défaut,
// ou l'élément à modifier). Écran étroit : le panneau ouvert remplace la liste, avec « Retour à la liste » (ou Échap).
let panneauModifie = false
/** Sélecteur du bouton qui a ouvert le panneau : il reprend le focus quand on revient à la liste. */
let focusApres = ''

/** Faux si une saisie non enregistrée doit être gardée à l'écran. */
function quitterPanneau() {
  if (panneauModifie && !demander('Quitter sans enregistrer ? Votre saisie sera perdue.')) return false
  panneauModifie = false
  return true
}

let etatListe: { y: number; champs: string[][] } | null = null
// hauteur réelle de l'en-tête collant (deux lignes sur téléphone) : la barre d'actions se colle juste dessous
const enTete = document.querySelector<HTMLElement>('.m-top')
if (enTete) new ResizeObserver(() => document.documentElement.style.setProperty('--haut-entete', `${enTete.offsetHeight}px`)).observe(enTete)

/** Pose les deux volets dans la rubrique ; `fermer` réaffiche la rubrique, panneau fermé. */
function volets(vue: HTMLElement, ouvert: boolean, titre: string, actions: string) {
  fermerCarteLieu()
  panneauModifie = false
  // la liste est redessinée à chaque ouverture ou fermeture du panneau : garder ses filtres et la position
  const avant = vue.querySelector('.m-volet-liste')
  etatListe = avant ? { y: scrollY, champs: $$<HTMLInputElement>('input[id], select[id]', avant).filter(c => c.type !== 'checkbox' && c.type !== 'radio').map(c => [c.id, c.value]) } : null
  vue.innerHTML = `<div class="m-volets">
    <div class="m-barre"><p class="m-barre-titre">${titre}</p><div class="m-actions">${estAgglo() ? '' : `<button class="m-btn small m-lien-aide" type="button" data-aide="${onglet}">${ic('info')}Aide<span class="m-sr"> : ${titre}</span></button>`}${actions}</div></div>
    <div class="m-volet-liste"></div>
    <dialog class="m-panneau">
      <div class="m-panneau-tete"><button class="m-btn small" type="button" data-retour>${ic('x')}Fermer</button></div>
      <div class="m-panneau-corps"></div>
      <p class="m-statut" role="status" aria-live="polite"></p>
    </dialog></div>`
  const aide = vue.querySelector<HTMLButtonElement>('[data-aide]')
  if (aide) aide.onclick = () => { if (!quitterPanneau()) return; aideCible = onglet; onglet = 'aide'; rendre() }
  return { liste: $('.m-volet-liste', vue), panneau: $('.m-panneau-corps', vue) }
}

/** Premiers pas d'une commune : ce qui rend sa carte prête à montrer aux habitants. */
function etapes() {
  const p = ctx.progres
  return [
    { k: 'identite', titre: 'Mettre la carte aux couleurs de la commune', texte: 'Logo et couleur : les habitants reconnaissent leur mairie sur la carte et dans l’encart.', fait: !!(identite.logo || identite.couleur) },
    { k: 'lieux', titre: 'Revoir les lieux de la commune', texte: 'Corrigez un horaire, masquez un lieu fermé, ajoutez ce qui manque : ce sont les fiches les plus consultées.', fait: p.lieux > 0 },
    { k: 'evenements', titre: 'Publier un premier événement', texte: 'Ou reprenez l’agenda du site de la mairie, sans rien ressaisir.', fait: p.evenements > 0 },
    { k: 'messages', titre: 'Rédiger un message', texte: 'Travaux, coupure, fête : il s’affiche en tête de la carte et dans l’encart jusqu’à la date choisie.', fait: p.messages > 0 },
    { k: 'encart', titre: 'Installer l’encart sur le site de la commune', texte: 'Prochains départs, agenda et messages sur votre site. L’étape est cochée dès ses premiers affichages.', fait: encartVu },
  ].filter(e => ongletOuvert(e.k))
}

/** Questions fréquentes, par rubrique (même clé que la rubrique : son lien « Aide » y mène). */
const AIDE: [string, string, [string, string][]][] = [
  ['messages', 'Messages', [
    ['Publier un message', '« Nouveau message », puis un titre, un texte et les dates. Il s’affiche dans la minute sur la carte et dans l’encart, et disparaît seul après la date de fin.'],
    ['Information, perturbation ou alerte ?', 'Information : la vie de la commune. Perturbation : un arrêt ou une ligne touchés (ciblez-les, le message s’affiche sur leurs fiches). Alerte : vigilance météo, coupure d’eau, consigne de sécurité ; elle passe en tête de chaque rubrique, 31 jours au plus.'],
  ]],
  ['lieux', 'Lieux utiles', [
    ['D’où viennent les lieux ?', 'D’OpenStreetMap et des annuaires publics (Service-Public.fr, éducation, santé), mis à jour automatiquement. Vous n’avez rien à saisir pour qu’ils apparaissent.'],
    ['Corriger, masquer ou ajouter un lieu', '« Modifier » corrige la fiche (nom, position, horaires, téléphone, site, photo) ; votre correction est gardée à chaque mise à jour. « Masquer » retire un lieu fermé ou sans intérêt. « Ajouter un lieu » crée ce qui manque.'],
    ['« Une correction ne s’applique plus »', 'Le lieu d’origine a été renommé, déplacé ou fermé dans la source. S’il existe encore sous un autre nom, corrigez-le de nouveau ; sinon, ajoutez-le comme lieu de la mairie.'],
    ['Proposer une correction à OpenStreetMap', 'Dans « Vos corrections et OpenStreetMap », relisez le texte de la note puis envoyez-la : des contributeurs bénévoles la vérifient et corrigent la carte, pour toutes les applications qui s’en servent. La description et la photo ne partent jamais.'],
  ]],
  ['evenements', 'Événements', [
    ['Publier un événement', '« Nouvel événement » : titre, date, lieu (choisi dans la liste ou par son adresse). « Enregistrer en brouillon » le garde pour plus tard. Il apparaît dans l’agenda de la carte, l’encart et le calendrier de la commune.'],
    ['Reprendre l’agenda du site de la mairie', 'Indiquez l’adresse de l’agenda de votre site (rubrique Événements) : ses événements sont repris chaque jour, sans ressaisie.'],
    ['Événements repris des offices de tourisme', 'Ils apparaissent seuls. Vous pouvez en masquer un, en mettre un en avant ou signaler une erreur à sa source.'],
    ['« Déjà publié par la mairie de… »', 'Une commune voisine a publié le même événement : la carte n’en montre qu’un exemplaire. Le vôtre reste dans votre agenda et votre encart.'],
  ]],
  ['couches', 'Travaux, marchés et couches', [
    ['Signaler des travaux', 'Indiquez la gêne (route barrée, circulation alternée…), les dates et l’endroit. Ils disparaissent seuls à la fin du chantier.'],
    ['Ajouter un marché', 'Jours, horaires et saison éventuelle : le marché a sa fiche, avec « ouvert » ou « fermé » selon le jour et l’heure.'],
    ['Créer une couche', 'Boîtes à livres, bancs, fontaines… : donnez-lui un nom, un dessin et une couleur, puis ajoutez ses points. Chacun a sa fiche et son « Y aller ».'],
  ]],
  ['parcours', 'Parcours', [
    ['Dessiner une balade', 'Cliquez les étapes sur la carte : le tracé suit les chemins. Longueur et dénivelé sont calculés ; ajoutez un texte et des photos, puis publiez.'],
  ]],
  ['encart', 'Encart et site de la commune', [
    ['Installer l’encart', 'Rubrique Encart : choisissez ce qu’il montre et copiez le code dans une page de votre site. Pour un site WordPress, demandez-nous l’extension Filanea : aucun code à copier.'],
    ['Suivre sa consultation', 'La rubrique Statistiques compte les affichages de l’encart, les clics vers la carte, les fiches ouvertes et les recherches sans résultat, sans suivre les habitants.'],
  ]],
  ['stats', 'Statistiques et mesure d’audience', [
    ['Recevoir la fréquentation dans le Matomo de la commune', 'Rubrique Statistiques, « Votre outil de mesure d’audience » : choisissez Matomo. Adresse : celle de votre Matomo, sans ce qui suit le nom du site (par exemple https://stats.ma-commune.fr, pas …/index.php?module=…). Numéro du site : dans Matomo, Administration, Sites web, Gérer, colonne ID. Les visites partent de notre serveur, sans adresse IP ni cookie : rien à changer à votre bandeau de cookies.'],
    ['Utiliser Google Analytics', 'Choisissez Google Analytics et collez l’identifiant de mesure, qui commence par G- : dans Google Analytics, Administration, Flux de données, puis votre flux Web. Il n’est chargé qu’après l’accord de l’habitant (un bandeau le lui demande sur la carte), jamais dans l’encart de votre site.'],
    ['Que dire dans la politique de confidentialité de la commune ?', 'Avec Matomo : « La carte de la commune (Filanea) mesure sa fréquentation avec l’outil Matomo de la mairie, sans cookie et sans adresse IP. » Avec Google Analytics : « Si vous l’acceptez, la carte de la commune (Filanea) utilise Google Analytics, service de Google, pour mesurer sa fréquentation ; des données peuvent être traitées hors de l’Union européenne. Vous pouvez changer d’avis à tout moment depuis la mention « bêta » en haut de la carte. » Le détail est sur la page « À propos » de la carte.'],
  ]],
  ['identite', 'Identité', [
    ['Logo et couleur', 'Envoyez votre logo et choisissez la couleur de la commune : ils habillent la carte et l’encart. Vous pouvez aussi écrire un message d’accueil et choisir la carte affichée par défaut.'],
  ]],
  ['compte', 'Compte et connexion', [
    ['Se connecter', 'Pas de mot de passe : saisissez votre adresse, un lien valable 15 minutes vous est envoyé. La connexion dure ensuite 30 jours sur cet appareil.'],
    ['Donner l’accès à un collègue', 'Rubrique Agents, « Donner accès à un agent » : son adresse e-mail professionnelle et, si vous voulez, un nom affiché. Il reçoit un e-mail qui lui dit où se connecter. 20 agents au plus par espace.'],
    ['Un agent quitte la mairie', 'Rubrique Agents, « Retirer l’accès » : il ne peut plus se connecter, même sur un appareil où il l’était déjà. Ce qu’il a publié reste en ligne.'],
    ['Retirer son propre accès', 'Ce n’est pas possible depuis votre compte, pour que la mairie ne se retrouve jamais sans accès : demandez-le à un collègue, ou écrivez-nous.'],
    ['Photos et droits', 'N’envoyez que des photos dont la commune a les droits. Si une personne est reconnaissable, il faut son accord : la case à cocher au moment de l’envoi le rappelle.'],
  ]],
]

async function vueAide(vue: HTMLElement) {
  // état à jour (un message vient d'être publié, un lieu corrigé…) : la ligne des rubriques suit
  const avant = etapes().filter(x => x.fait).length
  ctx.progres = (await api<Contexte>(`/communes/${commune.slug}/contexte`)).progres
  if (etapes().filter(x => x.fait).length !== avant) return rendre()
  const e = etapes(), faits = e.filter(x => x.fait).length, cle = `maillage-mairie-demarrer-${commune.slug}`
  vue.innerHTML = `<div class="m-aide">
    <section class="m-card" aria-labelledby="t-demarrer">
      <h2 id="t-demarrer">Bien démarrer</h2>
      <p class="m-small m-muted">${faits === e.length ? 'Toutes les étapes sont faites : votre carte est prête à montrer aux habitants.' : `${e.length === 5 ? 'Cinq' : 'Quatre'} étapes pour une carte prête à montrer aux habitants. ${faits ? `<strong>${faits} sur ${e.length}</strong> ${faits > 1 ? 'sont faites' : 'est faite'}.` : 'Commencez par celle que vous voulez.'}`}</p>
      <progress class="m-progres" max="${e.length}" value="${faits}" aria-label="Étapes faites">${faits} sur ${e.length}</progress>
      <ol class="m-etapes">${e.map((x, i) => `<li class="${x.fait ? 'fait' : ''}"><span class="m-etape-num" aria-hidden="true">${x.fait ? ic('check') : i + 1}</span>
        <div class="t"><strong>${x.titre}</strong><span class="m-sr">${x.fait ? ' (fait)' : ' (à faire)'}</span><span class="m-small m-muted">${x.texte}</span></div>
        <button class="m-btn small${x.fait ? '' : ' primary'}" type="button" data-aller="${x.k}">${x.fait ? 'Revoir' : 'Commencer'}<span class="m-sr"> : ${x.titre}</span></button></li>`).join('')}</ol>
      ${faits < e.length ? `<label class="m-check"><input type="checkbox" id="m-demarrer-non"${localStorage.getItem(cle) === 'non' ? ' checked' : ''} /> Ouvrir l’espace sur les messages plutôt que sur cette page</label>` : ''}
    </section>
    <section aria-labelledby="t-faq">
      <h2 id="t-faq">Questions fréquentes</h2>
      ${AIDE.filter(([k]) => ongletOuvert(k)).map(([k, titre, qs]) => `<div class="m-card m-faq"><h3 id="aide-${k}" tabindex="-1">${titre}</h3>
        ${qs.filter(([q]) => ctx.osm_envoi || !q.includes('OpenStreetMap')).map(([q, r]) => `<details${aideCible === k ? ' open' : ''}><summary>${q}</summary><p>${esc(r)}</p></details>`).join('')}</div>`).join('')}
    </section>
    <p class="m-small m-muted">Une question sans réponse ? Écrivez à <a href="mailto:${esc(BRAND.contact)}?subject=${encodeURIComponent('Espace mairie : question')}">${esc(BRAND.contact)}</a>.</p>
  </div>`
  $$<HTMLButtonElement>('[data-aller]', vue).forEach(b => (b.onclick = async () => {
    const k = b.dataset.aller!, aFaire = !etapes().find(x => x.k === k)?.fait
    onglet = k as typeof onglet; rendre(); $<HTMLButtonElement>(`#tab-${onglet}`).focus()
    // « Rédiger un message », « Publier un premier événement » : le formulaire s'ouvre aussitôt, la rubrique une fois chargée
    if (!aFaire || (k !== 'messages' && k !== 'evenements')) return
    for (let i = 0; i < 30; i++) {
      const nouveau = document.querySelector<HTMLButtonElement>('#m-vue [data-nouveau]')
      if (nouveau) return nouveau.click()
      await new Promise(r => setTimeout(r, 100))
    }
  }))
  const non = $<HTMLInputElement>('#m-demarrer-non', vue)
  if (non) non.onchange = () => (non.checked ? localStorage.setItem(cle, 'non') : localStorage.removeItem(cle))
  // ouverte depuis le lien « Aide » d'une rubrique : ses questions, dépliées
  if (aideCible) { const h = $<HTMLElement>(`#aide-${aideCible}`, vue); aideCible = ''; h?.scrollIntoView({ block: 'start' }); h?.focus({ preventScroll: true }) }
}

/** À appeler une fois les deux volets remplis : titre du panneau, retour à la liste, focus. */
function finVolets(vue: HTMLElement, ouvert: boolean, fermer: () => void) {
  const aside = $<HTMLDialogElement>('.m-panneau', vue), titre = $<HTMLElement>('.m-panneau-corps h2', vue)
  // le titre du formulaire passe dans l'en-tête collant du tiroir, à côté de « Fermer »
  if (titre) { titre.id ||= 'm-panneau-titre'; titre.tabIndex = -1; aside.setAttribute('aria-labelledby', titre.id); $('.m-panneau-tete', vue).prepend(titre) }
  aside.addEventListener('input', () => { panneauModifie = true })
  aside.addEventListener('change', () => { panneauModifie = true })
  const retour = () => { if (quitterPanneau()) fermer() }
  $('[data-retour]', vue).onclick = retour
  const liste = $('.m-volet-liste', vue)
  for (const [id, v] of etatListe?.champs ?? []) {
    const c = liste.querySelector<HTMLInputElement>(`#${CSS.escape(id)}`)
    if (c && v && c.value !== v) { c.value = v; c.dispatchEvent(new Event(c.tagName === 'SELECT' ? 'change' : 'input')) }
  }
  if (etatListe) scrollTo({ top: etatListe.y })
  etatListe = null
  // Échap et clic à côté du tiroir : même chose que « Fermer » (confirmation si la saisie est commencée)
  aside.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); if (!(e.target as HTMLElement).closest('[role=combobox], .m-sugg')) retour() } })
  aside.addEventListener('cancel', e => { e.preventDefault(); retour() })
  aside.addEventListener('click', e => { if (e.target === aside) retour() })
  if (ouvert) { aside.showModal(); titre?.focus() }
  else if (focusApres) { vue.querySelector<HTMLElement>(focusApres)?.focus(); focusApres = '' }
}

/** Ouvre le panneau depuis un bouton de la liste (création ou modification), en notant ce bouton pour le retour. */
const ouvrirDepuis = (sel: string, ouvrir: () => void) => { if (!quitterPanneau()) return; focusApres = sel; ouvrir() }

// ------------------------------------------------------------------ contenus repris des sources publiques

const kmImp = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`)

type TypeImporte = 'evenement' | 'balade' | 'travaux'
const periodeImp = (x: Importe) => (x.debut === x.fin ? fmtDate(x.debut!) : `du ${fmtDate(x.debut!)} au ${fmtDate(x.fin!)}`)
/** Textes de chaque type de contenu repris ; « avant » : la mairie peut le mettre en avant (les travaux, non : elle publie les siens). */
const IMPORTS: Record<TypeImporte, { cle: 'evenements' | 'balades' | 'travaux'; h2: string; intro: (nom: string) => string; vide: [string, string]; exemple: string; avant: boolean; detail: (x: Importe) => string }> = {
  evenement: {
    cle: 'evenements', h2: 'Repris de votre site et des offices de tourisme', avant: true,
    intro: nom => `Ces événements à ${nom} sont repris de l’agenda de votre site internet et de celui des offices de tourisme (DATAtourisme), et s’affichent sur la carte. Masquez ceux qui ne doivent pas apparaître. « Mettre en avant » en fait un événement de la mairie : il rejoint l’encart « Agenda » de votre site et le calendrier des habitants.`,
    vide: ['agenda', 'Aucun événement à venir repris de votre site ou des offices de tourisme dans la commune.'],
    exemple: 'Ex. : la date a changé, l’événement est annulé, le lieu est faux.',
    detail: x => `${periodeImp(x)}${x.lieu ? ' · ' + x.lieu : ''}${x.position === 'commune' ? ' (lieu précis non indiqué)' : ''}`,
  },
  balade: {
    cle: 'balades', h2: 'Balades reprises des offices de tourisme et d’OpenStreetMap', avant: true,
    intro: nom => `Ces balades, qui partent ${deNom(nom)}, viennent des offices de tourisme (DATAtourisme) et des itinéraires balisés d’OpenStreetMap. Masquez celles qui ne doivent pas apparaître. « Mettre en avant » les place avec vos parcours, présentées comme conseillées par la mairie.`,
    vide: ['trace', 'Aucune balade reprise des offices de tourisme ou d’OpenStreetMap ne part de la commune.'],
    exemple: 'Ex. : le chemin est fermé, le départ est ailleurs, le balisage a changé.',
    detail: x => `${x.usage === 'velo' ? 'À vélo' : 'À pied'}${x.trace && x.metres ? ' · ' + kmImp(x.metres) : ' · point de départ seul, sans tracé'}`,
  },
  travaux: {
    cle: 'travaux', h2: 'Repris des arrêtés de circulation', avant: false,
    intro: nom => `Ces travaux à ${nom} viennent chaque jour des arrêtés de circulation publiés dans DiaLog (base nationale) et, pour les routes nationales, de Bison Futé. Ils s’affichent déjà sur la carte : inutile de les signaler à nouveau. Masquez ceux qui sont faux ou déjà terminés.`,
    vide: ['chantier', 'Aucun arrêté de circulation en cours ou à venir dans la commune. Si la commune ou l’intercommunalité publie ses arrêtés temporaires dans DiaLog, ils apparaîtront ici sans nouvelle saisie.'],
    exemple: 'Ex. : le chantier est terminé, les dates ont changé, la rue est fausse.',
    detail: x => `${x.gene_label ? x.gene_label + ' · ' : ''}${periodeImp(x)}${x.adresse ? ' · ' + x.adresse : ''}`,
  },
}

/** Contenus repris des sources publiques (offices de tourisme, OpenStreetMap, arrêtés de circulation), dans la commune :
 * masquer, mettre en avant, signaler une erreur. */
async function sectionImports(el: HTMLElement, type: TypeImporte) {
  const cfg = IMPORTS[type]
  let liste: Importe[]
  try {
    const d = await api<Record<'evenements' | 'balades' | 'travaux', Importe[] | undefined>>(`/communes/${commune.slug}/imports`)
    liste = d[cfg.cle] ?? []
  } catch { return }
  if (!el.isConnected) return
  // rien de repris des arrêtés : une ligne discrète, pas un second « état vide » sous celui des travaux de la mairie
  if (!liste.length && type === 'travaux') { el.innerHTML = `<p class="m-small m-muted">${esc(cfg.vide[1])}</p>`; return }
  const titre = (x: Importe) => (x.titre ?? x.nom) ?? ''
  const origine = (x: Importe) => x.source
  const etat = (x: Importe) => (x.choix === 'avant' ? '<span class="m-badge ok">Mis en avant</span>' : x.choix === 'masque' ? '<span class="m-badge off">Masqué</span>' : '')
  const sr = (x: Importe) => `<span class="m-sr"> « ${esc(titre(x))} »</span>`
  const boutons = (x: Importe) => x.choix === 'masque'
    ? `<button class="m-btn small" data-choix="" data-id="${esc(x.id)}">Afficher${sr(x)}</button>`
    : `${cfg.avant ? `<button class="m-btn small" data-choix="${x.choix === 'avant' ? '' : 'avant'}" data-id="${esc(x.id)}">${x.choix === 'avant' ? 'Ne plus mettre en avant' : 'Mettre en avant'}${sr(x)}</button>` : ''}
       <button class="m-btn small" data-choix="masque" data-id="${esc(x.id)}">Masquer${sr(x)}</button>`
  el.innerHTML = `
    <h2>${cfg.h2} <span class="m-count">${liste.length}</span></h2>
    <p class="m-intro">${esc(cfg.intro(ctx.nom))}</p>
    ${liste.length ? `<ul class="m-list m-card">${liste.map(x => `<li class="m-item${x.choix === 'masque' ? ' off' : ''}"><div class="t">
        <span>${etat(x)}<span class="m-badge">${esc(origine(x))}</span></span><strong>${esc(titre(x))}</strong>
        <span class="m-small m-muted">${esc(cfg.detail(x))}${x.lien ? ` · <a href="${esc(x.lien)}" target="_blank" rel="noopener">${type === 'travaux' && x.source === 'DiaLog' ? 'voir l’arrêté' : 'voir la source'}<span class="m-sr"> de « ${esc(titre(x))} » (nouvel onglet)</span></a>` : ''}</span>
        <form class="m-sig" data-sig-form="${esc(x.id)}" hidden>
          <label class="m-field"><span>Quelle erreur ? <small>(${x.origine === 'site' ? 'transmise à l’équipe Filanea ; une erreur de votre site se corrige sur votre site' : `transmise à ${esc(origine(x))}`})</small></span><textarea name="texte" maxlength="1000" required placeholder="${cfg.exemple}"></textarea></label>
          <div class="m-actions"><button class="m-btn small primary" type="submit">Envoyer</button><button class="m-btn small" type="button" data-sig-annuler>Annuler</button></div>
        </form></div>
      <div class="m-actions">${boutons(x)}<button class="m-btn small" data-sig="${esc(x.id)}" aria-expanded="false">Signaler une erreur${sr(x)}</button></div></li>`).join('')}</ul>`
      : vide(...cfg.vide)}`
  $$<HTMLButtonElement>('[data-choix]', el).forEach(b => (b.onclick = async () => {
    const x = liste.find(y => y.id === b.dataset.id)!
    const v = b.dataset.choix as Importe['choix']
    try {
      await api(`/communes/${commune.slug}/imports`, { body: { type, id: x.id, choix: v } })
      statut(v === 'masque' ? `« ${titre(x)} » est masqué.` : v === 'avant' ? `« ${titre(x)} » est mis en avant.` : `« ${titre(x)} » s’affiche normalement.`)
      sectionImports(el, type)
    } catch (err) { statut((err as Error).message) }
  }))
  $$<HTMLButtonElement>('[data-sig]', el).forEach(b => (b.onclick = () => {
    const f = $<HTMLFormElement>(`[data-sig-form="${CSS.escape(b.dataset.sig!)}"]`, el)
    f.hidden = !f.hidden
    b.setAttribute('aria-expanded', String(!f.hidden))
    if (!f.hidden) f.querySelector('textarea')!.focus()
  }))
  $$<HTMLFormElement>('[data-sig-form]', el).forEach(f => {
    const b = $<HTMLButtonElement>(`[data-sig="${CSS.escape(f.dataset.sigForm!)}"]`, el)
    $<HTMLButtonElement>('[data-sig-annuler]', f).onclick = () => { f.hidden = true; b.setAttribute('aria-expanded', 'false'); b.focus() }
    f.onsubmit = async ev => {
      ev.preventDefault()
      const x = liste.find(y => y.id === f.dataset.sigForm)!
      try {
        await api(`/communes/${commune.slug}/signalements`, { body: { type, id: x.id, texte: String(new FormData(f).get('texte') ?? '').trim() } })
        f.reset(); f.hidden = true; b.setAttribute('aria-expanded', 'false'); b.focus()
        statut(`Merci : l’erreur sur « ${titre(x)} » nous est transmise, nous la faisons corriger à la source.`)
      } catch (err) { statut((err as Error).message) }
    }
  })
}

// ------------------------------------------------------------------ agenda du site de la commune

type EtatAgendaSite = { url: string; modifie: string; etat: null | { url?: string; statut: 'ok' | 'cache' | 'erreur'; lu_le?: string; evenements?: number; message?: string; recurrences_non_gerees?: number } }
const fmtLecture = (s: string) => new Date(s).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

/** « de Gex », « d’Ardoix » */
const deNom = (nom: string) => `${/^[aeiouyhàâéèêëîïôöûü]/i.test(nom) ? 'd’' : 'de '}${nom}`

/** État de la lecture d'un agenda de site, en clair (pastille et phrase). */
function etatAgendaSite(d: EtatAgendaSite) {
  const e = d.etat && d.etat.url === d.url ? d.etat : null
  const n = (k: number) => `${k} événement${k > 1 ? 's' : ''} à venir repris`
  return !d.url ? '<span class="m-badge off">Non relié</span> Aucun agenda relié pour l’instant.'
    : !e ? `<span class="m-badge">Enregistré</span> Adresse enregistrée${d.modifie ? ` le ${esc(fmtLecture(d.modifie))}` : ''}. Elle sera lue à la prochaine mise à jour des données de la carte.`
    : e.statut === 'ok' ? `<span class="m-badge ok">Relié</span> Lu le ${esc(fmtLecture(e.lu_le!))} : ${n(e.evenements ?? 0)}.${e.recurrences_non_gerees ? ' Certains événements répétés selon une règle complexe ne sont repris qu’à leur première date.' : ''}`
    : e.statut === 'cache' ? `<span class="m-badge warn">À vérifier</span> Dernière lecture le ${esc(fmtLecture(e.lu_le!))} (${n(e.evenements ?? 0)}). Le site n’a pas pu être relu : ${esc(e.message)}. Les événements de la dernière lecture restent affichés.`
    : `<span class="m-badge danger">Illisible</span> Lecture impossible : ${esc(e.message)}. Vérifiez l’adresse (voir « Où trouver cette adresse ? »).`
}

/** Adresse de l'agenda du site de la commune (iCal, API de The Events Calendar, agenda OpenAgenda ou page d'agenda Concrete CMS) : lue à chaque mise à jour des données,
 * ses événements rejoignent les contenus repris (masquer, mettre en avant, signaler). */
async function sectionAgendaSite(el: HTMLElement, rafraichir: () => void) {
  let d: EtatAgendaSite
  try { d = await api<EtatAgendaSite>(`/communes/${commune.slug}/agenda-site`) } catch { return }
  if (!el.isConnected) return
  const etat = etatAgendaSite(d)
  el.innerHTML = `
    <h2 id="t-site">${ic('agenda')}Agenda de votre site internet</h2>
    <p class="m-intro">Les événements publiés sur le site de la commune sont repris sur la carte à chaque mise à jour, sans ressaisie. Ils s’ajoutent à la liste « Repris » ci-dessous, où vous pouvez les masquer ou les mettre en avant.</p>
    <form id="f-site" novalidate>
      <label class="m-field"><span>Adresse de l’agenda de votre site <small>(commence par https://)</small></span>
        <input type="url" name="url" inputmode="url" autocomplete="url" maxlength="500" spellcheck="false" placeholder="https://www.ma-commune.fr/agenda/?ical=1" aria-describedby="site-etat" value="${esc(d.url)}" /></label>
      <p id="site-etat" class="m-small m-site-etat">${etat}</p>
      <details class="m-pli-carte m-aide"><summary>Où trouver cette adresse ?</summary>
        <ul>
          <li><strong>WordPress avec The Events Calendar</strong> : l’adresse de la page de l’agenda suivie de <code>?ical=1</code>, par exemple <code>https://www.ma-commune.fr/agenda/?ical=1</code>. L’adresse de l’API (<code>…/wp-json/tribe/events/v1/events</code>) convient aussi.</li>
          <li><strong>Events Manager, Modern Events Calendar</strong> : clic droit sur le lien « iCal » ou « S’abonner » de l’agenda, puis « Copier l’adresse du lien ».</li>
          <li><strong>Google Agenda</strong> (agenda rendu public) : Paramètres de l’agenda › Intégrer l’agenda › « Adresse publique au format iCal ».</li>
          <li><strong>OpenAgenda</strong> : l’adresse de la page de votre agenda, par exemple <code>https://openagenda.com/agenda-de-ma-commune</code>.</li>
          <li><strong>Agenda présenté mois par mois</strong>, dont les fiches s’ouvrent sur le côté de la page (sites Concrete CMS) : l’adresse de la page de l’agenda, par exemple <code>https://www.ma-commune.fr/agenda-des-evenements</code>.</li>
          <li>Une adresse qui commence par <code>webcal://</code> convient aussi.</li>
        </ul>
        <p>Sont repris les événements publics des 90 prochains jours, avec les heures de votre site. Sans adresse précise, un événement est rattaché à la commune, et sa fiche le dit. Votre site n’est lu qu’une fois par mise à jour : il n’est pas ralenti.</p>
      </details>
      <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}Enregistrer</button>${d.url ? '<button class="m-btn" type="button" id="b-site-retirer">Ne plus reprendre cet agenda</button>' : ''}</div>
    </form>`
  const f = $<HTMLFormElement>('#f-site', el), inp = f.elements.namedItem('url') as HTMLInputElement
  const enregistrer = async (url: string) => {
    try {
      await api(`/communes/${commune.slug}/agenda-site`, { method: 'PUT', body: { url } })
      statut(url ? 'Adresse de l’agenda enregistrée : ses événements arriveront à la prochaine mise à jour.' : 'L’agenda de votre site n’est plus repris.')
      await sectionAgendaSite(el, rafraichir)
      rafraichir()
      $<HTMLInputElement>('input[name=url]', el)?.focus()
    } catch (err) {
      // refus affiché sous le champ (lu avec lui : aria-describedby), en plus de la notification
      inp.setAttribute('aria-invalid', 'true')
      $('#site-etat', el).innerHTML = `<span class="m-badge danger">Refusée</span> ${esc((err as Error).message)}`
      statut((err as Error).message)
      inp.focus()
    }
  }
  inp.oninput = () => inp.removeAttribute('aria-invalid')
  f.onsubmit = ev => {
    ev.preventDefault()
    const url = inp.value.trim()
    if (!url) { statut('Indiquez l’adresse de l’agenda, ou choisissez « Ne plus reprendre cet agenda ».'); inp.focus(); return }
    enregistrer(url)
  }
  const retirer = $('#b-site-retirer', el)
  if (retirer) retirer.onclick = () => enregistrer('')
}

// ------------------------------------------------------------------ messages

function etatMessage(m: Message) {
  const a = auj()
  return m.fin < a ? ['off', 'Terminé'] : m.debut > a ? ['', 'À venir'] : m.gravite !== 'info' ? ['warn', 'En cours'] : ['ok', 'En cours']
}

async function vueMessages(vue: HTMLElement, edition?: Message, ouvert = !!edition) {
  const { messages } = await api<{ messages: Message[] }>(`/communes/${commune.slug}/messages`)
  // un message publié, terminé ou supprimé : le compteur de la rubrique suit sans redessiner la page
  enCours = messages.filter(m => m.debut <= auj() && m.fin >= auj()).length
  const compteur = document.querySelector<HTMLElement>('#tab-messages small')
  if (compteur?.lastChild) { compteur.lastChild.textContent = enCours ? `${enCours} en cours` : 'aucun en cours'; compteur.classList.toggle('chaud', enCours > 0) }
  const actifs = messages.filter(m => m.fin >= auj()), passes = messages.filter(m => m.fin < auj()).slice(0, 10)
  const item = (m: Message) => {
    const [cls, lab] = etatMessage(m)
    return `<li class="m-item"><div class="t"><span class="m-badge ${cls}">${lab}</span>${m.gravite === 'perturbation' ? '<span class="m-badge warn">Perturbation</span>' : m.gravite === 'alerte' ? '<span class="m-badge danger">Alerte</span>' : ''}
      ${m.notifie ? '<span class="m-badge">Notification envoyée</span>' : ''}
      <strong>${esc(m.titre)}</strong><span class="m-small m-muted">du ${fmtDate(m.debut)} au ${fmtDate(m.fin)}${m.lignes.length ? ` · ligne(s) ${m.lignes.map(esc).join(', ')}` : ''}${m.arrets.length ? ` · ${m.arrets.map(esc).join(', ')}` : ''}</span>
      ${m.texte ? `<div class="m-small">${esc(m.texte)}</div>` : ''}</div>
      <div class="m-actions"><button class="m-btn small" data-edit="${m.id}">Modifier<span class="m-sr"> « ${esc(m.titre)} »</span></button>${m.fin >= auj() ? `<button class="m-btn small" data-stop="${m.id}">Terminer aujourd'hui<span class="m-sr"> « ${esc(m.titre)} »</span></button>` : ''}<button class="m-btn small danger" data-del="${m.id}">Supprimer<span class="m-sr"> « ${esc(m.titre)} »</span></button></div></li>`
  }
  const { liste, panneau } = volets(vue, ouvert, 'Messages', `<button class="m-btn primary" type="button" data-nouveau>${ic('plus')}Nouveau message</button>`)
  panneau.innerHTML = `
    <section class="m-card" aria-labelledby="t-form">
      <h2 id="t-form">${edition?.id ? 'Modifier le message' : 'Nouveau message'}</h2>
      <p class="m-small m-muted">${estAgglo() ? 'Affiché dans l’encart de chacune de vos communes actives' : 'Affiché dans l\'encart de votre site'}, dans la rubrique Transports › Info trafic de la carte et sur les fiches des lignes et arrêts choisis, du premier au dernier jour inclus.</p>
      <div class="m-compose"><form id="f-msg">
        <label class="m-field"><span>Titre <small>(90 caractères au plus)</small></span><input type="text" name="titre" maxlength="90" required placeholder="${estAgglo() ? 'Ex. : Grève sur le réseau jeudi' : 'Ex. : Arrêt de la Poste déplacé pendant les travaux'}" /></label>
        <label class="m-field"><span>Détail <small>(facultatif, 600 caractères au plus)</small></span><textarea name="texte" maxlength="600" placeholder="Ex. : l'arrêt provisoire se trouve 50 m plus loin, devant la pharmacie."></textarea></label>
        <fieldset><legend>Type</legend><div class="m-radio">
          <label><input type="radio" name="gravite" value="perturbation" checked /> Perturbation (travaux, déviation, arrêt déplacé)</label>
          <label><input type="radio" name="gravite" value="info" /> Information (marché, événement, nouveauté)</label>
          <label><input type="radio" name="gravite" value="alerte" /> Alerte (vigilance météo, coupure d'eau, consigne de sécurité) : en tête de la carte, 31 jours au plus</label></div></fieldset>
        <div class="m-notif" id="notif-msg"></div>
        <div class="m-row">
          <label class="m-field"><span>Premier jour</span><input type="date" name="debut" required /></label>
          <label class="m-field"><span>Dernier jour</span><input type="date" name="fin" required /></label>
        </div>
        <fieldset><legend>Lignes concernées <small class="m-muted">(facultatif)</small></legend><div class="m-pills">
          ${ctx.lignes.map(l => `<label class="m-check"><input type="checkbox" name="lignes" value="${esc(l.code)}" /><span class="pill" style="background:${esc(l.couleur)};color:${esc(l.texte)}">${esc(l.code)}</span> ${esc(l.nom)}</label>`).join('')}</div></fieldset>
        <fieldset><legend>Arrêts concernés <small class="m-muted">(facultatif)</small></legend><div class="m-pills">
          ${ctx.arrets.map(a => `<label class="m-check"><input type="checkbox" name="arrets" value="${esc(a)}" /> ${esc(a)}</label>`).join('')}</div></fieldset>
        <label class="m-field"><span>Lien vers plus d'informations <small>(facultatif, adresse https://)</small></span><input type="url" name="lien" placeholder="https://…" /></label>
        <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}${edition?.id ? 'Enregistrer les modifications' : 'Publier le message'}</button>${edition?.id ? '<button class="m-btn" type="button" id="b-annuler">Annuler</button>' : ''}</div>
      </form>
      <section class="m-apercu" aria-label="Aperçu dans l'encart"><p>Aperçu dans l'encart</p><div id="apercu-msg"></div>
        <div class="w-fake" aria-hidden="true"><b>Prochains départs à ${esc(ctx.nom)}</b>…</div></section></div>
    </section>`
  liste.innerHTML = `
    <h2>Messages en cours et à venir <span class="m-count">${actifs.length}</span></h2>
    ${actifs.length ? `<ul class="m-list m-card">${actifs.map(item).join('')}</ul>` : vide('alert', 'Aucun message en cours. Un arrêt déplacé, des travaux, un marché ? Rédigez-le avec « Nouveau message » : il s’affichera aussitôt.')}
    ${passes.length ? `<h2>Terminés récemment <span class="m-count">${passes.length}</span></h2><ul class="m-list m-card">${passes.map(item).join('')}</ul>` : ''}`
  const f = $<HTMLFormElement>('#f-msg', vue)
  const e = edition ?? { titre: '', texte: '', debut: auj(), fin: iso(new Date(Date.now() + 7 * 864e5)), gravite: 'perturbation', lignes: [], arrets: [], lien: '' }
  ;(f.titre as unknown as HTMLInputElement).value = e.titre
  f.texte.value = e.texte
  f.debut.value = e.debut; f.fin.value = e.fin; f.lien.value = e.lien
  $$<HTMLInputElement>('input[name=gravite]', f).forEach(i => (i.checked = i.value === e.gravite))
  $$<HTMLInputElement>('input[name=lignes]', f).forEach(i => (i.checked = e.lignes.includes(i.value)))
  $$<HTMLInputElement>('input[name=arrets]', f).forEach(i => (i.checked = e.arrets.includes(i.value)))
  const apercu = () => {
    const fd = new FormData(f)
    const titre = String(fd.get('titre') || '').trim(), texte = String(fd.get('texte') || '').trim()
    $('#apercu-msg', vue).innerHTML = `<div class="w-msg${fd.get('gravite') === 'alerte' ? ' danger' : fd.get('gravite') === 'perturbation' ? ' warn' : ''}"><strong>${fd.get('gravite') === 'alerte' ? 'Alerte · ' : ''}${esc(titre || 'Titre du message')}</strong>${texte ? `<span>${esc(texte)}</span>` : ''}</div>`
  }
  f.addEventListener('input', apercu); apercu()
  // « Prévenir les abonnés » : alertes et perturbations seulement, une fois par message, nombre d'abonnés concernés
  const notif = $('#notif-msg', vue)
  let attente = 0, envoyerNotif = false
  const majNotif = () => {
    const fd = new FormData(f), g = String(fd.get('gravite'))
    if (edition?.notifie) { notif.innerHTML = `<p class="m-small m-muted">${ic('check')} Notification envoyée le ${esc(fmtDate(edition.notifie.slice(0, 10)))} : une modification ne la renvoie pas.</p>`; return }
    if (g === 'info') { envoyerNotif = false; notif.innerHTML = ''; return }
    if (!notif.firstElementChild) notif.innerHTML = `<label class="m-check-ligne"><input type="checkbox" name="notifier" /> <span><strong>Prévenir les abonnés par notification</strong>
      <small class="m-muted" id="notif-compte" aria-live="polite">Calcul des abonnés concernés…</small></span></label>`
    const box = $<HTMLInputElement>('input[name=notifier]', notif)
    box.checked = envoyerNotif
    box.onchange = () => { envoyerNotif = box.checked }
    clearTimeout(attente)
    attente = window.setTimeout(async () => {
      const q = new URLSearchParams({ gravite: g, lignes: fd.getAll('lignes').join(','), arrets: fd.getAll('arrets').join('|') })
      try {
        const r = await api<{ abonnes: number; restants: number; par_jour: number }>(`/communes/${commune.slug}/notif?${q}`)
        const n = r.abonnes ? `${r.abonnes} abonné${r.abonnes > 1 ? 's' : ''} concerné${r.abonnes > 1 ? 's' : ''}` : 'Aucun abonné concerné pour l’instant'
        const cible = g === 'perturbation' && (fd.getAll('lignes').length || fd.getAll('arrets').length) ? ' (ceux qui suivent ces lignes ou arrêts)' : ' (habitants abonnés aux alertes)'
        $('#notif-compte', vue).textContent = r.restants ? `${n}${r.abonnes ? cible : ''} · encore ${r.restants} envoi${r.restants > 1 ? 's' : ''} possible${r.restants > 1 ? 's' : ''} aujourd'hui sur ${r.par_jour}` : `Limite de ${r.par_jour} notifications atteinte aujourd'hui`
        box.disabled = !r.restants
        if (!r.restants) { box.checked = envoyerNotif = false }
      } catch { $('#notif-compte', vue).textContent = 'Nombre d’abonnés indisponible.' }
    }, 300)
  }
  f.addEventListener('change', e => { if ((e.target as HTMLInputElement).name !== 'notifier') majNotif() }); majNotif()
  const fermer = () => { fermerTiroir(); vueMessages(vue) }
  const annuler = $('#b-annuler', vue); if (annuler) annuler.onclick = () => { if (quitterPanneau()) fermer() }
  f.onsubmit = async ev => {
    ev.preventDefault()
    const fd = new FormData(f)
    const body: Message = { titre: String(fd.get('titre')), texte: String(fd.get('texte')), debut: String(fd.get('debut')), fin: String(fd.get('fin')),
      gravite: fd.get('gravite') as Message['gravite'], lignes: fd.getAll('lignes').map(String), arrets: fd.getAll('arrets').map(String), lien: String(fd.get('lien')).trim(),
      notifier: envoyerNotif && fd.get('gravite') !== 'info' }
    try {
      const r = await api<{ notifies: number }>(`/communes/${commune.slug}/messages${edition?.id ? '/' + edition.id : ''}`, { method: edition?.id ? 'PUT' : 'POST', body })
      const prevenus = body.notifier ? ` ${r.notifies ? `${r.notifies} abonné${r.notifies > 1 ? 's' : ''} prévenu${r.notifies > 1 ? 's' : ''} par notification.` : 'Aucun abonné à prévenir.'}` : ''
      statut((edition?.id ? 'Message modifié : visible dans une minute au plus.' : 'Message publié : visible dans une minute au plus.') + prevenus)
      panneauModifie = false; focusApres ||= '[data-nouveau]'; fermer()
    } catch (err) { statut((err as Error).message) }
  }
  $('[data-nouveau]', vue).onclick = () => ouvrirDepuis('[data-nouveau]', () => vueMessages(vue, undefined, true))
  $$('[data-edit]', vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[data-edit="${b.dataset.edit}"]`, () => vueMessages(vue, messages.find(m => m.id === b.dataset.edit)))))
  $$('[data-stop]', vue).forEach(b => (b.onclick = async () => {
    const m = messages.find(x => x.id === b.dataset.stop)!
    try { await api(`/communes/${commune.slug}/messages/${m.id}`, { method: 'PUT', body: { ...m, fin: auj(), debut: m.debut > auj() ? auj() : m.debut } }); statut('Message terminé ce soir.'); vueMessages(vue) } catch (err) { statut((err as Error).message) }
  }))
  $$('[data-del]', vue).forEach(b => (b.onclick = async () => {
    if (!demander('Supprimer ce message ?')) return
    try { await api(`/communes/${commune.slug}/messages/${b.dataset.del}`, { method: 'DELETE' }); statut('Message supprimé.'); vueMessages(vue) } catch (err) { statut((err as Error).message) }
  }))
  finVolets(vue, ouvert, fermer)
}

// ------------------------------------------------------------------ adresses (Base adresse nationale, Géoplateforme de l'IGN)

type Adresse = { geometry: { coordinates: [number, number] }; properties: { label: string; name: string; city: string; postcode?: string } }
const GEOCODAGE = 'https://data.geopf.fr/geocodage/search'
const sansAccent = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const codesInsee = new Map<string, Promise<string | null>>()

/** Code INSEE de la commune : les recherches d'adresses s'y limitent (la BAN ne fait sinon que favoriser les résultats proches). */
function codeInsee(): Promise<string | null> {
  if (estAgglo()) return Promise.resolve(null)
  const nom = ctx.commune_ban || ctx.nom
  let p = codesInsee.get(nom)
  if (!p) {
    const c = ctx.center ?? [0, 0]
    p = fetch(`${GEOCODAGE}?q=${encodeURIComponent(nom)}&type=municipality&limit=5&lat=${c[1]}&lon=${c[0]}`)
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(r => (r.features as any[]).find(ft => sansAccent(ft.properties.name) === sansAccent(nom))?.properties.citycode ?? null)
      .catch(() => { codesInsee.delete(nom); return null })
    codesInsee.set(nom, p)
  }
  return p
}

async function chercherAdresses(q: string, limit: number): Promise<Adresse[]> {
  const insee = await codeInsee()
  const c = ctx.center ?? [0, 0]
  const p = new URLSearchParams({ q, limit: String(limit), autocomplete: '1' })
  if (insee) p.set('citycode', insee)
  else { if (!estAgglo()) p.set('q', `${q} ${ctx.commune_ban || ctx.nom}`); p.set('lat', String(c[1])); p.set('lon', String(c[0])) }
  const r = await fetch(`${GEOCODAGE}?${p}`)
  if (!r.ok) throw new Error(String(r.status))
  return (await r.json()).features ?? []
}

/** Champ adresse avec suggestions (motif « combobox » : flèches, Entrée, Échap) ; le choix fixe la position du lieu. */
function champAdresse(vue: HTMLElement, f: HTMLFormElement) {
  const inp = f.elements.namedItem('adresse') as HTMLInputElement
  const liste = $('#adr-liste', vue) as HTMLUListElement
  const geo = $('#geo', vue), nb = $('#adr-nb', vue)
  let sugg: Adresse[] = [], actif = -1, minuteur = 0, tour = 0
  const fermer = () => { liste.hidden = true; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); actif = -1 }
  const placer = (ft: Adresse) => {
    const [lon, lat] = ft.geometry.coordinates
    f.lat.value = String(lat); f.lon.value = String(lon)
    geo.innerHTML = `Position trouvée : ${esc(ft.properties.label)} · <a href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}" target="_blank" rel="noopener">vérifier sur la carte<span class="m-sr"> (nouvel onglet)</span></a>`
  }
  const choisir = (i: number) => { const ft = sugg[i]; if (!ft) return; inp.value = ft.properties.name; placer(ft); fermer() }
  const surligner = (i: number) => {
    actif = i
    liste.querySelectorAll('[role=option]').forEach((li, k) => li.setAttribute('aria-selected', String(k === i)))
    if (i >= 0) { inp.setAttribute('aria-activedescendant', `adr-${i}`); liste.children[i]?.scrollIntoView({ block: 'nearest' }) }
    else inp.removeAttribute('aria-activedescendant')
  }
  const introuvable = () => `Aucune adresse trouvée à ${ctx.nom} : vérifiez l'orthographe (nom de rue, sans le code postal).`
  inp.addEventListener('input', () => {
    // l'adresse a changé : l'ancienne position ne vaut plus
    f.lat.value = ''; f.lon.value = ''; geo.textContent = ''
    clearTimeout(minuteur)
    const q = inp.value.trim()
    if (q.length < 3) { fermer(); return }
    minuteur = window.setTimeout(async () => {
      const n = ++tour
      let r: Adresse[]
      try { r = await chercherAdresses(q, 6) } catch { if (n === tour) { fermer(); geo.textContent = 'Service d\'adresses indisponible, réessayez.' } return }
      if (n !== tour) return
      sugg = r
      if (!r.length) { fermer(); nb.textContent = ''; geo.textContent = introuvable(); return }
      liste.innerHTML = r.map((ft, i) => `<li id="adr-${i}" role="option" aria-selected="false"><strong>${esc(ft.properties.name)}</strong> <span>${esc(`${ft.properties.postcode ?? ''} ${ft.properties.city}`.trim())}</span></li>`).join('')
      liste.hidden = false; inp.setAttribute('aria-expanded', 'true'); surligner(-1)
      nb.textContent = `${r.length} adresse${r.length > 1 ? 's' : ''} suggérée${r.length > 1 ? 's' : ''}`
    }, 250)
  })
  inp.addEventListener('keydown', ev => {
    if (liste.hidden) return
    if (ev.key === 'ArrowDown') { ev.preventDefault(); surligner((actif + 1) % sugg.length) }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); surligner(actif <= 0 ? sugg.length - 1 : actif - 1) }
    else if (ev.key === 'Enter' && actif >= 0) { ev.preventDefault(); choisir(actif) }
    else if (ev.key === 'Escape') { ev.preventDefault(); fermer() }
  })
  // mousedown : le choix se fait avant que le champ ne perde le focus
  liste.addEventListener('mousedown', ev => {
    const li = (ev.target as HTMLElement).closest('[role=option]')
    if (li) { ev.preventDefault(); choisir(Number(li.id.slice(4))) }
  })
  inp.addEventListener('blur', () => window.setTimeout(fermer, 100))
  $('#b-geo', vue).onclick = async () => {
    const q = inp.value.trim()
    if (!q) { geo.textContent = 'Saisissez d\'abord une adresse.'; inp.focus(); return }
    geo.textContent = 'Recherche…'
    try {
      sugg = await chercherAdresses(q, 1)
      if (sugg[0]) placer(sugg[0]); else geo.textContent = introuvable()
    } catch { geo.textContent = 'Service d\'adresses indisponible, réessayez.' }
  }
}

// ------------------------------------------------------------------ événements

/** « sam. 14 juin, 14 h 30 – 18 h » ; « du ven. 13 au dim. 15 juin » */
function quandEvt(e: Evenement) {
  const h = (x: string) => x.replace(':', ' h ').replace(/ h 00$/, ' h')
  if (e.fin !== e.debut) return `du ${fmtDate(e.debut)} au ${fmtDate(e.fin)}${e.heure_debut ? `, à partir de ${h(e.heure_debut)}` : ''}`
  return `${fmtDate(e.debut)}${e.heure_debut ? `, ${h(e.heure_debut)}${e.heure_fin ? ` – ${h(e.heure_fin)}` : ''}` : ''}`
}

async function vueEvenements(vue: HTMLElement, edition?: Evenement, ouvert = !!edition) {
  const [{ evenements }, lieux] = await Promise.all([
    api<{ evenements: Evenement[] }>(`/communes/${commune.slug}/evenements`),
    api<{ ajouts: Lieu[]; osm: Osm[] }>(`/communes/${commune.slug}/lieux`).catch(() => ({ ajouts: [] as Lieu[], osm: [] as Osm[] })),
  ])
  // lieux proposés : ceux ajoutés par la mairie, puis ceux d'OpenStreetMap, sans doublon de nom
  const choix: { nom: string; lat: number; lon: number; adresse: string }[] = []
  for (const l of [...lieux.ajouts.map(l => ({ nom: l.nom, lat: l.lat, lon: l.lon, adresse: l.adresse })), ...lieux.osm.filter(o => !o.masque).map(o => ({ nom: o.nom, lat: o.lat, lon: o.lon, adresse: '' }))])
    if (!choix.some(c => c.nom === l.nom)) choix.push(l)
  choix.sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
  const catLabel = (c: string) => ctx.evt_categories.find(x => x.id === c)?.label ?? c
  const avenir = evenements.filter(e => e.fin >= auj()), passes = evenements.filter(e => e.fin < auj()).reverse().slice(0, 10)
  const item = (e: Evenement) => {
    const [cls, lab] = !e.publie ? ['off', 'Brouillon'] : e.debut <= auj() && e.fin >= auj() ? ['ok', 'Aujourd’hui'] : e.fin < auj() ? ['off', 'Passé'] : ['', 'Publié']
    return `<li class="m-item"><div class="t"><span class="m-badge ${cls}">${lab}</span><span class="m-badge">${esc(catLabel(e.cat))}</span>
      <strong>${esc(e.titre)}</strong><span class="m-small m-muted">${esc(quandEvt(e))} · ${esc(e.lieu)}${e.prix ? ' · ' + esc(e.prix) : ''}</span>${doublon(e.doublon)}</div>
      <div class="m-actions"><button class="m-btn small" data-edit="${e.id}">Modifier<span class="m-sr"> « ${esc(e.titre)} »</span></button>${e.fin < auj() ? `<button class="m-btn small" data-copie="${e.id}">Reprendre<span class="m-sr"> « ${esc(e.titre)} »</span></button>` : ''}<button class="m-btn small danger" data-del="${e.id}">Supprimer<span class="m-sr"> « ${esc(e.titre)} »</span></button></div></li>`
  }
  const { liste, panneau } = volets(vue, ouvert, 'Événements', `<button class="m-btn primary" type="button" data-nouveau>${ic('plus')}Nouvel événement</button>`)
  panneau.innerHTML = `
    <section class="m-card" aria-labelledby="t-evt">
      <h2 id="t-evt">${edition?.id ? 'Modifier l’événement' : 'Nouvel événement'}</h2>
      <form id="f-evt">
        <div class="m-row">
          <label class="m-field"><span>Titre <small>(90 caractères au plus)</small></span><input type="text" name="titre" maxlength="90" required placeholder="Ex. : Fête de la musique" /></label>
          <label class="m-field"><span>Catégorie</span><select name="cat">${ctx.evt_categories.map(c => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}</select></label>
        </div>
        <div class="m-row">
          <label class="m-field"><span>Date</span><input type="date" name="debut" required /></label>
          <label class="m-field"><span>Heure de début <small>(facultatif)</small></span><input type="time" name="heure_debut" /></label>
          <label class="m-field"><span>Heure de fin <small>(facultatif)</small></span><input type="time" name="heure_fin" /></label>
        </div>
        <label class="m-check"><input type="checkbox" id="plusieurs" /> Sur plusieurs jours</label>
        <label class="m-field" id="champ-fin" hidden><span>Dernier jour</span><input type="date" name="fin" /></label>
        <fieldset><legend>Où ?</legend>
          <label class="m-field"><span>Choisir un lieu de la commune <small>(facultatif)</small></span><select id="lieu-choix"><option value="">— Autre lieu : saisir le nom et l'adresse —</option>${choix.map((c, i) => `<option value="${i}">${esc(c.nom)}</option>`).join('')}</select></label>
          <label class="m-field"><span>Nom du lieu</span><input type="text" name="lieu" maxlength="90" required placeholder="Ex. : Salle René Lavergne" /></label>
          <div class="m-field m-adr"><label for="adresse">Adresse <small>(à ${esc(ctx.nom)} : choisissez une suggestion)</small></label>
            <input type="text" id="adresse" name="adresse" maxlength="160" placeholder="Ex. : 12 rue de la Mairie" autocomplete="off"
              role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="adr-liste" aria-describedby="geo" />
            <ul id="adr-liste" class="m-sugg" role="listbox" aria-label="Adresses suggérées" hidden></ul>
            <span id="adr-nb" class="m-sr" aria-live="polite"></span></div>
          <div class="m-actions" style="margin-top:0"><button class="m-btn small" type="button" id="b-geo">Trouver la position</button><span id="geo" class="m-geo" aria-live="polite"></span></div>
          <input type="hidden" name="lat" /><input type="hidden" name="lon" />
        </fieldset>
        <label class="m-field"><span>Description <small>(facultatif, 600 caractères au plus)</small></span><textarea name="texte" maxlength="600" placeholder="Ex. : concerts dans le parc, buvette, animations pour les enfants."></textarea></label>
        <div class="m-row">
          <label class="m-field"><span>Tarif <small>(facultatif)</small></span><input type="text" name="prix" maxlength="60" placeholder="Ex. : Gratuit · 5 € · Sur inscription" /></label>
          <label class="m-field"><span>Lien <small>(facultatif, https://)</small></span><input type="url" name="lien" placeholder="https://…" /></label>
        </div>
        ${blocPhoto()}
        <div class="m-actions"><button class="m-btn primary" type="submit" data-publier="1">${ic('check')}Publier</button><button class="m-btn" type="submit" data-publier="0">Enregistrer en brouillon</button>${edition ? '<button class="m-btn" type="button" id="b-annuler">Annuler</button>' : ''}</div>
      </form>
    </section>`
  liste.innerHTML = `
    <p class="m-intro">Les événements apparaissent sur la carte et dans sa liste « À venir », avec l'itinéraire pour s'y rendre en bus, à pied ou à vélo. Ils disparaissent d'eux-mêmes une fois terminés.
      Votre site internet a déjà un agenda ? <a href="#t-site">Reliez-le</a> : ses événements arrivent ici sans ressaisie.</p>
    <h2>À venir <span class="m-count">${avenir.length}</span></h2>
    ${avenir.length ? `<ul class="m-list m-card">${avenir.map(item).join('')}</ul>` : vide('agenda', 'Aucun événement à venir. Fête, marché, concert, réunion publique ? Ajoutez-le avec « Nouvel événement » : il apparaîtra sur la carte avec l’itinéraire pour s’y rendre.')}
    ${passes.length ? `<h2>Passés <span class="m-count">${passes.length}</span></h2><ul class="m-list m-card">${passes.map(item).join('')}</ul>` : ''}
    <section class="m-card" id="m-agenda-site" aria-labelledby="t-site"></section>
    <div id="m-imports"></div>`
  if (estAgglo()) $('#m-agenda-site', vue).remove()
  else {
    sectionAgendaSite($('#m-agenda-site', vue), () => sectionImports($('#m-imports', vue), 'evenement'))
    sectionImports($('#m-imports', vue), 'evenement')
  }
  const f = $<HTMLFormElement>('#f-evt', vue)
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement
  const plusieurs = $<HTMLInputElement>('#plusieurs', vue), champFin = $('#champ-fin', vue)
  const majFin = () => { champFin.hidden = !plusieurs.checked; el('fin').required = plusieurs.checked; if (plusieurs.checked && !el('fin').value) el('fin').value = el('debut').value }
  plusieurs.onchange = majFin
  if (edition) {
    for (const k of ['titre', 'texte', 'cat', 'debut', 'heure_debut', 'heure_fin', 'lieu', 'adresse', 'prix', 'lien'] as const) el(k).value = edition[k]
    el('fin').value = edition.fin; plusieurs.checked = edition.fin !== edition.debut
    el('photo_credit').value = edition.photo_credit ?? ''
    if (edition.lat) { el('lat').value = String(edition.lat); el('lon').value = String(edition.lon); $('#geo', vue).textContent = `Position : ${edition.lat.toFixed(5)}, ${edition.lon.toFixed(5)}` }
  } else el('debut').value = auj()
  majFin()
  champAdresse(vue, f)
  $<HTMLSelectElement>('#lieu-choix', vue).onchange = ev => {
    const c = choix[Number((ev.target as HTMLSelectElement).value)]
    if (!c) return
    el('lieu').value = c.nom; el('adresse').value = c.adresse; el('lat').value = String(c.lat); el('lon').value = String(c.lon)
    $('#geo', vue).innerHTML = `Position : ${esc(c.nom)} · <a href="https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lon}#map=18/${c.lat}/${c.lon}" target="_blank" rel="noopener">vérifier sur la carte<span class="m-sr"> (nouvel onglet)</span></a>`
  }
  const fermer = () => { fermerTiroir(); vueEvenements(vue) }
  const annuler = $('#b-annuler', vue); if (annuler) annuler.onclick = () => { if (quitterPanneau()) fermer() }
  const ph = brancherPhoto(vue, edition?.photo ?? '', edition?.titre ?? 'cet événement')
  f.onsubmit = async ev => {
    ev.preventDefault()
    const publie = (ev.submitter as HTMLButtonElement | null)?.dataset.publier !== '0'
    if (!ph.verifier()) return
    if (!el('lat').value) { statut('Indiquez où a lieu l’événement : choisissez un lieu de la commune, ou une adresse dans les suggestions.'); el('adresse').focus(); return }
    const fd = new FormData(f)
    const v = (k: string) => String(fd.get(k) ?? '').trim()
    const body = { titre: v('titre'), texte: v('texte'), cat: v('cat'), debut: v('debut'), fin: plusieurs.checked ? v('fin') : v('debut'), heure_debut: v('heure_debut'), heure_fin: v('heure_fin'),
      lieu: v('lieu'), adresse: v('adresse'), lat: Number(v('lat')), lon: Number(v('lon')), prix: v('prix'), lien: v('lien'), publie, ...ph.champs(v('photo_credit')) }
    try {
      await api(`/communes/${commune.slug}/evenements${edition?.id ? '/' + edition.id : ''}`, { method: edition?.id ? 'PUT' : 'POST', body })
      statut(publie ? `« ${body.titre} » est publié : visible dans une minute au plus.` : `« ${body.titre} » est enregistré en brouillon.`)
      panneauModifie = false; focusApres ||= '[data-nouveau]'; fermer()
    } catch (err) { statut((err as Error).message) }
  }
  $('[data-nouveau]', vue).onclick = () => ouvrirDepuis('[data-nouveau]', () => vueEvenements(vue, undefined, true))
  $$('[data-edit]', vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[data-edit="${b.dataset.edit}"]`, () => vueEvenements(vue, evenements.find(e => e.id === b.dataset.edit)))))
  // reprendre un événement passé (marché, fête annuelle) : même fiche, nouvelle date à choisir
  $$('[data-copie]', vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[data-copie="${b.dataset.copie}"]`, () => { const e = evenements.find(x => x.id === b.dataset.copie)!; vueEvenements(vue, { ...e, id: undefined, debut: auj(), fin: auj(), publie: false }) })))
  $$('[data-del]', vue).forEach(b => (b.onclick = async () => {
    if (!demander('Supprimer cet événement ?')) return
    try { await api(`/communes/${commune.slug}/evenements/${b.dataset.del}`, { method: 'DELETE' }); statut('Événement supprimé.'); vueEvenements(vue) } catch (err) { statut((err as Error).message) }
  }))
  finVolets(vue, ouvert, fermer)
}

// ------------------------------------------------------------------ travaux et marchés (couches de la commune)

const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']
const hClair = (x: string) => x.replace(/^0(?=\d)/, '').replace(':', ' h ').replace(/ h 00$/, ' h')
/** « mardi et samedi, 8 h – 12 h 30 · d’avril à octobre » */
function quandMarche(m: Marche) {
  const j = m.jours.map(n => JOURS[n])
  const jours = j.length > 1 ? `${j.slice(0, -1).join(', ')} et ${j[j.length - 1]}` : j[0]
  const saison = m.mois_debut ? ` · ${m.mois_debut === m.mois_fin ? `en ${MOIS[m.mois_debut - 1]}` : `${/^[ao]/.test(MOIS[m.mois_debut - 1]) ? 'd’' : 'de '}${MOIS[m.mois_debut - 1]} à ${MOIS[m.mois_fin! - 1]}`}` : ''
  return `${jours}, ${hClair(m.heure_debut)} – ${hClair(m.heure_fin)}${saison}`
}
const quandTravaux = (t: Travaux) => t.debut === t.fin ? `le ${fmtDate(t.debut)}` : `du ${fmtDate(t.debut)} au ${fmtDate(t.fin)}`

type OuvrirCouches = { type: 'travaux'; item?: Travaux } | { type: 'marche'; item?: Marche } | { type: 'couche'; item?: CoucheLibre } | { type: 'point'; cat: string; item?: Lieu }

async function vueCouches(vue: HTMLElement, ouvrir?: OuvrirCouches) {
  const ouvert = !!ouvrir
  const [{ travaux }, { marches }, { couches }, { ajouts }] = await Promise.all([
    api<{ travaux: Travaux[] }>(`/communes/${commune.slug}/travaux`), api<{ marches: Marche[] }>(`/communes/${commune.slug}/marches`),
    api<{ couches: CoucheLibre[] }>(`/communes/${commune.slug}/couches`), api<{ ajouts: Lieu[] }>(`/communes/${commune.slug}/lieux`)])
  const points = (c: CoucheLibre) => ajouts.filter(l => l.cat === `couche-${c.id}`).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
  const actifs = travaux.filter(t => t.fin >= auj())
  const itemT = (t: Travaux) => `<li class="m-item"><div class="t"><span>${t.debut <= auj() ? '<span class="m-badge ok">En cours</span>' : '<span class="m-badge">À venir</span>'}<span class="m-badge">${esc(t.gene_label ?? t.gene)}</span>${t.troncon && t.gene !== 'pietons' ? '<span class="m-badge">Tronçon tracé</span>' : ''}</span>
      <strong>${esc(t.titre)}</strong><span class="m-small m-muted">${esc(quandTravaux(t))}${t.adresse ? ' · ' + esc(t.adresse) : ''}</span>${doublon(t.doublon)}</div>
      <div class="m-actions"><button class="m-btn small" data-edit-t="${t.id}">Modifier<span class="m-sr"> « ${esc(t.titre)} »</span></button><button class="m-btn small danger" data-del-t="${t.id}">Supprimer<span class="m-sr"> « ${esc(t.titre)} »</span></button></div></li>`
  const itemM = (m: Marche) => `<li class="m-item"><div class="t"><strong>${esc(m.nom)}</strong><span class="m-small m-muted">${esc(quandMarche(m))}${m.adresse ? ' · ' + esc(m.adresse) : ''}</span>${doublon(m.doublon)}</div>
      <div class="m-actions"><button class="m-btn small" data-edit-m="${m.id}">Modifier<span class="m-sr"> « ${esc(m.nom)} »</span></button><button class="m-btn small danger" data-del-m="${m.id}">Supprimer<span class="m-sr"> « ${esc(m.nom)} »</span></button></div></li>`
  // une couche : sa pastille telle que sur la carte, son affichage, ses points (lieux de la mairie de cette catégorie)
  const itemC = (c: CoucheLibre) => {
    const pts = points(c)
    return `<section class="m-card m-couche" aria-labelledby="couche-${c.id}">
      <div class="m-couche-tete">${pastilleSvg(tracePicto('', c.picto), couleurLisible(c.couleur, 3), 'rond', 32)}
        <div class="t"><h3 id="couche-${c.id}">${esc(c.nom)} <span class="m-count">${pts.length}</span></h3>
          <span class="m-small m-muted">${c.pratique ? 'À activer par l’habitant dans la légende, visible en zoomant sur une rue' : 'Visible dès l’ouverture de la carte'}</span></div>
        <div class="m-actions"><button class="m-btn small primary" data-point="${c.id}">${ic('plus')}Ajouter un point<span class="m-sr"> à « ${esc(c.nom)} »</span></button><button class="m-btn small" data-edit-c="${c.id}">Modifier<span class="m-sr"> la couche « ${esc(c.nom)} »</span></button><button class="m-btn small danger" data-del-c="${c.id}" data-n="${pts.length}">Supprimer<span class="m-sr"> la couche « ${esc(c.nom)} »</span></button></div>
      </div>
      ${pts.length ? `<ul class="m-list">${pts.map(l => `<li class="m-item"><div class="t"><strong>${esc(l.nom)}</strong><span class="m-small m-muted">${esc(l.adresse || `${l.lat.toFixed(5)}, ${l.lon.toFixed(5)}`)}${l.horaires ? ' · ' + esc(l.horaires) : ''}</span></div>
        <div class="m-actions"><button class="m-btn small" data-edit-p="${l.id}">Modifier<span class="m-sr"> « ${esc(l.nom)} »</span></button><button class="m-btn small danger" data-del-p="${l.id}">Supprimer<span class="m-sr"> « ${esc(l.nom)} »</span></button></div></li>`).join('')}</ul>`
        : '<p class="m-small m-muted">Aucun point pour l’instant : la couche n’apparaît sur la carte qu’à partir du premier.</p>'}
    </section>`
  }
  const { liste, panneau } = volets(vue, ouvert, 'Travaux, marchés et couches', `<button class="m-btn primary" type="button" id="b-travaux">${ic('plus')}${libelle('Signaler des travaux', 'Travaux')}</button><button class="m-btn" type="button" id="b-marche">${ic('plus')}${libelle('Ajouter un marché', 'Marché')}</button><button class="m-btn" type="button" id="b-couche">${ic('plus')}${libelle('Créer une couche', 'Couche')}</button>`)
  liste.innerHTML = `
    <p class="m-intro">Les travaux, les marchés et les points de vos couches apparaissent sur la carte, chacun avec sa fiche et l'itinéraire pour s'y rendre. Les travaux disparaissent d'eux-mêmes une fois terminés ; les marchés indiquent s'ils se tiennent en ce moment.</p>
    <p class="m-small m-muted">Défibrillateurs, toilettes, parkings, bornes de recharge, aires de jeux et points d’apport sont repris d’OpenStreetMap, sans saisie : vérifiez-les, corrigez-les ou ajoutez ceux qui manquent dans <button class="m-lien" type="button" id="b-vers-lieux">Lieux utiles</button>.</p>
    <h2>Travaux <span class="m-count">${actifs.length}</span></h2>
    ${actifs.length ? `<ul class="m-list m-card">${actifs.map(itemT).join('')}</ul>` : vide('chantier', 'Aucuns travaux en cours ni à venir. Une route barrée, une circulation alternée ? Signalez-les : ils s’afficheront sur la carte jusqu’à leur dernier jour.')}
    <div id="m-imports-travaux"></div>
    <section class="m-card" aria-labelledby="t-waze">
      <h2 id="t-waze">Vos travaux dans Waze et Google Maps</h2>
      <p>Les travaux dont vous tracez le tronçon peuvent aussi s’afficher dans Waze et Google Maps : les conducteurs sont prévenus, et une route barrée y est évitée. ${(n => n ? `${n} ${n > 1 ? 'travaux sont prêts' : 'chantier est prêt'} à partir.` : 'Aucun pour l’instant : tracez le tronçon en signalant des travaux.')(actifs.filter(t => t.troncon && t.gene !== 'pietons').length)}</p>
      <ol>
        <li>Inscrivez la mairie au programme gratuit <a href="https://www.waze.com/partners/wazeforcities" target="_blank" rel="noopener">Waze for Cities<span class="m-sr"> (nouvel onglet)</span></a>, avec une adresse e-mail de la mairie.</li>
        <li>Dans l’espace partenaire de Waze, ajoutez un flux de fermetures de routes et collez cette adresse :</li>
      </ol>
      <div class="m-copie"><input type="text" id="waze-url" readonly aria-label="Adresse du flux pour Waze" value="${esc(`${location.origin}/contenus/${ctx.territoire}/waze-${commune.slug}.json`)}" /><button class="m-btn small" type="button" id="b-waze">Copier l’adresse</button></div>
      <p class="m-small m-muted">Waze vérifie le flux, puis le relit toutes les quelques minutes. Les travaux sans tronçon et les passages piétons fermés n’y figurent pas ; les travaux terminés en sortent seuls.</p>
    </section>
    <h2>Marchés <span class="m-count">${marches.length}</span></h2>
    ${marches.length ? `<ul class="m-list m-card">${marches.map(itemM).join('')}</ul>` : vide('pin', 'Aucun marché pour l’instant. Indiquez ses jours et ses heures : la carte dira aux habitants s’il se tient en ce moment.')}
    <h2>Vos couches <span class="m-count">${couches.length}</span></h2>
    ${couches.length ? couches.map(itemC).join('') : vide('pin', 'Composteurs partagés, boîtes à livres, bancs, fontaines… Ce que la carte ne connaît pas, regroupez-le dans une couche : chaque point aura sa fiche et l’itinéraire pour s’y rendre.')}`
  if (!estAgglo()) sectionImports($('#m-imports-travaux', vue), 'travaux')
  $('#b-waze', vue).onclick = async () => {
    const champ = $<HTMLInputElement>('#waze-url', vue)
    try { await navigator.clipboard.writeText(champ.value); statut('Adresse du flux pour Waze copiée.') } catch { champ.select(); statut('Copie impossible : l’adresse est sélectionnée, copiez-la à la main.') }
  }
  const fermer = () => { fermerTiroir(); vueCouches(vue) }
  $('#b-travaux', vue).onclick = () => ouvrirDepuis('#b-travaux', () => vueCouches(vue, { type: 'travaux' }))
  $('#b-vers-lieux', vue).onclick = () => { $<HTMLButtonElement>('#tab-lieux').click(); $<HTMLButtonElement>('#tab-lieux').focus() }
  $('#b-marche', vue).onclick = () => ouvrirDepuis('#b-marche', () => vueCouches(vue, { type: 'marche' }))
  $('#b-couche', vue).onclick = () => ouvrirDepuis('#b-couche', () => vueCouches(vue, { type: 'couche' }))
  $$('[data-edit-c]', vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[data-edit-c="${b.dataset.editC}"]`, () => vueCouches(vue, { type: 'couche', item: couches.find(c => c.id === b.dataset.editC) }))))
  $$('[data-point]', vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[data-point="${b.dataset.point}"]`, () => vueCouches(vue, { type: 'point', cat: `couche-${b.dataset.point}` }))))
  $$('[data-edit-p]', vue).forEach(b => (b.onclick = () => { const l = ajouts.find(x => x.id === b.dataset.editP)!; ouvrirDepuis(`[data-edit-p="${b.dataset.editP}"]`, () => vueCouches(vue, { type: 'point', cat: l.cat, item: l })) }))
  $$('[data-edit-t]', vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[data-edit-t="${b.dataset.editT}"]`, () => vueCouches(vue, { type: 'travaux', item: travaux.find(t => t.id === b.dataset.editT) }))))
  $$('[data-edit-m]', vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[data-edit-m="${b.dataset.editM}"]`, () => vueCouches(vue, { type: 'marche', item: marches.find(m => m.id === b.dataset.editM) }))))
  const suppr = (sel: string, chemin: string, question: string, fait: string) => $$<HTMLButtonElement>(`[${sel}]`, vue).forEach(b => (b.onclick = async () => {
    if (!demander(question)) return
    try { await api(`/communes/${commune.slug}/${chemin}/${b.getAttribute(sel)}`, { method: 'DELETE' }); statut(fait); vueCouches(vue) } catch (err) { statut((err as Error).message) }
  }))
  suppr('data-del-t', 'travaux', 'Supprimer ces travaux ?', 'Travaux supprimés.')
  suppr('data-del-m', 'marches', 'Supprimer ce marché ?', 'Marché supprimé.')
  suppr('data-del-p', 'lieux', 'Supprimer ce point ?', 'Point supprimé.')
  // supprimer une couche emporte ses points : la question le dit, avec leur nombre
  $$<HTMLButtonElement>('[data-del-c]', vue).forEach(b => (b.onclick = async () => {
    const c = couches.find(x => x.id === b.dataset.delC)!, n = Number(b.dataset.n)
    if (!demander(n ? `Supprimer la couche « ${c.nom} » et ${n > 1 ? `ses ${n} points` : 'son point'} ? Ils disparaîtront de la carte.` : `Supprimer la couche « ${c.nom} » ?`)) return
    try { await api(`/communes/${commune.slug}/couches/${c.id}`, { method: 'DELETE' }); await majCouches(); statut('Couche supprimée.'); vueCouches(vue) } catch (err) { statut((err as Error).message) }
  }))
  if (ouvrir?.type === 'marche') await formMarche(vue, panneau, fermer, ouvrir.item)
  else if (ouvrir?.type === 'couche') await formCouche(vue, panneau, fermer, ouvrir.item)
  else if (ouvrir?.type === 'point') await formLieu(vue, panneau, fermer, ouvrir.item, ouvrir.cat, ouvrir.item ? `[data-edit-p="${ouvrir.item.id}"]` : `[data-point="${ouvrir.cat.slice(7)}"]`)
  else if (ouvrir) await formTravaux(vue, panneau, fermer, ouvrir.item)
  if (vue.isConnected) finVolets(vue, ouvert, fermer)
}

/** Couches de la commune, relues après un changement : le formulaire des lieux les propose comme catégories. */
async function majCouches() { ctx.couches = (await api<Contexte>(`/communes/${commune.slug}/contexte`)).couches }

async function formCouche(vue: HTMLElement, panneau: HTMLElement, fermer: () => void, c?: CoucheLibre) {
  panneau.innerHTML = `
    <section class="m-card" aria-labelledby="t-couche">
      <h2 id="t-couche">${c ? `Modifier la couche « ${esc(c.nom)} »` : 'Créer une couche'}</h2>
      <p class="m-small m-muted">Une couche regroupe des points du même genre. Elle apparaît dans la légende de la carte, où l’habitant peut l’afficher ou la masquer.</p>
      <form id="f-couche">
        <label class="m-field"><span>Nom de la couche <small>(40 caractères au plus, au pluriel)</small></span><input type="text" name="nom" maxlength="40" required placeholder="Ex. : Composteurs partagés" /></label>
        <div class="m-row m-couche-icone">
          <label class="m-field"><span>Dessin</span><select name="picto">${Object.entries(PICTOS).map(([k, p]) => `<option value="${k}">${esc(p.nom)}</option>`).join('')}</select></label>
          <label class="m-field"><span>Couleur</span><input type="color" name="couleur" /></label>
          <div class="m-couche-apercu"><span id="couche-vue" aria-hidden="true"></span><small id="couche-note" aria-live="polite"></small></div>
        </div>
        <fieldset><legend>Sur la carte</legend><div class="m-radio m-radio-col">
          <label><input type="radio" name="pratique" value="0" /> Visible dès l’ouverture de la carte <small class="m-muted">(quelques points)</small></label>
          <label><input type="radio" name="pratique" value="1" /> À activer par l’habitant, comme les parkings <small class="m-muted">(points nombreux, visibles en zoomant sur une rue)</small></label>
        </div></fieldset>
        <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}${c ? 'Enregistrer' : 'Créer la couche'}</button><button class="m-btn" type="button" id="b-annuler">Annuler</button></div>
      </form>
    </section>`
  const f = $<HTMLFormElement>('#f-couche', vue)
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement
  el('nom').value = c?.nom ?? ''
  el('picto').value = c?.picto ?? 'etoile'
  el('couleur').value = c?.couleur ?? '#0f766e'
  $<HTMLInputElement>(`[name=pratique][value="${c?.pratique ? 1 : 0}"]`, f).checked = true
  // aperçu de la pastille ; une couleur trop claire est foncée sur la carte pour que le dessin blanc reste lisible
  const maj = () => {
    const col = el('couleur').value
    $('#couche-vue', vue).innerHTML = pastilleSvg(tracePicto('', el('picto').value), couleurLisible(col, 3), 'rond', 40)
    $('#couche-note', vue).textContent = contrasteBlanc(col) < 3 ? `Couleur claire : affichée en ${couleurLisible(col, 3)} pour que le dessin reste visible.` : ''
  }
  el('picto').onchange = el('couleur').oninput = maj; maj()
  $('#b-annuler', vue).onclick = () => { if (quitterPanneau()) fermer() }
  f.onsubmit = async ev => {
    ev.preventDefault()
    const fd = new FormData(f)
    const body = { nom: String(fd.get('nom') ?? '').trim(), picto: String(fd.get('picto')), couleur: String(fd.get('couleur')), pratique: fd.get('pratique') === '1' }
    try {
      const { id } = await api<{ id: string }>(`/communes/${commune.slug}/couches${c?.id ? '/' + c.id : ''}`, { method: c?.id ? 'PUT' : 'POST', body })
      await majCouches()
      statut(c?.id ? `La couche « ${body.nom} » est modifiée.` : `La couche « ${body.nom} » est créée : ajoutez-y ses points.`)
      panneauModifie = false; focusApres = c?.id ? `[data-edit-c="${c.id}"]` : `[data-point="${id}"]`; fermer()  // créée : on enchaîne sur ses points
    } catch (err) { statut((err as Error).message) }
  }
}

/** Bloc « Où ? » : une carte où placer le point (glisser ou cliquer) et une adresse pour l'y placer. */
const blocPosition = (titre: string) => `<fieldset><legend>${titre}</legend>
          <p class="m-small m-muted" id="pos-aide">Indiquez une adresse puis « Placer sur la carte », ou cliquez directement sur la carte ; le point bleu se déplace aussi à la souris.</p>
          <div class="m-row">
            <label class="m-field"><span>Adresse ou lieu <small>(affichée aux habitants)</small></span><input type="text" name="adresse" maxlength="160" placeholder="Ex. : rue de la Mairie, entre la mairie et l’école" /></label>
            <div class="m-actions c-pos-actions"><button class="m-btn small" type="button" id="c-placer">Placer sur la carte</button></div>
          </div>
          <div id="c-carte" class="c-carte" role="application" aria-label="Carte : emplacement" aria-describedby="pos-aide"></div>
          <p id="c-pos" class="m-geo" aria-live="polite"></p>
        </fieldset>`

/** Branche le bloc « Où ? » ; renvoie la position choisie (null tant qu'aucune). */
async function brancherPosition(vue: HTMLElement, f: HTMLFormElement, initiale: [number, number] | null) {
  let pos = initiale
  const texte = $('#c-pos', vue)
  texte.textContent = pos ? 'Position enregistrée : déplacez le point pour la changer.' : 'Aucune position choisie pour l’instant.'
  // départ de la carte : la position déjà choisie, sinon la mairie (ou le premier lieu connu de la commune), sinon le centre du réseau
  let depart = pos
  if (!depart) {
    const { osm } = await api<{ osm: Osm[] }>(`/communes/${commune.slug}/lieux`).catch(() => ({ osm: [] as Osm[] }))
    const m = osm.find(o => /mairie/i.test(o.type)) ?? osm[0]
    depart = m ? [m.lon, m.lat] : ctx.center ?? [ctx.bbox[0] / 2 + ctx.bbox[2] / 2, ctx.bbox[1] / 2 + ctx.bbox[3] / 2]
  }
  const zone = $('#c-carte', vue)
  const bouge = (lon: number, lat: number) => { pos = [lon, lat]; texte.textContent = 'Position choisie.' }
  // attendue : le formulaire des travaux y dessine aussitôt le tronçon déjà enregistré
  try {
    const { pointCarte } = await import('./mairieCarte')
    if (zone.isConnected) carteLieu = pointCarte(zone, depart!, null, bouge)
  } catch { texte.textContent = 'Carte indisponible : placez une adresse.' }
  $('#c-placer', vue).onclick = async () => {
    const q = (f.elements.namedItem('adresse') as HTMLInputElement).value.trim()
    if (!q) { texte.textContent = 'Saisissez d’abord une adresse.'; return }
    try {
      const [a] = await chercherAdresses(q, 1)
      if (!a) { texte.textContent = `Adresse introuvable à ${ctx.nom} : cliquez plutôt sur la carte.`; return }
      bouge(...a.geometry.coordinates); carteLieu?.placer(...a.geometry.coordinates)
      texte.textContent = `Placé : ${a.properties.label}. Ajustez le point si besoin.`
    } catch { texte.textContent = 'Service d’adresses indisponible : cliquez sur la carte.' }
  }
  return () => pos
}

async function formTravaux(vue: HTMLElement, panneau: HTMLElement, fermer: () => void, e?: Travaux) {
  panneau.innerHTML = `
    <section class="m-card" aria-labelledby="t-trav">
      <h2 id="t-trav">${e ? `Modifier « ${esc(e.titre)} »` : 'Signaler des travaux'}</h2>
      <form id="f-trav">
        <label class="m-field"><span>Titre <small>(90 caractères au plus)</small></span><input type="text" name="titre" maxlength="90" required placeholder="Ex. : Réfection de la chaussée, route de Gex" /></label>
        <fieldset><legend>Gêne pour la circulation</legend><div class="m-radio">
          ${ctx.genes.map((g, i) => `<label><input type="radio" name="gene" value="${esc(g.id)}"${(e ? e.gene === g.id : i === 0) ? ' checked' : ''} required /> ${esc(g.label)}</label>`).join('')}</div></fieldset>
        <div class="m-row">
          <label class="m-field"><span>Premier jour</span><input type="date" name="debut" required /></label>
          <label class="m-field"><span>Dernier jour <small>(un an au plus)</small></span><input type="date" name="fin" required /></label>
        </div>
        ${blocPosition('Où ?')}
        <fieldset class="m-troncon" id="t-troncon">
          <legend>Tronçon de route <small>(facultatif)</small></legend>
          <p class="m-small m-muted" id="t-aide">Tracé sur la carte des habitants et, si la mairie est inscrite à Waze for Cities, envoyé à Waze et Google Maps. Choisissez le début et la fin sur la même rue : le tracé suit la route.</p>
          <div class="m-actions"><button class="m-btn small" type="button" id="b-t-carte" aria-describedby="t-aide">${ic('trace')}Pointer le début et la fin sur la carte</button><button class="m-btn small" type="button" id="b-t-effacer" hidden>Effacer le tronçon</button></div>
          <details><summary>Ou tracer à partir de deux adresses</summary>
            <div class="m-row">
              <label class="m-field"><span>Début</span><input type="text" name="t_debut" maxlength="160" placeholder="Ex. : 2 rue de la Mairie" /></label>
              <label class="m-field"><span>Fin</span><input type="text" name="t_fin" maxlength="160" placeholder="Ex. : 40 rue de la Mairie" /></label>
            </div>
            <div class="m-actions"><button class="m-btn small" type="button" id="b-t-adresses">Tracer</button></div>
          </details>
          <label class="m-field" id="t-rue" hidden><span>Nom de la rue <small>(Waze demande une seule rue par tronçon)</small></span><input type="text" name="rue" maxlength="120" /></label>
          <p id="t-etat" class="m-geo" aria-live="polite"></p>
        </fieldset>
        <label class="m-field"><span>Précisions <small>(facultatif, 600 caractères au plus)</small></span><textarea name="texte" maxlength="600" placeholder="Ex. : déviation par la rue des Écoles ; accès riverains maintenu ; feux de chantier de 8 h à 17 h."></textarea></label>
        <label class="m-field"><span>Lien <small>(facultatif, https://)</small></span><input type="url" name="lien" placeholder="https://…" /></label>
        <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}Publier</button><button class="m-btn" type="button" id="b-annuler">Annuler</button></div>
      </form>
    </section>`
  const f = $<HTMLFormElement>('#f-trav', vue)
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement
  if (e) for (const k of ['titre', 'debut', 'fin', 'adresse', 'texte', 'lien'] as const) el(k).value = e[k]
  else el('debut').value = auj()
  $('#b-annuler', vue).onclick = () => { if (quitterPanneau()) fermer() }
  const position = await brancherPosition(vue, f, e ? [e.lon, e.lat] : null)
  // tronçon : deux bouts sur la même rue, tracé par le moteur de chemins en voiture (c'est ce tracé que lit Waze)
  let troncon: [number, number][] | null = e?.troncon ?? null
  let bouts: [number, number][] = troncon ? [troncon[0], troncon[troncon.length - 1]] : []
  const tEtat = $('#t-etat', vue)
  if (e?.rue) el('rue').value = e.rue
  const afficherT = () => {
    $('#t-rue', vue).hidden = !troncon
    $('#b-t-effacer', vue).hidden = !troncon && !bouts.length
    carteLieu?.troncon(troncon, bouts)
  }
  const longueur = (m: number) => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`
  const tracer = async () => {
    tEtat.textContent = 'Calcul du tracé…'
    try {
      const r = await api<{ coords: [number, number][]; metres: number; rues: { nom: string; metres: number }[] }>(`/communes/${commune.slug}/trace`, { body: { usage: 'voiture', a: bouts[0], b: bouts[1] } })
      troncon = r.coords
      el('rue').value = r.rues[0]?.nom ?? ''
      const autres = r.rues.slice(1).map(x => x.nom)
      tEtat.textContent = `Tronçon de ${longueur(r.metres)}${r.rues[0] ? `, ${r.rues[0].nom}` : ''}.`
        + (autres.length ? ` Il passe aussi par ${autres.join(', ')} : Waze demande une seule rue, découpez-le en plusieurs travaux si besoin.` : '')
        + (r.rues[0] ? '' : ' Indiquez le nom de la rue.')
    } catch (err) { troncon = null; tEtat.textContent = `Tracé impossible : ${(err as Error).message}.` }
    afficherT()
  }
  const majGene = () => { $('#t-troncon', vue).hidden = (f.elements.namedItem('gene') as RadioNodeList).value === 'pietons' }
  f.querySelectorAll<HTMLInputElement>('input[name="gene"]').forEach(r => (r.onchange = majGene))
  majGene()
  afficherT()
  $('#b-t-carte', vue).onclick = () => {
    if (!carteLieu) { tEtat.textContent = 'Carte indisponible : tracez à partir de deux adresses.'; return }
    troncon = null; bouts = []; afficherT()
    tEtat.textContent = 'Cliquez sur la carte au début du tronçon.'
    $('#c-carte', vue).scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    carteLieu.capter((lon, lat) => {
      bouts.push([lon, lat]); afficherT()
      if (bouts.length === 1) { tEtat.textContent = 'Cliquez maintenant à la fin du tronçon.'; return }
      carteLieu?.capter(null); tracer()
    })
  }
  let occupe = false // le service d'adresses peut mettre plusieurs secondes : un seul calcul à la fois
  $('#b-t-adresses', vue).onclick = async () => {
    const qa = el('t_debut').value.trim(), qb = el('t_fin').value.trim()
    if (!qa || !qb) { tEtat.textContent = 'Saisissez l’adresse du début et celle de la fin.'; el(qa ? 't_fin' : 't_debut').focus(); return }
    if (occupe) return
    occupe = true
    tEtat.textContent = 'Recherche des adresses…'
    try {
      const [[a], [b]] = await Promise.all([chercherAdresses(qa, 1), chercherAdresses(qb, 1)])
      if (!a || !b) { tEtat.textContent = `Adresse ${a ? 'de la fin' : 'du début'} introuvable à ${ctx.nom} : pointez plutôt sur la carte.`; return }
      carteLieu?.capter(null)
      bouts = [a.geometry.coordinates, b.geometry.coordinates]
      await tracer()
    } catch { tEtat.textContent = 'Service d’adresses indisponible : pointez sur la carte.' } finally { occupe = false }
  }
  $('#b-t-effacer', vue).onclick = () => {
    carteLieu?.capter(null); troncon = null; bouts = []; el('rue').value = ''; afficherT()
    tEtat.textContent = 'Tronçon effacé.'; $<HTMLButtonElement>('#b-t-carte', vue).focus()
  }
  f.onsubmit = async ev => {
    ev.preventDefault()
    const sansPieton = (f.elements.namedItem('gene') as RadioNodeList).value !== 'pietons'
    const t = sansPieton ? troncon : null
    // sans point choisi, celui du milieu du tronçon
    const p = position() ?? (t ? t[Math.floor(t.length / 2)] : null)
    if (!p) { statut('Indiquez où ont lieu les travaux : cliquez sur la carte, ou placez une adresse.'); el('adresse').focus(); return }
    if (t && !el('rue').value.trim()) { statut('Indiquez le nom de la rue du tronçon.'); el('rue').focus(); return }
    const fd = new FormData(f), v = (k: string) => String(fd.get(k) ?? '').trim()
    const body = { titre: v('titre'), gene: v('gene'), debut: v('debut'), fin: v('fin'), adresse: v('adresse'), texte: v('texte'), lien: v('lien'), lon: p[0], lat: p[1],
      ...(t ? { troncon: t, rue: v('rue') } : {}) }
    try {
      await api(`/communes/${commune.slug}/travaux${e?.id ? '/' + e.id : ''}`, { method: e?.id ? 'PUT' : 'POST', body })
      statut(`« ${body.titre} » est publié : visible dans une minute au plus.`)
      panneauModifie = false; focusApres ||= '#b-travaux'; fermer()
    } catch (err) { statut((err as Error).message) }
  }
}

async function formMarche(vue: HTMLElement, panneau: HTMLElement, fermer: () => void, m?: Marche) {
  const moisOpt = (sel: number | null | undefined) => MOIS.map((x, i) => `<option value="${i + 1}"${sel === i + 1 ? ' selected' : ''}>${x}</option>`).join('')
  panneau.innerHTML = `
    <section class="m-card" aria-labelledby="t-marche">
      <h2 id="t-marche">${m ? `Modifier « ${esc(m.nom)} »` : 'Ajouter un marché'}</h2>
      <form id="f-marche">
        <label class="m-field"><span>Nom</span><input type="text" name="nom" maxlength="90" required placeholder="Ex. : Marché du samedi" /></label>
        <fieldset><legend>Jours de marché</legend><div class="m-pills m-jours">
          ${JOURS.map((j, i) => `<label class="m-check"><input type="checkbox" name="jours" value="${i}"${m?.jours.includes(i) ? ' checked' : ''} /> ${j}</label>`).join('')}</div></fieldset>
        <div class="m-row">
          <label class="m-field"><span>Heure de début</span><input type="time" name="heure_debut" required /></label>
          <label class="m-field"><span>Heure de fin</span><input type="time" name="heure_fin" required /></label>
        </div>
        <label class="m-check m-saison"><input type="checkbox" id="saison"${m?.mois_debut ? ' checked' : ''} /> Seulement une partie de l’année</label>
        <div class="m-row" id="champ-saison" hidden>
          <label class="m-field"><span>Premier mois</span><select name="mois_debut">${moisOpt(m?.mois_debut ?? 4)}</select></label>
          <label class="m-field"><span>Dernier mois</span><select name="mois_fin">${moisOpt(m?.mois_fin ?? 10)}</select></label>
        </div>
        ${blocPosition('Où se tient-il ?')}
        <label class="m-field"><span>Ce qu’on y trouve <small>(facultatif, 300 caractères au plus)</small></span><textarea name="produits" maxlength="300" placeholder="Ex. : fruits et légumes, fromages, boucherie, fleurs ; une quinzaine de stands."></textarea></label>
        <p class="m-small m-muted">Les jours fériés, la carte n’affiche pas si le marché se tient : précisez-le ci-dessus s’il a lieu quand même.</p>
        <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}${m ? 'Enregistrer' : 'Ajouter le marché'}</button><button class="m-btn" type="button" id="b-annuler">Annuler</button></div>
      </form>
    </section>`
  const f = $<HTMLFormElement>('#f-marche', vue)
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement
  if (m) for (const k of ['nom', 'heure_debut', 'heure_fin', 'adresse', 'produits'] as const) el(k).value = m[k]
  const saison = $<HTMLInputElement>('#saison', vue)
  const majSaison = () => { $('#champ-saison', vue).hidden = !saison.checked }
  saison.onchange = majSaison; majSaison()
  $('#b-annuler', vue).onclick = () => { if (quitterPanneau()) fermer() }
  const position = await brancherPosition(vue, f, m ? [m.lon, m.lat] : null)
  f.onsubmit = async ev => {
    ev.preventDefault()
    const fd = new FormData(f), v = (k: string) => String(fd.get(k) ?? '').trim()
    const jours = fd.getAll('jours').map(Number)
    if (!jours.length) { statut('Cochez au moins un jour de marché.'); $<HTMLInputElement>('[name=jours]', f).focus(); return }
    const p = position()
    if (!p) { statut('Indiquez où se tient le marché : cliquez sur la carte, ou placez une adresse.'); el('adresse').focus(); return }
    const body = { nom: v('nom'), jours, heure_debut: v('heure_debut'), heure_fin: v('heure_fin'),
      mois_debut: saison.checked ? Number(v('mois_debut')) : null, mois_fin: saison.checked ? Number(v('mois_fin')) : null,
      adresse: v('adresse'), produits: v('produits'), lon: p[0], lat: p[1] }
    try {
      await api(`/communes/${commune.slug}/marches${m?.id ? '/' + m.id : ''}`, { method: m?.id ? 'PUT' : 'POST', body })
      statut(`« ${body.nom} » est publié : visible dans une minute au plus.`)
      panneauModifie = false; focusApres ||= '#b-marche'; fermer()
    } catch (err) { statut((err as Error).message) }
  }
}

// ------------------------------------------------------------------ lieux utiles

async function vueLieux(vue: HTMLElement, edition?: Lieu, ouvert = !!edition, corr?: Osm) {
  fermerCarteLieu()
  const { ajouts, osm, orphelines } = await api<{ ajouts: Lieu[]; osm: Osm[]; orphelines: (Correction & { cle: string })[] }>(`/communes/${commune.slug}/lieux`)
  const catLabel = (c: string) => [...ctx.categories, ...ctx.couches].find(x => x.id === c)?.label ?? c
  // dans l'ordre des catégories (mairie et services publics d'abord), puis par nom
  const rang = (c: string) => { const i = ctx.categories.findIndex(x => x.id === c); return i < 0 ? ctx.categories.length : i }
  osm.sort((a, b) => rang(a.correction?.cat ?? a.cat) - rang(b.correction?.cat ?? b.cat) || (a.correction?.nom ?? a.nom).localeCompare(b.correction?.nom ?? b.nom, 'fr'))
  const { liste, panneau } = volets(vue, ouvert, 'Lieux utiles', `<button class="m-btn primary" type="button" data-nouveau>${ic('plus')}Ajouter un lieu</button>`)
  liste.innerHTML = `
    <p class="m-intro">Les lieux utiles apparaissent sur la carte, dans sa recherche et dans l'encart « Comment venir ». Ils viennent d'OpenStreetMap et des annuaires publics (Service-Public.fr, éducation, santé), mis à jour chaque semaine ; ajoutez ici ceux qui manquent et masquez ceux qui ne doivent pas apparaître.</p>
    <h2>Lieux ajoutés par ${estAgglo() ? "l’intercommunalité" : "la mairie"} <span class="m-count">${ajouts.length}</span></h2>
    ${ajouts.length ? `<ul class="m-list m-card">${ajouts.map(l => `<li class="m-item"><div class="t"><span class="m-badge">${esc(catLabel(l.cat))}</span>${l.nouveau_jusqu && l.nouveau_jusqu >= auj() ? `<span class="m-badge ok">Nouveau jusqu’au ${fmtDate(l.nouveau_jusqu)}</span>` : ''}<strong>${esc(l.nom)}</strong><span class="m-small m-muted">${esc(l.adresse || `${l.lat.toFixed(5)}, ${l.lon.toFixed(5)}`)}${l.horaires ? ' · ' + esc(l.horaires) : ''}</span>${doublon(l.doublon)}</div>
      <div class="m-actions"><button class="m-btn small" data-edit="${l.id}">Modifier<span class="m-sr"> « ${esc(l.nom)} »</span></button><button class="m-btn small danger" data-del="${l.id}">Supprimer<span class="m-sr"> « ${esc(l.nom)} »</span></button></div></li>`).join('')}</ul>` : vide('pin', 'Aucun lieu ajouté pour l’instant. Un marché, une salle, un équipement manque ? Ajoutez-le avec « Ajouter un lieu ».')}
    ${ctx.osm_envoi ? blocOsm(osm.filter(p => p.correction)) : ''}
    <h2>Lieux issus d'OpenStreetMap et des annuaires publics <span class="m-count">${osm.length}</span></h2>
    <div class="m-row m-filtres">
      <label class="m-field"><span class="m-sr">Filtrer par nom</span><input type="search" id="q-osm" placeholder="Filtrer : mairie, école, pharmacie…" /></label>
      <label class="m-field"><span class="m-sr">Catégorie</span><select id="c-osm"><option value="">Toutes les catégories</option>${ctx.categories.filter(c => osm.some(p => (p.correction?.cat ?? p.cat) === c.id)).map(c => `<option value="${esc(c.id)}">${esc(c.label)} (${osm.filter(p => (p.correction?.cat ?? p.cat) === c.id).length})</option>`).join('')}</select></label>
    </div>
    <p class="m-small m-muted" id="n-osm" aria-live="polite"></p>
    ${orphelines.length ? `<div class="m-card m-alerte" role="note"><h3>${orphelines.length > 1 ? `${orphelines.length} corrections ne s’appliquent plus` : 'Une correction ne s’applique plus'}</h3>
      <p class="m-small">Le lieu d’origine a été renommé, déplacé ou fermé dans OpenStreetMap ou l’annuaire public. Vérifiez la liste ci-dessous : s’il existe toujours sous un autre nom, corrigez-le de nouveau ; sinon, ajoutez-le comme lieu de la mairie.</p>
      <ul class="m-list">${orphelines.map(o => `<li class="m-item"><div class="t"><strong>${esc(o.nom ?? o.cle.split('|')[0])}</strong><span class="m-small m-muted">fiche d’origine : ${esc(o.cle.split('|')[0])}</span></div>
        <div class="m-actions"><button class="m-btn small danger" data-orph="${esc(o.cle)}">Supprimer la correction<span class="m-sr"> de « ${esc(o.cle.split('|')[0])} »</span></button></div></li>`).join('')}</ul></div>` : ''}
    <ul class="m-list m-card" id="l-osm">${osm.map(p => { const n = p.correction?.nom ?? p.nom; return `<li class="m-item" data-c="${esc(p.correction?.cat ?? p.cat)}" data-n="${esc((n + ' ' + p.nom + ' ' + p.type + ' ' + (p.details ?? []).join(' ')).toLowerCase())}"><div class="t"><span>${p.correction ? '<span class="m-badge ok">Corrigé</span>' : ''}<span class="m-badge ${p.masque ? 'off' : ''}">${esc(catLabel(p.correction?.cat ?? p.cat))}</span></span><strong>${esc(n)}</strong><span class="m-small m-muted">${esc(p.type)}${p.details?.length ? ` · ${esc(p.details.join(' · '))}` : ''}${p.correction?.nom ? ` · nom d’origine : ${esc(p.nom)}` : ''}${p.masque ? ' · masqué' : ''}</span></div>
      <div class="m-actions">${p.masque ? '' : `<button class="m-btn small" data-corr="${esc(p.cle)}">Modifier<span class="m-sr"> « ${esc(n)} »</span></button>`}<button class="m-btn small" data-mask="${esc(p.cle)}" data-v="${p.masque ? '0' : '1'}">${p.masque ? 'Afficher' : 'Masquer'}<span class="m-sr"> « ${esc(n)} »</span></button></div></li>` }).join('')}</ul>
    <p class="m-small m-muted">« Modifier » corrige la fiche dans Filanea : nom, catégorie, position, horaires, téléphone, site, description et photo. La correction est gardée à chaque mise à jour des données et publiée en données ouvertes (licence ODbL, comme OpenStreetMap). Pour qu’elle profite aussi aux autres cartes, ${ctx.osm_envoi ? 'proposez-la à OpenStreetMap (rubrique « Vos corrections et OpenStreetMap »)' : 'corrigez le lieu sur openstreetmap.org'}, ou corrigez la fiche Service-Public.fr d’un service public.</p>`
  const fermer = () => { fermerTiroir(); vueLieux(vue) }
  if (corr) await formCorrection(vue, panneau, corr, fermer)
  else await formLieu(vue, panneau, fermer, edition)
  $('[data-nouveau]', vue).onclick = () => ouvrirDepuis('[data-nouveau]', () => vueLieux(vue, undefined, true))
  $$('[data-edit]', vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[data-edit="${b.dataset.edit}"]`, () => vueLieux(vue, ajouts.find(l => l.id === b.dataset.edit)))))
  $$('[data-del]', vue).forEach(b => (b.onclick = async () => {
    if (!demander('Supprimer ce lieu ?')) return
    try { await api(`/communes/${commune.slug}/lieux/${b.dataset.del}`, { method: 'DELETE' }); statut('Lieu supprimé.'); vueLieux(vue) } catch (err) { statut((err as Error).message) }
  }))
  $$('[data-corr]', vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[data-corr="${CSS.escape(b.dataset.corr!)}"]`, () => vueLieux(vue, undefined, true, osm.find(p => p.cle === b.dataset.corr)!))))
  $$<HTMLButtonElement>('[data-osm]', vue).forEach(b => (b.onclick = async () => {
    if (!demander('Envoyer cette note à OpenStreetMap ? Elle sera publique sur openstreetmap.org, et des contributeurs bénévoles la vérifieront avant de corriger la carte.')) return
    b.disabled = true
    try { await api(`/communes/${commune.slug}/osm`, { body: { cle: b.dataset.osm } }); statut('Note envoyée à OpenStreetMap.'); vueLieux(vue) } catch (err) { b.disabled = false; statut((err as Error).message) }
  }))
  $$('[data-orph]', vue).forEach(b => (b.onclick = async () => {
    if (!demander('Supprimer cette correction ? Elle ne s’applique déjà plus.')) return
    try { await api(`/communes/${commune.slug}/corrections`, { body: { cle: b.dataset.orph, annuler: true } }); statut('Correction supprimée.'); vueLieux(vue) } catch (err) { statut((err as Error).message) }
  }))
  $$('[data-mask]', vue).forEach(b => (b.onclick = async () => {
    try { await api(`/communes/${commune.slug}/masques`, { body: { cle: b.dataset.mask, masque: b.dataset.v === '1' } }); statut(b.dataset.v === '1' ? 'Lieu masqué.' : 'Lieu affiché.'); vueLieux(vue) } catch (err) { statut((err as Error).message) }
  }))
  // filtres de la liste : texte et catégorie (les couches pratiques ajoutent des dizaines de parkings, conteneurs…)
  const q = $<HTMLInputElement>('#q-osm', vue), cq = $<HTMLSelectElement>('#c-osm', vue)
  q.oninput = cq.onchange = () => {
    const v = q.value.toLowerCase().trim(), c = cq.value
    let n = 0
    $$('#l-osm > li', vue).forEach(li => { li.hidden = (!!v && !li.dataset.n!.includes(v)) || (!!c && li.dataset.c !== c); if (!li.hidden) n++ })
    $('#n-osm', vue).textContent = v || c ? `${n} lieu${n > 1 ? 'x' : ''} affiché${n > 1 ? 's' : ''} sur ${osm.length}` : ''
  }
  finVolets(vue, ouvert, fermer)
}

/** Lieux corrigés par la mairie et leur proposition à OpenStreetMap (étape M6) : texte exact de la note, état de la dernière envoyée. */
function blocOsm(corriges: Osm[]) {
  if (!corriges.length) return ''
  const lienNote = (n: number) => `<a href="https://www.openstreetmap.org/note/${n}" target="_blank" rel="noopener">voir la note<span class="m-sr"> (nouvel onglet)</span></a>`
  const etat = (p: Osm) => {
    const n = p.note
    if (!p.note_texte) return 'Rien à proposer : la description et la photo restent à la mairie.'
    if (!n) return 'Pas encore proposée.'
    const quand = n.statut === 'closed' ? `Traitée par un contributeur le ${fmtDate(n.ferme || n.envoye)}` : n.statut === 'hidden' ? 'Retirée par la modération d’OpenStreetMap' : `Proposée le ${fmtDate(n.envoye)}, en attente de vérification`
    return `${quand} (${lienNote(n.note)})${n.a_jour ? '.' : ' ; vous avez modifié la fiche depuis.'}`
  }
  const bouton = (p: Osm) => !p.note_texte || (p.note?.a_jour && p.note.statut === 'open') ? ''
    : `<button class="m-btn small" data-osm="${esc(p.cle)}">${p.note ? 'Proposer de nouveau' : 'Proposer à OpenStreetMap'}<span class="m-sr"> : « ${esc(p.correction?.nom ?? p.nom)} »</span></button>`
  return `<h2>Vos corrections et OpenStreetMap <span class="m-count">${corriges.length}</span></h2>
    <p class="m-small m-muted">Proposez vos corrections à OpenStreetMap : elles profiteront à toutes les cartes qui s’en servent. Chacune part en note publique, que des contributeurs bénévoles vérifient avant de corriger la carte (souvent en quelques jours ou semaines). Seuls le nom, la catégorie, la position, les horaires, le téléphone et le site sont envoyés ; jamais la description ni la photo.</p>
    <ul class="m-list m-card">${corriges.map(p => `<li class="m-item"><div class="t"><strong>${esc(p.correction?.nom ?? p.nom)}</strong><span class="m-small m-muted">${etat(p)}</span>
      ${p.note_texte ? `<details class="m-note"><summary>Texte de la note</summary><p>${esc(p.note_texte)}</p></details>` : ''}</div>
      <div class="m-actions">${bouton(p)}</div></li>`).join('')}</ul>`
}

/** Formulaire d'un lieu de la mairie (rubrique Lieux utiles), ou d'un point d'une de ses couches (catégorie `cat` proposée).
 * `retour` : bouton qui reprend le focus une fois le formulaire fermé. */
async function formLieu(vue: HTMLElement, panneau: HTMLElement, fermer: () => void, e?: Lieu, cat?: string, retour = '[data-nouveau]') {
  const couche = ctx.couches.find(c => c.id === (e?.cat ?? cat))
  panneau.innerHTML = `
    <section class="m-card" aria-labelledby="t-lieu">
      <h2 id="t-lieu">${e?.id ? `Modifier « ${esc(e.nom)} »` : couche ? `Ajouter un point à « ${esc(couche.label)} »` : 'Ajouter un lieu'}</h2>
      <p class="m-small m-muted">${e?.id ? 'Lieu ajouté par la mairie.' : couche ? 'Il aura sa fiche sur la carte, avec l’itinéraire pour s’y rendre.' : 'Un marché, une salle, un équipement qui manque sur la carte.'}</p>
      <form id="f-lieu">
        <div class="m-row">
          <label class="m-field"><span>Nom</span><input type="text" name="nom" maxlength="90" required placeholder="${couche ? 'Ex. : Composteur du square' : 'Ex. : Marché du samedi'}" /></label>
          <label class="m-field"><span>Catégorie</span><select name="cat">${ctx.categories.map(c => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}${ctx.couches.length ? `<optgroup label="Vos couches">${ctx.couches.map(c => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}</optgroup>` : ''}</select></label>
        </div>
        <div class="m-field m-adr"><label for="adresse">Adresse <small>(à ${esc(ctx.nom)} : choisissez une suggestion)</small></label>
          <input type="text" id="adresse" name="adresse" maxlength="160" placeholder="Ex. : 12 rue de la Mairie" autocomplete="off"
            role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="adr-liste" aria-describedby="geo" />
          <ul id="adr-liste" class="m-sugg" role="listbox" aria-label="Adresses suggérées" hidden></ul>
          <span id="adr-nb" class="m-sr" aria-live="polite"></span></div>
        <div class="m-actions" style="margin-top:0"><button class="m-btn small" type="button" id="b-geo">Trouver la position</button><span id="geo" class="m-geo" aria-live="polite"></span></div>
        <input type="hidden" name="lat" /><input type="hidden" name="lon" />
        <div class="m-row">
          <label class="m-field"><span>Horaires <small>(facultatif)</small></span><input type="text" name="horaires" maxlength="200" placeholder="Ex. : samedi 8 h – 12 h" /></label>
          <label class="m-field"><span>Téléphone <small>(facultatif)</small></span><input type="tel" name="tel" maxlength="30" /></label>
        </div>
        <label class="m-field"><span>Site <small>(facultatif, https://)</small></span><input type="url" name="web" placeholder="https://…" /></label>
        <label class="m-field"><span>Description courte <small>(facultatif, 300 caractères au plus)</small></span><textarea name="description" maxlength="300" placeholder="Ex. : sous la halle, entrée par la place de l’église."></textarea></label>
        ${blocNouveau(e?.nouveau_jusqu)}
        ${blocSalle(e)}
        ${blocPhoto()}
        <div class="m-actions"><button class="m-btn primary" type="submit">${e?.id ? 'Enregistrer' : couche ? 'Ajouter le point' : 'Ajouter le lieu'}</button>${e?.id || couche ? '<button class="m-btn" type="button" id="b-annuler">Annuler</button>' : ''}</div>
      </form>
    </section>`
  const f = $<HTMLFormElement>('#f-lieu', vue)
  if (e) {
    for (const k of ['nom', 'cat', 'adresse', 'horaires', 'tel', 'web', 'description', 'photo_credit'] as const) (f.elements.namedItem(k) as HTMLInputElement).value = e[k] ?? ''
    f.lat.value = String(e.lat); f.lon.value = String(e.lon); $('#geo', vue).textContent = `Position : ${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}`
  }
  const annuler = $('#b-annuler', vue); if (annuler) annuler.onclick = () => { if (quitterPanneau()) fermer() }
  champAdresse(vue, f)
  const ph = brancherPhoto(vue, e?.photo ?? '', e?.nom ?? 'ce lieu')
  const nouveau = brancherNouveau(f)
  f.onsubmit = async ev => {
    ev.preventDefault()
    if (!f.lat.value) { statut('Choisissez une adresse dans les suggestions, ou cliquez sur « Trouver la position ».'); return }
    if (!ph.verifier()) return
    const fd = new FormData(f)
    const body = { ...Object.fromEntries(['nom', 'cat', 'adresse', 'horaires', 'tel', 'web', 'lat', 'lon', 'description'].map(k => [k, String(fd.get(k) ?? '').trim()])),
      ...ph.champs(String(fd.get('photo_credit') ?? '').trim()), nouveau_jusqu: nouveau(), ...champsSalle(fd) }
    try {
      await api(`/communes/${commune.slug}/lieux${e?.id ? '/' + e.id : ''}`, { method: e?.id ? 'PUT' : 'POST', body })
      const nom = String(fd.get('nom') ?? '').trim()
      statut(e?.id ? `« ${nom} » est modifié.` : `« ${nom} » est ajouté : visible dans une minute au plus.`)
      panneauModifie = false; focusApres ||= retour; fermer()
    } catch (err) { statut((err as Error).message) }
  }
  const choix = e?.cat ?? cat
  if (choix) (f.elements.namedItem('cat') as HTMLSelectElement).value = choix
}

// ------------------------------------------------------------------ correction d'un lieu OpenStreetMap

let carteLieu: import('./mairieCarte').PointCarte | null = null
function fermerCarteLieu() { carteLieu?.fermer(); carteLieu = null }

/** Photo choisie par la mairie : réduite à 1 600 pixels et réencodée en JPEG dans le navigateur (ce qui retire aussi
 * les métadonnées : position GPS, appareil). Le serveur la vérifie et la nettoie de nouveau. */
async function photoJpeg(fichier: File): Promise<string> {
  const img = await createImageBitmap(fichier, { imageOrientation: 'from-image' })
  if (Math.min(img.width, img.height) < 200) throw new Error('Photo trop petite : 200 pixels de côté au moins.')
  const k = Math.min(1, 1600 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  for (let q = 0.85; ; q -= 0.1) {
    const url = c.toDataURL('image/jpeg', q)
    if (url.length * 0.75 < 560 * 1024 || q < 0.45) return url
  }
}

/** Horaires au format OpenStreetMap (« Mo-Fr 08:00-12:00 ») écrits en clair, comme sur la carte (net.ts, hoursLabel). */
const horairesClairs = (h: string) => h.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, d => ({ Mo: 'lun.', Tu: 'mar.', We: 'mer.', Th: 'jeu.', Fr: 'ven.', Sa: 'sam.', Su: 'dim.', PH: 'jours fériés' }[d]!))
  .replace(/\boff\b/g, 'fermé').replace(/24\/7/, '24 h/24, 7 j/7').replace(/,(?=\d)/g, ', ').split(/\s*;\s*/).filter(Boolean).join(' ; ')

/** Bloc photo des fiches (lieu ajouté par la mairie, lieu corrigé, événement) : aperçu, envoi, crédit, confirmation des droits. */
function blocPhoto() {
  const de = /^[aeiouyhàâéèêëîïôöûü]/i.test(ctx.nom) ? 'd’' : 'de '
  return `<fieldset><legend>Photo <small>(facultatif)</small></legend>
          <div id="c-photo-vue" class="c-photo-vue"></div>
          <div class="m-fichier"><input type="file" id="c-photo" class="m-fichier-input" accept="image/*" aria-describedby="c-photo-aide" />
            <label for="c-photo" class="m-btn" id="c-photo-btn">Choisir une photo</label></div>
          <p class="m-small m-muted" id="c-photo-aide">JPEG, PNG ou HEIC ; réduite avant l’envoi, position GPS retirée.</p>
          <label class="m-field"><span>Crédit affiché</span><input type="text" name="photo_credit" maxlength="80" placeholder="Mairie ${esc(de + ctx.nom)}" /></label>
          <label class="m-check"><input type="checkbox" id="c-droits" /> La mairie a le droit de publier cette photo : elle a été prise par ses services, ou avec l’accord écrit de son auteur, et aucune personne n’y est reconnaissable sans son accord.</label>
        </fieldset>`
}

/** Branche le bloc photo : la photo déjà publiée, ou la nouvelle une fois envoyée au serveur. */
function brancherPhoto(vue: HTMLElement, initiale: string, nom: string) {
  let photo = initiale
  const vuePhoto = () => {
    $('#c-photo-vue', vue).innerHTML = photo ? `<img src="./contenus/${esc(ctx.territoire)}/photos/${esc(photo)}" alt="Photo actuelle de « ${esc(nom)} »" /><button class="m-btn small" type="button" id="c-sans-photo">Retirer la photo</button>` : ''
    const b = $('#c-sans-photo', vue); if (b) b.onclick = () => { photo = ''; vuePhoto() }
    $('#c-photo-btn', vue).textContent = photo ? 'Remplacer la photo' : 'Choisir une photo'
  }
  vuePhoto()
  $<HTMLInputElement>('#c-photo', vue).onchange = async ev => {
    const fichier = (ev.target as HTMLInputElement).files?.[0]
    if (!fichier) return
    try {
      statut('Envoi de la photo…')
      const image = await photoJpeg(fichier)
      const r = await api<{ photo: string }>(`/communes/${commune.slug}/photos`, { body: { image } })
      photo = r.photo; vuePhoto(); statut('Photo prête : cochez la case des droits, puis enregistrez.')
    } catch (err) { statut((err as Error).message || 'Photo illisible : essayez une autre image.') }
  }
  const droits = () => $<HTMLInputElement>('#c-droits', vue).checked
  return {
    /** nouvelle photo sans la case des droits cochée : on arrête et on le dit */
    verifier() {
      if (photo && photo !== initiale && !droits()) { statut('Cochez la case qui confirme le droit de publier la photo.'); $<HTMLInputElement>('#c-droits', vue).focus(); return false }
      return true
    },
    champs: (credit: string) => ({ photo, photo_credit: credit, photo_droits: droits() || (!!photo && photo === initiale) }),
  }
}

/** Case « nouveau » d'une fiche de lieu : badge et place en tête de la liste des lieux jusqu'à la date choisie (un an au plus). */
function blocNouveau(jusqu = '') {
  const actif = !!jusqu && jusqu >= auj()
  const dans = (j: number) => iso(new Date(Date.now() + j * 864e5))
  return `<fieldset class="m-nouveau"><legend>Nouveau dans la commune</legend>
    <label class="m-check"><input type="checkbox" name="nouveau" ${actif ? 'checked' : ''} /> Signaler comme nouveau : commerce, association ou service ouvert récemment</label>
    <label class="m-field"><span>Jusqu’au <small>(un an au plus ; ensuite le badge disparaît seul)</small></span><input type="date" name="nouveau_jusqu" value="${actif ? jusqu : dans(91)}" min="${auj()}" max="${dans(366)}" ${actif ? '' : 'disabled'} /></label></fieldset>`
}
/** Salle louée par la commune : replié tant qu'il est vide (la plupart des lieux ne sont pas des salles). */
function blocSalle(v: ChampsSalle = {}) {
  const loue = !!(v.a_louer || v.capacite || v.tarifs || v.reglement || v.reservation || v.equipements?.length)
  // option « Salles à louer » retirée : rien à saisir, mais ce qui était saisi est gardé tel quel
  if (!option('salles')) return (['capacite', 'tarifs', 'reglement', 'reservation'] as const).map(k => `<input type="hidden" name="${k}" value="${esc(v[k] || '')}" />`).join('')
    + (loue ? '<input type="hidden" name="a_louer" value="on" />' : '') + (v.equipements ?? []).map(x => `<input type="hidden" name="equipements" value="${esc(x)}" />`).join('')
  const eq = Object.entries(ctx.equipements_salle ?? {})
  return `<div class="m-salle">
    <label class="m-check-ligne"><input type="checkbox" name="a_louer"${loue ? ' checked' : ''} /> <span><strong>Cette salle se loue</strong>
      <small class="m-muted">La fiche entre dans la liste « Salles à louer » de la carte. Les détails ci-dessous sont facultatifs.</small></span></label>
    <div class="m-salle-detail">
      <p class="m-small m-muted">Affiché sur la fiche, sous « Louer cette salle ». La réservation se fait sur votre site ou celui de votre prestataire.</p>
      <div class="m-row">
        <label class="m-field"><span>Capacité <small>(personnes)</small></span><input type="number" name="capacite" min="1" max="20000" inputmode="numeric" value="${v.capacite || ''}" /></label>
        <label class="m-field"><span>Lien de réservation <small>(https://)</small></span><input type="url" name="reservation" placeholder="https://…" value="${esc(v.reservation ?? '')}" /></label>
      </div>
      <label class="m-field"><span>Tarifs <small>(300 caractères au plus)</small></span><textarea name="tarifs" maxlength="300" placeholder="Ex. : habitants 150 € le week-end, extérieurs 300 € ; gratuit pour les associations de la commune.">${esc(v.tarifs ?? '')}</textarea></label>
      <label class="m-field"><span>Règlement de la salle <small>(lien https:// vers le document)</small></span><input type="url" name="reglement" placeholder="https://…/reglement.pdf" value="${esc(v.reglement ?? '')}" /></label>
      ${eq.length ? `<fieldset><legend>Équipements <small class="m-muted">(facultatif)</small></legend><div class="m-pills">
        ${eq.map(([id, nom]) => `<label class="m-check"><input type="checkbox" name="equipements" value="${esc(id)}"${v.equipements?.includes(id) ? ' checked' : ''} /> ${esc(nom)}</label>`).join('')}</div></fieldset>` : ''}
    </div>
  </div>`
}
const champsSalle = (fd: FormData) => {
  const t = (k: string) => String(fd.get(k) ?? '').trim()
  const aLouer = fd.get('a_louer') === 'on'
  return { a_louer: aLouer, capacite: t('capacite'), tarifs: t('tarifs'), reglement: t('reglement'), reservation: t('reservation'), equipements: fd.getAll('equipements').map(String) }
}

function brancherNouveau(f: HTMLFormElement) {
  const c = f.elements.namedItem('nouveau') as HTMLInputElement, d = f.elements.namedItem('nouveau_jusqu') as HTMLInputElement
  c.onchange = () => { d.disabled = !c.checked }
  return () => (c.checked ? d.value : '')
}

async function formCorrection(vue: HTMLElement, panneau: HTMLElement, p: Osm, fermer: () => void) {
  fermerCarteLieu()
  const c = p.correction ?? {}
  const v = { nom: c.nom ?? p.nom, cat: c.cat ?? p.cat, lat: c.lat ?? p.lat, lon: c.lon ?? p.lon, horaires: c.horaires ?? horairesClairs(p.horaires), tel: c.tel ?? p.tel, web: c.web ?? p.web,
    description: c.description ?? '', photo: c.photo ?? '', credit: c.photo_credit ?? '' }
  panneau.innerHTML = `
    <section class="m-card" aria-labelledby="t-corr">
      <h2 id="t-corr">Modifier « ${esc(p.nom)} »</h2>
      <p class="m-small m-muted">Fiche reprise d’OpenStreetMap${p.horaires || p.tel || p.web ? ' et des annuaires publics' : ''}. Vos changements remplacent ceux de la fiche d’origine et sont gardés à chaque mise à jour. Les champs laissés tels quels continuent de suivre la source.</p>
      <form id="f-corr">
        <div class="m-row">
          <label class="m-field"><span>Nom</span><input type="text" name="nom" maxlength="90" required /></label>
          <label class="m-field"><span>Catégorie</span><select name="cat">${ctx.categories.map(k => `<option value="${esc(k.id)}">${esc(k.label)}</option>`).join('')}</select></label>
        </div>
        <fieldset><legend>Position</legend>
          <p class="m-small m-muted" id="pos-aide">Faites glisser le point bleu, cliquez sur la carte ou indiquez une adresse. Le petit rond gris marque la position d’origine.</p>
          <div id="c-carte" class="c-carte" role="application" aria-label="Carte : position du lieu" aria-describedby="pos-aide"></div>
          <div class="m-row">
            <label class="m-field"><span>Placer à une adresse <small>(facultatif)</small></span><input type="text" id="c-adr" maxlength="160" placeholder="Ex. : 12 rue de la Mairie" /></label>
            <div class="m-actions c-pos-actions"><button class="m-btn small" type="button" id="c-placer">Placer à cette adresse</button><button class="m-btn small" type="button" id="c-origine">Position d’origine</button></div>
          </div>
          <p id="c-pos" class="m-geo" aria-live="polite"></p>
        </fieldset>
        <div class="m-row">
          <label class="m-field"><span>Horaires <small>(facultatif)</small></span><input type="text" name="horaires" maxlength="200" placeholder="Ex. : lun.-ven. 8 h 30 – 12 h ; sam. 9 h – 12 h" /></label>
          <label class="m-field"><span>Téléphone <small>(facultatif)</small></span><input type="tel" name="tel" maxlength="30" /></label>
        </div>
        <label class="m-field"><span>Site <small>(facultatif, https://)</small></span><input type="url" name="web" placeholder="https://…" /></label>
        <label class="m-field"><span>Description courte <small>(facultatif, 300 caractères au plus)</small></span><textarea name="description" maxlength="300" placeholder="Ex. : accueil du public au rez-de-chaussée, parking à l’arrière."></textarea></label>
        ${blocNouveau(c.nouveau_jusqu)}
        ${blocSalle(c)}
        ${blocPhoto()}
        <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}Enregistrer</button><button class="m-btn" type="button" id="c-annuler">Annuler</button>${p.correction ? '<button class="m-btn danger" type="button" id="c-retour">Revenir à la fiche d’origine</button>' : ''}</div>
      </form>
    </section>`
  const f = $<HTMLFormElement>('#f-corr', vue)
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement
  for (const k of ['nom', 'cat', 'horaires', 'tel', 'web', 'description'] as const) el(k).value = v[k]
  el('photo_credit').value = v.credit
  let pos: [number, number] = [v.lon, v.lat]
  const posTexte = () => {
    const d = Math.hypot((pos[0] - p.lon) * 111320 * Math.cos(p.lat * Math.PI / 180), (pos[1] - p.lat) * 110540)
    $('#c-pos', vue).textContent = d < 2 ? 'Position d’origine.' : `Position déplacée de ${Math.round(d)} m.`
  }
  posTexte()
  const zone = $('#c-carte', vue)
  import('./mairieCarte').then(({ pointCarte }) => {
    if (!zone.isConnected) return
    carteLieu = pointCarte(zone, pos, [p.lon, p.lat], (lon, lat) => { pos = [lon, lat]; posTexte() })
  })
  $('#c-origine', vue).onclick = () => { pos = [p.lon, p.lat]; carteLieu?.placer(p.lon, p.lat); posTexte() }
  $('#c-placer', vue).onclick = async () => {
    const q = $<HTMLInputElement>('#c-adr', vue).value.trim()
    if (!q) { $('#c-pos', vue).textContent = 'Saisissez d’abord une adresse.'; return }
    try {
      const [a] = await chercherAdresses(q, 1)
      if (!a) { $('#c-pos', vue).textContent = 'Adresse introuvable à ' + ctx.nom + '.'; return }
      pos = a.geometry.coordinates; carteLieu?.placer(pos[0], pos[1]); posTexte()
      $('#c-pos', vue).textContent += ` (${a.properties.label})`
    } catch { $('#c-pos', vue).textContent = 'Service d’adresses indisponible, réessayez.' }
  }
  const ph = brancherPhoto(vue, v.photo, v.nom)
  const nouveau = brancherNouveau(f)
  $('#c-annuler', vue).onclick = () => { if (quitterPanneau()) fermer() }
  const retour = $('#c-retour', vue)
  if (retour) retour.onclick = async () => {
    if (!demander('Revenir à la fiche d’origine ? Vos changements (et la photo) seront supprimés.')) return
    try { await api(`/communes/${commune.slug}/corrections`, { body: { cle: p.cle, annuler: true } }); statut('Fiche d’origine rétablie.'); panneauModifie = false; fermer() } catch (err) { statut((err as Error).message) }
  }
  f.onsubmit = async ev => {
    ev.preventDefault()
    if (!ph.verifier()) return
    const fd = new FormData(f)
    const t = (k: string) => String(fd.get(k) ?? '').trim()
    // horaires d'origine laissés tels quels (affichés en clair) : renvoyés au format d'origine, pour continuer de suivre la source
    const horaires = t('horaires') === horairesClairs(p.horaires) ? p.horaires : t('horaires')
    const body = { cle: p.cle, nom: t('nom'), cat: t('cat'), lat: pos[1], lon: pos[0], horaires, tel: t('tel'), web: t('web'), description: t('description'), ...ph.champs(t('photo_credit')), nouveau_jusqu: nouveau(), ...champsSalle(fd) }
    try {
      await api(`/communes/${commune.slug}/corrections`, { body })
      statut(`« ${body.nom} » est corrigé : visible dans une minute au plus.`)
      panneauModifie = false; fermer()
    } catch (err) { statut((err as Error).message) }
  }
}

// ------------------------------------------------------------------ statistiques

// ------------------------------------------------------------------ communes de l'intercommunalité

/** Intercommunalité : ses communes, actives ou non ; une commune s'active ici (espace mairie aussitôt, encart le lendemain).
 * Pour une commune pas encore active, l'intercommunalité peut relier l'agenda de son site (mode « agenda » du panneau). */
async function vueCommunes(vue: HTMLElement, activer?: Membre, mode: 'activer' | 'agenda' = 'activer') {
  const { mois, membres } = await api<{ mois: string; membres: Membre[] }>(`/communes/${commune.slug}/membres`)
  const actives = membres.filter(m => m.slug), autres = membres.filter(m => !m.slug)
  const { liste, panneau } = volets(vue, !!activer, 'Communes', '')
  const itemA = (m: Membre) => `<li class="m-item"><div class="t"><span>${m.encart ? '<span class="m-badge ok">Encart prêt</span>' : '<span class="m-badge warn">Encart demain matin</span>'}${m.comptes ? '' : '<span class="m-badge off">Aucun compte</span>'}</span>
      <strong>${esc(m.nom)}</strong><span class="m-small m-muted">${m.comptes} compte${m.comptes > 1 ? 's' : ''} d'agent · ${m.affichages} affichage${m.affichages > 1 ? 's' : ''} de l'encart en ${esc(fmtMois(mois).toLowerCase())}</span></div>
      ${m.par_agglo ? `<div class="m-actions"><button class="m-btn small" data-agent="${esc(m.insee)}">Ajouter un agent<span class="m-sr"> à ${esc(m.nom)}</span></button></div>` : ''}</li>`
  const itemI = (m: Membre) => `<li class="m-item off"><div class="t">${m.agenda ? `<span>${etatAgendaSite(m.agenda).replace(/<\/span>.*$/s, '</span>')}</span>` : ''}<strong>${esc(m.nom)}</strong><span class="m-small m-muted">Pas encore active${m.agenda ? ' · agenda de son site repris sur la carte' : ''}</span></div>
      <div class="m-actions"><button class="m-btn small" data-agenda="${esc(m.insee)}">Agenda du site<span class="m-sr"> ${esc(deNom(m.nom))}</span></button><button class="m-btn small" data-activer="${esc(m.insee)}">Activer<span class="m-sr"> ${esc(m.nom)}</span></button></div></li>`
  liste.innerHTML = `
    <p class="m-intro">Une commune active a son espace mairie pour tenir sa carte à jour (lieux, messages, événements, travaux) et son encart de prochains départs, construit le lendemain matin.
      Vos propres contenus restent les vôtres : les communes ne les voient pas dans leur espace, et vous ne voyez pas les leurs.
      Sans attendre qu’une commune soit active, vous pouvez relier l’agenda de son site : ses événements sont repris sur la carte à son nom.</p>
    <h2>Actives <span class="m-count">${actives.length}</span></h2>
    ${actives.length ? `<ul class="m-list m-card">${actives.map(itemA).join('')}</ul>` : vide('bus', 'Aucune commune active pour l’instant. Activez-en une ci-dessous : son espace s’ouvre aussitôt.')}
    <h2>À activer <span class="m-count">${autres.length}</span></h2>
    ${autres.length ? `<ul class="m-list m-card">${autres.map(itemI).join('')}</ul>` : vide('check', 'Toutes vos communes sont actives.')}`
  const m = activer
  if (m && mode === 'agenda') {
    const d: EtatAgendaSite = m.agenda ?? { url: '', modifie: '', etat: null }
    panneau.innerHTML = `
      <section class="m-card" aria-labelledby="t-agenda-m">
        <h2 id="t-agenda-m">Agenda du site ${esc(deNom(m.nom))}</h2>
        <p class="m-small m-muted">Les événements publiés sur le site de la commune sont repris sur la carte à chaque mise à jour, au nom de sa mairie. Un événement que plusieurs sites relaient n’apparaît qu’une fois. Si la commune devient active, elle retrouve cette adresse dans son espace.</p>
        <form id="f-agenda-m" novalidate>
          <label class="m-field"><span>Adresse de l’agenda du site <small>(commence par https://)</small></span>
            <input type="url" name="url" inputmode="url" autocomplete="url" maxlength="500" spellcheck="false" placeholder="https://www.ma-commune.fr/agenda" aria-describedby="agm-etat agm-aide" value="${esc(d.url)}" /></label>
          <p id="agm-etat" class="m-small m-site-etat">${etatAgendaSite(d)}</p>
          <p id="agm-aide" class="m-small m-muted">Formats acceptés : flux iCal, agenda OpenAgenda, agenda WordPress (The Events Calendar), ou page d’agenda présentée mois par mois (sites Concrete CMS).</p>
          <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}Enregistrer</button>${d.url ? '<button class="m-btn" type="button" id="b-agm-retirer">Ne plus reprendre cet agenda</button>' : ''}</div>
        </form>
      </section>`
    const f = $<HTMLFormElement>('#f-agenda-m', vue), inp = f.elements.namedItem('url') as HTMLInputElement
    const enregistrer = async (url: string) => {
      try {
        await api(`/communes/${commune.slug}/agenda-membre`, { method: 'PUT', body: { insee: m.insee, url } })
        statut(url ? `Agenda ${deNom(m.nom)} enregistré : ses événements arriveront à la prochaine mise à jour.` : `L’agenda ${deNom(m.nom)} n’est plus repris.`)
        panneauModifie = false; focusApres = '#tab-communes'; fermerTiroir(); vueCommunes(vue)
      } catch (err) {
        inp.setAttribute('aria-invalid', 'true')
        $('#agm-etat', vue).innerHTML = `<span class="m-badge danger">Refusée</span> ${esc((err as Error).message)}`
        statut((err as Error).message)
        inp.focus()
      }
    }
    inp.oninput = () => inp.removeAttribute('aria-invalid')
    f.onsubmit = ev => {
      ev.preventDefault()
      const url = inp.value.trim()
      if (!url) { statut('Indiquez l’adresse de l’agenda, ou choisissez « Ne plus reprendre cet agenda ».'); inp.focus(); return }
      enregistrer(url)
    }
    const retirer = $('#b-agm-retirer', vue)
    if (retirer) retirer.onclick = () => enregistrer('')
  } else if (m) {
    const deja = !!m.slug
    panneau.innerHTML = `
      <section class="m-card" aria-labelledby="t-activer">
        <h2 id="t-activer">${deja ? `Ajouter un agent à ${esc(m.nom)}` : `Activer ${esc(m.nom)}`}</h2>
        <p class="m-small m-muted">${deja ? 'L’agent reçoit un e-mail qui lui indique où se connecter. Il se connecte ensuite avec un lien envoyé à cette adresse, sans mot de passe.'
          : 'L’espace mairie de la commune s’ouvre aussitôt ; son encart de prochains départs est construit demain matin. Indiquez l’agent qui tiendra la carte à jour : il reçoit un e-mail pour se connecter.'}</p>
        <form id="f-activer">
          <label class="m-field"><span>E-mail de l'agent${deja ? '' : ' <small>(facultatif : vous pourrez l’ajouter plus tard)</small>'}</span><input type="email" name="email" autocomplete="off" maxlength="200"${deja ? ' required' : ''} placeholder="Ex. : accueil@mairie-exemple.fr" /></label>
          <label class="m-field"><span>Nom affiché du compte <small>(facultatif)</small></span><input type="text" name="nom_agent" maxlength="80" placeholder="Mairie ${esc(/^[aeiouyhéèêâîô]/i.test(m.nom) ? 'd’' : 'de ')}${esc(m.nom)}" /></label>
          <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}${deja ? 'Ajouter l’agent' : `Activer ${esc(m.nom)}`}</button></div>
        </form>
      </section>`
    const f = $<HTMLFormElement>('#f-activer', vue)
    f.onsubmit = async ev => {
      ev.preventDefault()
      const fd = new FormData(f), email = String(fd.get('email') || '').trim()
      const b = f.querySelector<HTMLButtonElement>('button[type=submit]')!
      b.disabled = true
      try {
        const r = await api<{ invite: boolean }>(`/communes/${commune.slug}/membres`, { body: { insee: m.insee, email, nom_agent: String(fd.get('nom_agent') || '').trim() } })
        statut(`${deja ? `Agent ajouté à ${m.nom}` : `${m.nom} est active`}${email ? (r.invite ? ' : e-mail envoyé à l’agent.' : ' : l’e-mail n’a pas pu partir, prévenez l’agent vous-même.') : '.'}`)
        panneauModifie = false; focusApres = '#tab-communes'; fermerTiroir(); vueCommunes(vue)
      } catch (err) { b.disabled = false; statut((err as Error).message) }
    }
  }
  const ouvrir = (attr: string, mode: 'activer' | 'agenda' = 'activer') => $$<HTMLButtonElement>(`[${attr}]`, vue).forEach(b => (b.onclick = () => ouvrirDepuis(`[${attr}="${b.getAttribute(attr)}"]`, () => vueCommunes(vue, membres.find(x => x.insee === b.getAttribute(attr)), mode))))
  ouvrir('data-activer'); ouvrir('data-agent'); ouvrir('data-agenda', 'agenda')
  finVolets(vue, !!activer, () => { fermerTiroir(); vueCommunes(vue) })
}

/** Tableau de chiffres : en-têtes de colonnes et de lignes déclarés, titre lu avec le tableau. */
const tableau = (premiere: string, colonnes: string[], lignes: (string | number)[][], titre: string) => `
  <div class="m-card m-table" tabindex="0" role="region" aria-label="${esc(titre)}"><table aria-label="${esc(titre)}">
    <thead><tr><th scope="col">${esc(premiere)}</th>${colonnes.map(c => `<th scope="col" class="n">${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${lignes.map(([k, ...v]) => `<tr><th scope="row">${esc(k)}</th>${v.map(x => `<td class="n">${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`

async function vueStats(vue: HTMLElement, mois = auj().slice(0, 7)) {
  const s = await api<Stats>(`/communes/${commune.slug}/stats?mois=${mois}`)
  const total = s.jours.reduce((a, j) => a + j.affichages, 0)
  const h = s.historique.find(x => x.mois === mois)
  const max = Math.max(1, ...s.jours.map(j => j.affichages))
  const prev = (() => { const [y, m] = mois.split('-').map(Number); return iso(new Date(y, m - 2, 1)).slice(0, 7) })()
  const next = (() => { const [y, m] = mois.split('-').map(Number); return iso(new Date(y, m, 1)).slice(0, 7) })()
  vue.innerHTML = `
    <div class="m-monthnav" style="margin-top:14px"><button class="m-btn small" id="b-prev">← <span class="m-sr">Mois précédent : </span>${fmtMois(prev)}</button><strong>${fmtMois(mois)}</strong>${next <= auj().slice(0, 7) ? `<button class="m-btn small" id="b-next"><span class="m-sr">Mois suivant : </span>${fmtMois(next)} →</button>` : ''}</div>
    ${blocConsultations(s, mois)}
    <h2>L’encart sur votre site</h2>
    <div class="m-kpis">
      <div class="m-kpi">${ic('eye')}<strong>${total}</strong><span>affichages de l'encart</span></div>
      <div class="m-kpi">${ic('click')}<strong>${h?.clics ?? 0}</strong><span>ouvertures de la carte depuis l'encart</span></div>
      <div class="m-kpi">${ic('percent')}<strong>${total ? (((h?.clics ?? 0) * 100) / total).toFixed(1).replace('.', ',') : '0'} %</strong><span>des affichages suivis d'un clic</span></div>
    </div>
    ${total ? '' : `<div style="margin-top:12px">${vide('chart', 'Pas encore d’affichage ce mois-ci : les chiffres apparaissent dès que l’encart est en place sur votre site.')}</div>`}
    <h3>Par jour</h3>
    <div class="m-bars" role="img" aria-label="Affichages par jour en ${fmtMois(mois)}, de 0 à ${max}">${s.jours.map(j => `<div class="${j.affichages ? '' : 'zero'}" style="height:${(j.affichages / max) * 100}%" title="${fmtDate(j.jour)} : ${j.affichages}"></div>`).join('')}</div>
    <div class="m-axis"><span>1er</span><span>${s.jours.length}</span></div>
    <details class="m-jours"><summary>Les chiffres jour par jour</summary>${tableau('Jour', ['Affichages'], s.jours.map(j => [fmtDate(j.jour), j.affichages]), 'Affichages par jour')}</details>
    <h3>Six derniers mois</h3>
    ${tableau('Mois', ['Affichages', 'Clics vers la carte'], s.historique.slice().reverse().map(x => [fmtMois(x.mois), x.affichages, x.clics]), 'Six derniers mois')}
    ${s.formats.length ? `<h3>Où l'encart est vu</h3>${([
      ['Site', s.sites], ['Format', s.formats.map(([k, v]) => [{ complet: 'Complet', compact: 'Compact', venir: 'Comment venir', agenda: 'Agenda', grille: 'Agenda en grille' }[k] ?? k, v])], ['Appareil', s.appareils],
    ] as [string, [string, number][]][]).filter(([, l]) => l.length).map(([nom, l]) => tableau(nom, ['Affichages'], l, `Affichages par ${nom.toLowerCase()}`)).join('')}` : ''}
    <p class="m-small m-muted">Ce sont des affichages, pas des personnes : le service ne collecte ni adresse IP ni cookie. Les robots sont exclus.</p>
    <section class="m-card" id="m-mesure" aria-labelledby="t-mesure"></section>`
  sectionMesureAudience($('#m-mesure', vue))
  $('#b-prev', vue).onclick = () => vueStats(vue, prev)
  const n = $('#b-next', vue); if (n) n.onclick = () => vueStats(vue, next)
}

type MesureAudience = { outil?: 'matomo' | 'ga'; url?: string; site?: number; id?: string }
/** Outil de mesure d'audience de la mairie (ADR-038) : Matomo, transmis par le serveur sans cookie ; Google Analytics,
 *  chargé seulement après l'accord de l'habitant (bandeau sur la carte), jamais dans les encarts. */
async function sectionMesureAudience(el: HTMLElement) {
  let m: MesureAudience
  try { m = (await api<{ mesure: MesureAudience }>(`/communes/${commune.slug}/mesure-audience`)).mesure ?? {} } catch { return }
  if (!el.isConnected) return
  const outil = m.outil ?? ''
  el.innerHTML = `
    <h2 id="t-mesure">${ic('chart')}Votre outil de mesure d’audience</h2>
    <p class="m-intro">Facultatif : recevez la fréquentation de la carte de la commune dans l’outil que vous utilisez déjà pour votre site.</p>
    <form id="f-mesure" novalidate>
      <fieldset><legend>Outil</legend><div class="m-radio">
        <label><input type="radio" name="outil" value=""${outil ? '' : ' checked'} /> Aucun <small class="m-muted">(le bilan ci-dessus suffit)</small></label>
        <label><input type="radio" name="outil" value="matomo"${outil === 'matomo' ? ' checked' : ''} /> Matomo <small class="m-muted">(sans cookie, sans bandeau pour les habitants)</small></label>
        <label><input type="radio" name="outil" value="ga"${outil === 'ga' ? ' checked' : ''} /> Google Analytics <small class="m-muted">(avec l’accord de chaque habitant)</small></label>
      </div></fieldset>
      <div class="m-mesure-matomo"${outil === 'matomo' ? '' : ' hidden'}>
        <div class="m-row">
          <label class="m-field"><span>Adresse de votre Matomo <small>(https://)</small></span><input type="url" name="url" inputmode="url" spellcheck="false" maxlength="200" placeholder="https://stats.ma-commune.fr" value="${esc(m.url ?? '')}" /></label>
          <label class="m-field"><span>Numéro du site <small>(idSite)</small></span><input type="number" name="site" min="1" max="99999" inputmode="numeric" placeholder="3" value="${m.site ?? ''}" /></label>
        </div>
        <p class="m-small m-muted">Matomo reçoit les ouvertures de la carte, les affichages de vos encarts et les fiches consultées (lieux, événements, balades, « Comment y aller », recherches sans résultat). C’est notre serveur qui les transmet : rien n’est installé chez l’habitant, ni cookie, ni adresse IP, ni identifiant. Chaque page vue compte comme une visite. Si votre Matomo n’accepte que certaines adresses, ajoutez <code>carte.filanea.fr</code> aux adresses du site.</p>
      </div>
      <div class="m-mesure-ga"${outil === 'ga' ? '' : ' hidden'}>
        <label class="m-field"><span>Identifiant de mesure <small>(commence par G-)</small></span><input type="text" name="id" spellcheck="false" autocomplete="off" maxlength="14" placeholder="G-AB12CD34EF" value="${esc(m.id ?? '')}" /></label>
        <p class="m-small m-muted">Google Analytics dépose des cookies et transmet les données à Google : la carte de la commune affiche donc un bandeau, et rien n’est mesuré chez un habitant qui refuse ou qui a activé « Ne pas pister » dans son navigateur. Il mesure les écrans de la carte, pas les encarts : il y faudrait un second bandeau sur votre site. Pensez à le mentionner dans la politique de confidentialité de votre site.</p>
      </div>
      <p id="mesure-etat" class="m-small" role="status"></p>
      <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}Enregistrer</button></div>
    </form>`
  const f = $<HTMLFormElement>('#f-mesure', el)
  const montrer = () => {
    const v = (f.elements.namedItem('outil') as RadioNodeList).value
    $('.m-mesure-matomo', f).hidden = v !== 'matomo'
    $('.m-mesure-ga', f).hidden = v !== 'ga'
  }
  f.onchange = montrer
  f.onsubmit = async ev => {
    ev.preventDefault()
    const v = (f.elements.namedItem('outil') as RadioNodeList).value
    const champ = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim()
    const corps = v === 'matomo' ? { outil: v, url: champ('url'), site: Number(champ('site')) } : v === 'ga' ? { outil: v, id: champ('id') } : {}
    try {
      await api(`/communes/${commune.slug}/mesure-audience`, { method: 'PUT', body: corps })
      $('#mesure-etat', el).textContent = ''
      statut(v === 'matomo' ? 'Matomo enregistré : la fréquentation y arrive dans les minutes qui suivent.' : v === 'ga' ? 'Google Analytics enregistré : la carte demandera l’accord des habitants.' : 'Plus aucun outil de mesure n’est branché.')
    } catch (err) {
      $('#mesure-etat', el).innerHTML = `<span class="m-badge danger">Refusé</span> ${esc((err as Error).message)}`
      statut((err as Error).message)
    }
  }
}

/** Bilan d'usage : fiches ouvertes, « Comment y aller », recherches sans résultat, sur la carte ouverte sur la commune. */
function blocConsultations(s: Stats, mois: string): string {
  const c = s.consultations
  if (!c || !('top' in c)) return ''
  const t = c.totaux
  const ouvertures = t.lieu + t.evenement + t.balade
  const table = (titre: string, lignes: [string, number][], unite: string, videTxt: string) => `
    <h3>${titre}</h3>
    ${lignes.length ? tableau(titre.startsWith('Recherches') ? 'Recherche' : 'Nom', [unite], lignes, titre) : `<p class="m-muted m-small">${videTxt}</p>`}`
  return `
    <h2>Ce que consultent les habitants</h2>
    <p class="m-intro">Sur la carte ouverte sur ${esc(ctx.nom)} (lien de votre site, encart, application installée), en ${fmtMois(mois)}.</p>
    <div class="m-kpis">
      <div class="m-kpi">${ic('pin')}<strong>${t.lieu}</strong><span>${t.lieu > 1 ? 'fiches de lieux ouvertes' : 'fiche de lieu ouverte'}</span></div>
      <div class="m-kpi">${ic('agenda')}<strong>${t.evenement}</strong><span>${t.evenement > 1 ? 'événements consultés' : 'événement consulté'}</span></div>
      <div class="m-kpi">${ic('trace')}<strong>${t.balade}</strong><span>${t.balade > 1 ? 'balades consultées' : 'balade consultée'}</span></div>
      <div class="m-kpi">${ic('bus')}<strong>${t.itineraire}</strong><span>« Comment y aller » ${t.itineraire > 1 ? 'demandés' : 'demandé'}</span></div>
    </div>
    ${ouvertures || t.itineraire || t.recherche ? `
      ${table('Lieux les plus consultés', c.top.lieu, 'Ouvertures', 'Aucune fiche de lieu ouverte ce mois-ci.')}
      ${table('Événements les plus consultés', c.top.evenement, 'Ouvertures', 'Aucun événement consulté ce mois-ci.')}
      ${c.top.balade.length ? table('Balades les plus consultées', c.top.balade, 'Ouvertures', '') : ''}
      ${table('Destinations de « Comment y aller »', c.top.itineraire, 'Demandes', 'Aucun itinéraire demandé depuis une fiche ce mois-ci.')}
      ${table('Recherches sans résultat', c.top.recherche, 'Fois', t.recherche ? `Aucune recherche sans résultat faite au moins ${c.seuil_recherche} fois.` : 'Aucune recherche sans résultat ce mois-ci.')}
      <p class="m-small m-muted">Une recherche sans résultat revient souvent ? C’est peut-être un lieu à ajouter dans l’onglet Lieux, ou un nom que les habitants emploient autrement.</p>`
    : `<div style="margin-top:12px">${vide('chart', 'Pas encore de consultation comptée ce mois-ci.')}</div>`}
    <p class="m-small m-muted">Des ouvertures, pas des personnes : l’application n’envoie aucun identifiant, rien n’est enregistré sur le téléphone des habitants, et chaque élément n’est compté qu’une fois par visite. Les recherches sont réduites à des mots (sans chiffres) et ne s’affichent qu’à partir de ${c.seuil_recherche} fois.</p>`
}

// ------------------------------------------------------------------ code de l'encart

// ------------------------------------------------------------------ identité de la commune

/** Logo choisi par la mairie : redessiné en PNG (transparence gardée, métadonnées retirées), 512 pixels au plus. */
async function logoPng(fichier: File): Promise<string> {
  const url = URL.createObjectURL(fichier)
  try {
    const img = new Image()
    img.src = url
    await img.decode().catch(() => { throw new Error('Image illisible : essayez un fichier PNG, JPEG ou SVG.') })
    const w = img.naturalWidth || 512, h = img.naturalHeight || 512
    for (const cote of [512, 384, 256]) {
      const k = Math.min(1, cote / Math.max(w, h))
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k))
      if (Math.min(c.width, c.height) < 32) throw new Error('Logo trop petit : 32 pixels de côté au moins.')
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      const png = c.toDataURL('image/png')
      if (png.length * 0.75 < 190 * 1024) return png
    }
    throw new Error('Logo trop détaillé : essayez une version plus simple ou plus petite.')
  } finally { URL.revokeObjectURL(url) }
}

const COUCHES: [Couche, string][] = [['urbain', 'Bus urbains'], ['tad', 'Transport à la demande'], ['scolaire', 'Lignes scolaires'], ['region', 'Cars régionaux'],
  ['gares', 'Gares et trains'], ['lieux', 'Lieux utiles'], ['parcours', 'Balades'], ['evenements', 'Agenda']]

async function vueIdentite(vue: HTMLElement) {
  let logo = identite.logo ?? ''
  const de = /^[aeiouyhàâéèêëîïôöûü]/i.test(ctx.nom) ? 'd’' : 'de '
  vue.innerHTML = `
    <p class="m-intro">Votre commune d’abord : son logo, son nom, sa couleur et votre message d’accueil s’affichent en tête de la carte quand on l’ouvre sur ${esc(ctx.nom)}, et l’encart prend sa couleur. ${esc(BRAND.name)} n’y figure plus qu’en petit.</p>
    <form id="f-id" class="m-id">
      <section class="m-card" aria-labelledby="t-logo">
        <h2 id="t-logo">${ic('palette')}Logo</h2>
        <div class="m-id-logo"><div class="m-id-tuile" id="id-logo-vue"></div>
          <div class="m-id-logo-txt">
            <div class="m-fichier"><input type="file" id="id-logo" class="m-fichier-input" accept="image/png,image/svg+xml,image/jpeg,image/webp" aria-describedby="id-logo-aide" />
              <label for="id-logo" class="m-btn" id="id-logo-btn">${logo ? 'Remplacer le logo' : 'Choisir un logo'}</label></div>
            <p class="m-small m-muted" id="id-logo-aide">PNG ou SVG de préférence, sur fond transparent ; JPEG accepté.</p>
            <button class="m-btn small" type="button" id="id-sans-logo">Retirer le logo</button>
          </div></div>
      </section>
      <section class="m-card" aria-labelledby="t-couleur">
        <h2 id="t-couleur">Couleur et nom</h2>
        <div class="m-row">
          <div class="m-field"><label for="id-couleur">Couleur de la commune</label><span class="m-id-couleur"><input type="color" id="id-couleur" name="couleur" value="${esc(identite.couleur || '#3348d6')}" /><input type="text" name="couleur_hex" maxlength="7" pattern="#[0-9a-fA-F]{6}" value="${esc(identite.couleur || '#3348d6')}" aria-label="Code de la couleur" /></span></div>
          <label class="m-field"><span>Nom affiché <small>(facultatif)</small></span><input type="text" name="nom" maxlength="60" placeholder="${esc(ctx.nom)}, ou Ville ${esc(de + ctx.nom)}…" value="${esc(identite.nom ?? '')}" /></label>
        </div>
        <p class="m-small" id="id-contraste" aria-live="polite"></p>
      </section>
      <section class="m-card" aria-labelledby="t-accueil">
        <h2 id="t-accueil">${ic('info')}Message d’accueil</h2>
        <p class="m-small m-muted">Une phrase en haut de l’accueil « Près d’ici », sous vos alertes : bienvenue, rendez-vous du moment, rappel utile. Chaque habitant peut la fermer ; elle revient si vous la changez. Laissez vide pour ne rien afficher.</p>
        <label class="m-field"><span>Message <small>(texte simple, ${ACCUEIL_MAX} caractères au plus)</small></span>
          <textarea name="accueil_texte" maxlength="${ACCUEIL_MAX}" rows="3" aria-describedby="acc-compte" placeholder="Ex. : Bienvenue ! Retrouvez ici les horaires des bus, les lieux et l’agenda de la commune.">${esc(identite.accueil?.texte ?? '')}</textarea></label>
        <p class="m-small m-muted m-compteur" id="acc-compte"></p>
        <p class="m-sr" id="acc-compte-annonce" aria-live="polite"></p>
        <div class="m-row">
          <label class="m-field"><span>Lien <small>(facultatif, adresse https://)</small></span><input type="url" name="accueil_lien" maxlength="300" pattern="https://.+" placeholder="https://" value="${esc(identite.accueil?.lien ?? '')}" /></label>
          <label class="m-field"><span>Intitulé du lien <small>(facultatif)</small></span><input type="text" name="accueil_intitule" maxlength="40" placeholder="En savoir plus" value="${esc(identite.accueil?.lien ? identite.accueil.intitule ?? '' : '')}" /></label>
        </div>
      </section>
      <section class="m-card" aria-labelledby="t-carte-id">
        <h2 id="t-carte-id">${ic('pin')}Carte proposée aux habitants</h2>
        <p class="m-small m-muted">Ce que la carte montre à la première ouverture sur ${esc(ctx.nom)}. Chacun peut ensuite changer le fond et les couches sur son appareil.</p>
        <fieldset><legend>Préréglage</legend><div class="m-formats m-prereglages">${PREREGLAGES.map(x => `
          <label class="m-format"><input type="radio" name="prereglage" value="${x.id}" /><span class="m-carte-vignette" data-fond="${x.carte.fond}" data-ambiance="${x.carte.ambiance}" aria-hidden="true">${x.carte.couches.filter(c => ['lieux', 'parcours', 'evenements', 'urbain', 'tad', 'gares'].includes(c)).map(c => `<i class="c-${c}"></i>`).join('')}</span><strong>${x.nom}</strong><span>${x.texte}</span></label>`).join('')}
          <label class="m-format"><input type="radio" name="prereglage" value="" /><span class="m-carte-vignette" data-fond="plan" data-ambiance="sobre" aria-hidden="true"><i class="c-perso"></i></span><strong>Sur mesure</strong><span>Vos propres réglages, ci-dessous.</span></label>
        </div></fieldset>
        <details class="m-pli-carte"><summary>Régler en détail</summary>
          <fieldset><legend>Fond</legend><div class="m-radio">${([['plan', 'Plan'], ['ign', 'Plan IGN'], ['satellite', 'Photos aériennes'], ['velo', 'Plan vélo']] as const).map(([v, l]) => `<label><input type="radio" name="fond" value="${v}" />${l}</label>`).join('')}</div></fieldset>
          <fieldset><legend>Ambiance du plan</legend><div class="m-radio">${([['sobre', 'Sobre'], ['nature', 'Nature'], ['commune', 'Aux couleurs de la commune']] as const).map(([v, l]) => `<label><input type="radio" name="ambiance" value="${v}" />${l}</label>`).join('')}</div></fieldset>
          <fieldset><legend>Couches affichées au départ</legend><div class="m-radio">${COUCHES.map(([v, l]) => `<label><input type="checkbox" name="couche" value="${v}" />${l}</label>`).join('')}</div></fieldset>
        </details>
      </section>
      <section class="m-card" aria-labelledby="t-icones">
        <h2 id="t-icones">${ic('pin')}Icônes des lieux</h2>
        <p class="m-small m-muted">Les pastilles des lieux utiles sur la carte : leur forme, puis la couleur et le dessin de chaque catégorie. Le dessin reste obligatoire : la couleur seule ne suffit pas à reconnaître une catégorie.</p>
        <fieldset><legend>Forme des pastilles</legend><div class="m-radio">${(['rond', 'carre'] as const).map(fo => `<label><input type="radio" name="forme" value="${fo}" />${pastilleSvg(tracePicto('services'), '#4f5677', fo, 24)}${fo === 'rond' ? 'Rondes' : 'Carrées'}</label>`).join('')}</div></fieldset>
        <div class="m-id-icones" role="group" aria-label="Couleur et dessin par catégorie">${ctx.categories.map(c => `
          <div class="m-id-icone" data-cat="${esc(c.id)}" role="group" aria-label="${esc(c.label)}">
            <span class="m-id-icone-vue" aria-hidden="true"></span>
            <strong>${esc(c.label)}</strong>
            <label class="m-id-icone-champ"><span>Couleur</span><input type="color" name="ic-couleur-${esc(c.id)}" /></label>
            <label class="m-id-icone-champ"><span>Dessin</span><select name="ic-picto-${esc(c.id)}">${Object.entries(PICTOS).map(([k, p]) => `<option value="${k}">${esc(p.nom)}${PICTO_CATEGORIE[c.id] === k ? ' (d’origine)' : ''}</option>`).join('')}</select></label>
            <small class="m-id-icone-note" aria-live="polite"></small>
          </div>`).join('')}
        </div>
        <div class="m-actions"><button class="m-btn small" type="button" id="ic-commune">Toutes à la couleur de la commune</button><button class="m-btn small" type="button" id="ic-origine">Couleurs et dessins d’origine</button></div>
      </section>
      <section class="m-card" aria-labelledby="t-apercu-id">
        <h2 id="t-apercu-id">Aperçu sur la carte</h2>
        <div class="m-id-apercu" id="id-apercu" aria-hidden="true"></div>
        <p class="m-small m-muted">En haut de la carte, puis les boutons, le message d’accueil et les liens. La mention « avec ${esc(BRAND.name)} » reste en petit, pour dire qui fournit le service.</p>
      </section>
      <div class="m-actions"><button class="m-btn primary" type="submit">${ic('check')}Enregistrer</button><button class="m-btn" type="button" id="id-defaut">Revenir aux couleurs par défaut</button></div>
    </form>`
  const f = $<HTMLFormElement>('#f-id', vue)
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement
  // carte : préréglage ou réglage détaillé, l'un met l'autre à jour
  const carteDefaut: CarteCommune = { fond: 'plan', ambiance: 'sobre', couches: ['urbain', 'lieux', 'parcours', 'evenements'] }
  const carteForm = (): CarteCommune => ({
    fond: ($<HTMLInputElement>('input[name=fond]:checked', vue)?.value ?? 'plan') as Fond,
    ambiance: ($<HTMLInputElement>('input[name=ambiance]:checked', vue)?.value ?? 'sobre') as Ambiance,
    couches: $$<HTMLInputElement>('input[name=couche]:checked', vue).map(i => i.value as Couche),
  })
  const memeCarte = (a: CarteCommune, b: CarteCommune) => a.fond === b.fond && a.ambiance === b.ambiance && a.couches.length === b.couches.length && a.couches.every(c => b.couches.includes(c))
  const poserCarte = (c: CarteCommune) => {
    $$<HTMLInputElement>('input[name=fond]', vue).forEach(i => (i.checked = i.value === c.fond))
    $$<HTMLInputElement>('input[name=ambiance]', vue).forEach(i => (i.checked = i.value === c.ambiance))
    $$<HTMLInputElement>('input[name=couche]', vue).forEach(i => (i.checked = c.couches.includes(i.value as Couche)))
  }
  const cocherPrereglage = () => { const c = carteForm(), p = PREREGLAGES.find(x => memeCarte(x.carte, c)); $$<HTMLInputElement>('input[name=prereglage]', vue).forEach(i => (i.checked = i.value === (p?.id ?? ''))) }
  // icônes des lieux : forme, couleur et dessin par catégorie (seuls les écarts à l'origine sont enregistrés)
  const couleurOrigine = (id: string) => (ctx.categories.find(c => c.id === id)?.color ?? '#6b7280').toLowerCase()
  const poserIcones = (i: Partial<Icones>) => {
    $$<HTMLInputElement>('input[name=forme]', vue).forEach(x => (x.checked = x.value === (i.forme ?? 'rond')))
    for (const c of ctx.categories) {
      el(`ic-couleur-${c.id}`).value = i.cats?.[c.id]?.couleur ?? couleurOrigine(c.id)
      ;(f.elements.namedItem(`ic-picto-${c.id}`) as HTMLSelectElement).value = PICTOS[i.cats?.[c.id]?.picto ?? ''] ? i.cats![c.id].picto! : PICTO_CATEGORIE[c.id] ?? 'info'
    }
  }
  const iconesForm = (): Icones => {
    const cats: Icones['cats'] = {}
    for (const c of ctx.categories) {
      const couleur = el(`ic-couleur-${c.id}`).value.toLowerCase(), picto = (f.elements.namedItem(`ic-picto-${c.id}`) as HTMLSelectElement).value
      const v = { ...(couleur !== couleurOrigine(c.id) ? { couleur } : {}), ...(picto !== PICTO_CATEGORIE[c.id] ? { picto } : {}) }
      if (Object.keys(v).length) cats[c.id] = v
    }
    return { forme: ($<HTMLInputElement>('input[name=forme]:checked', vue)?.value ?? 'rond') as Forme, cats }
  }
  poserIcones(identite.icones ?? {})
  $$<HTMLInputElement>('.m-id-icones input, .m-id-icones select, input[name=forme]', vue).forEach(x => (x.oninput = x.onchange = () => maj()))
  $('#ic-commune', vue).onclick = () => { for (const c of ctx.categories) el(`ic-couleur-${c.id}`).value = el('couleur').value; maj() }
  $('#ic-origine', vue).onclick = () => { poserIcones({ forme: iconesForm().forme }); maj() }
  poserCarte(identite.carte?.fond && identite.carte.ambiance && identite.carte.couches ? identite.carte as CarteCommune : carteDefaut)
  cocherPrereglage()
  $$<HTMLInputElement>('input[name=prereglage]', vue).forEach(i => (i.onchange = () => { const p = PREREGLAGES.find(x => x.id === i.value); if (p) poserCarte(p.carte); else $<HTMLDetailsElement>('.m-pli-carte', vue).open = true; maj() }))
  $$<HTMLInputElement>('input[name=fond], input[name=ambiance], input[name=couche]', vue).forEach(i => (i.onchange = () => { cocherPrereglage(); maj() }))
  const maj = () => {
    const c = el('couleur').value, lisible = couleurLisible(c), nom = el('nom').value.trim() || ctx.nom
    $('#id-logo-vue', vue).innerHTML = logo ? `<img src="${esc(logoUrl(logo))}" alt="Logo actuel" />` : `<span class="m-muted m-small">Aucun logo</span>`
    $('#id-sans-logo', vue).hidden = !logo
    $('#id-logo-btn', vue).textContent = logo ? 'Remplacer le logo' : 'Choisir un logo'
    const r = contrasteBlanc(c)
    $('#id-contraste', vue).innerHTML = r >= 4.5
      ? `${ic('check')} Lisible : contraste de ${r.toFixed(1).replace('.', ',')}:1 avec le blanc.`
      : `Couleur claire (contraste ${r.toFixed(1).replace('.', ',')}:1) : pour rester lisible, la carte emploiera la teinte plus foncée <span class="m-id-pastille" style="background:${lisible}"></span> ${lisible}.`
    majCompteur()
    const acc = accueilForm()
    const carte = carteForm()
    const fondCarte = carte.fond === 'satellite' ? 'linear-gradient(135deg,#5d6b48,#8a8f6a 40%,#6f7f5a)' : carte.fond === 'velo' ? '#f2f0e8' : carte.fond === 'ign' ? '#f7f3ea'
      : (peintureAmbiance(carte.ambiance, c).find(x => x[0] === 'background')?.[2] ?? '#f2f3f0')
    $('#id-apercu', vue).style.background = fondCarte
    const icones = iconesForm()
    const pastille = (id: string, taille: number) => pastilleSvg(tracePicto(id, icones.cats[id]?.picto), couleurLisible(icones.cats[id]?.couleur ?? couleurOrigine(id), 3), icones.forme, taille)
    for (const c of ctx.categories) {
      const bloc = $(`.m-id-icone[data-cat="${c.id}"]`, vue), col = icones.cats[c.id]?.couleur ?? couleurOrigine(c.id)
      $('.m-id-icone-vue', bloc).innerHTML = pastille(c.id, 40)
      $('.m-id-icone-note', bloc).textContent = contrasteBlanc(col) < 3 ? `Couleur claire : affichée en ${couleurLisible(col, 3)} pour que le dessin reste visible.` : ''
    }
    $('#id-apercu', vue).innerHTML = `
      <div class="m-id-carte">
        <span class="m-id-pill">${logo ? `<img src="${esc(logoUrl(logo))}" alt="" />` : `<span class="m-id-point" style="background:${lisible}"></span>`}<strong>${esc(nom)}</strong><em>avec ${esc(BRAND.name)}</em></span>
        <span class="m-id-chips"><span style="background:${lisible};color:#fff">Autour de moi</span><span>Transports</span><span>Balades</span></span>
        ${acc.texte ? `<span class="m-id-accueil" style="--c:${lisible}"><span>${esc(acc.texte)}</span>${acc.lien ? `<span class="m-id-accueil-lien">${esc(acc.intitule || 'En savoir plus')} ↗</span>` : ''}<span class="m-id-accueil-x">✕</span></span>` : ''}
        <span class="m-id-lien" style="color:${lisible}">Comment y aller</span>
        <span class="m-id-pastilles">${ctx.categories.map(c => pastille(c.id, 30)).join('')}</span>
      </div>`
  }
  el('couleur').oninput = () => { el('couleur_hex').value = el('couleur').value; maj() }
  el('couleur_hex').oninput = () => { const v = el('couleur_hex').value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) { el('couleur').value = v.toLowerCase(); maj() } }
  el('nom').oninput = maj
  // message d'accueil : compteur visible ; annonce aux lecteurs d'écran seulement près de la limite (pas à chaque frappe)
  const accueilForm = (): Accueil => ({ texte: (f.elements.namedItem('accueil_texte') as HTMLTextAreaElement).value.replace(/\s+/g, ' ').trim(),
    lien: el('accueil_lien').value.trim(), intitule: el('accueil_intitule').value.trim() })
  let palier = ''
  const majCompteur = () => {
    const n = (f.elements.namedItem('accueil_texte') as HTMLTextAreaElement).value.length, reste = ACCUEIL_MAX - n
    $('#acc-compte', vue).textContent = `${n} / ${ACCUEIL_MAX} caractères`
    const p = reste <= 0 ? `Limite atteinte : ${ACCUEIL_MAX} caractères.` : reste <= 20 ? `Plus que ${reste} caractères.` : ''
    if ((p === '') !== (palier === '') || p.startsWith('Limite') !== palier.startsWith('Limite')) $('#acc-compte-annonce', vue).textContent = p
    palier = p
  }
  ;['accueil_texte', 'accueil_lien', 'accueil_intitule'].forEach(n => ((f.elements.namedItem(n) as HTMLInputElement).oninput = maj))
  $<HTMLInputElement>('#id-logo', vue).onchange = async ev => {
    const fichier = (ev.target as HTMLInputElement).files?.[0]
    if (!fichier) return
    try {
      statut('Envoi du logo…')
      const r = await api<{ logo: string }>(`/communes/${commune.slug}/logo`, { body: { image: await logoPng(fichier) } })
      logo = r.logo; maj(); statut('Logo prêt : enregistrez pour l’afficher.')
    } catch (err) { statut((err as Error).message || 'Logo illisible : essayez une autre image.') }
    (ev.target as HTMLInputElement).value = ''
  }
  $('#id-sans-logo', vue).onclick = () => { logo = ''; maj(); $<HTMLInputElement>('#id-logo', vue).focus() }
  $('#id-defaut', vue).onclick = () => { el('couleur').value = el('couleur_hex').value = '#3348d6'; maj() }
  f.onsubmit = async ev => {
    ev.preventDefault()
    const couleur = el('couleur').value.toLowerCase()
    const acc = accueilForm()
    const doc = { nom: el('nom').value.trim(), couleur: couleur === '#3348d6' ? '' : couleur, logo, carte: carteForm(), icones: iconesForm(), accueil: acc.texte || acc.lien || acc.intitule ? acc : {} }
    try {
      const r = await api<{ identite?: Identite }>(`/communes/${commune.slug}/identite`, { method: 'PUT', body: doc })
      identite = r.identite ?? doc
      statut('Identité enregistrée : elle s’affiche sur la carte.')
      rendre()
    } catch (err) { statut((err as Error).message) }
  }
  maj()
}

async function vueEncart(vue: HTMLElement) {
  const w = await (await fetch(`./data/${commune.territoire}/widget-${commune.slug}.json`, { cache: 'no-cache' })).json().catch(() => ({ lieux: [] }))
  const { ajouts } = await api<{ ajouts: Lieu[] }>(`/communes/${commune.slug}/lieux`)
  const lieux = [...new Set([...(w.lieux ?? []).map((l: any[]) => l[0] as string), ...ajouts.map(a => a.nom)])].sort((a, b) => a.localeCompare(b, 'fr'))
  const origin = location.origin
  vue.innerHTML = `
    <p class="m-intro">Choisissez le format, copiez le code et collez-le dans un bloc « HTML personnalisé » de votre site. L'encart se met à jour tout seul.</p>
    <section class="m-card">
      <fieldset><legend>Format</legend><div class="m-formats">
        <label class="m-format"><input type="radio" name="fmt" value="complet" checked /><span class="m-schema" aria-hidden="true"><i class="b"></i><i></i><i></i><i class="s"></i><i></i></span><strong>Complet</strong><span>Tous les départs des arrêts de la commune, pour la page « Transports ».</span></label>
        <label class="m-format"><input type="radio" name="fmt" value="compact" /><span class="m-schema" aria-hidden="true"><i class="b"></i><i class="s"></i></span><strong>Compact</strong><span>Un bandeau court, pour l'accueil ou une colonne.</span></label>
        <label class="m-format"><input type="radio" name="fmt" value="venir" /><span class="m-schema" aria-hidden="true"><i class="b"></i><i class="s"></i><i></i></span><strong>Comment venir</strong><span>Arrêts à pied et départs vers un lieu, pour sa page.</span></label>
        <label class="m-format"><input type="radio" name="fmt" value="agenda" /><span class="m-schema" aria-hidden="true"><i class="b"></i><i></i><i class="s"></i><i></i></span><strong>Agenda</strong><span>Les événements à venir publiés ici, avec « Comment y aller », pour la page « Agenda ».</span></label>
        <label class="m-format"><input type="radio" name="fmt" value="grille" /><span class="m-schema g" aria-hidden="true"><i class="b"></i><i class="b"></i><i class="b"></i><i></i><i></i><i></i></span><strong>Agenda en grille</strong><span>Les mêmes événements en cartes, sur plusieurs colonnes si la page est large : pour l'accueil ou une page pleine largeur.</span></label></div></fieldset>
      <label class="m-field" id="c-n" hidden><span>Nombre d'événements <small>(les plus proches)</small></span><select name="n">${[3, 4, 6, 8, 9, 12].map(n => `<option${n === 6 ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="m-field" id="c-lieu" hidden><span>Lieu</span><select name="lieu">${lieux.map(l => `<option>${esc(l)}</option>`).join('')}</select></label>
      <label class="m-field"><span>Couleur de la commune <small>(liens et bouton)</small></span><input type="color" name="couleur" value="${esc(identite.couleur ? couleurLisible(identite.couleur) : '#3348d6')}" style="width:80px;min-height:44px" /></label>
    </section>
    <h2>Aperçu</h2>
    <div class="m-preview"><iframe id="apercu" title="Aperçu de l'encart" style="height:420px"></iframe></div>
    <h2>Code à copier</h2>
    <pre class="m-code" id="code"></pre>
    <div class="m-actions"><button class="m-btn primary" id="b-copier">${ic('code')}Copier le code</button></div>
    <section class="m-card" aria-labelledby="t-ical">
      <h2 id="t-ical">${ic('agenda')}Calendrier à partager</h2>
      <p class="m-small">Vos événements publiés, au format iCal : les habitants s'y abonnent depuis leur téléphone (Google Agenda, Apple Calendrier, Outlook), et votre site peut le reprendre. Il se met à jour à chaque publication.</p>
      <pre class="m-code" id="ical"></pre>
      <div class="m-actions"><button class="m-btn" id="b-ical">${ic('code')}Copier l'adresse</button></div>
    </section>
    <p class="m-small m-muted">Plusieurs encarts sur une même page : le script final n'est à coller qu'une fois. Votre site doit être autorisé à afficher l'encart : écrivez à ${BRAND.contact} si l'aperçu fonctionne ici mais pas chez vous.</p>`
  const maj = () => {
    const fmt = ($<HTMLInputElement>('input[name=fmt]:checked', vue)).value
    $('#c-lieu', vue).hidden = fmt !== 'venir'
    const agenda = fmt === 'agenda' || fmt === 'grille'
    $('#c-n', vue).hidden = !agenda
    const n = ($<HTMLSelectElement>('select[name=n]', vue)).value
    const lieu = ($<HTMLSelectElement>('select[name=lieu]', vue)).value
    const couleur = ($<HTMLInputElement>('input[name=couleur]', vue)).value.replace('#', '')
    const id = `${commune.slug}${fmt === 'complet' ? '' : '-' + fmt}${fmt === 'venir' ? '-' + lieu.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) : ''}`
    const p = new URLSearchParams({ reseau: commune.territoire, commune: commune.slug })
    if (fmt !== 'complet') p.set('format', fmt)
    if (fmt === 'venir') p.set('lieu', lieu)
    if (agenda && n !== '6') p.set('n', n)
    if (couleur.toLowerCase() !== '3348d6') p.set('couleur', couleur)
    p.set('id', id)
    const src = `${origin}/widget.html?${p.toString()}`
    const titre = fmt === 'venir' ? `Venir en bus : ${lieu}` : fmt === 'compact' ? `Prochains bus à ${commune.nom}` : agenda ? `Agenda ${/^[aeiouyhàâéèêîô]/i.test(commune.nom) ? 'd’' : 'de '}${commune.nom}` : `Prochains départs des bus à ${commune.nom}`
    const hauteur = fmt === 'compact' ? 170 : fmt === 'venir' ? 420 : fmt === 'agenda' ? 520 : fmt === 'grille' ? 760 : 560
    const largeur = fmt === 'venir' ? 520 : fmt === 'grille' ? 1200 : 720
    $<HTMLIFrameElement>('#apercu', vue).src = src
    $<HTMLIFrameElement>('#apercu', vue).style.height = hauteur + 'px'
    $('#code', vue).textContent = `<iframe
  src="${src.replace(/&/g, '&amp;')}"
  title="${titre.replace(/"/g, '&quot;')}"
  loading="lazy"
  style="width:100%;max-width:${largeur}px;height:${hauteur}px;border:1px solid #e2ded6;display:block"
  data-maillage="${id}"></iframe>

<!-- À coller une seule fois par page : ajuste la hauteur des encarts -->
<script>
  window.addEventListener('message', function (e) {
    if (e.origin !== '${origin}' || !e.data || e.data.type !== 'maillage-widget-height') return;
    var f = document.querySelector('iframe[data-maillage="' + String(e.data.commune).replace(/[^a-z0-9-]/gi, '') + '"]');
    if (f && e.data.height > 40 && e.data.height < 3000) f.style.height = e.data.height + 'px';
  });
</script>`
  }
  window.addEventListener('message', e => {
    if (e.origin === origin && e.data?.type === 'maillage-widget-height') { const f = $<HTMLIFrameElement>('#apercu', vue); if (f && e.data.height > 40 && e.data.height < 3000) f.style.height = e.data.height + 'px' }
  })
  $$('input, select', vue).forEach(i => (i.oninput = maj))
  $('#b-copier', vue).onclick = async () => { try { await navigator.clipboard.writeText($('#code', vue).textContent ?? ''); statut('Code copié.') } catch { statut('Copie impossible : sélectionnez le code à la main.') } }
  $('#ical', vue).textContent = `${origin}/contenus/${commune.territoire}/agenda-${commune.slug}.ics`
  $('#b-ical', vue).onclick = async () => { try { await navigator.clipboard.writeText($('#ical', vue).textContent ?? ''); statut('Adresse du calendrier copiée.') } catch { statut('Copie impossible : sélectionnez l’adresse à la main.') } }
  maj()
}

// lien ouvert dans un onglet déjà sur l'espace : seul le fragment change, la page ne se recharge pas
window.addEventListener('hashchange', () => { if (/jeton=/.test(location.hash)) demarrer() })
// lien d'évitement : la rubrique ouverte, ou le formulaire de connexion
document.querySelector<HTMLAnchorElement>('.m-evitement')!.onclick = e => {
  e.preventDefault()
  const cible = document.querySelector<HTMLElement>('#m-vue, #m-app h1') ?? app
  cible.tabIndex = -1
  cible.focus()
}
surveillerTypographie()
demarrer()
