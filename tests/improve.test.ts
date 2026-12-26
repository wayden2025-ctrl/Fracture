import { expect, it } from 'vitest'
import { Analysis, GOAL, type Fix } from '../src/engine/analyze'
import { solids } from '../src/engine/cut'
import { materialOf } from '../src/engine/materials'
import { clean, expand, facePoints, subdivide, topology } from '../src/engine/mesh'
import { blocks, holes } from '../src/engine/holes'
import { unheld } from '../src/engine/lay'
import { samples } from '../src/engine/samples'

const study = async (n: number, more = 1, cubes = 5000, edge = 1.8) => {
  const s = samples[n], p = clean(s.make()), m = topology(p), fine = subdivide(p, edge)
  const pick = (f: typeof s.held) => facePoints(m, fine, expand(fine, Array.from({ length: m.count }, (_, t) => t).filter(t => f([...m.normal.slice(t * 3, t * 3 + 3)], [0, 1, 2].map(a => (p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a]) / 3)))))
  const a = new Analysis({ positions: p, fine: fine.positions, held: pick(s.held), loads: [{ name: 'Load 1', pushed: pick(s.pushed), force: s.dir.map(v => v * s.kg * more * 9.81) as [number, number, number] }], print: { material: materialOf('pla'), walls: 1.26, infill: 0.2 }, layers: s.layers, cubes, edge })
  a.kit = await solids(); a.prepare(); a.solve(); return a
}
const search = async (a: Analysis) => {
  const got: Fix[] = [], tried: { peak: number; grams: number }[] = []
  await a.improve((_, s) => { if (s) tried.push(s) }, f => got.push(f))
  console.log({ was: a.result.peak.toFixed(2), tries: tried.length, got: got.map(f => `${f.pick ?? ''} ${f.id} ${f.peak.toFixed(2)} +${f.grams.toFixed(2)} g, ${f.pieces.map(q => q.id)}`) })
  return { got, tried, lean: got.find(f => f.pick === 'lean')! }
}
// Same print settings and loads as the page.
for (const n of [0, 1]) it(`least plastic: ${samples[n].name}`, async () => {
  const a = await study(n), { got, tried, lean } = await search(a)
  // It holds twice the load, and nothing else that was tried does so with less plastic.
  expect(lean.peak).toBeLessThan(GOAL * 1.1)
  const enough = tried.filter(t => t.peak <= GOAL * 0.985)
  expect(enough.length).toBeGreaterThan(1)
  expect(lean.grams).toBeLessThanOrEqual(Math.min(...enough.map(t => t.grams)) * 1.03)
  expect(lean.grams).toBeLessThan(a.result.grams * 0.35)
  // Every fix prints lying down without supports, and leaves the screw holes clear.
  const p = a.job.positions; let low = Infinity; for (let i = 1; i < p.length; i += 3) low = Math.min(low, p[i])
  for (const f of got) if (f.patch.length) {
    const { bad, all } = unheld(f.patch, { axis: 1, sign: 1 }, low, a.g.h, (x, y, z) => { const { g } = a, c = Math.floor((x - g.ox) / g.h) + g.nx * (Math.floor((y - g.oy) / g.h) + g.ny * Math.floor((z - g.oz) / g.h)); return g.fill[c] > 0.4 })
    expect(bad).toBeLessThan(3.01 + all * 0.03)
    for (const h of holes(p)) expect(blocks(f.patch, h)).toBe(false)
  }
  const strong = got.find(f => f.pick === 'strong'); if (strong) expect(strong.peak).toBeLessThan(lean.peak)
}, 100000)

it('a part pushed far past its limit still gets much stronger', async () => {
  const a = await study(0, 3), { lean } = await search(a)
  expect(lean.peak).toBeLessThan(a.result.peak * 0.65)
  expect(lean.cases[0].biggestMove).toBeLessThan(a.result.cases[0].biggestMove)
}, 100000)

it('a complex arm: the best fix is a truss working far from the crack, and it beats the obvious ones', async () => {
  const a = await study(4, 1, 7000, 2.4), { got, lean } = await search(a), p = a.job.positions, arms = lean.pieces.flatMap(q => q.bars ?? (q.id === 'wall' ? [q] : [])), crack = a.result.cases[0].spots[0].at
  expect(lean.peak).toBeLessThan(GOAL * 1.12); expect(arms.length).toBeGreaterThan(0); expect(lean.pieces.every(q => q.id === 'web' || q.id === 'wall')).toBe(true)
  // The arm that carries most stands well away from where the part cracks, which is where most people would add plastic.
  const hard = arms.reduce((m, q) => Math.abs(q.carries![0]) > Math.abs(m.carries![0]) ? q : m)
  expect(Math.min(...[0, 0.25, 0.5, 0.75, 1].map(k => Math.hypot(...crack.map((v, i) => v - hard.from![i] - (hard.to![i] - hard.from![i]) * k))))).toBeGreaterThan(12)
  // The obvious fixes are solved too. None holds as much, and more walls cost several times the plastic.
  const pad = got.find(f => f.id === 'pad'), walls = got.find(f => f.id === 'walls')!
  if (pad) expect(pad.peak).toBeGreaterThan(lean.peak * 1.2)
  expect(walls.peak).toBeGreaterThan(lean.peak * 1.2); expect(walls.grams).toBeGreaterThan(lean.grams * 2)
  expect(Math.abs(hard.carries![0])).toBeGreaterThan(20)
  let low = Infinity; for (let i = 1; i < p.length; i += 3) low = Math.min(low, p[i])
  for (const f of got) if (f.patch.length) { const { bad, all } = unheld(f.patch, { axis: 1, sign: 1 }, low, a.g.h, (x, y, z) => { const { g } = a, c = Math.floor((x - g.ox) / g.h) + g.nx * (Math.floor((y - g.oy) / g.h) + g.ny * Math.floor((z - g.oz) / g.h)); return g.fill[c] > 0.4 }); expect(bad).toBeLessThan(3.01 + all * 0.03); for (const h of holes(p)) expect(blocks(f.patch, h)).toBe(false) }
}, 160000)
