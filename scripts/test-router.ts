// Tests de bout en bout du calculateur sur les vraies données (npm run test:router).
// Vérifie surtout l'invariant clé : chaque horaire affiché existe dans les GTFS.
import { readFileSync } from 'node:fs'
import { parseNetwork, fmtHM, departures, addDays, distance, trainPasses, stationLabel, retoursApres } from '../src/net'
import { plan, planArriveBy, Point } from '../src/router'

const net = parseNetwork(JSON.parse(readFileSync(new URL('../public/data/coqueligo/network.json', import.meta.url), 'utf8')))
const place = (q: string): Point => {
  const p = net.places.find(p => p.name.toLowerCase().includes(q.toLowerCase()))
  if (!p) throw new Error('lieu introuvable : ' + q)
  return { lat: p.lat, lon: p.lon, label: p.name }
}
// premier lundi de la période couverte par les données (elles sont reconstruites chaque mois : pas de date fixe)
const DATE = (() => { let d = addDays(net.windowStart, 1); while (new Date(d + 'T12:00:00Z').getUTCDay() !== 1) d = addDays(d, 1); return d })()
const now = { date: net.windowStart, sec: 9 * 3600 }
// réseau dont les horaires publiés s'arrêtent avant les jours essayés, sans version suivante : ses essais sont sautés (et
// signalés) au lieu de bloquer la publication de tout le reste ; aucun de ses trajets ne doit alors être proposé
const fini = (kind: string) => net.feeds.some(f => f.kind === kind && f.end && f.end < addDays(DATE, 1))
const saute = (kind: string, quoi: string) => { console.log(`  ! ${quoi} : essai sauté, horaires « ${kind} » publiés jusqu'au ${net.feeds.find(f => f.kind === kind)?.end} seulement`) }
let failures = 0
const check = (cond: boolean, msg: string) => { if (!cond) { failures++; console.log('  ✗', msg) } }

function show(from: Point, to: Point, t0: number, opts: Partial<{ includeScolaire: boolean; includeTad: boolean }> = {}, date = DATE) {
  const t = performance.now()
  const r = plan(net, from, to, date, t0, { includeScolaire: false, includeTad: true, now, ...opts })
  console.log(`\n${from.label} → ${to.label}  (${date} ${fmtHM(t0)})  ${(performance.now() - t).toFixed(0)} ms`)
  r.notes.forEach(n => console.log('  note:', n))
  if (r.directWalk) console.log(`  à pied : ${fmtHM(r.directWalk.dep)} → ${fmtHM(r.directWalk.arr)}`)
  for (const j of r.journeys) {
    console.log(`  ${fmtHM(j.dep)} → ${fmtHM(j.arr)}  corresp.=${j.transfers} marche=${j.walkMeters} m ${j.hasBooking ? '[réservation]' : ''}`)
    let prevArr = -Infinity
    for (const l of j.legs) {
      check(l.arr >= l.dep, 'étape à durée négative')
      check(l.dep >= prevArr - 1, 'étapes non chronologiques')
      prevArr = l.arr
      if (l.type === 'ride') {
        const r = net.routes[l.trip.route]
        const off = l.dep - l.trip.dep[l.fromPos]
        check(off % 86400 === 0, `horaire de départ absent du GTFS (${r.short})`)
        check(l.arr - l.trip.arr[l.toPos] === off, `horaire d'arrivée absent du GTFS (${r.short})`)
        console.log(`     [${r.short}] ${net.stops[l.trip.stops[l.fromPos]].name} ${fmtHM(l.dep)} → ${net.stops[l.trip.stops[l.toPos]].name} ${fmtHM(l.arr)} (${l.trip.headsign})`)
      } else console.log(`     à pied ${l.meters} m (${Math.round((l.arr - l.dep) / 60)} min) → ${l.to.label}`)
    }
  }
  return r
}

const gare = place('Gare Routière')
show(place('Varagnes'), place('Roiffieux - Village'), 7 * 3600 + 30 * 60)
show(gare, place('Lyon-Part-Dieu'), 8 * 3600)
const l17 = net.routes.find(r => r.short === 'L17')!
const l17trip = net.trips.filter(t => t.route === l17.i).sort((a, b) => b.stops.length - a.stops.length)[0]
const term = net.stops[l17trip.stops[l17trip.stops.length - 1]]
show(gare, { lat: term.lat, lon: term.lon, label: term.name + ' (terminus L17)' }, 12 * 3600)
show(place('Varagnes'), place('Hopital'), 8 * 3600)
const r = show(place('Vanosc - Mairie'), gare, 7 * 3600, { includeTad: true })
if (fini('tad')) {
  saute('tad', 'TAD depuis Vanosc')
  check(!r.journeys.some(j => j.hasBooking), 'TAD proposé après la fin de ses horaires')
} else check(r.journeys.some(j => j.hasBooking), 'le TAD devrait apparaître depuis Vanosc')
const late = show(place('Vanosc - Mairie'), gare, 7 * 3600, { includeTad: true }, now.date)
// le jour même : TAD exclu (délai dépassé) → bascule sur le lendemain, où il redevient réservable
if (!fini('tad')) check(late.notes.some(n => n.includes('plus réservable')), 'le délai de réservation TAD devrait être signalé')
check(late.journeys.every(j => j.dep >= 86400), "aucun trajet TAD ne doit être proposé le jour même")
show(gare, place('Chantebise'), 22 * 3600) // pas de bus le soir → lendemain
show(place('Gare Routière'), { lat: 45.2445, lon: 4.6637, label: 'Rue de Bourgogne (adresse)' }, 10 * 3600)

const d = departures(net, net.places.find(p => p.name === gare.label)!.stops, { date: DATE, sec: 8 * 3600 }, { limit: 6 })
console.log('\nProchains départs Gare routière lundi 8 h :', d.map(x => `${net.routes[x.trip.route].short} ${fmtHM(x.time)} → ${x.trip.headsign}`).join(' · '))
check(d.length > 0, 'aucun départ à la gare routière')
// --- itinéraires car + train (TER intégrés au calcul)
for (const q of ['Marseille Saint-Charles', 'Grenoble', 'Avignon Centre']) {
  const dest = net.places.find(p => p.name.toLowerCase() === q.toLowerCase() || p.name.toLowerCase().startsWith(q.toLowerCase()))
  if (!dest) { check(false, `pôle introuvable : ${q}`); continue }
  const r = show(gare, { lat: dest.lat, lon: dest.lon, label: dest.name }, 7 * 3600)
  check(r.journeys.some(j => j.legs.some(l => l.type === 'ride' && net.routes[l.trip.route].kind === 'train')), `aucun train proposé vers ${q}`)
}
const noTrain = plan(net, gare, (() => { const p = net.places.find(p => p.name.startsWith('Marseille'))!; return { lat: p.lat, lon: p.lon, label: p.name } })(), DATE, 7 * 3600,
  { includeScolaire: false, includeTad: true, includeTrain: false, now })
check(!noTrain.journeys.some(j => j.legs.some(l => l.type === 'ride' && net.routes[l.trip.route].kind === 'train')), 'option « sans train » ignorée')

// --- « Arriver avant » (heures assez larges pour les semaines de vacances scolaires, moins desservies)
for (const [from, to, deadline] of [['Varagnes', 'Roiffieux - Village', 10 * 3600], ['Gare Routière', 'Grenoble', 12 * 3600], ['Vanosc - Mairie', 'Gare Routière', 10 * 3600]] as const) {
  const r = planArriveBy(net, place(from), place(to), DATE, deadline, { includeScolaire: false, includeTad: true, now })
  console.log(`\nArriver avant ${fmtHM(deadline)} : ${from} → ${to}`)
  r.journeys.forEach(j => console.log(`  ${fmtHM(j.dep)} → ${fmtHM(j.arr)}  corresp.=${j.transfers}  ${j.legs.filter(l => l.type === 'ride').map(l => net.routes[(l as any).trip.route].short).join(' + ')}`))
  // d'un arrêt urbain ou de TAD à l'autre : sans leurs horaires, il peut ne rien rester
  const locaux = ['urbain', 'tad'].filter(fini)
  if (!r.journeys.length && locaux.length && to !== 'Grenoble') saute(locaux[0], `« arriver avant » ${from} → ${to}`)
  else check(r.journeys.length > 0, `aucun trajet « arriver avant » ${from} → ${to}`)
  check(r.journeys.every(j => j.arr <= deadline), `trajet arrivant après l'heure demandée (${from} → ${to})`)
}

// « Arriver avant » entre deux points proches (événement à 500 m) : marche directe, jamais d'erreur
{
  const a = net.places[0], b = net.places.find(p => p !== a && distance(a.lat, a.lon, p.lat, p.lon) > 200 && distance(a.lat, a.lon, p.lat, p.lon) < 600)!
  let ok = true
  try {
    const deadline0 = 14 * 3600
    const r = planArriveBy(net, { lat: a.lat, lon: a.lon, label: a.name }, { lat: b.lat, lon: b.lon, label: b.name }, DATE, deadline0, { includeScolaire: false, includeTad: true, now })
    check(!!r.directWalk || r.journeys.length > 0, `« arriver avant » à pied : aucune option (${a.name} → ${b.name})`)
    check(r.journeys.every(j => j.dep > deadline0 - 3 * 3600 && (!r.directWalk || j.dep > r.directWalk.dep)), `« arriver avant » à pied : bus parti trop tôt (${a.name} → ${b.name})`)
  } catch (e) { ok = false; console.log('  ', e) }
  check(ok, `« arriver avant » entre deux points proches : erreur (${a.name} → ${b.name})`)
}

// --- trains en correspondance
for (const st of net.stations) {
  // sur 7 jours à partir du début de la fenêtre : certaines gares n'ont qu'une desserte ponctuelle (Saint-Péray)
  const from = { date: addDays(net.windowStart, 1), sec: 0 }
  const dep = trainPasses(net, st.i, from, { kind: 'dep', limit: 3, horizonDays: 7 })
  const arr = trainPasses(net, st.i, from, { kind: 'arr', limit: 3, horizonDays: 7 })
  console.log(`${stationLabel(st.name).padEnd(36)} départs : ${dep.map(t => `${fmtHM(t.abs)} ${t.mode.replace('Train ', '')} → ${t.to}`).join(' · ')}`)
  // gare sans aucun train sur toute la fenêtre publiée (desserte ponctuelle passée, travaux) : signalée, pas en échec
  if (!trainPasses(net, st.i, from, { kind: 'dep', limit: 1, horizonDays: 60 }).length) {
    console.log(`  ! ${st.name} : aucun train publié sur la période (desserte ponctuelle ou travaux)`); continue
  }
  check(dep.every(t => t.to !== st.name && !t.noPickup), `départ invalide (terminus ou sans montée) à ${st.name}`)
  check(dep.every((t, k) => k === 0 || t.abs >= dep[k - 1].abs), `départs non triés à ${st.name}`)
}
// --- « Rentrer après » un événement : départs du GTFS après la fin, premier et dernier par ligne et direction
{
  const gr = net.places.find(p => /gare routi/i.test(p.name))!
  for (const fin of [18 * 3600, 21 * 3600 + 30 * 60, 23 * 3600]) {
    const { retours, avant } = retoursApres(net, gr.stops, DATE, fin)
    console.log(`Rentrer après ${fmtHM(fin)} depuis ${gr.name} : ${retours.map(r => `${net.routes[r.route].short} → ${r.headsign} ${fmtHM(r.premier.abs)}…${fmtHM(r.dernier.abs)} (${r.n})`).join(' · ') || `aucun départ${avant ? `, dernier à ${fmtHM(avant.abs)}` : ''}`}`)
    for (const r of retours) {
      for (const d of [r.premier, r.dernier]) {
        check((d.abs - d.trip.dep[d.pos]) % 86400 === 0, `« rentrer après » : horaire absent du GTFS (${net.routes[r.route].short})`)
        check(d.abs >= fin && d.abs < 28 * 3600, `« rentrer après » : départ hors de la soirée (${fmtHM(d.abs)})`)
      }
      check(r.premier.abs <= r.dernier.abs && r.n >= 1, '« rentrer après » : premier départ après le dernier')
    }
    // le dernier annoncé est bien le dernier départ de cette ligne et direction dans la soirée
    const tous = departures(net, gr.stops, { date: DATE, sec: fin }, { limit: Infinity, horizonDays: 0 }).filter(d => d.abs < 28 * 3600 && net.routes[d.trip.route].kind !== 'scolaire')
    check(retours.every(r => net.routes[r.route].kind !== 'scolaire'), '« rentrer après » : ligne scolaire proposée')
    for (const r of retours) {
      const max = Math.max(...tous.filter(d => d.trip.route === r.route && d.trip.headsign === r.headsign).map(d => d.abs))
      check(max === r.dernier.abs, `« rentrer après » : dernier départ faux (${net.routes[r.route].short})`)
    }
    if (!retours.length) check(!tous.length, '« rentrer après » : départs oubliés')
  }
  check(retoursApres(net, gr.stops, DATE, 18 * 3600).retours.length > 0, '« rentrer après » : aucun départ à 18 h de la gare routière')
}

const peage = net.places.find(p => p.stations.length && /SNCF/i.test(p.name))
check(!!peage, 'aucun pôle de bus rattaché à une gare')
void addDays; void distance
console.log(failures ? `\n${failures} échec(s)` : '\nTous les contrôles passent ✓')
process.exit(failures ? 1 : 0)
