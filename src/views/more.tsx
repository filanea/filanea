// Onglets Info trafic et Mes trajets (favoris, services, sources des données).
import { BRAND } from '../brand'
import { choisirHref } from '../tenant'
import { Fares, Network, fmtEur, joursRestants, routeKey, useMessages } from '../net'
import { useEffect, useState } from 'preact/hooks'
import { Empty, Header, Icon, MairieMessages, Pill, Liste } from '../ui'
import { LOCATION_META, type LocationKind, type SavedLocation } from '../store'
import { PlaceInput } from './trip'
import type { Favorites } from '../store'
import { COMMUNE } from '../tenant'
import { redemander, useAudience } from '../audience'
import { abonner, desabonner, etatNotif, lireConfig, suivreFavoris, type NotifConfig } from '../notif'

const FIX_LABELS: Record<string, string> = {
  temps_de_parcours_negatif_corrige: 'temps de parcours négatifs corrigés',
  couleur_ligne_ajoutee: 'couleurs de ligne ajoutées (absentes du flux)',
  nom_de_ligne_ajoute: 'noms de ligne ajoutés (origine – terminus)',
  sequence_dupliquee_supprimee: 'séquences dupliquées supprimées',
  depart_avant_arrivee_corrige: 'départs avant arrivée corrigés',
  contraste_couleur_ligne_corrige: 'couleurs de texte corrigées (contraste)',
  arret_sans_coordonnees_ignore: 'arrêts sans coordonnées ignorés',
  horaire_vide_ignore: 'horaires vides ignorés',
}
const CHECK_LABELS: Record<string, string> = {
  lignes: 'lignes', courses_dans_fenetre: 'courses sur 60 jours', arrets_utilises: 'arrêts desservis', arrets_inutilises_ecartes: 'arrêts inutilisés écartés',
}
const fmtDate = (s: string | null) => (s ? new Date(s + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '—')

export function AlertsView({ net }: { net: Network }) {
  const messages = useMessages()
  return (
    <div class="sheet-body">
      <Header title="Info trafic" />
      <MairieMessages messages={messages} title={messages.length ? 'Messages des mairies' : undefined} />
      {messages.length > 0
        ? <p class="small muted">Le réseau publie ses propres perturbations sur son site : vérifiez-les avant un trajet inhabituel.</p>
        : <Empty icon="alert" title="Perturbations : voir le réseau">
            Aucun message des mairies en ce moment. Les perturbations du réseau (déviations, grèves) ne sont pas encore reprises dans {BRAND.name} : avant un trajet inhabituel, vérifiez l'info trafic du réseau.
          </Empty>}
      <LiensReseau net={net} />
      <AlertesDonnees net={net} />
    </div>
  )
}

/** Site du réseau, de l'exploitant et agence mobilité : là où le réseau publie ses perturbations. */
export function LiensReseau({ net }: { net: Network }) {
  const L = net.tenant.links
  const official = [L.website && { href: L.website, label: `Site officiel ${net.tenant.territory}` }, L.operator && { href: L.operator, label: "Site de l'exploitant" }]
    .filter((x): x is { href: string; label: string } => !!x)
  return <>
    {official.map(o => <a key={o.href} class="row-btn" href={o.href} target="_blank" rel="noopener"><Icon name="external" size={18} /> {o.label}<span class="sr-only"> (nouvel onglet)</span></a>)}
    {L.phone && <a class="row-btn" href={`tel:${L.phone.replace(/\s/g, '')}`}><Icon name="phone" size={18} /> Agence mobilité · {L.phone}</a>}
  </>
}

/** Horaires publiés par le réseau qui arrivent à leur terme (moins de 60 jours). */
export function AlertesDonnees({ net }: { net: Network }) {
  const expiring = net.feeds.map(f => ({ ...f, days_left: joursRestants(f) })).filter(f => f.days_left != null && f.days_left < 60)
  if (!expiring.length) return null
  return (
    <section>
      <h3 class="section-title">Alertes sur les données</h3>
      {expiring.map(f => (
        <div class="card static alert-card" key={f.id}>
          <Icon name="data" />
          <div><strong>{f.name}</strong><div class="small">Les horaires publiés par le réseau {f.days_left! < 0 ? 's’arrêtaient' : 's’arrêtent'} le {fmtDate(f.end)}{f.days_left! > 1 ? `, dans ${f.days_left} jours` : f.days_left === 1 ? ', demain' : f.days_left === 0 ? ', aujourd’hui' : ''}. Ils seront prolongés dès que le réseau publiera les suivants.</div></div>
        </div>
      ))}
    </section>
  )
}

/** Éditeur d'un lieu enregistré : recherche d'adresse / d'arrêt (et nom libre pour « Autre »). */
function LocationEditor({ net, kind, current, near, onSave, onCancel }: {
  net: Network; kind: LocationKind; current?: SavedLocation; near: { lat: number; lon: number }
  onSave: (l: SavedLocation) => void; onCancel: () => void
}) {
  const [point, setPoint] = useState<{ lat: number; lon: number; label: string } | null>(current ? { lat: current.lat, lon: current.lon, label: current.label } : null)
  const [name, setName] = useState(current?.name ?? (kind === 'other' ? '' : LOCATION_META[kind].name))
  const ok = !!point && name.trim().length > 0
  return (
    <div class="loc-editor">
      {kind === 'other' && <label class="field"><span>Nom du lieu</span><input value={name} placeholder="Ex. : Mamie, club de foot, marché…" onInput={e => setName((e.target as HTMLInputElement).value)} /></label>}
      <PlaceInput net={net} label="Adresse ou arrêt" value={point} placeholder="Rechercher une adresse, un arrêt…" near={near} autoFocusKey={1}
        onPick={p => p && setPoint(p)} />
      <div class="actions">
        <button class="btn primary" disabled={!ok} onClick={() => point && onSave({ id: current?.id ?? `${kind}-${Date.now()}`, kind, name: name.trim(), label: point.label, lat: point.lat, lon: point.lon })}>Enregistrer</button>
        <button class="btn" onClick={onCancel}>Annuler</button>
      </div>
    </div>
  )
}

export function MeView({ net, fav, near, onPlace, onRoute, onSources, onFares, hasFares, saveLocation, removeLocation }: {
  net: Network; fav: Favorites; near: { lat: number; lon: number }; onPlace: (i: number) => void; onRoute: (i: number) => void; onSources: () => void; onFares: () => void; hasFares: boolean
  saveLocation: (l: SavedLocation) => void; removeLocation: (id: string) => void
}) {
  const [editing, setEditing] = useState<{ kind: LocationKind; id?: string } | null>(null)
  const audience = useAudience()
  const slots: LocationKind[] = ['home', 'work', 'school']
  const others = fav.locations.filter(l => l.kind === 'other')
  const row = (kind: LocationKind, l?: SavedLocation) => {
    const isEditing = editing && editing.kind === kind && editing.id === l?.id
    if (isEditing) {
      return <LocationEditor key={`e-${kind}-${l?.id ?? 'new'}`} net={net} kind={kind} current={l} near={near}
        onSave={x => { saveLocation(x); setEditing(null) }} onCancel={() => setEditing(null)} />
    }
    return (
      <div class="loc-row" key={`${kind}-${l?.id ?? 'empty'}`}>
        <span class={`loc-icon${l ? '' : ' empty'}`}><Icon name={LOCATION_META[kind].icon} size={20} /></span>
        <button class="loc-main" onClick={() => setEditing({ kind, id: l?.id })}>
          <strong>{l?.name ?? LOCATION_META[kind].name}</strong>
          <small>{l ? l.label : 'Définir'}</small>
        </button>
        {l && <button class="icon-btn" aria-label={`Retirer ${l.name}`} onClick={() => removeLocation(l.id)}><Icon name="close" size={18} /></button>}
      </div>
    )
  }
  const places = net.places.filter(p => fav.places.includes(p.name))
  const routes = net.routes.filter(r => fav.routes.includes(routeKey(r)))
  const L = net.tenant.links
  return (
    <div class="sheet-body">
      <Header title="Mes trajets" />
      <section aria-labelledby="loc-title">
        <h3 class="section-title" id="loc-title"><Icon name="home" size={16} /> Mes lieux</h3>
        <Liste>
          {slots.map(k => row(k, fav.locations.find(l => l.kind === k)))}
          {others.map(l => row('other', l))}
        </Liste>
        {editing?.kind === 'other' && !editing.id
          ? row('other')
          : <button class="row-btn" onClick={() => setEditing({ kind: 'other' })}><Icon name="plus" size={18} /> Ajouter un autre lieu</button>}
        <p class="small muted">Vos lieux restent sur ce téléphone. Ils apparaissent sur l'accueil avec le prochain trajet, et en raccourci dans l'itinéraire.</p>
      </section>
      <section>
        <h3 class="section-title"><Icon name="star" size={16} filled /> Favoris</h3>
        {!places.length && !routes.length && <p class="muted">Touchez l'étoile d'un arrêt ou d'une ligne pour le retrouver ici. Les favoris restent sur votre téléphone : aucun compte nécessaire.</p>}
        <Liste>{places.map(p => <button key={p.i} class="row-btn" onClick={() => onPlace(p.i)}><Icon name="bus" size={18} /> {p.name}</button>)}</Liste>
        {routes.length > 0 && <Liste class="pills-wrap">{routes.map(r => <button key={r.i} class="pill-btn" onClick={() => onRoute(r.i)}><Pill route={r} /></button>)}</Liste>}
      </section>
      <Notifications lignes={routes.map(r => r.short)} arrets={places.map(p => p.name)} />
      <section>
        <h3 class="section-title">Services {net.tenant.name}</h3>
        <Liste>
        {hasFares && <button class="row-btn" onClick={onFares}><Icon name="ticket" size={18} /> Tarifs et abonnements</button>}
        {L.tickets && <a class="row-btn" href={L.tickets} target="_blank" rel="noopener"><Icon name="ticket" size={18} /> Acheter un titre en ligne <Icon name="external" size={14} /><span class="sr-only"> (nouvel onglet)</span></a>}
        {L.open_payment && <a class="row-btn" href={L.open_payment} target="_blank" rel="noopener"><Icon name="ticket" size={18} /> Payer par carte bancaire à bord (Open Payment) <Icon name="external" size={14} /><span class="sr-only"> (nouvel onglet)</span></a>}
        {L.phone && <a class="row-btn" href={`tel:${L.phone.replace(/\s/g, '')}`}><Icon name="phone" size={18} /> Agence mobilité · {L.phone}</a>}
        {L.agency && <div class="muted small pad">{L.agency}</div>}
        {L.website && <a class="row-btn" href={L.website} target="_blank" rel="noopener"><Icon name="external" size={18} /> Site officiel {net.tenant.territory}<span class="sr-only"> (nouvel onglet)</span></a>}
        {L.operator && <a class="row-btn" href={L.operator} target="_blank" rel="noopener"><Icon name="external" size={18} /> Site de l'exploitant<span class="sr-only"> (nouvel onglet)</span></a>}
        </Liste>
      </section>
      <section>
        <h3 class="section-title">Données</h3>
        <button class="row-btn" onClick={onSources}><Icon name="data" size={18} /> Sources et qualité des données</button>
        <a class="row-btn" href={choisirHref}><Icon name="pin" size={18} /> Changer de commune</a>
      </section>
      <section>
        <h3 class="section-title">À propos</h3>
        <a class="row-btn" href={BRAND.about}><Icon name="data" size={18} /> Mentions légales et confidentialité</a>
        <a class="row-btn" href={`${BRAND.about}#accessibilite`}><Icon name="check" size={18} /> Accessibilité : partiellement conforme</a>
        {audience.gaId && <button class="row-btn" onClick={redemander}><Icon name="data" size={18} /> Cookies et mesure d’audience <span class="muted small">({audience.choix === 'oui' ? 'acceptés' : audience.choix === 'non' ? 'refusés' : 'à choisir'})</span></button>}
        <a class="row-btn" href={`mailto:${BRAND.contact}?subject=${encodeURIComponent(`${BRAND.name} · ${net.tenant.name}`)}`}><Icon name="external" size={18} /> Contacter l'éditeur de {BRAND.name}</a>
      </section>
      <p class="notice">{BRAND.disclaimer(net.tenant.territory)}</p>
    </div>
  )
}

export function SourcesView({ net, onBack }: { net: Network; onBack: () => void }) {
  const rc = net.reconciliation
  return (
    <div class="sheet-body">
      <Header title="Sources et qualité" onBack={onBack} sub={`Données générées le ${new Date(net.generatedAt).toLocaleString('fr-FR')}`} />
      <p class="small">Le pipeline télécharge chaque flux déclaré dans la configuration du territoire, le contrôle, corrige ce qui peut l'être automatiquement, puis rapproche les arrêts communs aux différents flux.</p>
      <div class="stats">
        <div><strong>{net.routes.length}</strong><span>lignes</span></div>
        <div><strong>{net.trips.length}</strong><span>courses</span></div>
        <div><strong>{rc.places}</strong><span>pôles d'arrêt</span></div>
        <div><strong>{rc.cross_feed_merges}</strong><span>arrêts rapprochés entre flux</span></div>
      </div>
      {net.shapesQuality && (
        <section>
          <h3 class="section-title" id="t-traces">Tracés {net.tenant.name} recalés sur la chaussée</h3>
          <p class="small">Chaque tracé est apparié au réseau routier OpenStreetMap (moteur OSRM local, profil bus, voies réservées comprises).
            L'écart indique de combien l'ancien tracé s'éloignait de la route ; un bloc n'est remplacé que si l'appariement est fiable.</p>
          <table class="quality" aria-labelledby="t-traces">
            <thead><tr><th scope="col">Ligne</th><th scope="col">Écart médian</th><th scope="col"><abbr title="95 % des écarts sont plus petits">p95</abbr></th><th scope="col">Max</th><th scope="col">Blocs gardés</th></tr></thead>
            <tbody>
              {Object.entries(net.shapesQuality).sort((a, b) => b[1].p95_m - a[1].p95_m).map(([ri, q]) => (
                <tr key={ri}>
                  <th scope="row"><Pill route={net.routes[+ri]} small /></th>
                  <td>{q.median_m} m</td><td>{q.p95_m} m</td><td>{q.max_m} m</td>
                  <td>{q.kept_original}/{q.blocks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {net.shapes && (
        <p class="small">
          <strong>{net.shapes.snapped_features} tracés recalés sur la voirie.</strong> Les flux TAD et une partie des lignes scolaires et régionales
          ne publient que des lignes droites d'arrêt à arrêt. Le pipeline les fait suivre les routes OpenStreetMap (moteur OSRM) :
          le tracé affiché est une reconstitution et peut différer légèrement du trajet réel.
        </p>
      )}
      {net.stationsSource && (
        <p class="small"><strong>{net.stations.length} gares en correspondance</strong> (à moins de 500 m d'un arrêt desservi) :{' '}
          {net.stations.map(s => s.name).join(', ')}. Source : <a href={net.stationsSource.page} target="_blank" rel="noopener">{net.stationsSource.name}<span class="sr-only"> (nouvel onglet)</span></a> ({net.stationsSource.licence}).</p>
      )}
      {net.trainsSource && (
        <p class="small"><strong>Horaires des trains</strong> en correspondance (TER, TGV, OUIGO, Intercités ; cars TER exclus) :{' '}
          <a href={net.trainsSource.page} target="_blank" rel="noopener">{net.trainsSource.name}<span class="sr-only"> (nouvel onglet)</span></a> ({net.trainsSource.licence}).</p>
      )}
      <Liste>{net.feeds.map(f => ({ ...f, days_left: joursRestants(f) })).map(f => (
        <div class="card static feed" key={f.id}>
          <div class="card-head"><strong>{f.name}</strong><span class={`badge${f.days_left != null && f.days_left < 60 ? ' warn' : ''}`}>{f.days_left != null ? (f.days_left < 0 ? 'expiré' : `${f.days_left} j restants`) : '—'}</span></div>
          <div class="small">Valide du {fmtDate(f.start)} au {fmtDate(f.end)} · {f.licence}</div>
          <div class="small muted">{Object.entries(f.checks).filter(([, v]) => v != null).map(([k, v]) => `${v} ${CHECK_LABELS[k] ?? k.replace(/_/g, ' ')}`).join(' · ')}</div>
          {Object.keys(f.fixes).length > 0 && (
            <ul class="fixes">{Object.entries(f.fixes).map(([k, v]) => <li key={k}>{v} {FIX_LABELS[k] ?? k}</li>)}</ul>
          )}
          <a class="small" href={f.page} target="_blank" rel="noopener">Voir sur {(() => { try { return new URL(f.page).hostname.replace(/^www\./, '') } catch { return 'le site source' } })()} ↗<span class="sr-only"> (nouvel onglet)</span></a>
        </div>
      ))}</Liste>
      <div class="card static">
        <strong>Non disponibles en open data</strong>
        <ul class="small">{(net.tenant.data_gaps ?? []).map(g => <li key={g}>{g}</li>)}</ul>
      </div>
      <p class="small muted">Fond de carte et lieux utiles (mairies, écoles, santé, équipements) © contributeurs OpenStreetMap, ODbL (OpenFreeMap pour le fond) ; services publics, établissements scolaires et de santé, déchèteries et offices de tourisme complétés par Service-Public.fr, l'annuaire de l'éducation, FINESS, l'annuaire des déchèteries de l'ADEME et DATAtourisme, accessibilité des lieux reprise d'acceslibre (Licence Ouverte). Adresses : Base Adresse Nationale. {net.tenant.credits}</p>
    </div>
  )
}

export function FaresView({ net, fares, onBack }: { net: Network; fares: Fares; onBack: () => void }) {
  const section = (cat: 'ticket' | 'abonnement', title: string) => (
    <section>
      <h3 class="section-title">{title}</h3>
      <ul class="fares">
        {fares.fares.filter(f => f.category === cat).sort((a, b) => a.price_eur - b.price_eur).map(f => (
          <li key={f.name}>
            <div class="fare-head"><strong>{f.name.charAt(0) + f.name.slice(1).toLowerCase().replace(/\btad\b/g, 'TAD')}</strong><span class="fare-price">{fmtEur(f.price_eur)}</span></div>
            {f.conditions && <div class="small muted">{f.conditions}</div>}
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <div class="sheet-body">
      <Header title="Tarifs" onBack={onBack} sub={`Réseau ${net.tenant.name} · relevé le ${new Date(fares.retrieved + 'T12:00:00Z').toLocaleDateString('fr-FR')}`} />
      {net.tenant.fares_note && <p class="notice"><Icon name="info" size={16} /> {net.tenant.fares_note}</p>}
      {section('ticket', 'Tickets')}
      {section('abonnement', 'Abonnements')}
      {net.tenant.links.tickets && <a class="btn primary block" href={net.tenant.links.tickets} target="_blank" rel="noopener">Acheter en ligne <Icon name="external" size={14} /><span class="sr-only"> (nouvel onglet)</span></a>}
      <p class="small muted">Source : <a href={fares.source_url} target="_blank" rel="noopener">{fares.source}<span class="sr-only"> (nouvel onglet)</span></a>. {fares.note}</p>
    </div>
  )
}

/** Notifications de la mairie : alertes de la commune et perturbations sur les favoris (src/notif.ts). */
function Notifications({ lignes, arrets }: { lignes: string[]; arrets: string[] }) {
  const etat = etatNotif()
  const [cfg, setCfg] = useState<NotifConfig | null>(null)
  const [alertes, setAlertes] = useState(!!COMMUNE)
  const [perturbations, setPerturbations] = useState(true)
  const [occupe, setOccupe] = useState(false)
  const [statut, setStatut] = useState('')
  useEffect(() => { lireConfig().then(c => { setCfg(c); if (c) { setAlertes(c.alertes); setPerturbations(c.perturbations) } }).catch(() => {}) }, [])
  const cle = `${lignes.join('|')}#${arrets.join('|')}`
  useEffect(() => { if (cfg) suivreFavoris(lignes, arrets).then(() => lireConfig()).then(setCfg).catch(() => {}) }, [cle])
  const agir = async (f: () => Promise<NotifConfig | null | void>, ok: string) => {
    setOccupe(true); setStatut('')
    try { setCfg((await f()) || null); setStatut(ok) } catch (e) { const m = (e as Error).message; setStatut(m.charAt(0).toUpperCase() + m.slice(1) + '.') }
    setOccupe(false)
  }
  const rien = !(alertes && COMMUNE) && !(perturbations && (lignes.length || arrets.length))
  return (
    <section aria-labelledby="notif-title">
      <h3 class="section-title" id="notif-title"><Icon name="alert" size={16} /> Notifications</h3>
      {etat === 'ecran-accueil' && <p class="muted">Sur iPhone, ajoutez d'abord la carte à l'écran d'accueil (bouton Partager, puis « Sur l'écran d'accueil »), puis ouvrez-la depuis son icône.</p>}
      {etat === 'indisponible' && <p class="muted">Ce navigateur ne permet pas les notifications.</p>}
      {etat === 'bloquees' && <p class="muted">Les notifications sont bloquées pour ce site dans les réglages du navigateur.</p>}
      {etat === 'possible' && <>
        <p class="small muted">Recevez une notification quand la mairie publie un message important. Aucun compte : le serveur garde seulement l'adresse technique donnée par votre navigateur, votre commune et vos favoris, jusqu'à ce que vous arrêtiez.</p>
        <div class="notif-choix">
          <label class="check-row"><input type="checkbox" checked={alertes && !!COMMUNE} disabled={!COMMUNE || occupe} onChange={e => setAlertes(e.currentTarget.checked)} />
            <span>Alertes de ma commune<small>{COMMUNE ? 'Coupure, vigilance, consigne de sécurité, perturbation générale' : 'Choisissez d’abord votre commune'}</small></span></label>
          <label class="check-row"><input type="checkbox" checked={perturbations} disabled={occupe} onChange={e => setPerturbations(e.currentTarget.checked)} />
            <span>Perturbations sur mes favoris<small>{lignes.length || arrets.length ? `${lignes.length} ligne${lignes.length > 1 ? 's' : ''}, ${arrets.length} arrêt${arrets.length > 1 ? 's' : ''} suivis` : 'Ajoutez d’abord une ligne ou un arrêt en favori'}</small></span></label>
        </div>
        <div class="notif-actions">
          <button class="btn primary" disabled={occupe || rien} onClick={() => agir(() => abonner({ alertes: alertes && !!COMMUNE, perturbations, lignes, arrets }), cfg ? 'Choix enregistrés.' : 'C’est fait : les notifications sont activées.')}>
            {cfg ? 'Enregistrer mes choix' : 'Me prévenir'}</button>
          {cfg && <button class="btn" disabled={occupe} onClick={() => agir(desabonner, 'Notifications arrêtées : votre abonnement est effacé.')}>Arrêter</button>}
        </div>
      </>}
      <p class="small" role="status">{statut}</p>
    </section>
  )
}
