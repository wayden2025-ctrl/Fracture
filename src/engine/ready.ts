import { usesFor, type Use } from '../uses'
import { inspect, pieces, type Note } from './check'
import { lays, type Laid } from './lay'
import { clean, subdivide, topology, type Topology } from './mesh'
import { edges, smooth } from './smooth'
import { bounds, meshVolume } from './voxel'

/** How many cubes a part is solved with. */
export const CUBES = 12000
/** Everything the page needs to know about a part before it can show it. */
export interface Ready { p: Float32Array; topo: Topology; fine: ReturnType<typeof subdivide>; size: number[]; area: Float32Array; edge: number; laid: Laid[]; best: number; volume: number; normals: Float32Array; lines: Int32Array; uses: Use[]; /** what the person should know about this file */ notes: Note[] }

/** by: make it this many times larger. biggest: keep only the biggest part in the file. sure: its size is known to be right. */
export interface Reading { by?: number; biggest?: boolean; sure?: boolean }
/** Take a model as it comes from a file and work out all of that. It is the slow part of opening a file, so the page has it done by a worker. */
export function prepare(raw: Float32Array, how: Reading = {}): Ready {
  let p = clean(how.by && how.by !== 1 ? raw.map(x => x * how.by!) : raw)
  if (how.biggest) { const [first] = pieces(p), one = new Float32Array(first.length * 9); first.forEach((t, i) => one.set(p.subarray(t * 9, t * 9 + 9), i * 9)); p = one }
  const notes = inspect(p, CUBES, how.sure)
  const { min, max } = bounds(p), size = max.map((m, a) => m - min[a]), volume = meshVolume(p), laid = lays(p), topo = topology(p)
  const edge = Math.max(Math.cbrt(volume / CUBES) * 1.25, Math.hypot(...size) / 260), fine = subdivide(p, edge)
  return { p, topo, fine, size, area: topology(fine.positions).area, edge, laid: laid.each, best: laid.best.axis, volume, normals: smooth(fine.positions), lines: edges(fine.positions, 28), uses: usesFor({ p, topo, fine, size }), notes }
}
