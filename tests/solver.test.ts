import { BoxGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { sample, solve } from '../src/engine/solve'
import { voxelize } from '../src/engine/voxel'

function beam(L: number, b: number, t: number, target: number) {
  const p = new BoxGeometry(L, b, t).translate(L / 2, b / 2, t / 2).toNonIndexed().attributes.position.array as Float32Array
  const g = voxelize(p, target)
  const held = new Set<number>(), push = new Map<number, number>()
  const NX = g.nx + 1, NY = g.ny + 1
  for (let k = 0; k <= g.nz; k++) for (let j = 0; j <= g.ny; j++) { held.add(NX * (j + NY * k)); push.set(g.nx + NX * (j + NY * k), 1) }
  const F = 10, E = 2400
  const t0 = performance.now()
  const s = solve(g, held, push, [0, 0, -F], E)
  const ms = performance.now() - t0
  const out = [0, 0, 0]
  sample(g, s, s.u, 3, L, b / 2, t / 2, out)
  const I = b * t ** 3 / 12, tip = F * L ** 3 / (3 * E * I)
  const st = [0, 0, 0, 0, 0, 0]
  sample(g, s, s.stress, 6, L / 2, b / 2, t, st)
  const mid = F * (L / 2) * (t / 2) / I
  console.log({ size: [L, b, t], cubes: g.fill.length, thick: g.nz, iterations: s.iterations, ms: Math.round(ms), tipError: (-out[2] / tip - 1).toFixed(3), stressError: (st[0] / mid - 1).toFixed(3) })
  return { tip: -out[2] / tip, mid: st[0] / mid }
}

describe('cantilever beam against the textbook answer', () => {
  for (const [L, b, t, n] of [[80, 10, 8, 8000], [80, 10, 4, 8000], [100, 12, 3, 40000], [60, 15, 5.3, 20000]])
    it(`${L} x ${b} x ${t} mm`, () => {
      const r = beam(L, b, t, n)
      expect(Math.abs(r.tip - 1)).toBeLessThan(0.08)
      expect(Math.abs(r.mid - 1)).toBeLessThan(0.08)
    }, 60000)
})
