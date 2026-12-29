// Travaux publiés par les mairies : période, gêne, emplacement, arrêts proches et « comment y aller ».
import { useMemo } from 'preact/hooks'
import { distance, parAuteur, type Network, type Travaux } from '../net'
import { normalize } from '../search'
import { Bloc, DistanceVous, Header, Icon, ReportLink, Liste } from '../ui'
import { PlaceCard } from './explore'

const dateLongue = (d: string, mois = true) =>
  new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', ...(mois ? { month: 'long' } : {}) }).replace(/^1 /, '1er ')
const annee = (d: string, today: string) => (d.slice(0, 4) !== today.slice(0, 4) ? ` ${d.slice(0, 4)}` : '')

/** « En cours, jusqu'au 30 mars » ; « Du 12 au 30 janvier » ; « Le 14 janvier ». */
export function periodeTravaux(t: Travaux, today: string) {
  const fin = `${dateLongue(t.fin)}${annee(t.fin, today)}`
  if (t.debut <= today) return t.fin === today ? 'En cours, jusqu’à ce soir' : `En cours, jusqu’au ${fin}`
  if (t.debut === t.fin) return `Le ${fin}`
  const memeMois = t.debut.slice(0, 7) === t.fin.slice(0, 7)
  return `Du ${dateLongue(t.debut, !memeMois)}${memeMois ? '' : annee(t.debut, today)} au ${fin}`
}

/** Ligne d'un chantier : losange orange, titre, période et gêne. */
export function TravauxRow({ t, today, onOpen }: { t: Travaux; today: string; onOpen: (id: string) => void }) {
  return (
    <button class="row-btn travaux-row" onClick={() => onOpen(t.id)}>
      <span class="travaux-marque" aria-hidden="true">!</span>
      <span class="loc-body"><strong>{t.titre}</strong><span class="muted small">{t.gene_label} · {periodeTravaux(t, today)}</span></span>
    </button>
  )
}

/** Accueil : travaux en cours ou qui commencent dans la semaine, à moins de 3 km (tous, sans position connue). */
export function TravauxProches({ travaux, today, pos, onOpen }: {
  travaux: Travaux[]; today: string; pos: { lat: number; lon: number; simulated: boolean }; onOpen: (id: string) => void
}) {
  const semaine = new Date(Date.parse(today + 'T12:00:00Z') + 7 * 86400000).toISOString().slice(0, 10)
  const l = travaux.filter(t => t.debut <= semaine && (pos.simulated || distance(pos.lat, pos.lon, t.lat, t.lon) <= 3000))
    .sort((a, b) => (pos.simulated ? a.debut.localeCompare(b.debut) : distance(pos.lat, pos.lon, a.lat, a.lon) - distance(pos.lat, pos.lon, b.lat, b.lon)))
  if (!l.length) return null
  return (
    <Bloc id="travaux-title" icon="alert" titre="Travaux" sous={pos.simulated ? 'En cours ou cette semaine' : 'Près de vous, en cours ou cette semaine'}>
      <Liste>{l.slice(0, 3).map(t => <TravauxRow key={t.id} t={t} today={today} onOpen={onOpen} />)}</Liste>
    </Bloc>
  )
}

export function TravauxView({ net, t, now, pos, onBack, onPlace, onGo }: {
  net: Network; t: Travaux; now: { date: string; sec: number }; pos: { lat: number; lon: number; simulated: boolean }
  onBack: () => void; onPlace: (i: number) => void; onGo: (l: { lat: number; lon: number; name: string }) => void
}) {
  const stops = useMemo(() => net.places.map(p => ({ i: p.i, d: distance(p.lat, p.lon, t.lat, t.lon) })).filter(s => s.d <= 300).sort((a, b) => a.d - b.d).slice(0, 3), [net, t])
  const lieu = t.adresse || t.titre
  return (
    <div class="sheet-body">
      <Header title={t.titre} onBack={onBack} icon="alert" sub={<>Travaux{t.commune_nom ? ` · ${t.commune_nom}` : ''}</>} />
      <p class={`travaux-gene gene-${t.gene}`}><span class="travaux-marque" aria-hidden="true">!</span><strong>{t.gene_label}</strong></p>
      <p class="evt-quand"><Icon name="calendar" size={18} /><strong>{periodeTravaux(t, now.date)}</strong></p>
      {t.adresse && normalize(t.adresse) !== normalize(t.titre) && <p class="evt-lieu"><Icon name="pin" size={18} /><span>{t.adresse}</span></p>}
      <DistanceVous pos={pos} lat={t.lat} lon={t.lon} />
      {t.texte && <p class="evt-texte">{t.texte}</p>}
      <button class="btn primary evt-go" onClick={() => onGo({ lat: t.lat, lon: t.lon, name: lieu })}><Icon name="route" size={18} /> Comment y aller</button>
      {t.lien && <p><a href={t.lien} target="_blank" rel="noopener" class="link lien-seul">{t.source === 'DiaLog' ? 'Voir l’arrêté' : 'Plus d’informations'} <Icon name="external" size={14} /><span class="sr-only"> (nouvel onglet)</span></a></p>}
      {stops.length > 0 && (
        <section>
          <h3 class="section-title"><Icon name="bus" size={16} /> Arrêts près des travaux</h3>
          <p class="muted small">Un arrêt déplacé ou une ligne déviée est signalé dans l’info trafic.</p>
          <Liste>{stops.map(s => <PlaceCard key={s.i} net={net} place={s.i} now={now} dist={s.d} onOpen={onPlace} />)}</Liste>
        </section>
      )}
      <p class="muted small">{t.source
        ? <>Information reprise de {t.source}{t.source_detail ? ` (${t.source_detail})` : ''}.</>
        : <>Information publiée par {parAuteur(t.commune_nom, t.agglo)}.</>} Les dates peuvent changer selon l’avancement du chantier.</p>
      <ReportLink subject={`Signalement — chantier ${t.titre}`} libelle="Signaler un problème sur ce chantier"
        exemples="chantier terminé ou pas commencé, passage piéton bloqué, signalisation absente, dates fausses"
        context={`Chantier : ${t.titre}${t.adresse ? `, ${t.adresse}` : ''}${t.commune_nom ? ` (${t.commune_nom})` : ''}\n${periodeTravaux(t, now.date)}\nSource : ${t.source || parAuteur(t.commune_nom, t.agglo)}\nRéférence : ${t.id}`} />
    </div>
  )
}
