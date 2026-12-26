import type { Manifold } from 'manifold-3d'
import { opener } from './cut'
import { subdivide } from './mesh'
import { edges, smooth } from './smooth'
import { distance2 } from './distance'
import { bounds, voxelize, type Grid } from './voxel'

type V3 = number[]
/** What is needed to break a part. held, pushed: x y z per point. known: every point the stress plot has a color for. fresh: known points from here on are new plastic. */
export interface SnapJob { part: Float32Array; at: V3; stress: number[]; layers?: number; thick: number; held: Float32Array; pushed: Float32Array; known: Float32Array; fresh: number; edge: number }
/** from, share: for each corner, the three known points around it and how much of each one's color it takes. kind: 0 plain, 1 torn surface, 2 new plastic. lines: pairs of corners to draw as outlines. */
export interface Piece { p: Float32Array; normals: Float32Array; from: Int32Array; share: Float32Array; kind: Uint8Array; lines: Int32Array }
export interface Snap { stay: Piece; fall: Piece; at: V3; n: V3; /** weight, middle and how hard the loose piece is to spin, from its own shape */ body: { volume: number; middle: V3; inertia: number[]; /** the outermost points, the only ones that can touch the plate */ feet: number[][]; /** what each half needs to feel the other one */ loose: Solid; stay: Solid } }
/** How far every place around a body is from its surface, less than zero inside, and points spread over that surface. */
export interface Solid { n: number[]; o: V3; h: number; d: Float32Array; points: Float32Array }

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: V3, b: V3) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V3) => { const l = Math.hypot(...a) || 1; return a.map(x => x / l) }

/** The direction the plastic is pulled or squeezed hardest. A brittle part breaks across it. s: xx yy zz xy yz zx. */
export function hardest(s: ArrayLike<number>): V3 {
  const a = [[s[0], s[3], s[5]], [s[3], s[1], s[4]], [s[5], s[4], s[2]]], v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  for (let turn = 0; turn < 24; turn++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(a[p][q]) < 1e-12) continue
    const t = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), c = Math.cos(t), d = Math.sin(t)
    for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - d * y; a[k][q] = d * x + c * y }
    for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - d * y; a[q][k] = d * x + c * y }
    for (let k = 0; k < 3; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - d * y; v[k][q] = d * x + c * y }
  }
  const i = [0, 1, 2].reduce((m, k) => Math.abs(a[k][k]) > Math.abs(a[m][m]) ? k : m, 0)
  return unit([v[0][i], v[1][i], v[2][i]])
}

/** Volume, middle and inertia of a closed surface, counted in thin pyramids from the origin. Density 1. */
export function mass(p: Float32Array) {
  let volume = 0; const m = [0, 0, 0], s = [0, 0, 0, 0, 0, 0]
  for (let i = 0; i < p.length; i += 9) {
    const a = [p[i], p[i + 1], p[i + 2]], b = [p[i + 3], p[i + 4], p[i + 5]], c = [p[i + 6], p[i + 7], p[i + 8]], d = dot(a, cross(b, c)) / 6, sum = [0, 1, 2].map(k => a[k] + b[k] + c[k])
    volume += d; for (let k = 0; k < 3; k++) m[k] += d * sum[k] / 4
    ;[[0, 0], [1, 1], [2, 2], [0, 1], [1, 2], [2, 0]].forEach(([x, y], k) => { s[k] += d / 20 * (a[x] * a[y] + b[x] * b[y] + c[x] * c[y] + sum[x] * sum[y]) })
  }
  const middle = m.map(x => x / volume), [xx, yy, zz, xy, yz, zx] = s.map((v, k) => { const [x, y] = [[0, 0], [1, 1], [2, 2], [0, 1], [1, 2], [2, 0]][k]; return v - volume * middle[x] * middle[y] })
  return { volume, middle, inertia: [yy + zz, -xy, -zx, -xy, xx + zz, -yz, -zx, -yz, xx + yy] }
}

/** The farthest point in each of 120 directions. */
export function feet(p: Float32Array): number[][] {
  const seen = new Set<number>()
  for (let i = 0; i < 120; i++) { const z = 1 - (i + 0.5) / 60, a = i * 2.39996, r = Math.sqrt(1 - z * z), x = Math.cos(a) * r, y = Math.sin(a) * r; let best = -Infinity, who = 0; for (let k = 0; k < p.length; k += 3) { const d = p[k] * x + p[k + 1] * y + p[k + 2] * z; if (d > best) { best = d; who = k } } seen.add(who) }
  return [...seen].map(k => [p[k], p[k + 1], p[k + 2]])
}

/** The distance from a body all around it, and points on it. cells: how many go along its longest side. */
export function solidOf(p: Float32Array, cells = 104): Solid {
  const { min, max } = bounds(p), size = max.map((v, a) => v - min[a]), h = Math.max(...size) / cells, pad = 5, [nx, ny, nz] = size.map(s => Math.ceil(s / h) + pad * 2), o = min.map(v => v - pad * h)
  const { fill } = voxelize(p, 0, 0, { nx, ny, nz, h, ox: o[0], oy: o[1], oz: o[2], fill: new Float32Array(0) } as Grid), out = distance2(nx, ny, nz, c => fill[c] > 0.5), inside = distance2(nx, ny, nz, c => fill[c] <= 0.5), d = new Float32Array(fill.length)
  // Where a cube is partly full, how full it is tells where the surface runs.
  for (let c = 0; c < d.length; c++) d[c] = h * (fill[c] > 0.02 && fill[c] < 0.98 ? 0.5 - fill[c] : fill[c] > 0.5 ? 0.5 - Math.sqrt(inside[c]) : Math.sqrt(out[c]) - 0.5)
  const box = Math.max(...size) / 34, seen = new Set<string>(), points: number[] = []
  for (let i = 0; i < p.length; i += 3) { const k = `${Math.floor(p[i] / box)},${Math.floor(p[i + 1] / box)},${Math.floor(p[i + 2] / box)}`; if (!seen.has(k)) { seen.add(k); points.push(p[i], p[i + 1], p[i + 2]) } }
  return { n: [nx, ny, nz], o, h, d, points: Float32Array.from(points) }
}

/** Smooth random hills between -1 and 1, the same every time. */
function hills(x: number, y: number) {
  const r = (i: number, j: number) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1 }, i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), w = g * g * (3 - 2 * g)
  return (r(i, j) * (1 - u) + r(i + 1, j) * u) * (1 - w) + (r(i, j + 1) * (1 - u) + r(i + 1, j + 1) * u) * w
}

/** Break the part at its weak spot. The crack is a real cut through the solid, so both halves are closed bodies with a torn surface. */
export async function breaker(wasm?: string): Promise<(job: SnapJob) => Snap | null> {
  const { m, solid, list, keep, clean } = await opener(wasm)
  return job => clean(() => {
    const whole = solid(job.part), { min, max } = bounds(job.part), size = Math.hypot(...max.map((v, a) => v - min[a])), main = job.layers === undefined ? hardest(job.stress) : [0, 1, 2].map(a => +(a === job.layers))
    /** How much of a set of points lies on a body. */
    const share = (body: Float32Array, at: Float32Array) => { let on = 0; const n = at.length / 3, step = Math.max(1, Math.floor(n / 60)); let all = 0; for (let i = 0; i < n; i += step) { all++; if (touches(body, at[i * 3], at[i * 3 + 1], at[i * 3 + 2], size * 0.004)) on++ } return all ? on / all : 0 }
    /** Everything on one side of a cut that the load pulls away. */
    const loose = (tool: (s: Manifold) => [Manifold, Manifold]) => {
      let best: { s: Manifold; p: Float32Array; held: number; pushed: number } | null = null
      for (const side of tool(whole)) { keep(side); for (const s of side.decompose()) { keep(s); if (s.volume() < whole.volume() * 0.002) continue; const p = list(s), pushed = share(p, job.pushed); if (pushed > (best?.pushed ?? 0.5)) best = { s, p, held: share(p, job.held), pushed } } }
      return best && best.held < 0.35 ? best : null
    }
    // Straight cuts first: across the hardest pull, and tilted a little. The crack takes the shortest way through that frees the load.
    const other = unit(cross(main, Math.abs(main[2]) < 0.8 ? [0, 0, 1] : [1, 0, 0])), third = cross(main, other), tries: { n: V3; cost: number }[] = [{ n: main, cost: 1 }]
    for (const [w, a] of [[other, 0.3], [other, -0.3], [third, 0.3], [third, -0.3], [other, 0.65], [other, -0.65], [third, 0.65], [third, -0.65]] as const) tries.push({ n: unit(main.map((x, k) => x * Math.cos(a) + w[k] * Math.sin(a))), cost: 1 + Math.abs(a) * 0.9 })
    for (const n of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) tries.push({ n, cost: 2.4 })
    // A hair inside the surface, so the cut never runs along a face.
    let win: { n: V3; area: number; box: number[] } | null = null
    for (const { n, cost } of tries) {
      const off = dot(n, job.at) + size * 1e-4, got = loose(s => s.splitByPlane(n as never, off)); if (!got) continue
      const [u, w] = frame(n), box = [Infinity, -Infinity, Infinity, -Infinity]; let area = 0; const p = got.p
      for (let i = 0; i < p.length; i += 9) {
        if (![0, 3, 6].every(k => Math.abs(p[i + k] * n[0] + p[i + k + 1] * n[1] + p[i + k + 2] * n[2] - off) < size * 1e-4)) continue
        const a = [p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2]], b = [p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]]; area += Math.hypot(...cross(a, b)) / 2
        for (const k of [0, 3, 6]) { const d = [0, 1, 2].map(a => p[i + k + a] - job.at[a]), x = dot(d, u), y = dot(d, w); box[0] = Math.min(box[0], x); box[1] = Math.max(box[1], x); box[2] = Math.min(box[2], y); box[3] = Math.max(box[3], y) }
      }
      if (area > 0 && (!win || area * cost < win.area)) win = { n, area: area * cost, box }
    }
    if (!win) return null
    // Then the same cut again with a torn surface instead of a flat one.
    const { n, box } = win, [u, w] = frame(n), rough = Math.min(job.thick * 0.16, size * 0.016), N = 84, far = size * 2.2, cell = Math.max(job.thick * 0.42, size * 0.012)
    const line = (lo: number, hi: number) => { const g = (hi - lo) * 0.12 + rough * 2; return [-far, ...Array.from({ length: N }, (_, i) => lo - g + (hi - lo + g * 2) * i / (N - 1)), far] }, xs = line(box[0], box[1]), ys = line(box[2], box[3]), C = xs.length
    const verts = new Float32Array(C * C * 6), tris: number[] = [], put = (i: number, x: number, y: number, z: number) => { for (let a = 0; a < 3; a++) verts[i * 3 + a] = job.at[a] + u[a] * x + w[a] * y + n[a] * z }
    for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) {
      const x = xs[i], y = ys[j], edge = i === 0 || j === 0 || i === C - 1 || j === C - 1, z = edge ? 0 : rough * (hills(x / cell, y / cell) * 0.9 + hills(x / cell * 2.7 + 9, y / cell * 2.7) * 0.34 + hills(x / cell * 7 + 3, y / cell * 7 + 5) * 0.1)
      put(i + j * C, x, y, z); put(C * C + i + j * C, x, y, far)
      if (i && j) { const a = i - 1 + (j - 1) * C, b = a + 1, c = a + C, d = c + 1, t = C * C; tris.push(a, c, b, b, c, d, a + t, b + t, c + t, b + t, d + t, c + t) }
    }
    for (let i = 1; i < C; i++) { const t = C * C, side = (a: number, b: number) => tris.push(a, b, b + t, a, b + t, a + t), e = C - 1; side(i - 1, i); side(i * C, (i - 1) * C); side(i + e * C, i - 1 + e * C); side((i - 1) * C + e, i * C + e) }
    const tool = keep(new m.Manifold(new m.Mesh({ numProp: 3, vertProperties: verts, triVerts: Uint32Array.from(tris) }))), got = loose(s => s.split(tool)); if (!got) return null
    const rest = keep(whole.subtract(got.s)), index = finder(job.known, size)
    const piece = (raw: Float32Array): Piece => {
      const p = subdivide(raw, job.edge * 1.3, 60000).positions, normals = smooth(p), from = new Int32Array(p.length), share = new Float32Array(p.length), kind = new Uint8Array(p.length / 3)
      for (let t = 0; t < p.length; t += 9) {
        // Torn where all three corners lie close to the crack and the face looks across it.
        const torn = [0, 3, 6].every(k => { const d = [0, 1, 2].map(a => p[t + k + a] - job.at[a]), z = dot(d, n), x = dot(d, u), y = dot(d, w); return Math.abs(z) < rough * 1.75 && x > box[0] - rough * 2 && x < box[1] + rough * 2 && y > box[2] - rough * 2 && y < box[3] + rough * 2 }) && Math.abs(dot(unit(cross([p[t + 3] - p[t], p[t + 4] - p[t + 1], p[t + 5] - p[t + 2]], [p[t + 6] - p[t], p[t + 7] - p[t + 1], p[t + 8] - p[t + 2]])), n)) > 0.35
        for (const k of [0, 1, 2]) { const i = t / 3 + k; const near = index(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], from, share, i * 3); kind[i] = torn ? 1 : near >= job.fresh ? 2 : 0 }
      }
      return { p, normals, from, share, kind, lines: Int32Array.from(edges(p, 28)) }
    }
    const stay = piece(list(rest)), fall = piece(got.p)
    return { stay, fall, at: job.at, n, body: { ...mass(got.p), feet: feet(got.p), loose: solidOf(fall.p), stay: solidOf(stay.p) } }
  })
}
const frame = (n: V3) => { const u = unit(cross(n, Math.abs(n[2]) < 0.8 ? [0, 0, 1] : [1, 0, 0])); return [u, cross(n, u)] }

/** Is this point on the surface? */
function touches(p: Float32Array, x: number, y: number, z: number, tol: number) {
  for (let i = 0; i < p.length; i += 9) {
    if (Math.min(p[i], p[i + 3], p[i + 6]) > x + tol || Math.max(p[i], p[i + 3], p[i + 6]) < x - tol || Math.min(p[i + 1], p[i + 4], p[i + 7]) > y + tol || Math.max(p[i + 1], p[i + 4], p[i + 7]) < y - tol || Math.min(p[i + 2], p[i + 5], p[i + 8]) > z + tol || Math.max(p[i + 2], p[i + 5], p[i + 8]) < z - tol) continue
    const a = [p[i], p[i + 1], p[i + 2]], b = [p[i + 3] - a[0], p[i + 4] - a[1], p[i + 5] - a[2]], c = [p[i + 6] - a[0], p[i + 7] - a[1], p[i + 8] - a[2]], n = cross(b, c), l = Math.hypot(...n); if (!l) continue
    const d = [x - a[0], y - a[1], z - a[2]]; if (Math.abs(dot(d, n)) > tol * l) continue
    const s = dot(cross(d, c), n) / l / l, t = dot(cross(b, d), n) / l / l; if (s > -0.02 && t > -0.02 && s + t < 1.02) return true
  }
  return false
}

/** Nearest known point, looked up in boxes. Triangles share corners, so each place is searched once. It writes down the triangle there and the place on it, and returns the point. */
function finder(q: Float32Array, size: number) {
  const { min, max } = bounds(q), s = size / 72, N = [0, 1, 2].map(a => Math.floor((max[a] - min[a]) / s) + 1), first = new Int32Array(N[0] * N[1] * N[2]).fill(-1), next = new Int32Array(q.length / 3), known = new Map<number, number>(), spot = (x: number, y: number, z: number) => Math.round((x - min[0]) * 200) * 67108864 * 16 + Math.round((y - min[1]) * 200) * 32768 + Math.round((z - min[2]) * 200), seen = new Map<number, number>(), corner = new Int32Array(q.length / 3).fill(-1), more = new Int32Array(q.length / 3).fill(-1)
  const at = (v: number, a: number) => Math.max(0, Math.min(N[a] - 1, Math.floor((v - min[a]) / s)))
  for (let i = 0; i < q.length / 3; i++) { const h = spot(q[i * 3], q[i * 3 + 1], q[i * 3 + 2]); const own = seen.get(h) ?? i; more[i] = corner[own]; corner[own] = i; if (own !== i) continue; seen.set(h, i); known.set(h, i); const k = at(q[i * 3], 0) + N[0] * (at(q[i * 3 + 1], 1) + N[1] * at(q[i * 3 + 2], 2)); next[i] = first[k]; first[k] = i }
  const nearest = (x: number, y: number, z: number) => {
    const h = spot(x, y, z), old = known.get(h); if (old !== undefined) return old
    let best = Infinity, who = 0; const a = at(x, 0), b = at(y, 1), c = at(z, 2)
    for (let r = 0; r < Math.max(...N); r++) {
      for (let k = Math.max(0, c - r); k <= Math.min(N[2] - 1, c + r); k++) for (let j = Math.max(0, b - r); j <= Math.min(N[1] - 1, b + r); j++) {
        const rim = Math.abs(k - c) === r || Math.abs(j - b) === r
        for (let i = Math.max(0, a - r); i <= Math.min(N[0] - 1, a + r); i++) {
          if (!rim && Math.abs(i - a) !== r) { i = Math.max(i, a + r - 1); continue }
          for (let o = first[i + N[0] * (j + N[1] * k)]; o >= 0; o = next[o]) { const d = (q[o * 3] - x) ** 2 + (q[o * 3 + 1] - y) ** 2 + (q[o * 3 + 2] - z) ** 2; if (d < best) { best = d; who = o } }
        }
      }
      if (best <= (r * s) ** 2) break
    }
    known.set(h, who); return who
  }
  return (x: number, y: number, z: number, from: Int32Array, share: Float32Array, o: number) => {
    const who = nearest(x, y, z); let best = (q[who * 3] - x) ** 2 + (q[who * 3 + 1] - y) ** 2 + (q[who * 3 + 2] - z) ** 2; from[o] = from[o + 1] = from[o + 2] = who; share[o] = 1; if (best < 1e-10) return who
    // Of the triangles that meet at that point, the one that comes closest.
    for (let c = corner[who]; c >= 0; c = more[c]) {
      const t = c - c % 3, a = t * 3, ux = q[a + 3] - q[a], uy = q[a + 4] - q[a + 1], uz = q[a + 5] - q[a + 2], vx = q[a + 6] - q[a], vy = q[a + 7] - q[a + 1], vz = q[a + 8] - q[a + 2], px = x - q[a], py = y - q[a + 1], pz = z - q[a + 2]
      const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, pu = px * ux + py * uy + pz * uz, pv = px * vx + py * vy + pz * vz, det = uu * vv - uv * uv; if (det < 1e-12) continue
      const try_ = (s: number, r: number) => { const d = (px - s * ux - r * vx) ** 2 + (py - s * uy - r * vy) ** 2 + (pz - s * uz - r * vz) ** 2; if (d < best) { best = d; for (let k = 0; k < 3; k++) from[o + k] = t + k; share[o] = 1 - s - r; share[o + 1] = s; share[o + 2] = r } }, clip = (v: number) => Math.min(1, Math.max(0, v))
      const s = (vv * pu - uv * pv) / det, r = (uu * pv - uv * pu) / det; if (s >= 0 && r >= 0 && s + r <= 1) { try_(s, r); continue }
      const e = clip((pv - pu + uu - uv) / (uu - 2 * uv + vv)); try_(clip(pu / uu), 0); try_(0, clip(pv / vv)); try_(1 - e, e)
    }
    return who
  }
}
