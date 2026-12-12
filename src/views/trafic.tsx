// Piste B : rubrique Trafic. Ce qui gêne les déplacements, chacun avec sa source : messages des mairies sur le bus
// (ou une alerte), travaux en cours ou dans la semaine (mairies, arrêtés de circulation publiés).
import { useState } from 'preact/hooks'
import { RANG_GRAVITE, parAuteur, useMessages, type MairieMessage, type Network, type Travaux } from '../net'
import { Empty, Icon, MairieMessages, RubriqueTete } from '../ui'
import { periodeTravaux } from './travaux'
import { AlertesDonnees, LiensReseau } from './more'

export interface Trafic {
  /** messages qui touchent les déplacements : alerte, perturbation, ou qui citent une ligne ou un arrêt */
  messages: MairieMessage[]
  /** travaux en cours ou qui commencent dans les 7 jours */
  chantiers: Travaux[]
  /** les autres messages des mairies (informations) */
  infos: MairieMessage[]
  n: number
}

const plus7 = (d: string) => new Date(Date.parse(d + 'T12:00:00Z') + 7 * 86400000).toISOString().slice(0, 10)

export function useTrafic(travaux: Travaux[], today: string): Trafic {
  const tous = useMessages()
  const semaine = plus7(today)
  const touche = (m: MairieMessage) => m.gravite !== 'info' || m.lignes.length > 0 || m.arrets.length > 0
  const messages = tous.filter(m => touche(m) && m.debut <= semaine)
    .sort((a, b) => (RANG_GRAVITE[a.gravite] ?? 2) - (RANG_GRAVITE[b.gravite] ?? 2) || a.debut.localeCompare(b.debut))
  const chantiers = travaux.filter(t => t.debut <= semaine && t.fin >= today).sort((a, b) => a.debut.localeCompare(b.debut))
  return { messages, chantiers, infos: tous.filter(m => !touche(m)), n: messages.length + chantiers.length }
}

const jour = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(/^1 /, '1er ')
const pluriel = (l: string[], mot: string) => `${mot}${l.length > 1 ? 's' : ''} ${l.join(', ')}`

/** Étiquette d'un message : ce qu'il touche (« Bus · lignes 1, 3 »), sinon sa gravité. */
function etiquette(m: MairieMessage): [string, string] {
  if (m.gravite === 'alerte') return ['alerte', 'Alerte']
  if (m.lignes.length) return ['bus', `Bus · ${pluriel(m.lignes, 'ligne')}`]
  if (m.arrets.length) return ['bus', `Bus · ${m.arrets.length > 1 ? 'arrêts' : 'arrêt'}`]
  return ['bus', 'Perturbation']
}

export function TraficView({ net, trafic, today, onTravaux, infosOuvertes = false }: { net: Network; trafic: Trafic; today: string; onTravaux: (id: string) => void
  /** infos de la mairie dépliées d'emblée (ouvert depuis la bulle « Mairie » ou la liste) */
  infosOuvertes?: boolean }) {
  const [infos, setInfos] = useState(infosOuvertes)
  return (
    <div class="sheet-body">
      <RubriqueTete icon="alert" titre="Trafic" sous="Bus, routes et travaux" />
      {trafic.n === 0 && (
        <Empty icon="check" title="Rien de signalé cette semaine">
          Ni les mairies ni les arrêtés de circulation publiés ne signalent de gêne d'ici 7 jours.
        </Empty>
      )}
      {trafic.n > 0 && (
        <ul class="trafic-liste" aria-label={`${trafic.n} gêne${trafic.n > 1 ? 's' : ''} signalée${trafic.n > 1 ? 's' : ''}`}>
          {trafic.messages.map(m => {
            const [k, label] = etiquette(m)
            return (
              <li key={m.id}>
                <article class="trafic-carte">
                  <span class={`trafic-tag tag-${k}`}>{label}</span>
                  <h3>{m.titre}</h3>
                  {m.texte && <p>{m.texte}</p>}
                  <p class="trafic-meta">{m.debut > today ? `À partir du ${jour(m.debut)}` : `Jusqu’au ${jour(m.fin)}`} · source : {parAuteur(m.commune_nom, m.agglo)}</p>
                  {m.lien && <a class="small" href={m.lien} target="_blank" rel="noopener">En savoir plus <span class="sr-only">(nouvelle fenêtre)</span>↗</a>}
                </article>
              </li>
            )
          })}
          {trafic.chantiers.map(t => (
            <li key={t.id}>
              {/* toute la carte ouvre la fiche : le bouton du titre s'étend à la carte (un titre ne peut pas être dans un bouton) */}
              <article class="trafic-carte cliquable">
                <span class="trafic-tag tag-route">{t.gene === 'pietons' ? 'Piétons' : 'Route'} · {t.gene_label.toLowerCase()}</span>
                <h3><button class="trafic-lien" onClick={() => onTravaux(t.id)}>{t.titre}</button></h3>
                {t.texte && <p class="trafic-texte">{t.texte}</p>}
                <p class="trafic-meta">{periodeTravaux(t, today)} · source : {t.source ?? parAuteur(t.commune_nom, t.agglo)}</p>
                <Icon name="back" size={18} />
              </article>
            </li>
          ))}
        </ul>
      )}
      {/* aucune donnée temps réel du réseau : le dire, et renvoyer vers ses canaux */}
      <p class="small muted trafic-reseau">Les perturbations du réseau {net.tenant.name} (déviations, grèves) ne sont pas encore reprises ici : vérifiez-les avant un trajet inhabituel.</p>
      <LiensReseau net={net} />
      {trafic.infos.length > 0 && <>
        <button class="row-btn trafic-infos" aria-expanded={infos} aria-controls="infos-mairie" onClick={() => setInfos(v => !v)}>
          <Icon name="info" size={18} /> <span>Toutes les infos de la mairie · {trafic.infos.length}</span>
        </button>
        <div id="infos-mairie" hidden={!infos}><MairieMessages messages={trafic.infos} /></div>
      </>}
      <AlertesDonnees net={net} />
    </div>
  )
}
