import { expect, it } from 'vitest'
import { Analysis, type Fix, type Job } from '../src/engine/analyze'
import { solids } from '../src/engine/cut'
import { materialOf } from '../src/engine/materials'
import { clean, expand, facePoints, subdivide, topology } from '../src/engine/mesh'
import { samples } from '../src/engine/samples'
import { bounds, meshVolume, voxelize } from '../src/engine/voxel'

/** A sample part with its usual job, plus the space it needs. keep: which faces something else touches. */
function setup(id: string, cubes: number, more: Partial<Job> = {}, keep?: (n: number[], c: number[]) => boolean) {
  const s = samples.find(q => q.id === id)!, p = clean(s.make()), m = topology(p), edge = 2.5, fine = subdivide(p, edge)
  const pick = (f: (n: number[], c: number[]) => boolean) => facePoints(m, fine, expand(fine, Array.from({ length: m.count }, (_, t) => t).filter(t => f([0, 1, 2].map(a => m.normal[t * 3 + a]), [0, 1, 2].map(a => (p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a]) / 3)))))
  return { positions: p, fine: fine.positions, held: pick(s.held), loads: [{ name: 'Load 1', pushed: pick(s.pushed), force: s.dir.map(v => v * s.kg * 9.81) as [number, number, number] }], print: { material: materialOf('pla'), walls: 1.2, infill: 0.2 }, layers: s.layers, up: 1, cubes, edge, keep: keep && pick(keep), ...more } as Job
}
async function search(job: Job) {
  const a = new Analysis(job), out: Fix[] = []; a.kit = await solids(); a.prepare(); a.solve(); await a.improve(() => {}, f => out.push(f))
  console.log(job.room, a.result.peak.toFixed(2), out.map(f => `${f.pick ?? ''} ${f.pieces.map(q => q.id).join('+')} ${f.peak.toFixed(2)} ${f.grams.toFixed(1)} g`).join(' | '), a.refused().map(r => `${r.id}: ${r.why}`).join(', '))
  return { a, out }
}

it('fixes stay inside the outline of the part', async () => {
  const job = setup('shelf', 3500, { room: 'box' }), { a, out } = await search(job), { min, max } = bounds(job.positions)
  expect(out.length).toBeGreaterThan(0)
  for (const f of out) if (f.patch.length) { const b = bounds(f.patch); for (let i = 0; i < 3; i++) { expect(b.min[i]).toBeGreaterThan(min[i] - 0.03); expect(b.max[i]).toBeLessThan(max[i] + 0.03) } }
  expect(Math.min(...out.map(f => f.peak))).toBeLessThan(a.result.peak * 0.7)
}, 160000)

it('a shape that must not change only gets a better print', async () => {
  const { a, out } = await search(setup('hook', 3000, { room: 'same' }))
  expect(out.every(f => f.pieces.every(q => q.id === 'walls') && !f.patch.length)).toBe(true); expect(out.length).toBeGreaterThan(0)
  expect(a.lighter(null)).toBe(null); expect(a.one('rib')).toBe(null); expect(a.refused()).toEqual([])
}, 90000)

it('a fix that was in the way does not come back', async () => {
  const job = setup('shelf', 3500, { room: 'box' }), first = (await search(job)).out.find(f => f.pick === 'lean')!, { a, out } = await search({ ...job, taken: [first.patch] })
  const was = voxelize(first.patch, 0, 0, a.g)
  for (const f of out) if (f.patch.length) { const now = voxelize(f.patch, 0, 0, a.g); let both = 0; for (let c = 0; c < now.fill.length; c++) both += Math.min(now.fill[c], was.fill[c]); expect(both * a.g.h ** 3).toBeLessThan(meshVolume(first.patch) * 0.12) }
}, 170000)

it('nothing goes in front of a face that must stay clear', async () => {
  // The underside of the shelf bracket's top: something slides in there.
  const job = setup('shelf', 3500, { room: 'open' }, (n, c) => n[2] < -0.9 && c[2] > 40), { a, out } = await search(job), k = job.keep!
  expect(k.length).toBeGreaterThan(0)
  for (const f of out) if (f.patch.length) { const now = voxelize(f.patch, 0, 0, a.g), hit = new Set<number>(); for (let q = 0; q < k.length; q += 7) for (let s = 1; s < 12; s += 0.7) { const [i, j, l] = [0, 1, 2].map(x => Math.floor((k[q + x] + k[q + 3 + x] * s * a.g.h - [a.g.ox, a.g.oy, a.g.oz][x]) / a.g.h)), c = i + a.g.nx * (j + a.g.ny * l); if (a.g.fill[c] > 0.5) break; if (now.fill[c] > 0.5) hit.add(c) } expect(hit.size).toBeLessThan(4) }
}, 160000)
