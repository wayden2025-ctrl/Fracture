/** Triangle helpers. A mesh is a flat list, 9 numbers per triangle, in mm. */
export interface Topology { count: number; normal: Float32Array; area: Float32Array; near: Int32Array }

export function clean(p: Float32Array): Float32Array {
  const out: number[] = []
  for (let t = 0; t + 8 < p.length; t += 9) {
    let ok = true
    for (let i = 0; i < 9; i++) if (!Number.isFinite(p[t + i])) ok = false
    if (!ok) continue
    // Drop only collapsed triangles. Thin slivers stay, or the surface would open up.
    const same = (a: number, b: number) => Math.hypot(p[t + a] - p[t + b], p[t + a + 1] - p[t + b + 1], p[t + a + 2] - p[t + b + 2]) < 1e-6
    if (!same(0, 3) && !same(3, 6) && !same(6, 0)) for (let i = 0; i < 9; i++) out.push(p[t + i])
  }
  return Float32Array.from(out)
}

/** For every corner, the first corner at the same place. per: how many steps to a mm. */
export function weld(p: ArrayLike<number>, per = 1e3): Int32Array {
  const n = p.length / 3, first = new Int32Array(n), bits = Math.ceil(Math.log2(n * 2 + 2)), mask = (1 << bits) - 1, slot = new Int32Array(mask + 1).fill(-1), q = new Int32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const x = q[i * 3] = Math.round(p[i * 3] * per), y = q[i * 3 + 1] = Math.round(p[i * 3 + 1] * per), z = q[i * 3 + 2] = Math.round(p[i * 3 + 2] * per)
    let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791); h = (h ^ (h >>> 15)) & mask
    for (;; h = (h + 1) & mask) {
      const o = slot[h]
      if (o < 0) { slot[h] = i; first[i] = i; break }
      if (q[o * 3] === x && q[o * 3 + 1] === y && q[o * 3 + 2] === z) { first[i] = o; break }
    }
  }
  return first
}

function cross(p: ArrayLike<number>, t: number): [number, number, number] {
  const ax = p[t + 3] - p[t], ay = p[t + 4] - p[t + 1], az = p[t + 5] - p[t + 2], bx = p[t + 6] - p[t], by = p[t + 7] - p[t + 1], bz = p[t + 8] - p[t + 2]
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
}

export function topology(p: Float32Array): Topology {
  const count = p.length / 9, normal = new Float32Array(count * 3), area = new Float32Array(count), near = new Int32Array(count * 3).fill(-1)
  const v = weld(p), many = count * 3
  const edges = new Map<number, number>()
  for (let t = 0; t < count; t++) {
    const n = cross(p, t * 9), l = Math.hypot(...n) || 1
    area[t] = l / 2
    for (let a = 0; a < 3; a++) normal[t * 3 + a] = n[a] / l
    for (let e = 0; e < 3; e++) {
      const a = v[t * 3 + e], b = v[t * 3 + (e + 1) % 3], key = Math.min(a, b) * many + Math.max(a, b), other = edges.get(key)
      if (other === undefined) edges.set(key, t * 3 + e)
      else { near[t * 3 + e] = Math.floor(other / 3); near[other] = t }
    }
  }
  return { count, normal, area, near }
}

/** Triangles that lie in one plane, and the area of each such patch. */
const planes = new WeakMap<Topology, { of: Int32Array; area: number[]; total: number }>()
function planar(m: Topology) {
  const had = planes.get(m); if (had) return had
  const of = new Int32Array(m.count).fill(-1), area: number[] = []; let total = 0
  for (const s of Array.from(m.area.keys()).sort((a, b) => m.area[b] - m.area[a])) {
    total += m.area[s]; if (of[s] >= 0) continue
    const list = [s], id = area.length; of[s] = id; let sum = 0
    for (let i = 0; i < list.length; i++) { sum += m.area[list[i]]; for (let e = 0; e < 3; e++) { const o = m.near[list[i] * 3 + e]; if (o >= 0 && of[o] < 0 && turn(m, s, o) > 0.99996) { of[o] = id; list.push(o) } } }
    area.push(sum)
  }
  const out = { of, area, total }; planes.set(m, out); return out
}
const turn = (m: Topology, a: number, b: number) => m.normal[a * 3] * m.normal[b * 3] + m.normal[a * 3 + 1] * m.normal[b * 3 + 1] + m.normal[a * 3 + 2] * m.normal[b * 3 + 2]

/** The whole smooth face around one triangle, the way CAD selects a face. Rounded edges do not run into the flats beside them. */
export function face(m: Topology, seed: number): number[] {
  const seen = new Set([seed]), stack = [seed], limit = Math.cos(24 * Math.PI / 180), sharp = Math.cos(6 * Math.PI / 180), { of, area, total } = planar(m)
  while (stack.length) {
    const t = stack.pop()!
    for (let e = 0; e < 3; e++) {
      const o = m.near[t * 3 + e]
      if (o < 0 || seen.has(o)) continue
      const d = turn(m, t, o), A = area[of[t]], B = area[of[o]], big = Math.max(A, B)
      if (of[t] !== of[o] && (d < limit || (big > 8 * Math.min(A, B) && (d < sharp || big > total * 0.008)))) continue
      seen.add(o); stack.push(o)
    }
  }
  return [...seen]
}

/** Split long edges so color and bending look smooth. Shared edges split alike, so no cracks. */
export function subdivide(p: Float32Array, edge: number, maxTris = 260000) {
  let tri: number[] = Array.from(p), parent: number[] = Array.from({ length: p.length / 9 }, (_, i) => i)
  for (let pass = 0; pass < 12; pass++) {
    const nt: number[] = [], np: number[] = []
    let split = false
    for (let t = 0; t < parent.length; t++) {
      const v = [0, 1, 2].map(i => tri.slice(t * 9 + i * 3, t * 9 + i * 3 + 3))
      const long = [0, 1, 2].map(i => Math.hypot(v[i][0] - v[(i + 1) % 3][0], v[i][1] - v[(i + 1) % 3][1], v[i][2] - v[(i + 1) % 3][2]) > edge)
      const n = +long[0] + +long[1] + +long[2]
      const add = (...q: number[][]) => { nt.push(...q[0], ...q[1], ...q[2]); np.push(parent[t]) }
      if (!n) { add(v[0], v[1], v[2]); continue }
      split = true
      const mid = (i: number) => v[i].map((x, a) => (x + v[(i + 1) % 3][a]) / 2)
      if (n === 3) { const a = mid(0), b = mid(1), c = mid(2); add(v[0], a, c); add(a, v[1], b); add(c, b, v[2]); add(a, b, c) }
      else if (n === 1) { const i = long.indexOf(true), m = mid(i); add(v[i], m, v[(i + 2) % 3]); add(m, v[(i + 1) % 3], v[(i + 2) % 3]) }
      else { const i = (long.indexOf(false) + 1) % 3, a = mid(i), b = mid((i + 1) % 3); add(v[i], a, v[(i + 2) % 3]); add(a, v[(i + 1) % 3], b); add(a, b, v[(i + 2) % 3]) }
    }
    tri = nt; parent = np
    if (!split || parent.length * 2 > maxTris) break
  }
  return { positions: Float32Array.from(tri), parent: Int32Array.from(parent) }
}

/** Small triangles that make up a set of original ones. */
export function expand(fine: { parent: Int32Array }, parents: Iterable<number>): number[] {
  const set = new Set(parents), out: number[] = []
  fine.parent.forEach((o, t) => { if (set.has(o)) out.push(t) })
  return out
}

/** Points with outward normals over a set of small triangles: x y z nx ny nz area */
export function facePoints(m: Topology, fine: { positions: Float32Array; parent: Int32Array }, tris: Iterable<number>): Float32Array {
  const out: number[] = [], p = fine.positions
  for (const t of tris) {
    const o = fine.parent[t], q = t * 9
    out.push((p[q] + p[q + 3] + p[q + 6]) / 3, (p[q + 1] + p[q + 4] + p[q + 7]) / 3, (p[q + 2] + p[q + 5] + p[q + 8]) / 3,
      m.normal[o * 3], m.normal[o * 3 + 1], m.normal[o * 3 + 2], Math.hypot(...cross(p, q)) / 2)
  }
  return Float32Array.from(out)
}

export function toStl(parts: Float32Array[]): ArrayBuffer {
  const n = parts.reduce((s, p) => s + p.length / 9, 0), buf = new ArrayBuffer(84 + n * 50), d = new DataView(buf)
  new TextEncoder().encodeInto('Fracture, units mm', new Uint8Array(buf, 0, 80))
  d.setUint32(80, n, true)
  let o = 84
  for (const p of parts) for (let t = 0; t < p.length; t += 9) {
    const c = cross(p, t), l = Math.hypot(...c) || 1
    for (let a = 0; a < 3; a++) d.setFloat32(o + a * 4, c[a] / l, true)
    for (let i = 0; i < 9; i++) d.setFloat32(o + 12 + i * 4, p[t + i], true)
    o += 50
  }
  return buf
}

/** Triangles of the fine mesh that lie on another set of triangles, such as faces picked in CAD. */
export function lyingOn(fine: Float32Array, picked: Float32Array, tol: number): number[] {
  const out: number[] = [], n = picked.length / 9, N = Array.from({ length: n }, (_, t) => { const c = cross(picked, t * 9), l = Math.hypot(...c) || 1; return c.map(v => v / l) })
  for (let f = 0; f < fine.length; f += 9) {
    const c = [0, 1, 2].map(a => (fine[f + a] + fine[f + 3 + a] + fine[f + 6 + a]) / 3), k = cross(fine, f), l = Math.hypot(...k) || 1
    for (let t = 0; t < n; t++) {
      const m = N[t], o = t * 9
      if ((k[0] * m[0] + k[1] * m[1] + k[2] * m[2]) / l < 0.8 || Math.abs((c[0] - picked[o]) * m[0] + (c[1] - picked[o + 1]) * m[1] + (c[2] - picked[o + 2]) * m[2]) > tol) continue
      let inside = true
      for (let e = 0; e < 3 && inside; e++) {
        const a = o + e * 3, b = o + (e + 1) % 3 * 3, x = picked[b] - picked[a], y = picked[b + 1] - picked[a + 1], z = picked[b + 2] - picked[a + 2], u = c[0] - picked[a], v = c[1] - picked[a + 1], w = c[2] - picked[a + 2]
        // Signed distance to this side, measured in the plane of the triangle.
        if (((y * w - z * v) * m[0] + (z * u - x * w) * m[1] + (x * v - y * u) * m[2]) / (Math.hypot(x, y, z) || 1) < -tol) inside = false
      }
      if (inside) { out.push(f / 9); break }
    }
  }
  return out
}
