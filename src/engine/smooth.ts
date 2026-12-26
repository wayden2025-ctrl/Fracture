/** Corners at the same place share the number of the first one there, and are linked in a chain. They are found with a table of places instead of text keys. */
function places(p: Float32Array, scale: number) {
  const corners = p.length / 3, q = new Int32Array(p.length); for (let i = 0; i < p.length; i++) q[i] = Math.round(p[i] * scale)
  let room = 16; while (room < corners * 2) room *= 2
  const table = new Int32Array(room).fill(-1), first = new Int32Array(corners), next = new Int32Array(corners).fill(-1), last = new Int32Array(corners)
  for (let i = 0; i < corners; i++) {
    const x = q[i * 3], y = q[i * 3 + 1], z = q[i * 3 + 2]
    let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791); h = (h ^ (h >>> 15)) & (room - 1)
    for (;;) {
      const o = table[h]
      if (o < 0) { table[h] = i; first[i] = last[i] = i; break }
      if (q[o * 3] === x && q[o * 3 + 1] === y && q[o * 3 + 2] === z) { first[i] = o; next[last[o]] = i; last[o] = i; break }
      h = (h + 1) & (room - 1)
    }
  }
  return { first, next }
}

/** The real edges of a shape: where two faces meet at more than the given angle, or where a face ends. Gives the two corners of each edge. */
export function edges(p: Float32Array, degrees: number): Int32Array {
  const n = p.length / 9, corners = n * 3, { first } = places(p, 1e4), face = new Float64Array(corners), limit = Math.cos(degrees * Math.PI / 180), open = new Map<number, number>(), out: number[] = []
  for (let t = 0; t < n; t++) {
    const c = [t * 3, t * 3 + 1, t * 3 + 2], [a, b, d] = c.map(i => first[i]); if (a === b || b === d || d === a) continue
    const i = t * 9, bx = p[i + 3] - p[i], by = p[i + 4] - p[i + 1], bz = p[i + 5] - p[i + 2], cx = p[i + 6] - p[i], cy = p[i + 7] - p[i + 1], cz = p[i + 8] - p[i + 2]
    const x = by * cz - bz * cy, y = bz * cx - bx * cz, z = bx * cy - by * cx, l = Math.sqrt(x * x + y * y + z * z) || 1; face[t * 3] = x / l; face[t * 3 + 1] = y / l; face[t * 3 + 2] = z / l
    for (let k = 0; k < 3; k++) {
      const from = c[k], to = c[(k + 1) % 3], back = first[to] * corners + first[from], other = open.get(back)
      // The neighbour runs along the same edge the other way.
      if (other === undefined) { open.set(first[from] * corners + first[to], from); continue }
      open.delete(back); const o = Math.floor(other / 3) * 3
      if (face[o] * face[t * 3] + face[o + 1] * face[t * 3 + 1] + face[o + 2] * face[t * 3 + 2] <= limit) out.push(from, to)
    }
  }
  for (const from of open.values()) out.push(from, from % 3 === 2 ? from - 2 : from + 1)
  return Int32Array.from(out)
}

/** Smooth across soft bends, crisp across real edges: one direction for each corner of each triangle. */
export function smooth(p: Float32Array): Float32Array {
  const n = p.length / 9, corners = n * 3, face = new Float32Array(corners), long = new Float32Array(n), out = new Float32Array(p.length)
  const { first, next } = places(p, 500)
  for (let t = 0; t < n; t++) {
    const i = t * 9, bx = p[i + 3] - p[i], by = p[i + 4] - p[i + 1], bz = p[i + 5] - p[i + 2], cx = p[i + 6] - p[i], cy = p[i + 7] - p[i + 1], cz = p[i + 8] - p[i + 2]
    const x = by * cz - bz * cy, y = bz * cx - bx * cz, z = bx * cy - by * cx; face[t * 3] = x; face[t * 3 + 1] = y; face[t * 3 + 2] = z; long[t] = Math.sqrt(x * x + y * y + z * z)
  }
  for (let i = 0; i < corners; i++) {
    const t = Math.floor(i / 3) * 3, s = long[t / 3] || 1, ax = face[t] / s, ay = face[t + 1] / s, az = face[t + 2] / s
    let x = 0, y = 0, z = 0
    for (let o = first[i]; o >= 0; o = next[o]) { const f = Math.floor(o / 3), k = f * 3; if (face[k] * ax + face[k + 1] * ay + face[k + 2] * az > 0.88 * long[f]) { x += face[k]; y += face[k + 1]; z += face[k + 2] } }
    const l = Math.sqrt(x * x + y * y + z * z) || 1; out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l
  }
  return out
}
