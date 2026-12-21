/** Interface par défaut : la nouvelle (piste B). L'ancienne reste disponible le temps de la transition : ?interface=a la
 *  rétablit pour l'onglet (le choix suit la navigation, sans cookie), ?interface=b revient à la nouvelle. */
export const INTERFACE_B = (() => {
  const v = new URLSearchParams(location.search).get('interface')
  try {
    if (v === 'a' || v === 'b') sessionStorage.setItem('maillage:interface', v)
    return (v ?? sessionStorage.getItem('maillage:interface')) !== 'a'
  } catch { return v !== 'a' }
})()
