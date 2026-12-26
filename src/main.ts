import { Opening } from './opening'
import { Assistant } from './assistant'
import { GOAL, LINE, type Ask, type Case, type Fields, type Fix, type Job, type Kind, type Result, type Score, type Space, type Spot, type Why } from './engine/analyze'
import { holes, offAxis } from './engine/holes'
import { materialOf, materials } from './engine/materials'
import { expand, face, facePoints, lyingOn, toStl } from './engine/mesh'
import { samples, type Sample } from './engine/samples'
import { bounds } from './engine/voxel'
import { CUBES, prepare, type Ready } from './engine/ready'
import type { Book, Read } from './reader'
import { fits, Refused, unitOf, units, type Trouble } from './engine/check'
import type { Reading } from './engine/ready'
import { describeFaces, type Face } from './faces'
import { fusion } from './fusion'
import { icons } from './icons'
import type { Marker } from './markers'
import { supports, type Laid } from './engine/lay'
import { wayName, ways, type Way } from './engine/ways'
import { drawLaid } from './laid'
import { Backdrop, type Mood } from './backdrop'
import { calm, mises, rampColor, STEPS, Viewer, type Mode } from './viewer'
import type { Reply, Request } from './worker'
import { Coach, type Spot as Place } from './coach'
import type SPOTS from '../server/spots.json'
import type { Snap, SnapJob } from './engine/snap'
import type { Use } from './uses'

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E
const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)]
const v = new Viewer($<HTMLCanvasElement>('view'))
if (import.meta.env.DEV) Object.assign(window, { viewer: v })

type View = 'use' | 'held' | 'force' | 'clear' | 'weight' | 'layers' | 'solving' | 'results' | 'change'
interface Part extends Ready { name: string; faces?: Face[]; sides?: { name: string; tris: number[] }[]; use?: Use['id'] }
/** One load being set up. faces: triangles of the fine surface. dir: a direction, or in / out of the face. */
interface Push { name: string; faces: Set<number>; kg: number; dir: string }
type Change = Fix & { key: string; label: string }
let part: Part, held = new Set<number>(), loads: Push[] = [], li = 0, si = 0, hover = new Set<number>(), picking: 'held' | 'push' | 'clear' | null = null, now: View = 'held'
let worker: Worker | null = null, result: Result | null = null, fixes: Change[] = [], chosen: Change | null = null, spot: Spot | null = null, spotVertex = -1
let mode: Mode = 'stress', topMpa = 1, playing = false, trying = '', cubes = 0, running = false, light: 'no' | 'busy' | 'none' | 'done' = 'no', count = 0, auto = true, settled = false
/** The space the part needs. room: how far new plastic may go. clear: sides nothing may be put in front of. taken: fixes that were in the way. */
let room: Space = 'box', clear = new Set<number>(), taken: Float32Array[] = []
/** The search is starting over, and answers from the old one are ignored until the solver says so. */
let restart = 0, dirty = false
/** The part is strong enough, and the person asked for more anyway. */
let sought = false
const answers = new Map<number, (f: Fix | null) => void>()
let finished: { yes: () => void; no: (e: Error) => void }[] = []
const fresh = (): Push => ({ name: `Load ${loads.length + 1}`, faces: new Set(), kg: 1, dir: '0,0,-1' })
const shown = (): Case => result!.cases[si], kgOf = () => loads[si].kg

const num = (x: number) => x >= 100 ? Math.round(x).toString() : x >= 10 ? x.toFixed(1).replace(/\.0$/, '') : x.toFixed(x >= 1 ? 1 : 2)
const mm = (x: number) => `${num(x)} mm`
const pct = (x: number) => `${Math.round(x * 100)}%`
const where = (at: number[]) => `X ${at[0].toFixed(1)}, Y ${at[1].toFixed(1)}, Z ${at[2].toFixed(1)}`
const axis = () => Number($<HTMLSelectElement>('layers').value)
const field = (id: string) => $<HTMLInputElement>(id)
const print = () => ({ material: materialOf(field('material').value), count: Math.min(12, Math.max(1, Math.round(Number(field('walls').value) || 3))), infill: Math.min(100, Math.max(5, Number(field('infill').value) || 20)) })
function printText() { const p = print(); return p.infill >= 100 ? `${p.material.name}, solid` : `${p.material.name}, ${p.count} wall${p.count > 1 ? 's' : ''}, ${p.infill}% infill` }
const safe = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
const say = (t: string, bad = false) => { $('hint').textContent = t; $('hint').classList.toggle('bad', bad) }
const hint = say
function progress(k: number | null) { $('bar').hidden = k === null; if (k !== null) ($('bar').firstElementChild as HTMLElement).style.scale = `${k} 1` }

/** Which end of the chosen direction is up on the printer. */
const up = () => part.laid[axis()].sign
/** quiet: show the plain part again without printing it a second time. */
const redraw = (ready?: () => void, quiet = false) => { v.setPart(part.p, part.fine.positions, part.normals, { axis: axis(), sign: up() }, ready, quiet, part.lines); v.setLayers(axis()) }

/** Make this the part on the page. quiet: it is simply there, instead of being printed first. */
function put(name: string, q: Ready, ready?: () => void, quiet = false) {
  count++; stop()
  part = { ...q, name }
  $<HTMLSelectElement>('layers').value = String(q.best); for (const o of $<HTMLSelectElement>('layers').options) o.textContent = wayName(q.laid[+o.value], q.size)
  held = new Set(); clear = new Set(); taken = []; room = 'box'; dirty = false; loads = []; loads.push(fresh()); li = 0; fill()
  redraw(ready, quiet)
  $('doc').textContent = name; noted()
  reset(); marks()
}

let reader: Worker | null = null, reads = 0
const reading = new Map<number, { yes: (r: Ready) => void; no: (e: Error) => void }>()
/** Read a model beside the page. While it works, everything on screen keeps moving. */
function read(kind: Book['kind'], data: ArrayBuffer, how?: Reading): Promise<Ready> {
  if (!reader) {
    reader = new Worker(new URL('./reader.ts', import.meta.url), { type: 'module' })
    reader.onmessage = (e: MessageEvent<Read>) => { const q = reading.get(e.data.id); reading.delete(e.data.id); if (e.data.ready) q?.yes(e.data.ready); else q?.no(e.data.trouble ? new Refused(e.data.trouble) : new Error(e.data.bad)) }
    reader.onerror = () => { for (const q of reading.values()) q.no(new Refused({ title: 'Your browser could not open it', text: 'It ran out of memory or stopped halfway.', todo: 'Close other tabs and try again, or export the model with less detail.' })); reading.clear(); reader = null }
  }
  const id = ++reads; return new Promise((yes, no) => { reading.set(id, { yes, no }); reader!.postMessage({ id, kind, data, how } satisfies Book, [data]) })
}
/** Read a part and trade it for the one on screen. Only the last one asked for is shown. */
async function bring(name: string, kind: Book['kind'], data: ArrayBuffer, then: () => void, how?: Reading) {
  const mine = ++bringing, q = await read(kind, data, how); if (mine !== bringing) return
  await v.swap(() => { if (mine !== bringing) return; stand(); put(name, q, undefined, true); then(); opening.leave('new') })
}
let bringing = 0

function reset() {
  sought = false; result = null; fixes = []; refused = []; chosen = null; spot = null; trying = ''; cubes = 0; light = 'no'; settled = false; si = Math.min(si, loads.length - 1); play(false); compare(false)
  choices(); cracks.clear(); whole2(true); turned = null; drawnTurns = ''
  for (const id of ['loadbar', 'legend', 'tag', 'turns', 'cases', 'sides', 'newKey', 'noFix', 'again']) $(id).hidden = true
  field('slimGo').disabled = false; $('slimGo').textContent = 'Use less plastic'
  progress(null)
}
function busy(on: boolean) { field('solve2').disabled = on }
function stop() {
  worker?.terminate(); worker = null; running = false; restart = 0; busy(false); progress(null)
  for (const f of answers.values()) f(null)
  answers.clear()
  for (const f of finished) f.no(new Error('The study was changed before it finished.'))
  finished = []; hunt(false)
}

/** Any change to the setup makes old results wrong, so go back to the plain part. */
function changed() {
  const had = result || running
  stop(); reset()
  if (had) redraw(undefined, true)
  marks()
}

const area = (s: Set<number>) => `${num([...s].reduce((a, t) => a + part.area[t], 0))} mm²`
function marks() {
  const m = new Float32Array(part.fine.parent.length * 3)
  for (let t = 0; t < part.fine.parent.length; t++) m.fill(now === 'clear' && clear.has(t) ? hover.has(t) ? 3 : 4 : peek ? peek.held.has(t) ? 1 : peek.pushed.has(t) ? 2 : 0 : hover.has(t) ? 3 : loads.some(l => l.faces.has(t)) ? 2 : held.has(t) ? 1 : clear.has(t) ? 4 : 0, t * 3, t * 3 + 3)
  v.mark(m)
  $('heldText').textContent = held.size ? `${area(held)} selected` : 'Nothing yet'
  $('pushText').textContent = loads[li].faces.size ? `${area(loads[li].faces)} selected` : 'Nothing yet'
  $<HTMLButtonElement>('nextStep').disabled = !held.size; $<HTMLButtonElement>('nextStep2').disabled = !loads[li].faces.size
  $('printLine').textContent = printText(); spaces()
  arrows()
}

const ROOMS: [Space, string][] = [['box', 'same_size'], ['open', 'can_grow'], ['same', 'same_shape']]
/** Say where new plastic may go. */
function spaces() {
  for (const b of $('rooms').children as unknown as HTMLElement[]) b.setAttribute('aria-pressed', String(b.dataset.room === room))
  $('roomText').textContent = room === 'box' ? `Fixes stay inside ${part.size.map(num).join(' × ')} mm, so it still fits where it goes.` : room === 'open' ? 'Fixes may stick out past the part.' : 'The shape stays as it is. Only print settings change.'
  $('clearText').textContent = [clear.size ? `${area(clear)} stays clear` : 'No sides to keep clear', ...(taken.length ? [`${taken.length} place${taken.length > 1 ? 's' : ''} kept free`] : [])].join(', '); $('clearText').classList.toggle('has', clear.size + taken.length > 0)
  $('clearText2').textContent = clear.size ? `${area(clear)} stays clear` : 'Nothing yet'; $('toClear').textContent = clear.size ? 'Change' : 'Pick sides'; $('clearText').parentElement!.hidden = room === 'same'; $('clearNone').hidden = !clear.size && !taken.length
}
function direction(l: Push): [number, number, number] {
  const d = l.dir
  if (d !== 'in' && d !== 'out') return d.split(',').map(Number) as [number, number, number]
  const n = [0, 0, 0]
  for (const t of l.faces) for (let a = 0; a < 3; a++) n[a] += part.topo.normal[part.fine.parent[t] * 3 + a] * part.area[t]
  const size = Math.hypot(...n)
  return size < 1e-6 ? [0, 0, -1] : n.map(x => x / size * (d === 'in' ? -1 : 1)) as [number, number, number]
}
/** Evenly spread points on a set of faces, the middle one first. */
function spread(f: Set<number>, most: number) {
  const q = facePoints(part.topo, part.fine, f), n = q.length / 7, c = middle(f), at = (i: number) => Array.from(q.subarray(i * 7, i * 7 + 6)), off = (i: number, p: number[]) => Math.hypot(q[i * 7] - p[0], q[i * 7 + 1] - p[1], q[i * 7 + 2] - p[2])
  let total = 0, first = 0
  for (let i = 0; i < n; i++) { total += q[i * 7 + 6]; if (off(i, c) < off(first, c)) first = i }
  for (let gap = Math.max(Math.sqrt(total / most) * 0.8, Math.hypot(...part.size) * 0.035); ; gap *= 1.15) {
    const out = [at(first)]
    for (let i = 0; i < n && out.length <= most; i++) if (out.every(o => off(i, o) > gap)) out.push(at(i))
    if (out.length <= most) return out
  }
}
let drawnMarks = '', tags: { load: number }[] = []
/** Force arrows and supports on the part, each with a label. */
function arrows() {
  const list = result ? [[si, loads[si]] as const] : [...loads.entries()], sum = (f: Set<number>) => { let a = 0; for (const t of f) a = (a * 31 + t) % 1e9; return `${f.size}.${a}` }
  const key = `${part.name}|${count}|${sum(held)}|${loads.length > 1 ? `${result ? si : li}${!!result}` : ''}|${list.map(([, l]) => `${sum(l.faces)},${l.dir},${l.kg},${l.name}`)}`
  if (key === drawnMarks && v.markers.labels.length) return
  drawnMarks = key; tags = []
  const marks: Marker[] = [], html: string[] = []
  const label = (cls: string, a: string, b: string, load: number) => { html.push(`<div class="${cls}"><p><b>${a}</b><span>${b}</span></p></div>`); tags.push({ load }) }
  if (held.size) { marks.push({ kind: 'held', points: spread(held, 12), dir: [0, 0, 0] }); label('held', 'Fixed', 'cannot move', -1) }
  for (const [i, l] of list) if (l.faces.size) {
    const quiet = !result && i !== li
    marks.push({ kind: 'force', points: spread(l.faces, 14), dir: direction(l), quiet }); label(quiet ? 'force quiet' : 'force', `${loads.length > 1 ? `${safe(l.name)}: ` : ''}${num(l.kg)} kg`, `${num(l.kg * 9.81)} N, ${way(l.dir)}`, i)
  }
  v.setMarkers(marks); $('labels').innerHTML = html.join('')
}
const way = (d: string) => $<HTMLSelectElement>('dir').querySelector(`[value="${d}"]`)!.textContent!.replace(/ \(.*/, '').replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())

/** Put the load being edited into the form. */
function fill() {
  const l = loads[li]
  field('loadName').value = l.name; field('kg').value = String(l.kg); $<HTMLSelectElement>('dir').value = l.dir
  $('forceTitle').textContent = loads.length > 1 ? `Where does ${l.name} go?` : 'Where does the weight go?'; showKg(l.kg); for (const b of all('[data-way]')) b.setAttribute('aria-pressed', String(b.dataset.way === l.dir)); $('dropLoad').hidden = loads.length < 2; $('addLoad').hidden = loads.length > 3
}

/** Show one set of properties, like opening a feature in CAD. */
function view(w: View) {
  // Leaving the picking of clear sides: the test is still right, only the search for a fix starts over.
  if (dirty && w !== 'clear') { dirty = false; if (result) return again(); if (running) changed() }
  const marked = now === 'clear' || w === 'clear'; now = w; if (peek || marked) { peek = null; marks() }
  picking = w === 'held' ? 'held' : w === 'force' ? 'push' : w === 'clear' ? 'clear' : null
  document.body.classList.toggle('setup', setting())
  if (setting()) { auto = false; if (breaking) whole2(true); if (v.compare) compare(false); if (result && was !== 'setup') v.home() }
  was = setting() ? 'setup' : ''
  if (result) v.showMarks(setting())
  hover = new Set()
  $('stage').classList.toggle('picking', !!picking)
  for (const d of all('#props > div')) d.classList.toggle('show', d.dataset.view!.split(' ').includes(w))
  const ready = held.size > 0 && loads.every(l => l.faces.size > 0), step = w === 'use' || w === 'held' || w === 'force' ? 0 : w === 'weight' || w === 'layers' || w === 'clear' ? 1 : 2
  all('[data-step]').forEach((b, i) => { b.setAttribute('aria-current', String(i === step)); b.classList.toggle('done', i === 0 ? ready : !!result || (i === 1 && running)); (b as HTMLButtonElement).disabled = i === 1 ? !ready : i === 2 && !result && !running })
  if (w !== 'results' && w !== 'change') stand(); else turns()
  if (w === 'use') showUses()
  if (w === 'held' || w === 'force' || w === 'clear') picks(w)
  roomier()
  $('props').scrollTop = 0
  if (w === 'use') say('Pick how the part is used.')
  else if (w === 'weight') say('Choose the weight, then test it.')
  else if (w === 'held') say('Click where the part is fixed.')
  else if (w === 'force') say('Click where the weight sits.')
  else if (w === 'clear') say('Click the sides that must stay clear.')
  else if (w === 'layers') say('Set how the part will sit on the printer.')
}

function middle(s: Set<number>) {
  const c = [0, 0, 0]; let w = 0
  for (const t of s) { const a = part.area[t]; w += a; for (let i = 0; i < 9; i++) c[i % 3] += part.fine.positions[t * 9 + i] / 3 * a }
  return c.map(x => x / w)
}

const ask = (m: Request) => worker!.postMessage(m)
const go = view
/** Someone is looking at the setup while the solver works, so leave that panel open. */
let was = ''
const setting = () => now === 'use' || now === 'clear' || now === 'weight' || now === 'held' || now === 'force' || now === 'layers'

/** What is missing before the study can be solved, or null. */
function missing(): { text: string; at: View } | null {
  if (!held.size) return { text: 'First pick how the part is used.', at: 'use' }
  for (const [i, l] of loads.entries()) {
    if (!l.faces.size) { li = i; fill(); return { text: `Click where ${loads.length > 1 ? l.name : 'the weight'} sits.`, at: 'force' } }
    if (!(l.kg > 0)) { li = i; fill(); return { text: 'Enter a weight above zero.', at: 'weight' } }
    if (l.kg > 5000) { li = i; fill(); return { text: 'That is too heavy to test. Enter at most 5,000 kg.', at: 'weight' } }
  }
  return null
}

const space = (): Pick<Job, 'room' | 'keep' | 'taken'> => ({ room, keep: clear.size ? facePoints(part.topo, part.fine, clear) : undefined, taken })
/** The part and its test stay as they are. Only the space for a fix changed, so the solver looks again from there. */
function again() {
  if (!result || !worker) return run()
  dirty = false; if (chosen) choose(null)
  for (const f of answers.values()) f(null)
  answers.clear(); hunt(false); v.ghost(null); v.web(null); fixes = []; refused = []; firstLines = null; light = 'no'; trying = ''; for (const k of cracks.keys()) if (k.split('|')[1]) cracks.delete(k)
  choices(); $('noFix').hidden = $('again').hidden = true; restart = ++count; running = settled = auto = true; busy(true); view('results'); spaces(); hunting(); $('huntText').textContent = 'Same part, with the space you need kept empty.'; say('Looking for a fix that fits.')
  if (spot) v.lookAt(spot.at, spot.normal); ask({ type: 'space', id: restart, space: space() })
}
/** One tap when a fix is in the way: its place stays empty from now on. */
function blocked() { const f = chosen; if (!f || f.whole || !f.patch.length || light === 'busy') return; taken = [...taken, f.patch.slice()]; again() }
/** When nothing more can fit inside the part's own size, offer to let it grow. */
function roomier() {
  const b = $('roomier'), short = !fixes.some(f => !f.whole && f.peak <= GOAL); b.hidden = !result || running || room === 'open' || result.peak <= GOAL || (room === 'same' ? false : !short && !taken.length)
  b.textContent = room === 'same' ? 'Let the shape change a little' : 'Let the fix stick out past the part'
}

function run() {
  v.setLayers(axis())
  if (running) return
  v.skip()
  if (running) return
  const gap = missing()
  if (gap) { go(gap.at); hint(gap.text, true); return trouble({ title: gap.at === 'weight' ? 'That weight does not work' : 'One step is missing', text: gap.text, todo: '' }, false) }
  if (result) changed()
  stop(); reset(); si = 0; running = true; auto = true; go('solving'); busy(true)
  const p = print(), center = middle(loads[0].faces)
  v.setForceCenter(center)
  const job: Job = {
    positions: part.p, fine: part.fine.positions, held: facePoints(part.topo, part.fine, held), edge: part.edge, layers: axis(), up: up(), cubes: CUBES, print: { material: p.material, walls: p.count * LINE, infill: p.infill / 100 },
    loads: loads.map(l => ({ name: l.name, pushed: facePoints(part.topo, part.fine, l.faces), force: direction(l).map(x => x * l.kg * 9.81) as [number, number, number] })), ...space(),
  }
  $('solveTitle').textContent = 'Testing it'
  const step = (t: string, k: number) => { say(t); $('solving').textContent = t; $('solveCount').textContent = cubes ? cubes.toLocaleString('en') : ''; $('solveNote').hidden = !cubes; progress(k) }
  step('Building the mesh', 0.05)
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  let since = 0, turn = 0, last = 0
  const fail = (text: string) => { const wait = finished; finished = []; stop(); reset(); redraw(undefined, true); marks(); go('use'); for (const f of wait) f.no(new Error(text)); say('The test stopped.', true); trouble(whyNot(text), !/not joined|hold|not touching/.test(text)) }
  worker.onerror = () => fail('The solver could not start in this browser.')
  worker.onmessage = (e: MessageEvent<Reply>) => {
    const m = e.data
    if (restart && m.type !== 'changed' && m.type !== 'error') { if (m.type === 'again' && m.id === restart) restart = 0; return }
    if (m.type === 'open') v.setOpen(m.open)
    else if (m.type === 'cubes') { since = performance.now(); cubes = m.count; v.showCubes(m.at, m.h, center); step(`Solving ${m.count.toLocaleString('en')} cubes`, 0.15) }
    // The solver stops when the leftover error reaches 1 part in 100,000. Each load starts again from step 1.
    else if (m.type === 'step') { if (m.i <= last) turn++; last = m.i; step(`Solving ${cubes.toLocaleString('en')} cubes${loads.length > 1 ? `, load ${turn + 1} of ${loads.length}` : ''}, step ${m.i}`, 0.15 + 0.85 * (turn + Math.min(1, Math.max(0, -Math.log10(m.residual) / 5))) / loads.length) }
    else if (m.type === 'result') { const w = worker; if (v.opening && !calm && m.result.peak >= 1) void crack(m.result, null, m.result.worst)
       setTimeout(() => { if (worker === w) show(m.result) }, calm ? 0 : Math.max(0, 1500 - (performance.now() - since))) }
    else if (m.type === 'trying') { if (m.score) seek(m.score, m.count, m.normals); else trying = 'Trying shapes…' }
    else if (m.type === 'refused') { refused = m.list; if (chosen) options() }
    else if (m.type === 'look') { const first = !compared; compared += m.pairs; if (first) firstLines = m.lines; if (result && !chosen) { v.web(m.lines); if (first && settled) comparing() } if (settled) hunting() }
    else if (m.type === 'fix') { if (m.fix.pick === 'lean') { v.ghost(null); v.web(null) } add(m.fix, `${m.fix.pick ?? ''}${m.fix.id}`, m.fix.id === 'full' ? joined(m.fix) : NAMES[m.fix.pieces[0]?.bars?.length === 1 ? 'wall' : m.fix.id]); strengthen(); if (chosen) options() }
    else if (m.type === 'round') { trying = `Removing plastic, round ${m.i} of ${m.of}…`; options() }
    else if (m.type === 'changed') { answers.get(m.id)?.(m.fix); answers.delete(m.id) }
    else if (m.type === 'done') { const n = m.tries ?? solved; $('pickedFrom').hidden = n < 2; $('pickedFrom').textContent = `Picked from ${n} designs, each one solved in full.`
      const end = () => {
        if (!result || !settled) { if (running) setTimeout(end, 100); return }
        running = false; busy(false); trying = ''; hunt(false); v.ghost(null); v.web(null); strengthen(); if (chosen) options(); $('noFix').hidden = fixes.length > 0 || (result.peak <= GOAL && !sought); roomier()
        $('noFix').textContent = room === 'same' ? 'More walls did not help enough. Try a stronger plastic or another way to print it.' : clear.size || taken.length || room === 'box' ? 'Nothing that fits in the free space helped by 10% or more.' : 'No added plastic helped by 10% or more. Try a stronger plastic or another way to print it.'
        say(!chosen && result.peak <= GOAL ? 'Done. It is already strong enough.' : chosen ? `Done. It now holds about ${num(kgOf() / chosen.cases[si].peak)} kg.` : fixes.length ? `Done. ${fixes.length} stronger version${fixes.length > 1 ? 's' : ''} ready.` : 'Done. No fix was found.')
        options(); for (const f of finished) f.yes()
        finished = []
      }
      end()
    }
    else if (m.type === 'error') fail(m.message)
  }
  ask({ type: 'job', job })
}

/** Put the best support found so far on the part, unless someone has started looking around on their own. */
function strengthen() {
  // A part that already holds twice the load needs no plastic. Offer to save some instead.
  const fine = !!result && result.peak <= GOAL
  const more = fixes.some(f => !f.whole) && (!running || !!pickBest()); $('again').hidden = !more && !fine; $('againGo').hidden = !more && !(fine && !running && !sought); $('slimGo').hidden = !fine || running; $('againGo').textContent = fine ? 'Make it stronger anyway' : 'Show the fix'; $('againGo').classList.toggle('main', !fine)
  const best = pickBest()
  if (!auto || !settled || !best || chosen || (fine && !sought)) return
  choose(best); go('change'); lookAtFix(best)
}
const DOTS = [0, 1, 2, 3].flatMap(i => Array.from({ length: 4 - i }, (_, j) => [(i + 0.33) / 4, (j + 0.33) / 4]))
/** Turn the part so you see as much of the new plastic as possible. Each direction gets a small depth picture of the part to find what is hidden. */
function lookAtFix(f: Change) {
  if (!f.patch.length || f.whole) return
  const { min, max } = bounds(f.patch), mid = min.map((a, i) => (a + max[i]) / 2), N = 112, reach = Math.hypot(...part.size) * 0.62, c = bounds(part.p), o = c.min.map((a, i) => (a + c.max[i]) / 2), body = part.fine.positions, step = 9 * Math.max(1, Math.floor(body.length / 9 / 60000)), q = f.patch
  let best = -1, from = [0.5, -0.8, 0.35]
  // A web is a drawing. It is only understood seen from the front, so look along the way it is extruded, a little from the side.
  const ways: [number, number][] = [], x = axis(), lie = up()
  if (!f.pieces.some(q => q.bars)) for (const up of [-0.3, 0.2, 0.6]) for (let a = 0; a < 8; a++) ways.push([up, (a + 0.5) * Math.PI / 4])
  else if (x === 2) for (const up of [0.86, -0.86]) for (const t of [-1.9, -1.2]) ways.push([up, t])
  else for (const back of [0, Math.PI]) for (const side of [-0.42, 0.42]) ways.push([0.26, (x === 1 ? -Math.PI / 2 : 0) + back + side])
  const dots = ways.length > 4 ? DOTS.filter((_, i) => i % 3 === 0) : DOTS
  for (const [up, t] of ways) {
    const flat = Math.sqrt(1 - up * up), d = [Math.cos(t) * flat, Math.sin(t) * flat, up], r = [-Math.sin(t), Math.cos(t), 0], w = [-Math.cos(t) * up, -Math.sin(t) * up, flat], depth = new Float32Array(N * N).fill(-1e9)
    const put = (x: number, y: number, z: number): [number, number] => { x -= o[0]; y -= o[1]; z -= o[2]; const i = Math.floor(((x * r[0] + y * r[1]) / reach + 1) / 2 * N), j = Math.floor(((x * w[0] + y * w[1] + z * w[2]) / reach + 1) / 2 * N); return [i < 0 || j < 0 || i >= N || j >= N ? -1 : i + j * N, x * d[0] + y * d[1] + z * d[2]] }
    // The part goes in as closely spaced dots. Any gap between them would let hidden plastic shine through.
    for (let i = 0; i < body.length; i += step) for (const [a, b] of dots) { const c = 1 - a - b, [k, z] = put(body[i] * c + body[i + 3] * a + body[i + 6] * b, body[i + 1] * c + body[i + 4] * a + body[i + 7] * b, body[i + 2] * c + body[i + 5] * a + body[i + 8] * b); if (k >= 0 && z > depth[k]) depth[k] = z }
    let seen = 0
    for (let i = 0; i < q.length; i += 9) {
      const e = [q[i + 3] - q[i], q[i + 4] - q[i + 1], q[i + 5] - q[i + 2]], g = [q[i + 6] - q[i], q[i + 7] - q[i + 1], q[i + 8] - q[i + 2]], cross = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]], face = cross[0] * d[0] + cross[1] * d[1] + cross[2] * d[2]; if (face <= 0) continue
      // The outline of a web tells more than its edges.
      const tells = ways.length === 4 && Math.abs(cross[x]) > 0.95 * Math.hypot(...cross) ? 4 : 1
      // Flat faces are a few large triangles, so each one is looked at in several places.
      for (const [a, b] of DOTS) { const [k, z] = put(q[i] + e[0] * a + g[0] * b, q[i + 1] + e[1] * a + g[1] * b, q[i + 2] + e[2] * a + g[2] * b); if (k >= 0 && z > depth[k] - reach * 0.015) seen += face * tells / DOTS.length }
    }
    // From a little above is the calmest view, so it wins when it shows nearly as much. A web is printed upward, so its top is the side nothing covers.
    seen *= ways.length > 4 ? up < 0 ? 0.8 : 1 : d[x] * lie > 0 ? 1.8 : 1; if (seen > best) { best = seen; from = d }
  }
  if (v.opening) v.walkTo(from, 3.4); else v.lookFrom(mid, from)
}
let firstLines: Float32Array | null = null
/** Turn to the braces being compared, once the weak spot has had its moment. */
function comparing() { if (firstLines && auto && !chosen && running) lookAtLines(firstLines); firstLines = null }
/** Pull back and turn so the lines being compared are seen from the side, not end on. */
function lookAtLines(l: Float32Array) {
  if (v.opening || !l.length) return
  let best = -1, from = [0.5, -0.8, 0.35]
  for (const up of [0.2, 0.45]) for (let a = 0; a < 12; a++) {
    const t = (a + 0.5) * Math.PI / 6, flat = Math.sqrt(1 - up * up), d = [Math.cos(t) * flat, Math.sin(t) * flat, up]; let sum = 0
    for (let i = 0; i < l.length; i += 7) { const e = [l[i + 3] - l[i], l[i + 4] - l[i + 1], l[i + 5] - l[i + 2]], n = Math.hypot(...e) || 1, along = (e[0] * d[0] + e[1] * d[1] + e[2] * d[2]) / n; sum += n * Math.sqrt(Math.max(0, 1 - along * along)) }
    // The front, as the opening shows it, wins when both sides are equal.
    if (d[1] < 0) sum *= 1.05; if (sum > best) { best = sum; from = d }
  }
  const { min, max } = bounds(part.p); v.lookFrom(min.map((a, i) => (a + max[i]) / 2), from)
}
/** The search already picked the version that needs the least plastic. */
const pickBest = () => fixes.find(f => f.pick === 'lean') ?? (running ? null : fixes.find(f => !f.whole) ?? null)

let bestTry: Score | null = null, lastShape = 0
/** While the search runs, show each shape it tries on the part, and the best one so far. */
function seek(q: Score, n: number, normals?: Float32Array) {
  if (!result) return
  const reach = (s: Score) => s.peak <= GOAL, better = !bestTry || (reach(q) !== reach(bestTry) ? reach(q) : reach(q) ? q.grams < bestTry.grams : q.peak < bestTry.peak)
  if (better) bestTry = q
  solved = n; hunting()
  const dot = document.createElement('i'); dot.style.setProperty('--x', String(Math.min(1, q.peak / Math.max(1, result.peak)))); dot.className = reach(q) ? 'ok' : ''; $('huntDots').append(dot)
  // On the first screen, only a better shape is shown, and long enough to see it.
  if (!chosen && settled && !breaking && (!v.opening || (better && performance.now() - lastShape > 900))) { lastShape = performance.now(); v.ghost(q.added.length ? q.added : null, normals) }
}
/** How many ways to brace the part were compared, and how many shapes were solved in full. */
let compared = 0, solved = 0
/** Simple fixes at the crack that cannot be used on this part. */
let refused: { id: Fix['id']; why: Why }[] = []
function hunting() {
  hunt(true); const a = compared ? `${compared.toLocaleString('en')} ways to brace it compared. ` : ''
  $('huntText').textContent = a + (bestTry ? `${solved} shape${solved > 1 ? 's' : ''} solved in full. Best light one so far holds ${num(worstKg() / bestTry.peak)} kg with ${num(bestTry.grams)} g more plastic.` : 'Solving the best ones in full.')
}
const worstKg = () => loads[result!.worst].kg
function hunt(on: boolean) { $('hunt').hidden = !on; if (!on) { bestTry = null; compared = solved = 0; $('huntDots').replaceChildren() } }

function add(f: Fix, key: string, label: string): Change {
  const c = { ...f, key, label }, old = fixes.findIndex(q => q.key === key || (!!f.pick && q.pick === f.pick))
  if (old >= 0) { const was = fixes.splice(old, 1)[0]; if (was === chosen) { fixes.push(c); choose(c, true); fixes.pop() } }
  fixes.push(c); fixes.sort((a, b) => Number(a.whole) - Number(b.whole) || Number(b.pick === 'lean') - Number(a.pick === 'lean') || Number(b.pick === 'mid') - Number(a.pick === 'mid') || Number(b.pick === 'strong') - Number(a.pick === 'strong') || a.peak - b.peak)
  if (!c.whole && c.patch.length) { const mine = part; setTimeout(() => { if (part === mine) v.rootsOf(patchOf(c)) }, 60) }
  return c
}

/** Ask the solver for one more version. It keeps the solved part in memory. */
function extra(m: { type: 'change'; kind: Kind; ask: Ask } | { type: 'lighter' }): Promise<Fix | null> {
  const id = ++count
  return new Promise(done => { answers.set(id, done); ask({ ...m, id }) })
}
async function lighter(): Promise<Change | null> {
  if (light === 'done') return fixes.find(f => f.whole) ?? null
  if (light !== 'no') return null
  const mine = result
  light = 'busy'; trying = 'Removing plastic…'; options(); say('Removing plastic where stress is lowest.')
  const f = await extra({ type: 'lighter' })
  if (result !== mine) return null
  trying = ''; light = f ? 'done' : 'none'; options()
  const c = f && add(f, 'lighter', 'Lighter version')
  say(c ? `Lighter version ready: ${num(-c.grams)} g less plastic.` : 'No plastic worth removing at this load.')
  if (c) { choose(c); go('change') }
  return c
}

/** Stress at the top of the scale: the highest away from the held faces, over every load, so colors stay comparable. */
function topStress(r: Result) {
  const n = part.fine.positions.length / 3; let top = 0
  for (const c of r.cases) { const near = c.spots[0]?.use ?? 1; for (let i = 0; i < n; i++) if (c.use[i] <= near) top = Math.max(top, mises(c.stress, i * 6)) }
  return top
}

function show(r: Result) {
  result = r; si = r.worst; startPeak = 0; progress(null); say('Found the weak spot. Looking for the best fixes.')
  spot = shown().spots[0] ?? null; findSpot(); arrows()
  topMpa = topStress(r); v.setTop(topMpa); v.setMode(mode)
  v.showResult(shown(), shown().peak, shown().biggestMove, () => {
    if (result !== r) return
    $('loadbar').hidden = false; $('tag').hidden = !!chosen
    legend(); scale(); setLoad(kgOf()); if (spot && !v.opening && turned === null) v.lookAt(spot.at, spot.normal)
    // On the first screen the part really breaks before the fix goes on. Otherwise, leave a moment to see the problem.
    if (v.opening && !calm && shown().peak >= 1) void breakFirst(r)
    else setTimeout(() => { if (result === r) { settled = true; strengthen(); comparing() } }, calm ? 0 : v.opening ? 3400 : 1900)
  })
  report(); go(setting() && !v.opening ? now : 'results')
}

/** Look at another load. Each one was solved on its own. */
function showCase(i: number) {
  stand(); si = i; const c = shown(), keep = chosen
  spot = c.spots[0] ?? null; findSpot(); arrows()
  v.scaleTo(c, c.peak, c.biggestMove)
  if (keep) { chosen = null; choose(keep, true) } else { v.preview(c, null, c, true); v.mix.x = 1 }
  scale(); setLoad(kgOf()); legend(); report(); if (spot && !keep) v.lookAt(spot.at, spot.normal)
}

/** Spot results use the same averaged peak as the verdict, so one spot never shows two numbers. */
const used = (s: Spot) => s.use / shown().spots[0].use * shown().peak
const stressAt = () => mises(shown().stress, spotVertex * 2)
const table = (rows: [string, string][]) => rows.map(([a, b]) => `<tr><th>${a}</th><td>${b}</td></tr>`).join('')
function report() {
  if (!result) return
  const r = shown(), x = r.peak, kg = kgOf(), mat = print().material
  $('cases').hidden = loads.length < 2
  $('cases').innerHTML = loads.map((l, i) => `<button data-case="${i}" aria-pressed="${i === si}">${safe(l.name)}</button>`).join('')
  $('problem').textContent = problem(); $('problemTitle').textContent = x >= GOAL ? 'What is wrong' : 'Why it holds'
  $('matNote').hidden = !mat.note; $('matNote').textContent = mat.note ?? ''
  $('verdict').textContent = x >= 1 ? 'It would break' : x >= GOAL ? 'It only just holds' : 'It holds'
  $('holds').innerHTML = `${num(kg / x)}<small> kg</small>`; $('score').className = `score ${x >= 1 ? 'bad' : x >= GOAL ? 'close' : 'good'}`
  $('why').textContent = `is where it breaks. You need ${num(kg)} kg.${spot?.cause === 'layers' ? ' The printed layers pull apart at the marked spot.' : ''}`
  $('table').innerHTML = table([
    ['Load', `${num(kg)} kg`], ['Stress at the spot', `${num(spot ? stressAt() : topMpa)} MPa`], ['Used of limit', pct(x)], ['Estimated limit', `about ${num(kg / x)} kg`], ['Most movement', mm(r.biggestMove)], ['Weight', `${num(result.grams)} g`],
    ...(spot ? [['Thickness at spot', mm(spot.thickness)], ['Position', where(spot.at)]] as [string, string][] : []),
  ])
  turns()
}

/** Why it breaks there, from the test itself: how thick the part is, how far aside the weight sits and how hard that spot works. */
function problem() {
  const c = shown(), x = c.peak, l = loads[si], s = c.spots[0], kg = kgOf(), name = print().material.name
  if (!s) return ''
  // Only the distance across the push turns it into a lever.
  const d = direction(l), to = middle(l.faces).map((p, a) => p - s.at[a]), along = to.reduce((n, t, a) => n + t * d[a], 0), aside = Math.hypot(...to.map((t, a) => t - along * d[a]))
  const why = aside > s.thickness * 2 ? `The weight sits ${mm(Math.round(aside))} to the side of the marked spot, so it bends the part there like a lever. The part is ${mm(s.thickness)} thick at that spot.` : `The force passes through the marked spot, where the part is ${mm(s.thickness)} thick.`
  const split = s.cause === 'layers' ? ' It pulls the printed layers apart, the weakest way to load a print.' : ''
  return `${why}${split} ${x >= 1 ? `That is ${pct(x)} of what this ${name} print can take, so it breaks at ${num(kg / x)} kg, before your ${num(kg)} kg.` : x >= GOAL ? `That is ${pct(x)} of what this ${name} print can take. It holds, with little to spare.` : `That is only ${pct(x)} of what this ${name} print can take, so nothing needs fixing.`}`
}
/** What the fix does about it, and what that bought. */
function solution(f: Change) {
  const c = f.cases[si], kg = kgOf(), how = braced(f) ? whyBrace(f) : { rib: 'A curved rib braces the corner that was weakest.', ribs: 'Two thin curved ribs brace the corner that was weakest.', corner: 'Rounding the corner lets the force turn gently.', thicken: 'The wall gets thicker around the weak spot.', pad: 'The wall gets thicker right where it cracks.', wall: '', strut: '', web: '', full: `Pieces added: ${f.pieces.map(q => NAMES[q.id].toLowerCase()).join(', then ')}.`, grow: 'A smooth layer, thickest where the part works hardest.', walls: 'The shape stays the same. Only the print changes.', lighter: `It then works at ${pct(f.peak)} of its limit. It only knows this load, so check that nothing you need is gone.` }[f.id]
  return `${how}${f.whole ? '' : ` The hardest working spot goes from ${pct(shown().peak)} to ${pct(c.peak)} of the limit, so it holds ${num(kg / c.peak)} kg instead of ${num(kg / shown().peak)} kg, for ${grams(f.grams)} of plastic.`}${!f.whole && f.peak > GOAL * 1.12 ? f.pick === 'lean' ? ' That is the best found, but still less than twice your weight.' : ' It still holds less than twice your weight.' : ''}`
}

// ---- Best way to print it: the same part laid down three ways, each with its own breaking weight.
let turned: number | null = null, drawnTurns = ''
/** The shape on screen, and how each way of laying it down would print. Worked out once for each version. */
const laidShapes = new WeakMap<object, { p: Float32Array; laid: Laid[]; key: number }>()
let shapes = 0
function laidNow() {
  const f = chosen?.patch.length ? chosen : null, old = laidShapes.get(f ?? part); if (old) return old
  let p = part.p
  if (f) { if (f.whole) p = f.patch; else if (f.solid) p = f.solid; else { p = new Float32Array(part.p.length + f.patch.length); p.set(part.p); p.set(f.patch, part.p.length) } }
  const got = { p, key: ++shapes, laid: f ? part.laid.map(({ axis, sign }) => ({ axis, sign, ...supports(p, { axis, sign }) })) : part.laid }
  laidShapes.set(f ?? part, got); return got
}
function turns() {
  if (!result || v.opening) return
  const { p, laid, key } = laidNow(), kg = kgOf(), { all, best } = ways(laid, (chosen ? chosen.cases[si] : shown()).layerPeaks, part.size, part.volume, axis()), mine = all[axis()], order = [best, ...all.filter(w => w !== best).sort((a, b) => a.use - b.use)], high = kg / Math.min(...all.map(w => w.use)), holds = (w: Way) => num(kg / w.use)
  // The panel sits near the top of the result, whichever of the two is open.
  const box = $('turns'), home = now === 'change' ? $('optionsTitle') : $('matNote').closest('details')!; if (box.nextElementSibling !== home) home.before(box)
  box.hidden = false
  const id = `${key}|${si}|${order.map(w => `${w.axis}${holds(w)}`)}`
  if (id !== drawnTurns) {
    drawnTurns = id; const had = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('#lies button')?.dataset.way
    $('lies').innerHTML = order.map(w => `<button data-way="${w.axis}"><canvas width="216" height="168" aria-hidden="true"></canvas><b>${w.name}</b><strong>${holds(w)}<small> kg</small></strong><i style="--k:${kg / w.use / high}"></i><span>${w.free ? 'No supports' : 'Needs supports'}</span></button>`).join('')
    order.forEach((w, i) => drawLaid($('lies').children[i].firstElementChild as HTMLCanvasElement, p, w))
    if (had) $('lies').querySelector<HTMLElement>(`[data-way="${had}"]`)?.focus()
  }
  for (const b of $('lies').children as unknown as HTMLElement[]) { const a = +b.dataset.way!; b.setAttribute('aria-pressed', String(a === (turned ?? mine.axis))); b.classList.toggle('best', a === best.axis) }
  const look = turned !== null ? all[turned] : best, worst = order.reduce((a, b) => b.use > a.use ? b : a), low = look.name.toLowerCase(), more = kg / look.use - kg / mine.use
  $('turnsText').textContent = look !== mine ? `${look.name}, it holds ${Math.abs(more) * look.use < kg * 0.03 ? 'about the same' : `${holds(look)} kg instead of ${holds(mine)} kg`}. ${look.free ? 'It prints without supports.' : 'It needs supports.'}`
    : mine === best ? `${best.name} is best, and it is already set.${worst.use > best.use * 1.12 ? ` ${worst.name}, it would hold only ${holds(worst)} kg.` : ''}` : `This is how it is set now. ${best.name} is better.`
  $('turnsGo').hidden = look === mine; $('turnsGo').textContent = `Print it ${low}`; $('turnsGo').dataset.way = String(look.axis); $('turnsGo').classList.toggle('main', look === best)
}
/** Stand the part up again before something else is shown on it. */
function stand() { if (turned === null) return; turned = null; v.setLayers(axis()); v.tilt(null); turns() }
$('lies').onclick = e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-way]'); if (!b || !result) return
  const a = +b.dataset.way!; auto = false; if (breaking) whole2(true); if (v.compare) compare(false); v.ghost(null)
  // A second tap stands it up again.
  if (turned === a) return stand()
  turned = a; v.setLayers(a); v.tilt(part.laid[a]); turns(); say(`Printed ${wayName(part.laid[a], part.size).toLowerCase()}. The dark lines show how its layers would lie.`)
}
/** Print it that way in the 3D view, then test it again. */
$('turnsGo').onclick = () => {
  const a = $('turnsGo').dataset.way!, name = wayName(part.laid[+a], part.size).toLowerCase(), mine = part
  stop(); reset(); $<HTMLSelectElement>('layers').value = a; go('solving'); $('solveTitle').textContent = 'Printing it'; $('solving').textContent = `${name[0].toUpperCase()}${name.slice(1)}, then it gets tested again.`; $('solveCount').textContent = ''; $('solveNote').hidden = true; say(`Printing it ${name}.`)
  redraw(() => { if (part === mine && !running && !result && now === 'solving') run() }); marks()
}

function legend() {
  if (!result) return
  $('legend').hidden = false; $('legend').classList.toggle('plain', mode === 'light'); $<HTMLSelectElement>('colors').value = mode
  if (!$('ramp').children.length) $('ramp').innerHTML = Array.from({ length: STEPS }, (_, i) => `<i style="background:${rampColor(STEPS - 1 - i)};animation-delay:${(STEPS - i) * 25}ms"></i>`).join('')
  $('ticks').innerHTML = [4, 3, 2, 1, 0].map(i => `<li>${mode === 'stress' ? i ? num(topMpa * i / 4) : '0' : `${i * 25}%`}</li>`).join('')
  const k = v.bendScale; $('tBend').textContent = v.bend ? `Bending ×${k >= 10 ? Math.round(k) : k.toFixed(1)}. Turn off` : 'Show bending'; $('tBend').setAttribute('aria-pressed', String(v.bend))
}

/** Follow the marked spot as the part bends. */
function findSpot() {
  if (!spot) return
  let best = Infinity; const p = part.fine.positions
  for (let i = 0; i < p.length; i += 3) { const d = (p[i] - spot.at[0]) ** 2 + (p[i + 1] - spot.at[1]) ** 2 + (p[i + 2] - spot.at[2]) ** 2; if (d < best) { best = d; spotVertex = i } }
}

let startPeak = 0
/** Share of the limit for the shape on screen while it changes from one version to the next. */
const shownPeak = () => { const k = Math.min(1, Math.max(0, v.mix.x)); return startPeak ? startPeak + (peak() - startPeak) * k : peak() }
const peak = () => chosen?.cases[si].peak ?? shown().peak
let topKg = 1, current = 0
function scale() {
  const kg = kgOf()
  topKg = Math.max(kg * 1.5, Math.min(kg / shown().peak * 1.3, kg * 12))
  if (chosen) topKg = Math.max(topKg, Math.min(kg / peak() * 1.12, kg * 12))
  const lim = kg / peak(), l = $('limitMark'); l.hidden = lim > topKg
  l.style.left = `calc(6px + (100% - 12px) * ${lim / topKg})`; l.firstElementChild!.textContent = `Limit ${num(lim)} kg`
}
function setLoad(k: number) {
  const kg = kgOf()
  current = k
  $<HTMLInputElement>('load').value = String(k / topKg * 1000)
  v.load.to = k / kg
  $('loadKg').textContent = `${num(k)} kg`
  const tag = $('labels').children[tags.findIndex(t => t.load === si)]?.firstElementChild
  if (tag && result) { tag.children[0].textContent = `${loads.length > 1 ? `${loads[si].name}: ` : ''}${num(k)} kg`; tag.children[1].textContent = `${num(k * 9.81)} N, ${way(loads[si].dir)}` }
  const u = k / kg * peak()
  $('loadState').textContent = u >= 1 ? 'Over the limit' : `${pct(u)} of limit`
  $('loadbar').classList.toggle('over', u >= 1)
  if (v.compare && chosen) for (const [id, name, p] of [['sideA', 'Before', shown().peak], ['sideB', 'After', peak()]] as const) { const x = k / kg * p, html = `<span>${name}</span><b>${num(kg / p)} kg</b><em>${x >= 1 ? 'Over the limit' : `${pct(x)} used`}</em>`; if ($(id).innerHTML !== html) $(id).innerHTML = html; $(id).classList.toggle('over', x >= 1) }
}
function play(on: boolean) { playing = on; $('play').innerHTML = icons[on ? 'pause' : 'play']; $('play').setAttribute('aria-label', on ? 'Pause' : 'Play the load') }

// ---- One tap picks the sides for the usual ways to use a part.
let peek: { held: Set<number>; pushed: Set<number> } | null = null
const USE_ART: Record<Use['id'], string> = {
  wall: '<path class="w" d="M12 6V58M12 14 5 21M12 25 5 32M12 36 5 43M12 47 5 54"/><path class="p" d="M12 22H54V31H22V50H12Z"/><path class="a" d="M42 4V17M36.500 11.500 42 17 47.500 11.500"/>',
  table: '<path class="w" d="M5 53H67M14 53 8 60M27 53 21 60M40 53 34 60M53 53 47 60"/><path class="p" d="M18 53 24 27H48L54 53Z"/><path class="a" d="M36 5V21M30.500 15.500 36 21 41.500 15.500"/>',
  hang: '<path class="w" d="M10 9H62M20 9 26 2M33 9 39 2M46 9 52 2"/><path class="p" d="M31 9H41V26C54 28 54 47 38 47 30 47 26 42 26 36H34C34 41 44 40 43 35 42 32 31 33 31 26Z"/><path class="a" d="M37 50V62M31.500 56.500 37 62 42.500 56.500"/>',
  pull: '<path class="p" d="M20 24H52V40H20Z"/><path class="a" d="M55 32H68M62.500 26.500 68 32 62.500 37.500M17 32H4M9.500 26.500 4 32 9.500 37.500"/>',
}
function showUses() {
  $('uses').innerHTML = part.uses.map(u => `<button data-use="${u.id}" aria-pressed="${part.use === u.id}"><svg viewBox="0 0 72 64" aria-hidden="true">${USE_ART[u.id]}</svg><b>${u.name}</b><span>${u.text}</span></button>`).join('')
  $('byHand').textContent = part.uses.length ? 'None of these. I will click the sides' : 'Click the sides'
  for (const b of $('uses').children) { const u = part.uses.find(q => q.id === (b as HTMLElement).dataset.use)!, look = (on: boolean) => { peek = on ? { held: new Set(u.held), pushed: new Set(u.pushed) } : null; marks() }; (b as HTMLElement).onpointerenter = e => { if (e.pointerType !== 'touch') look(true) }; (b as HTMLElement).onpointerleave = () => { if (peek) look(false) }; (b as HTMLElement).onfocus = () => { if (b.matches(':focus-visible')) look(true) }; (b as HTMLElement).onblur = () => { if (peek) look(false) } }
}
$('uses').onclick = e => {
  const u = part.uses.find(q => q.id === (e.target as HTMLElement).closest<HTMLElement>('[data-use]')?.dataset.use); if (!u) return
  const kg = loads[0].kg; peek = null; part.use = u.id; held = new Set(u.held); loads = [{ ...fresh(), name: 'Load 1', faces: new Set(u.pushed), dir: u.dir, kg }]; li = 0; fill(); changed(); view('weight')
}

// ---- Breaking the part at its weak spot.
let breaking = false, snapper: Worker | null = null, asked = 0
const cracks = new Map<string, Promise<Snap | null>>(), waiting = new Map<number, (s: Snap | null) => void>()
/** Where and how the part breaks. It is worked out beside the page and kept, so a second look is instant. */
function crack(r: Result, f: Change | null, load: number): Promise<Snap | null> {
  const key = `${count}|${f?.key ?? ''}|${load}`, old = cracks.get(key); if (old) return old
  const c = r.cases[load], fields = f ? f.cases[load].fields : c, q = part.fine.positions, extra = f?.patch.length ? f.patch : null, more = f && extra ? f.cases[load].patchFields : null, first = c.spots[0], top = f ? f.cases[load].peak : c.peak
  let at = first?.at, from: Fields = fields, i = 0
  if (!at || f) { let best = -1; for (const [w, p] of [[f?.whole ? null : fields, q], [more, extra]] as const) if (w && p) for (let k = 0; k < w.use.length; k++) if (w.use[k] <= top * 1.001 && w.use[k] > best) { best = w.use[k]; from = w; i = k; at = [p[k * 3], p[k * 3 + 1], p[k * 3 + 2]] } }
  else { let best = Infinity; for (let k = 0; k < q.length; k += 3) { const d = (q[k] - at[0]) ** 2 + (q[k + 1] - at[1]) ** 2 + (q[k + 2] - at[2]) ** 2; if (d < best) { best = d; i = k / 3 } } }
  const both = extra && !f!.whole ? new Float32Array(q.length + extra.length) : null; if (both) { both.set(q); both.set(extra!, q.length) }
  const xyz = (s: Set<number>) => { const a = facePoints(part.topo, part.fine, s), out = new Float32Array(a.length / 7 * 3); for (let k = 0; k < a.length / 7; k++) for (let n = 0; n < 3; n++) out[k * 3 + n] = a[k * 7 + n]; return out }
  const job: SnapJob = { part: f ? f.whole ? f.patch : f.solid ?? part.p : part.p, at: at ?? middle(held), stress: Array.from(from.stress.subarray(i * 6, i * 6 + 6)), layers: !f && first?.cause === 'layers' ? axis() : undefined, thick: first?.thickness ?? Math.hypot(...part.size) * 0.06, held: xyz(held), pushed: xyz(loads[load].faces), known: both ?? (f?.whole ? f.patch : q), fresh: f?.whole ? Infinity : q.length / 3, edge: part.edge }
  if (!snapper) { snapper = new Worker(new URL('./snapper.ts', import.meta.url), { type: 'module' }); snapper.onmessage = (e: MessageEvent<{ id: number; snap: Snap | null }>) => { waiting.get(e.data.id)?.(e.data.snap); waiting.delete(e.data.id) }; snapper.onerror = () => { for (const f of waiting.values()) f(null); waiting.clear(); snapper = null } }
  const id = ++asked, out = new Promise<Snap | null>(done => waiting.set(id, done)).then(s => { if (s && f?.whole) for (const p of [s.stay, s.fall]) for (let k = 0; k < p.from.length; k++) p.from[k] += q.length / 3; return s })
  snapper.postMessage({ id, job }); cracks.set(key, out); return out
}
const snapText = () => { for (const b of all('[data-snap]')) { b.lastElementChild!.textContent = breaking ? 'Put it back' : b.id === 'snap1' ? 'Watch it break' : 'Break it'; b.setAttribute('aria-pressed', String(breaking)) } }
/** Put it back together. now: at once, because something else is about to be shown. */
function whole2(now = false) {
  if (!breaking) return
  breaking = false; snapText(); document.body.classList.remove('breaking'); $('stage').classList.remove('snapped'); $('huge').textContent = ''
  const end = () => { if (result && !breaking) { $('labels').hidden = false; $('tag').hidden = false; setLoad(kgOf()) } }
  v.mend(now, end)
}
const big = (t: string, size = false) => { const h = $('huge'); if (size) { h.style.fontSize = '200px'; h.textContent = t; const q = document.createRange(); q.selectNodeContents(h); h.style.fontSize = `${Math.min(200 * $('stage').clientWidth * 0.9 / q.getBoundingClientRect().width, $('stage').clientHeight * 0.62)}px` } h.textContent = t }
/** Raise the weight until the part gives way. */
async function breakIt() {
  if (!result || v.opening) return
  if (breaking) return whole2()
  if (v.compare) compare(false)
  stand()
  const r = result, f = chosen, limit = kgOf() / peak(), load = si, still = () => breaking && result === r && chosen === f && si === load
  auto = false; breaking = true; snapText(); v.home(); play(false); document.body.classList.add('breaking'); big(`${num(limit)} kg`, true); $('tag').hidden = true; v.ghost(null)
  say('Adding weight until it breaks.')
  const plan = crack(r, f, load)
  await new Promise<void>(done => v.animate(2.1, k => { if (!still()) return; const kg = limit * (1 - (1 - k) ** 1.7); setLoad(kg); v.load.x = v.load.to; v.load.v = 0; big(`${num(kg)} kg`) }, done))
  const q = await plan; if (!still()) return
  if (!q) { whole2(); return hint('This shape does not come apart in two pieces.', true) }
  $('labels').hidden = true; $('stage').classList.add('snapped'); $('loadState').textContent = 'It broke'
  if (!calm) $('huge').animate([{ scale: 1.1 }, { scale: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' })
  v.snap(q, direction(loads[si]), middle(loads[si].faces), () => {}); say(`It broke at about ${num(limit)} kg.`)
}
/** The first screen: it breaks, comes back together, and then gets its fix. */
async function breakFirst(r: Result) {
  const here = () => result === r, on = () => { if (here() && !settled) { settled = true; setLoad(kgOf()); strengthen() } }, limit = kgOf() / shown().peak, load = si
  setLoad(limit)
  const [q] = await Promise.all([Promise.race([crack(r, null, load), new Promise<null>(done => setTimeout(() => done(null), 6000))]), new Promise<void>(done => v.animate(1.5, () => {}, done))])
  if (!here()) return
  if (!q || !v.opening) return on()
  v.snap(q, direction(loads[load]), middle(loads[load].faces), () => v.animate(1.1, () => {}, () => { if (here()) v.mend(false, on) }))
}
for (const b of all('[data-snap]')) { b.insertAdjacentHTML('afterbegin', icons.snap); b.onclick = () => void breakIt() }

// ---- Before and after: one picture, with a divider to drag.
let dragging = false
function divide(x: number) { v.split = Math.min(0.97, Math.max(0.03, x)); $('stage').style.setProperty('--split', `${v.split * 100}%`); $('split').setAttribute('aria-valuenow', String(Math.round(v.split * 100))) }
$('split').onpointerdown = e => { dragging = true; $('split').setPointerCapture(e.pointerId); e.preventDefault(); $('split').focus({ preventScroll: true }) }
$('split').onpointermove = e => { if (dragging) { const r = $('stage').getBoundingClientRect(); divide((e.clientX - r.left) / r.width) } }
$('split').onpointerup = $('split').onpointercancel = () => { dragging = false }
$('split').onkeydown = e => { const d = { ArrowLeft: -0.03, ArrowRight: 0.03, Home: -1, End: 1 }[e.key]; if (d) { e.preventDefault(); divide(v.split + d) } }

const joined = (f: Fix) => { const all = f.pieces.map(q => NAMES[q.id].toLowerCase()), t = all.length > 1 && all.every(a => a === all[0]) ? `${['', '', 'two', 'three', 'four'][all.length] ?? all.length} ${all[0]}s` : all.join(' + '); return t[0].toUpperCase() + t.slice(1) }
const NAMES = { rib: 'Support rib', ribs: 'Two ribs', corner: 'Rounded corner', thicken: 'Thicker wall', pad: 'Smooth pad at the crack', wall: 'Cross brace', strut: 'Angled strut', full: 'Supports', grow: 'Shaped layer', lighter: 'Lighter version', walls: 'More printed walls', web: 'Truss' }
const patchOf = (f: Change) => ({ p: f.patch, f: f.cases[si].patchFields, at: f.at, whole: f.whole, open: f.open, normals: f.normals, soft: f.pieces?.some(q => q.id === 'grow' || q.id === 'pad'), seeds: f.pieces?.flatMap(q => q.bars ?? [q]).map(q => ({ at: q.at, edge: q.edge, arms: q.arms, from: q.from, to: q.to, box: [q.size, q.wide] })) })
function compare(on: boolean) {
  if (on) { stand(); if (breaking) whole2(true) }
  if (on && !chosen) { if (!fixes.length) return; choose(fixes[0]); go('change') }
  if (on !== v.compare) { v.compare = on; if (result && chosen) v.preview(chosen.cases[si].fields, patchOf(chosen), shown(), true) }
  $('labels').hidden = on; $('tag').hidden = on || !result; $('compare2').setAttribute('aria-pressed', String(on)); document.body.classList.toggle('comparing', on); $('sides').hidden = !on
  if (on) { setLoad(current); if (calm) divide(0.5); else v.animate(1.1, k => { if (v.compare && !dragging) divide(1 - 0.5 * (k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2)) }) }
}
/** The same steps without page code, for the report and the assistant. Each line of a truss gets a line of its own. */
function plainSteps(f: Change) {
  return stepsFor(f).map(t => { const o = document.createElement('div'); o.innerHTML = t; const at = [...o.querySelectorAll('th')].map(h => h.textContent!.replace(/^(From|To) /, '')); for (const w of o.querySelectorAll('table')) w.replaceWith([...w.querySelectorAll('tbody tr')].map(q => { const [from, to, wide] = [...q.children].map(c => c.textContent); return `\nFrom ${at[0]} = ${from} to ${to}, ${wide} wide` }).join('')); return o.textContent! })
}
function stepsFor(f: Change) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]
  for (let i = 0; i < f.patch.length; i++) { lo[i % 3] = Math.min(lo[i % 3], f.patch[i]); hi[i % 3] = Math.max(hi[i % 3], f.patch[i]) }
  const legs = (q: Fix['pieces'][number]) => `draw a line ${mm(q.legs[0])} long on one wall and ${mm(q.legs[1])} on the other. Join the ends with ${q.dip && q.dip < 0.5 ? `an arc that passes ${mm(q.legs[0] * q.dip)} and ${mm(q.legs[1] * q.dip)} from the corner` : 'a straight line'}`
  // A cross brace is drawn on the side that lies on the printer, or on the floor it stands on.
  const a = axis(), [i, j] = a === 0 ? [1, 2] : a === 1 ? [0, 2] : [0, 1], XYZ = 'XYZ', pt = (p: number[]) => `${XYZ[i]} ${p[i].toFixed(1)}, ${XYZ[j]} ${p[j].toFixed(1)}`
  const brace = (q: Fix['pieces'][number]) => q.id === 'wall'
    ? `Sketch on a plane at ${XYZ[a]} ${+(q.base! * up()).toFixed(1) || 0}. Draw a line from ${pt(q.from!)} to ${pt(q.to!)}, ${mm(q.legs[0])} long, and make it ${mm(q.size)} thick, half on each side. Extrude it ${mm(q.wide)}, join it, and fillet both ends with ${mm(q.legs[1])}.`
    : `Draw a line from ${where(q.from!)} to ${where(q.to!)}, ${mm(q.legs[0])} long. Sweep a ${mm(q.size)} × ${mm(q.wide)} rectangle along it, join it, and fillet both ends with ${mm(q.legs[1])}.`
  const web = (q: Fix['pieces'][number]) => [`Sketch on a plane at ${XYZ[a]} ${+q.base!.toFixed(1) || 0}. Insert the sketch file, or draw ${q.bars!.length === 1 ? 'this line' : 'these lines'} and give each its width, half on each side. Run the ends into the part.<table class="arms"><thead><tr><th>From ${XYZ[i]}, ${XYZ[j]}</th><th>To ${XYZ[i]}, ${XYZ[j]}</th><th>Width</th></tr></thead>${q.bars!.map(b => `<tr><td>${b.from![i].toFixed(1)}, ${b.from![j].toFixed(1)}</td><td>${b.to![i].toFixed(1)}, ${b.to![j].toFixed(1)}</td><td>${mm(b.size)}</td></tr>`).join('')}</table>`, `Extrude ${mm(q.size)} toward ${XYZ[a]}+ and join. Fillet the inside corners with ${mm(q.bars![0].legs[1])}.`]
  const piece = (q: Fix['pieces'][number]): string | string[] => q.bars ? web(q) : q.id === 'wall' || q.id === 'strut' ? brace(q) : q.id === 'pad' ? `At ${where(q.at)}, thicken the wall by ${mm(q.size)} and fade it out over about ${mm(q.legs[0])}.` : q.id === 'grow' ? `Add the shaped layer around ${where(q.at)}. It has no simple size, so import the downloaded part.` : q.id === 'walls' ? `Set Walls to ${q.size} in your slicer.` : q.id === 'rib' ? `In the corner at ${where(q.at)}, ${legs(q)}. Extrude it ${mm(q.wide)}${q.side ? ', starting from the side that lies on the printer' : ', centered'}.`
    : q.id === 'ribs' ? `In the corner at ${where(q.at)}, ${legs(q)}. Extrude it ${mm(q.wide)} in from each side of the part, so there are two ribs.`
    : q.id === 'corner' ? `Fillet the corner at ${where(q.at)} with a radius of ${mm(q.size)}.` : `At ${where(q.at)}, press-pull ${q.wide > 1 ? 'the face and the one behind it' : 'the face'} out by ${mm(q.size)}, over about ${mm(q.legs[0])}. Slope the ends.`
  const pieces = f.pieces.flatMap(piece)
  return [...{
    rib: pieces, ribs: pieces, corner: pieces, thicken: pieces, pad: pieces, wall: pieces, strut: pieces, web: pieces, full: pieces, walls: [],
    grow: ['Print the downloaded part as it is, or import it beside yours as a guide.', `The new layer covers X ${lo[0].toFixed(0)} to ${hi[0].toFixed(0)}, Y ${lo[1].toFixed(0)} to ${hi[1].toFixed(0)}, Z ${lo[2].toFixed(0)} to ${hi[2].toFixed(0)}.`],
    lighter: ['Export this version and import it over your part as a guide.', 'Cut pockets where the new part dips in. Keep the held and pushed faces as they are.'],
  }[f.id], 'Open the new model here and solve again.']
}
/** The three main choices: the least plastic, the most strength, and a good middle. The same cards are on the first screen and in the panel. */
const CHOICES = [['lean', 'Lightest'], ['mid', 'Balanced'], ['strong', 'Strongest']] as const
let drawnChoices = ''
function choices() {
  const found = CHOICES.map(([pick, name]) => ({ name, pick, f: fixes.find(f => f.pick === pick) })), kg = (f: Change) => worstKg() / f.peak, top = Math.max(1e-9, ...found.map(q => q.f ? kg(q.f) : 0))
  const html = !result || !found[0].f ? '' : found.map(({ name, pick, f }) => f
    ? `<button data-fix="${f.key}" aria-pressed="${f === chosen}"><b>${name}</b><strong>${num(kg(f))}<small> kg</small></strong><i style="--k:${kg(f) / top}"></i><span>+${num(f.grams)} g plastic</span></button>`
    : running && pick === 'strong' ? `<p><b>${name}</b><span>Still testing</span></p>` : '').join('')
  if (html === drawnChoices) return; drawnChoices = html
  for (const id of ['choices', 'openChoices']) { const old = document.activeElement?.closest(`#${id}`) ? (document.activeElement as HTMLElement).dataset.fix : ''; $(id).innerHTML = html; $(id).hidden = !html; if (old) $(id).querySelector<HTMLElement>(`[data-fix="${old}"]`)?.focus() }
}
/** Every other version found, as rows to pick from. Next to a brace they are the fixes most people would try first, on the same scale. */
function options() {
  choices()
  const best = fixes.find(f => f.pick === 'lean'), versus = !!best && braced(best), kg = (f: Change) => kgOf() / f.cases[si].peak, plain = kgOf() / (result ? shown().peak : 1)
  const rest = fixes.filter(f => !f.pick && (!f.key.startsWith('extra') || f === chosen)), rows = versus ? [...rest.filter(f => !f.whole), ...rest.filter(f => f.whole)] : rest, top = Math.max(1e-9, ...fixes.map(kg))
  const what = (f: Change) => f.whole ? 'Less plastic' : f.id === 'walls' ? 'No CAD needed' : f.id === 'corner' ? 'A rounded corner' : f.id === 'thicken' || f.id === 'pad' ? 'A thicker wall' : 'Another shape', bar = (n: number) => versus ? `<u style="--k:${n / top}"></u>` : ''
  const html = rows.map(f => `<button data-fix="${f.key}" aria-pressed="${f === chosen}"><b>${safe(f.label)}</b><span>${what(f)}</span><i>${num(kg(f))} kg</i><em>${f.grams < 0 ? '−' : '+'}${num(Math.abs(f.grams))} g</em>${bar(kg(f))}</button>`).join('')
  const no = versus ? refused.filter(q => !fixes.some(f => f.id === q.id)).map(q => `<p class="no"><b>${q.id === 'pad' ? NAMES.pad : `${NAMES[q.id]} at the crack`}</b><i>${{ screw: 'Blocks a screw', clip: 'Blocks the clip', supports: 'Needs supports', room: 'Takes space you need' }[q.why]}</i></p>`).join('') : ''
  $('options').innerHTML = html + no + (light === 'no' && !running ? '<button data-fix="make-lighter"><b>Use less plastic instead</b><span>Removes what does no work</span></button>' : light === 'busy' ? `<p class="note">${trying}</p>` : '')
  $('optionsTitle').hidden = !$('options').innerHTML; $('optionsTitle').textContent = versus && (rows.length || no) ? 'Against the obvious fixes' : 'Other ways'
  // What one gram buys, from the same numbers as the rows.
  const worth = (f: Change) => (kg(f) - plain) / f.grams, other = rows.filter(f => !f.whole && f.grams > 0.02).sort((a, b) => kg(b) - kg(a))[0]
  $('worth').hidden = !versus || !other; if (versus && other) $('worth').textContent = `${best!.label}: ${num(worth(best!))} kg stronger for each gram. ${other.label}: ${num(Math.max(0, worth(other)))} kg.`
}
$('options').onclick = $('choices').onclick = $('openChoices').onclick = e => { const k = (e.target as HTMLElement).closest<HTMLElement>('[data-fix]')?.dataset.fix; if (!k) return; auto = false; if (k === 'make-lighter') return void lighter(); const f = fixes.find(f => f.key === k); if (f) { choose(f); view('change'); lookAtFix(f); options() } }
/** Every bar of a fix. A web has several, all drawn in one sketch. */
const barsOf = (f: Fix) => f.pieces.flatMap(q => q.bars ?? (q.from ? [q] : []))
const braced = (f: Change) => barsOf(f).length > 0
/** Why a brace works, in numbers from the solver: how far from the crack it sits, and the force it takes over. */
function whyBrace(f: Change) {
  const all = barsOf(f), crack = shown().spots[0]?.at ?? f.at
  const offs = all.map(q => { const e = q.to!.map((v, a) => v - q.from![a]), l = e.reduce((s, v) => s + v * v, 0), k = Math.max(0, Math.min(1, crack.reduce((s, v, a) => s + (v - q.from![a]) * e[a], 0) / l)); return Math.hypot(...crack.map((v, a) => v - q.from![a] - e[a] * k)) - q.size / 2 })
  const load = (q: Fix['pieces'][number]) => { const n = q.carries?.[si] ?? 0; return `${num(Math.abs(n))} N, ${n < 0 ? 'pushed together' : 'pulled'}` }, was = shown().biggestMove, is = f.cases[si].biggestMove
  const order = all.map((q, i) => ({ q, off: offs[i] })).sort((a, b) => b.off - a.off), [top, ...rest] = order
  if (all.length > 2) {
    const hard = order.reduce((a, b) => Math.abs(b.q.carries?.[si] ?? 0) > Math.abs(a.q.carries?.[si] ?? 0) ? b : a), pulled = all.filter(q => (q.carries?.[si] ?? 0) > 0).length
    return `${['', '', '', 'Three', 'Four', 'Five', 'Six'][all.length] ?? all.length} arms share the load: ${pulled ? `${pulled} pulled` : 'none pulled'}, ${all.length - pulled} pushed together. The one that works hardest ${hard.off > 4 ? `is ${mm(Math.round(hard.off))} from the crack and ` : ''}carries ${num(Math.abs(hard.q.carries?.[si] ?? 0))} N. The part moves ${mm(is)} instead of ${mm(was)}.`
  }
  const first = top.off > 4 ? `The best place is not at the crack. ${rest.length ? 'The main brace' : 'This brace'} is ${mm(Math.round(top.off))} away and carries ${load(top.q)}.` : `This brace carries ${load(top.q)}.`
  const others = rest.map(({ q, off }) => ` ${rest.length > 1 ? 'Another' : 'The second'}, ${off > 4 ? `${mm(Math.round(off))} from the crack` : 'at the crack'}, carries ${load(q)}.`).join('')
  return `${first}${others} The part moves ${mm(is)} instead of ${mm(was)}.`
}
/** The big number climbs from the old weight to the new one while the plastic goes on. */
let counting = false
function count2(done = false) {
  if (!chosen) { counting = false; return }
  counting = !done; $('holds2').innerHTML = `${num(kgOf() / (done ? chosen.cases[si].peak : shownPeak()))}<small> kg</small>`
}
const grams = (g: number) => `${g < 0 ? '−' : ''}${num(Math.abs(g))} g`
function choose(f: Change | null, quiet = false) {
  if (f === chosen) return
  if (breaking) whole2(true)
  stand()
  startPeak = result ? shownPeak() : 0
  chosen = f
  if (!f && v.compare) compare(false)
  v.preview(f ? f.cases[si].fields : shown(), f ? patchOf(f) : null, shown(), quiet)
  const keep = current, kg = kgOf()
  scale(); setLoad(Math.min(keep, topKg)); $('tag').hidden = v.compare; $('newKey').hidden = !f || f.whole
  choices(); if (!f) return turns()
  $('changeName').textContent = f.whole ? 'Same job, less plastic' : 'Now it holds'; count2(quiet || calm)
  $('changeWas').textContent = f.whole ? `is where it breaks, with ${num(-f.grams)} g less plastic.` : `It was ${num(kg / shown().peak)} kg. You need ${num(kg)} kg.`
  $('problem2').textContent = f.whole ? 'Some of the plastic did almost no work, so it only added weight and print time.' : problem(); $('changeWhy').textContent = solution(f)
  const walls = f.pieces.find(q => q.id === 'walls'); $('save2').hidden = !!walls && f.pieces.length === 1; $('slicer').hidden = !walls; if (walls) $('slicer').textContent = `In your slicer, set Walls to ${walls.size}. No new file needed.`
  $('save2').textContent = f.whole ? 'Download lighter part' : 'Download stronger part'; $('cadFold').hidden = f.id === 'walls'; $('dxf').hidden = !f.pieces.some(q => q.bars); $('fits').hidden = f.whole || !f.patch.length
  options()
  const was = shown(), is = f.cases[si], less = (a: number, b: number) => { const d = Math.round((b / a - 1) * 100); return d ? `${d > 0 ? '+' : '−'}${Math.abs(d)}%` : 'Same' }
  const line3 = (name: string, a: string, b: string, d: string, good: boolean) => `<tr><th>${name}</th><td>${a}</td><td>${b}</td><td class="${d === 'Same' ? 'more' : good ? 'up' : 'more'}">${d}</td></tr>`
  $('changeTable').innerHTML = `<thead><tr><th></th><th>Before</th><th>After</th><th>Change</th></tr></thead>${line3('Used of limit', pct(was.peak), pct(is.peak), less(was.peak, is.peak), is.peak < was.peak)}${line3('Breaks near, kg', num(kg / was.peak), num(kg / is.peak), less(was.peak ** -1, is.peak ** -1), is.peak < was.peak)}${line3('Movement, mm', num(was.biggestMove), num(is.biggestMove), less(was.biggestMove, is.biggestMove), is.biggestMove < was.biggestMove)}${line3('Weight, g', num(result!.grams), num(result!.grams + f.grams), less(result!.grams, result!.grams + f.grams), f.grams < 0)}`
  turns(); $('steps').innerHTML = stepsFor(f).map(t => `<li>${t}</li>`).join('')
}

const stl = () => toStl(chosen ? chosen.whole ? [chosen.patch] : chosen.id === 'walls' ? [part.p] : chosen.solid ? [chosen.solid] : [part.p, chosen.patch] : [part.p])
const fileName = (end: string) => `${part.name.replace(/\.\w+$/, '').toLowerCase().replace(/[^\w]+/g, '-')}${end}`
function save() {
  const name = fileName(chosen ? chosen.whole ? '-lighter.stl' : '-stronger.stl' : '.stl'); give(new Blob([stl()], { type: 'model/stl' }), name); say(`Exported ${name}`)
}

/** The outline of the new plastic, with the part around it on a layer of its own to line it up. */
async function drawing() {
  const f = chosen; if (!f?.pieces.some(q => q.bars)) return
  const { outline, section, dxf } = await import('./sketch'), a = axis(), [i, j] = a === 0 ? [1, 2] : a === 1 ? [0, 2] : [0, 1], web = f.pieces.find(q => q.bars)!, at = web.base! + web.size / 2, name = fileName('-sketch.dxf')
  give(new Blob([dxf([{ name: 'FIX', color: 1, loops: outline(f.patch, a, web.base!, web.base! + web.size, i, j) }, { name: 'PART', color: 8, loops: section(part.p, a, at, i, j) }])], { type: 'application/dxf' }), name); say(`Exported ${name}. Extrude the FIX layer ${mm(web.size)}.`)
}
function give(b: Blob, name: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }

async function pdf() {
  if (!result) return
  const mine = result
  // While the result is still being revealed the part is made of cubes, so the pictures wait for it.
  if ($('loadbar').hidden) { say('Making the report.'); for (let i = 0; i < 100 && result === mine && $('loadbar').hidden; i++) await new Promise(r => setTimeout(r, 100)); if (result !== mine) return }
  const was = chosen, side = v.compare, best = chosen ?? fixes[0] ?? null, r = shown(), kg = kgOf(), p = print()
  // Settle both versions first, so the pictures show finished shapes.
  if (best) { v.compare = true; chosen = best; v.preview(best.cases[si].fields, patchOf(best), r, true) } else v.mix.x = 1
  const pictures = v.pictures(960, best ? 720 : 600)
  v.compare = side; chosen = was
  if (best && !side) { v.preview(was ? was.cases[si].fields : r, was ? patchOf(was) : null, r, true); v.mix.x = 1 }
  say('Making the report.')
  try {
    const { makeReport } = await import('./report'), after = best ? best.cases[si].peak : 0
    const d = await makeReport({
      part: `${part.name}${loads.length > 1 ? `, ${loads[si].name}` : ''}`, pictures, captions: [`Original: ${pct(r.peak)} of limit`, best ? `${best.label}: ${pct(after)} of limit` : ''],
      problem: problem(), solution: best ? solution(best) : '', setup: [['Plastic', p.material.name], ['Print', p.infill >= 100 ? 'Solid' : `${p.count} walls, ${p.infill}% infill`], ['Printed', wayName(part.laid[axis()], part.size)], ['Held', area(held).replace('mm²', 'sq mm')], ...loads.map((l): [string, string] => [l.name, `${num(l.kg)} kg, ${$<HTMLSelectElement>('dir').querySelector(`[value="${l.dir}"]`)!.textContent!.replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())}`])],
      verdict: $('verdict').textContent!, results: [['Used of limit', pct(r.peak)], ['Estimated limit', `about ${num(kg / r.peak)} kg`], ['Stress at the spot', `${num(stressAt())} MPa`], ['Most movement', mm(r.biggestMove)], ['Weight', `${num(mine.grams)} g`], ...(spot ? [['Weakest spot', where(spot.at)]] as [string, string][] : [])],
      changes: fixes.map(f => [`${f.label}${CHOICES.filter(([k]) => k === f.pick).map(([, n]) => `, ${n.toLowerCase()}`).join('')}`, pct(f.cases[si].peak), `${num(kg / f.cases[si].peak)} kg`, `${f.grams < 0 ? '-' : '+'}${num(Math.abs(f.grams))} g`]), change: best?.label ?? '', steps: best ? plainSteps(best) : [],
      bar: mode === 'light' ? { colors: [], low: '', high: '', name: 'Polarized light view: more bands mean more stress' } : { colors: Array.from({ length: STEPS }, (_, i) => rampColor(i)), low: '0', high: mode === 'stress' ? `${num(topMpa)} MPa` : '100%', name: mode === 'stress' ? 'Stress' : 'Used of limit' },
      notes: [...part.notes.map(n => `${n.title}. ${n.text}`), 'Estimate for a part printed without defects. Not a safe load rating. Test real prints before you rely on them.', `Solved with ${mine.cubes.toLocaleString('en')} cubes of ${mine.h.toFixed(2)} mm. Material values: ${p.material.from}.`],
    })
    d.save(fileName('-report.pdf')); say(`Saved ${fileName('-report.pdf')}`)
  } catch (e) { console.error(e); say('The report could not be made.', true) }
}

/** The file on screen and how it was read, so it can be read again at another size. */
let source: { file: File; how: Reading } | null = null, opened = 0
async function open(file: File, how: Reading = {}) {
  // Reading a big file takes a moment, so the page says so first.
  const mine = ++opened
  $('upTitle').textContent = 'Opening your file'; $('upText').textContent = file.name; say(`Opening ${file.name}.`)
  try {
    const kind = fits(file.name, file.size), data = await file.arrayBuffer(), show = () => { source = { file, how }; noted(); view('use') }
    if (kind !== '3mf') await bring(file.name, kind, data, show, how)
    else {
      const [{ ThreeMFLoader }, { flat }] = await Promise.all([import('three/addons/loaders/3MFLoader.js'), import('./reader')])
      const by = await unitOf(data), all = flat(new ThreeMFLoader().parse(data)); await bring(file.name, 'mesh', all.buffer as ArrayBuffer, show, { ...how, by: by * (how.by ?? 1), sure: true })
    }
  } catch (e) {
    if (mine !== opened) return
    console.warn(e); say(v.opening ? '' : `That file was not opened. ${part.name} is still here.`, true)
    trouble(e instanceof Refused ? e.trouble : { title: 'That file could not be read', text: 'It is damaged, or it was saved in a way this site does not know.', todo: 'Export it again as an STL and try once more.' }, true, { file, how })
  } finally { if (mine === opened) { $('upTitle').textContent = 'Drop your 3D file here'; $('upText').innerHTML = invite } }
}
const invite = $('upText').innerHTML

/** Say plainly what is wrong, and what to do now. */
function trouble(t: Trouble, pick = true, from?: { file: File; how: Reading }) {
  const box = $('trouble') as HTMLDialogElement
  $('troubleTitle').textContent = t.title; $('troubleText').textContent = t.text; $('troubleTodo').textContent = t.todo; $('troubleTodo').hidden = !t.todo
  $('troubleUnits').replaceChildren(...(t.units && from ? sizes(t.units, from) : [])); $('troublePick').hidden = !pick; $('troubleClose').textContent = pick ? 'Close' : 'OK'
  if (!box.open) box.showModal()
}
$('troubleClose').onclick = () => ($('trouble') as HTMLDialogElement).close()
$('troublePick').onclick = () => { ($('trouble') as HTMLDialogElement).close(); $('file').click() }
/** One button for each size the part could really have. */
const sizes = (most: number, from: { file: File; how: Reading }) => units(most).map(u => {
  const b = document.createElement('button'); b.className = 'btn'; b.innerHTML = `<b>${u.name}</b> ${num(u.most)} mm long`
  b.onclick = () => { ($('trouble') as HTMLDialogElement).close(); void open(from.file, { ...from.how, by: (from.how.by ?? 1) * u.by, sure: true }) }; return b
})
/** What went wrong in a test, in words that help. */
function whyNot(text: string): Trouble {
  if (/not joined/.test(text)) return { title: 'These sides are not connected', text: 'The held side and the weight are on separate pieces, so the force has no way across.', todo: 'Pick two sides of the same piece, or export the parts as one body.' }
  if (/did not settle|barely touch/.test(text)) return { title: 'This part could not be tested', text: 'Some pieces barely touch each other, so the numbers never settled.', todo: 'Join them into one body in your CAD program, then try again.' }
  if (/holds the part|holding the part/.test(text)) return { title: 'Nothing holds the part', text: 'The side that was picked is too small to hold on to.', todo: 'Pick a larger side where it is fixed.' }
  if (/not touching/.test(text)) return { title: 'The weight does not touch the part', text: 'The side that was picked is too small.', todo: 'Pick a larger side where the weight sits.' }
  if (/could not start/.test(text)) return { title: 'The test could not start', text: 'Your browser is too old or blocks part of this site.', todo: 'Try the newest Chrome, Edge, Firefox or Safari.' }
  return { title: 'This part could not be tested', text: 'It is too complex, or your browser ran out of memory.', todo: 'Close other tabs, or export the model with less detail.' }
}
/** Things to know about this file, above the steps. They stay until they are answered. */
function noted() {
  const from = source, list = part.notes
  $('notes').replaceChildren(...list.map(n => {
    const d = document.createElement('div'), row = document.createElement('div'), button = (text: string, act: () => void) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = text; b.onclick = act; row.append(b) }
    d.innerHTML = `<b>${n.title}</b><p>${n.text}</p>`; row.className = 'fixes'
    if (n.act === 'units' && from) row.append(...sizes(Math.max(...part.size), from))
    if (n.act === 'biggest' && from) button('Keep only the biggest', () => void open(from.file, { ...from.how, biggest: true }))
    button(n.act === 'units' ? 'It is right' : 'OK', () => d.remove()); d.append(row); return d
  }))
}

/** Open an example. It tests itself once it has finished appearing. */
async function useSample(s: Sample) {
  if (v.opening) opening.leave()
  source = null; await bring(s.name, 'mesh', s.make().slice().buffer as ArrayBuffer, () => setUp(s)); autoRun(700)()
}
const autoRun = (wait: number) => { let mine: Part; return () => { mine = part; setTimeout(() => { if (part === mine && !running && !result && now === 'weight' && !coach.on) run() }, calm ? 0 : wait) } }
function setUp(s: Sample) {
  const { topo, fine } = part, p = fine.positions, h: number[] = [], q: number[] = []
  // Choose on the fine triangles, so a load covers its area evenly.
  for (let t = 0; t < fine.parent.length; t++) {
    const o = fine.parent[t], n = [0, 1, 2].map(a => topo.normal[o * 3 + a]), c = [0, 1, 2].map(a => (p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a]) / 3)
    if (s.held(n, c)) h.push(t); else if (s.pushed(n, c)) q.push(t)
  }
  held = new Set(h); loads = [{ name: 'Load 1', faces: new Set(q), kg: s.kg, dir: s.dir.join() }]; li = 0; fill()
  view('weight'); marks()
}

play(false)
$('material').innerHTML = materials.map(m => `<option value="${m.id}">${m.name}</option>`).join('')
const from = $('qSamples')
const menu = (on: boolean) => { const r = from.getBoundingClientRect(); $('menu').hidden = !on; $('menu').style.left = `${Math.max(8, Math.min(r.left, innerWidth - 356))}px`; $('menu').style.top = `${r.bottom + 4}px`; from.setAttribute('aria-expanded', String(on)) }
const SAMPLE_ART: Record<string, string> = {
  hook: '<path class="w" d="M12 4V60"/><path class="p" d="M12 8H22V34C30 44 46 42 46 28V20H56V30C56 54 34 58 22 50V56H12Z"/>',
  shelf: '<path class="w" d="M12 4V60"/><path class="p" d="M12 12H60V22H22V56H12Z"/>',
  link: '<path class="p" fill-rule="evenodd" d="M18 20H54A12 12 0 0 1 54 44H18A12 12 0 0 1 18 20ZM18 27A5 5 0 0 0 18 37 5 5 0 0 0 18 27ZM54 27A5 5 0 0 0 54 37 5 5 0 0 0 54 27Z"/>',
  arm: '<path class="w" d="M6 4V60"/><path class="p" fill-rule="evenodd" d="M6 8H12V14C20 14 24 6 34 6 54 6 66 24 66 46A9 9 0 1 1 50 42C50 32 42 26 34 26 26 26 22 30 12 30V58H6ZM33 11A5 5 0 1 0 33 21 5 5 0 0 0 33 11ZM58 43A4 4 0 1 0 58 51 4 4 0 0 0 58 43Z"/>',
  shook: '<path class="s" d="M46 16C44 6 26 6 26 18 26 30 46 30 46 44 46 58 26 58 24 46"/><path class="t" d="M46 16C44 6 26 6 26 18 26 30 46 30 46 44 46 58 26 58 24 46"/>',
}
$('menu').append(...samples.map(s => { const b = document.createElement('button'); b.innerHTML = `<svg viewBox="0 0 72 64" aria-hidden="true">${SAMPLE_ART[s.id] ?? ''}</svg><b>${s.name}</b><span>${s.job}, ${s.kg} kg</span>`; b.onclick = () => { menu(false); void useSample(s) }; return b }))
from.onclick = e => { e.stopPropagation(); menu(!!$('menu').hidden) }
addEventListener('click', e => { if (!$('menu').contains(e.target as Node)) menu(false) })
addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('menu').hidden) { menu(false); from.focus() } } })

$('qOpen').onclick = () => $('file').click()
$('file').addEventListener('change', e => { const i = e.target as HTMLInputElement; if (i.files?.[0]) void open(i.files[0]); i.value = '' })
for (const b of all('[data-clear]')) b.onclick = () => { (b.dataset.clear === 'held' ? held : loads[li].faces).clear(); changed() }
for (const id of ['kg', 'dir', 'loadName']) $(id).addEventListener('change', () => {
  const l = loads[li]; l.kg = Number(field('kg').value); l.dir = $<HTMLSelectElement>('dir').value; l.name = field('loadName').value.trim() || `Load ${li + 1}`; fill(); changed()
})
/** Weight slider: small steps for keys, big steps for people. */
const toKg = (x: number) => { const k = 0.1 * 10 ** (x / 1000 * 3.3); return k < 1 ? Math.round(k * 20) / 20 : k < 10 ? Math.round(k * 2) / 2 : k < 50 ? Math.round(k) : Math.round(k / 5) * 5 }
const THINGS: [string, number][] = [['Phone', 0.2], ['Water bottle', 1], ['Laptop', 2], ['School bag', 6], ['Bike', 12], ['Adult', 75]]
$('things').innerHTML = THINGS.map(([n, k]) => `<button data-kg="${k}">${n}<span>${k} kg</span></button>`).join('')
function showKg(k: number) { field('kgSlide').value = String(Math.log10(Math.max(0.1, k) / 0.1) / 3.3 * 1000); for (const b of all('[data-kg]')) b.setAttribute('aria-pressed', String(Number(b.dataset.kg) === k)) }
const setKg = (k: number) => { loads[li].kg = k; fill(); if (result || running) changed(); else marks() }
$('kgSlide').addEventListener('input', () => setKg(toKg(Number(field('kgSlide').value))))
$('things').onclick = e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-kg]'); if (b) setKg(Number(b.dataset.kg)) }
$('ways').onclick = e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-way]'); if (b) { loads[li].dir = b.dataset.way!; fill(); changed() } }
$('nextStep').onclick = () => view('force')
$('nextStep2').onclick = () => view('weight')
$('byHand').onclick = () => view('held')
$('rooms').onclick = e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-room]'); if (!b || b.dataset.room === room) return; room = b.dataset.room as Space; if (result || running) changed(); else spaces() }
$('toClear').onclick = $('toClear2').onclick = () => view('clear')
$('clearNone').onclick = () => { clear.clear(); taken = []; dirty = true; marks() }
$('clearDone').onclick = () => { const back = !!result; view('weight'); if (back && !running && now === 'weight') view(chosen ? 'change' : 'results') }
$('inWay').onclick = blocked
$('roomier').onclick = () => { room = room === 'same' ? 'box' : 'open'; if (room === 'open') taken = []; again() }
$('toPrint').onclick = () => view('layers')
for (const b of all('[data-step]')) b.onclick = () => view(b.dataset.step === 'results' ? running && !result ? 'solving' : chosen ? 'change' : 'results' : b.dataset.step as View)

/** Sides a person would name, so one click can pick them. */
function sides(): { name: string; tris: number[] }[] {
  if (part.sides) return part.sides
  const { topo, fine, size } = part, { min, max } = bounds(part.p), out: { name: string; tris: number[] }[] = [], p = part.p, big = topo.area.reduce((a, b) => a + b, 0)
  const found = holes(p).filter(h => h.r < Math.max(...size) * 0.2), near = (t: number, h: typeof found[number]) => [0, 3, 6].every(q => { const at = [p[t * 9 + q], p[t * 9 + q + 1], p[t * 9 + q + 2]], z = at.reduce((s, v, a) => s + (v - h.at[a]) * h.dir[a], 0); return offAxis(h, at) < h.r + 0.05 && z > h.lo - 0.05 && z < h.hi + 0.05 })
  const inside = Array.from({ length: topo.count }, (_, t) => t).filter(t => found.some(h => near(t, h)))
  if (inside.length) out.push({ name: 'Holes', tris: inside })
  for (const [name, a, d] of [['Bottom', 2, -1], ['Back', 0, -1], ['Top', 2, 1], ['Front', 0, 1], ['Left side', 1, 1], ['Right side', 1, -1]] as const) {
    const end = d > 0 ? max[a] : min[a], tris: number[] = []; let sum = 0
    for (let t = 0; t < topo.count; t++) if (topo.normal[t * 3 + a] * d > 0.97 && [0, 3, 6].every(q => Math.abs(p[t * 9 + q + a] - end) < Math.max(0.05, size[a] * 0.01))) { tris.push(t); sum += topo.area[t] }
    if (sum > big * 0.01) out.push({ name, tris })
  }
  return part.sides = out.map(s => ({ name: s.name, tris: expand(fine, s.tris) }))
}
function picks(w: 'held' | 'force' | 'clear') {
  const box = $({ held: 'heldPicks', force: 'pushPicks', clear: 'clearPicks' }[w]), order = w === 'held' ? ['Holes', 'Back', 'Bottom', 'Top', 'Left side', 'Right side', 'Front'] : ['Top', 'Holes', 'Front', 'Bottom', 'Back', 'Left side', 'Right side']
  const list = sides().filter(s => w !== 'force' || !s.tris.every(t => held.has(t))).sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)).slice(0, 4)
  box.replaceChildren(...list.map(s => {
    const b = document.createElement('button'); b.textContent = s.name
    b.onpointerenter = () => { hover = new Set(s.tris); marks() }; b.onpointerleave = () => { hover = new Set(); marks() }
    b.onclick = () => { if (w === 'clear') { const off = s.tris.every(t => clear.has(t)); for (const t of s.tris) if (off) clear.delete(t); else clear.add(t); hover = new Set(); dirty = true; return marks() }
      const mine = w === 'held' ? held : loads[li].faces; mine.clear(); for (const t of s.tris) { mine.add(t); if (w === 'held') for (const l of loads) l.faces.delete(t); else held.delete(t) } hover = new Set(); part.use = undefined; changed(); view(w) }
    return b
  }))
}

for (const id of ['layers', 'material', 'walls', 'infill']) $(id).addEventListener('change', () => { const p = print(); field('walls').value = String(p.count); field('infill').value = String(p.infill); v.setLayers(axis()); changed() })
$('addLoad').onclick = () => { loads.push(fresh()); li = loads.length - 1; fill(); changed(); view('force') }
$('dropLoad').onclick = () => { loads.splice(li, 1); li = Math.max(0, li - 1); fill(); changed(); view('force') }
$('cases').onclick = e => { const i = (e.target as HTMLElement).dataset.case; if (i && +i !== si) showCase(+i) }
$('compare2').onclick = () => compare(!v.compare)
$('tBend').onclick = () => { v.bend = !v.bend; legend(); if (v.bend) v.load.v += v.load.to * 5 }
$('tReport').onclick = pdf
$('solve2').onclick = run
$('save2').onclick = save
$('againGo').onclick = () => { const best = pickBest(); if (best) { choose(best); return view('change') } sought = true; again(); $('huntText').textContent = 'It is already strong enough. This finds the best way to go further.'; say('Looking for an even stronger shape.') }
$('slimGo').onclick = async () => {
  const b = field('slimGo'); auto = false; b.disabled = true; b.textContent = 'Removing plastic…'
  const c = await lighter(); b.disabled = false; b.textContent = c ? 'Use less plastic' : 'Nothing worth removing'; if (!c) b.disabled = true
  if (c) { choose(c); view('change') }
}
$('back').onclick = () => { auto = false; choose(null); view('results') }
$('tFit').onclick = () => v.home()
$('colors').onchange = () => { mode = $<HTMLSelectElement>('colors').value as Mode; v.setMode(mode); legend() }
$('load').addEventListener('input', e => { play(false); setLoad(Number((e.target as HTMLInputElement).value) / 1000 * topKg) })
let phase = 0
$('play').onclick = () => { play(!playing); phase = Math.acos(1 - 2 * Math.min(1, current / topKg)) }

const FACES: [string, number[], number[]][] = [['Top', [0, 0, 1], [0, 1, 0]], ['Bottom', [0, 0, -1], [0, -1, 0]], ['Front', [0, -1, 0], [0, 0, 1]], ['Back', [0, 1, 0], [0, 0, 1]], ['Right', [1, 0, 0], [0, 0, 1]], ['Left', [-1, 0, 0], [0, 0, 1]]]
$('cubeBox').append(...FACES.map(([name, n, u]) => {
  const b = document.createElement('button'), r = [u[1] * n[2] - u[2] * n[1], u[2] * n[0] - u[0] * n[2], u[0] * n[1] - u[1] * n[0]]
  b.textContent = name; b.onclick = () => v.viewFrom(n)
  b.style.transform = `matrix3d(${[...r, 0, ...u.map(x => -x), 0, ...n, 0, ...n.map(x => x * 31), 1].join()})`
  return b
}))

const stage = $('stage'), canvas = $('view')
let down = [0, 0], frame = 0, whole = true
/** What a click would choose: the whole face, or a small round spot on it. */
function target(e: { clientX: number; clientY: number }): number[] {
  const hit = v.pick(e); if (!hit) return []
  const all = expand(part.fine, facesOf().find(f => f.tris.includes(hit.tri))?.tris ?? face(part.topo, hit.tri)); if (whole) return all
  const p = part.fine.positions, r = Math.hypot(...part.size) * 0.055, n = part.topo.normal, off = (t: number) => Math.hypot(...[0, 1, 2].map(a => (p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a]) / 3 - hit.at[a]))
  const faces = (t: number) => { const o = part.fine.parent[t]; return n[o * 3] * n[hit.tri * 3] + n[o * 3 + 1] * n[hit.tri * 3 + 1] + n[o * 3 + 2] * n[hit.tri * 3 + 2] > 0.3 }
  const spot = all.filter(t => off(t) < r && faces(t))
  return spot.length ? spot : [all.reduce((x, y) => off(y) < off(x) ? y : x)]
}
for (const b of $('brush').children) (b as HTMLElement).onclick = () => { whole = (b as HTMLElement).dataset.brush === 'face'; for (const o of $('brush').children) o.setAttribute('aria-pressed', String(o === b)) }
canvas.addEventListener('pointerdown', e => { if (v.busy) { v.skip(); down = [-99, -99]; return } down = [e.clientX, e.clientY] })
canvas.addEventListener('pointermove', e => {
  if (!picking || e.buttons || e.pointerType === 'touch' || frame) return
  frame = requestAnimationFrame(() => {
    frame = 0; if (!picking) return
    const t = target(e); if (t.length === hover.size && t.every(x => hover.has(x))) return
    hover = new Set(t); marks()
  })
})
canvas.addEventListener('pointerup', e => {
  if (!picking || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return
  const f = target(e); if (!f.length) return
  const mine = picking === 'clear' ? clear : picking === 'held' ? held : loads[li].faces, off = f.every(t => mine.has(t))
  if (picking === 'clear') { for (const q of f) if (off) clear.delete(q); else clear.add(q); hover = new Set(); dirty = true; return marks() }
  for (const q of f) { if (off) mine.delete(q); else { mine.add(q); if (picking === 'held') for (const l of loads) l.faces.delete(q); else held.delete(q) } }
  hover = new Set(); part.use = undefined; changed()
  view(now)
  marks()
})
// A file can be dropped anywhere on the page.
const over = (on: boolean) => { $('drop').hidden = !on }, isFile = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
addEventListener('dragenter', e => { if (isFile(e)) { e.preventDefault(); over(true) } })
addEventListener('dragover', e => { if (isFile(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy' } })
addEventListener('dragleave', e => { if (!e.relatedTarget) over(false) })
addEventListener('drop', e => { if (!isFile(e)) return; e.preventDefault(); over(false); const all = [...e.dataTransfer!.files], f = all.find(f => /\.(stl|obj|3mf)$/i.test(f.name)) ?? all[0]; if (f) void open(f).then(() => { if (all.length > 1 && source?.file === f) say(`One file at a time, so this is ${f.name}.`) }) })

let last = performance.now()
const back = new Backdrop($('backdrop') as HTMLCanvasElement)
v.onFrame = () => {
  const m = v.axes(), t = performance.now(), dt = Math.min(0.1, (t - last) / 1000); last = t
  if (!v.opening) $('cubeBox').style.transform = `matrix3d(${[0, 1, 2].flatMap(a => [m[0][a], -m[1][a], m[2][a], 0]).map(x => x.toFixed(4)).join()},0,0,0,1)`
  { const c = v.camera.position, o = v.controls.target, x = c.x - o.x, y = c.y - o.y, load = result ? Math.max(0, v.load.x) * shownPeak() : 0
    back.frame(Math.min(dt, 0.05), v.opening ? document.body.dataset.heat as Mood ?? 'calm' : 'tool', v.opening, [Math.atan2(y, x), Math.atan2(c.z - o.z, Math.hypot(x, y))], load, v.sharp) }
  opening.frame(result ? Math.min(v.load.x, Math.max(v.load.to, 0)) * shownPeak() : null, v.opening && v.broken ? 'Snap' : '')
  if (counting) count2(v.mix.to === 1 && v.mix.x > 0.995)
  if (playing && result) { phase += dt * 1.5; setLoad((1 - Math.cos(phase)) / 2 * topKg) }
  const labels = $('labels'); labels.style.visibility = v.busy || v.tilted ? 'hidden' : ''; if (!labels.hidden) for (const [i, p] of v.markers.labels.entries()) { const q = v.project([p.x, p.y, p.z]), d = labels.children[i] as HTMLElement | undefined; if (!d) continue
    // Keep the whole label in view, and below the color scale.
    const w = d.firstElementChild!.clientWidth + 14, W = stage.clientWidth, x = d.classList.contains('held') ? Math.min(W, Math.max(w + 8, q.x)) : Math.max(0, Math.min(W - w - 6, q.x)), low = $('legend').hidden || (d.classList.contains('held') ? x - w : x) > 150 ? 56 : $('legend').offsetHeight + 70
    d.style.transform = `translate(${x}px, ${Math.max(low, Math.min(stage.clientHeight - 60, q.y))}px)` }
  const tag = $('tag'); tag.style.visibility = v.tilted ? 'hidden' : ''; if (tag.hidden || !spot || !result) return
  const q = v.project(spot.at, [0, 1, 2].map(a => (chosen && !chosen.whole ? chosen.cases[si].fields : shown()).move[spotVertex + a]))
  tag.style.transform = `translate(${q.x}px, ${q.y}px)`; const box = tag.lastElementChild as HTMLElement, W = stage.clientWidth, over = q.x + 50 + box.offsetWidth > W
  tag.classList.toggle('flip-x', q.x > W * 0.68 || (over && q.x > W / 2)); box.style.translate = over && q.x <= W / 2 ? `${Math.round(W - q.x - 52 - box.offsetWidth)}px 0` : ''
  const [b, s] = tag.lastElementChild!.children, k = current / kgOf(), i = shown().spots.indexOf(spot), one = chosen ? `${pct(shown().peak)} → ${pct(peak())} of limit` : `Spot ${i + 1}: ${num(stressAt() * k)} MPa`, two = chosen ? `${chosen.label}, at ${num(kgOf())} kg` : `${pct(used(spot) * k)} of limit`
  if (b.textContent !== one) b.textContent = one
  if (s.textContent !== two) s.textContent = two
}
// ---- Assistant: it uses the same steps a person would, and every number comes from the solver.
const DIRS: Record<string, string> = { down: '0,0,-1', up: '0,0,1', '+x': '1,0,0', '-x': '-1,0,0', '+y': '0,1,0', '-y': '0,-1,0', into_face: 'in', away_from_face: 'out' }
const facesOf = () => { if (!part.faces) { const d = describeFaces(part.p, part.topo); part.faces = d.faces; more = d.more } return part.faces }
let more = 0
const idsIn = (s: Set<number>) => facesOf().filter(f => { const t = expand(part.fine, f.tris); return t.length && t.filter(x => s.has(x)).length > t.length * 0.5 }).map(f => f.id)
const trisOf = (ids: unknown) => { const out = new Set<number>(); for (const id of ids as number[]) { const f = facesOf()[id]; if (!f) throw new Error(`There is no face ${id}.`); for (const t of expand(part.fine, f.tris)) out.add(t) } return out }
const r2 = (x: number) => Math.round(x * 100) / 100
const tell = (f: Change) => ({ name: f.label, percent_of_limit: r2(f.peak * 100), breaks_near_kg: Object.fromEntries(loads.map((l, i) => [l.name, r2(l.kg / f.cases[i].peak)])), grams_added: r2(f.grams), ...(f.size ? { size_mm: r2(f.size) } : {}), ...(result && braced(f) ? { why_it_works: whyBrace(f) } : {}) })
const summary = () => ({
  percent_of_limit: r2(result!.peak * 100), weight_g: r2(result!.grams),
  loads: loads.map((l, i) => ({ name: l.name, kg: l.kg, breaks_near_kg: r2(l.kg / result!.cases[i].peak), most_movement_mm: r2(result!.cases[i].biggestMove), weak_spots: result!.cases[i].spots.map(s => ({ at: s.at.map(r2), percent_of_limit: r2(s.use / result!.cases[i].spots[0].use * result!.cases[i].peak * 100), thickness_mm: r2(s.thickness), cause: s.cause === 'layers' ? 'layers pulling apart' : 'bending or pulling along the layers' })) })),
  percent_of_limit_if_layers_stack_along: { x: r2(result!.layerPeaks[0] * 100), y: r2(result!.layerPeaks[1] * 100), z: r2(result!.layerPeaks[2] * 100) },
  design_changes: fixes.map(tell),
  simple_fixes_that_do_not_fit: refused.map(q => ({ fix: `${NAMES[q.id]} at the crack`, why: { screw: 'it would block a screw', clip: 'it would block an open clip', supports: 'it would need supports', room: 'it would take space the part needs' }[q.why] })),
})
function studyNow() {
  const p = print(), dir = (d: string) => Object.keys(DIRS).find(k => DIRS[k] === d)
  return JSON.stringify({ what_is_wrong: result && !running ? problem() : undefined, how_it_was_solved: result && chosen ? solution(chosen) : undefined, advanced_view: document.body.classList.contains('advanced'), screen: running ? 'testing' : { use: 'step 1, use', held: 'step 1, fixed side', force: 'step 1, push side', weight: 'step 2, weight', layers: 'print settings', clear: 'step 2, sides to keep clear', solving: 'testing', results: 'step 3, result', change: 'step 3, the fix' }[now], held_faces: idsIn(held), held_area_mm2: Math.round([...held].reduce((a, t) => a + part.area[t], 0)), loads: loads.map(l => ({ name: l.name, faces: idsIn(l.faces), area_mm2: Math.round([...l.faces].reduce((a, t) => a + part.area[t], 0)), kg: l.kg, direction: dir(l.dir) })), material: p.material.id, walls: p.count, infill_percent: p.infill, layers_stack_along: 'xyz'[axis()], new_plastic: ROOMS.find(q => q[0] === room)![1], keep_clear_faces: idsIn(clear), places_kept_free: taken.length, results: result ? { ...summary(), ...(running ? { note: 'still looking for fixes' } : {}) } : 'not solved yet', fix_on_part: chosen ? { ...tell(chosen), how_to_draw: stepsFor(chosen) } : 'none, the original is shown' })
}
const chat: Assistant = new Assistant({
  about: () => `Size ${part.size.map(num).join(' x ')} mm (x, y, z).${part.notes.map(n => `\nWarning about the file: ${n.title}. ${n.text}`).join('')}\nFaces, largest first:\n${facesOf().map(f => f.text).join('\n')}${more ? `\n${more} smaller faces are not listed.` : ''}`,
  state: () => studyNow(),
  async run(name, input) {
    if (name === 'guide') return guide(input.steps as { target: keyof typeof SPOTS; text: string }[])
    if (name === 'use_site') return act(String(input.action), String(input.value ?? '').toLowerCase())
    if (name === 'set_up') {
      const list = input.loads as { name: string; faces: number[]; kg: number; direction: string }[]
      if (!Array.isArray(list) || !list.length || list.length > 4) throw new Error('Give one to four loads.')
      const h = trisOf(input.held_faces), next = list.map((l): Push => { if (!(l.kg > 0 && l.kg <= 5000)) throw new Error('kg must be above 0 and at most 5000.'); if (!DIRS[l.direction]) throw new Error('Unknown direction.'); return { name: String(l.name).slice(0, 24) || 'Load', faces: trisOf(l.faces), kg: l.kg, dir: DIRS[l.direction] } })
      if (!h.size || next.some(l => !l.faces.size)) throw new Error('Held faces and every load need at least one face.')
      if (next.some(l => [...l.faces].some(t => h.has(t)))) throw new Error('A face cannot be both held and pushed.')
      const may = ROOMS.find(q => q[1] === input.new_plastic); if (!may) throw new Error('Give same_size, can_grow or same_shape for new_plastic.')
      const keep = trisOf(input.keep_clear_faces); if (JSON.stringify([idsIn(h), next.map(l => idsIn(l.faces))]) !== JSON.stringify([idsIn(held), loads.map(l => idsIn(l.faces))])) taken = []
      held = h; loads = next; clear = keep; room = may[0]; dirty = false; li = 0; fill()
      field('material').value = materialOf(String(input.material)).id; field('walls').value = String(input.walls); field('infill').value = String(input.infill_percent); $<HTMLSelectElement>('layers').value = String(Math.max(0, 'xyz'.indexOf(String(input.layers_stack_along))))
      const p = print(); field('walls').value = String(p.count); field('infill').value = String(p.infill)
      changed(); view('weight'); line('step', `Set up: ${loads.map(l => `${l.name} ${num(l.kg)} kg`).join(', ')}. ${printText()}.`)
      return 'Done. The held faces are green and the pushed faces are blue on the part. Not solved yet.'
    }
    if (name === 'solve') {
      if (!result || running) {
        const gap = missing(); if (gap) throw new Error(gap.text)
        await new Promise<void>((yes, no) => { finished.push({ yes, no }); if (!running) { const keep = finished; finished = []; run(); finished = keep } })
      }
      line('step', `Solved: ${pct(result!.peak)} of limit.`)
      return summary()
    }
    if (!result || running) throw new Error('Call solve first.')
    if (name === 'make_lighter') { const c = await lighter(); if (c) line('step', `Lighter version: ${grams(c.grams)}, ${pct(c.peak)} of limit.`); return c ? tell(c) : 'No plastic could be removed while staying inside half of the limit.' }
    if (name === 'test_change') {
      const kind = ({ add_rib: 'rib', two_ribs: 'ribs', fill_corner: 'corner', thicken: 'thicken', cross_brace: 'wall', thicker_at_crack: 'pad', reinforce: 'grow', more_walls: 'walls' } as Record<string, Kind>)[String(input.kind)]
      if (!kind) throw new Error('Unknown kind of change.')
      const size = Number(input.size_mm) || undefined, maxGrams = Number(input.max_grams) || undefined, mine = result
      trying = 'Testing a change…'
      const f = await extra({ type: 'change', kind, ask: { size, maxGrams } }) ?? (kind === 'wall' ? await extra({ type: 'change', kind: 'strut', ask: { size, maxGrams } }) : null)
      if (result !== mine) throw new Error('The study was changed before this finished.')
      trying = ''
      if (!f) return 'This change did not help, it would add more than a third of the part, or it would take space that must stay empty.'
      const c = add(f, `extra${++count}`, `${{ rib: 'Rib', ribs: 'Two ribs', corner: 'Corner', thicken: 'Thicker wall', pad: 'Smooth pad at the crack', wall: 'Cross brace', strut: 'Angled strut', grow: 'Shaped layer', walls: 'Walls', web: 'Truss' }[f.id as Kind]}, ${kind === 'grow' ? `${num(f.grams)} g` : kind === 'walls' ? f.size : mm(f.size)}`)
      choose(c); view('change'); lookAtFix(c); line('step', `${c.label}: ${pct(c.peak)} of limit.`)
      return tell(c)
    }
    throw new Error('Unknown tool.')
  },
}, (who, text) => line(who, text), waiting2)
/** What the assistant is busy with. While it waits for the person, they can still write. */
function waiting2(text: string) { $('chatStatus').hidden = !text; $('chatStatus').textContent = chat.listen ? text : `${text}…`; $<HTMLButtonElement>('chatSend').disabled = !!text && !chat.listen }
function line(who: 'you' | 'claude' | 'step' | 'bad', text: string) {
  const p = document.createElement('p'); p.className = who; p.textContent = text.replace(/\*\*/g, ''); $('chat').append(p); $('ideas').hidden = true
  $('chat').scrollTo({ top: $('chat').scrollHeight, behavior: calm ? 'auto' : 'smooth' })
}

// ---- Guides: point at the real buttons, one step at a time.
const coach = new Coach(calm, $('stage'))
const mark = (s: Set<number>) => `${s.size},${[...s].reduce((a, t) => (a * 31 + t) % 1e9, 7)}`
let before: unknown
const toResult = () => view(chosen ? 'change' : 'results'), toFix = () => { if (!chosen || chosen.whole) choose(pickBest()); view('change') }
const newPart = () => { before = part }, isNew = () => part !== before
const PLACES: Record<keyof typeof SPOTS, Place & { needs?: 'test' | 'fix'; /** true while the page is still showing what this step started */ showing?: () => boolean }> = {
  open_file: { find: () => $('qOpen'), open: newPart, until: isNew },
  examples: { find: () => $($('menu').hidden ? 'qSamples' : 'menu'), open: newPart, until: isNew },
  uses: { find: () => $('uses'), open: () => view('use'), until: () => now !== 'use' },
  fixed_side: { find: () => $('stage'), open: () => { view('held'); before = mark(held) }, until: () => held.size > 0 && mark(held) !== before },
  push_side: { find: () => $('stage'), open: () => { view('force'); before = mark(loads[li].faces) }, until: () => loads[li].faces.size > 0 && mark(loads[li].faces) !== before },
  push_direction: { find: () => $('ways'), open: () => view('force'), until: 'click' },
  weight: { find: () => document.querySelector<HTMLElement>('.heavy'), open: () => view('weight'), until: 'change' },
  plastic: { find: () => $('material'), open: () => view('layers'), until: 'change' },
  walls: { find: () => $('walls'), open: () => view('layers'), until: 'change' },
  infill: { find: () => $('infill'), open: () => view('layers'), until: 'change' },
  printed_way: { find: () => $('layers'), open: () => view('layers'), until: 'change' },
  test: { find: () => $('solve2'), open: () => { if (!running) view('weight') }, until: () => running },
  watch_break: { find: () => $(chosen ? 'snap2' : 'snap1'), open: toResult, until: 'click', needs: 'test', showing: () => breaking && !v.still },
  print_ways: { find: () => $('lies'), open: toResult, until: 'click', needs: 'test' },
  load_slider: { find: () => $('load').parentElement, until: 'change', needs: 'test' },
  color_scale: { find: () => $('legend'), needs: 'test' },
  pick_fix: { find: () => $('choices'), open: toFix, until: 'click', needs: 'fix' },
  before_after: { find: () => $('compare2'), open: toFix, until: 'click', needs: 'fix' },
  download: { find: () => $('save2'), open: toFix, until: 'click', needs: 'fix' },
  cad_steps: { find: () => $('cadFold'), open: toFix, until: 'click', needs: 'fix' },
  view_cube: { find: () => $('cube'), until: 'click' },
  space: { find: () => $('space'), open: () => view('weight'), until: 'click' },
  keep_clear: { find: () => $('stage'), open: () => { view('clear'); before = mark(clear) }, until: () => mark(clear) !== before },
  in_the_way: { find: () => $('fits'), open: toFix, until: 'click', needs: 'fix' },
  advanced: { find: () => $('qMode'), until: 'click' },
  report: { find: () => $('tReport'), open: toResult, until: 'click', needs: 'test' },
}
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))
async function guide(steps: { target: keyof typeof SPOTS; text: string }[]) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 8 || steps.some(s => !PLACES[s.target])) throw new Error('Give one to eight steps with known targets.')
  const out: { target: string; result: string }[] = []; let said = '', over = false
  document.body.classList.add('guiding')
  try {
    for (const [i, s] of steps.entries()) {
      const p = PLACES[s.target], ready = () => p.needs === 'test' ? !!result && settled : p.needs === 'fix' ? !!pickBest() || !!chosen : true
      // A step about results starts the test if nobody has. A test that is still running gets time to finish.
      if (p.needs && !result && !running && !missing()) run()
      for (let still = 0; !ready() && still < 12; still = running || v.busy ? 0 : still + 1) { waiting2('Waiting for the test'); await pause(120) }
      if (!ready()) { out.push({ target: s.target, result: p.needs === 'fix' ? 'not there: no fix was found, or nothing is tested yet' : 'not there: nothing is tested yet' }); continue }
      chat.listen = t => { said = t; over = true; coach.stop() }; waiting2('Waiting for you')
      const how = await coach.point(p, String(s.text), i + 1, steps.length); chat.listen = null
      out.push({ target: s.target, result: how }); if (how === 'stopped') break
      if (how === 'done' && p.showing) { waiting2('Watch'); for (let n = 0; n < 90 && p.showing(); n++) await pause(100) }
    }
  } finally { document.body.classList.remove('guiding'); chat.listen = null }
  return { steps: out, ...(over ? { they_wrote_instead: said } : {}), study_now: JSON.parse(studyNow()) }
}

/** The controls that are not part of the study itself. */
function act(what: string, value: string): string | Promise<string> {
  const on = value !== 'off', need = () => { if (!result) throw new Error('Nothing is tested yet. Call solve first.') }, needFix = () => { need(); if (!chosen && !pickBest()) throw new Error(running ? 'Still looking for fixes. Call solve to wait for them.' : 'There is no fix for this part.') }
  const lay = () => { const a = 'xyz'.indexOf(value); if (a < 0 || value.length !== 1) throw new Error('Give x, y or z.'); return a }
  switch (what) {
    case 'open_example': { const s = samples.find(s => s.id === value); if (!s) throw new Error(`Examples: ${samples.map(s => s.id).join(', ')}.`); coach.stop(); return useSample(s).then(() => `${s.name} is open: ${s.job}, ${s.kg} kg. It is set up and tests itself. Call solve to wait for the result.`) }
    case 'watch_break': need(); toResult(); if (!breaking) void breakIt(); return `It is breaking on screen now, at about ${num(kgOf() / peak())} kg.`
    case 'put_back': whole2(); return 'Put back together.'
    case 'show_fix': {
      need(); if (value === 'original') { auto = false; choose(null); view('results'); return 'The original part is shown.' }
      needFix(); const pick = { lightest: 'lean', balanced: 'mid', strongest: 'strong' }[value], f = fixes.find(f => f.pick === pick); if (!f) throw new Error(`Found so far: ${CHOICES.filter(([p]) => fixes.some(f => f.pick === p)).map(c => c[1].toLowerCase()).join(', ') || 'none of these'}.${running ? ' Still testing more. Call solve to wait.' : ''}`)
      auto = false; choose(f); view('change'); lookAtFix(f); return JSON.stringify({ ...tell(f), how_to_draw: plainSteps(f) })
    }
    case 'before_after': needFix(); if (on) toFix(); compare(on); return on ? 'Both versions are side by side, with a divider to drag.' : 'Back to one part.'
    case 'colors': { need(); const m = { stress: 'stress', limit: 'limit', polarized: 'light' }[value]; if (!m) throw new Error('Give stress, limit or polarized.'); $<HTMLSelectElement>('colors').value = m; $('colors').dispatchEvent(new Event('change')); return 'Colors changed.' }
    case 'bending': need(); if (v.bend !== on) $('tBend').click(); return on ? 'The bending is drawn much larger than it really is.' : 'Bending is off.'
    case 'view': {
      const d = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1] }[value]
      if (d) v.viewFrom(d); else if (value === 'weak_spot' && spot) v.lookAt(spot.at, spot.normal); else if (value === 'whole') v.home(); else throw new Error('That view is not there.')
      return 'The view turned.'
    }
    case 'show_print_way': case 'print_way': {
      need(); const a = lay(), name = wayName(part.laid[a], part.size).toLowerCase(); toResult()
      if (turned !== a) (what === 'show_print_way' || a !== axis()) && $('lies').querySelector<HTMLElement>(`[data-way="${a}"]`)!.click()
      if (what === 'show_print_way') return `The part lies ${name} now, with lines for its layers.`
      if (a === axis()) return `It is already set to print ${name}.`
      $('turnsGo').click(); return `Printing it ${name} in 3D, then it gets tested again. Call solve to wait for the result.`
    }
    case 'in_the_way': { needFix(); toFix(); if (!chosen?.patch.length) throw new Error('No plastic was added, so nothing is in the way.'); blocked(); return 'That place stays empty now. The search runs again. Call solve to wait for the new fix.' }
    case 'download_model': save(); return 'The STL was saved to their downloads.'
    case 'download_report': need(); return pdf().then(() => 'The PDF report was saved to their downloads.')
  }
  throw new Error('Unknown action.')
}

/** The chat opens beside the part, so people can read and work at the same time. */
function asking(on: boolean) {
  if (on === !$('chatbox').hidden) return
  const from = stage.getBoundingClientRect()
  if (!on) coach.stop(); $('chatbox').hidden = !on; document.body.classList.toggle('asking', on)
  if (!v.opening) { v.glideFrom(from); back.glide(from) }
  $('qAsk').setAttribute('aria-pressed', String(on)); suggest(); if (on) $('chatText').focus({ preventScroll: true })
}
/** Things to ask that fit where the person is right now. */
function suggest() {
  const list = result ? ['Why does it break there?', 'Help me draw the fix in my CAD', 'Make it hold twice as much with little plastic'] : ['I am new. Show me how to test a part', 'It is screwed to a wall and holds a 4 kg bag', 'Help me open my own part']
  $('ideas').querySelectorAll('button').forEach(b => b.remove()); $('ideas').append(...list.map(t => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = t; return b }))
}
function newChat() { chat.reset(); coach.stop(); $('chat').replaceChildren(); $('ideas').hidden = false; suggest() }
const send = (text: string) => { if (text.trim() && (!chat.busy || chat.listen)) { $<HTMLTextAreaElement>('chatText').value = ''; void chat.say(text.trim()) } }
/** Simple is where everyone starts. Advanced adds every tool at the top and a list of everything in this test. */
let drawn = '', edgesOn = true
const seen = new Set<string>(), advanced = () => document.body.classList.contains('advanced')
function mode2(on: boolean) {
  document.body.classList.toggle('advanced', on); $('qMode').textContent = on ? 'Simple' : 'Advanced'; $('qMode').setAttribute('aria-pressed', String(on))
  for (const d of all('.props details') as unknown as HTMLDetailsElement[]) d.open = on
  tools(); say(on ? 'Every tool is at the top. Point at one to see what it does.' : 'Back to the simple view.')
}
const TOOLS: Record<string, { act: () => void; can?: () => boolean; on?: () => boolean }> = {
  held: { act: () => view('held'), on: () => now === 'held' }, force: { act: () => view('force'), on: () => now === 'force' }, clear: { act: () => view('clear'), on: () => now === 'clear' }, layers: { act: () => view('layers'), on: () => now === 'layers' },
  run: { act: () => run(), can: () => !running },
  ...Object.fromEntries((['stress', 'limit', 'light'] as Mode[]).map(m => [m, { act: () => { mode = m; v.setMode(m); legend() }, can: () => !!result, on: () => !!result && mode === m }])),
  bend: { act: () => $('tBend').click(), can: () => !!result, on: () => v.bend },
  compare: { act: () => { if (!v.compare) toFix(); compare(!v.compare) }, can: () => !!pickBest(), on: () => v.compare },
  snap: { act: () => { if (setting()) toResult(); void breakIt() }, can: () => !!result && !running, on: () => breaking },
  lighter: { act: () => { const f = fixes.find(f => f.key === 'lighter'); if (f) { choose(f); view('change') } else void lighter() }, can: () => !!result && !running && (light === 'no' || fixes.some(f => f.key === 'lighter')) },
  fit: { act: () => v.home() }, edges: { act: () => { edgesOn = !edgesOn; v.showEdges(edgesOn) }, on: () => edgesOn },
  save: { act: () => save() }, sketch: { act: () => void drawing(), can: () => !!chosen?.pieces.some(q => q.bars) }, report: { act: () => void pdf(), can: () => !!result && !running },
}
for (const b of all('[data-do]')) b.insertAdjacentHTML('afterbegin', icons[({ run: 'run', clear: 'clear' } as Record<string, string>)[b.dataset.do!] ?? b.dataset.do!] ?? '')
$('tools').onclick = e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-do]'); if (b) { TOOLS[b.dataset.do!].act(); tools() } }
$('tools').onpointerover = e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-do]'); if (b) say(`${b.title}.${(b as HTMLButtonElement).disabled ? b.dataset.do === 'sketch' || b.dataset.do === 'compare' ? ' Needs a fix first.' : ' Needs a finished test first.' : ''}`) }
$('qMode').onclick = () => mode2(!advanced())
setInterval(() => { if (advanced() && !document.hidden) tools() }, 250)
/** Bring the tools and the list up to date. Nothing is drawn again unless it changed. */
function tools() {
  if (!part || !advanced()) return
  for (const b of all('[data-do]') as unknown as HTMLButtonElement[]) { const t = TOOLS[b.dataset.do!], off = !(t.can?.() ?? true); if (b.disabled !== off) b.disabled = off; if (t.on) { const p = String(t.on()); if (b.getAttribute('aria-pressed') !== p) b.setAttribute('aria-pressed', p) } }
  const rows: string[] = [], keys: string[] = [], row = (key: string, icon: string, name: string, val: string, on: boolean, cls = '') => { rows.push(`<button data-key="${key}" aria-current="${on}">${icons[icon]}<span>${safe(name)}</span><em class="${cls}">${val}</em></button>`); keys.push(key) }
  const title = (t: string) => rows.push(`<h2>${t}</h2>`)
  title('Part'); row('part', 'part', part.name, '', false); row('size', 'fit', 'Size', part.size.map(num).join(' × '), false)
  title('Set up')
  row('held', 'held', 'Fixed side', held.size ? area(held) : 'Needed', now === 'held', held.size ? '' : 'need')
  loads.forEach((l, i) => row(`load${i}`, 'force', loads.length > 1 ? l.name : 'Push', l.faces.size ? `${num(l.kg)} kg` : 'Needed', (now === 'force' || now === 'weight') && li === i, l.faces.size ? '' : 'need'))
  row('clear', 'clear', 'Keep clear', clear.size ? area(clear) : 'None', now === 'clear'); row('layers', 'layers', 'Print', print().material.name, now === 'layers')
  if (cubes) row('mesh', 'mesh', 'Cubes', cubes.toLocaleString('en'), false)
  if (result) {
    title('Weak spots')
    shown().spots.forEach((s, i) => row(`spot${i}`, 'spot', `Spot ${i + 1}`, pct(used(s)), now === 'results' && spot === s))
    title('Fixes'); row('original', 'part', 'Original', '', !chosen)
    for (const f of fixes) row(f.key, f.whole ? 'lighter' : 'change', CHOICES.find(c => c[0] === f.pick)?.[1] ?? f.label, f.whole ? `${f.grams.toFixed(1).replace('-', '−')} g` : `${num(kgOf() / f.cases[si].peak)} kg`, chosen === f, 'good')
    if (running) title('Looking for more')
  }
  const html = rows.join(''); if (html === drawn) return
  const focus = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('#tree [data-key]')?.dataset.key
  $('tree').innerHTML = drawn = html
  // Only rows that were not there before slide in.
  for (const b of all('#tree [data-key]')) { if (!seen.has(b.dataset.key!)) b.classList.add('new'); if (b.dataset.key === focus) b.focus() }
  seen.clear(); for (const k of keys) seen.add(k)
}
$('tree').onclick = e => {
  const k = (e.target as HTMLElement).closest<HTMLElement>('[data-key]')?.dataset.key; if (!k) return
  const f = fixes.find(f => f.key === k); if (f || k === 'original' || k.startsWith('spot')) auto = false
  if (k === 'held' || k === 'layers' || k === 'clear') view(k)
  else if (k.startsWith('load')) { li = +k.slice(4); fill(); view(loads[li].faces.size ? 'weight' : 'force'); marks() }
  else if (k.startsWith('spot')) { if (chosen) choose(null); spot = shown().spots[+k.slice(4)]; findSpot(); v.lookAt(spot.at, spot.normal); report(); view('results') }
  else if (k === 'original') { choose(null); view('results') }
  else if (f) { choose(f); view('change'); lookAtFix(f); options() }
  else v.home()
  tools()
}

$('qAsk').onclick = () => asking(!!$('chatbox').hidden)
$('chatClose').onclick = () => { asking(false); $('qAsk').focus() }
$('chatNew').onclick = newChat
$('chatForm').onsubmit = e => { e.preventDefault(); send($<HTMLTextAreaElement>('chatText').value) }
$('chatText').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send($<HTMLTextAreaElement>('chatText').value) } }
$('ideas').onclick = e => { const b = (e.target as HTMLElement).closest('button'); if (b) send(b.textContent!) }

// ---- Fusion: only does something when the page is open inside the add-in.
const link = fusion(p => {
  let ready: Ready; try { ready = prepare(p.positions, { sure: true }) } catch (e) { return trouble(e instanceof Refused ? e.trouble : whyNot('')) }
  source = null; put(p.name, ready, undefined, true)
  const on = (faces: Float32Array) => new Set(lyingOn(part.fine.positions, faces, Math.max(0.12, Math.hypot(...part.size) * 0.002)))
  held = on(p.held); loads = p.loads.map((l, i) => ({ name: l.name || `Load ${i + 1}`, faces: new Set([...on(l.faces)].filter(t => !held.has(t))), kg: l.kg > 0 ? l.kg : 1, dir: Object.values(DIRS).includes(l.dir) ? l.dir : '0,0,-1' }))
  if (!loads.length) loads = [fresh()]
  li = 0; fill(); view('weight'); marks(); if (!missing()) run()
}, say)
$('tFusion').onclick = async () => { try { say('Sending to Fusion.'); await link.insert(fileName(chosen ? '-stronger' : ''), stl()) } catch { say('Fusion did not take the part. Export the STL instead.', true) } }

const opening = new Opening(v, () => {
  if (!result) return running ? `Solving ${cubes ? `${cubes.toLocaleString('en')} cubes` : ''} on your computer` : v.busy ? `Printing a ${part.name.toLowerCase()} lying down, so it needs no supports` : 'Ready to test'
  if (v.broken) return `It breaks at about ${num(kgOf() / shown().peak)} kg. It has to hold ${num(kgOf())} kg.`
  if (!chosen) return settled && compared && !bestTry ? `Comparing ${compared.toLocaleString('en')} ways to brace it.` : bestTry && settled ? `Solving the best shapes in full. The top one holds ${num(worstKg() / bestTry.peak)} kg with ${num(bestTry.grams)} g more plastic.` : `${num(kgOf())} kg on it is ${pct(shown().peak)} of what it can take. ${shown().peak >= 1 ? 'It would break where it glows.' : 'The bright spot is the weak point.'}`
  return `${chosen.label} added for ${num(chosen.grams)} g of plastic. Now ${pct(peak())}, so it holds about ${num(kgOf() / peak())} kg.`
}, from => { back.glide(from); if (chosen) lookAtFix(chosen); else if (spot && result) v.lookAt(spot.at, spot.normal); else v.home(); legend(); turns() })
$('dxf').onclick = () => void drawing()
$('openOwn').onclick = () => $('file').click()
$('enterAsk').onclick = () => { opening.leave(); asking(true) }
// Inside Fusion people come to work on their own part, so the opening is skipped.
if (window.adsk || location.hash === '#tool') opening.leave('quick')
void link.ready(() => { opening.leave('quick'); $('tFusion').hidden = false })
{ const arm = samples.find(s => s.id === 'arm')!; put(arm.name, prepare(arm.make()), autoRun(350)); setUp(arm) }
// The page fades in once its lettering is there and the 3D view has drawn, so nobody sees it half built.
void Promise.race([Promise.all(['800 40px "Archivo Variable"', '400 14px "Inter Variable"'].map(f => document.fonts.load(f))), new Promise(r => setTimeout(r, 1500))]).catch(() => {}).then(() => requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('ready'))))
