// Page d'accueil : choix de la commune. Le choix reste sur l'appareil ; les ouvertures suivantes y vont directement.
import { BRAND } from '../brand'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { Icon } from '../ui'
import { distance } from '../net'
import { normalize } from '../search'
import { loadCommunes, loadTenants, memoriserCommune, communeHref, type Commune, type TenantEntry } from '../tenant'
import { TenantList } from './tenants'

const MAX = 8

export function CommunePicker() {
  const [communes, setCommunes] = useState<Commune[] | null>(null)
  const [tenants, setTenants] = useState<TenantEntry[]>([])
  const [q, setQ] = useState('')
  const [proche, setProche] = useState<{ etat: 'attente' | 'trouvee' | 'loin' | 'refus'; commune?: Commune } | null>(null)
  useEffect(() => { loadCommunes().then(setCommunes); loadTenants().then(setTenants).catch(() => setTenants([])) }, [])
  const reseau = (id: string) => tenants.find(t => t.id === id)?.name ?? id

  const resultats = useMemo(() => {
    const n = normalize(q)
    if (!communes || !n) return []
    const chiffres = /^\d+$/.test(n)
    return communes
      .map(c => ({ c, rang: chiffres ? (c.cp.some(cp => cp.startsWith(n)) ? 0 : 9) : normalize(c.nom).startsWith(n) ? 0 : normalize(c.nom).includes(n) ? 1 : 9 }))
      .filter(x => x.rang < 9)
      .sort((a, b) => a.rang - b.rang || b.c.population - a.c.population)
      .slice(0, MAX)
      .map(x => x.c)
  }, [q, communes])

  const localiser = () => {
    if (!communes?.length || !('geolocation' in navigator)) { setProche({ etat: 'refus' }); return }
    setProche({ etat: 'attente' })
    navigator.geolocation.getCurrentPosition(g => {
      const { latitude: la, longitude: lo } = g.coords
      const c = communes.reduce((a, b) => (distance(la, lo, b.lat, b.lon) < distance(la, lo, a.lat, a.lon) ? b : a))
      setProche(distance(la, lo, c.lat, c.lon) < 8000 ? { etat: 'trouvee', commune: c } : { etat: 'loin' })
    }, () => setProche({ etat: 'refus' }), { timeout: 8000, maximumAge: 300000 })
  }

  // « OK » du clavier ou Entrée : ouvre la première commune proposée
  const ouvrirPremiere = (e: Event) => {
    e.preventDefault()
    const c = resultats[0]
    if (c) { memoriserCommune(c); location.href = communeHref(c) }
  }

  const lien = (c: Commune) => (
    <a class="commune-choix" href={communeHref(c)} onClick={() => memoriserCommune(c)}>
      <span class="commune-nom">{c.nom}</span>
      <span class="commune-meta">{c.cp.slice(0, 2).join(', ')} · {reseau(c.territoire)}</span>
      <Icon name="back" size={18} />
    </a>
  )

  return (
    <main class="picker">
      <header class="picker-head">
        <span class="brand"><span class="brand-mark" aria-hidden="true" /><strong>{BRAND.name}</strong></span>
        <h1>Les lieux, l'agenda et les transports de <em>votre commune</em></h1>
        <p>Choisissez votre commune : la carte s'ouvrira ensuite directement sur elle. Ce choix reste sur votre appareil.</p>
      </header>
      {communes === null && <div class="spinner" role="img" aria-label="Chargement" />}
      {communes && communes.length > 0 && (
        <section class="commune-recherche" aria-labelledby="titre-commune">
          <h2 class="section-title" id="titre-commune">Votre commune</h2>
          <form role="search" onSubmit={ouvrirPremiere}><label class="commune-champ">
            <span class="sr-only">Nom ou code postal de votre commune</span>
            <Icon name="search" size={20} />
            <input type="search" value={q} placeholder="Nom ou code postal" autocomplete="off" enterkeyhint="go"
              onInput={e => setQ((e.target as HTMLInputElement).value)} />
          </label></form>
          <p class="sr-only" role="status">{q ? (resultats.length ? `${resultats.length} commune${resultats.length > 1 ? 's' : ''} trouvée${resultats.length > 1 ? 's' : ''}` : 'Aucune commune trouvée') : ''}</p>
          {resultats.length > 0 && <ul class="commune-liste">{resultats.map(c => <li key={c.code}>{lien(c)}</li>)}</ul>}
          {q && !resultats.length && <p class="muted">Aucune commune desservie de ce nom. Filanea arrive commune après commune : <a href={`mailto:${BRAND.contact}?subject=${encodeURIComponent(`${BRAND.name} dans ma commune`)}`}>proposez la vôtre</a>.</p>}
          <button class="row-btn commune-localiser" onClick={localiser} disabled={proche?.etat === 'attente'}>
            <Icon name="locate" size={18} /> {proche?.etat === 'attente' ? 'Recherche de votre position…' : 'Trouver ma commune autour de moi'}
          </button>
          <div role="status">
            {proche?.etat === 'trouvee' && proche.commune && <><p class="small muted">Vous êtes près de :</p><ul class="commune-liste">{<li>{lien(proche.commune)}</li>}</ul></>}
            {proche?.etat === 'loin' && <p class="muted small">Aucune commune desservie par Filanea près de vous pour l'instant.</p>}
            {proche?.etat === 'refus' && <p class="muted small">Position indisponible : cherchez votre commune par son nom.</p>}
          </div>
        </section>
      )}
      <section aria-labelledby="titre-territoires">
        <h2 class="section-title" id="titre-territoires">{communes?.length ? 'Ou parcourez toute une agglomération' : 'Choisissez votre agglomération'}</h2>
        <TenantList />
      </section>
      <p class="small muted">Service indépendant, construit à partir des données ouvertes des réseaux et des annuaires publics. <a href={BRAND.about}>Mentions légales et confidentialité</a> · <a href={`${BRAND.about}#accessibilite`}>Accessibilité : partiellement conforme</a></p>
    </main>
  )
}
