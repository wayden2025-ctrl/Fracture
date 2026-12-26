import { describe, expect, it } from 'vitest'
import { Analysis, type Job } from '../src/engine/analyze'
import { breaker, feet, hardest, mass } from '../src/engine/snap'
import { clean, facePoints, subdivide, topology } from '../src/engine/mesh'
import { samples } from '../src/engine/samples'
import { bounds, meshVolume } from '../src/engine/voxel'
import { materials } from '../src/engine/materials'
import { usesFor } from '../src/uses'

const part = (n: number) => { const p = clean(samples[n].make()), topo = topology(p), { min, max } = bounds(p), size = max.map((m, a) => m - min[a]), fine = subdivide(p, Math.hypot(...size) / 90); return { p, topo, fine, size } }
const picked = (n: number, s: ReturnType<typeof part>, w: 'held' | 'pushed') => { const { topo, fine } = s, q = fine.positions, out: number[] = []; for (let t = 0; t < fine.parent.length; t++) { const o = fine.parent[t], c = [0, 1, 2].map(a => (q[t * 9 + a] + q[t * 9 + 3 + a] + q[t * 9 + 6 + a]) / 3); if (samples[n][w]([0, 1, 2].map(a => topo.normal[o * 3 + a]), c)) out.push(t) } return out }
const xyz = (q: Float32Array) => { const out = new Float32Array(q.length / 7 * 3); for (let i = 0; i < q.length / 7; i++) out.set(q.subarray(i * 7, i * 7 + 3), i * 3); return out }

describe('snap', () => {
  it('finds the direction of the hardest pull', () => {
    expect(Math.abs(hardest([0, 0, 5, 0, 0, 0])[2])).toBeCloseTo(1, 5)
    const d = hardest([0, 0, 0, 3, 0, 0]); expect(Math.abs(d[0] * d[1])).toBeCloseTo(0.5, 5); expect(d[2]).toBeCloseTo(0, 5)
    expect(Math.abs(hardest([-9, 2, 1, 0, 0, 0])[0])).toBeCloseTo(1, 5)
  })
  it('weighs a box and knows how hard it is to spin', () => {
    const f = [[0, 0, 0], [2, 0, 0], [2, 4, 0], [0, 4, 0], [0, 0, 6], [2, 0, 6], [2, 4, 6], [0, 4, 6]], t = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
    const b = mass(Float32Array.from(t.flatMap(i => f[i]))); expect(b.volume).toBeCloseTo(48, 3); expect(b.middle.map(x => Math.round(x * 1000) / 1000)).toEqual([1, 2, 3])
    expect(b.inertia[0]).toBeCloseTo(48 * (16 + 36) / 12, 2); expect(b.inertia[4]).toBeCloseTo(48 * (4 + 36) / 12, 2); expect(b.inertia[1]).toBeCloseTo(0, 3)
  })
  for (const n of [0, 1, 2, 3, 4]) it(`breaks at the weak spot: ${samples[n].name}`, async () => {
    const s = part(n), smp = samples[n], held = facePoints(s.topo, s.fine, picked(n, s, 'held')), pushed = facePoints(s.topo, s.fine, picked(n, s, 'pushed')), edge = Math.cbrt(meshVolume(s.p) / 6000) * 1.25
    const job: Job = { positions: s.p, fine: s.fine.positions, held, edge, layers: smp.layers, up: 1, cubes: 6000, print: { material: materials[0], walls: 1.26, infill: 0.2 }, loads: [{ name: 'a', pushed, force: smp.dir.map(x => x * smp.kg * 9.81) as [number, number, number] }] }
    const a = new Analysis(job); a.prepare(); a.solve(); const c = a.result.cases[0], spot = c.spots[0], q = s.fine.positions
    let near = 0, best = Infinity; for (let i = 0; i < q.length; i += 3) { const d = (q[i] - spot.at[0]) ** 2 + (q[i + 1] - spot.at[1]) ** 2 + (q[i + 2] - spot.at[2]) ** 2; if (d < best) { best = d; near = i / 3 } }
    const snap = await breaker(), t0 = performance.now(), r = snap({ part: s.p, at: spot.at, stress: Array.from(c.stress.subarray(near * 6, near * 6 + 6)), layers: spot.cause === 'layers' ? smp.layers : undefined, thick: spot.thickness, held: xyz(held), pushed: xyz(pushed), known: q, fresh: q.length / 3, edge })!
    expect(r).not.toBeNull()
    const v = meshVolume(s.p), fall = meshVolume(r.fall.p), stay = meshVolume(r.stay.p), torn = r.fall.kind.filter(k => k === 1).length
    console.log(smp.name, { ms: Math.round(performance.now() - t0), at: spot.at.map(Math.round).join(), n: r.n.map(x => x.toFixed(2)).join(), falls: `${(fall / v * 100).toFixed(0)}%`, torn, tris: [r.stay.p.length / 9, r.fall.p.length / 9].join() })
    // Nothing is lost or made up, both halves are closed, and the piece that comes off is the loaded one.
    expect((fall + stay) / v).toBeCloseTo(1, 3); expect(fall / v).toBeGreaterThan(0.02); expect(fall / v).toBeLessThan(0.95); expect(torn).toBeGreaterThan(30)
    // Every color comes from a point right beside it.
    for (let i = 0; i < r.fall.p.length / 3; i += 97) if (r.fall.kind[i] !== 1) { const o = r.fall.from.subarray(i * 3, i * 3 + 3), w = r.fall.share.subarray(i * 3, i * 3 + 3); expect(w[0] + w[1] + w[2]).toBeCloseTo(1, 4); expect(Math.hypot(...[0, 1, 2].map(k => q[o[0] * 3 + k] * w[0] + q[o[1] * 3 + k] * w[1] + q[o[2] * 3 + k] * w[2] - r.fall.p[i * 3 + k]))).toBeLessThan(Math.hypot(...s.size) * 0.006) }
    // The loose piece falls beside the other half, not through it, and finds its way home.
    const { launch } = await import('../src/tumble'), T = await import('three'), { min, max } = bounds(s.p), mid = new T.Vector3(...min.map((m, a) => (m + max[a]) / 2)), size = Math.hypot(...s.size), at = [0, 1, 2].map(a => { let t = 0; for (let i = 0; i < pushed.length; i += 7) t += pushed[i + a]; return t / (pushed.length / 7) })
    const run = (alone: boolean) => { const b = launch(alone ? { ...r, body: { ...r.body, stay: { ...r.body.stay, d: r.body.stay.d.map(() => 1e9) }, loose: { ...r.body.loose, d: r.body.loose.d.map(() => 1e9) } } } : r, smp.dir, at, mid, size, min[2] - mid.z), see = launch(r, smp.dir, at, mid, size, min[2] - mid.z); let deep = 0, time = 0, spent = 0; for (; time < 3.2 && b.still < 0.2; time += 1 / 60) { const t = performance.now(); b.step(1 / 60); spent = Math.max(spent, performance.now() - t); see.at.copy(b.at); see.turn.copy(b.turn); deep = Math.max(deep, see.overlap) } return { b, deep: deep / size, time, spent } }
    const now = run(false), before = run(true); console.log(smp.name, `overlap ${(now.deep * 100).toFixed(2)}% of its size, was ${(before.deep * 100).toFixed(2)}%`, `rest after ${now.time.toFixed(2)} s, crack open ${(now.b.open / size * 100).toFixed(0)}%`, `slowest step ${now.spent.toFixed(1)} ms`, r.body.stay.points.length / 3, r.body.loose.points.length / 3)
    // The way home used to be a straight line with a small arc.
    const home = (old: boolean) => { const see = launch(r, smp.dir, at, mid, size, min[2] - mid.z), b = old ? before.b : now.b, p = b.at.clone(), t = b.turn.clone(); let deep = 0; const start = new T.Vector3(...r.body.middle).sub(mid); for (let k = 0; k <= 1; k += 0.01) { if (old) { const o = new T.Object3D(); o.quaternion.copy(t); o.position.copy(start).negate().applyQuaternion(t).add(p).multiplyScalar(1 - k); o.position.z += Math.sin(Math.PI * k) * size * 0.1; o.quaternion.slerp(new T.Quaternion(), k); see.turn.copy(o.quaternion); see.at.copy(start).applyQuaternion(o.quaternion).add(o.position) } else { b.rewind(1 - k); see.at.copy(b.at); see.turn.copy(b.turn) } deep = Math.max(deep, see.overlap) } return deep / size }
    const back = home(false); console.log(smp.name, `on the way home ${(back * 100).toFixed(2)}%, was ${(home(true) * 100).toFixed(2)}%`); expect(back).toBeLessThan(0.02)
    expect(now.deep).toBeLessThan(0.02); expect(now.b.still).toBeGreaterThan(0)
    now.b.rewind(0); expect(now.b.at.distanceTo(new T.Vector3(...r.body.middle).sub(mid))).toBeLessThan(1e-3); expect(Math.abs(now.b.turn.w)).toBeCloseTo(1, 6)
  }, 60000)
})

describe('one-tap starting points', () => {
  const same = (a: number[], b: number[], area: Float32Array) => { const s = new Set(b), sum = (q: number[]) => q.reduce((x, t) => x + area[t], 0); return sum(a.filter(t => s.has(t))) / Math.max(sum(a), sum(b)) }
  for (const [n, id] of [[0, 'wall'], [1, 'wall'], [2, 'pull'], [3, 'hang']] as const) it(`${samples[n].name}: ${id} picks the sides a person would`, () => {
    const s = part(n), all = usesFor(s), u = all.find(q => q.id === id)!, area = topology(s.fine.positions).area
    console.log(samples[n].name, all.map(q => `${q.id} ${q.held.length}/${q.pushed.length}`).join(', '), u && [same(u.held, picked(n, s, 'held'), area), same(u.pushed, picked(n, s, 'pushed'), area)].map(x => x.toFixed(2)).join())
    expect(u).toBeTruthy(); expect(u.held.some(t => u.pushed.includes(t))).toBe(false)
    expect(same(u.held, picked(n, s, 'held'), area)).toBeGreaterThan(0.5); expect(same(u.pushed, picked(n, s, 'pushed'), area)).toBeGreaterThan(0.4)
  })
})

describe('the loose piece', () => {
  it('starts exactly where it broke off, falls, and comes to rest on the plate', async () => {
    const { Tumble } = await import('../src/tumble'), T = await import('three')
    const f = [[0, 0, 0], [20, 0, 0], [20, 10, 0], [0, 10, 0], [0, 0, 4], [20, 0, 4], [20, 10, 4], [0, 10, 4]], t = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
    const c = new T.Vector3(5, 5, 5), raw = Float32Array.from(t.flatMap(i => f[i])), p = raw.map((v, i) => v - c.getComponent(i % 3) + (i % 3 === 2 ? 30 : 0)), m = mass(p), b = new Tumble(feet(p), new T.Vector3(...m.middle), m.inertia.map(x => x / m.volume), 40, -5), o = new T.Object3D()
    const off = c.clone(); off.z -= 30; b.place(o, off); expect(o.position.clone().add(off).length()).toBeLessThan(1e-4)
    b.kick(new T.Vector3(12, 0, 30), new T.Vector3(0, 0, -20)); let s = 0; while (b.still < 0.2 && s < 6) { b.step(1 / 60); s += 1 / 60 }
    b.place(o, off); o.updateMatrixWorld(); let low = Infinity; for (let i = 0; i < raw.length; i += 3) low = Math.min(low, new T.Vector3(raw[i], raw[i + 1], raw[i + 2] - 0).applyMatrix4(o.matrixWorld).z)
    console.log('rest after', s.toFixed(2), 's, lowest', low.toFixed(2)); expect(s).toBeLessThan(3); expect(Math.abs(low + 5)).toBeLessThan(0.6)
  })
})
