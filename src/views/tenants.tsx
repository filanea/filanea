// Liste des territoires (un même service, plusieurs réseaux), sous le choix de la commune.
import { useEffect, useState } from 'preact/hooks'
import { Icon } from '../ui'
import { loadTenants, tenantHref, type TenantEntry } from '../tenant'

export function TenantList() {
  const [list, setList] = useState<TenantEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { loadTenants().then(setList).catch(e => setError(String(e.message ?? e))) }, [])
  return (
    <>
      {error && <p class="notice">Impossible de charger la liste des territoires : {error}</p>}
      {!list && !error && <div class="spinner" role="img" aria-label="Chargement" />}
      <ul class="picker-list">
        {list?.map(t => (
          <li key={t.id}>
            <a class="picker-card" href={tenantHref(t.id)}>
              <span class="picker-name">{t.name}<small>{t.territory}</small></span>
              <span class="picker-tag">{t.tagline}</span>
              <span class="picker-meta">{t.lines} lignes · {t.stops} arrêts</span>
              <Icon name="back" size={18} />
            </a>
          </li>
        ))}
      </ul>
    </>
  )
}
