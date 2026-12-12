// Piste B : ce que la carte d'accueil montre autour de soi, en bulles (lot 3) et en liste (lot 4).
// Les bulles répondent sans toucher (« 1 · 9 min », « Mairie · 2 infos ») ; la liste en est l'équivalent accessible
// et complet : les bulles qui se chevauchent sont retirées de la carte, jamais de la liste.
import type { Map as MLMap } from 'maplibre-gl'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { addDays, departures, distance, fmtDay, fmtHM, nearestPlaces, type Evenement, type MairieMessage, type Network, type Parcours, type Pois, type Travaux } from '../net'
import { dansPeriode, type Periode } from '../agenda'
import { contrasteBlanc } from '../couleurCommune'
import { Empty, Header, Icon } from '../ui'

type Now = { date: string; sec: number }

/** Ce qu'ouvre une bulle ou une ligne de la liste. */
export type ActionCarte = { kind: 'place'; id: number } | { kind: 'travaux'; id: string } | { kind: 'evenement'; id: string }
  | { kind: 'poi'; id: number } | { kind: 'parcours'; id: string } | { kind: 'infos' } | { kind: 'agenda'; periode: Periode }

export interface Bulle {
  id: string; lat: number; lon: number
  /** texte court affiché (« 1 · 9 min ») et phrase complète lue par le lecteur d'écran */
  texte: string; label: string; icone: string
  /** fond et texte ; sans fond : couleur de la mairie (--brand) */
  fond?: string; encre?: string
  /** ordre de priorité : la plus importante est placée d'abord, celles qui la chevauchent sont retirées */
  rang: number; action: ActionCarte
}

interface Ligne { id: string; icone: string; couleur: string; encre?: string; titre: string; sous: string; action: ActionCarte }
interface Groupe { id: string; titre: string; lignes: Ligne[]; suite?: { texte: string; action: ActionCarte } }

const loin = (m: number) => (m < 30 ? 'sur place' : m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`)
const jourCourt = (d: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z'))
/** Texte blanc si le contraste le permet (4,5:1), sinon foncé : couleurs des lignes du réseau. */
const encreSur = (hex: string) => (contrasteBlanc(hex) >= 4.5 ? '#fff' : '#14171f')
const plus7 = (d: string) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 7); return x.toISOString().slice(0, 10) }

/** Prochain passage, en clair : « dans 9 min », « à 14:07 », « demain à 07:37 », « lundi à 07:37 ». */
function quand(abs: number, now: Now): { court: string; long: string } {
  const min = Math.round((abs - now.sec) / 60)
  if (min < 1) return { court: 'à l’arrêt', long: 'maintenant' }
  if (min < 60) return { court: `${min} min`, long: `dans ${min} min` }
  const jour = Math.floor(abs / 86400)
  if (jour === 0) return { court: fmtHM(abs), long: `à ${fmtHM(abs)}` }
  const nom = jour === 1 ? 'demain' : fmtDay(addDays(now.date, jour), now.date).split(' ')[0]
  return { court: `${jour === 1 ? 'demain' : nom.slice(0, 3) + '.'} ${fmtHM(abs)}`, long: `${nom} à ${fmtHM(abs)}` }
}

/** Bulles et liste calculées ensemble : mêmes données, mêmes horaires (GTFS). */
export function useSurLaCarte({ net, now, pos, centre, messages, travaux, evenements, pois, parcours }: {
  net: Network; now: Now; pos: { lat: number; lon: number }; centre: { lat: number; lon: number }
  messages: MairieMessage[]; travaux: Travaux[]; evenements: Evenement[]; pois: Pois | null; parcours: Parcours[]
}): { bulles: Bulle[]; groupes: Groupe[] } {
  return useMemo(() => {
    const bulles: Bulle[] = [], groupes: Groupe[] = []
    const today = now.date, semaine = plus7(today)

    // infos de la mairie et travaux de la semaine
    const msgs = messages.filter(m => m.debut <= semaine)
    const chantiers = travaux.filter(t => t.debut <= semaine && t.fin >= today)
      .map(t => ({ t, d: distance(pos.lat, pos.lon, t.lat, t.lon) })).sort((a, b) => a.d - b.d)
    if (msgs.length) bulles.push({ id: 'mairie', lat: centre.lat, lon: centre.lon, icone: 'megaphone', rang: 0, action: { kind: 'infos' },
      texte: `Mairie · ${msgs.length} info${msgs.length > 1 ? 's' : ''}`, label: `Mairie : ${msgs.length} information${msgs.length > 1 ? 's' : ''} en cours` })
    chantiers.filter(x => x.d < 3000).slice(0, 3).forEach(({ t }, k) => bulles.push({ id: `travaux:${t.id}`, lat: t.lat, lon: t.lon, icone: 'alert',
      fond: '#b54a00', encre: '#fff', rang: 3 + k, action: { kind: 'travaux', id: t.id }, texte: 'Travaux', label: `Travaux : ${t.titre}, ${t.gene_label}` }))
    const infos: Ligne[] = [
      ...msgs.map(m => ({ id: `m:${m.id}`, icone: 'megaphone', couleur: 'var(--brand)', titre: m.titre, action: { kind: 'infos' } as ActionCarte,
        sous: `${m.commune_nom} · jusqu’au ${jourCourt(m.fin)}` })),
      ...chantiers.slice(0, 6).map(({ t, d }) => ({ id: `t:${t.id}`, icone: 'alert', couleur: '#b54a00', titre: t.titre, action: { kind: 'travaux', id: t.id } as ActionCarte,
        sous: `${t.gene_label} · ${loin(d)} · jusqu’au ${jourCourt(t.fin)}` })),
    ]
    if (infos.length) groupes.push({ id: 'infos', titre: `Infos et travaux · ${msgs.length + chantiers.length}`, lignes: infos })

    // les deux arrêts les plus proches qui ont un départ, avec leur prochain passage
    const arrets: Ligne[] = []
    for (const { p, d } of nearestPlaces(net, pos.lat, pos.lon, 8, 1500)) {
      if (arrets.length === 2) break
      const x = departures(net, p.stops, now, { limit: 1, horizonDays: 2 })[0]
      if (!x) continue
      const r = net.routes[x.trip.route], q = quand(x.abs, now)
      bulles.push({ id: `arret:${p.i}`, lat: p.lat, lon: p.lon, icone: r.kind === 'train' ? 'train' : 'bus', fond: r.color, encre: encreSur(r.color), rang: 1 + arrets.length,
        action: { kind: 'place', id: p.i }, texte: `${r.short} · ${q.court}`,
        label: `Arrêt ${p.name} : ligne ${r.short} vers ${x.trip.headsign}, ${q.long}, horaire théorique` })
      arrets.push({ id: `a:${p.i}`, icone: 'bus', couleur: r.color, encre: encreSur(r.color), titre: `Arrêt ${p.name}`, action: { kind: 'place', id: p.i },
        sous: `Ligne ${r.short} vers ${x.trip.headsign} · ${q.long} · ${loin(d)}` })
    }
    if (arrets.length) groupes.push({ id: 'bus', titre: `Bus · ${arrets.length} arrêt${arrets.length > 1 ? 's' : ''} proche${arrets.length > 1 ? 's' : ''}`, lignes: arrets })

    // sorties : ce week-end, sinon cette semaine
    for (const [periode, nom] of [['weekend', 'ce week-end'], ['semaine', 'cette semaine']] as const) {
      const evts = evenements.filter(e => dansPeriode(e, periode, today))
      if (!evts.length) continue
      const proche = evts.map(e => ({ e, d: distance(pos.lat, pos.lon, e.lat, e.lon) })).sort((a, b) => a.d - b.d)[0]
      const n = evts.length
      bulles.push({ id: 'agenda', lat: proche.e.lat, lon: proche.e.lon, icone: 'calendar', fond: '#be185d', encre: '#fff', rang: 6, action: { kind: 'agenda', periode },
        texte: `${n} sortie${n > 1 ? 's' : ''} ${nom}`, label: `${n} sortie${n > 1 ? 's' : ''} ${nom} : voir l’agenda` })
      groupes.push({ id: 'agenda', titre: `${nom.charAt(0).toUpperCase()}${nom.slice(1)} · ${n} sortie${n > 1 ? 's' : ''}`,
        lignes: evts.slice(0, 5).map(e => ({ id: `e:${e.id}`, icone: 'calendar', couleur: '#be185d', titre: e.titre, action: { kind: 'evenement', id: e.id } as ActionCarte,
          sous: [e.debut <= today ? (e.fin > today ? `jusqu’au ${jourCourt(e.fin)}` : 'aujourd’hui') : fmtDay(e.debut, today), e.heure_debut, e.lieu || e.commune_nom].filter(Boolean).join(' · ') })),
        suite: n > 5 ? { texte: `Les ${n} sorties dans l’agenda`, action: { kind: 'agenda', periode } } : undefined })
      break
    }

    // lieux et balades les plus proches (ils ont déjà leurs épingles sur la carte)
    const lieux = (pois?.pois ?? []).filter(p => !p.pratique).map(p => ({ p, d: distance(pos.lat, pos.lon, p.lat, p.lon) }))
      .filter(x => x.d < 2000).sort((a, b) => a.d - b.d).slice(0, 3)
    const balades = parcours.filter(p => p.coords.length).map(p => ({ p, d: distance(pos.lat, pos.lon, p.coords[0][1], p.coords[0][0]) }))
      .filter(x => x.d < 5000).sort((a, b) => a.d - b.d).slice(0, 2)
    const autour: Ligne[] = [
      ...lieux.map(({ p, d }) => ({ id: `p:${p.i}`, icone: 'pin', couleur: '#6d28d9', titre: p.name, action: { kind: 'poi', id: p.i } as ActionCarte, sous: `${p.type} · ${loin(d)}` })),
      ...balades.map(({ p, d }) => ({ id: `b:${p.id}`, icone: 'walk', couleur: '#047857', titre: p.nom, action: { kind: 'parcours', id: p.id } as ActionCarte,
        sous: `${p.forme === 'boucle' ? 'Boucle' : 'Balade'} de ${loin(p.metres)} · départ à ${loin(d)}` })),
    ]
    if (autour.length) groupes.push({ id: 'autour', titre: 'Lieux et balades', lignes: autour })
    return { bulles, groupes }
  }, [net, now.sec, now.date, pos.lat, pos.lon, centre.lat, centre.lon, messages, travaux, evenements, pois, parcours])
}

const H = 44
/** Largeur estimée d'une bulle (pastille, texte gras 15 px, marges) : sert à éviter les chevauchements. */
const largeur = (t: string) => 58 + t.length * 8.6
type Rect = { x: number; y: number; w: number; h: number }
const chevauche = (a: Rect, b: Rect) => a.x < b.x + b.w + 6 && b.x < a.x + a.w + 6 && a.y < b.y + b.h + 6 && b.y < a.y + a.h + 6

/** Bulles posées sur la carte, au-dessus de leur point ; celles qui sortent de la zone dégagée ou en chevauchent
 *  une plus importante ne sont pas affichées (la liste les donne toutes). */
export function BullesCarte({ carte, bulles, zone, onBulle }: {
  carte: MLMap | null; bulles: Bulle[]; zone: { top: number; bottom: number; left: number; right: number }; onBulle: (a: ActionCarte) => void
}) {
  const [, redessiner] = useState(0)
  useEffect(() => {
    if (!carte) return
    let raf = 0
    const f = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => redessiner(t => t + 1)) }
    carte.on('move', f); carte.on('resize', f); f()
    return () => { carte.off('move', f); carte.off('resize', f); cancelAnimationFrame(raf) }
  }, [carte])
  if (!carte || !bulles.length) return null
  const el = carte.getContainer(), W = el.clientWidth, Ht = el.clientHeight
  const placees: { b: Bulle; x: number; y: number; pointe: number; dessous: boolean; tige: number }[] = []
  /** bulles et traits déjà posés */
  const pris: Rect[] = []
  const xMin = zone.left + 8, yMin = zone.top + 4, yMax = Ht - zone.bottom
  // une bulle de chaque sorte d'abord (mairie, bus, travaux, agenda), puis les autres, par importance
  const sorte = (b: Bulle) => b.id.split(':')[0]
  const premiere = (b: Bulle) => bulles.every(c => sorte(c) !== sorte(b) || c.rang >= b.rang)
  for (const b of [...bulles].sort((a, c) => Number(!premiere(a)) - Number(!premiere(c)) || a.rang - c.rang)) {
    const p = carte.project([b.lon, b.lat]), w = largeur(b.texte)
    if (p.x < xMin || p.x > W - zone.right - 8 || p.y < yMin || p.y > yMax) continue
    // au-dessus du point (pointe à gauche, puis à droite), sinon en dessous, puis un cran plus loin reliée par un trait ;
    // retirée si rien ne convient (elle reste dans la liste)
    const essais = [0, H + 8].flatMap(tige => [[p.x - 20, false, tige], [p.x - w + 20, false, tige], [p.x - 20, true, tige], [p.x - w + 20, true, tige]] as const)
    for (const [x0, dessous, tige] of essais) {
      const x = Math.max(xMin, Math.min(x0, W - zone.right - 8 - w)), y = dessous ? p.y + 10 + tige : p.y - H - 10 - tige
      if (y < yMin || y + H > yMax) continue
      const r = { x, y, w, h: H }
      const trait = tige ? [{ x: p.x - 2, y: dessous ? p.y : y + H, w: 4, h: tige + 10 }] : []
      if ([r, ...trait].some(a => pris.some(q => chevauche(q, a)))) continue
      pris.push(r, ...trait)
      placees.push({ b, x, y, dessous, tige, pointe: Math.max(14, Math.min(p.x - x, w - 14)) })
      break
    }
  }
  if (!placees.length) return null
  return (
    <div class="bulles" role="group" aria-label="Autour de vous sur la carte">
      {placees.map(({ b, x, y, pointe, dessous, tige }) => (
        <button key={b.id} class={`bulle${dessous ? ' dessous' : ''}`} aria-label={b.label} onClick={() => onBulle(b.action)}
          style={{ left: `${x}px`, top: `${y}px`, '--pointe': `${pointe}px`, '--tige': `${tige}px`, ...(b.fond ? { '--fond': b.fond, '--encre': b.encre } : {}) } as any}>
          <span class="bulle-ic" aria-hidden="true"><Icon name={b.icone} size={18} /></span>
          <span aria-hidden="true">{b.texte}</span>
        </button>
      ))}
    </div>
  )
}

/** « Sur la carte, en liste » : tout ce que montre la carte d'accueil, par groupe, du plus proche au plus loin. */
export function ListeCarte({ groupes, onBack, onAction }: { groupes: Groupe[]; onBack: () => void; onAction: (a: ActionCarte) => void }) {
  return (
    <div class="sheet-body">
      <Header title="Sur la carte, en liste" sub="Du plus proche au plus loin" icon="list" onBack={onBack} />
      {groupes.length === 0 && <Empty icon="map" title="Rien à signaler autour de vous" />}
      {groupes.map(g => (
        <section key={g.id} class="liste-groupe" aria-labelledby={`lg-${g.id}`}>
          <h3 class="liste-titre" id={`lg-${g.id}`}>{g.titre}</h3>
          <ul class="liste-lignes">
            {g.lignes.map(l => (
              <li key={l.id}>
                <button class="liste-ligne" onClick={() => onAction(l.action)}>
                  <span class="liste-ic" style={{ background: l.couleur, color: l.encre ?? '#fff' }} aria-hidden="true"><Icon name={l.icone} size={20} /></span>
                  <span class="liste-txt"><strong>{l.titre}</strong><span>{l.sous}</span></span>
                  <Icon name="back" size={18} />
                </button>
              </li>
            ))}
          </ul>
          {g.suite && <button class="link liste-suite" onClick={() => onAction(g.suite!.action)}>{g.suite.texte}</button>}
        </section>
      ))}
      <p class="small muted">Horaires des bus : horaires théoriques du réseau.</p>
    </div>
  )
}

export interface CarteAccueil { id: string; rubrique: string; icone: string; titre: string; valeur: string; label?: string; principal?: boolean; onClick: () => void }

/** Petit écran (zoom à 200 % ou 400 %, téléphone à l'horizontale) : l'accueil en grandes cartes, la carte à la demande. */
export function AccueilCompact({ nom, cartes, onCarte }: { nom: string; cartes: CarteAccueil[]; onCarte: () => void }) {
  return (
    <div class="sheet-body accueil-compact">
      <h2 class="accueil-compact-titre">{nom}</h2>
      <ul class="cartes-accueil">
        {cartes.map(c => (
          <li key={c.id}>
            <button class={`carte-accueil${c.principal ? ' principal' : ''}`} data-r={c.rubrique} onClick={c.onClick} aria-label={c.label}>
              <span class="carte-accueil-ic" aria-hidden="true"><Icon name={c.icone} size={24} /></span>
              <span class="carte-accueil-txt"><strong>{c.titre}</strong><span class="carte-accueil-val">{c.valeur}</span></span>
            </button>
          </li>
        ))}
      </ul>
      <button class="btn primary block voir-carte-compact" onClick={onCarte}><Icon name="map" size={20} /> Voir la carte</button>
    </div>
  )
}
