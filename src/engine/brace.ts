import type { Shape } from './cut'
import type { Family, Idea } from './design'

type V3 = number[]
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V3) => { const l = Math.hypot(...a) || 1; return a.map(v => v / l) }

/** One end of a possible brace: a place on the surface, the way it faces, and how far up and down that surface runs on the printer. */
export interface End { at: V3; n: V3; lo: number; hi: number }
/** A place on the surface with how it moves under each load (u) and how much a push there would change the stress at each weak spot (v). */
export interface Probe { at: V3; n: V3; u: V3[]; v: V3[] }
export interface Look {
  /** the braces worth solving, best first */
  keys: { key: string; peak: number }[]
  /** how many were compared */
  pairs: number
  /** the most promising ones as lines, to draw: x y z x y z strength */
  lines: Float32Array
  /** braces much like this one, with either end moved a little */
  around(key: string, most: number): string[]
}
export interface Room {
  up: V3; bed: number; h: number; size: number; E: number; density: number
  solid(q: V3): boolean; keepOut(q: V3): boolean
  /** the way a screwdriver needs to a screw, with room for half a brace beside it */
  path(q: V3): boolean
  /** how the solutions work against each other, N mm: the forces of one times the movement of another. Loads first, then weak spots. */
  work: number[][]
  /** the weak spots: under which load, and how much of the limit each one uses */
  spots: { load: number; use: number }[]
  /** Pushes two places apart, solves the part for that, adds the movement to every probe's v and gives the new table of work. */
  probe(pushes: { at: V3; force: V3 }[]): number[][]
}
const f2 = (v: V3) => v.map(x => (Math.round(x * 100) / 100 + 0).toString()).join(',')
/** Inverse of a small symmetric matrix, a little firmer on the diagonal so nearly equal rows do no harm. */
function inverse(M: number[][]): number[][] {
  const n = M.length, d = M.map((r, i) => Math.sqrt(Math.max(1e-30, r[i]))), A = M.map((r, i) => [...r.map((v, j) => (v + M[j][i]) / 2 / d[i] / d[j] + (i === j ? 1e-3 : 0)), ...r.map((_, j) => +(i === j))])
  for (let i = 0; i < n; i++) { let p = i; for (let q = i; q < n; q++) if (Math.abs(A[q][i]) > Math.abs(A[p][i])) p = q; [A[i], A[p]] = [A[p], A[i]]; const k = A[i][i]; A[i] = A[i].map(v => v / k); for (let q = 0; q < n; q++) if (q !== i) { const f = A[q][i]; A[q] = A[q].map((v, c) => v - f * A[i][c]) } }
  return A.map((r, i) => r.slice(n).map((v, j) => v / d[i] / d[j]))
}
/** Everything needed to build a brace again is in its name, so another processor core can make the same one from that alone. */
const nameOf = (kind: 'wall' | 'strut', a: V3, na: V3, b: V3, nb: V3, z: V3, up: V3) => `${kind}|${[a, na, b, nb, z, up].map(f2).join('|')}`
export const isBrace = (key: string) => key.startsWith('wall|') || key.startsWith('strut|')

/**
 * A flat bar from one surface to another. Both ends flare out in a curve, so the force does not meet a sharp corner.
 * wall: stands straight up from the printer plate or the floor of the part. strut: leans, steep enough to print without supports.
 */
export function braceFamily(key: string): Family {
  const [kind, ...rest] = key.split('|'), [a, na, b, nb, z, up] = rest.map(q => q.split(',').map(Number)), id = kind as 'wall' | 'strut'
  const long = Math.hypot(...b.map((v, i) => v - a[i])), d = b.map((v, i) => (v - a[i]) / long), wide = unit(cross(id === 'wall' ? up : unit(cross(up, d)), d)), w = cross(d, wide), lo = Math.max(2, Math.ceil(long / 28 * 5) / 5)
  return { id, key, lo, hi: Math.max(lo * 1.6, Math.min(6, long * 0.3)), make(size): Idea {
    const t = Math.round(size * 10) / 10, flare = Math.min(Math.max(1.5, t * 0.9), long * 0.22), depth = id === 'wall' ? z[1] - z[0] : Math.round(t * 15) / 10
    /** The line of the wall an end stands on, seen in the plane of the bar: how far it falls back for each mm sideways. */
    const lean = (n: V3, s: number) => { const c = Math.max(0.3, Math.abs(dot(n, d))); return Math.max(-2.4, Math.min(2.4, dot(n, wide) / c * s)) }
    const ka = -lean(na, 1), kb = lean(nb, 1), sink = 0.5, bend = (p: number[], c: number[], q: number[]) => [0, 1, 2, 3, 4, 5, 6].map((i): [number, number] => { const k = i / 6, m = 1 - k; return [m * m * p[0] + 2 * m * k * c[0] + k * k * q[0], m * m * p[1] + 2 * m * k * c[1] + k * k * q[1]] })
    const A = (y: number) => ka * y, B = (y: number) => long + kb * y, e = t / 2, f = e + flare
    const outline: [number, number][] = [[A(-f) - sink, -f], ...bend([A(-f), -f], [A(-e), -e], [A(-e) + flare, -e]), ...bend([B(-e) - flare, -e], [B(-e), -e], [B(-f), -f]), [B(-f) + sink, -f], [B(f) + sink, f], ...bend([B(f), f], [B(e), e], [B(e) - flare, e]), ...bend([A(e) + flare, e], [A(e), e], [A(f), f]), [A(f) - sink, f]]
    const base = id === 'wall' ? a.map((v, i) => v + up[i] * (z[0] - dot(a, up))) : a.map((v, i) => v - w[i] * depth / 2), mid = a.map((v, i) => (v + b[i]) / 2)
    const shape: Shape = { type: 'prism', outline, o: base, a: d, b: wide, w, depth }
    return { piece: { id, at: mid, size: t, wide: Math.round(depth * 10) / 10, legs: [Math.round(long * 10) / 10, Math.round(flare * 10) / 10], from: id === 'wall' ? a.map((v, i) => v + up[i] * ((z[0] + z[1]) / 2 - dot(a, up))) : a, to: id === 'wall' ? b.map((v, i) => v + up[i] * ((z[0] + z[1]) / 2 - dot(b, up))) : b, arms: [d, wide, w], base: id === 'wall' ? z[0] : undefined }, shapes: [shape] }
  } }
}

/**
 * Ranks every brace that could be drawn between two places on the part.
 *
 * Solving each one would take days. Instead the part is solved once more for every weak spot, "backwards": pushed with the change in stress at that spot.
 * That gives v, and then a brace of stiffness k between P and Q changes the stress there by about -k (stretch under the load) (stretch in v).
 * It is exact for a thin brace. A brace that helps one weak spot and overloads another gets the worse of the two.
 */
export function rank(probes: Probe[], r: Room, most = 14, pushes = [4, 3]): Look {
  const { up, h, E } = r, z = (q: V3) => dot(q, up), flatA = unit(Math.abs(up[0]) < 0.9 ? cross(up, [1, 0, 0]) : cross(up, [0, 1, 0])), flatB = cross(up, flatA), loads = r.work.length - r.spots.length, spots = r.spots, was = Math.max(...spots.map(s => s.use))
  type Col = { at: V3; n: V3; lo: number; hi: number; rows: Probe[] }
  // Upright surface is gathered into columns, each about two cubes wide.
  const bins = new Map<string, Probe[]>(), bin = h * 2
  for (const p of probes) if (Math.abs(z(p.n)) < 0.35) { const g = Math.round(Math.atan2(dot(p.n, flatB), dot(p.n, flatA)) / (Math.PI / 4) + 8) % 8, k = `${Math.round(dot(p.at, flatA) / bin)},${Math.round(dot(p.at, flatB) / bin)},${g}`, l = bins.get(k); if (l) l.push(p); else bins.set(k, [p]) }
  let cols: Col[] = []
  for (const l of bins.values()) {
    l.sort((x, y) => z(x.at) - z(y.at)); let from = 0
    for (let i = 1; i <= l.length; i++) if (i === l.length || z(l[i].at) - z(l[i - 1].at) > h * 3.5) {
      const rows = l.slice(from, i); from = i; const lo = z(rows[0].at), hi = z(rows[rows.length - 1].at); if (hi - lo < Math.max(2.5, h * 1.5)) continue
      const mean = (f: (p: Probe) => V3) => [0, 1, 2].map(a => rows.reduce((s, p) => s + f(p)[a], 0) / rows.length), n = mean(p => p.n), at = mean(p => p.at), flat = unit(n.map((v, a) => v - up[a] * z(n)))
      if (Math.hypot(...n) > 0.6) cols.push({ at: at.map((v, a) => v - up[a] * z(at)), n: flat, lo, hi, rows })
    }
  }
  const thin = <T>(l: T[], max: number) => l.length <= max ? l : l.filter((_, i) => Math.floor(i * max / l.length) !== Math.floor((i - 1) * max / l.length)); cols = thin(cols, 900)
  const rowAt = (c: Col, height: number) => { let best = c.rows[0]; for (const p of c.rows) if (Math.abs(z(p.at) - height) < Math.abs(z(best.at) - height)) best = p; return best }
  type Link = [Probe, Probe, number]
  type Found = { key: string; links: Link[]; a: V3; b: V3; peak: number; grams: number; check(): string | null }
  const found: Found[] = []; let pairs = 0
  /**
   * The stress left at the worst weak spot with one more bar. The bar pulls with k d / (1 + k c), where d is how far its ends move apart
   * and c is how much the part itself gives between them. c is not known for every pair, but every solution at hand puts a floor under it,
   * and together they come close.
   */
  let m = r.work.length, gap = new Float64Array(m), stiff = inverse(r.work)
  const peakWith = (links: [Probe, Probe, number][]) => {
    let k = 0; gap.fill(0)
    for (const [p, q, area] of links) {
      const x = q.at[0] - p.at[0], y = q.at[1] - p.at[1], z = q.at[2] - p.at[2], len = Math.hypot(x, y, z) || 1
      // The surface under each end gives a little too, as if the bar were longer.
      const own = E * area / (len + Math.sqrt(area * links.length)); k += own
      for (let i = 0; i < m; i++) { const a = i < loads ? p.u[i] : p.v[i - loads], b = i < loads ? q.u[i] : q.v[i - loads]; gap[i] += own * ((b[0] - a[0]) * x + (b[1] - a[1]) * y + (b[2] - a[2]) * z) / len }
    }
    let give = 0; for (let i = 0; i < m; i++) gap[i] /= k
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) give += gap[i] * stiff[i][j] * gap[j]
    let out = 0; for (let s = 0; s < spots.length; s++) { const g = k * gap[spots[s].load] / (1 + k * Math.max(0, give)) * gap[loads + s] / spots[s].use; out = Math.max(out, spots[s].use * (g > 1 ? (g - 1) * 0.3 : 1 - g)) }
    return out
  }
  const clear = (a: V3, b: V3) => { const L = Math.hypot(...b.map((v, i) => v - a[i])), n = Math.max(3, Math.ceil(L / (h * 0.7))); for (let i = 0; i <= n; i++) { const s = (h * 1.1 + (L - h * 2.2) * i / n) / L, q = a.map((v, k) => v + (b[k] - v) * s); if (r.solid(q) || r.keepOut(q)) return false } return true }
  const T = 3
  for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) {
    const A = cols[i], B = cols[j], e = [0, 1, 2].map(a => B.at[a] - A.at[a]), L = Math.hypot(...e); if (L < Math.max(5, h * 4) || L > r.size * 0.8) continue
    pairs++; const d = e.map(v => v / L); if (dot(d, A.n) < 0.4 || dot(d, B.n) > -0.4) continue
    const lo = Math.max(A.lo, B.lo), hi = Math.min(A.hi, B.hi), tall = hi - lo; if (tall < Math.max(2.5, h * 1.5)) continue
    const steps = [lo + tall * 0.1, lo + tall * 0.5, hi - tall * 0.1], pa = steps.map(s => rowAt(A, s)), pb = steps.map(s => rowAt(B, s)), links: Link[] = []
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) links.push([pa[x], pb[y], T * tall / 9])
    const peak = peakWith(links); if (peak > was * 0.98) continue
    found.push({ key: '', links, a: A.at, b: B.at, peak, grams: T * tall * L * r.density, check() {
      const lift = (q: V3, s: number) => q.map((v, k) => v + up[k] * s), n = Math.ceil(L / (h * 0.8)); let top = hi - 0.1
      // Where a screwdriver has to pass, the wall stays below it.
      for (let s = 0; s <= n; s++) { const q = A.at.map((v, k) => v + (B.at[k] - v) * s / n); for (let y = lo; y < top; y += h * 0.4) if (r.path(lift(q, y))) { top = y - h * 0.4; break } }
      top = Math.floor(top * 2) / 2; const tall = top - lo; if (tall < Math.max(2.5, h * 1.5)) return null
      if (![0.2, 0.55, 0.9].every(k => clear(lift(A.at, lo + tall * k), lift(B.at, lo + tall * k)))) return null
      // Follow the floor below the wall, so it starts on something solid and never in the air.
      let low = lo
      for (let s = 1; s < n; s++) { const q = A.at.map((v, k) => v + (B.at[k] - v) * s / n); let y = lo + tall * 0.2; while (y > r.bed && !r.solid(lift(q, y))) { if (r.keepOut(lift(q, y))) return null; y -= h * 0.5 } low = Math.min(low, Math.max(r.bed, y)) }
      return nameOf('wall', lift(A.at, lo), A.n, lift(B.at, lo), B.n, [low <= r.bed + 0.3 || lo - 0.5 < r.bed + 0.3 ? r.bed : Math.max(r.bed, low < lo - h * 0.6 ? low - h * 0.4 : lo - 0.5), top, 0], up)
    } })
  }
  // Leaning struts, for parts that print standing up. Flatter than 45 degrees they would need supports.
  const pts = thin(probes, 700)
  for (let i = 0; i < pts.length; i++) for (let j = 0; j < pts.length; j++) {
    const P = pts[i], Q = pts[j], e = [0, 1, 2].map(a => Q.at[a] - P.at[a]), rise = z(e); if (rise <= 0) continue
    const L = Math.hypot(...e); if (L < Math.max(6, h * 4) || L > r.size * 0.8) continue
    pairs++; const d = e.map(v => v / L); if (z(d) < 0.72 || z(d) > 0.985 || dot(d, P.n) < 0.45 || dot(d, Q.n) > -0.45) continue
    const links: Link[] = [[P, Q, T * T * 1.5]], peak = peakWith(links); if (peak > was * 0.98) continue
    found.push({ key: '', links, a: P.at, b: Q.at, peak, grams: T * T * 1.5 * L * r.density, check: () => clear(P.at, Q.at) ? nameOf('strut', P.at, P.n, Q.at, Q.n, [0, 0, 0], up) : null })
  }
  // Half of the picks take the most stress away, the other half the most for their weight. Near copies are skipped.
  const picked: Found[] = [], lines: number[] = [], same = (x: Found, y: Found, far: number) => { const n = (p: V3, q: V3) => Math.hypot(...p.map((v, k) => v - q[k])); return Math.min(Math.max(n(x.a, y.a), n(x.b, y.b)), Math.max(n(x.a, y.b), n(x.b, y.a))) < far }
  // The estimate is close to the full solve by now, so braces that would hardly help are not worth solving.
  let worth = Infinity
  const take = (list: Found[], n: number) => { let tries = 0; for (const f of list) { if (picked.length >= n || tries > 4000) break; if (f.peak > worth && picked.length > 3) break; if (picked.some(q => same(f, q, r.size * 0.07))) continue; tries++; const key = f.check(); if (!key) continue; f.key = key; picked.push(f) } }
  const by = (k: (f: Found) => number) => { const v = found.map(f => [k(f), f] as const).sort((x, y) => y[0] - x[0]); return v.slice(0, 20000).map(q => q[1]) }
  // A few trial pushes at the most promising places. Around those the estimate becomes nearly exact, and the rest is ranked again with them.
  for (const n of pushes) {
    const tried: Found[] = []; let tries = 0
    for (const f of by(f => -f.peak)) { if (tried.length === n || tries > 1500) break; if (tried.some(q => same(f, q, r.size * 0.14))) continue; tries++; if (f.check()) tried.push(f) }
    if (!tried.length) break
    for (const f of tried) {
      const all = f.links.reduce((s, l) => s + l[2], 0), d = unit(f.b.map((v, a) => v - f.a[a]))
      stiff = inverse(r.probe(f.links.flatMap(([p, q, w]) => { const e = f.links.length > 1 ? unit(q.at.map((v, a) => v - p.at[a])) : d; return [{ at: p.at, force: e.map(v => -v * w / all) }, { at: q.at, force: e.map(v => v * w / all) }] }))); m = stiff.length
    }
    gap = new Float64Array(m); for (const f of found) f.peak = peakWith(f.links)
  }
  const strong = by(f => -f.peak), light = by(f => Math.log(was / f.peak) / (0.4 + f.grams)), best = Math.log(was / (strong[0]?.peak ?? was)) || 1; worth = Math.max((strong[0]?.peak ?? 0) * 2, was * 0.35); take(strong, Math.ceil(most / 2)); take(light.filter(f => f.peak <= worth), most)
  for (let i = 0, step = Math.max(1, Math.floor(Math.min(strong.length, 8000) / 700)); i < strong.length && lines.length < 7 * 170; i += step) { const f = strong[i]; if (f.check()) lines.push(...f.a, ...f.b, Math.log(was / f.peak) / best) }
  const ends = (key: string) => { const q = key.split('|'), at = (s: string) => { const v = s.split(',').map(Number); return v.map((x, a) => x - up[a] * dot(v, up)) }; return { a: at(q[1]), b: at(q[3]) } }
  return {
    keys: picked.map(({ key, peak }) => ({ key, peak })), pairs, lines: Float32Array.from(lines),
    around(key, n) {
      if (!key.startsWith('wall|')) return []
      const me = ends(key), gap = (p: V3, q: V3) => Math.hypot(...p.map((v, k) => v - q[k])), off = (f: Found) => Math.min(Math.max(gap(f.a, me.a), gap(f.b, me.b)), Math.max(gap(f.a, me.b), gap(f.b, me.a))), out: Found[] = []
      for (const f of strong) { if (out.length >= n) break; const d = off(f); if (d > r.size * 0.13 || d < r.size * 0.025 || out.some(q => same(f, q, r.size * 0.045))) continue; f.key ||= f.check() ?? ''; if (f.key.startsWith('wall|')) out.push(f) }
      return out.map(f => f.key)
    },
  }
}
