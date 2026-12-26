import type { Shape } from './cut'
import type { Hole } from './holes'
import { topology } from './mesh'

type V3 = number[]
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V3) => { const l = Math.hypot(...a) || 1; return a.map(v => v / l) }
const along = (p: V3, d: V3, k: number) => p.map((v, a) => v + d[a] * k)

export type Feature = 'rib' | 'ribs' | 'corner' | 'thicken'
/** One feature, with the numbers someone needs to draw it in CAD. legs: along each wall. wide: thickness of one rib. dip: how far from the corner the middle of a curved edge sits, as a share of the legs. */
export type Brace = 'wall' | 'strut'
export interface Piece { id: Feature | 'grow' | 'pad' | 'walls' | 'web' | Brace; at: V3; size: number; wide: number; legs: number[]; dip?: number; /** the rib sits against one side of the part, not in the middle */ side?: boolean; /** for a piece in a corner: the direction of the corner, then its two legs */ edge?: V3; arms?: V3[]; /** a brace: where it starts and ends, and the height its base sits at */ from?: V3; to?: V3; base?: number; /** newtons through the middle of a brace for each load: above zero is pulled, below is pushed together */ carries?: number[]; /** a web: each of its arms, as a brace of its own */ bars?: Piece[] }
export interface Idea { piece: Piece; shapes: Shape[] }
/** One way to strengthen a spot, at any size between lo and hi. */
export interface Family { id: Feature | 'grow' | 'pad' | 'walls' | 'web' | Brace; key: string; lo: number; hi: number; make(size: number): Idea | null }

/** A flat face of the part. */
interface Flat { n: V3; d: number; tris: Float32Array; area: number }
export function flats(p: Float32Array): Flat[] {
  const m = topology(p), seen = new Uint8Array(m.count), out: Flat[] = []
  for (let s = 0; s < m.count; s++) {
    if (seen[s] || m.area[s] < 1e-6) continue
    const n = [0, 1, 2].map(a => m.normal[s * 3 + a]), d = dot(n, p.subarray(s * 9, s * 9 + 3)), list = [s]; seen[s] = 1
    let area = 0
    for (let i = 0; i < list.length; i++) {
      const t = list[i]; area += m.area[t]
      for (let e = 0; e < 3; e++) { const o = m.near[t * 3 + e]; if (o >= 0 && !seen[o] && dot(n, m.normal.subarray(o * 3, o * 3 + 3)) > 0.9998 && [0, 3, 6].every(q => Math.abs(dot(n, p.subarray(o * 9 + q, o * 9 + q + 3)) - d) < 0.02)) { seen[o] = 1; list.push(o) } }
    }
    const tris = new Float32Array(list.length * 9); list.forEach((t, i) => tris.set(p.subarray(t * 9, t * 9 + 9), i * 9))
    out.push({ n, d, tris, area })
  }
  return out.sort((a, b) => b.area - a.area).slice(0, 60)
}
const range = (f: Flat, o: V3, d: V3) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < f.tris.length; i += 3) { const v = dot(f.tris.subarray(i, i + 3), d) - dot(o, d); lo = Math.min(lo, v); hi = Math.max(hi, v) } return [lo, hi] }
/** Distance from a point to the nearest place on a face. */
function away(f: Flat, q: V3) {
  let best = Infinity; const v = (t: number, i: number) => Array.from(f.tris.subarray(t + i * 3, t + i * 3 + 3))
  for (let t = 0; t < f.tris.length; t += 9) {
    const a = v(t, 0), b = v(t, 1), c = v(t, 2), off = dot(q, f.n) - f.d
    if ([[a, b], [b, c], [c, a]].every(([x, y]) => dot(cross(y.map((k, i) => k - x[i]), q.map((k, i) => k - x[i])), f.n) >= 0)) best = Math.min(best, Math.abs(off))
    for (const [x, y] of [[a, b], [b, c], [c, a]]) { const e = y.map((k, i) => k - x[i]), k = Math.max(0, Math.min(1, dot(q.map((z, i) => z - x[i]), e) / (dot(e, e) || 1))); best = Math.min(best, Math.hypot(...q.map((z, i) => z - x[i] - e[i] * k))) }
  }
  return best
}

const nice = (v: number, step = 0.5) => Math.max(step, Math.round(v / step) * step)
/** Arc through three points, as a list of points. */
function arc3(a: V3, m: V3, b: V3, n = 24): [number, number][] | null {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1])); if (Math.abs(d) < 1e-6) return null
  const q = (p: V3) => p[0] ** 2 + p[1] ** 2, x = (q(a) * (m[1] - b[1]) + q(m) * (b[1] - a[1]) + q(b) * (a[1] - m[1])) / d, y = (q(a) * (b[0] - m[0]) + q(m) * (a[0] - b[0]) + q(b) * (m[0] - a[0])) / d
  const r = Math.hypot(a[0] - x, a[1] - y), g = (p: V3) => Math.atan2(p[1] - y, p[0] - x), turn = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), ga = g(a), fwd = turn(g(b) - ga), sweep = turn(g(m) - ga) < fwd ? fwd : fwd - 2 * Math.PI
  return Array.from({ length: n + 1 }, (_, i) => [x + r * Math.cos(ga + sweep * i / n), y + r * Math.sin(ga + sweep * i / n)])
}

/**
 * Every feature a designer might add at the weakest spot, each one free to change size.
 * solidAt / freeAt say whether a point is inside the part, or empty and allowed to be filled. busy: a face that must stay as it is.
 */
export function families(p: Float32Array, spot: { at: V3; thickness: number }, tools: { solidAt(q: V3): boolean; freeAt(q: V3): boolean; busy(tris: Float32Array): boolean; size: number; /** which way is up on the printer, and the height of the plate */ up: V3; bed: number; holes: Hole[] }, only?: Feature): Family[] {
  const t = Math.max(1, spot.thickness), sink = Math.min(0.6, t * 0.3), all = flats(p), near = all.filter(f => f.area > t * t * 0.8 && away(f, spot.at) < t * 1.8), out: Family[] = [], want = (k: Feature) => !only || only === k

  // Two flat walls that meet in an inside corner, even if a small round already sits between them.
  const corners: { o: V3; a: V3; b: V3; w: V3; la: number; lb: number; lo: number; hi: number; square: boolean; off: number }[] = []
  for (const A of near) for (const B of near) {
    if (A === B || Math.abs(dot(A.n, B.n)) > 0.8) continue
    const a = unit(B.n.map((v, i) => v - A.n[i] * dot(A.n, B.n))), b = unit(A.n.map((v, i) => v - B.n[i] * dot(A.n, B.n))), w = unit(cross(a, b)), c = dot(A.n, B.n), k = 1 - c * c
    const x = (A.d - B.d * c) / k, y = (B.d - A.d * c) / k, o = [0, 1, 2].map(i => A.n[i] * x + B.n[i] * y + w[i] * dot(w, spot.at))
    const [a0, a1] = range(A, o, a), [b0, b1] = range(B, o, b), wa = range(A, o, w), wb = range(B, o, w), lo = Math.max(wa[0], wb[0]), hi = Math.min(wa[1], wb[1])
    if (a0 < -0.1 || b0 < -0.1 || a0 > t * 1.5 || b0 > t * 1.5 || a1 < t || b1 < t || hi - lo < 1 || lo > t || hi < -t) continue
    const d = spot.at.map((v, i) => v - o[i]), off = Math.hypot(...d.map((v, i) => v - w[i] * dot(d, w)))
    if (off < t * 2.2 && !corners.some(q => Math.hypot(...q.o.map((v, i) => v - o[i])) < t * 0.5)) corners.push({ o, a, b, w, la: a1, lb: b1, lo, hi, square: Math.abs(c) < 0.03, off })
  }
  // The corner on the far side of a thin wall can help just as much, so the two nearest are tried.
  for (const [nth, c] of corners.sort((x, y) => x.off - y.off).slice(0, 2).entries()) {
    // On a part that lies on its side, pieces start on the plate, not above the rounded edge of the part.
    const lying = dot(c.w, tools.up), drop = Math.abs(lying) > 0.9 ? dot(c.o, tools.up) + (lying > 0 ? c.lo : -c.hi) - tools.bed : 0
    const flat = [c.lo + Math.min(0.2, (c.hi - c.lo) / 4), c.hi - Math.min(0.2, (c.hi - c.lo) / 4)]
    if (drop > 0 && drop < Math.max(3, t * 0.6)) { if (lying > 0) c.lo -= drop; else c.hi += drop }
    const W = c.hi - c.lo, at = (x: number, y: number, z: number) => [0, 1, 2].map(i => c.o[i] + c.a[i] * x + c.b[i] * y + c.w[i] * z)
    /** The space must be empty, and both legs must stand on solid plastic, not over a hole. */
    const fits = (inside: (x: number, y: number) => boolean, la: number, lb: number, lo: number, hi: number) => {
      let bad = 0, all = 0
      for (const z of [0.1, 0.5, 0.9].map(k => Math.min(flat[1], Math.max(flat[0], lo + (hi - lo) * k)))) for (let i = 0.5; i < 12; i++) {
        all += 2; if (!tools.solidAt(at(la * i / 12, -tools.size * 0.7, z))) bad++; if (!tools.solidAt(at(-tools.size * 0.7, lb * i / 12, z))) bad++
        for (let j = 0.5; j < 12; j++) { const x = la * i / 12, y = lb * j / 12; if (x > tools.size && y > tools.size && inside(x, y)) { all++; if (!tools.freeAt(at(x, y, z))) bad += 3 } }
      }
      return bad < all * 0.04
    }
    /** Legs of one length, or as long as the shorter wall allows. The long edge curves in, which saves plastic and lets the force turn gently. */
    const legs = (size: number, ka: number, kb: number) => { const cut = (v: number, most: number) => v > most ? Math.floor(most * 2) / 2 : nice(v), la = cut(size * ka, c.la * 0.96), lb = cut(size * kb, c.lb * 0.96); return [Math.min(la, lb * 1.8), Math.min(lb, la * 1.8)] }
    const curve = (la: number, lb: number) => { for (const dip of [0.34, 0.38, 0.42, 0.46]) { const g = arc3([la, 0], [la * dip, lb * dip], [0, lb]); if (g && g.every(([x, y]) => x > -1e-6 && y > -1e-6)) return { dip, g } } return { dip: 0.5, g: [[la, 0], [0, lb]] as [number, number][] } }
    const rib = (id: 'rib' | 'ribs', wide: number, rows: [number, number][], ka = 1, kb = 1, side = false) => {
      const room = (size: number) => { const [la, lb] = legs(size, ka, kb), { dip } = curve(la, lb); return la >= t * 0.7 && lb >= t * 0.7 && rows.every(([lo, hi]) => fits((x, y) => Math.min(x / la, y / lb) < dip * 0.9 && x / la + y / lb < 0.85, la, lb, lo, hi)) }
      let hi = Math.min(t * 8, Math.max(c.la, c.lb)); while (hi > t && !room(hi)) hi *= 0.88
      if (hi <= t) return
      out.push({ id, key: `${id}${wide}.${nth}${ka < 1 ? 'b' : kb < 1 ? 'a' : ''}`, lo: Math.max(2, t * 0.7), hi, make(size) {
        const [la, lb] = legs(size, ka, kb), { dip, g } = curve(la, lb), n = g.length - 1, sa = g[1][1] > 1e-6 ? Math.min(3, (la - g[1][0]) / g[1][1]) : 3, sb = g[n - 1][0] > 1e-6 ? Math.min(3, (lb - g[n - 1][1]) / g[n - 1][0]) : 3
        return { piece: { id, at: at(0, 0, (rows[0][0] + rows[rows.length - 1][1]) / 2), size: Math.max(la, lb), wide, legs: [la, lb], dip, edge: c.w, arms: [c.a.map(x => x * la), c.b.map(x => x * lb)], ...(side ? { side } : {}) },
          shapes: rows.map(([lo, hi]) => ({ type: 'prism', outline: [[-sink, -sink], [la + sink * sa, -sink], ...g, [-sink, lb + sink * sb]], o: at(0, 0, lo), a: c.a, b: c.b, w: c.w, depth: hi - lo })) }
      } })
    }
    // Two printed walls each way is the thinnest rib worth printing.
    const mid = (c.lo + c.hi) / 2, thin = Math.max(2, nice(t * 0.4)), thick = Math.max(3, nice(t * 0.75))
    // On a part that lies on its side, a rib in the middle would start in the air. So it lies on the plate, along the lower side.
    if (Math.abs(lying) > 0.9) {
      // One width stops just short of the nearest screw hole, so the screw still goes in.
      const free = tools.holes.filter(h => Math.abs(dot(h.dir, c.w)) < 0.3).map(h => { const z = dot(h.at, c.w) - dot(c.o, c.w); return Math.floor(((lying > 0 ? z - h.r - c.lo : c.hi - z - h.r) - 0.3) * 2) / 2 }).filter(v => v >= thin)
      const all = [...new Set([thin, thick, nice(thick * 1.8), ...(free.length ? [Math.min(...free)] : []), W].map(v => W < v * 1.4 ? W : v))]
      if (want('rib')) for (const wide of all) for (const [ka, kb] of wide === all[0] ? [[1, 1], [1, 0.6], [0.6, 1]] : [[1, 1]]) rib('rib', Math.round(wide * 10) / 10, [wide === W ? [c.lo, c.hi] : lying > 0 ? [c.lo, c.lo + wide] : [c.hi - wide, c.hi]], ka, kb, wide !== W)
    } else
    for (const wide of thick > thin ? [thin, thick] : [thin]) for (const [ka, kb] of wide === thin ? [[1, 1], [1, 0.6], [0.6, 1]] : [[1, 1]]) {
      if (want('rib')) rib('rib', W < wide * 1.6 ? Math.round(W * 10) / 10 : wide, W < wide * 1.6 ? [[c.lo, c.hi]] : [[mid - wide / 2, mid + wide / 2]], ka, kb)
      if (want('ribs') && W >= wide * 3.5) rib('ribs', wide, [[c.lo, c.lo + wide], [c.hi - wide, c.hi]], ka, kb)
    }
    if (want('corner') && c.square) {
      const most = Math.min(t * 3, c.la * 0.9, c.lb * 0.9), room = (r: number) => fits((x, y) => Math.hypot(x - r, y - r) > r * 1.1 && x < r && y < r, r, r, c.lo, c.hi)
      let hi = most; while (hi > 1 && !room(hi)) hi *= 0.88
      if (hi > 1) out.push({ id: 'corner', key: `corner.${nth}`, lo: 1, hi, make(size) {
        const r = nice(size), arc = Array.from({ length: 25 }, (_, i): [number, number] => { const g = -Math.PI / 2 - Math.PI / 2 * i / 24; return [r + r * Math.cos(g), r + r * Math.sin(g)] })
        return { piece: { id: 'corner', at: at(0, 0, mid), size: r, wide: W, legs: [r, r], edge: c.w, arms: [c.a.map(x => x * r), c.b.map(x => x * r)] }, shapes: [{ type: 'prism', outline: [[-sink, -sink], [r, -sink], ...arc, [-sink, r]], o: at(0, 0, c.lo), a: c.a, b: c.b, w: c.w, depth: W }] }
      } })
    }
  }
  if (want('thicken')) {
    const used = new Set<Flat>(); let made = 0
    for (const f of near) {
      if (made === 2 || used.has(f) || tools.busy(f.tris) || away(f, spot.at) > t * 0.8) continue
      // The face straight behind it gets the same, so the part stays even.
      const back = all.find(g => dot(g.n, f.n) < -0.999 && f.d + g.d > 0 && f.d + g.d < t * 3 && !tools.busy(g.tris) && away(g, along(spot.at, f.n, -(f.d + g.d))) < t)
      const pick = Math.abs(f.n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], u = unit(cross(f.n, pick)), pads = [f, ...(back ? [back] : [])]
      for (const q of pads) used.add(q)
      const n = made++
      // On a thin wall the pad still covers a sensible area, not a tiny square.
      for (const reach of [Math.max(1.5, 6 / t), Math.max(3, 10 / t)]) out.push({ id: 'thicken', key: `thicken${n}.${reach}`, lo: 0.4, hi: Math.max(1, t * 0.7), make(size) {
        const up = nice(size, 0.2), R = nice(t * reach)
        return { piece: { id: 'thicken', at: [...spot.at], size: up, wide: pads.length, legs: [R * 2, R * 2] }, shapes: pads.map((q): Shape => ({ type: 'pad', tris: q.tris, n: q.n, u, v: cross(q.n, u), at: along(spot.at, q.n, q.d - dot(q.n, spot.at)), reach: [R, R], sink, up })) }
      } })
    }
  }
  return out
}
