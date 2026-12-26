import { distance2 } from './distance'
import type { Cut, Kit, Prism, Web } from './cut'
import { Bench, reach, type Arm, type Draft, type Ground } from './truss'
import { families, type Family, type Feature, type Idea, type Piece } from './design'
import { braceFamily, isBrace, rank, type Look, type Probe } from './brace'
import { blocks, holes, offAxis, type Hole } from './holes'
import { unheld } from './lay'
import { infillStiffness, type Material } from './materials'
import { clean, subdivide, weld } from './mesh'
import { openness } from './shade'
import { shell, skin, spread } from './skin'
import { surface } from './nets'
import { cell, connected, sample, solver, trimmed, type Solution } from './solve'
import { bounds, meshVolume, voxelize, type Grid } from './voxel'

/** How the part is printed. walls: solid skin in mm. infill: 0 to 1. */
export interface Print { material: Material; walls: number; infill: number }
/** One thing that happens to the part. Loads are tested one at a time. Force in newtons. */
export interface Load { name: string; pushed: Float32Array; force: [number, number, number] }

export interface Job {
  positions: Float32Array
  /** finer copy of the surface, used for color and bending */
  fine: Float32Array
  held: Float32Array
  loads: Load[]
  print: Print
  /** 0 x, 1 y, 2 z: the direction layers stack up */
  layers: number
  /** 1 or -1: which end of that direction is up on the printer. The part lies on the other end. */
  up?: number
  cubes: number
  /** longest triangle edge for the finer surface, mm */
  edge: number
  /** Where new plastic may go. open: anywhere free. box: not past the part's own outline. same: the shape stays, only the print changes. */
  room?: Space
  /** faces something slides along or sits against: the space in front of them stays empty */
  keep?: Float32Array
  /** earlier fixes that turned out to be in the way, as closed surfaces */
  taken?: Float32Array[]
}
/** A finished search: only the drawings of the fixes it chose. Their strength is always solved again. */
export interface Found { tries: number; list: { d: Named; id: Fix['id']; pick?: Fix['pick'] }[] }
/** Two jobs with the same name ask exactly the same question. */
export function jobName(job: Job): string {
  let a = 2166136261, b = 5381; const put = (v: number) => { const q = Math.round(v * 100) | 0; a = Math.imul(a ^ q, 16777619); b = (Math.imul(b, 33) + q) | 0 }
  for (const l of [job.positions, job.held, ...job.loads.flatMap(l => [l.pushed, l.force]), ...(job.keep ? [job.keep] : []), ...(job.taken ?? [])]) { put(l.length); for (let i = 0; i < l.length; i++) put(l[i]) }
  for (const v of [job.layers, job.up ?? 1, job.cubes, job.edge, job.print.walls, job.print.infill, job.taken?.length ?? 0]) put(v)
  return `${job.print.material.name} ${job.room ?? 'open'} ${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`
}
export type Space = 'open' | 'box' | 'same'
/** Why a simple fix cannot be used. */
export type Why = 'screw' | 'clip' | 'supports' | 'room'
export type Cause = 'layers' | 'bending'
export interface Spot { at: number[]; use: number; cause: Cause; thickness: number; normal: number[] }
/** bands: gap between the largest and smallest pull, which is what polarized light shows */
export interface Fields { move: Float32Array; use: Float32Array; stress: Float32Array; bands: Float32Array }
export interface Case extends Fields { spots: Spot[]; peak: number; biggestMove: number; layerPeaks: number[] }
/** cases: one per load, in the same order. worst: the load closest to breaking the part. */
export interface Result { cases: Case[]; worst: number; peak: number; layerPeaks: number[]; grams: number; iterations: number; cubes: number; h: number }
export type Kind = Feature | 'grow' | 'pad' | 'walls' | 'wall' | 'strut' | 'web'
export interface Fix {
  id: Kind | 'lighter' | 'full'
  /** new material, or the whole new part when plastic was removed */
  patch: Float32Array
  /** its smooth shading */
  normals?: Float32Array
  whole: boolean
  /** layerPeaks: the same reading if the layers stacked along x, y or z */
  cases: { fields: Fields; patchFields: Fields; peak: number; layerPeaks: number[]; biggestMove: number }[]
  peak: number
  /** 0 to 1, how much the highest stress drops */
  drop: number
  /** change in weight as printed */
  grams: number
  size: number
  at: number[]
  thickness: number
  /** what was added, in order */
  pieces: Piece[]
  /** lean: the least plastic that reaches the goal. strong: the lowest stress found. */
  /** the lightest that holds enough, the strongest, or a good middle */
  pick?: 'lean' | 'mid' | 'strong'
  /** the finished part as one body, when it could be merged */
  /** how much open sky each corner of the new plastic sees */
  open?: Float32Array
  solid?: Float32Array
}
/** size in mm. maxGrams: most plastic to add. */
/** Width of one printed line, mm. */
export const LINE = 0.42
/** Radius of the inside corners of a web, mm. */
const ROUND = 3
/** The search aims for a part that uses this much of its limit, so it can take twice the load. */
export const GOAL = 0.5
export interface Ask { size?: number; maxGrams?: number }

export function useOf(s: ArrayLike<number>, o: number, layers: number, mat: Material): { use: number; cause: Cause; vm: number } {
  const x = s[o], y = s[o + 1], z = s[o + 2], a = s[o + 3], b = s[o + 4], c = s[o + 5]
  const vm = Math.sqrt(Math.max(0, ((x - y) ** 2 + (y - z) ** 2 + (z - x) ** 2) / 2 + 3 * (a * a + b * b + c * c)))
  const pull = Math.max(0, [x, y, z][layers]), slide = [Math.hypot(a, c), Math.hypot(a, b), Math.hypot(b, c)][layers]
  const main = vm / mat.along, split = Math.hypot(pull, slide) / mat.between
  return { use: Math.max(main, split), cause: split > main ? 'layers' : 'bending', vm }
}

/** How the reading of useOf changes with each of the six stresses, times w. */
function pullAt(s: ArrayLike<number>, o: number, a: number, mat: Material, w: number, pull: Float32Array) {
  const now = useOf(s, o, a, mat)
  if (now.cause === 'bending') { const [x, y, z] = [s[o], s[o + 1], s[o + 2]], c = w / (mat.along * (now.vm || 1)); pull[o] = c * (x - (y + z) / 2); pull[o + 1] = c * (y - (x + z) / 2); pull[o + 2] = c * (z - (x + y) / 2); for (let i = 3; i < 6; i++) pull[o + i] = 3 * c * s[o + i] }
  else { const sides = [[3, 5], [3, 4], [4, 5]][a], m = Math.hypot(Math.max(0, s[o + a]), s[o + sides[0]], s[o + sides[1]]) || 1, c = w / (mat.between * m); pull[o + a] = c * Math.max(0, s[o + a]); for (const q of sides) pull[o + q] = c * s[o + q] }
}
const insideLoop = (l: [number, number][], x: number, y: number) => { let on = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if ((l[i][1] > y) !== (l[j][1] > y) && x < (l[j][0] - l[i][0]) * (y - l[i][1]) / (l[j][1] - l[i][1]) + l[i][0]) on = !on; return on }
function gap(s: number[]) {
  const m = (s[0] + s[1] + s[2]) / 3, a = s[0] - m, b = s[1] - m, c = s[2] - m, d = s[3], e = s[4], f = s[5]
  const q = Math.sqrt((a * a + b * b + c * c + 2 * (d * d + e * e + f * f)) / 6)
  if (q < 1e-9) return 0
  const det = a * (b * c - e * e) - d * (d * c - e * f) + f * (d * e - b * f), t = Math.acos(Math.max(-1, Math.min(1, det / (2 * q ** 3)))) / 3
  return 2 * q * (Math.cos(t) - Math.cos(t + 2 * Math.PI / 3))
}

const farthest = (...all: Float32Array[]) => { let m = 0; for (const v of all) for (let i = 0; i < v.length; i += 3) m = Math.max(m, Math.hypot(v[i], v[i + 1], v[i + 2])); return m }
const across = (p: Float32Array, i: number) => {
  const t = Math.floor(i / 3) * 9, e = [0, 1, 2].map(a => p[t + 3 + a] - p[t + a]), h = [0, 1, 2].map(a => p[t + 6 + a] - p[t + a])
  const n = [e[1] * h[2] - e[2] * h[1], e[2] * h[0] - e[0] * h[2], e[0] * h[1] - e[1] * h[0]], l = Math.hypot(...n) || 1
  return n.map(v => v / l)
}
/** Average of the few highest readings, so one odd corner does not decide. */
const highest = (top: number[]) => { top.sort((a, b) => b - a); const n = Math.min(4, top.length); let s = 0; for (let i = 0; i < n; i++) s += top[i]; return n ? s / n : 0 }
type Place = Pick<Spot, 'at' | 'normal' | 'thickness'>
/** One family at one size. A design is a list of these, all built onto the original part. */
interface Part { family: Family; size: number; idea: Idea }
/** A design by name, so another processor core can build the same one. on: sizes of the pieces before it when this one was chosen. */
export type Named = { key: string; size: number; on?: number[]; idea?: Idea }[]
const nameOf = (d: Named) => d.map(q => `${q.key}:${q.size.toFixed(3)}${q.on ? `(${q.on.map(v => v.toFixed(3))})` : ''}`).join('+')
/** What a design scored. added: the new plastic, to draw while the search runs. */
export interface Score { peak: number; grams: number; added: Float32Array; idea?: Idea }
/** The shaped layer takes several solves to work out, so its finished shape goes along with its score and nobody works it out twice. */
export const scoreOf = (t: Try | null): Score | null => { const last = t?.parts.at(-1); return t && { peak: t.peak, grams: t.grams, added: t.added, idea: last?.family.id === 'grow' ? last.idea : undefined } }
/** One search for arms. level: how high they reach. seed: where it starts from. start: goes on from these arms. */
export interface Weave { level: number; seed: number; aim: number; start?: Arm[]; /** what the full model said about the start */ peak?: number; rounds?: number; tries?: number; /** how far it may move away from the start, 0 to 1 */ free?: number; /** only makes the arms of the start this much wider */ scale?: number }
export interface Woven { arms: Arm[]; idea: Idea; score: Score }
/** What the search for arms is looking at right now, only to show it. tries: drawings compared since the last one. bars: each arm as from x y z, to x y z, width, height. */
export interface Sketch { tries: number; bars: Float32Array }
/** Scores designs, and solves the chosen ones fully. Other processor cores can do either. */
export interface Rater { score(d: Named): Promise<Score | null>; finish(d: Named, id: Fix['id'], pick?: Fix['pick']): Promise<Fix | null>; weave(q: Weave): Promise<Woven[]> }
/** The answer for the plain part, handed to other cores so they need not solve it again. */
export interface Known { result: Result; strengths: number[] }
/** A design that was solved quickly, only to compare it with others. */
export interface Try { parts: Part[]; peak: number; grams: number; mesh: Float32Array; added: Float32Array; g: Grid; next: Place }

export const cellAt = (g: Grid, x: number, y: number, z: number) => {
  const i = Math.floor((x - g.ox) / g.h), j = Math.floor((y - g.oy) / g.h), k = Math.floor((z - g.oz) / g.h)
  return i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz ? -1 : cell(g, i, j, k)
}

/** Grid corners lying on a chosen face, and the cubes behind it. */
function touch(g: Grid, pts: Float32Array) {
  const corners = new Map<number, number>(), cells = new Set<number>(), NX = g.nx + 1, NY = g.ny + 1
  for (let q = 0; q < pts.length; q += 7) {
    let c = -1
    for (const d of [0.3, 0.7, 1.1]) {
      const t = cellAt(g, pts[q] - pts[q + 3] * g.h * d, pts[q + 1] - pts[q + 4] * g.h * d, pts[q + 2] - pts[q + 5] * g.h * d)
      if (t >= 0 && g.fill[t] > 0) { c = t; break }
    }
    if (c < 0) continue
    cells.add(c)
    const i = c % g.nx, j = Math.floor(c / g.nx) % g.ny, k = Math.floor(c / (g.nx * g.ny)), on: number[] = []
    for (let n = 0; n < 8; n++) {
      const a = i + (n & 1), b = j + ((n >> 1) & 1), d = k + (n >> 2)
      const off = (g.ox + a * g.h - pts[q]) * pts[q + 3] + (g.oy + b * g.h - pts[q + 1]) * pts[q + 4] + (g.oz + d * g.h - pts[q + 2]) * pts[q + 5]
      if (Math.abs(off) < 0.72 * g.h) on.push(a + NX * (b + NY * d))
    }
    for (const o of on) corners.set(o, (corners.get(o) ?? 0) + pts[q + 6] / on.length)
  }
  return { corners, cells }
}

/** Corners shared by several triangles are worked out once. first[i]: the corner that i repeats, or i itself. */
const shared = new WeakMap<Float32Array, Int32Array>()
function firsts(p: Float32Array) { let first = shared.get(p); if (!first) shared.set(p, first = weld(p, 1e4)); return first }
/** Where stress is read: corners spread evenly, about two to a cube, however the surface is cut into triangles. */
const probes = new WeakMap<Float32Array, Int32Array>()
function probed(p: Float32Array, h: number) {
  let list = probes.get(p)
  if (!list) { const near = weld(p, 2 / h), out: number[] = []; for (let i = 0; i < near.length; i++) if (near[i] === i) out.push(i); probes.set(p, list = Int32Array.from(out)) }
  return list
}

function fields(g: Grid, s: Solution, p: Float32Array, layers: number, mat: Material): Fields {
  const n = p.length / 3, move = new Float32Array(p.length), use = new Float32Array(n), stress = new Float32Array(n * 6), bands = new Float32Array(n), a: number[] = [], b: number[] = [], near: number[] = [], w = g.h * 0.8, first = firsts(p)
  for (let i = 0; i < n; i++) {
    const o = first[i]
    if (o < i) { move.copyWithin(i * 3, o * 3, o * 3 + 3); stress.copyWithin(i * 6, o * 6, o * 6 + 6); use[i] = use[o]; bands[i] = bands[o]; continue }
    sample(g, s, s.u, 3, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], a)
    sample(g, s, s.stress, 6, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], b)
    move.set(a, i * 3); stress.set(b, i * 6)
    use[i] = useOf(b, 0, layers, mat).use
    // Picture only: average close neighbors so the bands do not show the cube steps.
    const soft = b.slice()
    for (let q = 0; q < 6; q++) {
      const d = q % 2 ? w : -w, ax = q >> 1
      sample(g, s, s.stress, 6, p[i * 3] + (ax === 0 ? d : 0), p[i * 3 + 1] + (ax === 1 ? d : 0), p[i * 3 + 2] + (ax === 2 ? d : 0), near)
      for (let k = 0; k < 6; k++) soft[k] += near[k]
    }
    bands[i] = gap(soft) / 7
  }
  return { move, use, stress, bands }
}

/** True within r of any of the points. */
function nearAny(p: Float32Array, r: number) {
  const m = new Map<string, number[]>(), at = (v: number) => Math.floor(v / r)
  for (let q = 0; q < p.length; q += 7) { const k = `${at(p[q])},${at(p[q + 1])},${at(p[q + 2])}`, l = m.get(k); if (l) l.push(q); else m.set(k, [q]) }
  return (x: number, y: number, z: number) => {
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++)
      for (const q of m.get(`${at(x) + i},${at(y) + j},${at(z) + k}`) ?? []) if ((p[q] - x) ** 2 + (p[q + 1] - y) ** 2 + (p[q + 2] - z) ** 2 < r * r) return true
    return false
  }
}

export class Analysis {
  g!: Grid
  base!: Solution[]
  result!: Result
  /** 1: probably needed for something. 2: the person said so, or it is outside the part's outline. */
  private keepOut!: Uint8Array
  /** Faces that touch something else: held, pushed, and the ones to keep clear. */
  private get busy() { return [this.job.held, ...this.job.loads.map(l => l.pushed), ...(this.job.keep ? [this.job.keep] : [])] }
  /** The part's outline, when new plastic has to stay inside it. */
  private get within() { if ((this.job.room ?? 'open') === 'open') return undefined; return this.outline ??= bounds(this.job.positions) }
  private outline?: { min: number[]; max: number[] }
  private skip!: (p: Float32Array, i: number) => boolean
  private nearHeld!: (x: number, y: number, z: number) => boolean
  private holes: Hole[] = []
  /** The way in for each screw, as far as it runs free. */
  private paths: Hole[] = []
  private tried = new Map<string, Try | null>()
  /** exact solid geometry; without it only grown supports are possible */
  kit: Kit | null = null
  constructor(public job: Job) {}

  /** The same part and answer, looking for fixes that leave other space free. */
  again(space: Pick<Job, 'room' | 'keep' | 'taken'>): Analysis {
    const b = new Analysis({ ...this.job, ...space }); b.kit = this.kit; b.base = this.base; b.prepare(); b.solve(undefined, this.known); return b
  }

  prepare() {
    const raw = voxelize(this.job.positions, this.job.cubes, 7), t = touch(raw, this.job.held)
    if (!t.cells.size) throw new Error('Pick a face that holds the part still.')
    const keep = connected(raw, t.cells)
    this.g = trimmed(raw, keep)
    for (const l of this.job.loads) if (!touch(this.g, l.pushed).cells.size) throw new Error(`The faces for ${l.name} are not joined to the held faces, so the force cannot reach them.`)
    return this.g
  }

  /** Wall thickness for the version being solved, when it differs from the print settings. */
  private thick: number | null = null
  private wallShare(g: Grid) {
    const walls = this.thick ?? this.job.print.walls, out = distance2(g.nx, g.ny, g.nz, c => g.fill[c] < 0.5)
    // A cube at this depth covers one cube of thickness. The part inside the wall is solid.
    return (c: number) => Math.min(1, Math.max(0, walls / g.h - (Math.sqrt(out[c]) - 1)))
  }

  /** Walls stay solid, the inside gets the stiffness of the infill. */
  private printed(g: Grid): Grid {
    const { infill } = this.job.print
    if (infill >= 1) return { ...g, stiff: undefined }
    const soft = infillStiffness(infill), share = this.wallShare(g), stiff = new Float32Array(g.fill.length)
    for (let c = 0; c < stiff.length; c++) if (g.fill[c] > 0) { const w = share(c); stiff[c] = g.fill[c] * (w + (1 - w) * soft) }
    return { ...g, stiff }
  }

  weight(g: Grid) {
    const { infill, material } = this.job.print, share = infill < 1 ? this.wallShare(g) : () => 1
    let v = 0
    for (let c = 0; c < g.fill.length; c++) if (g.fill[c] > 0) { const w = share(c); v += g.fill[c] * (w + (1 - w) * infill) }
    return v * g.h ** 3 * material.density
  }

  private strengths?: number[]
  get known(): Known { return { result: this.result, strengths: this.strengths! } }
  private solver(g: Grid) { const ask = solver(this.printed(g), new Set(touch(g, this.job.held).corners.keys()), this.job.print.material.E, this.strengths); this.strengths ??= ask.strengths; return ask }
  /** The moves of the plain part, carried on into new plastic beside it. A good first guess for a design that only adds a little. */
  private near(had: Solution, now: { nodeAt: Int32Array; nn: number }, g: Grid): Float64Array {
    const u = new Float64Array(now.nn * 3), set = new Uint8Array(now.nn), NX = g.nx + 1, plane = NX * (g.ny + 1), by = [1, -1, NX, -NX, plane, -plane]; let left: number[] = []
    now.nodeAt.forEach((n, c) => { if (n < 0) return; const o = had.nodeAt[c]; if (o < 0) { left.push(c); return } set[n] = 1; for (let a = 0; a < 3; a++) u[n * 3 + a] = had.u[o * 3 + a] })
    for (let round = 0; left.length && round < 60; round++) { const got: number[] = []; left = left.filter(c => { const n = now.nodeAt[c]; let k = 0; const s = [0, 0, 0]; for (const d of by) { const o = now.nodeAt[c + d]; if (o >= 0 && set[o] === 1) { k++; for (let a = 0; a < 3; a++) s[a] += u[o * 3 + a] } } if (!k) return true; for (let a = 0; a < 3; a++) u[n * 3 + a] = s[a] / k; got.push(n); return false }); for (const n of got) set[n] = 1 }
    return u
  }
  private run(g: Grid, onStep?: (i: number, r: number) => void, close = 1e-5, from = g !== this.g ? this.base : undefined): Solution[] {
    const ask = this.solver(g)
    return this.job.loads.map((l, i) => ask(touch(g, l.pushed).corners, l.force, onStep, close, from?.[i] && this.near(from[i], ask, g)))
  }

  private peak(p: Float32Array, f: Fields, layers: number, hidden?: (i: number) => boolean) {
    const top: number[] = []
    for (const i of probed(p, this.g.h)) if (!this.skip(p, i) && !hidden?.(i)) top.push(useOf(f.stress, i * 6, layers, this.job.print.material).use)
    return highest(top)
  }
  /** The same reading straight from the solver, without the fields that are only needed for the picture. */
  private quick(g: Grid, s: Solution, p: Float32Array, hidden?: (i: number) => boolean) {
    const top: number[] = [], out: number[] = [], { layers, print } = this.job
    for (const i of probed(p, this.g.h)) if (!this.skip(p, i) && !hidden?.(i)) { sample(g, s, s.stress, 6, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], out); top.push(useOf(out, 0, layers, print.material).use) }
    return highest(top)
  }

  /** Thinnest way through the part at a point on its surface. On an edge the surface direction alone can point along the width. */
  private thicknessAt(g: Grid, at: number[], n: number[]) {
    const c0 = [0, 1, 2].map(a => (at[a] - n[a] * g.h * 0.7 - [g.ox, g.oy, g.oz][a]) / g.h - 0.5), solid = (x: number[]) => { const [i, j, k] = x.map(Math.round); return i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz ? 0 : Math.max(0, g.fill[cell(g, i, j, k)]) }
    let start: number[] | null = null, near = Infinity
    for (let k = -2; k <= 2; k++) for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const q = [c0[0] + i, c0[1] + j, c0[2] + k], d = Math.hypot(i, j, k); if (d < near && solid(q) > 0.9) { near = d; start = q } }
    if (!start) return 0
    // Go to the middle first. Just under a round surface, a line sideways would come out short.
    const span = (x: number[], w: number[]) => { let d = solid(x), out = [0, 0]; for (const side of [1, -1]) for (let q = 1; q < 200; q++) { const v = solid(x.map((y, a) => y + w[a] * q * side)); d += v; if (v < 0.5) break; out[side > 0 ? 0 : 1] = q } return { d, mid: (out[0] - out[1]) / 2 } }
    const first = span(start, n), middle = start.map((x, a) => x + n[a] * first.mid); let thin = first.d
    for (const w of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) thin = Math.min(thin, span(middle, w).d)
    return thin * g.h
  }

  solve(onStep?: (i: number, r: number) => void, had?: Known): Result {
    const { job, g } = this, p = job.fine
    if (had) this.strengths = had.strengths; else this.base = this.run(g, onStep)
    // Right at the held face the math spikes, so read the stress just beside it.
    const near = nearAny(job.held, g.h * 1.5), known = new WeakMap<Float32Array, Uint8Array>()
    this.skip = (p, i) => {
      let list = known.get(p)
      if (!list) { const first = firsts(p); list = new Uint8Array(first.length); for (let q = 0; q < list.length; q++) list[q] = first[q] < q ? list[first[q]] : +near(p[q * 3], p[q * 3 + 1], p[q * 3 + 2]); known.set(p, list) }
      return list[i] === 1
    }
    this.nearHeld = near
    const mat = job.print.material, cases = had ? had.result.cases : this.base.map((sol): Case => {
    const f = fields(g, sol, p, job.layers, mat)
    const order = Array.from(f.use.keys()).filter(i => !this.skip(p, i)).sort((a, b) => f.use[b] - f.use[a])
    const spots: Spot[] = [], size = Math.hypot(g.nx, g.ny, g.nz) * g.h
    for (const i of order) {
      if (spots.length === 3 || (spots[0] && f.use[i] < spots[0].use * 0.45)) break
      const at = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
      if (spots.some(s => Math.hypot(...s.at.map((v, a) => v - at[a])) < size * 0.16)) continue
      const normal = across(p, i)
      spots.push({ at, use: f.use[i], cause: useOf(f.stress, i * 6, job.layers, mat).cause, normal, thickness: this.thicknessAt(g, at, normal) })
    }
    const biggestMove = farthest(f.move)
    return { ...f, spots, peak: this.peak(p, f, job.layers), biggestMove, layerPeaks: [0, 1, 2].map(a => this.peak(p, f, a)) }
    })
    // Space that must stay empty: whatever the held and pushed faces press against.
    this.keepOut = new Uint8Array(g.fill.length)
    for (const pts of [job.held, ...job.loads.map(l => l.pushed)]) for (let q = 0; q < pts.length; q += 7) for (let s = 0.6; s < 14; s += 0.5) {
      const c = cellAt(g, pts[q] + pts[q + 3] * s * g.h, pts[q + 1] + pts[q + 4] * s * g.h, pts[q + 2] + pts[q + 5] * s * g.h)
      if (c < 0 || (g.fill[c] > 0.5 && s > 1.2)) break
      this.keepOut[c] = 1
    }
    // Screws and pins need a clear way in, so nothing is built in line with a hole.
    this.holes = holes(job.positions); this.paths = this.holes.map(q => ({ ...q }))
    for (const [n_, q] of this.holes.entries()) for (const way of [1, -1]) for (let z = 0; z < 400; z += g.h * 0.5) {
      const c = q.at.map((v, a) => v + q.dir[a] * z * way), mid = cellAt(g, c[0], c[1], c[2]); if (mid < 0 || g.fill[mid] > 0.9) break
      if (way > 0) this.paths[n_].hi = Math.max(this.paths[n_].hi, z); else this.paths[n_].lo = Math.min(this.paths[n_].lo, -z)
      const n = Math.ceil(q.r / g.h) + 1, i0 = mid % g.nx, j0 = Math.floor(mid / g.nx) % g.ny, k0 = Math.floor(mid / (g.nx * g.ny))
      for (let k = Math.max(0, k0 - n); k <= Math.min(g.nz - 1, k0 + n); k++) for (let j = Math.max(0, j0 - n); j <= Math.min(g.ny - 1, j0 + n); j++) for (let i = Math.max(0, i0 - n); i <= Math.min(g.nx - 1, i0 + n); i++) {
        const o = cell(g, i, j, k); if (g.fill[o] < 0.5 && offAxis(q, [g.ox + (i + 0.5) * g.h, g.oy + (j + 0.5) * g.h, g.oz + (k + 0.5) * g.h]) < q.r - g.h * 0.3) this.keepOut[o] = 1
      }
    }
    this.reserve()
    if (had) return this.result = had.result
    let cubes = 0
    for (const v of g.fill) if (v > 0) cubes++
    const peaks = cases.map(c => c.peak), worst = peaks.indexOf(Math.max(...peaks))
    return this.result = { cases, worst, peak: peaks[worst], layerPeaks: [0, 1, 2].map(a => Math.max(...cases.map(c => c.layerPeaks[a]))), grams: this.weight(g), iterations: this.base[0].iterations, cubes, h: g.h }
  }
  /** Space the person needs, on top of what the part itself gives away. */
  private reserve() {
    const { g, job, keepOut } = this, plane = g.nx * g.ny, box = this.within
    if (box) for (let c = 0; c < keepOut.length; c++) { const at = [g.ox + (c % g.nx + 0.5) * g.h, g.oy + (Math.floor(c / g.nx) % g.ny + 0.5) * g.h, g.oz + (Math.floor(c / plane) + 0.5) * g.h]; if (at.some((v, a) => v < box.min[a] || v > box.max[a])) keepOut[c] = 2 }
    // Straight out from each face, until something solid or the end of the block of cubes.
    const p = job.keep ?? []
    for (let q = 0; q < p.length; q += 7) for (let s = 0.6; s < 400; s += 0.5) {
      const c = cellAt(g, p[q] + p[q + 3] * s * g.h, p[q + 1] + p[q + 4] * s * g.h, p[q + 2] + p[q + 5] * s * g.h)
      if (c < 0 || (g.fill[c] > 0.5 && s > 1.2)) break
      if (g.fill[c] <= 0.5) keepOut[c] = 2
    }
    // A fix that was in the way: the place it stood in, with some room around it.
    for (const t of job.taken ?? []) {
      const was = voxelize(t, 0, 0, g), far = distance2(g.nx, g.ny, g.nz, c => was.fill[c] > 0.05 && g.fill[c] < 0.5), reach = (Math.hypot(g.nx - 14, g.ny - 14, g.nz - 14) * 0.05) ** 2
      for (let c = 0; c < keepOut.length; c++) if (far[c] <= reach && g.fill[c] < 0.5) keepOut[c] = 2
    }
  }
  private get spot(): Place { return this.result.cases[this.result.worst].spots[0] }

  /** New plastic hides some of the old surface. Stress is not read there. */
  private covered(g: Grid) {
    const { fine } = this.job
    return (i: number) => {
      const n = across(fine, i), c = cellAt(g, fine[i * 3] + n[0] * g.h * 0.6, fine[i * 3 + 1] + n[1] * g.h * 0.6, fine[i * 3 + 2] + n[2] * g.h * 0.6)
      return c >= 0 && g.fill[c] > 0.5 && !(this.g.fill[c] > 0.5)
    }
  }
  private cubes(mesh: Float32Array) { const g = voxelize(mesh, 0, 0, this.g); return trimmed(g, connected(g, [this.g.fill.findIndex((v, c) => v > 0.9 && g.fill[c] > 0.9)])) }

  /** Every way to strengthen the weakest spot of a version. */
  private options(mesh: Float32Array, g: Grid, spot: Place, only?: Feature): Family[] {
    const at = (q: number[]) => cellAt(g, q[0], q[1], q[2]), { job } = this, close = nearAny(Float32Array.from(this.busy.flatMap(p => [...p])), g.h * 0.5)
    return families(mesh, spot, {
      size: g.h, up: [0, 1, 2].map(a => a === job.layers ? job.up ?? 1 : 0), bed: this.bed, holes: this.holes, solidAt: q => { const c = at(q); return c >= 0 && g.fill[c] > 0.4 }, freeAt: q => { const c = at(q); return c >= 0 && g.fill[c] < 0.6 && !this.keepOut[c] },
      // Held and pushed faces touch something else, so they stay where they are.
      busy: t => { for (let i = 0; i < t.length; i += 9) for (const [u, v] of [[0.33, 0.33], [0.1, 0.1], [0.8, 0.1], [0.1, 0.8]]) { const q = [0, 1, 2].map(a => t[i + a] + (t[i + 3 + a] - t[i + a]) * u + (t[i + 6 + a] - t[i + a]) * v); if (close(q[0], q[1], q[2])) return true } return false },
    }, only)
  }
  /** Stress at every surface corner, counted all the way through the wall: the far side of a wall helps carry the load too. points: x y z use. */
  private through(points: number[][], wide: number, floor: number): Float32Array {
    const p = this.job.fine, first = firsts(p), out = new Float32Array(p.length / 3).fill(floor), cellsize = wide / 5, high = new Map<string, number[]>(), box = new Map<string, number[][]>(), at = (v: number) => Math.floor(v / wide)
    for (const q of points) if (q[3] > floor) { const k = `${Math.floor(q[0] / cellsize)},${Math.floor(q[1] / cellsize)},${Math.floor(q[2] / cellsize)}`, o = high.get(k); if (!o || o[3] < q[3]) high.set(k, q) }
    for (const q of high.values()) { const k = `${at(q[0])},${at(q[1])},${at(q[2])}`, l = box.get(k); if (l) l.push(q); else box.set(k, [q]) }
    // Corners in the same box share one list of what is near them.
    const lists = new Map<number, number[][]>(), around = (i: number, j: number, k: number) => {
      const key = (i + 4096) + 8192 * ((j + 4096) + 8192 * (k + 4096)), had = lists.get(key); if (had) return had
      const l: number[][] = []; for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) l.push(...box.get(`${i + a},${j + b},${k + c}`) ?? [])
      lists.set(key, l); return l
    }
    for (let i = 0; i < out.length; i++) {
      if (first[i] < i) { out[i] = out[first[i]]; continue }
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2]
      for (const q of around(at(x), at(y), at(z))) { const d = ((x - q[0]) ** 2 + (y - q[1]) ** 2 + (z - q[2]) ** 2) / wide ** 2; if (d < 1) out[i] = Math.max(out[i], floor + (q[3] - floor) * (1 - d * d)) }
    }
    return out
  }
  private room?: Float32Array
  /** Beside a face that touches something, new plastic fades out so it does not get in the way. Around the corner from it, there is room. */
  private fade(): Float32Array {
    if (this.room) return this.room
    const { job, g } = this, p = job.fine, out = new Float32Array(p.length / 3), reach = g.h * 3.5, touching = new Map<string, number[]>(), box = (v: number) => Math.floor(v / reach), seen = new Set<string>(), first = firsts(p)
    for (const q of this.busy) for (let i = 0; i < q.length; i += 7) { const same = `${Math.round(q[i] / g.h)},${Math.round(q[i + 1] / g.h)},${Math.round(q[i + 2] / g.h)}`; if (seen.has(same)) continue; seen.add(same); const k = `${box(q[i])},${box(q[i + 1])},${box(q[i + 2])}`, l = touching.get(k); if (l) l.push(...q.subarray(i, i + 6)); else touching.set(k, [...q.subarray(i, i + 6)]) }
    for (let i = 0; i < out.length; i++) {
      if (first[i] < i) { out[i] = out[first[i]]; continue }
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2], n = across(p, i); let d = reach
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const l = touching.get(`${box(x) + a},${box(y) + b},${box(z) + c}`); if (l) for (let q = 0; q < l.length; q += 6) if (l[q + 3] * n[0] + l[q + 4] * n[1] + l[q + 5] * n[2] > 0.6) d = Math.min(d, Math.hypot(l[q] - x, l[q + 1] - y, l[q + 2] - z)) }
      const k = Math.min(1, Math.max(0, d / reach - 0.2) / 0.8), under = -n[job.layers] * (job.up ?? 1)
      // Nothing grows on the underside, where it would lift the part off the plate or hang in the air.
      out[i] = k * k * (3 - 2 * k) * (1 - Math.min(1, Math.max(0, (under - 0.45) / 0.25)))
    }
    return this.room = out
  }
  /** Points where stress is read on a version: the old surface that still shows, and the new one. */
  private readings(t: Try, sols: Solution[], floor: number): number[][] {
    const out: number[][] = [], hide = this.covered(t.g), { fine, layers, print } = this.job, s: number[] = []
    for (const p of [fine, t.added]) for (const i of probed(p, this.g.h)) {
      if (this.skip(p, i) || (p === fine && hide(i))) continue
      let use = 0; for (const q of sols) { sample(t.g, q, q.stress, 6, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], s); use = Math.max(use, useOf(s, 0, layers, print.material).use) }
      if (use > floor) out.push([p[i * 3], p[i * 3 + 1], p[i * 3 + 2], use])
    }
    return out
  }

  /**
   * Works on any shape, scans included: a smooth layer whose thickness is worked out for every spot.
   * After each solve, spots above the goal get thicker and spots below it get thinner, so plastic ends up only where it carries load.
   */
  private skinFamily(goal: number): Family {
    let made: Idea | null | undefined
    const { job, g } = this, p = job.fine, t = Math.max(1, this.spot.thickness), most = Math.max(1.2, t * 0.9), wide = Math.max(t, g.h * 2) * 1.15
    const shapeOf = (T: Float32Array): Idea | null => {
      let top = 0; for (const v of T) top = Math.max(top, v); if (top < 0.3) return null
      const around = shell(p, T.map(v => v / top), top, g.h * 0.55), tris = around && skin(around, top, this.holes, (x, y, z) => { const c = cellAt(g, x, y, z); return c < 0 || !!this.keepOut[c] || [x, y, z][job.layers] * (job.up ?? 1) < this.bed })
      return tris && { piece: { id: 'grow', at: [...this.spot.at], size: Math.round(top * 10) / 10, wide: 0, legs: [] }, shapes: [{ type: 'body', tris }] }
    }
    const tune = () => {
      const room = this.fade(), blur = Math.max(8, Math.min(48, Math.round((0.55 * t / job.edge) ** 2 * 1.7))), use: number[][] = [], floor = goal * 0.45
      for (const i of probed(p, g.h)) if (!this.skip(p, i)) { let u = 0; for (const c of this.result.cases) u = Math.max(u, c.use[i]); if (u > floor) use.push([p[i * 3], p[i * 3 + 1], p[i * 3 + 2], u]) }
      let read = this.through(use, wide, floor), T = new Float32Array(read.length), best: Try | null = null
      // A wall in bending needs its thickness to grow with the square root of the stress.
      for (let i = 0; i < T.length; i++) T[i] = Math.min(most, t * 0.5 * Math.max(0, Math.sqrt(read[i] / goal) - 1))
      for (let round = 0; round < 7; round++) {
        T = spread(p, T, blur, room)
        const idea = shapeOf(T), now = idea && this.rate([{ family: { id: 'grow', key: `skin${goal.toFixed(3)}.${round}`, lo: 1, hi: 1, make: () => idea }, size: 1 }]); if (!now) break
        const was: Try | null = best; best = leaner(best, now, GOAL * 0.985, this.result.grams)
        if (round === 6 || (was && best === was && round > 1)) break
        read = this.through(this.readings(now, this.last!, floor), wide + 1, floor)
        for (let i = 0; i < T.length; i++) { const k = read[i] / goal; T[i] = Math.min(most, k > 1 ? Math.max(T[i] * Math.min(1.5, k), t * 0.5 * (Math.sqrt(k) - 1)) : T[i] * Math.max(0.55, k ** 0.8)) }
      }
      return best && best.parts[0].idea
    }
    return { id: 'grow', key: `grow${goal.toFixed(3)}`, lo: 1, hi: 1, make: () => made === undefined ? made = tune() : made }
  }
  /** What most people do first: make the wall thicker right where it cracks, fading out around it. */
  private padFamily(): Family {
    const { job, g, spot } = this, p = job.fine, t = Math.max(1.2, spot.thickness), wide = Math.max(t * 3, g.h * 6)
    return { id: 'pad', key: 'pad', lo: Math.max(0.6, t * 0.25), hi: Math.min(6, t), make: size => {
      const room = this.fade(), T = new Float32Array(p.length / 3), top = Math.round(size * 10) / 10; let most = 0
      for (let i = 0; i < T.length; i++) { const k = 1 - (Math.hypot(p[i * 3] - spot.at[0], p[i * 3 + 1] - spot.at[1], p[i * 3 + 2] - spot.at[2]) / wide) ** 2; if (k > 0) most = Math.max(most, T[i] = Math.min(1, k * 1.8) * room[i]) }
      if (most < 0.3) return null
      const around = shell(p, T, top, g.h * 0.55), tris = around && skin(around, top, this.holes, (x, y, z) => { const c = cellAt(g, x, y, z); return c < 0 || !!this.keepOut[c] || [x, y, z][job.layers] * (job.up ?? 1) < this.bed })
      return tris && { piece: { id: 'pad', at: [...spot.at], size: top, wide: 0, legs: [Math.round(wide)] }, shapes: [{ type: 'body', tris }] }
    } }
  }
  /** The part as seen along the way it prints, for the shape optimizer. z: the heights new plastic may fill, along the layers. */
  private ground([z0, z1]: [number, number], cells = 9500): Ground | null {
    const { job } = this, a = job.layers, A = (a + 1) % 3, B = (a + 2) % 3, box = bounds(job.positions), d = Math.max(0.35, Math.sqrt((box.max[A] - box.min[A]) * (box.max[B] - box.min[B]) / cells)), pad = job.room === 'box' ? 1 : 8, count = [0, 0, 0], from = [0, 0, 0]
    for (let q = 0; q < 3; q++) { const n = q === a ? 0 : pad; count[q] = Math.ceil((box.max[q] - box.min[q]) / d - 1e-6) + n * 2; from[q] = (box.max[q] + box.min[q]) / 2 - count[q] * d / 2 }
    const g = voxelize(job.positions, 0, 0, { nx: count[0], ny: count[1], nz: count[2], h: d, ox: from[0], oy: from[1], oz: from[2], fill: new Float32Array(0) }), { stiff } = this.printed(g), nx = count[A], ny = count[B], n = nx * ny, own = new Float32Array(n), room = new Float32Array(n), empty = new Float32Array(n), solid = new Uint8Array(n), land = new Uint8Array(n), way = new Uint8Array(n), stay = this.avoid([z0, z1]), skip = new Uint8Array(n), top = (job.up ?? 1) > 0 ? z1 : z0
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const c = i + nx * j, q = [0, 0, 0]; q[A] = i; q[B] = j; let shut = false, filled = 0, tall = 0, end = 0, ends = 0
      for (let k = 0; k < count[a]; k++) { q[a] = k; const o = cell(g, q[0], q[1], q[2]), z = from[a] + (k + 0.5) * d; own[c] += (stiff ?? g.fill)[o] * d; if (z < z0 || z > z1) continue; tall += d; filled += g.fill[o] * d; if (Math.abs(z - top) < Math.max(1.2, d)) { ends++; end += g.fill[o] } if (g.fill[o] < 0.5) { const t = cellAt(this.g, from[0] + (q[0] + 0.5) * d, from[1] + (q[1] + 0.5) * d, from[2] + (q[2] + 0.5) * d); if (t < 0 || (this.keepOut[t] && this.g.fill[t] <= 0.5)) shut = true } }
      solid[c] = +(filled > Math.max(d * 0.5, tall * 0.2)); land[c] = +(filled > tall * 0.55 && end > ends * 0.5); const x = from[A] + (i + 0.5) * d, y = from[B] + (j + 0.5) * d, out = job.room === 'box' && (x < box.min[A] || x > box.max[A] || y < box.min[B] || y > box.max[B]); empty[c] = tall - filled; way[c] = +stay.some(l => insideLoop(l, x, y)); room[c] = shut || way[c] || out || tall - filled < d * 0.3 ? 0 : tall - filled
    }
    const near = (p: Float32Array, q: number) => { const x = (p[q + A] - p[q + 3 + A] * d * 0.5 - from[A]) / d, y = (p[q + B] - p[q + 3 + B] * d * 0.5 - from[B]) / d; return [Math.min(nx, Math.max(0, x)), Math.min(ny, Math.max(0, y))] }, held = new Set<number>(), W = nx + 1
    for (let q = 0; q < job.held.length; q += 7) { const [x, y] = near(job.held, q); held.add(Math.round(x) + W * Math.round(y)); const r = Math.ceil(this.g.h * 1.5 / d); for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const u = Math.floor(x) + i, v = Math.floor(y) + j; if (u >= 0 && v >= 0 && u < nx && v < ny) skip[u + nx * v] = 1 } }
    // Only the pull that lies in the drawing can be taken by a flat web.
    const loads = job.loads.filter(l => Math.hypot(l.force[A], l.force[B]) > Math.abs(l.force[a]) * 1.2).map(l => { const f = new Float64Array(W * (ny + 1) * 2); let sum = 0; for (let q = 6; q < l.pushed.length; q += 7) sum += l.pushed[q]; for (let q = 0; q < l.pushed.length; q += 7) { const [x, y] = near(l.pushed, q), i = Math.min(nx - 1, Math.floor(x)), j = Math.min(ny - 1, Math.floor(y)), u = x - i, v = y - j; for (const [p, r, w] of [[0, 0, (1 - u) * (1 - v)], [1, 0, u * (1 - v)], [0, 1, (1 - u) * v], [1, 1, u * v]]) { const o = (i + p + W * (j + r)) * 2, k = w * l.pushed[q + 6] / sum; f[o] += l.force[A] * k; f[o + 1] += l.force[B] * k } } return f })
    return loads.length && held.size > 2 ? { nx, ny, d, ox: from[A], oy: from[B], void: empty, own, room, way, solid, land, held, loads, skip, E: job.print.material.E } : null
  }
  /** Heights worth filling to: the flat faces of the part above the bed, the tallest first. */
  levels(): number[] {
    const { positions: p, layers: a, up = 1 } = this.job, at = new Map<number, number>()
    for (let t = 0; t < p.length; t += 9) if (Math.abs(p[t + a] - p[t + 3 + a]) < 1e-3 && Math.abs(p[t + a] - p[t + 6 + a]) < 1e-3) { const k = Math.round(p[t + a] * up * 10) / 10, [u, v] = [(a + 1) % 3, (a + 2) % 3]; at.set(k, (at.get(k) ?? 0) + Math.abs((p[t + 3 + u] - p[t + u]) * (p[t + 6 + v] - p[t + v]) - (p[t + 3 + v] - p[t + v]) * (p[t + 6 + u] - p[t + u])) / 2) }
    let top = -Infinity; for (let i = a; i < p.length; i += 3) top = Math.max(top, p[i] * up)
    const all = (top - this.bed), big = [...at].filter(([z, area]) => z > this.bed + Math.max(2, this.g.h * 2) && area > this.g.h ** 2 * 12).sort((x, y) => y[1] - x[1]).map(q => q[0])
    return [...new Set([top, ...big.slice(0, 3), this.bed + all * 0.5].map(z => Math.round(z * 10) / 10))]
  }
  /** Arms as a shape: straight bars that end exactly where the part begins, rounded into it. */
  drawn(arms: Arm[], z: [number, number], bench: Bench): Web {
    const core: [number, number][] = [], loops = arms.map((m): [number, number][] => { const { a, b } = m, L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], s = bench.shown(m); if (s) for (const k of [0.25, 0.5, 0.75]) { const t = s[0] + (s[1] - s[0]) * k; core.push([a[0] + u[0] * t, a[1] + u[1] * t]) } return bench.corners(m) ?? [] }).filter(l => l.length)
    return { type: 'web', loops: loops.map(l => l.map(p => p.map(v => Math.round(v * 100) / 100) as [number, number])), axis: this.job.layers, z, avoid: this.avoid(z), core, r: ROUND, thin: 1 }
  }
  /**
   * Finds arms for one height. The flat model compares hundreds of drawings in a few seconds, the full model checks the best one,
   * and what it says corrects the flat model for the next round.
   */
  weave({ level, seed, aim, start, peak, rounds = 3, tries = 4000, free = 0.3, scale }: Weave): Woven[] {
    const { job } = this, mat = job.print.material, z = [this.bed * (job.up ?? 1), level * (job.up ?? 1)].sort((x, y) => x - y) as [number, number], key = z.join(), bench = this.benches.get(key) ?? (() => { const fine = this.ground(z); const g = fine && this.ground(z, 4200); if (!g) return null; const b = new Bench(g, fine!, mat.along, Math.max(1.6, LINE * 4), 3); return b.works ? b : null })(); this.benches.set(key, bench); if (!bench) return []
    const show = (arms: Arm[]) => { this.shown = performance.now(); this.watch?.({ tries: bench.tries - bench.told, bars: this.bars(arms, z, bench) }); bench.told = bench.tries }, tell = this.watch && ((q: Draft) => { if (performance.now() - this.shown > 130) show(q.arms) })
    const out: Woven[] = [], whole = meshVolume(job.positions); let flat = aim * bench.plain / this.result.peak, now = start ?? []
    const had = start && peak && bench.try(start); if (had) flat = had.peak * aim * 0.98 / peak!
    for (let i = 0; i < (scale ? 1 : rounds); i++) {
      const cost = (q: Draft) => q.add / whole + (q.peak > flat ? 1.2 * (q.peak / flat - 1) : 0), again = i > 0 || !!start, runs = scale ? [] : Array.from({ length: again ? 2 : 3 }, (_, k) => bench.tune(now, flat, whole, tries, seed * 100 + i * 10 + k, again ? free : 1, start ? 5 : 4, tell)!), d = scale ? { arms: bench.resize(start!, scale) } : runs.reduce((a, b) => cost(b) < cost(a) ? b : a); if (!d.arms.length || (scale && !bench.try(d.arms))) break
      if (this.watch) show(d.arms)
      const idea = this.woven(d.arms, z, bench), t = this.rate([{ family: { id: 'web', key: `web${JSON.stringify(d.arms)}${key}`, lo: 1, hi: 1, make: () => idea }, size: 1 }]); if (!t) { now = out.at(-1)?.arms ?? d.arms.slice(0, -1); continue }
      out.push({ arms: d.arms, idea, score: { peak: t.peak, grams: t.grams, added: t.added } }); now = d.arms
      const off = aim * 0.98 / t.peak; if (off > 1 && off < 1.05) break; flat *= Math.min(1.3, Math.max(0.7, off))
    }
    return out
  }
  /** Hears about the drawings while they are being compared. It changes nothing about the search. */
  watch?: (s: Sketch) => void
  private shown = 0
  private bars(arms: Arm[], z: [number, number], bench: Bench): Float32Array {
    const a = this.job.layers, out = new Float32Array(arms.length * 8)
    for (const [i, m] of arms.entries()) { const L = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]) || 1, ends = bench.shown(m) ?? [0, L]; for (const [k, t] of ends.entries()) { const o = i * 8 + k * 3; out[o + (a + 1) % 3] = m.a[0] + (m.b[0] - m.a[0]) * t / L; out[o + (a + 2) % 3] = m.a[1] + (m.b[1] - m.a[1]) * t / L; out[o + a] = (z[0] + z[1]) / 2 } out[i * 8 + 6] = m.w; out[i * 8 + 7] = z[1] - z[0] }
    return out
  }
  private woven(arms: Arm[], z: [number, number], bench: Bench): Idea {
    const { layers: a } = this.job, web = this.drawn(arms, z, bench), at = [0, 0, 0], big = arms.reduce((x, y) => Math.hypot(x.a[0] - x.b[0], x.a[1] - x.b[1]) > Math.hypot(y.a[0] - y.b[0], y.a[1] - y.b[1]) ? x : y); at[(a + 1) % 3] = (big.a[0] + big.b[0]) / 2; at[(a + 2) % 3] = (big.a[1] + big.b[1]) / 2; at[a] = (z[0] + z[1]) / 2
    const see = arms.map(m => bench.shown(m)).map((s, i) => s ? s[1] - s[0] : Math.hypot(arms[i].a[0] - arms[i].b[0], arms[i].a[1] - arms[i].b[1]))
    // Each arm from where it leaves the part to where it meets it again, halfway up.
    const bars = arms.map((m, i): Piece => { const L = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]), u = [(m.b[0] - m.a[0]) / L, (m.b[1] - m.a[1]) / L], [s, e] = bench.shown(m) ?? [0, L], put = (x: number, y: number, h: number) => { const q = [0, 0, 0]; q[(a + 1) % 3] = x; q[(a + 2) % 3] = y; q[a] = h; return q }, half = (z[0] + z[1]) / 2, from = put(m.a[0] + u[0] * s, m.a[1] + u[1] * s, half), to = put(m.a[0] + u[0] * e, m.a[1] + u[1] * e, half); return { id: 'wall', at: from.map((v, k) => (v + to[k]) / 2), size: Math.round(m.w * 10) / 10, wide: Math.round((z[1] - z[0]) * 10) / 10, legs: [Math.round(see[i] * 10) / 10, ROUND], from, to, arms: [put(u[0], u[1], 0), put(-u[1], u[0], 0), put(0, 0, 1)] } })
    return { piece: { id: 'web', at, size: Math.round((z[1] - z[0]) * 10) / 10, wide: Math.round(Math.max(...arms.map(m => m.w)) * 10) / 10, legs: see.map(v => Math.round(v * 10) / 10), base: z[0], bars }, shapes: [web] }
  }
  /** Whether flat arms can do anything at this height: the load has to pull along the drawing, and there has to be room and something to lean on. */
  private usable(level: number) { const g = this.ground([this.bed * (this.job.up ?? 1), level * (this.job.up ?? 1)].sort((x, y) => x - y) as [number, number], 2000); return !!g && level * (this.job.up ?? 1) !== this.bed && g.land.reduce((a, v) => a + v, 0) > 20 && g.room.reduce((a, v) => a + +(v > 0), 0) > 30 }
  private benches = new Map<string, Bench | null>()
  /** Where screws go in, as seen along the way it prints. Shapes in the drawing stay out of these. */
  private avoid(z: [number, number]): [number, number][][] {
    const a = this.job.layers, A = (a + 1) % 3, B = (a + 2) % 3, out: [number, number][][] = []
    for (const h of this.paths) {
      const r = h.r + 0.4, k = Math.abs(h.dir[a]), ends = [h.lo - 1.2, h.hi + 1.2].map(t => h.at.map((v, i) => v + h.dir[i] * t)), side = r * Math.sqrt(Math.max(0, 1 - k * k)), low = Math.min(ends[0][a], ends[1][a]) - side, high = Math.max(ends[0][a], ends[1][a]) + side; if (high < z[0] || low > z[1]) continue
      const ring = (p: number[]) => Array.from({ length: 40 }, (_, i): [number, number] => [p[A] + r * Math.cos(i * Math.PI / 20), p[B] + r * Math.sin(i * Math.PI / 20)])
      if (k > 0.99) { out.push(ring(ends[0])); continue }
      const d = [ends[1][A] - ends[0][A], ends[1][B] - ends[0][B]], l = Math.hypot(...d), n = [-d[1] / l * r, d[0] / l * r]; out.push([[ends[0][A] - n[0], ends[0][B] - n[1]], [ends[1][A] - n[0], ends[1][B] - n[1]], [ends[1][A] + n[0], ends[1][B] + n[1]], [ends[0][A] + n[0], ends[0][B] + n[1]]])
    }
    return out
  }
  /** The pull along a brace, added up over a slice through its middle. */
  private carried(g: Grid, sol: Solution, q: Piece): number {
    const [d, a, b] = q.arms!, mid = q.from!.map((v, i) => (v + q.to![i]) / 2), n = [q.size, q.wide], c = n.map(v => Math.max(4, Math.ceil(v / g.h * 2))), s: number[] = []; let sum = 0
    for (let i = 0; i < c[0]; i++) for (let j = 0; j < c[1]; j++) {
      const x = ((i + 0.5) / c[0] - 0.5) * n[0], y = ((j + 0.5) / c[1] - 0.5) * n[1], at = mid.map((v, k) => v + a[k] * x + b[k] * y); sample(g, sol, sol.stress, 6, at[0], at[1], at[2], s)
      sum += s[0] * d[0] ** 2 + s[1] * d[1] ** 2 + s[2] * d[2] ** 2 + 2 * (s[3] * d[0] * d[1] + s[4] * d[1] * d[2] + s[5] * d[0] * d[2])
    }
    return sum / (c[0] * c[1]) * n[0] * n[1]
  }
  private last?: Solution[]
  private lastOn?: Grid
  /** The lowest point of the part on the printer. */
  private low?: number
  private get bed() { if (this.low === undefined) { const { positions: p, layers, up = 1 } = this.job; let m = Infinity; for (let i = layers; i < p.length; i += 3) m = Math.min(m, p[i] * up); this.low = m } return this.low }
  /** New plastic must print the way the part does: on the plate, on the part, or leaning out gently. Nothing may start in the air. */
  private printable(added: Float32Array) {
    const { layers: axis, up: sign = 1 } = this.job, { g } = this, { bad, all } = unheld(added, { axis, sign }, this.bed, g.h, (x, y, z) => { const c = cellAt(g, x, y, z); return c >= 0 && g.fill[c] > 0.4 })
    return bad <= 3 + all * 0.03
  }

  /** The same rule for any new plastic: whatever rests on a held or pushed side can still get there from outside, seen along the way it prints. */
  private shuts(g: Grid): boolean {
    const n = [g.nx, g.ny, g.nz], a = this.job.layers, A = (a + 1) % 3, B = (a + 2) % 3, flat = (f: (o: number) => boolean) => { const out = new Uint8Array(n[A] * n[B]), q = [0, 0, 0]; for (let j = 0; j < n[B]; j++) for (let i = 0; i < n[A]; i++) { q[A] = i; q[B] = j; for (let k = 0; k < n[a]; k++) { q[a] = k; if (f(cell(g, q[0], q[1], q[2]))) { out[i + n[A] * j] = 1; break } } } return out }
    const before = flat(o => this.g.fill[o] > 0.5), open = reach(n[A], n[B], before), after = reach(n[A], n[B], flat(o => g.fill[o] > 0.5)), from = [g.ox, g.oy, g.oz]; let was = 0, is = 0
    for (const p of [this.job.held, ...this.job.loads.map(l => l.pushed)]) for (let i = 0; i < p.length; i += 7) { const [x, y] = [A, B].map(k => Math.floor((p[i + k] + p[i + 3 + k] * g.h * 1.5 - from[k]) / g.h)); if (x < 0 || y < 0 || x >= n[A] || y >= n[B]) continue; const c = x + n[A] * y; was += open[c]; is += open[c] & after[c] }
    return is < was * 0.7
  }
  /** Every corner of both ends of a bar has to sit in the part, or a tip would hang out past an edge. */
  private lands(q: Prism): boolean {
    const x = q.outline.map(p => p[0]), y = q.outline.map(p => p[1]), low = Math.min(...y), high = Math.max(...y), mid = (Math.min(...x) + Math.max(...x)) / 2
    return q.outline.filter(p => p[1] < low + 0.01 || p[1] > high - 0.01).every(p => { const s = p[0] < mid ? -1 : 1; return [0.2, 0.5, 0.8].every(k => [0, 0.5, 1].some(d => { const c = cellAt(this.g, ...[0, 1, 2].map(i => q.o[i] + q.a[i] * (p[0] + s * d * this.g.h) + q.b[i] * p[1] + q.w[i] * q.depth * k) as [number, number, number]); return c >= 0 && this.g.fill[c] > 0.4 })) })
  }
  /** Build a design as exact geometry and solve it just closely enough to rank it. */
  private rate(list: { family: Family; size: number }[]): Try | null {
    if (!this.kit) return null
    try {
      const parts: Part[] = []
      for (const { family, size } of list) { const idea = family.make(size); if (!idea) return null; parts.push({ family, size, idea }) }
      const key = parts.map(q => `${q.family.key}@${q.idea.piece.at.map(v => v.toFixed(1))}:${q.idea.piece.size}`).join('+'), had = this.tried.get(key); if (had !== undefined) return had
      const fresh = (): Try | null => {
        const shapes = parts.flatMap(q => q.idea.shapes), lines = parts.find(q => q.idea.piece.id === 'walls')?.idea.piece.size, made = shapes.length ? this.kit!.build(this.job.positions, this.job.positions, shapes, [], this.within) : { solid: this.job.positions, added: new Float32Array() }; if (!made || (shapes.length && !made.added.length)) return null
        if (!shapes.every((q, i) => q.type !== 'prism' || !isBrace(parts[Math.min(i, parts.length - 1)].family.key) || this.lands(q))) return null
        if (!this.printable(made.added) || this.paths.some(h => blocks(made.added, h))) return null
        const g = shapes.length ? this.cubes(made.solid) : this.g, { material } = this.job.print, fine = this.job.fine
        if (g !== this.g && this.shuts(g)) return null
        this.thick = lines ? lines * LINE : null
        // Thin added pieces print as solid walls, so all of their volume counts.
        // Weighed as printed: thin pieces are all wall, thick ones have infill inside, and the old wall they cover becomes infill too.
        const full = meshVolume(made.added) * material.density, grams = lines ? full + this.weight(this.g) - this.result.grams : Math.min(full, Math.max(full * 0.3, this.weight(g) - this.result.grams))
        let blocked = 0, needed = 0, total = 0, vol = 0
        for (let c = 0; c < g.fill.length; c++) { total += this.g.fill[c]; if (g.fill[c] > this.g.fill[c]) { vol += g.fill[c] - this.g.fill[c]; if (this.keepOut[c] && g.fill[c] > 0.5 && this.g.fill[c] <= 0.5) { blocked++; if (this.keepOut[c] === 2) needed++ } } }
        // A fix should be a small change, not a new part.
        if (needed > 2 || blocked > 8 + vol * 0.02 || (vol < 0.5 && !lines) || vol > total * 0.45) return null
        const sols = this.last = this.run(g, undefined, 1e-2); this.lastOn = g; const added = subdivide(clean(made.added), this.job.edge).positions, hide = this.covered(g); let peak = -1, worst = sols[0]
        for (const q of sols) { const v = Math.max(this.quick(g, q, fine, hide), this.quick(g, q, added)); if (v > peak) { peak = v; worst = q } }
        return { parts, peak, grams, mesh: made.solid, added, g, next: this.weakest(g, worst, added, hide) }
      }
      const got = fresh(); this.tried.set(key, got); return got
    } catch (e) { console.warn(list.map(q => q.family.key).join('+'), e); return null } finally { this.thick = null }
  }
  /** Where a version is weakest now, in case it needs another piece. */
  private weakest(g: Grid, s: Solution, added: Float32Array, hide: (i: number) => boolean): Place {
    let high = -1, next: Place = this.spot; const out: number[] = [], { layers, print, fine } = this.job
    for (const p of [fine, added]) for (const i of probed(p, this.g.h)) {
      if (this.skip(p, i) || (p === fine && hide(i))) continue
      sample(g, s, s.stress, 6, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], out); const v = useOf(out, 0, layers, print.material).use
      if (v > high) { high = v; next = { at: [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], normal: across(p, i), thickness: 0 } }
    }
    return { ...next, thickness: this.thicknessAt(g, next.at, next.normal) || this.spot.thickness }
  }
  full(d: Named, id: Fix['id'], pick?: Fix['pick']): Fix | null { const t = this.build(d); return t && this.finish(t, id, pick) }
  /** Solve a design fully, with everything the picture and the numbers need. */
  private finish(t: Try, id: Fix['id'], pick?: Fix['pick']): Fix {
    const lines = t.parts.find(q => q.idea.piece.id === 'walls')?.idea.piece.size; this.thick = lines ? lines * LINE : null
    // A rough answer for this very shape is often at hand. Then it only has to be refined.
    const all = this.run(t.g, undefined, 1e-4, this.lastOn === t.g && t.g !== this.g ? this.last : undefined), { fine, layers } = this.job, mat = this.job.print.material, hide = this.covered(t.g), pieces = t.parts.map(({ idea: { piece: q } }) => q.id === 'wall' || q.id === 'strut' ? { ...q, carries: all.map(s => this.carried(t.g, s, q)) } : q.bars ? { ...q, bars: q.bars.map(b => ({ ...b, carries: all.map(s => this.carried(t.g, s, b)) })) } : q)
    const cases = all.map(sol => {
      const patchFields = fields(t.g, sol, t.added, layers, mat), f = fields(t.g, sol, fine, layers, mat)
      const layerPeaks = [0, 1, 2].map(a => Math.max(this.peak(fine, f, a, hide), this.peak(t.added, patchFields, a)))
      return { fields: f, patchFields, peak: layerPeaks[layers], layerPeaks, biggestMove: farthest(f.move, patchFields.move) }
    })
    this.thick = null
    const peak = Math.max(...cases.map(c => c.peak))
    return { id, pick, patch: t.added, whole: false, cases, peak, drop: 1 - peak / this.result.peak, grams: t.grams, size: pieces[0].size, at: pieces[0].at, thickness: this.spot.thickness, pieces, solid: t.mesh, open: openness(t.g, t.added) }
  }

  /** The smallest size of the last piece that still reaches the goal, or null when even the largest does not. */
  private smallest(before: Part[], family: Family, goal: number, top = this.rate([...before, { family, size: family.hi }]), most = Infinity): Try | null {
    if (!top || top.peak > goal) return null
    let lo = family.lo, hi = family.hi, best = top
    for (let i = 0; i < 4 && hi / lo > 1.08; i++) {
      const size = Math.sqrt(lo * hi), t = this.rate([...before, { family, size }])
      if (t && t.peak <= goal) { best = t; hi = size } else { lo = size; if (t && t.grams > most) break }
    }
    return best
  }

  one(kind: Kind, ask: Ask = {}): Fix | null {
    if (this.job.room === 'same' && kind !== 'walls') return null
    let best: Try | null = null
    for (const f of kind === 'wall' || kind === 'strut' ? this.look([], 10).keys.map(k => braceFamily(k.key)).filter(f => f.id === kind).slice(0, 5) : this.kinds([]).filter(f => f.id === kind)) {
      let t: Try | null = null
      if (ask.size) t = this.rate([{ family: f, size: ask.size }])
      else if (ask.maxGrams) { let hi = f.hi; t = this.rate([{ family: f, size: hi }]); for (let i = 0; i < 6 && (!t || t.grams > ask.maxGrams); i++) { hi = Math.sqrt(f.lo * hi); t = this.rate([{ family: f, size: hi }]) ?? t } if (t && t.grams > ask.maxGrams) t = null }
      else t = this.smallest([], f, GOAL) ?? this.rate([{ family: f, size: f.hi }])
      best = leaner(best, t, GOAL, this.result.grams)
    }
    return best && best.peak < this.result.peak * (ask.size || ask.maxGrams ? 0.98 : 0.93) ? this.finish(best, kind) : null
  }

  /** No new shape at all: more printed walls and less infill inside. */
  private wallFamily(): Family[] {
    const now = Math.round(this.job.print.walls / LINE), hi = Math.min(now + 5, Math.ceil(Math.max(...this.result.cases.flatMap(c => c.spots.map(s => s.thickness))) / 2 / LINE))
    return this.job.print.infill < 1 && hi > now ? [{ id: 'walls', key: 'walls', lo: now + 1, hi, make: size => ({ piece: { id: 'walls', at: [...this.spot.at], size: Math.round(size), wide: 0, legs: [] }, shapes: [] }) }] : []
  }
  /**
   * Looks at the whole part, not only the weakest spot, for the places worth joining.
   * Up to six weak spots are followed at once, so easing one and overloading another does not count as a gain.
   */
  look(d: Named, most?: number): Look {
    const t = d.length ? this.build(d) : null, g = t?.g ?? this.g, { job } = this, mat = job.print.material, ask = this.solver(g), NX = g.nx + 1, NY = g.ny + 1, P = 8
    const pts: { at: number[]; n: number[] }[] = [], hide = t && this.covered(g), close = nearAny(Float32Array.from(this.busy.flatMap(p => [...p])), g.h * 1.6)
    for (const p of t ? [job.fine, t.added] : [job.fine]) for (const i of probed(p, this.g.h)) { const at = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]; if ((p === job.fine && hide?.(i)) || close(at[0], at[1], at[2])) continue; pts.push({ at, n: across(p, i) }) }
    const box = [0, 1, 2].map(a => { let lo = Infinity, hi = -Infinity; for (let i = a; i < job.positions.length; i += 3) { lo = Math.min(lo, job.positions[i]); hi = Math.max(hi, job.positions[i]) } return hi - lo }), size = Math.hypot(...box)
    const probes: Probe[] = pts.map(q => ({ ...q, u: [], v: [] })), answers: { u: Float64Array; f: Float64Array }[] = [], out: number[] = [], all = t ? this.lastOn === g && this.last ? this.last : job.loads.map(l => ask(touch(g, l.pushed).corners, l.force, undefined, 3e-3)) : this.base
    const hot: { load: number; n: number; use: number; at: number[] }[] = [], uses: Float32Array[] = [], where = new Float32Array(all[0].nn * 3)
    all[0].nodeAt.forEach((n, c) => { if (n >= 0) { where[n * 3] = g.ox + (c % NX) * g.h; where[n * 3 + 1] = g.oy + (Math.floor(c / NX) % NY) * g.h; where[n * 3 + 2] = g.oz + Math.floor(c / (NX * NY)) * g.h } })
    for (const [load, s] of all.entries()) {
      const use = new Float32Array(s.nn); for (let n = 0; n < s.nn; n++) if (!this.nearHeld(where[n * 3], where[n * 3 + 1], where[n * 3 + 2])) { use[n] = useOf(s.stress, n * 6, job.layers, mat).use; hot.push({ load, n, use: use[n], at: [where[n * 3], where[n * 3 + 1], where[n * 3 + 2]] }) }
      uses.push(use)
      for (const [i, q] of pts.entries()) { sample(g, s, s.u, 3, q.at[0], q.at[1], q.at[2], out); probes[i].u.push([...out]) }
      answers.push(s)
    }
    hot.sort((a, b) => b.use - a.use)
    const near = size * 0.11, spots: typeof hot = []; for (const q of hot) { if (spots.length === 6 || q.use < hot[0].use * 0.45) break; if (spots.every(s => s.load !== q.load || Math.hypot(...s.at.map((v, a) => v - q.at[a])) > near * 1.6)) spots.push(q) }
    for (const { load, use: top, at } of spots) {
      const s = all[load], use = uses[load], pull = new Float32Array(s.nn * 6); let total = 0
      const list: number[] = []; for (let n = 0; n < s.nn; n++) if (use[n] > top * 0.4 && Math.hypot(where[n * 3] - at[0], where[n * 3 + 1] - at[1], where[n * 3 + 2] - at[2]) < near) { list.push(n); total += (use[n] / top) ** P }
      for (const n of list) {
        const o = n * 6, w = (use[n] / top) ** (P - 1) / total
        pullAt(s.stress, o, job.layers, mat, w, pull)
      }
      const back = ask.back(pull, 0.03); answers.push(back)
      for (const [i, q] of pts.entries()) { sample(g, s, back.u, 3, q.at[0], q.at[1], q.at[2], out); probes[i].v.push([...out]) }
    }
    const known: number[][] = [], table = () => answers.map((p, i) => answers.map((q, j) => (known[i] ??= [])[j] ??= (() => { let t = 0; for (let k = 0; k < p.f.length; k++) if (p.f[k]) t += p.f[k] * q.u[k]; return t })()))
    const at = (q: number[]) => cellAt(g, q[0], q[1], q[2]), up = [0, 1, 2].map(a => a === job.layers ? job.up ?? 1 : 0)
    return rank(probes, { up, bed: this.bed, h: g.h, size, E: mat.E, density: mat.density, solid: q => { const c = at(q); return c >= 0 && g.fill[c] > 0.5 }, keepOut: q => { const c = at(q); return c < 0 || !!this.keepOut[c] }, path: q => this.paths.some(p => { const s = q.reduce((t, v, a) => t + (v - p.at[a]) * p.dir[a], 0); return s > p.lo && s < p.hi && offAxis(p, q) < p.r + 0.4 }), work: table(), spots, probe: pushes => { const more = ask.drag(pushes, 0.1); answers.push(more); for (const [i, q] of pts.entries()) { sample(g, all[0], more.u, 3, q.at[0], q.at[1], q.at[2], out); probes[i].v.push([...out]) } return table() } }, most, t ? [3] : [4, 3])
  }
  private listed = new Map<string, Family[]>()
  /** Every way to go on from a design. The list is always the same for the same design. */
  private kinds(d: Named): Family[] {
    const name = nameOf(d); let list = this.listed.get(name); if (list) return list
    if (this.job.room === 'same') { this.listed.set(name, list = d.length ? [] : this.wallFamily()); return list }
    const base = d.length ? this.build(d) : null
    if (d.length) list = base ? this.options(base.mesh, base.g, base.next) : []
    // The skin follows stress in the plain part, so it only comes first.
    else list = [...this.options(this.job.positions, this.g, this.spot), this.skinFamily(Math.min(GOAL, this.result.peak * 0.8) * 0.95), this.padFamily(), ...this.wallFamily()]
    this.listed.set(name, list); return list
  }
  /** Whether new shapes stay out of the space the person needs. */
  private fits(shapes: Idea['shapes']) {
    const made = this.kit!.build(this.job.positions, this.job.positions, shapes, [], this.within); if (!made?.added.length) return false
    const g = this.cubes(made.solid); let n = 0; for (let c = 0; c < g.fill.length; c++) if (this.keepOut[c] === 2 && g.fill[c] > 0.5 && this.g.fill[c] <= 0.5) n++
    return n <= 2
  }
  /** Simple fixes at the crack that cannot be used, and why: they would close the way in for a screw, or need supports. */
  refused(): { id: Fix['id']; why: Why }[] {
    const out = new Map<Fix['id'], Why | ''>()
    if (this.job.room === 'same') return []
    for (const f of this.kinds([])) if (!['grow', 'walls'].includes(f.id)) for (const size of [f.hi, f.hi / 2]) {
      const idea = f.make(Math.max(f.lo, size)), made = idea && this.kit?.build(this.job.positions, this.job.positions, idea.shapes, []); if (!made || !made.added.length) continue
      const hit = this.paths.filter(h => blocks(made.added, h)), why = hit.length ? hit.every(h => h.clip) ? 'clip' : 'screw' : !this.printable(made.added) ? 'supports' : this.fits(idea!.shapes) ? '' : 'room'; if (!out.get(f.id) && out.has(f.id)) continue; out.set(f.id, why)
    }
    return [...out].flatMap(([id, why]) => why ? [{ id, why }] : [])
  }
  /** Turn a named design back into shapes and score it. */
  build(d: Named): Try | null {
    const list: { family: Family; size: number }[] = []
    for (const [i, q] of d.entries()) { const family = q.key.startsWith('web') ? { id: 'web' as const, key: q.key, lo: 1, hi: 1, make: () => q.idea ?? null } : isBrace(q.key) ? braceFamily(q.key) : this.kinds(d.slice(0, i).map((x, k) => ({ ...x, size: q.on?.[k] ?? x.size }))).find(f => f.key === q.key); if (!family) return null; const { idea } = q; list.push({ family: idea ? { ...family, make: () => idea } : family, size: q.size }) }
    return this.rate(list)
  }

  /**
   * Looks for the least plastic that lets the part take twice the load.
   * Every kind of support is tried at its largest, then shrunk for as long as it still reaches the goal.
   * If one piece is not enough, another goes on at the new weakest spot, and all of them are trimmed again.
   */
  async improve(onTry: (id: Fix['id'], s: Score | null) => void, onFix: (f: Fix) => void, rater?: Rater, goal = GOAL, onLook?: (v: Look, round: number) => void, onPick?: (q: Found['list'][number]) => void) {
    if (!this.kit) return
    type Seen = Score & { d: Named; id: Fix['id'] }
    const was = this.result.peak, aim = Math.min(goal, was * 0.8) * 0.985, seen: Seen[] = [], kinds = new Map<string, Seen>(), ask: Rater = rater ?? { score: async d => scoreOf(this.build(d)), finish: async (d, id, pick) => this.full(d, id, pick), weave: async q => this.weave(q) }
    const test = async (d: Named, id: Fix['id']): Promise<Seen | null> => { onTry(id, null); const s = await ask.score(d); if (!s) return null; const q = { ...s, d: s.idea ? d.map((x, i) => i === d.length - 1 ? { ...x, idea: s.idea } : x) : d, id }; seen.push(q); onTry(id, s); return q }
    let lean: Seen | null = null, base: Seen | null = null; const obvious = new Map<string, Seen>()
    const pass = Math.min(goal, was * 0.8)
    const give = async (s: Seen, pick?: Fix['pick']) => { const f = await ask.finish(s.d, s.id, pick); if (f) { onFix(f); onPick?.({ d: s.d, id: s.id, pick }) } }
    // The first design that holds enough goes out at once. It is replaced when a clearly lighter one turns up.
    let out: Seen | null = null, going: Promise<unknown> = Promise.resolve(); const soon = () => { const t = lean; if (!t || t.peak > pass || (out && t.grams > out.grams * 0.9)) return; out = t; going = going.then(() => give(t, 'lean')) }
    // Arms across the whole part, found by trying hundreds of drawings. Every height is searched from two different starts, then the best ones are worked on further.
    const arms = new Map<Seen, { level: number; arms: Arm[] }>(), heights = this.job.room === 'same' ? [] : this.levels().filter(l => this.usable(l)).slice(-3)
    // After the first look, one that holds goes on the part right away, while the rest is still being compared.
    let polish = false
    const weave = async (q: Weave) => { onTry('web', null); let last: Seen | null = null; for (const w of await ask.weave(q)) { const t: Seen = { ...w.score, d: [{ key: `web${JSON.stringify(w.arms)}${q.level}`, size: 1, idea: w.idea }], id: 'web' }; seen.push(t); arms.set(t, { level: q.level, arms: w.arms }); onTry('web', t); last = t; if (polish && t.peak <= pass) { lean = leaner(lean, t, pass, this.result.grams); soon() } } return last }
    const front = (goal: number, n: number) => { const out: Seen[] = [], left = [...arms.keys()]; while (out.length < n && left.length) { const t = left.reduce((a, b) => leaner(a, b, goal, this.result.grams)!); out.push(t); const own = JSON.stringify(arms.get(t)!.arms.length) + arms.get(t)!.level; for (let i = left.length - 1; i >= 0; i--) { const o = arms.get(left[i])!; if (left[i] === t || (JSON.stringify(o.arms.length) + o.level === own && Math.abs(left[i].grams - t.grams) < t.grams * 0.15)) left.splice(i, 1) } } return out }
    if (heights.length) {
      await Promise.all(heights.flatMap(level => [1, 2, 3].map(seed => weave({ level, seed, aim, rounds: 1 }))))
      lean = front(pass, 1)[0] ?? null; soon(); lean = null; polish = true
      // The fixes most people would try first, to compare with.
      const plain = Promise.all(this.kinds([]).filter(f => f.id !== 'grow' && f.id !== 'pad').map(async f => { let best: Seen | null = null; for (const size of f.id === 'thicken' || f.id === 'pad' ? [f.hi, f.hi / 2] : [f.hi]) best = leaner(best, await test([{ key: f.key, size, on: [] }], f.id), aim, this.result.grams); if (best) obvious.set(f.id, leaner(obvious.get(f.id) ?? null, best, aim, this.result.grams)!) }))
      await Promise.all(front(pass, 5).map((t, i) => weave({ level: arms.get(t)!.level, seed: 3 + i, aim, start: arms.get(t)!.arms, peak: t.peak, rounds: 2 })))
      await plain
      const best = front(pass, 1)[0]; if (best && best.peak <= aim * 1.35) lean = best; soon()
    }
    for (let round = 0; round < 3 && !lean; round++) {
      const before: Named = base?.d ?? [], on = before.map(q => q.size), tops: { f: Family; t: Seen }[] = [], list = this.kinds(before), view = this.job.room === 'same' ? null : this.look(before, 10); if (view) onLook?.(view, round)
      const first = async (f: Family) => {
        let best: Seen | null = null
        // Bigger is not always stronger for a pad, so a few sizes are tried.
        for (const size of isBrace(f.key) ? [Math.min(f.hi, Math.max(f.lo, 3))] : f.id === 'thicken' || f.id === 'pad' ? [f.hi, f.hi / 2] : [f.hi]) best = leaner(best, await test([...before, { key: f.key, size, on }], round ? 'full' : f.id), aim, this.result.grams)
        if (best && !round && !isBrace(f.key)) obvious.set(f.id, leaner(obvious.get(f.id) ?? null, best, aim, this.result.grams)!)
        if (best && best.peak < (base?.peak ?? was) * 0.95) tops.push({ f, t: best })
      }
      // Simple shapes that are easy to draw come first. The shaped layer is for parts they cannot fix.
      await Promise.all([...list.filter(f => f.id !== 'grow'), ...(view?.keys ?? []).map(k => braceFamily(k.key))].map(first))
      // The ranking is an estimate, so the best braces are nudged along the walls and solved again.
      if (view) for (const n of [5, 4]) {
        const best = tops.filter(q => isBrace(q.f.key)).reduce<Seen | null>((a, b) => leaner(a, b.t, aim, this.result.grams), null), had = new Set(tops.map(q => q.f.key)); if (!best) break
        await Promise.all(view.around(best.d[best.d.length - 1].key, n).filter(k => !had.has(k)).map(k => first(braceFamily(k))))
      }
      // Close to the goal: the same brace, thicker.
      await Promise.all([...tops].filter(q => isBrace(q.f.key) && q.t.peak > aim && q.t.peak < aim * 1.45).sort((a, b) => a.t.peak - b.t.peak).slice(0, 3).map(async q => { const size = Math.min(q.f.hi, 3 * (q.t.peak / aim) ** 2), t = size > 3.2 && await test([...before, { key: q.f.key, size, on }], q.t.id); if (t && t.peak < q.t.peak) q.t = t }))
      if (!tops.some(q => q.t.peak <= aim && q.f.id !== 'walls')) await Promise.all(list.filter(f => f.id === 'grow').map(first))
      tops.sort((a, b) => a.t.grams - b.t.grams)
      const small = await Promise.all(tops.slice(0, 7).map(async ({ f, t }) => {
        if (t.peak > aim) return null
        // Stress falls smoothly with size, so each guess comes from a curve through the two nearest results.
        let big = { size: t.d[t.d.length - 1].size, peak: t.peak }, small = { size: f.lo * 0.8, peak: Math.max(t.peak * 1.05, base?.peak ?? was) }, best = t
        for (let i = 0; i < 4 && best.peak < aim * 0.955 && big.size / Math.max(f.lo, small.size) > 1.04; i++) {
          const k = Math.min(0.85, Math.max(0.12, Math.log(aim * 0.98 / big.peak) / Math.log(small.peak / big.peak))), size = Math.max(f.lo, big.size * (small.size / big.size) ** k)
          const q = await test([...before, { key: f.key, size, on }], t.id); if (!q) { small = { size, peak: small.peak }; continue }
          if (q.peak <= aim) { best = q; big = { size, peak: q.peak }; if (size === f.lo) break } else { small = { size, peak: q.peak }; if (lean && q.grams > lean.grams) break }
        }
        lean = leaner(lean, best, aim, this.result.grams); return best
      }))
      if (!round) tops.forEach(({ f, t }, i) => kinds.set(f.id, leaner(kinds.get(f.id) ?? null, small[i] ?? t, aim, this.result.grams)!))
      if (lean || !tops.length) break
      // Nothing reached the goal alone. Go on from the one that gave the most for its weight.
      const next = tops.reduce((a, b) => leaner(a.t, b.t, aim, this.result.grams) === a.t ? a : b)
      if (base && next.t.peak > (base as Seen).peak * 0.93) break
      base = next.t
      // Almost there: another piece would cost more than it gives.
      if (base.peak <= aim * 1.1) break
    }
    lean ??= base ?? front(pass, 1)[0] ?? null; if (!lean) return
    if (arms.size) { const t = front(pass, 1)[0]; lean = leaner(lean, t, pass, this.result.grams); const go = (t: Seen, goal: number, seed: number, free: number) => weave({ level: arms.get(t)!.level, seed, aim: goal, start: arms.get(t)!.arms, peak: t.peak, rounds: 2, free }), two = front(pass, 2)
      // Thinner for as long as it still holds, and at the same time stronger for a little more plastic.
      await Promise.all([...two.map((t, i) => go(t, aim, 20 + i, 0.2)), go(two[0], aim * 0.6, 30, 0.6), go(two[1] ?? two[0], aim * 0.75, 31, 0.5)]); lean = leaner(lean, front(pass, 1)[0], pass, this.result.grams)
      // The last step only changes how wide the arms are: a bit wider where the goal was just missed, a bit thinner where there is room left.
      const near = [...arms.keys()].filter(t => t.peak > pass && t.peak < aim * 1.16 && (lean!.peak > pass || t.grams < lean!.grams * 0.92)).sort((a, b) => a.grams * a.peak - b.grams * b.peak).slice(0, 2), wide = (t: Seen, scale: number) => weave({ level: arms.get(t)!.level, seed: 40, aim, start: arms.get(t)!.arms, scale })
      await Promise.all([...near.flatMap(t => [1.1, 1.35].map(k => wide(t, k * (t.peak / aim)))), ...(lean && arms.has(lean) && lean.peak < aim * 0.95 ? [0.82, 0.68].map(k => wide(lean!, k)) : [])]); lean = leaner(lean, front(pass, 1)[0], pass, this.result.grams) }
    await going
    let win = lean as Seen
    // With several pieces, the first ones were made as large as they go. Trim each while the whole still reaches the goal.
    if (win.d.length > 1 && win.peak <= aim && !arms.has(win)) for (let i = 0; i < win.d.length - 1; i++) {
      const own = this.kinds(win.d.slice(0, i)).find(f => f.key === win.d[i].key) ?? (isBrace(win.d[i].key) ? braceFamily(win.d[i].key) : undefined); if (!own) break
      let lo = own.lo, hi = win.d[i].size
      for (let n = 0; n < 3 && hi / lo > 1.1; n++) { const size = Math.sqrt(lo * hi), t = await test(win.d.map((q, k) => k === i ? { ...q, size } : q), 'full'); if (t && t.peak <= aim) { win = t; hi = size } else lo = size }
    }
    // The strongest one seen, as long as it adds no more than half the part's own weight.
    const most = this.result.grams * 0.5, better = (a: Seen | null, b: Seen) => !a || b.peak < a.peak * 0.97 || (b.peak < a.peak * 1.03 && b.grams < a.grams) ? b : a
    let strong = seen.filter(t => t.grams < most).reduce<Seen | null>(better, null)
    // Next to a brace, the fixes most people would try first are shown too, with their real numbers.
    if (win.d.some(q => isBrace(q.key) || q.key.startsWith('web'))) for (const [id, t] of obvious) if (!kinds.has(id) && t.peak < was * 0.995) kinds.set(id, t)
    const braced = win.d.some(q => isBrace(q.key) || q.key.startsWith('web')), short = win.peak > (arms.has(win) ? pass : aim)
    const early = [...(short || win === out ? [] : [give(win, 'lean')]), ...[...kinds.values()].filter(t => t !== win && t !== strong && !isBrace(t.d[0].key) && (braced || t.peak < was * 0.9)).map(t => give(t))], held = strong && strong !== win && !isBrace(strong.d[0].key) && !strong.d[0].key.startsWith('web') && strong.d.length === 1 ? strong : null
    // The lightest one is on its way. Meanwhile, see what a second piece at the next weakest spot does for the strongest one.
    if (strong && this.job.room !== 'same' && !arms.has(strong)) {
      const from: Seen = strong, on = from.d.map(q => q.size), more = this.look(from.d, 8); onLook?.(more, 3)
      await Promise.all([...this.kinds(from.d).filter(f => f.id !== 'grow'), ...more.keys.map(k => braceFamily(k.key))].flatMap(f => (isBrace(f.key) ? [Math.min(f.hi, Math.max(f.lo, 3))] : f.id === 'thicken' ? [f.hi, f.hi / 2] : [f.hi]).map(async size => { const t = await test([...from.d, { key: f.key, size, on }], 'full'); if (t && t.grams < most && t.peak < from.peak * 0.93) strong = better(strong, t) })))
    }
    // The lightest one came up a little short. A second piece may have closed the gap.
    if (short) { win = seen.reduce((a, b) => leaner(a, b, aim, this.result.grams)!, win); early.push(give(win, 'lean')) }
    // Arms that help a lot for next to nothing are worth knowing about, even when they do not reach the goal.
    if (arms.size && !arms.has(win)) { const t = [...arms.keys()].reduce((a, b) => a.peak <= b.peak ? a : b); if (t.peak < was * 0.92) early.push(give(t)) }
    const top = strong && strong !== win && strong.peak < win.peak * 0.9 ? strong : null
    if (braced && held && held !== top) early.push(give(held))
    // The middle choice gives the most of that extra strength for the least of its extra plastic.
    const worth = (t: Seen) => (1 / t.peak - 1 / win.peak) / (1 / top!.peak - 1 / win.peak) - (t.grams - win.grams) / (top!.grams - win.grams)
    const mid = top && top.grams > win.grams * 1.3 ? seen.filter(t => t !== top && t.grams > win.grams * 1.05 && t.grams < top.grams * 0.92 && t.peak < win.peak * 0.92 && t.peak > top.peak * 1.06).reduce<Seen | null>((a, b) => !a || worth(b) > worth(a) ? b : a, null) : null
    await Promise.all([...early, ...(top ? [give(top, 'strong')] : []), ...(mid && worth(mid) > 0.08 ? [give(mid, 'mid')] : [])])
  }

  /** The other way round: take plastic away where stress is lowest, while the part stays well inside its limit. */
  lighter(cut: Cut | null, onRound?: (i: number, of: number) => void, limit = Math.max(0.5, this.result.peak)): Fix | null {
    if (this.job.room === 'same') return null
    const { job } = this, mat = job.print.material, plane = this.g.nx * this.g.ny, near = [1, -1, this.g.nx, -this.g.nx, plane, -plane], NX = this.g.nx + 1, NY = this.g.ny + 1, rounds = 9
    const touching = new Set(this.busy.flatMap(p => [...touch(this.g, p).cells])), far = distance2(this.g.nx, this.g.ny, this.g.nz, c => touching.has(c))
    const start = [...touch(this.g, job.held).cells], total = this.g.fill.reduce((a, v) => a + v, 0)
    let g: Grid = { ...this.g, fill: this.g.fill.slice() }, sols = this.base, past: Float32Array | null = null, step = 0.05
    const good: { g: Grid; sols: Solution[] }[] = []
    // Highest use inside the cubes, away from the held faces, as a quick check between rounds.
    const nodes = (s: Solution[]) => {
      const use = new Float32Array(s[0].nn)
      for (let i = 0; i < use.length; i++) for (const q of s) use[i] = Math.max(use[i], useOf(q.stress, i * 6, job.layers, mat).use)
      return use
    }
    const top = (s: Solution[], use: Float32Array) => {
      const v: number[] = []
      s[0].nodeAt.forEach((n, c) => { if (n >= 0 && !this.nearHeld(this.g.ox + (c % NX) * this.g.h, this.g.oy + (Math.floor(c / NX) % NY) * this.g.h, this.g.oz + Math.floor(c / (NX * NY)) * this.g.h)) v.push(use[n]) })
      v.sort((a, b) => b - a); const n = Math.max(4, Math.floor(v.length * 0.002)); return v.slice(0, n).reduce((a, x) => a + x, 0) / n
    }
    let use = nodes(sols)
    // Taking a little off moves the peak by a few percent either way even when nothing got weaker.
    const allowed = Math.max(limit / this.result.peak, 1.04) * top(sols, use)
    for (let round = 0; round < rounds; round++) {
      onRound?.(round + 1, rounds)
      const score = new Float32Array(g.fill.length), at = sols[0].nodeAt
      for (let c = 0; c < g.fill.length; c++) if (g.fill[c] > 0) {
        const i = c % g.nx, j = Math.floor(c / g.nx) % g.ny, k = Math.floor(c / plane)
        for (let q = 0; q < 8; q++) { const n = at[i + (q & 1) + NX * (j + ((q >> 1) & 1) + NY * (k + (q >> 2)))]; if (n >= 0) score[c] += use[n] / 8 }
      }
      const soft: [number, number][] = [], next = new Float32Array(g.fill.length)
      for (let c = 0; c < g.fill.length; c++) if (g.fill[c] > 0) {
        let a = 0, n = 0
        for (let z = -2; z <= 2; z++) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const o = c + x + g.nx * y + plane * z; if (g.fill[o] > 0) { a += score[o]; n++ } }
        // Average with the round before, so the shape settles instead of flickering.
        next[c] = past ? (a / n + past[c]) / 2 : a / n
        if (far[c] > 9 && near.some(d => !(g.fill[c + d] > 0) || near.some(e => !(g.fill[c + d + e] > 0)))) soft.push([c, next[c]])
      }
      past = next
      soft.sort((a, b) => a[1] - b[1])
      const trial: Grid = { ...g, fill: g.fill.slice() }
      let gone = 0
      for (const [c] of soft) { if (gone > total * step) break; gone += trial.fill[c]; trial.fill[c] = 0 }
      for (let again = true, n = 0; again && n < 12; n++) {
        again = false
        for (let c = 0; c < trial.fill.length; c++) if (trial.fill[c] > 0 && far[c] > 9 && near.reduce((a, d) => a + (trial.fill[c + d] > 0.3 ? 1 : 0), 0) < 3) { trial.fill[c] = 0; again = true }
      }
      const whole = trimmed(trial, connected(trial, start))
      if (job.loads.some(l => touch(whole, l.pushed).cells.size < touch(this.g, l.pushed).cells.size * 0.98)) { if ((step /= 2) < 0.012) break; continue }
      const after = this.run(whole), usedNow = nodes(after)
      // Too much at once: go back and take a smaller bite.
      if (top(after, usedNow) > allowed) { if ((step /= 2) < 0.012) break; continue }
      g = whole; sols = after; use = usedNow; good.push({ g, sols })
    }
    // The smooth cut surface can read higher than the cubes did. If it does, step back one round.
    while (good.length) {
      const { g: done, sols: all } = good.pop()!, removed = new Uint8Array(done.fill.length)
      for (let c = 0; c < removed.length; c++) if (this.g.fill[c] > 0 && !(done.fill[c] > 0)) removed[c] = 1
      // Push the cutting shape out through the old surface so the cut is clean.
      const mask = removed.slice()
      for (let c = 0; c < removed.length; c++) if (removed[c]) for (const d of near) for (let q = 1; q <= 2; q++) { const o = c + d * q; if (this.g.fill[o] > 0) break; if (near.every(e => !(done.fill[o + e] > 0))) mask[o] = 1 }
      const solid = new Uint8Array(done.fill.length)
      for (let c = 0; c < solid.length; c++) if (done.fill[c] > 0.5) solid[c] = 1
      const patch = subdivide(clean(cut?.(job.positions, surface(done, mask)) ?? surface(done, solid)), job.edge).positions
      const cases = all.map(sol => { const f = fields(done, sol, patch, job.layers, mat), layerPeaks = [0, 1, 2].map(a => this.peak(patch, f, a)); return { fields: this.result.cases[0], patchFields: f, peak: layerPeaks[job.layers], layerPeaks, biggestMove: farthest(f.move) } })
      const peak = Math.max(...cases.map(c => c.peak)), grams = this.weight(done) - this.result.grams
      if (-grams < this.result.grams * 0.05 || peak > limit * 1.15) continue
      return { id: 'lighter', patch, whole: true, cases: cases.map((c, i) => ({ ...c, fields: pick(this.result.cases[i]) })), peak, drop: 1 - peak / this.result.peak, grams, size: 0, at: this.spot.at, thickness: this.spot.thickness, pieces: [] }
    }
    return null
  }
}
const pick = ({ move, use, stress, bands }: Fields): Fields => ({ move, use, stress, bands })

/** Reaching the goal comes first, then the least plastic. When neither reaches it, extra plastic has to earn its weight. */
const leaner = <T extends { peak: number; grams: number }>(a: T | null, b: T | null, goal: number, whole: number): T | null => {
  if (!a || !b) return a ?? b
  if ((a.peak <= goal) !== (b.peak <= goal)) return a.peak <= goal ? a : b
  const cost = (t: T) => a.peak <= goal ? t.grams : t.peak * (1 + 0.3 * t.grams / whole)
  return cost(a) <= cost(b) ? a : b
}
