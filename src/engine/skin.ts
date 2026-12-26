import { type Hole, offAxis } from './holes'
import { weld } from './mesh'
import { net } from './nets'

/** Which corners are joined by an edge, packed into two lists. Worked out once per surface. */
const joined = new WeakMap<Float32Array, { ids: Int32Array; start: Int32Array; near: Int32Array; first: Int32Array }>()
function edges(p: Float32Array) {
  const had = joined.get(p); if (had) return had
  const first = weld(p, 1e4), n = first.length, own: number[] = [], id = new Int32Array(n).fill(-1)
  for (let i = 0; i < n; i++) if (first[i] === i) { id[i] = own.length; own.push(i) }
  const start = new Int32Array(own.length + 1); for (let i = 0; i < n; i++) start[id[first[i]] + 1] += 2
  for (let i = 0; i < own.length; i++) start[i + 1] += start[i]
  const near = new Int32Array(start[own.length]), at = start.slice()
  for (let t = 0; t < n; t += 3) for (let e = 0; e < 3; e++) { const a = id[first[t + e]]; near[at[a]++] = id[first[t + (e + 1) % 3]]; near[at[a]++] = id[first[t + (e + 2) % 3]] }
  const out = { ids: Int32Array.from(own), start, near, first: first.map(f => id[f]) }; joined.set(p, out); return out
}
/** Average each corner with its neighbors, a few times over. */
export function smooth(p: Float32Array, v: Float32Array, times: number): Float32Array {
  const { ids, start, near, first } = edges(p), n = ids.length, out = new Float32Array(v.length); let w = new Float32Array(n), q = new Float32Array(n)
  for (let i = 0; i < n; i++) w[i] = v[ids[i]]
  for (let pass = 0; pass < times; pass++) { for (let i = 0; i < n; i++) { let s = 0; for (let e = start[i]; e < start[i + 1]; e++) s += w[near[e]]; q[i] = w[i] * 0.4 + 0.6 * s / (start[i + 1] - start[i]) } [w, q] = [q, w] }
  for (let i = 0; i < out.length; i++) out[i] = w[first[i]]
  return out
}
/** Blur a value over the surface so the shape is smooth, and keep it inside the room there is. */
export function spread(p: Float32Array, v: Float32Array, times: number, room: Float32Array): Float32Array<ArrayBuffer> {
  const { ids, start, near, first } = edges(p), n = ids.length, out = new Float32Array(v.length)
  let w = new Float32Array(n), q = new Float32Array(n), top = 0, now = 0
  for (let i = 0; i < n; i++) top = Math.max(top, w[i] = v[ids[i]])
  for (let pass = 0; pass < times; pass++) { for (let i = 0; i < n; i++) { let s = 0; for (let e = start[i]; e < start[i + 1]; e++) s += w[near[e]]; q[i] = w[i] * 0.4 + 0.6 * s / (start[i + 1] - start[i]) } [w, q] = [q, w] }
  for (const x of w) now = Math.max(now, x)
  // Blurring lowers the highest spot. Scale back so it stays as thick as asked.
  for (let i = 0; i < n; i++) w[i] = Math.min(top, w[i] * Math.min(1.25, top / (now || 1))) * room[ids[i]]
  for (let i = 0; i < out.length; i++) out[i] = w[first[i]]
  return out
}

/** How far every nearby point is from the surface, and how much extra that part of the surface wants. */
interface Shell { o: number[]; n: number[]; h: number; off: Float32Array; grow: Float32Array }
/** Exact beside the surface, then handed from point to point outward, so thick layers cost no more than thin ones. */
export function shell(p: Float32Array, want: Float32Array, most: number, step: number): Shell | null {
  const hot: number[] = [], lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], R = most + step * 2
  for (let t = 0; t < want.length; t += 3) if (Math.max(want[t], want[t + 1], want[t + 2]) > 0.02) { hot.push(t); for (let q = 0; q < 9; q++) { lo[q % 3] = Math.min(lo[q % 3], p[t * 3 + q]); hi[q % 3] = Math.max(hi[q % 3], p[t * 3 + q]) } }
  if (!hot.length) return null
  const h = Math.max(step, Math.cbrt(hi.reduce((a, v, i) => a * (v - lo[i] + 2 * R + 4 * step), 1) / 5e5)), o = lo.map(v => v - R - 2 * h), n = hi.map((v, a) => Math.ceil((v + R + 2 * h - o[a]) / h) + 1), [nx, ny, nz] = n, band = h * 1.2
  const near = new Float32Array(nx * ny * nz).fill(1e9), side = new Float32Array(near.length), grow = new Float32Array(near.length), from = new Int32Array(near.length).fill(-1)
  let list: number[] = []
  const test = (t: number, c: number, i: number, j: number, k: number) => {
    const q = t * 3, ax = p[q], ay = p[q + 1], az = p[q + 2], ux = p[q + 3] - ax, uy = p[q + 4] - ay, uz = p[q + 5] - az, vx = p[q + 6] - ax, vy = p[q + 7] - ay, vz = p[q + 8] - az
    const mx = uy * vz - uz * vy, my = uz * vx - ux * vz, mz = ux * vy - uy * vx, l = Math.sqrt(mx * mx + my * my + mz * mz); if (l < 1e-9) return
    const x = o[0] + i * h - ax, y = o[1] + j * h - ay, z = o[2] + k * h - az, up = (x * mx + y * my + z * mz) / l
    if (Math.abs(up) > near[c] + 1e-4) return
    const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, det = uu * vv - uv * uv, pu = x * ux + y * uy + z * uz, pv = x * vx + y * vy + z * vz
    let s = (vv * pu - uv * pv) / det, r = (uu * pv - uv * pu) / det
    if (s < 0 || r < 0 || s + r > 1) {
      // Outside the triangle: the nearest place is on one of its sides.
      let best = Infinity
      const a1 = Math.min(1, Math.max(0, pu / uu)), b1 = Math.min(1, Math.max(0, pv / vv)), c1 = Math.min(1, Math.max(0, (pv - pu + uu - uv) / (uu - 2 * uv + vv)))
      for (let e = 0; e < 3; e++) { const a = e === 0 ? a1 : e === 1 ? 0 : 1 - c1, b = e === 0 ? 0 : e === 1 ? b1 : c1, d = (x - a * ux - b * vx) ** 2 + (y - a * uy - b * vy) ** 2 + (z - a * uz - b * vz) ** 2; if (d < best) { best = d; s = a; r = b } }
    }
    const d = Math.sqrt((x - s * ux - r * vx) ** 2 + (y - s * uy - r * vy) ** 2 + (z - s * uz - r * vz) ** 2)
    // On a shared edge the triangle that faces the point most decides which side it is on.
    if (d < near[c] - 1e-4 || (d < near[c] + 1e-4 && Math.abs(up) > Math.abs(side[c]))) { if (from[c] < 0) list.push(c); near[c] = Math.min(d, near[c]); side[c] = up; from[c] = t; grow[c] = want[t] * (1 - s - r) + want[t + 1] * s + want[t + 2] * r }
  }
  for (const t of hot) {
    const a = [0, 1, 2].map(q => Math.max(1, Math.floor((Math.min(p[t * 3 + q], p[t * 3 + 3 + q], p[t * 3 + 6 + q]) - band - o[q]) / h))), b = [0, 1, 2].map(q => Math.min(n[q] - 2, Math.ceil((Math.max(p[t * 3 + q], p[t * 3 + 3 + q], p[t * 3 + 6 + q]) + band - o[q]) / h)))
    for (let k = a[2]; k <= b[2]; k++) for (let j = a[1]; j <= b[1]; j++) for (let i = a[0]; i <= b[0]; i++) test(t, i + nx * (j + ny * k), i, j, k)
  }
  for (let layer = 0; layer < R / h && list.length; layer++) {
    const now = list, fresh = new Map<number, Set<number>>(); list = []
    for (const c of now) { const i = c % nx, j = Math.floor(c / nx) % ny, k = Math.floor(c / (nx * ny)); if (near[c] > R) continue
      for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const a = i + x, b = j + y, d = k + z, e = a + nx * (b + ny * d); if (from[e] >= 0 || a < 1 || b < 1 || d < 1 || a > nx - 2 || b > ny - 2 || d > nz - 2) continue; const l = fresh.get(e); if (l) l.add(from[c]); else fresh.set(e, new Set([from[c]])) } }
    for (const [e, ts] of fresh) for (const t of ts) test(t, e, e % nx, Math.floor(e / nx) % ny, Math.floor(e / (nx * ny)))
  }
  const off = near; for (let c = 0; c < off.length; c++) if (from[c] >= 0 && side[c] < 0) off[c] = -off[c]
  return { o, n, h, off, grow }
}

/** The layer is at least about this thick where it ends, mm. */
const EDGE = 0.5
/** A smooth extra layer on any surface, up to `up` mm thick where want is 1 and fading to nothing. It reaches into the part so both print as one. */
export function skin(s: Shell, up: number, holes: Hole[], blocked: (x: number, y: number, z: number) => boolean): Float32Array | null {
  const { o, h, off, n: [nx, ny, nz] } = s, near: number[] = [], next = [1, -1, nx, -nx, nx * ny, -nx * ny]
  // Each point took its thickness from the closest corner, which leaves small steps. Even them out.
  let grow = s.grow.slice(), other = grow.slice()
  for (let c = nx * ny; c < off.length - nx * ny; c++) if (off[c] < 1e8) near.push(c)
  for (let pass = 0; pass < 8; pass++) { for (const c of near) { let v = grow[c] * 2, w = 2; for (const d of next) if (off[c + d] < 1e8) { v += grow[c + d]; w++ } other[c] = v / w } [grow, other] = [other, grow] }
  const f = new Float32Array(off.length).fill(-h * 2), sink = Math.max(0.6, h * 1.5)
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const c = i + nx * (j + ny * k), d = off[c]; if (d > 1e8 || d < -sink * 3) continue
    const x = o[0] + i * h, y = o[1] + j * h, z = o[2] + k * h; const t = up * grow[c]
    // The layer ends in a short step the printer can make, not a feather edge that tears.
    let v = Math.min(t - 4 * Math.max(0, EDGE - t) - d, d + sink * Math.min(1, Math.max(0, t / EDGE - 0.6) * 2.5))
    if (v <= -h * 2) continue
    for (const q of holes) { const e = offAxis(q, [x, y, z]) - q.r - 0.2; if (e < v) v = e }
    if (v > 0 && d > h * 0.5 && blocked(x, y, z)) v = -h * 0.5
    f[c] = v
  }
  const out = net(f, nx, ny, nz, 0, o, h, 6)
  return out.length ? out : null
}
