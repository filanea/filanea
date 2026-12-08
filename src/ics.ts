// Fichier .ics d'un événement (« Ajouter à mon agenda ») : produit sur le téléphone, rien n'est envoyé.
// Aucun horaire inventé : sans heure publiée, l'événement est « journée entière » ; sans heure de fin, pas de fin.
import { addDays, parisNow, type Evenement } from './net'

const echappe = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
const jourIcs = (d: string) => d.replace(/-/g, '')

/** Heure de Paris (date « AAAA-MM-JJ », heure « HH:MM ») en UTC au format iCalendar. */
export function parisVersUtc(date: string, hm: string): string {
  const [y, m, d] = date.split('-').map(Number), [h, mi] = hm.split(':').map(Number)
  const naif = Date.UTC(y, m - 1, d, h, mi)
  const p = parisNow(new Date(naif)), vu = Date.UTC(+p.date.slice(0, 4), +p.date.slice(5, 7) - 1, +p.date.slice(8, 10)) + p.sec * 1000
  return new Date(naif - (vu - naif)).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** Lignes de plus de 75 octets repliées (RFC 5545, § 3.1). */
function plie(ligne: string): string {
  const out: string[] = []
  let cur = '', taille = 0
  for (const c of ligne) {
    const n = new TextEncoder().encode(c).length
    if (taille + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; taille = 0 }
    cur += c; taille += n
  }
  return [...out, cur].join('\r\n ')
}

export function icsEvenement(e: Evenement, maintenant = new Date()): string {
  const horaire = e.debut === e.fin && /^\d\d:\d\d$/.test(e.heure_debut)
  const quand = horaire
    ? [`DTSTART:${parisVersUtc(e.debut, e.heure_debut)}`, ...(/^\d\d:\d\d$/.test(e.heure_fin) && e.heure_fin > e.heure_debut ? [`DTEND:${parisVersUtc(e.debut, e.heure_fin)}`] : [])]
    : [`DTSTART;VALUE=DATE:${jourIcs(e.debut)}`, `DTEND;VALUE=DATE:${jourIcs(addDays(e.fin, 1))}`]
  const adresse = e.adresse && e.adresse !== e.lieu ? e.adresse : ''
  const commune = e.commune_nom && !`${e.lieu} ${adresse}`.includes(e.commune_nom) ? e.commune_nom : ''
  const lieu = [e.lieu, adresse, commune].filter(Boolean).join(', ')
  const texte = [e.texte, e.prix && `Tarif : ${e.prix}`, e.lien].filter(Boolean).join('\n\n')
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Filanea//Agenda//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${e.id.replace(/[^\w.-]/g, '')}@filanea.fr`,
    `DTSTAMP:${maintenant.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`,
    ...quand,
    `SUMMARY:${echappe(e.titre)}`,
    ...(lieu ? [`LOCATION:${echappe(lieu)}`] : []),
    ...(Number.isFinite(e.lat) && Number.isFinite(e.lon) ? [`GEO:${e.lat.toFixed(6)};${e.lon.toFixed(6)}`] : []),
    ...(texte ? [`DESCRIPTION:${echappe(texte)}`] : []),
    ...(/^https?:\/\//.test(e.lien) ? [`URL:${e.lien}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ].map(plie).join('\r\n') + '\r\n'
}

/** Nom de fichier lisible : « fete-de-la-musique.ics ». */
export const nomIcs = (e: Evenement) =>
  `${e.titre.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'evenement'}.ics`
