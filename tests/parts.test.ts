import { existsSync, readFileSync } from 'node:fs'
import { BoxGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { Analysis, GOAL, type Fix, type Print } from '../src/engine/analyze'
import { solids } from '../src/engine/cut'
import { infillStiffness, materialOf } from '../src/engine/materials'
import { clean, expand, face, facePoints, subdivide, topology, toStl } from '../src/engine/mesh'
import { samples } from '../src/engine/samples'
import { bounds, meshVolume, voxelize } from '../src/engine/voxel'

function closed(p: Float32Array) {
  const e = new Map<string, number>(), k = (i: number) => [0, 1, 2].map(a => Math.round(p[i + a] * 1e4) + 0).join()
  for (let t = 0; t < p.length; t += 9) for (let q = 0; q < 3; q++) {
    const a = k(t + q * 3), b = k(t + (q + 1) % 3 * 3)
    e.set(a + '|' + b, (e.get(a + '|' + b) ?? 0) + 1)
  }
  let bad = 0
  for (const [key, n] of e) { const [a, b] = key.split('|'); if (e.get(b + '|' + a) !== n) bad++ }
  return bad
}
const signed = (p: Float32Array) => { let v = 0; for (let i = 0; i < p.length; i += 9) v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]); return v / 6 }

const solid: Print = { material: materialOf('pla'), walls: 1.2, infill: 1 }

describe('sample parts', () => {
  for (const s of samples) it(s.name, async () => {
    const p = clean(s.make()), m = topology(p)
    expect(closed(p)).toBe(0); expect(signed(p)).toBeGreaterThan(0)
    const pick = (f: typeof s.held) => Array.from({ length: m.count }, (_, t) => t).filter(t => f([...m.normal.slice(t * 3, t * 3 + 3)], [0, 1, 2].map(a => (p[t * 9 + a] + p[t * 9 + 3 + a] + p[t * 9 + 6 + a]) / 3)))
    const fine = subdivide(p, 1.6), held = facePoints(m, fine, expand(fine, pick(s.held))), pushed = facePoints(m, fine, expand(fine, pick(s.pushed)))
    const a = new Analysis({ positions: p, fine: fine.positions, held, loads: [{ name: 'Load 1', pushed, force: s.dir.map(v => v * s.kg * 9.81) as [number, number, number] }], print: solid, layers: s.layers, up: 1, cubes: 9000, edge: 1.6 })
    a.kit = await solids()
    const g = a.prepare()
    expect(Math.abs(g.fill.reduce((x, y) => x + y, 0) * g.h ** 3 / meshVolume(p) - 1)).toBeLessThan(0.03)
    let t = performance.now()
    const r = a.solve()
    console.log(s.name, { tris: fine.parent.length, ms: Math.round(performance.now() - t), it: r.iterations, peak: r.peak.toFixed(2), layerPeaks: r.layerPeaks.map(v => v.toFixed(2)).join(), move: r.cases[0].biggestMove.toFixed(2), grams: r.grams.toFixed(1), spots: r.cases[0].spots.map(q => `${q.at.map(v => v.toFixed(0))} ${q.use.toFixed(2)} ${q.cause} t${q.thickness.toFixed(1)}`) })
    const got: (Fix | null)[] = []
    for (const f of s.id === 'arm' ? ['wall', 'pad'] as const : ['rib', 'ribs', 'corner', 'thicken', 'grow'] as const) { t = performance.now(); const x = a.one(f); got.push(x); console.log('  ', f, x ? { drop: x.drop.toFixed(2), grams: x.grams.toFixed(2), size: x.size.toFixed(1), tris: x.patch.length / 9, open: closed(x.patch), vol: signed(x.patch).toFixed(0), ms: Math.round(performance.now() - t) } : 'no gain') }
    // The search stops as soon as a part takes twice its load, so a part that starts near that needs only a small drop.
    if (r.peak > GOAL * 1.15) expect(got.some(x => x && (x.drop > 0.15 || x.peak <= GOAL))).toBe(true)
    // Parts with an inside corner can take ribs. A wide one needs two.
    if (s.id === 'hook' || s.id === 'shelf') expect(Math.max(got[0]?.drop ?? 0, got[1]?.drop ?? 0)).toBeGreaterThan(0.1)
    for (const x of got) if (x) { expect(signed(x.patch)).toBeGreaterThan(0); if (x.id === 'grow' || x.id === 'pad') expect(closed(x.patch)).toBe(0); else { expect(closed(x.solid!)).toBe(0); expect(signed(x.solid!)).toBeGreaterThan(signed(p)); expect(Math.abs(signed(x.solid!) - signed(p) - signed(x.patch)) / signed(p)).toBeLessThan(1e-3) } }
    const q = new STLLoader().parse(toStl([p, ...got.flatMap(x => x ? [x.patch] : [])]))
    expect(q.attributes.position.count).toBe(p.length / 3 + got.reduce((n, x) => n + (x ? x.patch.length / 3 : 0), 0))
  }, 90000)
})

describe('real printed parts turn into the right amount of solid', () => {
  for (const f of ['drone_frame/stl/motor_mount.stl', 'drone_frame/stl/knuckle_A.stl', 'temple_arm/out/temple_arm_hinge_left.stl', 'plotter/out/stl/arm_link.stl', 'plotter/out/stl/z_gear.stl']) {
    const path = `../${f}`
    it.skipIf(!existsSync(path))(f, () => {
      const b = readFileSync(path), p = clean(Float32Array.from(new STLLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer).attributes.position.array))
      const t = performance.now(), g = voxelize(p, 20000), ratio = g.fill.reduce((x, y) => x + y, 0) * g.h ** 3 / meshVolume(p), q = bounds(p)
      console.log(f, { tris: p.length / 9, open: closed(p), size: q.max.map((v, a) => (v - q.min[a]).toFixed(0)).join('x'), h: g.h.toFixed(2), ratio: ratio.toFixed(3), face: face(topology(p), 0).length, ms: Math.round(performance.now() - t) })
      expect(Math.abs(ratio - 1)).toBeLessThan(0.05)
    }, 30000)
  }
})

it('finds the base of a post when its whole side is pushed', () => {
  const p = clean(Float32Array.from(new BoxGeometry(8, 8, 60).translate(0, 0, 30).toNonIndexed().attributes.position.array)), m = topology(p), fine = subdivide(p, 2)
  const side = (a: number, d: number) => expand(fine, Array.from({ length: m.count }, (_, t) => t).filter(t => m.normal[t * 3 + a] * d > 0.9))
  const a = new Analysis({ positions: p, fine: fine.positions, held: facePoints(m, fine, side(2, -1)), loads: [{ name: 'Load 1', pushed: facePoints(m, fine, side(0, -1)), force: [60, 0, 0] }], print: solid, layers: 0, cubes: 6000, edge: 2 })
  a.prepare(); const r = a.solve(), byHand = 60 * 30 * 4 / (8 ** 4 / 12) / 50
  console.log({ at: r.cases[0].spots[0].at, use: r.peak, byHand })
  expect(r.cases[0].spots[0].at[2]).toBeLessThan(5)
  expect(Math.abs(r.peak / byHand - 1)).toBeLessThan(0.2)
}, 30000)

describe('new study options', () => {
  // A plain bar held at one end and pushed at the tip.
  const bar = (over: Partial<ConstructorParameters<typeof Analysis>[0]>, extra = false) => {
    const p = clean(Float32Array.from(new BoxGeometry(60, 12, 12).translate(30, 0, 0).toNonIndexed().attributes.position.array)), m = topology(p), fine = subdivide(p, 2)
    const side = (a: number, d: number) => facePoints(m, fine, expand(fine, Array.from({ length: m.count }, (_, t) => t).filter(t => m.normal[t * 3 + a] * d > 0.9)))
    const loads = [{ name: 'Down', pushed: side(0, 1), force: [0, 0, -40] as [number, number, number] }]
    if (extra) loads.push({ name: 'Sideways', pushed: side(0, 1), force: [0, 80, 0] })
    const a = new Analysis({ positions: p, fine: fine.positions, held: side(0, -1), loads, print: solid, layers: 2, cubes: 6000, edge: 2, ...over })
    a.prepare(); a.solve(); return a
  }
  it('softer plastic bends more by the ratio of stiffness', () => {
    const a = bar({}).result.cases[0], b = bar({ print: { ...solid, material: materialOf('petg') } }).result.cases[0]
    expect(b.biggestMove / a.biggestMove / (2600 / 1460)).toBeCloseTo(1, 2)
  }, 40000)
  it('infill bends like a hollow box with a weak core', () => {
    const wall = 2, d = 0.2, a = bar({}).result, b = bar({ print: { ...solid, walls: wall, infill: d } }).result
    const I = (s: number) => s ** 4 / 12, byHand = I(12) / (I(12) - I(12 - 2 * wall) * (1 - infillStiffness(d))), got = b.cases[0].biggestMove / a.cases[0].biggestMove
    const inner = 60 * 8 * 8, mass = (60 * 144 - inner + inner * d) / (60 * 144)
    console.log({ byHand, got, weightByHand: mass, weight: b.grams / a.grams })
    // The end caps are walls too, and shear adds a little, so allow some room.
    expect(got / byHand).toBeGreaterThan(0.9); expect(got / byHand).toBeLessThan(1.25)
    expect(Math.abs(b.grams / a.grams / mass - 1)).toBeLessThan(0.08)
  }, 40000)
  it('two loads are kept apart and the worse one leads', () => {
    const r = bar({}, true).result
    expect(r.worst).toBe(1); expect(r.cases[1].biggestMove / r.cases[0].biggestMove).toBeCloseTo(2, 1)
    expect(r.peak).toBe(r.cases[1].peak)
  }, 40000)
  it('a plastic budget is kept', async () => {
    const f = (await (async () => { const a = bar({}); a.kit = await solids(); return a })()).one('grow', { maxGrams: 0.6 })
    console.log(f && { grams: f.grams, drop: f.drop })
    expect(f).not.toBeNull(); expect(f!.grams).toBeLessThanOrEqual(0.62); expect(f!.grams).toBeGreaterThan(0.1)
  }, 40000)
  it('a lighter part loses plastic, stays closed and stays inside its limit', async () => {
    const a = bar({}), f = a.lighter((await solids()).cut)!
    console.log(f && { grams: f.grams, from: a.result.grams, peak: f.peak, was: a.result.peak, open: closed(f.patch), volume: signed(f.patch) / 8640 })
    expect(f.grams).toBeLessThan(-a.result.grams * 0.1); expect(f.peak).toBeLessThan(0.58)
    expect(closed(f.patch)).toBe(0); expect(signed(f.patch)).toBeLessThan(8640 * 0.92)
  }, 50000)
})
