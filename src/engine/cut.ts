import Module, { type CrossSection, type Manifold } from 'manifold-3d'

export type Cut = (body: Float32Array, tool: Float32Array) => Float32Array | null
type V3 = number[]
/** A flat outline pushed through a depth. Points are o + x*a + y*b, then along w. */
export interface Prism { type: 'prism'; outline: [number, number][]; o: V3; a: V3; b: V3; w: V3; depth: number }
/** A flat face of the part pushed outward by `up`, kept to a box around `at` with sloped ends. */
export interface Pad { type: 'pad'; tris: Float32Array; n: V3; u: V3; v: V3; at: V3; reach: [number, number]; sink: number; up: number }
/** Any closed surface. */
export interface Body { type: 'body'; tris: Float32Array }
/**
 * A drawing pushed through a height, blended into the part. It is cut off exactly where the part begins, and every corner between the two is rounded.
 * loops: closed lines in mm, along the two directions after `axis`. z: from and to along `axis`.
 */
export interface Web { type: 'web'; loops: [number, number][][]; axis: number; z: [number, number]; /** radius of the rounded corners */ r: number; /** nothing thinner than this */ thin: number; /** only the pieces that hold these points */ core?: [number, number][]; /** places that stay empty: the way in for screws, the mouth of a clip */ avoid?: [number, number][][] }
export type Shape = Prism | Pad | Body | Web
export interface Kit {
  cut: Cut
  /** solid: the part and the new shapes as one body. added: only the new plastic. within: a box the new plastic may not leave. */
  build(part: Float32Array, original: Float32Array, now: Shape[], before: Shape[], within?: { min: number[]; max: number[] }): { solid: Float32Array; added: Float32Array } | null
}

/** The same loop, running to the left, as an outline has to. */
const turned = (l: [number, number][]) => l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0) < 0 ? [...l].reverse() : l

/** Loads the solid geometry library. clean() frees everything made inside it. */
export async function opener(wasm?: string) {
  const m = await Module(wasm ? { locateFile: () => wasm } as never : undefined)
  m.setup()
  let trash = new Set<{ delete(): void }>()
  const keep = <T extends { delete(): void }>(x: T) => { trash.add(x); return x }
  const clean = <T>(f: () => T): T | null => { try { return f() } catch { return null } finally { for (const t of trash) t.delete(); trash = new Set() } }
  const solid = (p: Float32Array) => {
    const mesh = new m.Mesh({ numProp: 3, vertProperties: p, triVerts: Uint32Array.from({ length: p.length / 3 }, (_, i) => i) })
    // merge() hands back a new mesh and leaves the old one alone.
    const s = keep(new m.Manifold(mesh.merge()))
    if (s.isEmpty()) throw new Error('open mesh')
    return s
  }
  const list = (s: Manifold) => {
    const q = s.getMesh(), out = new Float32Array(q.triVerts.length * 3)
    q.triVerts.forEach((v, i) => { for (let a = 0; a < 3; a++) out[i * 3 + a] = q.vertProperties[v * q.numProp + a] })
    return out
  }
  return { m, solid, list, keep, clean }
}

/** Exact solid geometry, so new features have true flat faces and old faces keep their shape. */
export async function solids(wasm?: string): Promise<Kit> {
  const { m, solid, list, keep, clean } = await opener(wasm)
  const place = (s: Manifold, a: V3, b: V3, w: V3, o: V3) => keep(s.transform([...a, 0, ...b, 0, ...w, 0, ...o, 1] as never))
  /** The heights where the part's section changes. Between two of them one drawing fits exactly. */
  const steps = (p: Float32Array, axis: number, [lo, hi]: [number, number]) => {
    const flat = new Map<number, number>(); let tilted = 0, all = 0
    for (let t = 0; t < p.length; t += 9) {
      const z = [p[t + axis], p[t + 3 + axis], p[t + 6 + axis]], low = Math.min(...z), high = Math.max(...z); if (high < lo || low > hi) continue
      const e = [0, 1, 2].map(a => p[t + 3 + a] - p[t + a]), f = [0, 1, 2].map(a => p[t + 6 + a] - p[t + a]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], area = Math.hypot(...n) / 2, up = Math.abs(n[axis]) / 2 / (area || 1)
      all += area; if (up > 0.999) { const k = Math.round(z[0] * 20) / 20; flat.set(k, (flat.get(k) ?? 0) + area) } else if (up > 0.02) tilted += area
    }
    const out = [lo]; for (const [z] of [...flat].filter(q => q[1] > 1).sort((a, b) => a[0] - b[0])) if (z > out[out.length - 1] + 0.3 && z < hi - 0.3) out.push(z)
    out.push(hi)
    // Round or sloped sides change all the way up, so there it is cut into thin slices.
    const most = tilted > all * 0.1 ? Math.max(1, (hi - lo) / 12) : Infinity
    return out.flatMap((z, i) => { if (!i) return [z]; const from = out[i - 1], n = Math.ceil((z - from) / most - 1e-6) || 1; return Array.from({ length: n }, (_, k) => from + (z - from) * (k + 1) / n) })
  }
  const web = (s: Web, p: Float32Array, within?: { min: number[]; max: number[] }): Manifold => {
    const { axis } = s, A = (axis + 1) % 3, B = (axis + 2) % 3, to = new Array(16).fill(0), back = new Array(16).fill(0), out: Manifold[] = [], K = <T extends { delete(): void }>(x: T) => keep(x), round = (c: CrossSection, d: number) => K(c.offset(d, 'Round', 2, 48))
    ;[A, B, axis].forEach((a, i) => { to[a * 4 + i] = 1; back[i * 4 + a] = 1 }); to[15] = back[15] = 1
    const part = K(solid(p).transform(to as never)); let want = K(new m.CrossSection(s.loops))
    if (within) want = K(want.intersect(K(K(m.CrossSection.square([within.max[A] - within.min[A], within.max[B] - within.min[B]])).translate([within.min[A], within.min[B]]))))
    // Straight edges with round corners, the way someone would draw it.
    if (!s.core) want = K(round(round(round(round(want, -s.thin / 2), s.thin / 2 + s.r * 0.5), -s.r), s.r * 0.5))
    const shut = s.avoid?.length ? K(m.CrossSection.union(s.avoid.map(l => K(new m.CrossSection([turned(l)]))))) : null; if (shut) want = K(want.subtract(shut))
    const cuts = steps(p, axis, s.z)
    // Holes too small to be worth printing are filled, unless they were in the part before.
    const filled = (c: CrossSection, here: CrossSection, least: number) => { const small = c.toPolygons().map(l => l as [number, number][]).filter(l => { const a = l.reduce((t, p, i) => { const q = l[(i + 1) % l.length]; return t + p[0] * q[1] - q[0] * p[1] }, 0) / 2; return a < 0 && -a < least }); if (!small.length) return c; const plugs = small.map(l => K(new m.CrossSection([[...l].reverse()]))).filter(h => { const a = h.area(); return K(h.intersect(here)).area() < a * 0.02 && old(h, here) }); return plugs.length ? K(c.add(K(m.CrossSection.union(plugs)))) : c }
    // A hole that is all part around it belongs to the part.
    const old = (h: CrossSection, here: CrossSection) => { const rim = K(K(round(h, 0.4)).subtract(h)); return K(rim.intersect(here)).area() < rim.area() * 0.97 }
    for (let i = 1; i < cuts.length; i++) {
      const lo = cuts[i - 1], hi = cuts[i], here = K(part.slice((lo + hi) / 2))
      // Slivers along the old walls go away, then all inside corners are rounded.
      const both = K(want.add(here)), plump = K(round(round(both, -s.thin / 2), s.thin / 2).add(here)), full = K(filled(K(round(round(plump, s.r), -s.r).add(here)), here, s.r * s.r * 2.6).add(here)), fresh = K(shut ? K(full.subtract(here)).subtract(shut) : full.subtract(here)).decompose().map(K).reduce((all, c) => {
        if (c.area() < 1.5) return all
        if (K(round(c, 0.2).intersect(here)).area() < 0.3) return all
        const mine = K(c.intersect(want)); if (mine.area() < Math.max(1, c.area() * 0.25)) return all
        if (s.core && !s.core.some(([x, y]) => !K(c.intersect(K(K(m.CrossSection.square([0.2, 0.2], true)).translate([x, y])))).isEmpty())) return all
        return K(all.add(c))
      }, K(new m.CrossSection([]))); if (fresh.isEmpty()) continue
      const snug = K(K(round(fresh, 0.12).intersect(full)).simplify(0.01)); out.push(K(K(m.Manifold.extrude(snug, hi - lo)).translate([0, 0, lo])))
    }
    if (!out.length) throw new Error('nothing left')
    return K(K(m.Manifold.union(out)).transform(back as never))
  }
  const make = (s: Shape, p: Float32Array, within?: { min: number[]; max: number[] }): Manifold => {
    if (s.type === 'web') return web(s, p, within)
    if (s.type === 'body') return solid(s.tris)
    if (s.type === 'prism') return place(keep(m.Manifold.extrude([s.outline], s.depth)), s.a, s.b, s.w, s.o)
    const dot = (p: ArrayLike<number>, i: number, d: V3) => (p[i] - s.at[0]) * d[0] + (p[i + 1] - s.at[1]) * d[1] + (p[i + 2] - s.at[2]) * d[2], polys: [number, number][][] = []
    for (let t = 0; t < s.tris.length; t += 9) polys.push([0, 3, 6].map(q => [dot(s.tris, t + q, s.u), dot(s.tris, t + q, s.v)]))
    const flat = keep(new m.CrossSection(polys)), slab = keep(keep(m.Manifold.extrude(flat, s.sink + s.up)).translate([0, 0, -s.sink])), [x, y] = s.reach, g = s.up * 2, out: [number, number, number][] = []
    for (const [k, z] of [[g + 0.01, -s.sink - 1], [g, 0], [0, s.up]] as const) for (const i of [-1, 1]) for (const j of [-1, 1]) out.push([i * (x + k), j * (y + k), z])
    return place(keep(slab.intersect(keep(m.Manifold.hull(out)))), s.u, s.v, s.n, s.at)
  }
  return {
    cut: (body, tool) => clean(() => {
      const parts = keep(solid(body).subtract(solid(tool))).decompose()
      parts.forEach(keep)
      const best = parts.sort((a, b) => b.volume() - a.volume())[0]
      return !best || best.isEmpty() ? null : list(best)
    }),
    build: (part, original, now, before, within) => clean(() => {
      const room = within && keep(keep(m.Manifold.cube(within.max.map((v, a) => v - within.min[a]) as never)).translate(within.min as never))
      const inside = (s: Shape) => {
        const all = make(s, original, within); if (!room || s.type === 'web') return all
        const cut = keep(all.intersect(room))
        // A grown layer may be cut off flush with the outline. A drawn shape has exact sizes, so it has to fit.
        if (cut.isEmpty() || (s.type !== 'body' && cut.volume() < all.volume() * 0.985)) throw new Error('outside')
        return cut
      }
      const fresh = keep(m.Manifold.union(now.map(inside))), all = before.length ? keep(m.Manifold.union([fresh, ...before.map(s => make(s, original))])) : fresh
      if (fresh.isEmpty()) return null
      let was: Manifold
      // A part with small gaps in its surface cannot be merged. Overlapping bodies still slice correctly.
      try { was = solid(original) } catch { const p = list(all), both = new Float32Array(original.length + p.length); both.set(original); both.set(p, original.length); return { solid: both, added: p } }
      return { solid: list(keep(solid(part).add(fresh))), added: list(keep(all.subtract(was))) }
    }),
  }
}
