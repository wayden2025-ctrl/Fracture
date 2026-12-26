/**
 * Finds where new arms help the most.
 *
 * The part is flattened along the way it prints and solved once for a push at every place an arm could end. After that, any set of arms is only a
 * small sum: the arms and the part pull on each other at the ends, and nothing has to be solved again. That makes tens of thousands of drawings
 * comparable in a second. The best ones are then built and solved in full.
 */
export interface Ground {
  /** squares along the two directions of the drawing, their side and where they start, mm */
  nx: number; ny: number; d: number; ox: number; oy: number
  /** mm of plastic in each square, as stiff as it prints */
  own: Float32Array
  /** mm that are empty now, and mm that may be filled. 0: has to stay empty. */
  void: Float32Array; room: Float32Array
  /** 1: right in the way of a screw or a clip */
  way: Uint8Array
  /** the part is here, over at least some of the height */
  solid: Uint8Array
  /** the part reaches all the way up here, so an arm can lean on it over its whole height */
  land: Uint8Array
  /** corners that cannot move, and the forces on the corners for each load, N */
  held: Set<number>; loads: Float64Array[]
  /** squares right at a held face, where the numbers spike */
  skip: Uint8Array
  E: number
}
export type P = [number, number]
/** One straight arm, in the plane of the drawing: from and to in mm, both inside the part, and how wide. */
export interface Arm { a: P; b: P; w: number }
export interface Draft { arms: Arm[]; /** share of the limit */ peak: number; /** mm3 of new plastic */ add: number }
const gap = (p: P, q: P) => Math.hypot(p[0] - q[0], p[1] - q[1])
/** Always the same numbers, so the same part always gets the same answer. */
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

const NU = 0.35, C4 = [[0, 0], [1, 0], [0, 1], [1, 1]], D = [[1, NU, 0], [NU, 1, 0], [0, 0, (1 - NU) / 2]].map(r => r.map(v => v / (1 - NU * NU)))
const rows = (x: number, y: number) => { const B = [0, 1, 2].map(() => new Array(8).fill(0)); C4.forEach(([a, b], n) => { const dx = (a ? 1 : -1) * (b ? y : 1 - y), dy = (b ? 1 : -1) * (a ? x : 1 - x); B[0][n * 2] = dx; B[1][n * 2 + 1] = dy; B[2][n * 2] = dy; B[2][n * 2 + 1] = dx }); return B }
/** Stiffness of one square of 1 mm thick plastic, and the stress in its middle from the moves of its corners. */
const SQUARE = (() => { const K = new Float64Array(64), g = Math.sqrt(1 / 12); for (const x of [0.5 - g, 0.5 + g]) for (const y of [0.5 - g, 0.5 + g]) { const B = rows(x, y); for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) K[i * 8 + j] += B[a][i] * D[a][b] * B[b][j] / 4 } return K })()
const MID = (() => { const B = rows(0.5, 0.5); return D.map(r => Array.from({ length: 8 }, (_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0))) })()

/** The flat part, solved for any push. The corners of the plastic are numbered row by row, which keeps the matrix narrow. */
export function flat(g: Ground, full: Float32Array) {
  const { nx, ny, d } = g, W = nx + 1, at = new Int32Array(W * (ny + 1)).fill(-1), cells: number[] = []; let n = 0
  for (let c = 0; c < full.length; c++) if (full[c] > 0) cells.push(c)
  // The longer side goes last, so rows stay short.
  const four = (c: number) => { const a = (c % nx) + W * ((c / nx) | 0); return [a, a + 1, a + W, a + W + 1] }
  const used = new Uint8Array(at.length); for (const c of cells) for (const a of four(c)) used[a] = 1
  for (const a of g.held) used[a] = 0
  if (nx <= ny) { for (let a = 0; a < at.length; a++) if (used[a]) at[a] = n++ } else for (let i = 0; i < W; i++) for (let j = 0; j <= ny; j++) if (used[i + W * j]) at[i + W * j] = n++
  const N = n * 2, first = new Int32Array(N), start = new Int32Array(N + 1); for (let i = 0; i < N; i++) first[i] = i
  for (const c of cells) { const ids = four(c).map(a => at[a]).filter(a => a >= 0), low = Math.min(...ids) * 2; for (const a of ids) for (const k of [0, 1]) first[a * 2 + k] = Math.min(first[a * 2 + k], low) }
  for (let i = 0; i < N; i++) start[i + 1] = start[i] + i - first[i] + 1
  const L = new Float64Array(start[N]), put = (i: number, j: number, v: number) => { if (j <= i) L[start[i] + j - first[i]] += v }
  for (const c of cells) { const ids = four(c), t = full[c] * g.E; for (let p = 0; p < 8; p++) { const i = at[ids[p >> 1]]; if (i < 0) continue; for (let q = 0; q < 8; q++) { const j = at[ids[q >> 1]]; if (j >= 0) put(i * 2 + (p & 1), j * 2 + (q & 1), SQUARE[p * 8 + q] * t) } } }
  let most = 0; for (let i = 0; i < N; i++) most = Math.max(most, L[start[i + 1] - 1])
  for (let i = 0; i < N; i++) {
    const si = start[i] - first[i]; L[si + i] += most * 1e-9
    for (let j = first[i]; j <= i; j++) { const sj = start[j] - first[j]; let s = L[si + j]; for (let k = Math.max(first[i], first[j]); k < j; k++) s -= L[si + k] * L[sj + k]; L[si + j] = j < i ? s / L[sj + j] : Math.sqrt(Math.max(s, most * 1e-12)) }
  }
  const spots = cells.filter(c => !g.skip[c] && full[c] > d * 0.2)
  const read = (x: Float64Array, spots: number[]) => { const out = new Float32Array(spots.length * 3), u = new Float64Array(8); spots.forEach((c, s) => { four(c).forEach((a, q) => { const i = at[a]; u[q * 2] = i < 0 ? 0 : x[i * 2]; u[q * 2 + 1] = i < 0 ? 0 : x[i * 2 + 1] }); for (let a = 0; a < 3; a++) { let v = 0; for (let b = 0; b < 8; b++) v += MID[a][b] * u[b]; out[s * 3 + a] = v * g.E / d } }); return out }
  return {
    at, spots,
    solve(f: Float64Array) { const x = f.slice(); for (let i = 0; i < N; i++) { const si = start[i] - first[i]; let s = x[i]; for (let k = first[i]; k < i; k++) s -= L[si + k] * x[k]; x[i] = s / L[si + i] } for (let i = N - 1; i >= 0; i--) { const si = start[i] - first[i], v = x[i] /= L[si + i]; for (let k = first[i]; k < i; k++) x[k] -= L[si + k] * v } return x },
    /** xx yy xy in the middle of every square, in the plastic itself */
    stress: read,
    size: N,
  }
}

/** Which squares can still be reached from outside the picture without passing a shut one. */
export function reach(nx: number, ny: number, shut: ArrayLike<number>): Uint8Array {
  const seen = new Uint8Array(nx * ny), list = new Int32Array(nx * ny); let n = 0; const add = (c: number) => { if (!seen[c] && !shut[c]) { seen[c] = 1; list[n++] = c } }
  for (let i = 0; i < nx; i++) { add(i); add(i + nx * (ny - 1)) } for (let j = 0; j < ny; j++) { add(nx * j); add(nx - 1 + nx * j) }
  for (let k = 0; k < n; k++) { const c = list[k], i = c % nx; if (i) add(c - 1); if (i < nx - 1) add(c + 1); if (c >= nx) add(c - nx); if (c < nx * (ny - 1)) add(c + nx) }
  return seen
}
/** Whatever rests on the part needs this much room to get there, mm. */
const SLIP = 1.6
export class Bench {
  readonly plain: number; tries = 0; /** how many of those the page has heard about */ told = 0
  /** squares right beside a held or pushed side that can be reached from outside, and everything within reach of the part itself */
  private seat: number[] = []; private tight: Uint8Array
  private m = 0; private sum: Float32Array
  /** how every end moves under a push at every other one, and the stress everywhere */
  private give: Float64Array; private pull: Float32Array[]; private base: { u: Float64Array; s: Float32Array }[]
  private nodes: P[] = []; private near = new Map<number, number>(); private spots: P[]; private ends: P[] = []
  /** thin: the narrowest arm that prints well, mm. r: how much the ends are rounded. */
  constructor(public g: Ground, private exact: Ground, private strength: number, private thin: number, private r: number) {
    const full = g.own.map(v => v < g.d * 0.12 ? 0 : v), k = flat(g, full), W = g.nx + 1, at: number[] = []
    // An arm can end anywhere on the side of the part. Every second corner is enough to tell places apart.
    const solid = (i: number, j: number) => i >= 0 && j >= 0 && i < g.nx && j < g.ny && full[i + g.nx * j] > 0, free = (i: number, j: number) => i >= 0 && j >= 0 && i < g.nx && j < g.ny && g.room[i + g.nx * j] > 0
    const list: number[] = []; for (let j = 0; j <= g.ny; j++) for (let i = 0; i <= g.nx; i++) { const four = [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]]; if (k.at[i + W * j] >= 0 && four.some(([a, b]) => solid(a, b)) && [-1, 0, 1, -2].some(a => [-1, 0, 1, -2].some(b => free(i + a, j + b)))) list.push(i + W * j) }
    const skip = Math.max(1, Math.ceil(list.length / 420)); for (const [n, a] of list.entries()) if (skip === 1 ? true : skip === 2 ? ((a % W) + ((a / W) | 0)) % 2 === 0 : n % skip === 0) at.push(a)
    this.m = at.length; this.nodes = at.map(a => [g.ox + (a % W) * g.d, g.oy + ((a / W) | 0) * g.d])
    this.give = new Float64Array(this.m * 2 * this.m * 2); this.pull = []; const f0 = g.loads.map(l => { const f = new Float64Array(k.size); for (let c = 0; c < k.at.length; c++) if (k.at[c] >= 0) { f[k.at[c] * 2] = l[c * 2]; f[k.at[c] * 2 + 1] = l[c * 2 + 1] } return k.solve(f) }), hot = new Float32Array(k.spots.length)
    // The hardest worked squares go first, so a bad idea is dropped after looking at a few of them.
    for (const x of f0) k.stress(x, k.spots).forEach((_, i, t) => { if (i % 3 === 0) hot[i / 3] = Math.max(hot[i / 3], t[i] ** 2 - t[i] * t[i + 1] + t[i + 1] ** 2 + 3 * t[i + 2] ** 2) })
    const order = k.spots.map((c, i) => [c, hot[i]]).sort((a, b) => b[1] - a[1]).map(q => q[0]); this.spots = order.map(c => [g.ox + (c % g.nx + 0.5) * g.d, g.oy + (((c / g.nx) | 0) + 0.5) * g.d])
    const take = (x: Float64Array) => { const u = new Float64Array(this.m * 2); at.forEach((a, n) => { u[n * 2] = x[k.at[a] * 2]; u[n * 2 + 1] = x[k.at[a] * 2 + 1] }); return u }
    for (let n = 0; n < this.m * 2; n++) { const f = new Float64Array(k.size); f[k.at[at[n >> 1]] * 2 + (n & 1)] = 1; const x = k.solve(f); this.give.set(take(x), n * this.m * 2); this.pull.push(k.stress(x, order)) }
    this.base = f0.map(x => ({ u: take(x), s: k.stress(x, order) }))
    const { nx, land } = exact; for (let c = 0; c < land.length; c++) if (land[c]) { const p: P = [exact.ox + (c % nx + 0.5) * exact.d, exact.oy + (((c / nx) | 0) + 0.5) * exact.d]; if (this.node(p) >= 0) this.ends.push(p) }
    // Where a rope, a rail or a wall touches the part, it must be able to get in and out again. So the way there stays open.
    { const R = Math.ceil(SLIP / g.d), n = g.nx * g.ny, tight = this.tight = new Uint8Array(n), by = new Set<number>(), around = (c: number, r: number, f: (o: number) => void) => { const i = c % g.nx, j = (c / g.nx) | 0; for (let y = Math.max(0, j - r); y <= Math.min(g.ny - 1, j + r); y++) for (let x = Math.max(0, i - r); x <= Math.min(g.nx - 1, i + r); x++) if ((x - i) ** 2 + (y - j) ** 2 <= r * r + 0.5) f(x + g.nx * y) }
      for (let c = 0; c < n; c++) if (g.solid[c]) around(c, R, o => { tight[o] = 1 })
      const touch = new Set(g.held); for (const l of g.loads) l.forEach((v, i) => { if (v) touch.add(i >> 1) })
      for (const t of touch) around(Math.min(g.nx - 1, t % W) + g.nx * Math.min(g.ny - 1, (t / W) | 0), R + 2, o => { if (!tight[o]) by.add(o) })
      const open = reach(g.nx, g.ny, tight); this.seat = [...by].filter(c => open[c]) }
    this.sum = new Float32Array(this.spots.length * 3); this.plain = this.try([])!.peak
  }
  get works() { return this.ends.length > 20 && this.m > 8 }
  /** The nearest place an arm can hold on to, or -1. */
  private node(p: P, not = -1) {
    const key = Math.round(p[0] * 2) * 8192 + Math.round(p[1] * 2), had = not < 0 ? this.near.get(key) : undefined; if (had !== undefined) return had
    let best = -1, far = this.g.d * (not < 0 ? 2.2 : 4); for (let i = 0; i < this.m; i++) { if (i === not) continue; const k = gap(this.nodes[i], p); if (k < far) { far = k; best = i } } if (not < 0) this.near.set(key, best); return best
  }
  inside(p: P) { const { nx, ny, ox, oy, d, land } = this.exact, i = Math.floor((p[0] - ox) / d), j = Math.floor((p[1] - oy) / d); return i >= 0 && j >= 0 && i < nx && j < ny && !!land[i + nx * j] }
  /** The four corners of an arm, each one pushed along until it is inside the part. null: a corner would hang in the air. */
  corners(m: Arm): P[] | null {
    const L = gap(m.a, m.b), u: P = [(m.b[0] - m.a[0]) / L, (m.b[1] - m.a[1]) / L], h = m.w / 2, far = Math.max(2.5, m.w * 1.3), step = this.exact.d * 0.6, out: P[] = []
    for (const [p, side, way] of [[m.a, -1, -1], [m.b, -1, 1], [m.b, 1, 1], [m.a, 1, -1]] as [P, number, number][]) {
      const x = p[0] - u[1] * h * side * 0.98, y = p[1] + u[0] * h * side * 0.98; let hit: number | null = null
      for (let s = 0; s <= far && hit === null; s += step) for (const k of [s, -s]) if (this.inside([x + u[0] * k * way, y + u[1] * k * way])) { hit = k; break }
      if (hit === null) return null
      out.push([x + u[0] * hit * way, y + u[1] * hit * way])
    }
    // The end itself has to be covered too, not only its corners. Otherwise a blunt tip would stick out beside a round wall.
    for (const [p, q, back] of [[out[0], out[3], 1], [out[1], out[2], -1]] as [P, P, number][]) for (const k of [0.2, 0.5, 0.8]) { const x = p[0] + (q[0] - p[0]) * k, y = p[1] + (q[1] - p[1]) * k; let held = false; for (let s = 0; s <= 4 && !held; s += step) held = this.inside([x + u[0] * s * back, y + u[1] * s * back]); if (!held) return null }
    return out
  }
  /** The same arms, wider or thinner. One that has no room to change stays as it was. */
  resize(arms: Arm[], by: number): Arm[] { return arms.map(m => [by, Math.sqrt(by), by ** 0.25].map(k => ({ ...m, w: Math.max(this.thin, m.w * k) })).find(o => this.try([o])) ?? m) }
  /** The part of an arm that shows: where it leaves the part and where it goes back in. */
  shown(m: Arm): [number, number] | null {
    const L = gap(m.a, m.b), at = (t: number): P => [m.a[0] + (m.b[0] - m.a[0]) * t / L, m.a[1] + (m.b[1] - m.a[1]) * t / L], step = this.exact.d * 0.7; const far = Math.max(2.5, m.w * 1.3), hold = (t: number) => { for (let k = 0; k <= far; k += step) for (const q of [t + k, t - k]) if (this.inside(at(q))) return q; return t }
    // On a curved wall the middle of the end can lie past the wall while both corners are in it. So start from where the wall is.
    let lo = hold(0), hi = hold(L)
    while (lo < L && this.inside(at(lo))) lo += step; while (hi > lo && this.inside(at(hi))) hi -= step
    return hi - lo > step ? [lo, hi] : null
  }
  /** What an arm needs to be counted: how it holds on, how stiff it is and what it weighs. null: it cannot go there. */
  private fit(m: Arm) {
    const L = gap(m.a, m.b); if (L < this.thin || m.w < this.thin * 0.999) return null
    const see = this.shown(m); if (!see) return null
    const c = this.corners(m); if (!c) return null
    const { g, r } = this, u: P = [(m.b[0] - m.a[0]) / L, (m.b[1] - m.a[1]) / L], step = g.d * 0.6, long = see[1] - see[0]; if (long < Math.max(3, m.w * 1.3)) return null
    let tall = 0, count = 0, shut = 0
    // Along the arm, including its edges: nothing may be in the way.
    for (let t = see[0]; t <= see[1]; t += step) for (const s of [-0.5, 0, 0.5]) { const h = (m.w + 0.6) * s, x = m.a[0] + u[0] * t - u[1] * h, y = m.a[1] + u[1] * t + u[0] * h, i = Math.floor((x - g.ox) / g.d), j = Math.floor((y - g.oy) / g.d); if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) return null; const o = i + g.nx * j; if (g.way[o]) return null; if (!g.room[o] && !g.solid[o]) { if (++shut > 1) return null } tall += g.void[o]; count++ }
    const t = tall / count; if (t < 0.8) return null
    // Each end holds on at its two corners, so it can also stop the part from turning there.
    // They sit where its sides come out of the part.
    let bare = 0; const out = (p: P, way: number): P => { let k = 0; while (k < long + 8 && this.inside([p[0] + u[0] * k * way, p[1] + u[1] * k * way])) k += this.exact.d * 0.7; bare = Math.max(bare, k); return [p[0] + u[0] * k * way, p[1] + u[1] * k * way] }
    const ends = [[out(c[0], 1), out(c[3], 1)], [out(c[1], -1), out(c[2], -1)]].map(([p, q]) => { const i = this.node(p); let j = this.node(q); if (j === i) j = this.node(q, i); return [i, j] }); if (ends.flat().some(v => v < 0) || bare > L * 0.75) return null
    const I = t * m.w ** 3 / 12, l = long + 0.3 * m.w, { E } = g, ea = E * t * m.w / l, k1 = 12 * E * I / l ** 3, k2 = 6 * E * I / l ** 2, k3 = 4 * E * I / l, k4 = 2 * E * I / l
    const local = [[ea, 0, 0, -ea, 0, 0], [0, k1, k2, 0, -k1, k2], [0, k2, k3, 0, -k2, k4], [-ea, 0, 0, ea, 0, 0], [0, -k1, -k2, 0, k1, -k2], [0, k2, k4, 0, -k2, k3]]
    // How the six moves of the arm follow from the moves of the places it holds on to.
    const tie: [number, number][][] = []; for (const [i, j] of ends) { const p = this.nodes[i], q = this.nodes[j], dx = q[0] - p[0], dy = q[1] - p[1], w2 = dx * dx + dy * dy; tie.push([[i * 2, u[0] / 2], [i * 2 + 1, u[1] / 2], [j * 2, u[0] / 2], [j * 2 + 1, u[1] / 2]], [[i * 2, -u[1] / 2], [i * 2 + 1, u[0] / 2], [j * 2, -u[1] / 2], [j * 2 + 1, u[0] / 2]], [[i * 2, dy / w2], [i * 2 + 1, -dx / w2], [j * 2, -dy / w2], [j * 2 + 1, dx / w2]]) }
    return { arm: m, local, tie, ends, t, long, I, add: t * (m.w * long + 0.43 * r * r * 2) }
  }
  private fits = new Map<string, ReturnType<Bench['fit']>>()
  private look(m: Arm) { const key = `${m.a[0].toFixed(2)},${m.a[1].toFixed(2)},${m.b[0].toFixed(2)},${m.b[1].toFixed(2)},${m.w.toFixed(2)}`; let f = this.fits.get(key); if (f === undefined) { if (this.fits.size > 4000) this.fits.clear(); this.fits.set(key, f = this.fit(m)) } return f }
  /** null when an arm hangs in the air or stands where something has to stay empty. */
  try(arms: Arm[], limit: (add: number) => number = () => Infinity): Draft | null {
    this.tries++; const all: NonNullable<ReturnType<Bench['fit']>>[] = []; for (const m of arms) { const f = this.look(m); if (!f) return null; all.push(f) }
    const n = all.length * 6, M = this.m * 2, { give, pull, g } = this, ties = all.flatMap(f => f.tie), S = this.spots.length; let peak = 0, add = 0; for (const f of all) add += f.add
    // Arms that lie on each other would be counted twice.
    for (let i = 0; i < arms.length; i++) for (let j = 0; j < i; j++) if (gap(arms[i].a, arms[j].a) + gap(arms[i].b, arms[j].b) < 4 || gap(arms[i].a, arms[j].b) + gap(arms[i].b, arms[j].a) < 4) return null
    const most = limit(add) * this.strength, stop = most > 0 ? most * most : 0; if (!(most > 0)) return null
    const F = new Float64Array(n * n), A = new Float64Array(n * (n + 1)); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { let s = 0; for (const [p, v] of ties[i]) for (const [q, w] of ties[j]) s += v * w * give[p * M + q]; F[i * n + j] = s }
    for (const { u, s } of this.base) {
      const load = new Map<number, number>(), ends = new Float64Array(n), q = new Float64Array(n)
      if (n) {
        for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) { const f = all[(j / 6) | 0].local, b = j - j % 6; let v = i === j ? 1 : 0; for (let k = 0; k < 6; k++) v += F[i * n + b + k] * f[k][j % 6]; A[i * (n + 1) + j] = v } let v = 0; for (const [p, w] of ties[i]) v += w * u[p]; A[i * (n + 1) + n] = v }
        for (let i = 0; i < n; i++) { let best = i; for (let j = i + 1; j < n; j++) if (Math.abs(A[j * (n + 1) + i]) > Math.abs(A[best * (n + 1) + i])) best = j; if (best !== i) for (let k = i; k <= n; k++) { const t = A[i * (n + 1) + k]; A[i * (n + 1) + k] = A[best * (n + 1) + k]; A[best * (n + 1) + k] = t } const p = A[i * (n + 1) + i] || 1e-12; for (let j = i + 1; j < n; j++) { const f = A[j * (n + 1) + i] / p; if (f) for (let k = i; k <= n; k++) A[j * (n + 1) + k] -= f * A[i * (n + 1) + k] } }
        for (let i = n - 1; i >= 0; i--) { let v = A[i * (n + 1) + n]; for (let k = i + 1; k < n; k++) v -= A[i * (n + 1) + k] * q[k]; q[i] = v / (A[i * (n + 1) + i] || 1e-12) }
        for (const [a, f] of all.entries()) {
          for (let i = 0; i < 6; i++) { let v = 0; for (let k = 0; k < 6; k++) v += f.local[i][k] * q[a * 6 + k]; ends[a * 6 + i] = v; for (const [p, w] of f.tie[i]) load.set(p, (load.get(p) ?? 0) - v * w) }
          // The arm itself: pulled or pushed, bent at its rounded ends, and it must not buckle.
          const N = ends[a * 6 + 3], bend = Math.max(Math.abs(ends[a * 6 + 2]), Math.abs(ends[a * 6 + 5])), w = f.arm.w; peak = Math.max(peak, (Math.abs(N) / (w * f.t) + 4.2 * bend / (w * w * f.t)) / this.strength)
          if (N < 0) { const I = Math.min(f.I, w * f.t ** 3 / 12); peak = Math.max(peak, -N * 1.5 / (4 * Math.PI ** 2 * g.E * I / f.long ** 2) ) }
        }
      }
      const pushes = [...load], near = all.flatMap(f => f.ends.flat().map(i => this.nodes[i])), far = g.d * 1.7, sum = this.sum; let t0 = 0, t1 = 0, t2 = 0, t3 = 0
      if (peak * this.strength > most) return null
      for (let from = 0; from < S * 3; from += 288) {
        const to = Math.min(S * 3, from + 288); for (let o = from; o < to; o++) sum[o] = s[o]; for (const [p, v] of pushes) { const z = pull[p]; for (let o = from; o < to; o++) sum[o] += v * z[o] }
        for (let o = from; o < to; o += 3) {
          let x = sum[o], y = sum[o + 1], t = sum[o + 2], v = x * x - x * y + y * y + 3 * t * t; if (v <= t3) continue
          // Right where an arm holds on, a flat model always spikes. There the old reading counts at most.
          const p = this.spots[o / 3]; for (const e of near) if (Math.abs(e[0] - p[0]) < far && Math.abs(e[1] - p[1]) < far) { x = s[o]; y = s[o + 1]; t = s[o + 2]; v = Math.min(v, x * x - x * y + y * y + 3 * t * t); break }
          if (v <= t3) continue
          if (v > t0) { t3 = t2; t2 = t1; t1 = t0; t0 = v } else if (v > t1) { t3 = t2; t2 = t1; t1 = v } else if (v > t2) { t3 = t2; t2 = v } else t3 = v
        }
        if (t3 > stop) return null
      }
      peak = Math.max(peak, (Math.sqrt(t0) + Math.sqrt(t1) + Math.sqrt(t2) + Math.sqrt(t3)) / 4 / this.strength)
    }
    return arms.length && this.closes(arms) ? null : { arms, peak, add }
  }
  /** Would these arms shut the way to a side something rests on? */
  private closes(arms: Arm[]): boolean {
    if (!this.seat.length) return false
    const { g } = this, shut = this.tight.slice()
    for (const { a, b, w } of arms) { const L = gap(a, b), u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], far = w / 2 + SLIP, n = [0, 1].map(k => [Math.min(a[k], b[k]) - far, Math.max(a[k], b[k]) + far]), i0 = Math.max(0, Math.floor((n[0][0] - g.ox) / g.d)), i1 = Math.min(g.nx - 1, Math.ceil((n[0][1] - g.ox) / g.d)), j0 = Math.max(0, Math.floor((n[1][0] - g.oy) / g.d)), j1 = Math.min(g.ny - 1, Math.ceil((n[1][1] - g.oy) / g.d))
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = g.ox + (i + 0.5) * g.d - a[0], y = g.oy + (j + 0.5) * g.d - a[1], t = Math.min(L, Math.max(0, x * u[0] + y * u[1])); if ((x - u[0] * t) ** 2 + (y - u[1] * t) ** 2 < far * far) shut[i + g.nx * j] = 1 } }
    const open = reach(g.nx, g.ny, shut); let n = 0; for (const c of this.seat) n += open[c]; return n < this.seat.length * 0.8
  }
  /** Moves arms around, makes them wider or thinner, adds some and drops the useless ones, for as long as that saves plastic. aim: the share of the limit to reach. calm: below 1 it stays close to where it started. */
  tune(start: Arm[], aim: number, whole: number, tries: number, seed = 1, calm = 1, most = 4, tell?: (d: Draft) => void): Draft | null {
    const roll = dice(seed), cost = (q: Draft) => q.add / whole + 0.004 * q.arms.length + (q.peak > aim ? 1.2 * (q.peak / aim - 1) : 0); let now = this.try(start) ?? this.try([])!, best = now; const any = () => this.ends[Math.floor(roll() * this.ends.length)], wide = Math.max(8, this.g.nx * this.g.d * 0.9)
    for (let i = 0; i < tries; i++) {
      if (tell && i % 20 === 0) tell(now)
      const left = (1 - i / tries) * calm, size = 0.6 + 9 * left ** 2, arms = now.arms.map(m => ({ ...m, a: [...m.a] as P, b: [...m.b] as P })), n = Math.floor(roll() * arms.length), m = arms[n], what = arms.length ? roll() : 0.15, push = (p: P) => { const k = size * (0.15 + roll()), t = roll() * Math.PI * 2; p[0] += Math.cos(t) * k; p[1] += Math.sin(t) * k }
      if (what < 0.08) arms.splice(n, 1)
      else if (what < 0.22) { if (arms.length >= most) arms.splice(n, 1); const p = any(), q = any(), l = gap(p, q); if (l < 5 || l > wide) continue; arms.push({ a: [...p], b: [...q], w: this.thin * (1 + roll() * 1.5) }) }
      else if (what < 0.45) { m.w = Math.max(this.thin, Math.min(12, m.w * Math.exp((roll() - 0.52) * 0.8))); if (roll() < 0.3) for (const o of arms) o.w = Math.max(this.thin, o.w * (now.peak > aim ? 1.08 : 0.94)) }
      else if (what < 0.88) push(roll() < 0.5 ? m.a : m.b); else { const k: P = [0, 0]; push(k); for (const p of [m.a, m.b]) { p[0] += k[0]; p[1] += k[1] } }
      const worst = cost(now) - 0.03 * left ** 2 * Math.log(roll() + 1e-9), q = this.try(arms, add => aim * (1 + Math.max(0, worst - add / whole - 0.004 * arms.length) / 1.2) - (add / whole + 0.004 * arms.length > worst ? Infinity : 0)); if (!q) continue
      if (cost(q) < worst) now = q
      if (cost(now) < cost(best)) best = now
      if (i % Math.ceil(tries / 12) === 0) now = best
    }
    // An arm that hardly helps only makes the drawing harder to follow.
    for (let i = best.arms.length - 1; i >= 0 && best.arms.length > 1; i--) { const q = this.try(best.arms.filter((_, k) => k !== i)); if (q && q.peak <= Math.max(best.peak * 1.02, Math.min(aim, best.peak * 1.06))) best = q }
    return best
  }
}
