// Petits composants d'interface partagés.
import { BRAND } from './brand'
import { createContext, toChildArray, type ComponentChildren } from 'preact'
import { useContext, useState } from 'preact/hooks'
import { Network, Route, fmtHM, fmtDay, addDays, parisNow, RANG_GRAVITE, distance, parAuteur, walkSeconds, type IdentiteCommune, type MairieMessage } from './net'
import { storageKey } from './tenant'
import type { BusStatus } from './busRealtime'
import { choisir, redemander, useAudience } from './audience'

const PATHS: Record<string, string> = {
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14',
  acces: 'M16 3a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm2 16 1-7-6 1M5 8l3-3 5.5 3-2.36 3.5M4.24 14.5a5 5 0 0 0 6.88 6M13.76 17.5a5 5 0 0 0-6.88-6',
  search: 'm21 21-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm12-10a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM6 15V9a4 4 0 0 1 4-4h4m-4 14h4a4 4 0 0 0 4-4V9',
  alert: 'M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3Z',
  user: 'M20 21a8 8 0 1 0-16 0m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  back: 'M15 18l-6-6 6-6',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  megaphone: 'm3 11 18-5v12L3 14v-3Zm8.6 5.8a3 3 0 1 1-5.8-1.6',
  swap: 'M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3',
  locate: 'M12 2v3m0 14v3M2 12h3m14 0h3m-10 7a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm0-4a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  walk: 'M13 4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm-2.5 4.5L8 21m2.5-12.5L14 11l3 1m-6.5-3.5L13 6l-3 1-2 3m5 4 2 7',
  bus: 'M6 17h12M6 17v2m12-2v2M5 6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v11H5V6Zm0 5h14M8 14h.01M16 14h.01',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z',
  external: 'M14 4h6v6m0-6L10 14M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  clock: 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  info: 'M12 16v-4m0-4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  check: 'M20 6 9 17l-5-5',
  close: 'M18 6 6 18M6 6l12 12',
  data: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  ticket: 'M3 8V6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2a2 2 0 0 0 0 4v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a2 2 0 0 0 0-4Zm10-3v14',
  train: 'M8 3h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm-3 7h14M9 14h.01M15 14h.01M8 21l2-4m6 4-2-4',
  layers: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
  home: 'M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10',
  work: 'M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M4 7h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Zm-1 6h18',
  school: 'M2 9l10-5 10 5-10 5L2 9Zm4 2v5c2 2 10 2 12 0v-5M22 9v6',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.8-7 11-7 11Zm0-8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  plus: 'M12 5v14M5 12h14',
  moins: 'M5 12h14',
  edit: 'M4 20h4L19 9l-4-4L4 16v4Zm11-15 4 4',
  calendar: 'M8 3v4m8-4v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
}

export function Icon({ name, size = 20, filled = false, label }: { name: keyof typeof PATHS | string; size?: number; filled?: boolean; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden={label ? undefined : 'true'} role={label ? 'img' : undefined} aria-label={label}>
      <path d={PATHS[name] ?? ''} />
    </svg>
  )
}

/** Aperçu d'une ligne au survol (souris ou clavier) depuis n'importe quelle liste du panneau. */
export const RoutePreview = createContext<{ enter: (r: number) => void; leave: (r: number) => void }>({ enter: () => {}, leave: () => {} })

/** Gestionnaires à poser sur un élément qui représente une ligne. */
export function usePreview(route: number) {
  const p = useContext(RoutePreview)
  return { onMouseEnter: () => p.enter(route), onMouseLeave: () => p.leave(route), onFocus: () => p.enter(route), onBlur: () => p.leave(route) }
}

export function Pill({ route, small }: { route: Route; small?: boolean }) {
  const p = useContext(RoutePreview)
  return (
    <span class={`pill${small ? ' pill-sm' : ''}${route.kind === 'tad' ? ' pill-tad' : ''}`} style={{ background: route.color, color: route.text }}
      onMouseEnter={() => p.enter(route.i)} onMouseLeave={() => p.leave(route.i)}
      title={`${route.short} · ${route.long}`}>
      {route.short}
    </span>
  )
}

/** Heure de passage : relative si proche, absolue sinon, préfixée du jour si ce n'est pas aujourd'hui (« demain »,
 *  « lundi » : nom du jour seul, les départs montrés restant dans la semaine ; la date complète est dans le title). */
export function When({ abs, now, theoretical = true }: { abs: number; now: { date: string; sec: number }; theoretical?: boolean }) {
  const diff = Math.round((abs - now.sec) / 60)
  const dayOffset = Math.floor(abs / 86400)
  const jour = dayOffset ? fmtDay(addDays(now.date, dayOffset), now.date) : ''
  let text: string
  if (diff <= 0) text = 'maintenant'
  else if (diff < 60) text = `${diff} min`
  else if (dayOffset === 0) text = fmtHM(abs)
  else text = `${dayOffset < 7 ? jour.split(' ')[0] : jour} ${fmtHM(abs)}`
  return (
    <span class={`when${diff < 60 && dayOffset === 0 ? ' soon' : ''}`} title={jour ? `${jour} à ${fmtHM(abs)}` : undefined}>
      {theoretical && <span class="dot-theo" role="img" title="Horaire théorique" aria-label="horaire théorique">○</span>}
      {text}
    </span>
  )
}

/** Heure d'un départ de bus, corrigée par le temps réel s'il est connu (sinon horaire théorique). */
export function BusWhen({ st, abs, now, theoretical = true }: { st: BusStatus | null; abs: number; now: { date: string; sec: number }; theoretical?: boolean }) {
  if (st?.kind === 'canceled') return <span class="when-rt"><s class="when">{fmtHM(abs)}</s> <small class="rt rt-bad">Supprimé</small></span>
  if (st?.kind === 'skipped') return <span class="when-rt"><s class="when">{fmtHM(abs)}</s> <small class="rt rt-bad">Ne s'arrête pas</small></span>
  if (st?.kind === 'live') {
    const late = Math.round(st.delay / 60)
    return (
      <span class="when-rt">
        <When abs={abs + st.delay} now={now} theoretical={false} />
        {late >= 1 && <small class="rt rt-late" role="img" aria-label={`retard de ${late} minute${late > 1 ? 's' : ''}`}> +{late} min</small>}
      </span>
    )
  }
  return <When abs={abs} now={now} theoretical={theoretical} />
}

/** « À 650 m de vous · environ 8 min à pied », en tête d'une fiche ; rien si la position n'est pas celle de l'appareil. */
export function DistanceVous({ pos, lat, lon, depart }: { pos: { lat: number; lon: number; simulated: boolean }; lat: number; lon: number; depart?: boolean }) {
  if (pos.simulated) return null
  const d = distance(pos.lat, pos.lon, lat, lon)
  if (d > 30000) return null
  const min = Math.max(1, Math.round(walkSeconds(d) / 60))
  return (
    <p class="fiche-dist"><Icon name="walk" size={18} />
      <span>{depart ? 'Départ à ' : 'À '}{d < 1000 ? `${Math.max(10, Math.round(d / 10) * 10)} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`} de vous{min <= 90 && <span class="muted"> · environ {min} min à pied</span>}</span>
    </p>
  )
}

/** En-tête d'un écran. `icon` et `couleur` : bandeau de fiche de la piste B (pictogramme de la rubrique, couleur de la
 *  rubrique ou de la ligne) ; l'interface actuelle les ignore. */
export function Header({ title, onBack, right, sub, icon, couleur }: { title: ComponentChildren; onBack?: () => void; right?: ComponentChildren; sub?: ComponentChildren
  icon?: string; couleur?: { fond: string; texte: string } }) {
  return (
    <div class={`sheet-header${icon ? ' fiche' : ''}`} style={couleur ? { '--fiche-fond': couleur.fond, '--fiche-texte': couleur.texte } : undefined}>
      {onBack && <button class="icon-btn" onClick={onBack} aria-label="Retour"><Icon name="back" /></button>}
      {icon && <span class="fiche-ic" aria-hidden="true"><Icon name={icon} size={20} /></span>}
      <div class="sheet-title">
        <h2>{title}</h2>
        {sub && <div class="sub">{sub}</div>}
      </div>
      {right}
    </div>
  )
}

/** En-tête d'une rubrique (Près d'ici, Lieux, Agenda…) : grand pictogramme à sa couleur, nom, ligne de contexte. */
export function RubriqueTete({ icon, titre, surtitre, sous, beta }: { icon: string; titre: string; surtitre?: string; sous?: ComponentChildren; beta?: boolean }) {
  const [info, setInfo] = useState(false)
  return (
    <div class="rubrique-tete">
      <span class="rubrique-ic" aria-hidden="true"><Icon name={icon} size={24} /></span>
      <div class="rubrique-txt">
        {surtitre && <p class="rubrique-sur">{surtitre}</p>}
        <div class="rubrique-titre">
          <h2>{titre}</h2>
          {beta && <button class="badge-beta" aria-expanded={info} aria-controls="beta-info" onClick={() => { setInfo(v => !v); document.querySelector<HTMLElement>('.sheet.replie .handle-bar')?.click() }}>
            Bêta<span class="sr-only"> : en savoir plus</span></button>}
        </div>
        {sous && <p class="rubrique-sous">{sous}</p>}
        {beta && info && <BetaInfo />}
      </div>
    </div>
  )
}

/** Version bêta : ce que cela veut dire, et où signaler un problème (e-mail à l'éditeur, sans formulaire ni traceur). */
function BetaInfo() {
  const a = useAudience()
  return (
    <div id="beta-info" class="beta-info">
      <p>{BRAND.name} est en version bêta : une information peut manquer ou être imprécise, et l'information officielle du réseau
        fait foi. <a href={`mailto:${BRAND.contact}?subject=${encodeURIComponent(`${BRAND.name} bêta : signaler un problème`)}`}>Signaler un problème</a></p>
      {a.gaId && a.choix && (
        <p>Mesure d'audience de {parAuteur(a.nom)} (Google Analytics) : {a.choix === 'oui' ? 'acceptée' : 'refusée'}.{' '}
          <button type="button" class="link" onClick={redemander}>Changer mon choix</button></p>
      )}
    </div>
  )
}

/** Accord pour la mesure d'audience Google Analytics choisie par la mairie : refuser aussi simple qu'accepter,
 *  rien n'est chargé avant l'accord, la carte marche pareil dans les deux cas. Jamais affiché sans Google Analytics. */
export function BandeauMesure() {
  const a = useAudience()
  if (!a.gaId || a.choix) return null
  return (
    <section class="bandeau-mesure" aria-labelledby="bm-titre">
      <h2 id="bm-titre" class="bm-titre">Mesure d'audience</h2>
      <p>{parAuteur(a.nom, false, true)} souhaite mesurer la fréquentation de cette carte avec Google Analytics, qui dépose des
        cookies et transmet ces données à Google. Vous pouvez refuser : la carte marche de la même façon.{' '}
        <a href="./a-propos.html#mesure">En savoir plus</a></p>
      <div class="bm-actions">
        <button type="button" class="btn" onClick={() => choisir('non')}>Refuser</button>
        <button type="button" class="btn" onClick={() => choisir('oui')}>Accepter</button>
      </div>
    </section>
  )
}

/** Rubrique d'un bloc, d'après son pictogramme : sa couleur est celle de la rubrique (menu, carte). */
const RUBRIQUE_ICONE: Record<string, string> = { bus: 'transports', route: 'transports', star: 'transports', calendar: 'agenda', pin: 'lieux', walk: 'balades', home: 'accueil' }

/** Bloc d'un panneau : titre (avec pictogramme), action à droite (« voir tout »…), sous-titre, contenu. */
export function Bloc({ id, icon, titre, sous, action, discret = false, children }: { id: string; icon?: string; titre: string; sous?: ComponentChildren; action?: ComponentChildren
  /** seul bloc de sa rubrique : l'en-tête de la rubrique tient lieu de titre (gardé pour les lecteurs d'écran) */ discret?: boolean; children: ComponentChildren }) {
  return (
    <section class={`bloc${discret ? ' discret' : ''}`} aria-labelledby={id} data-r={icon ? RUBRIQUE_ICONE[icon] : undefined}>
      <div class="bloc-tete">
        <h3 class={discret ? 'sr-only' : 'bloc-titre'} id={id}>{icon && !discret && <span class="bloc-ic" aria-hidden="true"><Icon name={icon} size={16} /></span>}{titre}</h3>
        {action}
      </div>
      {sous && !discret && <p class="bloc-sous">{sous}</p>}
      {children}
    </section>
  )
}

/** Suite de cartes, de rangées ou de pastilles : une vraie liste (nombre d'éléments annoncé), sans changer la mise en page. */
export function Liste({ class: classe = 'liste', children }: { class?: string; children?: ComponentChildren }) {
  const l = toChildArray(children)
  return l.length ? <ul class={classe}>{l.map((c, i) => <li key={(typeof c === 'object' && c.key) || i}>{c}</li>)}</ul> : null
}

export function Empty({ icon = 'info', title, children }: { icon?: string; title: string; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <Icon name={icon} size={28} />
      <strong>{title}</strong>
      {children && <div>{children}</div>}
    </div>
  )
}

/** Lien « Signaler un problème » : courriel pré-rempli à l'éditeur seul. Jamais directement au réseau ni à son
 *  exploitant : Filanea trie les signalements et transmet lui-même ce qui le concerne. */
export function ReportLink({ subject, context, libelle = 'Signaler un problème sur cette fiche', exemples = 'horaire erroné, arrêt déplacé, information manquante' }: {
  subject: string; context: string; libelle?: string; exemples?: string
}) {
  const body = `Bonjour,\n\nJe souhaite signaler un problème :\n\n(décrivez ici : ${exemples}…)\n\n---\n${context}\nSignalé depuis ${BRAND.name} le ${new Date().toLocaleString('fr-FR')}.`
  return (
    <a class="report-link" href={`mailto:${BRAND.contact}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}>
      <Icon name="alert" size={16} /> {libelle}
    </a>
  )
}

/** Note sur les horaires. `live` : l'écran affiche le temps réel des bus (fiches et cartes d'arrêt). */
export function TheoNotice({ net, live = false }: { net?: Network; live?: boolean }) {
  const names = net?.feeds.filter(f => net.realtime.includes(f.id)).map(f => f.name) ?? []
  if (names.length && !live) return (
    <p class="notice">
      <span class="dot-theo">○</span> Horaires théoriques : le calcul d'itinéraire ne tient pas encore compte des retards annoncés en temps réel.
    </p>
  )
  if (names.length) return (
    <p class="notice">
      Les heures sans <span class="dot-theo">○</span> tiennent compte des retards annoncés en temps réel ({names.join(', ')}).
      Les autres sont les horaires théoriques publiés par le réseau.
    </p>
  )
  return (
    <p class="notice">
      <span class="dot-theo">○</span> Horaires théoriques publiés par le réseau, sans les retards : le réseau ne publie pas encore son temps réel en open data.
    </p>
  )
}

export function routeLabel(net: Network, r: number) {
  const route = net.routes[r]
  return `${route.short} — ${route.long}`
}

/** Messages publiés par les mairies (travaux, arrêt déplacé, événement), du plus urgent au moins urgent. */
/** Empreinte courte d'un texte (FNV-1a 32 bits) : retenir qu'un message a été fermé sans garder le message. */
const empreinte = (s: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

/** Message d'accueil de la mairie (rubrique « Identité »), en haut de « Près d'ici », sous les alertes. Fermé par
 * l'habitant : choix gardé sur l'appareil (localStorage, jamais de cookie) avec l'empreinte du message, si bien
 * qu'un nouveau message réapparaît. Couleur de la commune déjà rendue lisible (--brand : 4,5:1 sur blanc). */
export function MessageAccueil({ identite }: { identite: IdentiteCommune }) {
  const { texte = '', lien = '', intitule = '' } = identite.accueil ?? {}
  const cle = storageKey(`accueil-ferme:${identite.commune}`), e = empreinte(`${texte}|${lien}|${intitule}`)
  const [ferme, setFerme] = useState(() => { try { return localStorage.getItem(cle) } catch { return null } })
  if (!texte || ferme === e) return null
  const fermer = () => {
    try { localStorage.setItem(cle, e) } catch { /* stockage indisponible : fermé le temps de la visite */ }
    setFerme(e)
    document.querySelector<HTMLElement>('.search-pill')?.focus()
  }
  const de = /^[aeiouyhâéèêîôûAEIOUYHÉÈÊÎÔÛ]/.test(identite.commune_nom) ? 'd’' : 'de '
  return (
    <section class="accueil-msg" aria-label="Message d’accueil de la mairie">
      <strong class="accueil-msg-de">Mairie {de}{identite.commune_nom}</strong>
      <p>{texte}</p>
      {lien && <a href={lien} target="_blank" rel="noopener">{intitule || 'En savoir plus'}<span class="sr-only"> (nouvel onglet)</span> ↗</a>}
      <button type="button" class="accueil-msg-x" onClick={fermer} aria-label="Fermer le message d’accueil"><Icon name="close" size={20} /></button>
    </section>
  )
}

export function MairieMessages({ messages, title, dansBloc = false }: { messages: MairieMessage[]; title?: string
  /** dans un bloc qui porte déjà le titre : pas de seconde région nommée */ dansBloc?: boolean }) {
  if (!messages.length) return null
  const today = parisNow().date
  const fmt = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  const sorted = [...messages].sort((a, b) => (a.debut > today ? 1 : 0) - (b.debut > today ? 1 : 0) || (RANG_GRAVITE[a.gravite] ?? 2) - (RANG_GRAVITE[b.gravite] ?? 2) || a.debut.localeCompare(b.debut))
  return (
    <section class="mairie-msgs" aria-label={dansBloc ? undefined : title ?? 'Messages des mairies'}>
      {title && <h3 class="section-title">{title}</h3>}
      {sorted.map(m => {
        const upcoming = m.debut > today
        return (
          <article key={m.id} class={`card static alert-card mairie-msg${m.gravite === 'alerte' ? ' danger' : m.gravite === 'perturbation' ? ' warn' : ''}`}>
            <Icon name={m.gravite === 'info' ? 'megaphone' : 'alert'} />
            <div>
              <strong>{m.gravite === 'alerte' && <span class="msg-type">Alerte · </span>}{m.titre}</strong>
              {m.texte && <div class="small">{m.texte}</div>}
              <div class="small muted">
                {upcoming ? `À partir du ${fmt(m.debut)}` : `Jusqu'au ${fmt(m.fin)}`}{m.lignes.length ? ` · ligne${m.lignes.length > 1 ? 's' : ''} ${m.lignes.join(', ')}` : ''} · {parAuteur(m.commune_nom, m.agglo, true)}
              </div>
              {m.lien && <a class="small" href={m.lien} target="_blank" rel="noopener">En savoir plus ↗<span class="sr-only"> (nouvel onglet)</span></a>}
            </div>
          </article>
        )
      })}
    </section>
  )
}
