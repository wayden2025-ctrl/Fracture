import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { Analysis, cellAt, jobName, type Found, type Job } from '../src/engine/analyze'
import { opener, solids } from '../src/engine/cut'
import { blocks, holes } from '../src/engine/holes'
import { bounds, meshVolume } from '../src/engine/voxel'
import { samples } from '../src/engine/samples'
import { area, dxf, outline } from '../src/sketch'
import { jobOf } from '../tools/job'

const found = JSON.parse(readFileSync('src/engine/found.json', 'utf8')) as Record<string, Found>
const { solid, keep, clean: tidy } = await opener()
const bodies = (p: Float32Array) => tidy(() => keep(solid(p)).decompose().map(b => { const v = keep(b).volume(); return v }).filter(v => v > 0.01).length)!

/** Corners of the outline that stick out by more than a gentle curve. */
function tips(loops: [number, number][][]): [number, number][] {
  // Outlines run one way and holes the other, so the plastic is always on the same side.
  const out: [number, number][] = [], side = Math.sign(area(loops.reduce((x, y) => Math.abs(area(y)) > Math.abs(area(x)) ? y : x)))
  for (const l of loops) {
    const n = l.length, long = l.map((p, i) => Math.hypot(l[(i + 1) % n][0] - p[0], l[(i + 1) % n][1] - p[1]))
    // The way the line runs 0.8 mm before and after each point.
    const walk = (i: number, step: number) => { let left = 0.8, k = i; for (let m = 0; m < n; m++) { const o = (k + step + n) % n, d = long[step > 0 ? k : o]; if (d >= left) return [0, 1].map(a => l[k][a] + (l[o][a] - l[k][a]) * left / d); left -= d; k = o } return l[i] }
    for (let i = 0; i < n; i++) { const a = walk(i, -1), b = walk(i, 1), u = [l[i][0] - a[0], l[i][1] - a[1]], v = [b[0] - l[i][0], b[1] - l[i][1]]; if (Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]) * side > 0.9) out.push(l[i]) }
  }
  return out
}

// One test for each example, so they can run apart from each other.
for (const s of samples) it(`the saved fixes of the ${s.name} hold and are joined to it`, async () => {
  const job: Job = jobOf(s), saved = found[jobName(job)]; expect(saved, 'Run npm run examples').toBeTruthy()
  const a = new Analysis(job); a.kit = await solids(); a.prepare(); a.solve(); const { min, max } = bounds(job.positions), paths = holes(job.positions), lean = saved.list.find(q => q.pick === 'lean')!
  for (const q of saved.list.filter(q => q.id === 'web')) {
    const f = a.full(q.d, q.id, q.pick)!; expect(f).toBeTruthy()
    console.log(s.name, q.pick ?? '', f.peak.toFixed(2), f.grams.toFixed(2), 'g', f.pieces[0].bars!.map(b => b.carries!.map(Math.round)).join(' '))
    // Part and fix are one body, and nothing leaves the outline or blocks a screw.
    expect(bodies(f.solid!)).toBe(1)
    const b = bounds(f.patch); for (let i = 0; i < 3; i++) { expect(b.min[i]).toBeGreaterThan(min[i] - 0.05); expect(b.max[i]).toBeLessThan(max[i] + 0.05) }
    expect(paths.some(h => blocks(f.patch, h))).toBe(false)
    const z = job.layers, w = f.pieces[0], A = (z + 1) % 3, B = (z + 2) % 3, sheet = outline(f.patch, z, w.base!, w.base! + w.size, A, B), g = a.prepare()
    // Nothing hangs out: every corner of the drawing that points outward touches the part.
    const by = (x: number, y: number) => { for (const h of [0.1, 0.3, 0.5, 0.7, 0.9]) for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { const p = [0, 0, 0]; p[A] = x + i * 0.6; p[B] = y + j * 0.6; p[z] = w.base! + w.size * h; const c = cellAt(g, p[0], p[1], p[2]); if (c >= 0 && g.fill[c] > 0.2) return true } return false }
    expect(tips(sheet).length).toBeGreaterThan(1)
    for (const c of tips(sheet)) expect(by(c[0], c[1]), `${s.id} ${q.pick}: a corner at ${c.map(v => v.toFixed(1))} hangs in the air`).toBe(true)
    // The sketch, extruded, is the same plastic. Beside round walls it runs a little into the part.
    const flat = Math.abs(sheet.reduce((t, l) => t + area(l), 0)) * f.pieces[0].size, real = meshVolume(f.patch); expect(flat / real).toBeGreaterThan(0.97); expect(flat / real).toBeLessThan(2.5)
    const text = dxf([{ name: 'FIX', color: 1, loops: sheet }]); expect(text.match(/POLYLINE/g)!.length).toBe(sheet.length); expect(text.endsWith('EOF\n')).toBe(true)
    if (q.pick === 'lean') expect(f.peak).toBeLessThan(a.result.peak * 0.8)
  }
  expect(lean).toBeTruthy()
}, 120000)

it('a bar that sticks out past the part would be noticed', () => {
  // A square corner turns by 90 degrees, a round end never does.
  const square: [number, number][] = [[0, 0], [20, 0], [20, 4], [0, 4]], round = Array.from({ length: 60 }, (_, i): [number, number] => [Math.cos(i / 60 * 2 * Math.PI) * 5, Math.sin(i / 60 * 2 * Math.PI) * 5])
  expect(tips([square])).toEqual(square); expect(tips([round])).toEqual([])
  // The corner of a hole points into it, so it is not a tip.
  expect(tips([[[-10, -10], [30, -10], [30, 14], [-10, 14]], [...square].reverse()])).toHaveLength(4)
})
