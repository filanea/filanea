// Bibliothèque des pictogrammes des lieux : ceux d'origine de chaque catégorie, et d'autres que la mairie peut choisir
// (rubrique « Identité »). Tracés 24 × 24 dessinés en trait blanc arrondi, sur une pastille colorée : la couleur seule
// ne suffit pas à distinguer les catégories (daltonisme, petits marqueurs), chaque pastille porte un dessin.

export type Forme = 'rond' | 'carre'

export const PICTOS: Record<string, { nom: string; d: string }> = {
  fronton: { nom: 'Bâtiment public', d: 'M4 20h16M5 10h14M12 4 4 9h16l-8-5ZM7 10v7m5-7v7m5-7v7' },
  mairie: { nom: 'Mairie et drapeau', d: 'M4 20h16M6 20v-9h12v9M10 20v-4h4v4M12 11V4h5l-1 1.5 1 1.5h-5' },
  maison: { nom: 'Maison', d: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6' },
  clocher: { nom: 'Église, patrimoine', d: 'M12 2v4M10 4h4M8 21V11l4-5 4 5v10M5 21h14M5 21v-6l3-2M19 21v-6l-3-2M11 21v-3a1 1 0 0 1 2 0v3' },
  toque: { nom: 'École', d: 'M2 9l10-5 10 5-10 5L2 9Zm4 2v5c2 2 10 2 12 0v-5' },
  livre: { nom: 'Livre, bibliothèque', d: 'M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1V5ZM12 6v14' },
  jeux: { nom: 'Aire de jeux', d: 'M4 21V5l8-2 8 2v16M8 5v9m8-9v9M6 14h4m4 0h4' },
  croix: { nom: 'Croix de soin', d: 'M12 5v14M5 12h14' },
  coeur: { nom: 'Cœur, solidarité', d: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10Z' },
  ballon: { nom: 'Ballon, sport', d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-8.5 6.5h17M3.5 14.5h17M12 3c-2.5 2.5-2.5 15.5 0 18m0-18c2.5 2.5 2.5 15.5 0 18' },
  note: { nom: 'Musique', d: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm11-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z' },
  vagues: { nom: 'Piscine, baignade', d: 'M3 17c2 0 2-1.5 4.5-1.5S10 17 12 17s2-1.5 4.5-1.5S19 17 21 17M3 11c2 0 2-1.5 4.5-1.5S10 11 12 11s2-1.5 4.5-1.5S19 11 21 11' },
  arbre: { nom: 'Arbre, parc', d: 'M12 22v-8M12 17l-3-3M12 15l3-2M12 3a6 6 0 0 0-6 6c0 3 2 5 5 5h2c3 0 5-2 5-5a6 6 0 0 0-6-6Z' },
  etoile: { nom: 'Étoile, à voir', d: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z' },
  panier: { nom: 'Panier, commerce', d: 'M5 9h14l-1.5 10h-11L5 9Zm4 0V7a3 3 0 0 1 6 0v2' },
  etal: { nom: 'Étal, marché', d: 'M3 10l2-5h14l2 5M3 10h18M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 13v7h14v-7' },
  couverts: { nom: 'Restauration', d: 'M7 3v8a2 2 0 0 0 2 2v8M5 3v5a2 2 0 0 0 2 2M9 3v5a2 2 0 0 1-2 2M17 21V3c-2 1-3 4-3 8h3' },
  benne: { nom: 'Déchetterie', d: 'M7 19h10M8 19l-2-9h12l-2 9M9 10V7h6v3M4 10h16' },
  poubelle: { nom: 'Poubelle', d: 'M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13M10 11v6M14 11v6' },
  ticket: { nom: 'Titre de transport', d: 'M3 8V6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2a2 2 0 0 0 0 4v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a2 2 0 0 0 0-4Zm10-3v14' },
  avion: { nom: 'Avion', d: 'M3 13l8-2V5a1 1 0 0 1 2 0v6l8 2v2l-8-1v4l2 2H9l2-2v-4l-8 1v-2Z' },
  info: { nom: 'Information', d: 'M12 11v8M12 6v.5M9 19h6' },
  defibrillateur: { nom: 'Défibrillateur', d: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10ZM13 8.5 10.5 12h3L11 15.5' },
  wc: { nom: 'Toilettes', d: 'M3 8l1.5 8 2-5.5 2 5.5L10 8M20.5 9.2A3.6 3.6 0 1 0 20.5 14.8' },
  parking: { nom: 'Parking', d: 'M9 20V4h4.5a4.5 4.5 0 0 1 0 9H9' },
  velo: { nom: 'Vélo', d: 'M2 17a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0Zm13 0a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0ZM5.5 17H12l4-7h-6l2 7M10 10 9 7M7.5 7h3M16 10l2.5 7M16 10l-1-4h2' },
  prise: { nom: 'Borne de recharge', d: 'M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0V7ZM12 16v5M12.8 9 11 11.5h2L11.2 14' },
  conteneur: { nom: 'Conteneur, point d’apport', d: 'M4 9h16v11H4V9Zm0 0 2-4h12l2 4M9 13h6' },
}

/** Pictogramme d'origine de chaque catégorie de lieux (pipeline/build_pois.py) ; ceux des couches des mairies s'y ajoutent au chargement (net.ts). */
export const PICTO_CATEGORIE: Record<string, string> = {
  services: 'fronton', education: 'toque', sante: 'croix', loisirs: 'ballon', commerces: 'panier', dechets: 'benne', transport: 'avion', titres: 'ticket',
  defibrillateurs: 'defibrillateur', toilettes: 'wc', parkings: 'parking', velos: 'velo', recharge: 'prise', jeux: 'jeux', apport: 'conteneur',
}

const PLUS = 'M12 8v8M8 12h8'
/** Tracé d'un pictogramme choisi, sinon celui de la catégorie. */
export const tracePicto = (cat: string, picto?: string) => PICTOS[picto ?? '']?.d ?? PICTOS[PICTO_CATEGORIE[cat] ?? '']?.d ?? PLUS

/** Pastille en SVG (texte), pour l'espace mairie. */
export const pastilleSvg = (d: string, couleur: string, forme: Forme, taille = 28) =>
  `<svg class="pastille" width="${taille}" height="${taille}" viewBox="0 0 28 28" aria-hidden="true">${forme === 'carre'
    ? `<rect x="1" y="1" width="26" height="26" rx="7" fill="${couleur}" stroke="#fff" stroke-width="2"/>`
    : `<circle cx="14" cy="14" r="13" fill="${couleur}" stroke="#fff" stroke-width="2"/>`}<g transform="translate(5.6 5.6) scale(0.7)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></g></svg>`
