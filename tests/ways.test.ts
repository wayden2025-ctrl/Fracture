import { BoxGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { Analysis } from '../src/engine/analyze'
import { solids } from '../src/engine/cut'
import { lays, layDown } from '../src/engine/lay'
import { materialOf } from '../src/engine/materials'
import { clean, expand, facePoints, subdivide, topology } from '../src/engine/mesh'
import { samples } from '../src/engine/samples'
import { bounds, meshVolume } from '../src/engine/voxel'
import { wayName, ways } from '../src/engine/ways'

const setup = (p: Float32Array, isHeld: (n: number[], c: number[]) => boolean, isPushed: typeof isHeld, force: [number, number, number], infill = 0.2, edge = 1.8) => {
  const m = topology(p), fine = subdivide(p, edge), find = (f: typeof isHeld) => Array.from({ length: m.count }, (_, t) => t).filter(t => f([...m.normal.slice(t * 3, t * 3 + 3)], [0, 1, 2].map(a => (p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a]) / 3)))
  const held = facePoints(m, fine, expand(fine, find(isHeld))), pushed = facePoints(m, fine, expand(fine, find(isPushed)))
  return (layers: number, up = 1) => new Analysis({ positions: p, fine: fine.positions, held, loads: [{ name: 'Load 1', pushed, force }], print: { material: materialOf('pla'), walls: 1.26, infill }, layers, up, cubes: 6000, edge })
}

describe('ways to print', () => {
  for (const s of samples) it(s.name, async () => {
    const p = clean(s.make()), { min, max } = bounds(p), size = max.map((v, a) => v - min[a]), laid = lays(p), make = setup(p, s.held, s.pushed, s.dir.map(v => v * s.kg * 9.81) as [number, number, number])
    const got = [0, 1, 2].map(a => { const q = make(a, laid.each[a].sign); q.prepare(); return q.solve() })
    // One solve gives the same three numbers as solving again for each direction.
    for (const r of got) for (let a = 0; a < 3; a++) expect(Math.abs(r.layerPeaks[a] / got[a].peak - 1)).toBeLessThan(1e-3)
    const w = ways(laid.each, got[0].layerPeaks, size, meshVolume(p), laid.best.axis)
    console.log(s.name, w.all.map(q => `${q.name}: ${(s.kg / q.use).toFixed(1)} kg, support ${(q.need / meshVolume(p)).toFixed(2)}${q === w.best ? ' BEST' : ''}`).join(' | '))
    expect(layDown(p)).toEqual({ axis: laid.best.axis, sign: laid.best.sign })
    for (const q of w.all) { expect(q.use).toBeGreaterThan(0); if (q.free && !q.posts.length) expect(q.need).toBe(0) }
    expect(w.best.free).toBe(true)
  }, 120000)
  it('a pulled bar is weakest when its layers stack along the pull', () => {
    const g = new BoxGeometry(60, 10, 10).toNonIndexed(), p = clean(new Float32Array(g.getAttribute('position').array)), mat = materialOf('pla')
    const a = setup(p, n => n[0] < -0.9, n => n[0] > 0.9, [500, 0, 0], 1)(0); a.prepare(); const r = a.solve(), w = ways(lays(p).each, r.layerPeaks, [60, 10, 10], 6000, 0)
    // Straight pull: the only difference is how much weaker the plastic is between layers.
    expect(r.layerPeaks[0] / r.layerPeaks[1]).toBeGreaterThan(mat.along / mat.between * 0.85); expect(r.layerPeaks[0] / r.layerPeaks[1]).toBeLessThan(mat.along / mat.between * 1.1)
    expect(w.best.axis).not.toBe(0)
  }, 60000)
  it('names say how the part lies', () => {
    const name = (axis: number, sign: number, size: number[]) => wayName({ axis, sign }, size)
    expect(name(0, 1, [40, 14, 62])).toBe('On its back'); expect(name(0, 1, [106, 7, 26])).toBe('On its end'); expect(name(1, 1, [40, 14, 62])).toBe('On its side')
    expect(name(2, 1, [40, 14, 62])).toBe('Upright'); expect(name(2, -1, [70, 20, 60])).toBe('Upside down'); expect(name(2, 1, [80, 80, 5])).toBe('Lying flat')
  })
  it('a fixed part gets its own three numbers', async () => {
    const s = samples[1], p = clean(s.make()), a = setup(p, s.held, s.pushed, [0, 0, -s.kg * 9.81], 1)(1, lays(p).each[1].sign); a.kit = await solids(); a.prepare(); a.solve()
    const f = a.one('rib') ?? a.one('ribs'); expect(f).toBeTruthy(); expect(f!.cases[0].layerPeaks[1]).toBe(f!.cases[0].peak); expect(f!.cases[0].layerPeaks.every(v => v > 0)).toBe(true)
  }, 120000)
})
