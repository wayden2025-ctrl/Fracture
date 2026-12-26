import { ExtrudeGeometry, Shape } from 'three'
import { expect, it } from 'vitest'
import { Analysis } from '../src/engine/analyze'
import { braceFamily } from '../src/engine/brace'
import { solids } from '../src/engine/cut'
import { holes } from '../src/engine/holes'
import { materialOf } from '../src/engine/materials'
import { clean, expand, facePoints, subdivide, topology } from '../src/engine/mesh'
import { samples } from '../src/engine/samples'

/** A frame like a letter C, held at the bottom and pushed down at the end of its upper arm. */
const frame = async () => {
  const s = new Shape(); ([[0, 0], [60, 0], [60, 8], [8, 8], [8, 42], [60, 42], [60, 50], [0, 50]] as const).forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y))
  const g = new ExtrudeGeometry(s, { depth: 10, bevelEnabled: false }).rotateX(Math.PI / 2), p = clean(Float32Array.from((g.index ? g.toNonIndexed() : g).attributes.position.array)), m = topology(p), fine = subdivide(p, 2)
  const side = (d: number, f: (c: number[]) => boolean) => facePoints(m, fine, expand(fine, Array.from({ length: m.count }, (_, t) => t).filter(t => m.normal[t * 3 + 2] * d > 0.9 && f([0, 1, 2].map(a => (p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a]) / 3)))))
  const a = new Analysis({ positions: p, fine: fine.positions, held: side(-1, c => c[2] < 1), loads: [{ name: 'Load 1', pushed: side(1, c => c[2] > 49), force: [0, 0, -120] }], print: { material: materialOf('pla'), walls: 1.2, infill: 1 }, layers: 1, up: 1, cubes: 5000, edge: 2 })
  a.kit = await solids(); a.prepare(); a.solve(); return a
}

it('an open frame is closed across its mouth, not patched at its corner', async () => {
  const a = await frame(), look = a.look([], 8), best = look.keys.map(k => ({ ...k, t: a.build([{ key: k.key, size: 3 }]) })).filter(q => q.t).sort((x, y) => x.t!.peak - y.t!.peak)[0], q = braceFamily(best.key).make(3)!.piece
  console.log({ was: a.result.peak.toFixed(2), crack: a.result.cases[0].spots[0].at.map(Math.round), pairs: look.pairs, best: best.t!.peak.toFixed(2), from: q.from, to: q.to })
  console.log(look.keys.map(k => [k.key.slice(0, 60), k.peak.toFixed(2), a.build([{ key: k.key, size: 3 }])?.peak.toFixed(2)].join(' ')).join('\n'))
  expect(look.pairs).toBeGreaterThan(1000)
  expect(best.t!.peak).toBeLessThan(a.result.peak * 0.4)
  // It joins the two arms, and it reaches well past the middle of the opening.
  expect(Math.abs(q.from![2] - q.to![2])).toBeGreaterThan(20); expect(Math.max(q.from![0], q.to![0])).toBeGreaterThan(30)
}, 60000)

it('the brace really carries the force the numbers say', async () => {
  // A brace near the end of the mouth takes nearly the whole load, straight down.
  const a = await frame(), f = a.full([{ key: 'wall|51,-5,8|0,0,1|51,-5,42|0,0,-1|-10,0,0|0,1,0', size: 4 }], 'wall')!, n = f.pieces[0].carries![0]
  console.log({ n, peak: f.peak })
  // Any closer to the edge and its rounded foot would hang out past it.
  expect(a.full([{ key: 'wall|55,-5,8|0,0,1|55,-5,42|0,0,-1|-10,0,0|0,1,0', size: 4 }], 'wall')).toBeNull()
  expect(n).toBeLessThan(-40); expect(n).toBeGreaterThan(-125)
}, 60000)

it('slots are not mistaken for screw holes', () => {
  const found = holes(clean(samples[4].make()))
  // Three screws in the flange, four around the motor, its center and the two rings of the bearing seat, some of them in two steps.
  const round = found.filter(h => !h.clip)
  expect(round.length).toBeGreaterThanOrEqual(10); expect(round.length).toBeLessThanOrEqual(14); expect(found.every(h => h.r < 14)).toBe(true)
})
it('the inside and the mouth of a cable clip stay free', () => {
  const found = samples.map(s => holes(clean(s.make())).filter(h => h.clip)), [ring, mouth] = found[4]
  // Only the arm has a clip. A hook is open too, but it is not round enough to be one.
  expect(found.map(f => f.length)).toEqual([0, 0, 0, 0, 2])
  expect(ring.r).toBeCloseTo(4.8, 0); expect(ring.at[0]).toBeCloseTo(33, 0); expect(ring.at[2]).toBeCloseTo(20, 0)
  // The mouth opens up and to the right.
  expect(mouth.at[0]).toBeGreaterThan(ring.at[0] + 2); expect(mouth.at[2]).toBeGreaterThan(ring.at[2] + 2)
})
