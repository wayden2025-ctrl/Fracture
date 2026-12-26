import { face, type Topology } from './engine/mesh'

/** One smooth face of the part, described the way a person would point at it. */
export interface Face { id: number; tris: number[]; text: string }
const r1 = (v: number) => Math.round(v * 10) / 10

export function describeFaces(p: Float32Array, m: Topology, most = 60): { faces: Face[]; more: number } {
  const seen = new Uint8Array(m.count), list: { tris: number[]; area: number; line: string }[] = []
  const add = (tris: number[], side = false) => {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], n = [0, 0, 0], c = [0, 0, 0]
    let area = 0
    for (const t of tris) {
      seen[t] = 1; area += m.area[t]
      for (let a = 0; a < 3; a++) { n[a] += m.normal[t * 3 + a] * m.area[t]; for (let q = 0; q < 3; q++) { const v = p[t * 9 + q * 3 + a]; c[a] += v / 3 * m.area[t]; lo[a] = Math.min(lo[a], v); hi[a] = Math.max(hi[a], v) } }
    }
    if (!area) return
    for (let a = 0; a < 3; a++) c[a] /= area
    const l = Math.hypot(...n) / area
    let kind: string
    if (l > 0.995) kind = `flat, faces ${n.map(v => r1(v / area / l)).join(',')}`
    else if (l < 0.25) {
      // Normals that point at the middle belong to a hole, not a round post.
      let inward = 0
      for (const t of tris) for (let a = 0; a < 3; a++) inward += m.normal[t * 3 + a] * m.area[t] * (c[a] - (p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a]) / 3)
      kind = inward > 0 ? 'inside of a hole' : 'closed round outside'
      if (inward <= 0 && !side) return bySide(tris)
    } else {
      // One smooth surface can run over the top and round underneath. A load needs just one side of it.
      if (l < 0.9 && !side) return bySide(tris)
      kind = `curved, mostly faces ${n.map(v => r1(v / area / l)).join(',')}`
    }
    list.push({ tris, area, line: `${kind}; ${Math.round(area)} mm2; x ${r1(lo[0])} to ${r1(hi[0])}, y ${r1(lo[1])} to ${r1(hi[1])}, z ${r1(lo[2])} to ${r1(hi[2])}` })
  }
  const way = (t: number) => { const v = [0, 1, 2].map(a => m.normal[t * 3 + a]), a = v.reduce((b, x, i) => Math.abs(x) > Math.abs(v[b]) + 1e-4 ? i : b, 0); return a * 2 + Number(v[a] > 0) }
  function bySide(tris: number[]) {
    const left = new Set(tris)
    for (const s of tris) {
      if (!left.delete(s)) continue
      const part = [s], w = way(s)
      for (let i = 0; i < part.length; i++) for (let e = 0; e < 3; e++) { const o = m.near[part[i] * 3 + e]; if (o >= 0 && left.has(o) && way(o) === w) { left.delete(o); part.push(o) } }
      add(part, true)
    }
  }
  for (const s of Array.from(m.area.keys()).sort((a, b) => m.area[b] - m.area[a])) if (!seen[s]) add(face(m, s).filter(t => !seen[t]))
  list.sort((a, b) => b.area - a.area)
  return { faces: list.slice(0, most).map((f, id) => ({ id, tris: f.tris, text: `${id}: ${f.line}` })), more: Math.max(0, list.length - most) }
}
