// Fiche d'un lieu de la carte : infos pratiques, ce qui s'y passe, balades qui y passent, arrêts proches, « comment y aller ».
import { useMemo } from 'preact/hooks'
import { constatsAcces, distance, EQUIPEMENTS_SALLE, estNouveau, FICHE_ACCESLIBRE, parAuteur, lieuPrecis, etatOuverture, hoursLabel, POI_SOURCES, semaineOsm, type Evenement, type Network, type Parcours, type Poi, type Pois } from '../net'
import { normalize } from '../search'
import { PoiBadge } from '../poiIcons'
import { DistanceVous, Header, Icon, Liste } from '../ui'
import { PlaceCard } from './explore'
import { EvtRow } from './evenements'
import { auTrace, resume } from './parcours'

type Now = { date: string; sec: number }

/** Un événement a lieu ici : même endroit (moins de 80 m), ou nom du lieu repris dans celui de l'événement à moins d'1 km. */
export function evenementIci(e: Evenement, p: Poi) {
  if (!lieuPrecis(e)) return false
  const d = distance(e.lat, e.lon, p.lat, p.lon)
  return d <= 80 || (d <= 1000 && p.name.length > 4 && normalize(e.lieu).includes(normalize(p.name)))
}

/** Lieu de la carte qui correspond au lieu d'un événement, s'il y en a un (jamais un parking ni un défibrillateur voisin). */
export function lieuDeLEvenement(e: Evenement, pois: Pois | null): Poi | undefined {
  return (pois?.pois ?? []).filter(p => !p.pratique && evenementIci(e, p)).sort((a, b) => distance(e.lat, e.lon, a.lat, a.lon) - distance(e.lat, e.lon, b.lat, b.lon))[0]
}

export function LieuView({ net, poi, pois, evenements, parcours, now, pos, onBack, onGo, onPlace, onEvenement, onParcours }: {
  net: Network; poi: Poi; pois: Pois; evenements: Evenement[]; parcours: Parcours[]; now: Now; pos: { lat: number; lon: number; simulated: boolean }
  onBack: () => void; onGo: (p: Poi) => void; onPlace: (i: number) => void; onEvenement: (id: string) => void; onParcours: (id: string) => void
}) {
  const cat = pois.categories.find(c => c.id === poi.cat)
  const ici = useMemo(() => (poi.pratique ? [] : evenements.filter(e => evenementIci(e, poi)).slice(0, 5)), [evenements, poi])
  const balades = useMemo(() => parcours.map(p => ({ p, d: auTrace(p, poi).d })).filter(x => x.d <= 150).sort((a, b) => a.d - b.d).slice(0, 3), [parcours, poi])
  const arrets = useMemo(() => net.places.map(p => ({ i: p.i, d: distance(p.lat, p.lon, poi.lat, poi.lon) })).filter(s => s.d <= 500).sort((a, b) => a.d - b.d).slice(0, 3), [net, poi])
  const heures = poi.hours ? hoursLabel(poi.hours) : []
  // semaine lisible jour par jour ; à côté, seules les exceptions (dates, jours fériés) gardent leur libellé
  const semaine = poi.hours ? semaineOsm(poi.hours, now.date) : null
  const exceptions = semaine ? heures.filter(l => /\d{4}|jours fériés/.test(l)) : heures
  // fauteuil (OpenStreetMap) d'abord, puis ce que déclare acceslibre
  const constats = [
    ...(poi.access ? [{ texte: { yes: 'Accessible en fauteuil roulant', limited: 'Accès en fauteuil limité', no: 'Non accessible en fauteuil roulant' }[poi.access], attention: poi.access !== 'yes' }] : []),
    ...(poi.acces ? constatsAcces(poi.acces.constats) : []),
  ]
  const etat = poi.hours ? etatOuverture(poi.hours, now.date, now.sec) : null
  return (
    <div class="sheet-body lieu">
      <Header title={poi.name} onBack={onBack} icon="pin" sub={<>{poi.type}{poi.commune ? ` · ${poi.commune}` : ''}</>} />
      {poi.photo && <figure class="lieu-photo"><img src={poi.photo} alt={`Photo : ${poi.name}`} loading="lazy" />{poi.photoCredit && <figcaption>Photo : {poi.photoCredit}</figcaption>}</figure>}
      <div class="lieu-tete">
        <PoiBadge cat={poi.cat} color={cat?.color} size={40} />
        <span class="lieu-cat">{cat?.label ?? 'Lieu'}</span>
        {estNouveau(poi, now.date) && <span class="badge nouveau">Nouveau</span>}
      </div>
      {etat && <p class={`lieu-etat ${etat.ouvert ? 'ouvert' : 'ferme'}`}><Icon name="clock" size={18} /><span><strong>{etat.ouvert ? 'Ouvert' : 'Fermé'}</strong>{etat.suite && ` · ${etat.suite}`}</span></p>}
      {poi.cat === 'defibrillateurs' && <p class="lieu-urgence" role="note"><Icon name="phone" size={18} /><span><strong>Urgence : appelez le <a href="tel:112">112</a>.</strong> Le défibrillateur guide lui-même son utilisation, à voix haute.</span></p>}
      <DistanceVous pos={pos} lat={poi.lat} lon={poi.lon} />
      {poi.desc && <p class="lieu-desc">{poi.desc}</p>}
      <div class="lieu-actions">
        <button class="btn primary" onClick={() => onGo(poi)}><Icon name="route" size={18} /> Comment y aller</button>
        {poi.phone && <a class="btn" href={`tel:${poi.phone.replace(/[^+\d]/g, '')}`}><Icon name="phone" size={18} /> Appeler</a>}
        {poi.web && <a class="btn" href={poi.web} target="_blank" rel="noopener noreferrer"><Icon name="external" size={18} /> Site<span class="sr-only"> (nouvel onglet)</span></a>}
      </div>
      {(heures.length > 0 || poi.details?.length) && (
        <section aria-labelledby="lieu-infos">
          <h3 class="section-title" id="lieu-infos"><Icon name="clock" size={16} /> Infos pratiques</h3>
          {semaine && (
            <table class="lieu-semaine">
              <caption class="sr-only">Horaires d’ouverture</caption>
              <tbody>{semaine.map(l => <tr key={l.jours} class={l.auj ? 'auj' : undefined}><th scope="row">{l.jours}{l.auj && <span class="sr-only"> (aujourd’hui)</span>}</th><td>{l.plages.split(', ').map((x, k) => <>{k > 0 && ', '}<span class="plage">{x}</span></>)}</td></tr>)}</tbody>
            </table>
          )}
          {exceptions.length > 0 && <ul class="lieu-heures">{exceptions.map((l, k) => <li key={k}>{l}</li>)}</ul>}
          {heures.length > 0 && <p class="muted small lieu-heures-src">{poi.hoursSrc === 'mairie' ? `Horaires donnés par ${parAuteur(poi.mairie, poi.mairieAgglo)}.`
            : `Horaires : ${poi.hoursSrc === 'osm' ? 'OpenStreetMap' : poi.hoursSrc ? POI_SOURCES[poi.hoursSrc] ?? 'annuaire public' : `OpenStreetMap ou ${POI_SOURCES[poi.src!] ?? 'annuaire public'}`}, à vérifier auprès du lieu en cas de doute.`}</p>}
          {poi.details?.length ? <ul class="lieu-details">{poi.details.map((l, k) => <li key={k}>{l}</li>)}</ul> : null}
        </section>
      )}
      {constats.length > 0 && (
        <section aria-labelledby="lieu-access">
          <h3 class="section-title" id="lieu-access"><Icon name="acces" size={16} /> Accessibilité</h3>
          {constats.length > 0 && (
            <ul class="lieu-constats">
              {constats.map(c => <li key={c.texte} class={c.attention ? 'attention' : undefined}><Icon name={c.attention ? 'alert' : 'check'} size={16} /> {c.texte}</li>)}
            </ul>
          )}
          {poi.acces && <p class="muted small">Déclaré sur acceslibre. <a href={FICHE_ACCESLIBRE(poi.acces.id)} target="_blank" rel="noopener noreferrer">Voir le détail<span class="sr-only"> de l’accessibilité sur acceslibre (nouvel onglet)</span></a></p>}
        </section>
      )}
      {poi.salle && (
        <section aria-labelledby="lieu-salle" class="lieu-salle">
          <h3 class="section-title" id="lieu-salle"><Icon name="home" size={16} /> Louer cette salle</h3>
          {poi.salle.capacite && <p><strong>Jusqu’à {poi.salle.capacite.toLocaleString('fr-FR')} personne{poi.salle.capacite > 1 ? 's' : ''}</strong></p>}
          {poi.salle.tarifs && <p class="lieu-tarifs">{poi.salle.tarifs}</p>}
          {poi.salle.equipements && (
            <ul class="lieu-equipements" aria-label="Équipements">
              {poi.salle.equipements.map(x => <li key={x}><Icon name="check" size={16} /> {EQUIPEMENTS_SALLE[x]}</li>)}
            </ul>
          )}
          {(poi.salle.reservation || poi.salle.reglement) && (
            <div class="lieu-actions">
              {poi.salle.reservation && <a class="btn" href={poi.salle.reservation} target="_blank" rel="noopener noreferrer"><Icon name="calendar" size={18} /> Réserver<span class="sr-only"> la salle (nouvel onglet)</span></a>}
              {poi.salle.reglement && <a class="btn" href={poi.salle.reglement} target="_blank" rel="noopener noreferrer"><Icon name="external" size={18} /> Règlement<span class="sr-only"> de la salle (nouvel onglet)</span></a>}
            </div>
          )}
          {!poi.salle.reservation && <p class="muted small">Pour réserver, contactez {parAuteur(poi.mairie, poi.mairieAgglo)}{poi.phone ? ' (bouton « Appeler » ci-dessus)' : ''}.</p>}
        </section>
      )}
      {ici.length > 0 && (
        <section aria-labelledby="lieu-agenda">
          <h3 class="section-title" id="lieu-agenda"><Icon name="calendar" size={16} /> Ici prochainement</h3>
          <Liste>{ici.map(e => <EvtRow key={e.id} e={e} today={now.date} onOpen={onEvenement} lieu={false} />)}</Liste>
        </section>
      )}
      {balades.length > 0 && (
        <section aria-labelledby="lieu-balades">
          <h3 class="section-title" id="lieu-balades">Balades qui passent par ici</h3>
          <Liste>{balades.map(({ p }) => (
            <button key={p.id} class="row-btn parcours-row" onClick={() => onParcours(p.id)}>
              <span class={`parcours-trait ${p.usage}`} aria-hidden="true" />
              <span class="loc-body"><strong>{p.nom}</strong><span class="muted small">{resume(p)}</span></span>
            </button>
          ))}</Liste>
        </section>
      )}
      <section aria-labelledby="lieu-arrets">
        <h3 class="section-title" id="lieu-arrets"><Icon name="bus" size={16} /> Arrêts à proximité</h3>
        {arrets.length ? <Liste>{arrets.map(s => <PlaceCard key={s.i} net={net} place={s.i} now={now} dist={s.d} onOpen={onPlace} />)}</Liste>
          : <p class="muted">Aucun arrêt à moins de 500 m : « Comment y aller » propose aussi la marche.</p>}
      </section>
      <p class="tip-src">{poi.ajout
        ? `Fiche publiée par ${parAuteur(poi.mairie, poi.mairieAgglo)}.`
        : `${poi.src ? `Données : ${POI_SOURCES[poi.src] ?? 'annuaire public'} et OpenStreetMap` : 'Données OpenStreetMap'}${poi.mairie
          ? `, fiche complétée par ${parAuteur(poi.mairie, poi.mairieAgglo)} (ODbL).`
          : '. Une erreur ? La mairie peut corriger cette fiche.'}`}</p>
    </div>
  )
}

/** « de » ou « d’ » devant un nom de commune. */
const de = (nom: string) => /^[aeiouyhàâéèêëîïôöûü]/i.test(nom) ? 'd’' : 'de '
