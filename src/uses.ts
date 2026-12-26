import { holes, offAxis } from './engine/holes'
import { expand, type Topology } from './engine/mesh'
import { bounds } from './engine/voxel'

/** One way a part is used, with the sides already picked. held, pushed: triangles of the fine surface. */
export interface Use { id: 'wall' | 'table' | 'hang' | 'pull'; name: string; text: string; held: number[]; pushed: number[]; dir: string }
interface Shape { p: Float32Array; topo: Topology; fine: { parent: Int32Array }; size: number[] }

/** The outer sides of a part and its holes, as triangles of the model. */
export function outside({ p, topo, size }: Shape) {
  const { min, max } = bounds(p), all = Array.from({ length: topo.count }, (_, t) => t)
  const side = (a: number, d: number) => { const end = d > 0 ? max[a] : min[a], tris = all.filter(t => topo.normal[t * 3 + a] * d > 0.97 && [0, 3, 6].every(q => Math.abs(p[t * 9 + q + a] - end) < Math.max(0.05, size[a] * 0.01))); return { tris, area: tris.reduce((s, t) => s + topo.area[t], 0) } }
  const found = holes(p).filter(h => h.r < Math.max(...size) * 0.2)
  const inside = (h: typeof found[number]) => all.filter(t => [0, 3, 6].every(q => { const at = [p[t * 9 + q], p[t * 9 + q + 1], p[t * 9 + q + 2]], z = at.reduce((s, v, a) => s + (v - h.at[a]) * h.dir[a], 0); return offAxis(h, at) < h.r + 0.05 && z > h.lo - 0.05 && z < h.hi + 0.05 }))
  return { min, max, all, side, found, inside, total: topo.area.reduce((a, b) => a + b, 0) }
}

/** The everyday ways this part could be used. Only the ones its shape allows are offered. */
export function usesFor(s: Shape): Use[] {
  const { p, topo, size, fine } = s, { min, max, all, side, found, inside, total } = outside(s), out: Use[] = []
  const mid = (t: number, a: number) => (p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a]) / 3, sum = (t: number[]) => t.reduce((a, q) => a + topo.area[q], 0), some = (t: number[], least = 0.004) => sum(t) > total * least
  const add = (id: Use['id'], name: string, text: string, held: number[], pushed: number[], dir: string, least?: number) => { const h = new Set(held), q = pushed.filter(t => !h.has(t)); if (some(held, least) && some(q, least)) out.push({ id, name, text, held: expand(fine, held), pushed: expand(fine, q), dir }) }
  const top = side(2, 1), bottom = side(2, -1), flat = size[0] * size[1]
  // Screw holes point at the wall. Without them, the biggest upright side is the one against it.
  const walls = ([[0, -1], [0, 1], [1, 1], [1, -1]] as const).map(([a, d]) => ({ a, d, ...side(a, d) })).filter(w => w.area > total * 0.01), aim = found.filter(h => Math.abs(h.dir[2]) < 0.3)
  const toward = (w: { a: number }) => aim.reduce((n, h) => n + +(Math.abs(h.dir[w.a]) > 0.9), 0), wall = walls.sort((x, y) => toward(y) - toward(x) || (aim.length ? 0 : y.area - x.area) || +(y.a === 0 && y.d < 0) - +(x.a === 0 && x.d < 0))[0]
  if (wall) {
    // The weight sits on the flat top. A hook has none, so it goes in the part that faces up, away from the wall.
    const { a, d } = wall, away = (t: number) => (d > 0 ? max[a] - mid(t, a) : mid(t, a) - min[a]) / size[a], up = all.filter(t => topo.normal[t * 3 + 2] > 0.6 && away(t) > 0.4), low = Math.min(...up.map(t => mid(t, 2)))
    add('wall', 'On a wall', 'It holds something up', wall.tris, top.area > flat * 0.3 ? top.tris : up.filter(t => mid(t, 2) < low + size[2] * 0.35), '0,0,-1')
  }
  if (bottom.area > flat * 0.05) add('table', 'On a table', 'Something stands on it', bottom.tris, top.area > flat * 0.02 ? top.tris : all.filter(t => topo.normal[t * 3 + 2] > 0.6 && mid(t, 2) > max[2] - size[2] * 0.3), '0,0,-1')
  const high = found.filter(h => h.at[2] > min[2] + size[2] * 0.55 && Math.abs(h.dir[2]) < 0.3).flatMap(inside), under = found.filter(h => h.at[2] < min[2] + size[2] * 0.45 && Math.abs(h.dir[2]) < 0.3).flatMap(inside)
  // An open hook hangs by the inside of its upper bend and carries in its lower one.
  const crook = (sign: number) => all.filter(t => { const z = (mid(t, 2) - min[2]) / size[2]; return topo.normal[t * 3 + 2] * sign > 0.8 && (sign < 0 ? z > 0.7 && z < 0.985 : z < 0.3 && z > 0.015) })
  add('hang', 'Hanging', 'Something hangs from it', high.length ? high : top.area > flat * 0.2 ? top.tris : crook(-1), under.length ? under : some(crook(1)) ? crook(1) : bottom.tris, '0,0,-1')
  const long = size.indexOf(Math.max(...size)), last = (off: (h: typeof found[number]) => number) => { const near = Math.min(...found.map(off)); return near < size[long] * 0.3 ? found.filter(h => off(h) < near + size[long] * 0.03).flatMap(inside) : [] },
    // Only the outermost hole at each end takes the pull. Slots further in just save plastic.
    ends = [last(h => h.at[long] - min[long]), last(h => max[long] - h.at[long])], bolted = ends[0].length && ends[1].length, a = bolted ? ends : [side(long, -1).tris, side(long, 1).tris]
  if (size[long] > [...size].sort((x, y) => x - y)[1] * 1.6) add('pull', 'Pulled apart', 'Both ends are pulled', a[0], a[1], [0, 1, 2].map(k => +(k === long)).join(), bolted ? 0.001 : undefined)
  return out
}
