/** Nouvelle interface (piste B), en essai tant qu'elle n'a pas remplacé l'actuelle : ?interface=b l'active pour l'onglet
 *  (le choix suit la navigation, sans cookie), ?interface=a revient à l'interface actuelle. */
export const INTERFACE_B = (() => {
  const v = new URLSearchParams(location.search).get('interface')
  try {
    if (v === 'a' || v === 'b') sessionStorage.setItem('maillage:interface', v)
    return (v ?? sessionStorage.getItem('maillage:interface')) === 'b'
  } catch { return v === 'b' }
})()
