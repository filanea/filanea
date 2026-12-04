// Événements publiés par les mairies : liste « À venir », fiche, arrêts proches et itinéraire pour s'y rendre.
import { useMemo, useState } from 'preact/hooks'
import { addDays, distance, fmtHM, inWindow, type Evenement, type Network, type Pois } from '../net'
import { lieuDeLEvenement } from './lieu'
import { Header, Icon } from '../ui'
import { PlaceCard } from './explore'

const heure = (h: string) => h.replace(':', ' h ').replace(/ h 00$/, ' h')
const jour = (d: string, today: string) =>
  d === today ? 'Aujourd’hui' : d === addDays(today, 1) ? 'Demain'
    : new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, c => c.toUpperCase())

/** « Samedi 14 juin, 14 h 30 – 18 h » ; « Du vendredi 13 au dimanche 15 juin » ; « En cours, jusqu'au … ». */
export function quand(e: Evenement, today: string) {
  if (e.fin !== e.debut) {
    const fin = new Date(e.fin + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
    return e.debut <= today ? `En cours, jusqu’au ${fin}` : `Du ${jour(e.debut, today).replace(/^./, c => c.toLowerCase())} au ${fin}`
  }
  return `${jour(e.debut, today)}${e.heure_debut ? `, ${heure(e.heure_debut)}${e.heure_fin ? ` – ${heure(e.heure_fin)}` : ''}` : ''}`
}

const mairie = (nom?: string) => (nom ? `la mairie ${/^[aeiouyhàâéèêëîïôöûü]/i.test(nom) ? 'd’' : 'de '}${nom}` : 'la mairie')

export function EvenementsList({ evts, today, onOpen }: { evts: Evenement[]; today: string; onOpen: (id: string) => void }) {
  const [tout, setTout] = useState(false)
  if (!evts.length) return null
  const vus = tout ? evts : evts.slice(0, 4)
  return (
    <section aria-labelledby="evts-title">
      <h3 class="section-title" id="evts-title"><Icon name="calendar" size={16} /> À venir</h3>
      {vus.map(e => (
        <button key={e.id} class="row-btn evt-row" onClick={() => onOpen(e.id)}>
          <span class="evt-date" aria-hidden="true"><b>{new Date(e.debut + 'T12:00:00').getDate()}</b>{new Date(e.debut + 'T12:00:00').toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</span>
          <span class="loc-body"><strong>{e.titre}</strong><span class="muted small">{quand(e, today)} · {e.lieu}</span></span>
        </button>
      ))}
      {evts.length > 4 && <button class="link evt-plus" onClick={() => setTout(t => !t)} aria-expanded={tout}>{tout ? 'Voir moins' : `Voir les ${evts.length} événements`}</button>}
    </section>
  )
}

export function EvenementView({ net, e, now, onBack, onPlace, onGo, pois, onPoi }: { net: Network; e: Evenement; now: { date: string; sec: number }; onBack: () => void; onPlace: (i: number) => void; onGo: (e: Evenement) => void; pois: Pois | null; onPoi: (i: number) => void }) {
  const lieu = useMemo(() => lieuDeLEvenement(e, pois), [e, pois])
  const stops = useMemo(() => net.places.map(p => ({ i: p.i, d: distance(p.lat, p.lon, e.lat, e.lon) })).filter(s => s.d <= 500).sort((a, b) => a.d - b.d).slice(0, 3), [net, e])
  // départs affichés : ceux du jour de l'événement, une heure avant son début (sinon, ceux d'aujourd'hui)
  const debutSec = e.heure_debut ? Number(e.heure_debut.slice(0, 2)) * 3600 + Number(e.heure_debut.slice(3)) * 60 : 9 * 3600
  const jourEvt = e.debut > now.date && inWindow(net, e.debut) ? { date: e.debut, sec: Math.max(0, debutSec - 3600) } : null
  return (
    <div class="sheet-body">
      <Header title={e.titre} onBack={onBack} sub={<>{e.cat_label}{e.commune_nom ? ` · ${e.commune_nom}` : ''}</>} />
      <p class="evt-quand"><Icon name="calendar" size={18} /><strong>{quand(e, now.date)}</strong></p>
      <p class="evt-lieu"><Icon name="pin" size={18} /><span>{lieu ? <button class="link evt-lieu-lien" onClick={() => onPoi(lieu.i)}><strong>{e.lieu}</strong></button> : <strong>{e.lieu}</strong>}{e.adresse && <span class="muted"> · {e.adresse}</span>}</span></p>
      {e.prix && <p class="evt-lieu"><Icon name="ticket" size={18} /><span>{e.prix}</span></p>}
      <button class="btn primary evt-go" onClick={() => onGo(e)}><Icon name="route" size={18} /> Comment y aller</button>
      {e.texte && <p class="evt-texte">{e.texte}</p>}
      {e.lien && <p><a href={e.lien} target="_blank" rel="noopener" class="link">Plus d’informations <Icon name="external" size={14} /><span class="sr-only"> (nouvel onglet)</span></a></p>}
      <section>
        <h3 class="section-title"><Icon name="bus" size={16} /> Arrêts à proximité</h3>
        {jourEvt && stops.length > 0 && <p class="muted small">Départs du {jour(jourEvt.date, now.date).replace(/^./, c => c.toLowerCase())} à partir de {heure(fmtHM(jourEvt.sec))}.</p>}
        {stops.length ? stops.map(s => <PlaceCard key={s.i} net={net} place={s.i} now={jourEvt ?? now} dist={s.d} onOpen={onPlace} autreJour={!!jourEvt} />) : <p class="muted">Aucun arrêt à moins de 500 m : « Comment y aller » propose aussi la marche.</p>}
      </section>
      <p class="muted small">Événement proposé par {mairie(e.commune_nom)}. Vérifiez auprès des organisateurs en cas de météo défavorable.</p>
    </div>
  )
}
