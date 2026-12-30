/**
 * Espaces insécables : un « ? », un « : » ou un guillemet ne se retrouve jamais seul en début de ligne.
 * Appliqué à l'affichage seulement (jamais aux données ni aux champs de saisie), donc aussi aux textes reçus :
 * messages des mairies, agendas, noms de lieux. Les pages HTML fixes sont contrôlées par scripts/typographie.py.
 */
export const insecables = (s: string) => premier(s).replace(/ (?=[?!:;»%€])/g, '\u00a0').replace(/« /g, '«\u00a0')

/** « 1 janvier » → « 1er janvier » : le navigateur écrit le premier du mois comme un nombre. */
const premier = (s: string) => s.replace(/(^|[^\d,.])1 (?=(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|(janv|févr|avr|juil|sept|oct|nov|déc)\.)(?![a-zà-ÿ]))/g, '$11er ')

/** Éléments laissés tels quels : saisie, code à copier, valeurs de liste. */
export const BRUTS = new Set(['script', 'style', 'textarea', 'pre', 'code', 'option', 'title'])

/** Question du navigateur (« Supprimer ce lieu ? »), avec les mêmes espaces. */
export const demander = (question: string) => window.confirm(insecables(question))

function corriger(n: Node) {
  if (n.nodeType === Node.TEXT_NODE) {
    const t = n as Text
    if (t.parentElement?.closest([...BRUTS].join())) return
    const s = insecables(t.data)
    if (s !== t.data) t.data = s
  } else if (n.nodeType === Node.ELEMENT_NODE && !BRUTS.has((n as Element).localName)) n.childNodes.forEach(corriger)
}

/** Écrans écrits en HTML (espace mairie, encarts) : corrige la page, puis tout ce qui s'y ajoute, avant l'affichage. */
export function surveillerTypographie(racine: Node = document.body) {
  corriger(racine)
  new MutationObserver(liste => {
    for (const m of liste) if (m.type === 'characterData') corriger(m.target); else m.addedNodes.forEach(corriger)
  }).observe(racine, { childList: true, subtree: true, characterData: true })
}
