// Événements publiés par les mairies : liste « À venir », fiche, arrêts proches et itinéraire pour s'y rendre.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { addDays, distance, fmtHM, inWindow, lieuPrecis, parAuteur, retoursApres, type Evenement, type Network, type Pois } from '../net'
import { lieuDeLEvenement } from './lieu'
import { normalize } from '../search'
import { FILTRE_VIDE, PERIODES, dansPeriode, filtreActif, weekend, type FiltreAgenda, type Salle } from '../agenda'
import { Bloc, DistanceVous, Header, Icon, Pill, Liste } from '../ui'
import { contenusUrl } from '../tenant'
import { icsEvenement, nomIcs } from '../ics'
import { PlaceCard } from './explore'

const heure = (h: string) => h.replace(/^0(?=\d)/, '').replace(':', ' h ').replace(/ h 00$/, ' h')
const jour = (d: string, today: string) =>
  d === today ? 'Aujourd’hui' : d === addDays(today, 1) ? 'Demain'
    : new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, c => c.toUpperCase())

/** « Samedi 14 juin, 14 h 30 – 18 h » ; « Du vendredi 13 au dimanche 15 juin » ; « En cours, jusqu'au … ». */
export function quand(e: Evenement, today: string) {
  if (e.fin !== e.debut) {
    const fin = new Date(e.fin + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
    const debut = new Date(e.debut + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', ...(e.debut.slice(5, 7) === e.fin.slice(5, 7) ? {} : { month: 'long' }) })
    return e.debut <= today ? `En cours, jusqu’au ${fin}` : `Du ${debut} au ${fin}`
  }
  return `${jour(e.debut, today)}${e.heure_debut ? `, ${heure(e.heure_debut)}${e.heure_fin ? ` – ${heure(e.heure_fin)}` : ''}` : ''}`
}

const de = (nom: string) => `${/^[aeiouyhàâéèêëîïôöûü]/i.test(nom) ? 'd’' : 'de '}${nom}`
const mairie = (nom?: string, agglo?: boolean) => parAuteur(nom, agglo)

/** Ligne d'un événement : date en pastille, titre, quand et (si utile) où. */
/** Lieu de l'événement suivi de sa commune quand le lieu ne la dit pas : l'agenda mêle les communes du territoire. */
function lieuEtCommune(e: Evenement) {
  const c = e.ville || e.commune_nom
  return c && !normalize(e.lieu).includes(normalize(c)) ? `${e.lieu}, ${c}` : e.lieu
}

export function EvtRow({ e, today, onOpen, lieu = true }: { e: Evenement; today: string; onOpen: (id: string) => void; lieu?: boolean }) {
  // déjà commencé : la pastille dit aujourd'hui (le texte précise « En cours, jusqu'au… »), comme l'encart agenda
  const jour = new Date((e.debut < today ? today : e.debut) + 'T12:00:00')
  return (
    <button class="row-btn evt-row" onClick={() => onOpen(e.id)}>
      <span class="evt-date" aria-hidden="true"><b>{jour.getDate()}</b>{jour.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</span>
      <span class="loc-body"><strong>{e.titre}</strong><span class="muted small">{quand(e, today)}{lieu ? ` · ${lieuEtCommune(e)}` : ''}</span></span>
    </button>
  )
}

/** Période sans sortie : la prochaine annoncée, et une période plus large (7 jours, sinon tout l'agenda). */
function AgendaVide({ tous, today, filtre, onOpen, maj }: {
  tous: Evenement[]; today: string; filtre: FiltreAgenda; onOpen: (id: string) => void; maj: (f: Partial<FiltreAgenda>) => void
}) {
  const fin = filtre.periode === 'auj' ? today : filtre.periode === 'semaine' ? addDays(today, 6) : filtre.periode === 'weekend' ? weekend(today)[1] : filtre.date || today
  const quand = ({ auj: 'aujourd’hui', weekend: 'ce week-end', semaine: 'dans les 7 jours', jour: 'ce jour-là' } as Record<string, string>)[filtre.periode] ?? ''
  const prochaine = tous.filter(e => e.debut > fin).sort((a, b) => a.debut.localeCompare(b.debut) || a.heure_debut.localeCompare(b.heure_debut))[0]
  const semaine = filtre.periode !== 'semaine' && tous.some(e => dansPeriode(e, 'semaine', today))
  const jourLong = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <div class="etat-vide" role="status">
      <span class="etat-vide-ic" aria-hidden="true"><Icon name="calendar" size={26} /></span>
      <p class="etat-vide-titre">Aucune sortie annoncée {quand}</p>
      {prochaine && <p>La prochaine : <button class="link" onClick={() => onOpen(prochaine.id)}>{prochaine.titre}</button>, {jourLong(prochaine.debut)}.</p>}
      {filtre.periode === 'jour' && prochaine
        ? <button class="btn primary" onClick={() => maj({ date: prochaine.debut })}>Voir le {jourLong(prochaine.debut)}</button>
        : <button class="btn primary" onClick={() => maj(semaine ? { periode: 'semaine', date: '' } : { periode: 'tout', date: '' })}>
            {semaine ? 'Voir les 7 prochains jours' : 'Voir tout l’agenda'}
          </button>}
    </div>
  )
}

/** « Jeu. 10 déc. » */
const jourCourt = (d: string) =>
  new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/^./, c => c.toUpperCase())

/** Agenda : filtres (quand, mot-clé, type ; la carte suit les mêmes choix) et liste des événements. */
export function EvenementsList({ evts, tous, today, onOpen, filtre, setFiltre, discret = false, videGuide = false }: {
  /** événements retenus par les filtres */ evts: Evenement[]
  /** événements à venir, sans filtre (types proposés) */ tous: Evenement[]
  today: string; onOpen: (id: string) => void; filtre: FiltreAgenda; setFiltre: (f: FiltreAgenda) => void
  /** l'en-tête de la rubrique Agenda tient lieu de titre */ discret?: boolean
  /** piste B : période vide → la prochaine sortie et une période plus large */ videGuide?: boolean
}) {
  const [tout, setTout] = useState(false)
  // « Un jour… » : le champ date apparaît et prend le focus (calendrier ouvert quand le navigateur le permet)
  const jourRef = useRef<HTMLInputElement>(null), ouvrirJour = useRef(false)
  useEffect(() => {
    if (!ouvrirJour.current || filtre.periode !== 'jour' || !jourRef.current) return
    ouvrirJour.current = false
    jourRef.current.focus()
    try { jourRef.current.showPicker?.() } catch { /* hors geste de l'utilisateur : le focus suffit */ }
  }, [filtre.periode])
  // types présents dans l'agenda, du plus fourni au moins fourni
  const types = useMemo(() => {
    const n = new Map<string, { label: string; n: number }>()
    for (const e of tous) if (e.cat) n.set(e.cat, { label: e.cat_label || e.cat, n: (n.get(e.cat)?.n ?? 0) + 1 })
    return [...n.entries()].sort((a, b) => b[1].n - a[1].n || a[1].label.localeCompare(b[1].label))
  }, [tous])
  if (!tous.length) return null
  const maj = (f: Partial<FiltreAgenda>) => { setFiltre({ ...filtre, ...f }); setTout(false) }
  const vus = tout ? evts : evts.slice(0, 8)
  const actif = filtreActif(filtre)
  // le compte dit pour quand il vaut (« 3 événements le samedi 13 décembre ») : on voit que la liste a changé
  const pourQuand = filtre.periode === 'jour' ? (filtre.date ? `le ${new Date(filtre.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}` : '')
    : ({ auj: 'aujourd’hui', weekend: 'ce week-end', semaine: 'dans les 7 jours' } as Record<string, string>)[filtre.periode] ?? ''
  /** change à chaque nouveau choix : la liste est redessinée, avec un court fondu */
  const cle = [filtre.periode, filtre.date, filtre.cat, filtre.q.trim()].join('|')
  return (
    <Bloc id="evts-title" icon="calendar" titre="Agenda" sous={`${tous.length} événement${tous.length > 1 ? 's' : ''} à venir`} discret={discret}>
      <div class="segmented small-seg evt-periodes" role="group" aria-label="Quand (la carte suit le même choix)">
        {PERIODES.map(([p, label]) => {
          const on = filtre.periode === p
          return <button key={p} class={on ? 'on' : ''} aria-pressed={on} onClick={() => maj({ periode: p, date: '' })}>{label}</button>
        })}
        <button class={filtre.periode === 'jour' ? 'on' : ''} aria-pressed={filtre.periode === 'jour'} aria-controls={filtre.periode === 'jour' ? 'evt-jour' : undefined}
          onClick={() => { ouvrirJour.current = true; if (filtre.periode === 'jour') jourRef.current?.focus(); else maj({ periode: 'jour' }) }}>
          {filtre.periode === 'jour' && filtre.date ? jourCourt(filtre.date) : 'Un jour…'}
        </button>
      </div>
      <div class="evt-filtres">
        {filtre.periode === 'jour' && (
          <label class="evt-filtre" id="evt-jour"><span>Jour</span>
            <input ref={jourRef} type="date" value={filtre.date} min={today} onChange={e => maj({ date: (e.target as HTMLInputElement).value })} />
          </label>
        )}
        <label class="evt-filtre"><span class="sr-only">Rechercher dans l’agenda</span>
          <Icon name="search" size={16} />
          <input type="search" value={filtre.q} placeholder="Mot-clé : concert, marché, lieu…" onInput={e => maj({ q: (e.target as HTMLInputElement).value })} />
        </label>
        {types.length > 1 && (
          <label class="evt-filtre"><span>Type</span>
            <select value={filtre.cat} onChange={e => maj({ cat: (e.target as HTMLSelectElement).value })}>
              <option value="">Tous</option>
              {types.map(([id, t]) => <option key={id} value={id}>{t.label} ({t.n})</option>)}
            </select>
          </label>
        )}
      </div>
      <div class="evt-compte">
        <p class="small muted" role="status"><strong key={cle} class="evt-n">{evts.length} événement{evts.length > 1 ? 's' : ''}{pourQuand ? ` ${pourQuand}` : ''}</strong>{actif && evts.length !== tous.length ? ` sur ${tous.length} à venir` : ''}</p>
        {actif && <button class="link evt-effacer" onClick={() => { setFiltre(FILTRE_VIDE); setTout(false) }}>Effacer les filtres</button>}
      </div>
      <div key={cle} class="evt-resultats">
      <Liste>{vus.map(e => <EvtRow key={e.id} e={e} today={today} onOpen={onOpen} />)}</Liste>
      {!evts.length && videGuide && !filtre.cat && !filtre.q.trim() && filtre.periode !== 'tout'
        ? <AgendaVide tous={tous} today={today} filtre={filtre} onOpen={onOpen} maj={maj} />
        : !evts.length && <p class="muted">{filtre.cat || filtre.q.trim() ? 'Aucun événement ne correspond à ces critères' : 'Aucun événement'}{filtre.periode === 'jour' ? (filtre.date ? ' ce jour-là' : '') : filtre.periode === 'auj' ? ' aujourd’hui' : filtre.periode === 'weekend' ? ' ce week-end' : filtre.periode === 'semaine' ? ' dans les 7 jours' : ''}.</p>}
      </div>
      {evts.length > 8 && <button class="link evt-plus" onClick={() => setTout(t => !t)} aria-expanded={tout}>{tout ? 'Voir moins' : `Voir les ${evts.length} événements`}</button>}
    </Bloc>
  )
}

/** Lieu d'événements qui n'est pas sur la carte des lieux : ce qui s'y passe, arrêts proches, comment y aller. */
export function SalleView({ net, salle, now, pos, onBack, onPlace, onEvenement, onGo }: {
  net: Network; salle: Salle; now: { date: string; sec: number }; pos: { lat: number; lon: number; simulated: boolean }; onBack: () => void; onPlace: (i: number) => void; onEvenement: (id: string) => void
  onGo: (l: { lat: number; lon: number; name: string }) => void
}) {
  const stops = useMemo(() => net.places.map(p => ({ i: p.i, d: distance(p.lat, p.lon, salle.lat, salle.lon) })).filter(s => s.d <= 500).sort((a, b) => a.d - b.d).slice(0, 3), [net, salle])
  return (
    <div class="sheet-body">
      <Header title={salle.nom} onBack={onBack} icon="calendar" sub={salle.adresse && normalize(salle.adresse) !== normalize(salle.nom) ? salle.adresse : 'Lieu d’événements'} />
      <DistanceVous pos={pos} lat={salle.lat} lon={salle.lon} />
      <button class="btn primary evt-go" onClick={() => onGo({ lat: salle.lat, lon: salle.lon, name: salle.nom })}><Icon name="route" size={18} /> Comment y aller</button>
      <section>
        <h3 class="section-title"><Icon name="calendar" size={16} /> Ici prochainement</h3>
        <Liste>{salle.evts.map(e => <EvtRow key={e.id} e={e} today={now.date} onOpen={onEvenement} lieu={false} />)}</Liste>
      </section>
      <section>
        <h3 class="section-title"><Icon name="bus" size={16} /> Arrêts à proximité</h3>
        {stops.length ? <Liste>{stops.map(s => <PlaceCard key={s.i} net={net} place={s.i} now={now} dist={s.d} onOpen={onPlace} />)}</Liste> : <p class="muted">Aucun arrêt à moins de 500 m : « Comment y aller » propose aussi la marche.</p>}
      </section>
    </div>
  )
}

/** Fin d'un événement d'un seul jour, en secondes depuis minuit de son jour (au-delà de 24 h s'il finit après minuit) ;
 *  null sans heure de fin ou sur plusieurs jours. */
export function finEvenement(e: Evenement): number | null {
  if (!e.heure_fin || e.debut !== e.fin) return null
  const s = (h: string) => Number(h.slice(0, 2)) * 3600 + Number(h.slice(3, 5)) * 60
  const fin = s(e.heure_fin)
  return e.heure_debut && fin <= s(e.heure_debut) ? fin + 86400 : fin
}

/** « Rentrer après » : lignes qui partent encore des arrêts proches après la fin (premier et dernier départ prévus). */
function RentrerApres({ net, e, fin, stops, onRetour }: { net: Network; e: Evenement; fin: number; stops: number[]; onRetour: () => void }) {
  const { retours, avant } = useMemo(() => retoursApres(net, stops, e.debut, fin), [net, stops, e.debut, fin])
  const ligne = (r: number) => net.routes[r].short
  const [toutes, setToutes] = useState(false)
  const MAX = 5
  return (
    <section aria-labelledby="evt-retour-titre">
      <h3 class="section-title" id="evt-retour-titre"><Icon name="home" size={16} /> Rentrer après</h3>
      {stops.length > 0 && (retours.length
        ? <>
          <p class="muted small">Départs prévus après la fin ({heure(fmtHM(fin))}), à moins de 500 m :</p>
          <ul class="retours">
            {(toutes ? retours : retours.slice(0, MAX)).map(r => (
              <li key={`${r.route}|${r.headsign}`} class="retour">
                <span class="retour-tete"><Pill route={net.routes[r.route]} small /><span class="dep-head">vers {r.headsign}</span>{r.booking && <span class="badge-tad">Sur réservation</span>}</span>
                <span class="retour-heures">{r.n === 1
                  ? <>Un seul départ : <strong>{heure(fmtHM(r.premier.abs))}</strong></>
                  : <>De <strong>{heure(fmtHM(r.premier.abs))}</strong> à <strong>{heure(fmtHM(r.dernier.abs))}</strong> (dernier), {r.n} départs</>}
                  <span class="muted"> · {net.stops[r.premier.trip.stops[r.premier.pos]].name}</span></span>
              </li>
            ))}
          </ul>
          {retours.length > MAX && <button class="link" aria-expanded={toutes} onClick={() => setToutes(t => !t)}>{toutes ? 'Voir moins' : `Voir les ${retours.length} lignes`}</button>}
        </>
        : <p class="retour-aucun" role="note"><strong>Plus aucun départ à moins de 500 m après la fin ({heure(fmtHM(fin))}).</strong>
          {avant ? ` Le dernier part à ${heure(fmtHM(avant.abs))} (ligne ${ligne(avant.trip.route)} vers ${avant.trip.headsign}).` : ''} Prévoyez un autre moyen de rentrer.</p>)}
      <button class="btn ghost evt-retour-btn" onClick={onRetour}><Icon name="route" size={18} /> Calculer mon retour</button>
    </section>
  )
}

export function EvenementView({ net, e, now, pos, onBack, onPlace, onGo, onRetour, pois, onPoi }: { net: Network; e: Evenement; now: { date: string; sec: number }; pos: { lat: number; lon: number; simulated: boolean }; onBack: () => void; onPlace: (i: number) => void; onGo: (e: Evenement) => void; onRetour: (e: Evenement, fin: number) => void; pois: Pois | null; onPoi: (i: number) => void }) {
  const precis = lieuPrecis(e)
  const lieu = useMemo(() => (precis ? lieuDeLEvenement(e, pois) : undefined), [e, pois, precis])
  const ics = useMemo(() => `data:text/calendar;charset=utf-8,${encodeURIComponent(icsEvenement(e))}`, [e])
  const stops = useMemo(() => (precis ? net.places.map(p => ({ i: p.i, d: distance(p.lat, p.lon, e.lat, e.lon) })).filter(s => s.d <= 500).sort((a, b) => a.d - b.d).slice(0, 3) : []), [net, e, precis])
  const site = e.origine === 'site' ? /\(([^)]+)\)$/.exec(e.source ?? '')?.[1] : undefined
  // agenda OpenAgenda : nom de l'agenda (concédant) et licence, à citer (Licence Ouverte)
  const openAgenda = site === 'openagenda.com' ? /^OpenAgenda(?: : (.+))? \(openagenda\.com\)$/.exec(e.source ?? '') : null
  // départs affichés : ceux du jour de l'événement, une heure avant son début (sinon, ceux d'aujourd'hui)
  const debutSec = e.heure_debut ? Number(e.heure_debut.slice(0, 2)) * 3600 + Number(e.heure_debut.slice(3)) * 60 : 9 * 3600
  const jourEvt = e.debut > now.date && inWindow(net, e.debut) ? { date: e.debut, sec: Math.max(0, debutSec - 3600) } : null
  // « Rentrer après » : événement d'un jour, avec une heure de fin, pas encore terminé, dans la période des horaires
  const fin = finEvenement(e)
  const retour = precis && fin != null && inWindow(net, e.debut) && (e.debut > now.date || (e.debut === now.date && fin > now.sec))
  const arretsRetour = useMemo(() => stops.flatMap(s => net.places[s.i].stops), [net, stops])
  return (
    <div class="sheet-body">
      <Header title={e.titre} onBack={onBack} icon="calendar" sub={<>{e.cat_label}{e.commune_nom ? ` · ${e.commune_nom}` : ''}</>} />
      {e.photo
        ? <figure class="lieu-photo"><img src={contenusUrl(`photos/${e.photo}`)} alt="" loading="lazy" />{e.photo_credit && <figcaption>Photo : {e.photo_credit}</figcaption>}</figure>
        : lieu?.photo && <figure class="lieu-photo"><img src={lieu.photo} alt="" loading="lazy" /><figcaption>Le lieu : {lieu.name}{lieu.photoCredit ? ` · photo : ${lieu.photoCredit}` : ''}</figcaption></figure>}
      <p class="evt-quand"><Icon name="calendar" size={18} /><strong>{quand(e, now.date)}</strong></p>
      <p class="evt-lieu"><Icon name="pin" size={18} /><span>{lieu ? <button class="link evt-lieu-lien" onClick={() => onPoi(lieu.i)}><strong>{e.lieu}</strong></button> : <strong>{e.lieu}</strong>}{e.adresse && normalize(e.adresse) !== normalize(e.lieu) && <span class="muted"> · {e.adresse}</span>}</span></p>
      {!precis && <p class="muted small evt-sans-lieu">Lieu précis non indiqué par le site de la mairie : l’événement est rattaché à la commune{e.ville || e.commune_nom ? ` ${de(e.ville || e.commune_nom!)}` : ''}. Renseignez-vous auprès des organisateurs.</p>}
      {e.prix && <p class="evt-lieu"><Icon name="ticket" size={18} /><span>{e.prix}</span></p>}
      {precis && <DistanceVous pos={pos} lat={e.lat} lon={e.lon} />}
      <div class="evt-actions">
        <button class="btn primary" onClick={() => onGo(e)}><Icon name="route" size={18} /> {precis || !(e.ville || e.commune_nom) ? 'Comment y aller' : `Aller à ${e.ville || e.commune_nom}`}</button>
        <a class="btn ghost" href={ics} download={nomIcs(e)}><Icon name="calendar" size={18} /> Ajouter à mon agenda</a>
      </div>
      {e.texte && <p class="evt-texte">{e.texte}</p>}
      {e.lien && <p><a href={e.lien} target="_blank" rel="noopener" class="link lien-seul">Plus d’informations <Icon name="external" size={14} /><span class="sr-only"> (nouvel onglet)</span></a></p>}
      {precis && <section>
        <h3 class="section-title"><Icon name="bus" size={16} /> Arrêts à proximité</h3>
        {jourEvt && stops.length > 0 && <p class="muted small">Départs du {jour(jourEvt.date, now.date).replace(/^./, c => c.toLowerCase())} à partir de {heure(fmtHM(jourEvt.sec))}.</p>}
        {stops.length ? <Liste>{stops.map(s => <PlaceCard key={s.i} net={net} place={s.i} now={jourEvt ?? now} dist={s.d} onOpen={onPlace} autreJour={!!jourEvt} />)}</Liste> : <p class="muted">Aucun arrêt à moins de 500 m : « Comment y aller » propose aussi la marche.</p>}
      </section>}
      {retour && <RentrerApres net={net} e={e} fin={fin!} stops={arretsRetour} onRetour={() => onRetour(e, fin!)} />}
      <p class="muted small">{e.origine === 'site'
        ? <>{e.avant && <>Événement mis en avant par {mairie(e.commune_nom, e.agglo)}. </>}{openAgenda
          ? <>Repris d’OpenAgenda{openAgenda[1] ? ` (${openAgenda[1]})` : ''}{e.licence ? `, ${e.licence}` : ''}.</>
          : <>Repris de l’agenda du site de {mairie(e.commune_nom, e.agglo)}{site ? ` (${site})` : ''}.</>}{e.heure_debut ? '' : ' Les horaires ne sont pas indiqués : vérifiez-les auprès des organisateurs.'}</>
        : e.source
        ? <>{e.avant && <>Événement mis en avant par {mairie(e.commune_nom, e.agglo)}. </>}Source : {e.source}, via DATAtourisme. Les horaires ne sont pas fournis : vérifiez-les auprès des organisateurs.</>
        : <>Événement proposé par {mairie(e.commune_nom, e.agglo)}{e.aussi?.length ? ` et ${e.aussi.map(a => mairie(a.commune_nom, a.agglo)).join(' et ')}` : ''}. Vérifiez auprès des organisateurs en cas de météo défavorable.</>}</p>
    </div>
  )
}
