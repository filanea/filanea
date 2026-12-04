// Territoire affiché : choisi par l'adresse (?reseau=paysdegex). Sans paramètre, la page d'accueil
// propose les territoires disponibles (public/data/tenants.json, tenu à jour par le pipeline).
// Chaque territoire a son dossier de données (public/data/<id>/) et ses propres favoris.

export interface TenantEntry { id: string; name: string; territory: string; tagline: string; lines: number; stops: number; updated: string }

const param = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('reseau')
/** Identifiant du territoire choisi, ou null (page d'accueil). */
export const TENANT: string | null = param && /^[a-z0-9-]+$/.test(param) ? param : null

const base = import.meta.env.BASE_URL

/** Adresse d'un fichier de données du territoire courant. */
export const dataUrl = (file: string) => `${base}data/${TENANT}/${file}`

/** Contenus publiés par les mairies (espace mairie) : contenus/<territoire>/messages.json, lieux.json. */
export const contenusUrl = (file: string) => `${base}contenus/${TENANT}/${file}`

export async function loadTenants(): Promise<TenantEntry[]> {
  const res = await fetch(`${base}data/tenants.json`, { cache: 'no-cache' })
  if (!res.ok) throw new Error(`Liste des territoires indisponible (${res.status})`)
  return res.json()
}

export const tenantHref = (id: string) => `?reseau=${id}`

/**
 * Clé de stockage local propre au territoire (favoris, lieux…). CoqueliGO garde ses anciennes
 * clés pour ne pas perdre les favoris enregistrés avant l'arrivée des autres territoires.
 */
export const storageKey = (key: string) => (TENANT === 'coqueligo' ? `maillage:${key}` : `maillage:${TENANT}:${key}`)

// ------------------------------------------------------------------ commune choisie
// À l'ouverture, l'habitant choisit sa commune (data/communes.json, construit par pipeline/build_communes.py).
// Le choix reste sur l'appareil : les ouvertures suivantes vont directement à sa commune (?reseau=…&commune=<INSEE>).

/** Commune proposée à l'ouverture. */
export interface Commune { code: string; nom: string; cp: string[]; territoire: string; lat: number; lon: number; population: number }

const CHOIX_KEY = 'filanea:commune'
const codeValide = (c: unknown): c is string => typeof c === 'string' && /^\d[\dAB]\d{3}$/.test(c)

/** Commune mémorisée sur l'appareil, ou null. */
export function communeMemorisee(): { territoire: string; code: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(CHOIX_KEY) || 'null')
    return v && /^[a-z0-9-]+$/.test(v.territoire) && codeValide(v.code) ? { territoire: v.territoire, code: v.code } : null
  } catch { return null }
}
export function memoriserCommune(c: Commune) {
  try { localStorage.setItem(CHOIX_KEY, JSON.stringify({ territoire: c.territoire, code: c.code })) } catch { /* stockage indisponible */ }
}

const communeParam = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('commune')
/** Code INSEE de la commune affichée : celui de l'adresse, sinon celui mémorisé pour ce territoire. */
export const COMMUNE: string | null = codeValide(communeParam) ? communeParam
  : (TENANT && communeMemorisee()?.territoire === TENANT ? communeMemorisee()!.code : null)

/** « ?choisir » : la page de choix s'affiche même si une commune est mémorisée (« Changer de commune »). */
export const CHOISIR = typeof location !== 'undefined' && new URLSearchParams(location.search).has('choisir')
export const choisirHref = './?choisir'
export const communeHref = (c: { territoire: string; code: string }) => `?reseau=${c.territoire}&commune=${c.code}`

/** Liste des communes ; vide si le fichier n'est pas encore publié (la page propose alors les territoires). */
export async function loadCommunes(): Promise<Commune[]> {
  try {
    const res = await fetch(`${base}data/communes.json`, { cache: 'no-cache' })
    if (!res.ok) return []
    const doc = await res.json()
    return (doc.communes as [string, string, string[], string, number, number, number][])
      .map(([code, nom, cp, territoire, lat, lon, population]) => ({ code, nom, cp, territoire, lat, lon, population }))
  } catch { return [] }
}
