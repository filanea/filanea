// Parcours à pied et à vélo des mairies et balades des sources publiques : liste, fiche, arrêts proches et prochains départs.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { addDays, distance, fmtHM, lieuPrecis, parAuteur, type Evenement, type Network, type Parcours, type Poi, type Pois } from '../net'
import { EvtRow } from './evenements'
import { PoiBadge } from '../poiIcons'
import { DistanceVous, Header, Icon, Liste } from '../ui'
import { contenusUrl } from '../tenant'
import { PlaceCard } from './explore'

const USAGE = { pied: 'À pied', velo: 'À vélo', mixte: 'À pied et à vélo' }
export const km = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`)
/** Temps indicatif : 4 km/h à pied, 14 km/h à vélo, sans le dénivelé. */
const minutes = (m: number, kmh: number) => Math.max(1, Math.round(m / 1000 / kmh * 60))
const hmin = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`)
export const temps = (p: Parcours) => [p.usage !== 'velo' && `${hmin(minutes(p.metres, 4))} à pied`, p.usage !== 'pied' && `${hmin(minutes(p.metres, 14))} à vélo`].filter(Boolean).join(' · ')
/** Résumé d'une balade dans les listes : distance et temps, ou « point de départ » quand le tracé n'est pas connu. */
export const resume = (p: Parcours) => (p.trace === false ? `${USAGE[p.usage]} · point de départ` : `${USAGE[p.usage]} · ${km(p.metres)} · ${temps(p)}`)
/** Qui propose la balade, pour l'en-tête de sa fiche. */
const auteur = (p: Parcours) => (!p.source || p.avant ? (p.commune_nom ? ` · ${p.avant ? 'conseillé' : 'proposé'} par ${p.agglo ? p.commune_nom : `la mairie (${p.commune_nom})`}` : '') : p.source === 'OpenStreetMap' ? ' · itinéraire balisé' : ' · office de tourisme')

export function ParcoursList({ parcours, onOpen, titre = true }: { parcours: Parcours[]; onOpen: (id: string) => void; titre?: boolean }) {
  if (!parcours.length) return null
  const lignes = parcours.map(p => (
    <button key={p.id} class="row-btn parcours-row" onClick={() => onOpen(p.id)}>
      {p.photos?.length ? <img class="parcours-vignette" src={photoUrl(p.photos[0].photo)} alt="" loading="lazy" /> : <span class={`parcours-trait ${p.usage}`} aria-hidden="true" />}
      <span class="loc-body"><strong>{p.nom}</strong><span class="muted small">{resume(p)}</span></span>
    </button>
  ))
  if (!titre) return <>{lignes}</>
  return (
    <section aria-labelledby="parcours-title">
      <h3 class="section-title" id="parcours-title">Parcours à pied et à vélo</h3>
      {lignes}
    </section>
  )
}

const photoUrl = (nom: string) => contenusUrl(`photos/${nom}`)

/** Miniature du tracé (piste B) : la forme de la balade, son départ marqué d'un point. */
function TraceMini({ coords, usage }: { coords: [number, number][]; usage: Parcours['usage'] }) {
  const W = 96, H = 72, m = 8
  const lons = coords.map(c => c[0]), lats = coords.map(c => c[1])
  const x0 = Math.min(...lons), x1 = Math.max(...lons), y0 = Math.min(...lats), y1 = Math.max(...lats)
  const kx = Math.cos(((y0 + y1) / 2) * Math.PI / 180)
  const e = Math.max((x1 - x0) * kx, y1 - y0) || 1e-6, k = Math.min(W - 2 * m, H - 2 * m) / e
  const ox = (W - (x1 - x0) * kx * k) / 2, oy = (H - (y1 - y0) * k) / 2
  const pas = Math.max(1, Math.floor(coords.length / 120))
  const pts = coords.filter((_, i) => i % pas === 0 || i === coords.length - 1).map(([lon, lat]) => [ox + (lon - x0) * kx * k, oy + (y1 - lat) * k])
  return (
    <svg class={`trace-mini ${usage}`} width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <polyline points={pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} />
      <circle cx={pts[0][0]} cy={pts[0][1]} r="4" />
    </svg>
  )
}

/** Balades en cartes (piste B) : miniature du tracé, distance et temps indicatif, arrêt de bus près du départ. */
export function BaladesCartes({ net, parcours, onOpen }: { net: Network; parcours: Parcours[]; onOpen: (id: string) => void }) {
  return (
    <ul class="balades-cartes">
      {parcours.map(p => {
        const [lon, lat] = p.coords[0] ?? [0, 0]
        const arret = net.places.map(pl => ({ pl, d: distance(lat, lon, pl.lat, pl.lon) })).filter(x => x.d <= 400).sort((a, b) => a.d - b.d)[0]
        const lignes = arret ? [...new Set(arret.pl.routes.filter(r => net.routes[r].kind !== 'train').map(r => net.routes[r].short))].slice(0, 3) : []
        return (
          <li key={p.id}>
            <button class="balade-carte" onClick={() => onOpen(p.id)}>
              {p.photos?.length ? <img class="balade-vignette" src={photoUrl(p.photos[0].photo)} alt="" loading="lazy" />
                : p.trace !== false && p.coords.length > 1 ? <TraceMini coords={p.coords} usage={p.usage} />
                : <span class="balade-vignette vide" aria-hidden="true"><Icon name="walk" size={28} /></span>}
              <span class="balade-txt">
                <strong>{p.nom}</strong>
                <span class="balade-resume">{resume(p)}{p.montee ? ` · montée ${p.montee} m` : ''}</span>
                {arret && <span class="balade-arret"><Icon name="bus" size={16} /> Départ {arret.d < 60 ? 'à' : 'près de'} l’arrêt {arret.pl.name}{lignes.length ? ` · ligne${lignes.length > 1 ? 's' : ''} ${lignes.join(', ')}` : ''}</span>}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Photos d'un parcours : bande à faire défiler (la suivante dépasse), agrandies dans une fenêtre au toucher. */
function Galerie({ p }: { p: Parcours }) {
  const photos = p.photos!
  const [k, setK] = useState<number | null>(null)
  const dlg = useRef<HTMLDialogElement>(null)
  const retour = useRef<HTMLElement | null>(null)
  const alt = (i: number) => photos[i].legende || `Photo ${i + 1} sur ${photos.length} : ${p.nom}`
  useEffect(() => {
    const d = dlg.current
    if (!d) return
    if (k != null && !d.open) d.showModal()
    if (k == null && d.open) d.close()
  }, [k])
  useEffect(() => {
    const d = dlg.current
    if (!d) return
    const fin = () => { setK(null); retour.current?.focus() }
    d.addEventListener('close', fin)
    return () => d.removeEventListener('close', fin)
  }, [])
  const aller = (pas: number) => setK(i => (i == null ? i : (i + pas + photos.length) % photos.length))
  return (
    <section class="galerie" aria-label={`Photos de la balade (${photos.length})`}>
      <ul class={`galerie-bande${photos.length === 1 ? ' seule' : ''}`}>
        {photos.map((x, i) => (
          <li key={x.photo}>
            <button type="button" class="galerie-vignette" onClick={e => { retour.current = e.currentTarget; setK(i) }}>
              <img src={photoUrl(x.photo)} alt={alt(i)} loading={i ? 'lazy' : undefined} />
              <span class="sr-only"> (agrandir)</span>
              {photos.length > 1 && <span class="galerie-compte" aria-hidden="true">{i + 1}/{photos.length}</span>}
            </button>
          </li>
        ))}
      </ul>
      {p.photo_credit && <p class="galerie-credit">Photos : {p.photo_credit}</p>}
      <dialog ref={dlg} class="galerie-dialog" aria-label={`Photos : ${p.nom}`}
        onClick={e => { if (e.target === dlg.current) dlg.current!.close() }}
        onKeyDown={e => { if (e.key === 'ArrowRight') aller(1); else if (e.key === 'ArrowLeft') aller(-1) }}>
        {k != null && <>
          <figure role="figure" aria-label={alt(k)}>
            <img src={photoUrl(photos[k].photo)} alt={alt(k)} />
            <figcaption>{photos[k].legende && <span>{photos[k].legende}</span>}<span class="galerie-pos">{photos.length > 1 ? `${k + 1} / ${photos.length}` : ''}{p.photo_credit ? ` · Photo : ${p.photo_credit}` : ''}</span></figcaption>
          </figure>
          <button type="button" class="galerie-fermer" onClick={() => dlg.current!.close()} aria-label="Fermer"><Icon name="close" size={22} /></button>
          {photos.length > 1 && <>
            <button type="button" class="galerie-nav prec" onClick={() => aller(-1)} aria-label="Photo précédente"><Icon name="back" size={24} /></button>
            <button type="button" class="galerie-nav suiv" onClick={() => aller(1)} aria-label="Photo suivante"><Icon name="back" size={24} /></button>
          </>}
        </>}
      </dialog>
    </section>
  )
}

/** Distance au tracé et avancement le long du tracé. */
export function auTrace(p: Parcours, at0: { lat: number; lon: number }) {
  let d = Infinity, at = 0
  p.coords.forEach(([lon, lat], k) => {
    const [x, y] = p.coords[Math.max(0, k - 1)]
    const n = Math.max(1, Math.ceil(distance(y, x, lat, lon) / 25))
    for (let i = 0; i <= n; i++) { const q = distance(at0.lat, at0.lon, y + (lat - y) * i / n, x + (lon - x) * i / n); if (q < d) { d = q; at = k + i / n } }
  })
  return { d, at }
}

/** Durée indicative en secondes : 4 km/h à pied (plus 10 min par 100 m de montée), 14 km/h à vélo. */
function duree(p: Parcours) {
  const pied = p.metres / 1000 / 4 * 3600 + (p.montee ?? 0) * 6
  const velo = p.metres / 1000 / 14 * 3600 + (p.montee ?? 0) * 3
  return p.usage === 'velo' ? velo : pied
}
const hm = (sec: number) => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}` }

/** Distance parcourue (m) à chaque sommet du tracé. */
function cumuls(p: Parcours) {
  const c = [0]
  for (let k = 1; k < p.coords.length; k++) c.push(c[k - 1] + distance(p.coords[k - 1][1], p.coords[k - 1][0], p.coords[k][1], p.coords[k][0]))
  return c
}
const aMetres = (c: number[], at: number) => { const k = Math.floor(at); return k >= c.length - 1 ? c[c.length - 1] : c[k] + (c[k + 1] - c[k]) * (at - k) }

/** Crédit d'une balade reprise d'une source publique (rien pour celles des mairies, qui ont leur propre mention). */
function credit(p: Parcours) {
  if (!p.source) return null
  const osm = <>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">contributeurs OpenStreetMap<span class="sr-only"> (nouvel onglet)</span></a>, licence ODbL</>
  const alt = p.profil ? ' · altitudes IGN' : ''
  if (p.source === 'OpenStreetMap') return <>Itinéraire balisé repris d’OpenStreetMap · {osm}{alt}.</>
  return <>Balade proposée par {p.source}, via DATAtourisme{p.trace === false ? '.' : <> · tracé {osm}{alt}.</>}</>
}

/** Profil d'altitude : aire sous la courbe, altitudes mini et maxi, distance. */
function Profil({ p }: { p: Parcours }) {
  const pts = p.profil!
  const W = 320, H = 96, bas = 18
  const zs = pts.map(x => x[1]), zmin = Math.min(...zs), zmax = Math.max(...zs), dmax = pts[pts.length - 1][0] || 1
  const ecart = Math.max(zmax - zmin, 30) // un terrain plat reste plat à l'écran
  const x = (d: number) => (d / dmax) * W
  const y = (z: number) => (H - bas) - ((z - zmin) / ecart) * (H - bas - 8)
  const ligne = pts.map(([d, z], k) => `${k ? 'L' : 'M'}${x(d).toFixed(1)},${y(z).toFixed(1)}`).join('')
  const label = `Profil d’altitude : de ${Math.round(zmin)} à ${Math.round(zmax)} m, ${p.montee ?? 0} m de montée et ${p.descente ?? 0} m de descente sur ${km(p.metres)}.`
  return (
    <figure class="profil">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="none">
        <path d={`${ligne}L${W},${H - bas}L0,${H - bas}Z`} class="profil-aire" />
        <path d={ligne} class="profil-ligne" vector-effect="non-scaling-stroke" />
      </svg>
      <figcaption aria-hidden="true">
        <span>{Math.round(zmin)} m – {Math.round(zmax)} m</span>
        <span>{km(p.metres)}</span>
      </figcaption>
    </figure>
  )
}

export function ParcoursView({ net, p, pois, onPoi, now, pos, onBack, onPlace, evenements, onEvenement, onGo, onFrom }: {
  net: Network; p: Parcours; pois: Pois | null; onPoi: (x: Poi) => void; now: { date: string; sec: number }; pos: { lat: number; lon: number; simulated: boolean }; onBack: () => void; onPlace: (i: number) => void
  evenements: Evenement[]; onEvenement: (id: string) => void
  /** itinéraire vers un point / depuis un point */
  onGo: (l: { lat: number; lon: number; name: string }) => void; onFrom: (l: { lat: number; lon: number; name: string }) => void
}) {
  const c = useMemo(() => cumuls(p), [p])
  const sansTrace = p.trace === false
  const [lon0, lat0] = p.coords[0], [lon1, lat1] = p.coords[p.coords.length - 1]
  const retourAuDepart = p.forme !== 'simple'
  /** Arrêts à moins de 250 m du tracé, les extrémités d'abord. */
  const stops = useMemo(() => net.places.map(pl => {
    const { d, at } = auTrace(p, pl)
    return { i: pl.i, d, at, e: Math.min(distance(pl.lat, pl.lon, lat0, lon0), distance(pl.lat, pl.lon, lat1, lon1)) }
  }).filter(s => s.d <= (sansTrace ? 600 : 250)).sort((s, t) => s.e - t.e).slice(0, 4).sort((s, t) => s.at - t.at), [net, p])
  const lieux = useMemo(() => (pois?.pois ?? []).filter(x => !x.pratique).map(x => ({ x, ...auTrace(p, x) })).filter(l => l.d <= 90).sort((a, b) => a.at - b.at), [pois, p])
  // à voir : loisirs, culture, sport ; le reste (commerces, services, santé…) est seulement utile, et limité
  const aVoir = lieux.filter(l => l.x.cat === 'loisirs').slice(0, 10)
  const utiles = lieux.filter(l => l.x.cat !== 'loisirs' && l.x.cat !== 'dechets').slice(0, 5)
  const evts = useMemo(() => evenements.filter(lieuPrecis).map(e => ({ e, ...auTrace(p, e) })).filter(x => x.d <= 150).slice(0, 4), [evenements, p])
  // pour rentrer : l'arrêt le plus proche de l'arrivée, et ses départs après l'heure d'arrivée estimée
  const fin = useMemo(() => net.places.map(pl => ({ i: pl.i, d: distance(pl.lat, pl.lon, lat1, lon1) })).filter(s => s.d <= 600).sort((a, b) => a.d - b.d)[0], [net, p])
  const dureeSec = duree(p)
  const arrivee = now.sec + dureeSec
  const apres = arrivee >= 86400 ? { date: addDays(now.date, 1), sec: arrivee - 86400 } : { date: now.date, sec: arrivee }
  const nomDepart = `Départ : ${p.nom}`, nomArrivee = `Arrivée : ${p.nom}`
  return (
    <div class="sheet-body">
      <Header title={p.nom} onBack={onBack} icon="walk" sub={<>{USAGE[p.usage]}{p.forme !== 'simple' ? ` · ${p.forme}` : ''}{auteur(p)}</>} />
      {p.photos && p.photos.length > 0 && <Galerie p={p} />}
      <DistanceVous pos={pos} lon={p.coords[0][0]} lat={p.coords[0][1]} depart />
      {sansTrace ? <p class="notice"><Icon name="info" size={16} /> Le tracé de cette balade n’est pas publié : seul son point de départ est connu{p.lien ? ', le détail est sur le site de l’office de tourisme' : ''}.</p> : <>
      <dl class="parcours-chiffres">
        <div><dt>Distance</dt><dd>{km(p.metres)}</dd></div>
        <div><dt>Durée</dt><dd>{hm(dureeSec)}</dd></div>
        {p.montee != null && <div><dt>Montée</dt><dd>{p.montee} m</dd></div>}
        {p.descente != null && <div><dt>Descente</dt><dd>{p.descente} m</dd></div>}
      </dl>
      {p.profil && p.profil.length > 2 && <Profil p={p} />}
      </>}
      {p.texte && <p>{p.texte}</p>}
      {p.lien && <p><a href={p.lien} target="_blank" rel="noopener">{p.source && p.source !== 'OpenStreetMap' ? 'En savoir plus sur le site de l’office de tourisme' : 'En savoir plus'}<span class="sr-only"> (nouvel onglet)</span></a></p>}

      <section aria-labelledby="parcours-aller">
        <h3 class="section-title" id="parcours-aller"><Icon name="route" size={16} /> {sansTrace ? 'Y aller' : 'Y aller et rentrer'}</h3>
        <div class="lieu-actions">
          <button class="btn primary" onClick={() => onGo({ lat: lat0, lon: lon0, name: nomDepart })}><Icon name="route" size={18} /> Aller au départ</button>
          {!retourAuDepart && !sansTrace && <button class="btn" onClick={() => onFrom({ lat: lat1, lon: lon1, name: nomArrivee })}><Icon name="home" size={18} /> Rentrer depuis l’arrivée</button>}
        </div>
        {!sansTrace && <p class="muted small">{retourAuDepart ? 'Le parcours revient à son point de départ.' : 'Le parcours ne revient pas à son départ : l’arrivée est ailleurs.'}</p>}
        {fin && !sansTrace && (
          <>
            <p class="small">En partant maintenant, arrivée vers <strong>{fmtHM(apres.sec)}</strong>{apres.date !== now.date ? ' (demain)' : ''}. Départs {retourAuDepart ? 'près du point de départ' : 'près de l’arrivée'} après cette heure :</p>
            <PlaceCard net={net} place={fin.i} now={apres} dist={fin.d} onOpen={onPlace} autreJour />
          </>
        )}
      </section>

      {evts.length > 0 && !sansTrace && <section aria-labelledby="parcours-evts">
        <h3 class="section-title" id="parcours-evts"><Icon name="calendar" size={16} /> Prochainement sur le chemin</h3>
        <Liste>{evts.map(({ e }) => <EvtRow key={e.id} e={e} today={now.date} onOpen={onEvenement} />)}</Liste>
      </section>}
      {!sansTrace && ([['parcours-voir', 'À voir en chemin', aVoir], ['parcours-utile', 'Utile en chemin', utiles]] as const).map(([id, titre, liste]) => liste.length > 0 && (
        <section key={id} aria-labelledby={id}>
          <h3 class="section-title" id={id}><Icon name="pin" size={16} /> {titre}</h3>
          <Liste>{liste.map(({ x, at }) => <button key={x.i} class="row-btn parcours-row" onClick={() => onPoi(x)}><PoiBadge cat={x.cat} color={pois!.categories.find(k => k.id === x.cat)?.color} size={26} /><span class="loc-body"><strong>{x.name}</strong><span class="muted small">{x.type} · au {km(aMetres(c, at))}</span></span></button>)}</Liste>
        </section>
      ))}
      <section aria-labelledby="parcours-arrets">
        <h3 class="section-title" id="parcours-arrets"><Icon name="bus" size={16} /> {sansTrace ? 'Arrêts près du départ' : 'Arrêts sur le parcours'}</h3>
        {stops.length ? <Liste>{stops.map(s => <PlaceCard key={s.i} net={net} place={s.i} now={now} dist={s.d} onOpen={onPlace} />)}</Liste> : <p class="muted">Aucun arrêt à moins de {sansTrace ? '600' : '250'} m : « Aller au départ » propose aussi la marche.</p>}
      </section>
      {!sansTrace && <p class="notice"><Icon name="info" size={16} /> Durée indicative : {p.usage === 'velo' ? '14 km/h' : '4 km/h'}{p.montee != null ? ', plus le temps de montée' : ', sans le dénivelé'}. {p.verifie_le ? `Parcours vérifié sur le terrain le ${new Date(p.verifie_le + 'T12:00:00').toLocaleDateString('fr-FR')}. ` : ''}Restez prudent et respectez le code de la route.</p>}
      <p class="muted small">{credit(p)}</p>
      {!p.source && <p class="muted small">Parcours proposé par {parAuteur(p.commune_nom, p.agglo)}, tracé sur les chemins d’OpenStreetMap · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">contributeurs OpenStreetMap<span class="sr-only"> (nouvel onglet)</span></a>, licence ODbL{p.profil ? ' · altitudes IGN' : ''}.</p>}
    </div>
  )
}
