// Bouton « Retour » du téléphone ou du navigateur : revient à l'écran précédent de la carte au lieu de la quitter.
import { useEffect, useRef } from 'preact/hooks'

interface Etape { n: number; page: string }

/**
 * Une étape d'historique par écran ouvert. `cle` identifie l'écran ; `ecran` est ce qu'il faut pour le rouvrir.
 * Un retour fait dans la carte (flèche, croix, rubrique déjà visitée) recule aussi dans l'historique : les deux restent d'accord.
 * L'adresse de la page ne change pas.
 */
export function useRetour<E>(cle: string, ecran: E, rouvrir: (e: E) => void) {
  const etapes = useRef<{ cle: string; ecran: E }[]>([{ cle, ecran }])
  const n = useRef(0)
  const page = useRef(`${Date.now()}`)
  const rouvrirRef = useRef(rouvrir)
  rouvrirRef.current = rouvrir

  useEffect(() => {
    history.replaceState({ n: 0, page: page.current } satisfies Etape, '')
    const revenir = (e: PopStateEvent) => {
      const s = e.state as Etape | null
      if (s?.n == null) return // lien vers une ancre de la page
      if (s.page !== page.current) {
        // étapes d'avant un rechargement : on les passe d'un coup, jusqu'à la première
        if (s.n > 0) { history.back(); return }
        history.replaceState({ n: 0, page: page.current } satisfies Etape, '')
      }
      if (s.n === n.current && s.page === page.current) return // recul demandé par la carte elle-même
      const etape = etapes.current[s.n]
      if (!etape) return
      n.current = s.n
      rouvrirRef.current(etape.ecran)
    }
    addEventListener('popstate', revenir)
    return () => removeEventListener('popstate', revenir)
  }, [])

  useEffect(() => {
    const l = etapes.current
    // même écran (texte tapé, panneau agrandi), ou écran ouvert par l'adresse avant tout geste : pas de nouvelle étape
    if (cle === l[n.current].cle || navigator.userActivation?.hasBeenActive === false) { l[n.current] = { cle, ecran }; return }
    const deja = l.slice(0, n.current).map(e => e.cle).lastIndexOf(cle)
    if (deja >= 0) {
      const recul = deja - n.current
      n.current = deja
      l[deja] = { cle, ecran }
      history.go(recul)
      return
    }
    n.current++
    l.length = n.current
    l.push({ cle, ecran })
    history.pushState({ n: n.current, page: page.current } satisfies Etape, '')
  })
}
