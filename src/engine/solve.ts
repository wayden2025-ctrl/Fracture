import { CORNER, K as K0, S as S0 } from './element'
import { cell, type Grid } from './voxel'

// Local copies keep the inner loops fast.
const K = K0, S = S0

interface Level {
  nx: number; ny: number; nz: number
  ne: number; nn: number
  conn: Int32Array; k: Float64Array
  /** coarse levels: one full 24x24 matrix per cube, built exactly from the level below */
  own?: Float64Array
  cellOf: Int32Array
  nodeAt: Int32Array; nodePos: Int32Array
  free: Uint8Array; inv: Float64Array
  x: Float64Array; b: Float64Array; r: Float64Array
  chol?: Float64Array
  /** smoothing strength, measured per grid */
  w: number
  up?: { idx: Int32Array; w: Float32Array }
}

export interface Solution {
  /** corner index in the grid -> packed node, or -1 */
  nodeAt: Int32Array
  nn: number
  /** f: the forces it answers */
  u: Float64Array; f: Float64Array
  /** six stresses per node, MPa: xx yy zz xy yz zx */
  stress: Float32Array
  iterations: number
  residual: number
}

function makeLevel(nx: number, ny: number, nz: number, fill: Float32Array, scale: number): Level {
  let ne = 0
  for (const f of fill) if (f > 0) ne++
  const NX = nx + 1, NY = ny + 1
  const nodeAt = new Int32Array(NX * NY * (nz + 1)).fill(-1)
  const conn = new Int32Array(ne * 8), k = new Float64Array(ne), cellOf = new Int32Array(ne)
  const pos: number[] = []
  let e = 0
  for (let c = 0; c < fill.length; c++) {
    if (!(fill[c] > 0)) continue
    const i = c % nx, j = Math.floor(c / nx) % ny, l = Math.floor(c / (nx * ny))
    for (let n = 0; n < 8; n++) {
      const g = i + CORNER[n][0] + NX * (j + CORNER[n][1] + NY * (l + CORNER[n][2]))
      if (nodeAt[g] < 0) { nodeAt[g] = pos.length; pos.push(g) }
      conn[e * 8 + n] = nodeAt[g]
    }
    cellOf[e] = c
    k[e++] = fill[c] * scale
  }
  const nn = pos.length, N = nn * 3
  return { nx, ny, nz, ne, nn, conn, k, cellOf, nodeAt, nodePos: Int32Array.from(pos), free: new Uint8Array(N).fill(1), inv: new Float64Array(N), x: new Float64Array(N), b: new Float64Array(N), r: new Float64Array(N), w: 0.5 }
}

const ue = new Float64Array(24)

/**
 * A cube looks the same in a mirror, so written as sums and differences of its corners its 24 by 24 matrix
 * falls apart into eight 3 by 3 blocks. Same answer, about a fifth of the work.
 */
const BIT = CORNER.map(c => c[0] + 2 * c[1] + 4 * c[2])
const BLOCKS = (() => {
  const out = new Float64Array(72), sign = (m: number, n: number) => { let v = m & BIT[n]; v = (v & 1) ^ ((v >> 1) & 1) ^ ((v >> 2) & 1); return v ? -1 : 1 }
  for (let p = 0; p < 8; p++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
    let s = 0; const ma = p ^ (1 << a), mb = p ^ (1 << b)
    for (let n = 0; n < 8; n++) for (let m = 0; m < 8; m++) s += sign(ma, n) * sign(mb, m) * K[(n * 3 + a) * 24 + m * 3 + b]
    out[p * 9 + a * 3 + b] = s / 64
  }
  return out
})()
const AT = [0, 1, 2, 3, 4, 5, 6, 7].map(b => BIT.indexOf(b)), mode = new Float64Array(24), back = new Float64Array(24)
function applyTop(L: Level, x: Float64Array, y: Float64Array) {
  y.fill(0)
  const { conn, k, free, ne } = L, B = BLOCKS, [n0, n1, n2, n3, n4, n5, n6, n7] = AT
  for (let e = 0; e < ne; e++) {
    const c = e * 8, s = k[e], d0 = conn[c + n0] * 3, d1 = conn[c + n1] * 3, d2 = conn[c + n2] * 3, d3 = conn[c + n3] * 3, d4 = conn[c + n4] * 3, d5 = conn[c + n5] * 3, d6 = conn[c + n6] * 3, d7 = conn[c + n7] * 3
    for (let a = 0; a < 3; a++) {
      const v0 = x[d0 + a], v1 = x[d1 + a], v2 = x[d2 + a], v3 = x[d3 + a], v4 = x[d4 + a], v5 = x[d5 + a], v6 = x[d6 + a], v7 = x[d7 + a]
      const a0 = v0 + v1, a1 = v0 - v1, a2 = v2 + v3, a3 = v2 - v3, a4 = v4 + v5, a5 = v4 - v5, a6 = v6 + v7, a7 = v6 - v7
      const b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3, b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7, q = a * 8
      mode[q] = b0 + b4; mode[q + 1] = b1 + b5; mode[q + 2] = b2 + b6; mode[q + 3] = b3 + b7; mode[q + 4] = b0 - b4; mode[q + 5] = b1 - b5; mode[q + 6] = b2 - b6; mode[q + 7] = b3 - b7
    }
    for (let p = 0, r = 0; p < 8; p++, r += 9) {
      const i = p ^ 1, j = 8 + (p ^ 2), l = 16 + (p ^ 4), u = mode[i] * s, v = mode[j] * s, w = mode[l] * s
      back[i] = B[r] * u + B[r + 1] * v + B[r + 2] * w; back[j] = B[r + 3] * u + B[r + 4] * v + B[r + 5] * w; back[l] = B[r + 6] * u + B[r + 7] * v + B[r + 8] * w
    }
    for (let a = 0; a < 3; a++) {
      const q = a * 8, v0 = back[q], v1 = back[q + 1], v2 = back[q + 2], v3 = back[q + 3], v4 = back[q + 4], v5 = back[q + 5], v6 = back[q + 6], v7 = back[q + 7]
      const a0 = v0 + v1, a1 = v0 - v1, a2 = v2 + v3, a3 = v2 - v3, a4 = v4 + v5, a5 = v4 - v5, a6 = v6 + v7, a7 = v6 - v7
      const b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3, b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7
      y[d0 + a] += b0 + b4; y[d1 + a] += b1 + b5; y[d2 + a] += b2 + b6; y[d3 + a] += b3 + b7; y[d4 + a] += b0 - b4; y[d5 + a] += b1 - b5; y[d6 + a] += b2 - b6; y[d7 + a] += b3 - b7
    }
  }
  for (let i = 0; i < y.length; i++) if (!free[i]) y[i] = 0
}

function apply(L: Level, x: Float64Array, y: Float64Array) {
  if (!L.own) return applyTop(L, x, y)
  y.fill(0)
  const { conn, k, free, own } = L, M = own ?? K
  for (let e = 0; e < L.ne; e++) {
    const c = e * 8, s = own ? 1 : k[e], base = own ? e * 576 : 0
    for (let n = 0; n < 8; n++) {
      const d = conn[c + n] * 3
      ue[n * 3] = x[d]; ue[n * 3 + 1] = x[d + 1]; ue[n * 3 + 2] = x[d + 2]
    }
    for (let n = 0; n < 8; n++) {
      const d = conn[c + n] * 3
      let r0 = base + n * 72, a = 0, b = 0, g = 0
      for (let j = 0; j < 24; j++, r0++) { const v = ue[j]; a += M[r0] * v; b += M[r0 + 24] * v; g += M[r0 + 48] * v }
      y[d] += a * s; y[d + 1] += b * s; y[d + 2] += g * s
    }
  }
  for (let i = 0; i < y.length; i++) if (!free[i]) y[i] = 0
}

// How the 8 corners of a small cube follow the 8 corners of the big cube around it.
const FOLLOW = CORNER.map(o => {
  const P = new Float64Array(64)
  CORNER.forEach((c, n) => CORNER.forEach((b, m) => { let w = 1; for (let a = 0; a < 3; a++) { const t = (o[a] + c[a]) / 2; w *= b[a] ? t : 1 - t } P[n * 8 + m] = w }))
  return P
})
const half = new Float64Array(576)
function squeeze(M: Float64Array, at: number, P: Float64Array, out: Float64Array, to: number, scale: number) {
  half.fill(0)
  for (let i = 0; i < 24; i++) for (let n = 0; n < 8; n++) for (let m = 0; m < 8; m++) {
    const w = P[n * 8 + m]
    if (w) for (let a = 0; a < 3; a++) half[i * 24 + m * 3 + a] += M[at + i * 24 + n * 3 + a] * w
  }
  for (let n = 0; n < 8; n++) for (let m = 0; m < 8; m++) {
    const w = P[n * 8 + m] * scale
    if (w) for (let a = 0; a < 3; a++) for (let j = 0; j < 24; j++) out[to + (m * 3 + a) * 24 + j] += w * half[(n * 3 + a) * 24 + j]
  }
}
const SQUEEZED = FOLLOW.map(P => { const o = new Float64Array(576); squeeze(K, 0, P, o, 0, 1); return o })

/** Build the coarse matrices exactly, so held faces stay held wherever they fall. */
function coarsen(F: Level, C: Level) {
  const own = C.own = new Float64Array(C.ne * 576), idOf = new Map<number, number>(), P = new Float64Array(64)
  C.cellOf.forEach((c, e) => idOf.set(c, e))
  for (let e = 0; e < F.ne; e++) {
    const c = F.cellOf[e], i = c % F.nx, j = Math.floor(c / F.nx) % F.ny, k = Math.floor(c / (F.nx * F.ny)), kind = (i & 1) + 2 * (j & 1) + 4 * (k & 1)
    const to = idOf.get((i >> 1) + C.nx * ((j >> 1) + C.ny * (k >> 1)))! * 576
    let stuck = false
    P.set(FOLLOW[kind])
    for (let n = 0; n < 8; n++) if (!F.free[F.conn[e * 8 + n] * 3]) { stuck = true; for (let m = 0; m < 8; m++) P[n * 8 + m] = 0 }
    if (!F.own && !stuck) { const q = SQUEEZED[kind], s = F.k[e]; for (let a = 0; a < 576; a++) own[to + a] += q[a] * s }
    else squeeze(F.own ?? K, F.own ? e * 576 : 0, P, own, to, F.own ? 1 : F.k[e])
  }
}

function finish(L: Level) {
  L.inv.fill(0)
  for (let e = 0; e < L.ne; e++) for (let n = 0; n < 8; n++) for (let a = 0; a < 3; a++) {
    const q = n * 3 + a
    L.inv[L.conn[e * 8 + n] * 3 + a] += L.own ? L.own[e * 576 + q * 25] : K[q * 25] * L.k[e]
  }
  let top = 0
  for (const v of L.inv) top = Math.max(top, v)
  for (let i = 0; i < L.inv.length; i++) { if (L.inv[i] <= top * 1e-9) L.free[i] = 0; L.inv[i] = L.free[i] ? 1 / L.inv[i] : 0 }
}

/** Find the stiffest wobble by repeated multiplying, then smooth safely below it. */
function tune(L: Level) {
  const N = L.x.length, v = new Float64Array(N), y = L.r
  for (let i = 0; i < N; i++) v[i] = L.free[i] ? Math.sin(i * 12.9898) : 0
  let top = 1
  for (let q = 0; q < 12; q++) {
    apply(L, v, y)
    let s = 0
    for (let i = 0; i < N; i++) { v[i] = y[i] * L.inv[i]; s += v[i] * v[i] }
    s = Math.sqrt(s)
    if (q) top = s
    for (let i = 0; i < N; i++) v[i] /= s
  }
  L.w = 1.6 / (top * 1.1)
}

function factor(L: Level) {
  const N = L.nn * 3, A = new Float64Array(N * N)
  for (let e = 0; e < L.ne; e++) for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
    const r = L.conn[e * 8 + ((i / 3) | 0)] * 3 + (i % 3), c = L.conn[e * 8 + ((j / 3) | 0)] * 3 + (j % 3)
    if (L.free[r] && L.free[c]) A[r * N + c] += L.own ? L.own[e * 576 + i * 24 + j] : K[i * 24 + j] * L.k[e]
  }
  let top = 0
  for (let i = 0; i < N; i++) top = Math.max(top, A[i * N + i])
  for (let i = 0; i < N; i++) A[i * N + i] = L.free[i] ? A[i * N + i] * (1 + 1e-9) + top * 1e-10 : 1
  for (let j = 0; j < N; j++) {
    let d = A[j * N + j]
    for (let k = 0; k < j; k++) d -= A[j * N + k] ** 2
    d = Math.sqrt(Math.max(d, top * 1e-12))
    A[j * N + j] = d
    for (let i = j + 1; i < N; i++) {
      let s = A[i * N + j]
      for (let k = 0; k < j; k++) s -= A[i * N + k] * A[j * N + k]
      A[i * N + j] = s / d
    }
  }
  L.chol = A
}

function cycle(Ls: Level[], l: number) {
  const L = Ls[l], N = L.x.length, { x, b, r, inv } = L
  if (L.chol) {
    const A = L.chol
    for (let i = 0; i < N; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= A[i * N + k] * x[k]; x[i] = s / A[i * N + i] }
    for (let i = N - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k < N; k++) s -= A[k * N + i] * x[k]; x[i] = s / A[i * N + i] }
    return
  }
  const w = L.w
  for (let i = 0; i < N; i++) x[i] = w * inv[i] * b[i]
  apply(L, x, r)
  for (let i = 0; i < N; i++) x[i] += w * inv[i] * (b[i] - r[i])
  const C = Ls[l + 1]
  if (C) {
    apply(L, x, r)
    const { idx, w: iw } = L.up!
    C.b.fill(0)
    for (let n = 0; n < L.nn; n++) for (let q = n * 8; q < n * 8 + 8; q++) {
      if (idx[q] < 0) break
      const c = idx[q] * 3, f = iw[q], d = n * 3
      for (let a = 0; a < 3; a++) C.b[c + a] += f * (b[d + a] - r[d + a])
    }
    for (let i = 0; i < C.b.length; i++) if (!C.free[i]) C.b[i] = 0
    cycle(Ls, l + 1)
    for (let n = 0; n < L.nn; n++) for (let q = n * 8; q < n * 8 + 8; q++) {
      if (idx[q] < 0) break
      const c = idx[q] * 3, f = iw[q], d = n * 3
      for (let a = 0; a < 3; a++) if (L.free[d + a]) x[d + a] += f * C.x[c + a]
    }
  }
  for (let s = 0; s < 2; s++) {
    apply(L, x, r)
    for (let i = 0; i < N; i++) x[i] += w * inv[i] * (b[i] - r[i])
  }
}

/** Keep only the solid that is connected to the held cubes. */
export function connected(g: Grid, seeds: Iterable<number>): Uint8Array {
  const keep = new Uint8Array(g.fill.length), stack: number[] = []
  for (const s of seeds) if (g.fill[s] > 0 && !keep[s]) { keep[s] = 1; stack.push(s) }
  const plane = g.nx * g.ny
  while (stack.length) {
    const c = stack.pop()!, i = c % g.nx, j = Math.floor(c / g.nx) % g.ny, k = Math.floor(c / plane)
    const go = (ok: boolean, d: number) => { if (ok && !keep[d] && g.fill[d] > 0) { keep[d] = 1; stack.push(d) } }
    go(i > 0, c - 1); go(i < g.nx - 1, c + 1); go(j > 0, c - g.nx); go(j < g.ny - 1, c + g.nx); go(k > 0, c - plane); go(k < g.nz - 1, c + plane)
  }
  return keep
}

/**
 * held: grid corners that cannot move. push: corner -> share of the force.
 * force in newtons, E in MPa, lengths in mm, so stress is in MPa.
 */
export function solve(g: Grid, held: Set<number>, push: Map<number, number>, force: number[], E: number, onStep?: (i: number, residual: number) => void): Solution {
  return solver(g, held, E)(push, force, onStep)
}

/** Set the part up once, then answer any number of loads. */
export function solver(g: Grid, held: Set<number>, E: number, known?: number[]) {
  const stiff = g.stiff ?? g.fill, Ls = [makeLevel(g.nx, g.ny, g.nz, stiff, E * g.h)]
  const top = Ls[0]
  let any = 0
  for (const c of held) { const n = top.nodeAt[c]; if (n >= 0) { any++; top.free[n * 3] = top.free[n * 3 + 1] = top.free[n * 3 + 2] = 0 } }
  if (any < 3) throw new Error('Nothing is holding the part.')
  let fill = stiff, scale = E * g.h
  while (Ls[Ls.length - 1].nn > 190 && Ls.length < 8) {
    const F = Ls[Ls.length - 1], nx = Math.ceil(F.nx / 2), ny = Math.ceil(F.ny / 2), nz = Math.ceil(F.nz / 2)
    if (nx === F.nx && ny === F.ny && nz === F.nz) break
    const cf = new Float32Array(nx * ny * nz)
    for (let c = 0; c < fill.length; c++) if (fill[c] > 0) {
      const i = c % F.nx, j = Math.floor(c / F.nx) % F.ny, k = Math.floor(c / (F.nx * F.ny))
      cf[(i >> 1) + nx * ((j >> 1) + ny * (k >> 1))] += fill[c] / 8
    }
    scale *= 2
    const C = makeLevel(nx, ny, nz, cf, scale)
    const idx = new Int32Array(F.nn * 8).fill(-1), w = new Float32Array(F.nn * 8)
    const NX = F.nx + 1, NY = F.ny + 1
    for (let n = 0; n < F.nn; n++) {
      const p = F.nodePos[n], i = p % NX, j = Math.floor(p / NX) % NY, k = Math.floor(p / (NX * NY))
      const X = i & 1 ? [i >> 1, (i >> 1) + 1] : [i >> 1], Y = j & 1 ? [j >> 1, (j >> 1) + 1] : [j >> 1], Z = k & 1 ? [k >> 1, (k >> 1) + 1] : [k >> 1]
      const f = 1 / (X.length * Y.length * Z.length)
      let q = n * 8
      for (const z of Z) for (const y of Y) for (const x of X) {
        const c = C.nodeAt[x + (nx + 1) * (y + (ny + 1) * z)]
        if (c >= 0) { idx[q] = c; w[q++] = f }
      }
    }
    F.up = { idx, w }
    coarsen(F, C)
    Ls.push(C)
    fill = cf
  }
  for (const L of Ls) finish(L)
  const last = Ls[Ls.length - 1]
  // A small change to the part barely moves the smoothing strength, so a known one is reused with a little margin.
  Ls.forEach((L, i) => { if (L === last && last.nn <= 700) return; if (known && known.length === Ls.length) L.w = known[i] * 0.97; else tune(L) })
  if (last.nn <= 700) factor(last)

  const N = top.nn * 3
  const ask = (push: Map<number, number>, force: number[], onStep?: (i: number, residual: number) => void, close = 1e-5, from?: Float64Array): Solution => {
  const f = new Float64Array(N)
  let sum = 0
  for (const [c, w] of push) if (top.nodeAt[c] >= 0) sum += w
  if (!sum) throw new Error('The force is not touching the part.')
  for (const [c, w] of push) { const n = top.nodeAt[c]; if (n >= 0) for (let a = 0; a < 3; a++) if (top.free[n * 3 + a]) f[n * 3 + a] += force[a] * w / sum }
  const { u, it, res } = move(f, onStep, close, from)
  const stress = new Float32Array(top.nn * 6), weight = new Float32Array(top.nn)
  let e = 0
  for (let c = 0; c < g.fill.length; c++) {
    if (!(stiff[c] > 0)) continue
    const w = stiff[c]
    for (let n = 0; n < 8; n++) { const d = top.conn[e * 8 + n] * 3; ue[n * 3] = u[d]; ue[n * 3 + 1] = u[d + 1]; ue[n * 3 + 2] = u[d + 2] }
    for (let n = 0; n < 8; n++) {
      const d = top.conn[e * 8 + n], M = S[n]
      weight[d] += w
      for (let a = 0; a < 6; a++) { let s = 0; for (let j = 0; j < 24; j++) s += M[a * 24 + j] * ue[j]; stress[d * 6 + a] += s * w * E / g.h }
    }
    e++
  }
  for (let n = 0; n < top.nn; n++) for (let a = 0; a < 6; a++) stress[n * 6 + a] /= weight[n]
  return { nodeAt: top.nodeAt, nn: top.nn, u, f, stress, iterations: it, residual: res }
  }
  /** How every corner moves under any set of forces. */
  const move = (f: Float64Array, onStep?: (i: number, residual: number) => void, close = 1e-5, from?: Float64Array) => {
  const u = from?.slice() ?? new Float64Array(N), r = f.slice(), p = new Float64Array(N), Ap = new Float64Array(N)
  const dot = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < N; i++) s += a[i] * b[i]; return s }
  const f0 = Math.sqrt(dot(f, f)) || 1
  let rz = 0, it = 0, res = 1
  // Starting from the answer to nearly the same question saves most of the steps.
  if (from) { apply(top, u, Ap); for (let i = 0; i < N; i++) r[i] = top.free[i] ? r[i] - Ap[i] : 0 }
  for (; it < 400; it++) {
    top.b.set(r)
    cycle(Ls, 0)
    const z = top.x, rz2 = dot(r, z), beta = it ? rz2 / rz : 0
    rz = rz2
    for (let i = 0; i < N; i++) p[i] = z[i] + beta * p[i]
    apply(top, p, Ap)
    const al = rz / dot(p, Ap)
    for (let i = 0; i < N; i++) { u[i] += al * p[i]; r[i] -= al * Ap[i] }
    res = Math.sqrt(dot(r, r)) / f0
    onStep?.(it + 1, res)
    if (res < close) { it++; break }
  }
  if (!Number.isFinite(res) || res > Math.max(1e-2, close)) throw new Error('The simulation did not settle. The model may have parts that barely touch.')

  return { u, it, res }
  }
  /**
   * The way back: pull holds, for every corner, how much some number changes with each of its six stresses.
   * The answer says how much a push at any place would change that number. One solve, for every place at once.
   */
  const back = (pull: Float32Array, close = 1e-3, from?: Float64Array): { u: Float64Array; f: Float64Array } => {
    const f = new Float64Array(N), weight = new Float32Array(top.nn); let e = 0
    for (let c = 0; c < g.fill.length; c++) if (stiff[c] > 0) { for (let n = 0; n < 8; n++) weight[top.conn[e * 8 + n]] += stiff[c]; e++ }
    e = 0
    for (let c = 0; c < g.fill.length; c++) {
      if (!(stiff[c] > 0)) continue
      for (let n = 0; n < 8; n++) { const d = top.conn[e * 8 + n], M = S[n], k = stiff[c] * E / g.h / weight[d]; for (let a = 0; a < 6; a++) { const v = pull[d * 6 + a] * k; if (v) for (let j = 0; j < 24; j++) f[top.conn[e * 8 + ((j / 3) | 0)] * 3 + j % 3] += M[a * 24 + j] * v } }
      e++
    }
    for (let i = 0; i < N; i++) if (!top.free[i]) f[i] = 0
    return { u: move(f, undefined, close, from).u, f }
  }
  /** How every corner moves when small forces pull at places on the surface, each shared by the corners around it. */
  const drag = (pushes: { at: number[]; force: number[] }[], close = 1e-3): { u: Float64Array; f: Float64Array } => {
    const f = new Float64Array(N), NX = g.nx + 1, NY = g.ny + 1, o = [g.ox, g.oy, g.oz], most = [g.nx, g.ny, g.nz]
    for (const { at, force } of pushes) {
      const p = at.map((v, a) => Math.min(Math.max((v - o[a]) / g.h, 0), most[a])), i = p.map((v, a) => Math.min(Math.floor(v), most[a] - 1)), near: [number, number][] = []; let sum = 0
      for (let n = 0; n < 8; n++) { const s = [n & 1, (n >> 1) & 1, n >> 2], w = s.reduce((t, v, a) => t * (v ? p[a] - i[a] : 1 - p[a] + i[a]), 1), d = top.nodeAt[i[0] + s[0] + NX * (i[1] + s[1] + NY * (i[2] + s[2]))]; if (d >= 0 && w > 0) { near.push([d, w]); sum += w } }
      for (const [d, w] of near) for (let a = 0; a < 3; a++) if (top.free[d * 3 + a]) f[d * 3 + a] += force[a] * w / sum
    }
    return { u: move(f, undefined, close).u, f }
  }
  return Object.assign(ask, { strengths: Ls.map(L => L.w), back, drag, nodeAt: top.nodeAt, nn: top.nn })
}

/** Blend a per-node field at a point. Missing corners are skipped. */
export function sample(g: Grid, s: Solution, field: ArrayLike<number>, dim: number, x: number, y: number, z: number, out: number[]) {
  const fx = Math.min(Math.max((x - g.ox) / g.h, 0), g.nx), fy = Math.min(Math.max((y - g.oy) / g.h, 0), g.ny), fz = Math.min(Math.max((z - g.oz) / g.h, 0), g.nz)
  const i = Math.min(Math.floor(fx), g.nx - 1), j = Math.min(Math.floor(fy), g.ny - 1), k = Math.min(Math.floor(fz), g.nz - 1)
  const a = fx - i, b = fy - j, c = fz - k
  let sum = 0
  for (let d = 0; d < dim; d++) out[d] = 0
  for (let n = 0; n < 8; n++) {
    const q = CORNER[n], node = s.nodeAt[i + q[0] + (g.nx + 1) * (j + q[1] + (g.ny + 1) * (k + q[2]))]
    if (node < 0) continue
    const w = (q[0] ? a : 1 - a) * (q[1] ? b : 1 - b) * (q[2] ? c : 1 - c) + 1e-6
    sum += w
    for (let d = 0; d < dim; d++) out[d] += w * field[node * dim + d]
  }
  if (sum) for (let d = 0; d < dim; d++) out[d] /= sum
  return sum > 0
}

export function trimmed(g: Grid, keep: Uint8Array): Grid {
  const fill = g.fill.slice()
  for (let c = 0; c < fill.length; c++) if (!keep[c]) fill[c] = 0
  return { ...g, fill, stiff: undefined }
}
export { cell, apply as multiply, makeLevel }
