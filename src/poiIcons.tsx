// Pictogrammes des lieux utiles : un par catégorie, identiques sur la carte (image MapLibre),
// dans la légende, les suggestions de recherche et la fiche du lieu. La couleur seule ne suffit pas
// à distinguer les catégories (daltonisme, petits marqueurs) : chaque pastille porte un dessin.
// La commune peut choisir la forme des pastilles et, par catégorie, un autre pictogramme (rubrique « Identité ») ;
// les couleurs choisies passent par les catégories des lieux (voir app.tsx).

import { tracePicto, type Forme } from './pictos'

let style: { forme: Forme; pictos: Record<string, string> } = { forme: 'rond', pictos: {} }
/** Style des pastilles de la commune ouverte (à poser avant le rendu). */
export function definirStyleIcones(forme: Forme, pictos: Record<string, string>) { style = { forme, pictos } }
/** Clé qui change avec le style : pour redessiner les images de la carte. */
export const cleStyleIcones = () => `${style.forme}|${Object.entries(style.pictos).map(e => e.join(':')).join(',')}`

export const poiGlyph = (cat: string) => tracePicto(cat, style.pictos[cat])

/** Pastille colorée avec le pictogramme de la catégorie (légende, listes, fiche). */
export function PoiBadge({ cat, color, size = 22 }: { cat: string; color?: string; size?: number }) {
  const fill = color ?? '#6b7280'
  return (
    <svg class="poi-badge" width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      {style.forme === 'carre'
        ? <rect x="1" y="1" width="26" height="26" rx="7" fill={fill} stroke="#fff" stroke-width="2" />
        : <circle cx="14" cy="14" r="13" fill={fill} stroke="#fff" stroke-width="2" />}
      <g transform="translate(5.6 5.6) scale(0.7)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d={poiGlyph(cat)} />
      </g>
    </svg>
  )
}

/** Même pastille en image pour la carte (px = taille réelle, affichée en px / 2 avec pixelRatio 2). */
export function poiImage(cat: string, color: string, px = 56): ImageData {
  const c = document.createElement('canvas')
  c.width = c.height = px
  const g = c.getContext('2d')!
  const r = px / 2
  g.beginPath()
  if (style.forme === 'carre') g.roundRect(3, 3, px - 6, px - 6, px * 0.25)
  else g.arc(r, r, r - 3, 0, Math.PI * 2)
  g.fillStyle = color
  g.fill()
  g.lineWidth = px * 0.07
  g.strokeStyle = '#ffffff'
  g.stroke()
  g.save()
  const s = (px * 0.62) / 24
  g.translate(r - 12 * s, r - 12 * s)
  g.scale(s, s)
  g.lineWidth = 2.4
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.strokeStyle = '#ffffff'
  g.stroke(new Path2D(poiGlyph(cat)))
  g.restore()
  return g.getImageData(0, 0, px, px)
}
