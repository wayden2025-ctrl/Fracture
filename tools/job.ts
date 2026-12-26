import { LINE, type Job } from '../src/engine/analyze'
import { materialOf } from '../src/engine/materials'
import { facePoints } from '../src/engine/mesh'
import { CUBES, prepare } from '../src/engine/ready'
import type { Sample } from '../src/engine/samples'

/** The same question the page asks when someone opens this example. */
export function jobOf(s: Sample): Job {
  const { p, topo, fine, edge, laid, best } = prepare(s.make().slice()), q = fine.positions, held: number[] = [], pushed: number[] = []
  for (let t = 0; t < fine.parent.length; t++) {
    const o = fine.parent[t], n = [0, 1, 2].map(a => topo.normal[o * 3 + a]), c = [0, 1, 2].map(a => (q[t * 9 + a] + q[t * 9 + 3 + a] + q[t * 9 + 6 + a]) / 3)
    if (s.held(n, c)) held.push(t); else if (s.pushed(n, c)) pushed.push(t)
  }
  return { positions: p, fine: q, held: facePoints(topo, fine, new Set(held)), edge, layers: best, up: laid[best].sign, cubes: CUBES, print: { material: materialOf('pla'), walls: 3 * LINE, infill: 0.2 }, loads: [{ name: 'Load 1', pushed: facePoints(topo, fine, new Set(pushed)), force: s.dir.map(x => x * s.kg * 9.81) as [number, number, number] }], room: 'box', taken: [] }
}
