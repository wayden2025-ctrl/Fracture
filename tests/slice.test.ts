import { describe, expect, it } from 'vitest'
import { GRID, route, where } from '../src/engine/slice'
import { layDown } from '../src/engine/lay'
import { clean } from '../src/engine/mesh'
import { samples } from '../src/engine/samples'
import { bounds } from '../src/engine/voxel'

/** The part as the page lays it on the plate. */
const lying = (n: number) => { const p = clean(samples[n].make()), { axis, sign } = layDown(p), q = new Float32Array(p.length); for (let i = 0; i < p.length; i += 3) { const z = p[i + axis] * sign, a = p[i + (axis + 1) % 3], b = p[i + (axis + 2) % 3] * sign; q[i] = a; q[i + 1] = b; q[i + 2] = z } return q }

describe('the nozzle follows the part', () => {
  for (const [n, s] of samples.entries()) it(s.name, () => {
    const p = lying(n), { min, max } = bounds(p), box = { min: [...min], max: [...max] }, d = Math.hypot(...box.max.map((v, a) => v - box.min[a])), t0 = performance.now(), r = route(p, box, d, 12), ms = performance.now() - t0, cell = r.size / GRID
    let near = 0, fresh = 0, all = 0, jump = 0, speed = 0; const N = 2400; let last = where(r, 0)
    for (let i = 0; i <= N; i++) {
      const w = where(r, i / N), step = Math.hypot(w.x - last.x, w.y - last.y); jump = Math.max(jump, step); speed += step; last = w
      let best = Infinity, close = Infinity; for (let c = 0; c < GRID * GRID; c++) { const o = c + w.pass * GRID * GRID; if (!r.inside[o]) continue; const l = Math.hypot(r.x + (c % GRID + 0.5) * cell - w.x, r.y + (Math.floor(c / GRID) + 0.5) * cell - w.y); if (l < best) best = l; if (Math.abs(r.when[o] - w.along) < 0.02) close = Math.min(close, l) }
      all++; if (best < d * 0.02) near++; if (close < d * 0.06) fresh++
    }
    console.log(s.name, { ms: Math.round(ms), passes: r.passes, over: (near / all).toFixed(3), atFront: (fresh / all).toFixed(3), route: (speed / d).toFixed(1), biggestStep: (jump / d).toFixed(4) })
    // The nozzle is over plastic nearly always, right where the new plastic appears, and it never jumps.
    // The arm is full of holes, so its nozzle has to cross more gaps.
    expect(near / all).toBeGreaterThan(s.id === 'arm' ? 0.87 : 0.9); expect(fresh / all).toBeGreaterThan(0.86); expect(jump / d).toBeLessThan(0.04)
    for (let c = 0; c < r.when.length; c++) expect(r.when[c] >= 0 && r.when[c] <= 1.0001).toBe(true)
    expect(r.heights.at(-1)).toBeCloseTo(box.max[2] - box.min[2], 4)
  }, 30000)
  it('a wide block is filled back and forth', () => {
    const c = [[0, 0, 0], [60, 0, 0], [60, 50, 0], [0, 50, 0], [0, 0, 20], [60, 0, 20], [60, 50, 20], [0, 50, 20]], f = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
    const r = route(Float32Array.from(f.flatMap(i => c[i])), { min: [0, 0, 0], max: [60, 50, 20] }, 80, 12); let turns = 0, way = 0, last = where(r, 0), side = 0
    for (let i = 1; i <= 600; i++) { const w = where(r, r.starts[1] * i / 600), v = Math.abs(w.x - last.x) > Math.abs(w.y - last.y) ? Math.sign(w.x - last.x) : Math.sign(w.y - last.y) * 0; if (v && v !== way) { turns++; way = v } side = Math.max(side, w.x); last = w }
    console.log('block', r.passes, 'passes, turns', turns); expect(r.inside.slice(0, GRID * GRID).reduce((a, b) => a + b, 0) * (r.size / GRID) ** 2).toBeCloseTo(3000, -2); expect(turns).toBeGreaterThan(4)
  })
})
