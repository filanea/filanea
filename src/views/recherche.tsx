// Recherche unique de l'accueil : lieux utiles, agenda, balades, arrêts, lignes et adresses dans un seul champ.
// Chaque résultat ouvre sa fiche (une adresse ouvre l'itinéraire). Les résultats locaux s'affichent à la frappe,
// les adresses (Base Adresse Nationale) arrivent ensuite, toujours en dernier pour ne pas faire sauter la liste.
import type { ComponentChildren } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { distance, type Evenement, type Network, type Parcours, type Pois } from '../net'
import { normalize, searchAddress, searchEvenements, searchLocal, searchParcours, searchPois, type Suggestion } from '../search'
import { Icon, Pill, Liste } from '../ui'
import { compter } from '../mesure'
import { PoiBadge } from '../poiIcons'
import { quand } from './evenements'
import { resume } from './parcours'

interface Item { key: string; label: string; detail: string; visuel: ComponentChildren; select: () => void }
interface Groupe { id: string; titre: string; items: Item[]; score: number }

export function Recherche({ net, pois, evenements, parcours, today, near, q, setQ, onClose, onPlace, onRoute, onPoi, onEvenement, onParcours, onAdresse }: {
  net: Network; pois: Pois | null; evenements: Evenement[]; parcours: Parcours[]; today: string; near: { lat: number; lon: number }
  q: string; setQ: (q: string) => void; onClose: () => void
  onPlace: (i: number) => void; onRoute: (i: number) => void; onPoi: (i: number) => void; onEvenement: (id: string) => void
  onParcours: (id: string) => void; onAdresse: (l: { lat: number; lon: number; name: string }) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])

  // adresses : une requête par frappe, annulée si l'usager continue de taper
  const [adresses, setAdresses] = useState<Suggestion[]>([])
  const [attente, setAttente] = useState(false)
  useEffect(() => {
    setAdresses([])
    setAttente(false)
    if (q.trim().length < 3) return
    const ctrl = new AbortController()
    setAttente(true)
    const t = setTimeout(async () => {
      const a = await searchAddress(q, near, ctrl.signal, net)
      if (a && !ctrl.signal.aborted) { setAdresses(a); setAttente(false) }
    }, 300)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [q])

  // types de lieux les plus fréquents autour de la commune : raccourcis proposés avant la frappe
  const raccourcis = useMemo(() => {
    const n = new Map<string, number>()
    for (const p of pois?.pois ?? []) if (!p.pratique && distance(near.lat, near.lon, p.lat, p.lon) <= 3000) n.set(p.type, (n.get(p.type) ?? 0) + 1)
    return [...n].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t)
  }, [pois, near.lat, near.lon])

  const nq = normalize(q)
  // une seule lettre ou un seul chiffre : seulement les lignes de ce numéro (« 1 », « A »)
  const court = nq.length === 1
  const groupes = useMemo<Groupe[]>(() => {
    if (court) return [{ id: 'lignes', titre: 'Lignes', score: 0, items: net.routes.filter(r => r.kind !== 'train' && normalize(r.short) === nq).map(r => ({
      key: `r${r.i}`, label: `Ligne ${r.short}`, detail: r.long, select: () => onRoute(r.i),
      visuel: <span class="recherche-ico" aria-hidden="true"><Pill route={r} small /></span>,
    })) }].filter(g => g.items.length)
    if (nq.length < 2) return []
    // la requête est un type de lieu (« pharmacie ») : on les montre tous, les plus proches d'abord
    const type = pois?.pois.some(p => normalize(p.type) === nq)
    const lieux = searchPois(pois, q, near, type ? 15 : 6)
    const local = searchLocal(net, q, near, 12)
    const arrets = local.filter(s => s.kind === 'place' || s.kind === 'station').slice(0, 4)
    const lignes = local.filter(s => s.kind === 'route').slice(0, 4)
    const evts = searchEvenements(evenements, q, 4)
    const bals = searchParcours(parcours, q, 3)
    // un groupe passe devant quand l'un de ses noms commence par la requête (« 12 » → la ligne 12, « pisc » → la piscine)
    const debut = (label: string) => (normalize(label).replace(/^(ligne|gare) /, '').startsWith(nq) ? 0 : 1)
    const g: Groupe[] = [
      { id: 'lieux', titre: 'Lieux', items: lieux.map(s => ({
        key: `p${s.id}`, label: s.label, detail: s.detail, select: () => onPoi(s.id!),
        visuel: <PoiBadge cat={s.cat ?? ''} color={s.color} size={26} />,
      })), score: 0 },
      { id: 'agenda', titre: 'Agenda', items: evts.map(e => ({
        key: `e${e.id}`, label: e.titre, detail: `${quand(e, today)} · ${e.lieu}`, select: () => onEvenement(e.id),
        visuel: <span class="evt-date" aria-hidden="true"><b>{new Date(e.debut + 'T12:00:00').getDate()}</b>{new Date(e.debut + 'T12:00:00').toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</span>,
      })), score: 0 },
      { id: 'balades', titre: 'Balades', items: bals.map(p => ({
        key: `b${p.id}`, label: p.nom, detail: resume(p), select: () => onParcours(p.id),
        visuel: <span class="recherche-ico ico-balade" aria-hidden="true"><Icon name="walk" size={18} /></span>,
      })), score: 0 },
      { id: 'arrets', titre: 'Arrêts et gares', items: arrets.map(s => ({
        key: `${s.kind}${s.id}`, label: s.label, detail: s.detail,
        // une gare SNCF ouvre le pôle de correspondance le plus proche, qui en montre les trains
        select: () => (s.kind === 'station' ? onPlace([...net.stations[s.id!].links].sort((a, b) => a[1] - b[1])[0]?.[0] ?? 0) : onPlace(s.id!)),
        visuel: <span class="recherche-ico" aria-hidden="true"><Icon name={s.kind === 'station' || s.rail ? 'train' : 'bus'} size={18} /></span>,
      })), score: 0 },
      { id: 'lignes', titre: 'Lignes', items: lignes.map(s => ({
        key: `r${s.id}`, label: s.label, detail: s.detail, select: () => onRoute(s.id!),
        visuel: <span class="recherche-ico" aria-hidden="true"><Pill route={net.routes[s.id!]} small /></span>,
      })), score: 0 },
    ]
    return g.filter(x => x.items.length).map(x => ({ ...x, score: Math.min(...x.items.map(i => debut(i.label))) }))
      .sort((a, b) => a.score - b.score)
  }, [nq, pois, evenements, parcours, net, today])

  const adr: Groupe | null = adresses.length ? {
    id: 'adresses', titre: 'Adresses', score: 2, items: adresses.map((s, k) => ({
      key: `a${k}`, label: s.label, detail: `${s.detail} · itinéraire`,
      select: () => onAdresse({ lat: s.lat!, lon: s.lon!, name: `${s.label}, ${s.detail}` }),
      visuel: <span class="recherche-ico" aria-hidden="true"><Icon name="map" size={18} /></span>,
    })),
  } : null
  const tous = adr ? [...groupes, adr] : groupes
  const n = tous.reduce((s, g) => s + g.items.length, 0)

  // recherche restée sans résultat 2 s (pas une frappe en cours) : comptée pour le bilan de la mairie, réduite à des mots par le serveur
  const vide = !n && !attente && nq.length >= 3
  useEffect(() => {
    if (!vide) return
    const t = setTimeout(() => compter({ type: 'recherche', cle: q.trim() }), 2000)
    return () => clearTimeout(t)
  }, [vide, q])

  const etat = n ? `${n} résultat${n > 1 ? 's' : ''}${attente ? ', recherche des adresses…' : ''}` : nq.length < 2 ? '' : attente ? 'Recherche…' : 'Aucun résultat'

  return (
    <div class="sheet-body recherche">
      <h2 class="sr-only">Recherche</h2>
      <form class="recherche-barre" role="search" onSubmit={e => { e.preventDefault(); tous[0]?.items[0]?.select() }}>
        <label class="recherche-champ">
          <Icon name="search" size={20} />
          <span class="sr-only">Rechercher dans la commune</span>
          <input ref={input} type="search" value={q} enterkeyhint="search" autocomplete="off" spellcheck={false}
            placeholder="Lieu, arrêt, événement, adresse…" aria-describedby="recherche-etat"
            onInput={e => setQ((e.target as HTMLInputElement).value)}
            onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); q ? setQ('') : onClose() } }} />
        </label>
        <button type="button" class="link recherche-annuler" onClick={onClose}>Annuler</button>
      </form>
      <p id="recherche-etat" class="sr-only" role="status" aria-live="polite">{etat}</p>

      {nq.length < 2 && !groupes.length && (
        <section aria-labelledby="raccourcis-titre">
          <p class="muted small recherche-aide">Lieux utiles, agenda, balades, arrêts, lignes ou adresse : tout se cherche ici.</p>
          {raccourcis.length > 0 && <>
            <h3 class="section-title" id="raccourcis-titre">Près d’ici</h3>
            <Liste class="pills-wrap">
              {raccourcis.map(t => <button key={t} class="chip" onClick={() => { setQ(t); input.current?.focus() }}>{t}</button>)}
            </Liste>
          </>}
        </section>
      )}

      {tous.map(g => (
        <section key={g.id} aria-labelledby={`rg-${g.id}`}>
          <h3 class="section-title" id={`rg-${g.id}`}>{g.titre}</h3>
          <Liste>{g.items.map(i => (
            <button key={i.key} class="row-btn recherche-item" onClick={i.select}>
              {i.visuel}
              <span class="loc-body"><strong>{i.label}</strong><span class="muted small">{i.detail}</span></span>
            </button>
          ))}</Liste>
        </section>
      ))}

      {nq.length >= 2 && !n && !attente && (
        <p class="muted recherche-vide">Rien trouvé pour « {q.trim()} » dans la commune. Essayez un autre mot, le nom d’une rue ou d’un arrêt.</p>
      )}
      {nq.length >= 2 && attente && <p class="muted small" aria-hidden="true">Recherche des adresses…</p>}
    </div>
  )
}
