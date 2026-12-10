// Couleur de la commune (espace mairie, rubrique « Identité ») employée comme couleur principale de l'application :
// fond des boutons sous un texte blanc, et texte des liens sur fond blanc. Une couleur trop claire est assombrie, sans
// changer de teinte, jusqu'à un contraste de 4,5:1 avec le blanc (RGAA, critère 3.2).

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const rvb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const hexa = (r: number[]) => `#${r.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`

/** Luminance relative (WCAG). */
export const luminance = (hex: string) => { const [r, g, b] = rvb(hex).map(v => lin(v / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
/** Contraste avec le blanc. */
export const contrasteBlanc = (hex: string) => 1.05 / (luminance(hex) + 0.05)

export const couleurValide = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

/** La couleur, ou sa version assombrie qui reste lisible avec du blanc : contraste ≥ 4,5:1 pour du texte,
 *  ≥ 3:1 pour un pictogramme (RGAA, critère 3.3). */
export function couleurLisible(hex: string, seuil = 4.5): string {
  if (!couleurValide(hex)) return hex
  const base = rvb(hex)
  for (let k = 1; k > 0; k -= 0.02) {
    const c = hexa(base.map(v => v * k))
    if (contrasteBlanc(c) >= seuil) return c
  }
  return '#000000'
}

// ------------------------------------------------------------------ carte proposée par la commune (rubrique « Identité »)

export type Fond = 'plan' | 'ign' | 'satellite' | 'velo'
export type Ambiance = 'sobre' | 'nature' | 'commune'
export type Couche = 'urbain' | 'tad' | 'scolaire' | 'region' | 'gares' | 'lieux' | 'parcours' | 'evenements'
export interface CarteCommune { fond: Fond; ambiance: Ambiance; couches: Couche[] }

/** Préréglages proposés à la mairie ; chaque habitant peut ensuite changer fond et couches sur son appareil. */
export const PREREGLAGES: { id: string; nom: string; texte: string; carte: CarteCommune }[] = [
  { id: 'decouverte', nom: 'Découverte', texte: 'Lieux, agenda et balades sur un plan aux tons naturels, avec le réseau urbain.', carte: { fond: 'plan', ambiance: 'nature', couches: ['urbain', 'lieux', 'parcours', 'evenements'] } },
  { id: 'mobilite', nom: 'Mobilité', texte: 'Le réseau d’abord : bus, transport à la demande et gares, sur un plan sobre.', carte: { fond: 'plan', ambiance: 'sobre', couches: ['urbain', 'tad', 'gares', 'evenements'] } },
  { id: 'balades', nom: 'Balades et vélo', texte: 'Pistes cyclables et balades en avant, avec les lieux à voir.', carte: { fond: 'velo', ambiance: 'nature', couches: ['urbain', 'lieux', 'parcours'] } },
  { id: 'ciel', nom: 'Vue du ciel', texte: 'Photos aériennes de l’IGN, avec l’agenda et les lieux.', carte: { fond: 'satellite', ambiance: 'sobre', couches: ['urbain', 'lieux', 'evenements'] } },
]

const melange = (hex: string, blanc: number) => hexa(rvb(hex).map(v => v + (255 - v) * blanc))

/** Couleurs du plan (style « positron » d'OpenFreeMap) selon l'ambiance ; « sobre » garde celles du style. */
export function peintureAmbiance(a: Ambiance, couleur?: string): [string, string, string][] {
  if (a === 'nature') return [
    ['background', 'background-color', '#f4f2ea'], ['park', 'fill-color', '#d9ead0'], ['landcover_wood', 'fill-color', '#cfe4c4'],
    ['water', 'fill-color', '#bcdcf0'], ['waterway', 'line-color', '#9cc9e6'], ['landuse_residential', 'fill-color', '#eeebe3'], ['building', 'fill-color', '#e6e1d7'],
  ]
  if (a === 'commune' && couleurValide(couleur)) return [
    ['background', 'background-color', melange(couleur, 0.95)], ['park', 'fill-color', melange(couleur, 0.82)], ['landcover_wood', 'fill-color', melange(couleur, 0.78)],
    ['water', 'fill-color', '#c4dcee'], ['waterway', 'line-color', '#a4c8e2'], ['landuse_residential', 'fill-color', melange(couleur, 0.9)], ['building', 'fill-color', melange(couleur, 0.86)],
  ]
  return []
}
