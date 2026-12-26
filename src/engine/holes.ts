import { face, topology } from './mesh'

type V3 = number[]
/** A round hole: a line through its middle, its widest radius, and where it starts and ends along the line. */
export interface Hole { at: V3; dir: V3; r: number; lo: number; hi: number; /** an open clip, or the way into it */ clip?: boolean }

/** Finds screw and pin holes, countersinks included, so nothing is built over them. */
export function holes(p: Float32Array): Hole[] {
  const m = topology(p), seen = new Uint8Array(m.count), out: Hole[] = [], N = (t: number) => [m.normal[t * 3], m.normal[t * 3 + 1], m.normal[t * 3 + 2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  for (let s = 0; s < m.count; s++) {
    if (seen[s] || m.area[s] < 1e-7) continue
    const tris = face(m, s).filter(t => m.area[t] > 1e-7); seen[s] = 1; for (const t of tris) seen[t] = 1
    if (tris.length < 10) continue
    // On a round wall every surface direction makes the same angle with the axis.
    const a = N(s); let b = a, c = a, far = 0
    for (const t of tris) { const d = 1 - dot(N(t), a); if (d > far) { far = d; b = N(t) } }
    const ab = b.map((v, i) => v - a[i]); far = 0; let dir = [0, 0, 0]
    for (const t of tris) { const n = N(t), e = n.map((v, i) => v - a[i]), x = [ab[1] * e[2] - ab[2] * e[1], ab[2] * e[0] - ab[0] * e[2], ab[0] * e[1] - ab[1] * e[0]], l = Math.hypot(...x); if (l > far) { far = l; c = n; dir = x.map(v => v / l) } }
    if (far < 0.3 || c === a) continue
    const k = dot(a, dir); if (tris.some(t => Math.abs(dot(N(t), dir) - k) > 0.06)) continue
    let area = 0; const sum = [0, 0, 0], mid = [0, 0, 0]
    for (const t of tris) { area += m.area[t]; const n = N(t); for (let i = 0; i < 3; i++) { sum[i] += (n[i] - dir[i] * k) * m.area[t]; mid[i] += (p[t * 9 + i] + p[t * 9 + 3 + i] + p[t * 9 + 6 + i]) / 3 * m.area[t] } }
    if (Math.hypot(...sum) > area * 0.15) { out.push(...clip(p, tris, m.area, N, dir, k)); continue }
    const at = mid.map(v => v / area)
    // Slots and windows close on themselves too, but only a round wall points straight at its middle line everywhere.
    let round = 0; for (const t of tris) { const d = at.map((v, i) => v - (p[t * 9 + i] + p[t * 9 + 3 + i] + p[t * 9 + 6 + i]) / 3), z = dot(d, dir), e = d.map((v, i) => v - dir[i] * z), n = N(t).map((v, i) => v - dir[i] * k); round += m.area[t] * Math.abs(dot(e, n)) / (Math.hypot(...e) * Math.hypot(...n) || 1) }
    if (round < area * 0.95) continue
    let inward = 0, r = 0, lo = Infinity, hi = -Infinity
    for (const t of tris) { inward += m.area[t] * dot(N(t), at.map((v, i) => v - (p[t * 9 + i] + p[t * 9 + 3 + i] + p[t * 9 + 6 + i]) / 3)); for (let q = 0; q < 9; q += 3) { const d = [0, 1, 2].map(i => p[t * 9 + q + i] - at[i]), z = dot(d, dir); lo = Math.min(lo, z); hi = Math.max(hi, z); r = Math.max(r, Math.sqrt(Math.max(0, dot(d, d) - z * z))) } }
    if (inward > 0) out.push({ at, dir, r, lo, hi })
  }
  return out
}
/** A round wall that is open on one side but wraps more than about 200 degrees holds a cable or a pin. Its inside and its mouth have to stay free. */
function clip(p: Float32Array, tris: number[], size: ArrayLike<number>, N: (t: number) => V3, dir: V3, k: number): Hole[] {
  const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], flat = (v: V3) => { const z = dot(v, dir); return v.map((x, i) => x - dir[i] * z) }
  const wall = tris.map(t => ({ q: flat([0, 1, 2].map(i => (p[t * 9 + i] + p[t * 9 + 3 + i] + p[t * 9 + 6 + i]) / 3)), n: N(t).map((v, i) => v - dir[i] * k), w: size[t] })), all = wall.reduce((s, q) => s + q.w, 0)
  const mean = (f: (q: typeof wall[number]) => V3) => [0, 1, 2].map(i => wall.reduce((s, q) => s + f(q)[i] * q.w, 0) / all), mq = mean(q => q.q), mn = mean(q => q.n)
  // Every point of a round pocket reaches the middle line by going the same way R along its normal.
  let a = 0, b = 0; for (const { q, n, w } of wall) { const dn = n.map((v, i) => v - mn[i]); a += w * dot(dn, dn); b -= w * dot(q.map((v, i) => v - mq[i]), dn) }
  const R = b / (a || 1), c = mq.map((v, i) => v + mn[i] * R); if (!(R > 0.8)) return []
  if (wall.reduce((s, { q, n, w }) => s + w * Math.hypot(...q.map((v, i) => v + n[i] * R - c[i])), 0) / all > R * 0.06) return []
  const x = flat(Math.abs(dir[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]), l = Math.hypot(...x), u = x.map(v => v / l), v = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]], seen = new Set<number>()
  for (const t of tris) for (let q = 0; q < 9; q += 3) { const d = [0, 1, 2].map(i => p[t * 9 + q + i] - c[i]); seen.add(Math.floor((Math.atan2(dot(d, v), dot(d, u)) / Math.PI + 1) * 11.999)) }
  if (seen.size < 13) return []
  let lo = Infinity, hi = -Infinity; for (const t of tris) for (let q = 0; q < 9; q += 3) { const z = dot([p[t * 9 + q], p[t * 9 + q + 1], p[t * 9 + q + 2]], dir); lo = Math.min(lo, z); hi = Math.max(hi, z) }
  const mid = (lo + hi) / 2, at = c.map((q, i) => q + dir[i] * mid), half = (hi - lo) / 2, out = Math.hypot(...mn) || 1
  return [{ at, dir, r: R, lo: -half, hi: half, clip: true }, { at: at.map((q, i) => q + mn[i] / out * R * 1.7), dir, r: R * 0.7, lo: -half, hi: half, clip: true }]
}
/** Distance from a point to the middle line of a hole. */
export const offAxis = (h: Hole, q: V3) => { const d = [q[0] - h.at[0], q[1] - h.at[1], q[2] - h.at[2]], z = d[0] * h.dir[0] + d[1] * h.dir[1] + d[2] * h.dir[2]; return Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - z * z)) }
/** Does new plastic get in the way of a screw? The path runs from lo to hi along the middle line of the hole. Exact, triangle by triangle. */
export function blocks(added: Float32Array, h: Hole): boolean {
  const pick = Math.abs(h.dir[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], u = [h.dir[1] * pick[2] - h.dir[2] * pick[1], h.dir[2] * pick[0] - h.dir[0] * pick[2], h.dir[0] * pick[1] - h.dir[1] * pick[0]], l = Math.hypot(...u); for (let i = 0; i < 3; i++) u[i] /= l
  const v = [h.dir[1] * u[2] - h.dir[2] * u[1], h.dir[2] * u[0] - h.dir[0] * u[2], h.dir[0] * u[1] - h.dir[1] * u[0]], r = h.r - 0.1, x = [0, 0, 0], y = [0, 0, 0], z = [0, 0, 0]
  for (let t = 0; t < added.length; t += 9) {
    for (let k = 0; k < 3; k++) { const a = added[t + k * 3] - h.at[0], b = added[t + k * 3 + 1] - h.at[1], c = added[t + k * 3 + 2] - h.at[2]; x[k] = a * u[0] + b * u[1] + c * u[2]; y[k] = a * v[0] + b * v[1] + c * v[2]; z[k] = a * h.dir[0] + b * h.dir[1] + c * h.dir[2] }
    if (Math.max(...z) < h.lo || Math.min(...z) > h.hi || Math.min(...x) > r || Math.max(...x) < -r || Math.min(...y) > r || Math.max(...y) < -r) continue
    // Only the piece between lo and hi counts, so a long slanted side that leaves the path behind is fine.
    let cut = [0, 1, 2].map(k => [x[k], y[k], z[k]])
    for (const [end, way] of [[h.lo, 1], [h.hi, -1]]) cut = cut.flatMap((p, k) => { const q = cut[(k + 1) % cut.length], a = (p[2] - end) * way, b = (q[2] - end) * way, on = a >= 0 ? [p] : []; return (a >= 0) === (b >= 0) ? on : [...on, p.map((s, c) => s + (q[c] - s) * a / (a - b))] })
    if (cut.length < 3) continue
    let plus = 0, minus = 0, near = Infinity
    for (let k = 0; k < cut.length; k++) { const p = cut[k], o = cut[(k + 1) % cut.length], ex = o[0] - p[0], ey = o[1] - p[1], side = ex * -p[1] - ey * -p[0], q = Math.min(1, Math.max(0, (-p[0] * ex - p[1] * ey) / (ex * ex + ey * ey || 1))); if (side > 1e-9) plus++; else if (side < -1e-9) minus++; near = Math.min(near, Math.hypot(p[0] + ex * q, p[1] + ey * q)) }
    if (near < r || !plus || !minus) return true
  }
  return false
}
