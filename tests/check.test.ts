import { expect, it, vi } from 'vitest'
import { fits, inspect, MOST, Refused, soundStl, unitOf, units } from '../src/engine/check'
import { clean, toStl } from '../src/engine/mesh'
import { CUBES, prepare } from '../src/engine/ready'
import { samples } from '../src/engine/samples'
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js'
// Opening a part takes about a second, and longer on a busy computer.
vi.setConfig({ testTimeout: 30000 })

const hook = samples[0].make(), times = (p: Float32Array, k: number) => p.map(x => x * k), beside = (p: Float32Array, by: number) => p.map((x, i) => i % 3 ? x : x + by)
const both = (...q: Float32Array[]) => Float32Array.from(q.flatMap(p => [...p]))
const why = (f: () => unknown) => { try { f() } catch (e) { if (e instanceof Refused) return e.trouble; throw e } return null }
const ids = (p: Float32Array, how: { sure?: boolean } = {}) => inspect(clean(p), CUBES, how.sure).map(n => n.id)
const box = (x: number, y: number, z: number) => { const v = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]]; return Float32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7].flatMap(i => v[i])) }

it('good parts get no warning', () => { for (const s of samples) expect(ids(s.make()), s.name).toEqual([]) })
it.each([['part.step', 'CAD file'], ['Part.F3D', 'CAD file'], ['x.gcode', 'printer code'], ['photo.JPG', 'picture'], ['all.zip', 'packed'], ['a.glb', '3D file'], ['notes.txt', 'not a 3D model'], ['noname', 'not a 3D model']])('%s is refused by its name', (name, text) => { const t = why(() => fits(name, 1000))!; expect(t.title).toContain(text); expect(t.todo).toMatch(/\.$/) })
it('empty and giant files are refused before they are read', () => { expect(why(() => fits('a.stl', 0))!.title).toContain('empty'); expect(why(() => fits('a.stl', 400e6))!.text).toContain('400 MB'); expect(fits('A.STL', 5000)).toBe('stl'); expect(fits('b.3mf', 5000)).toBe('3mf') })
it('an STL is checked against its own length', () => {
  const good = toStl([hook]); expect(why(() => soundStl(good))).toBeNull()
  expect(why(() => soundStl(good.slice(0, good.byteLength * 0.6 | 0)))!.title).toContain('cut off')
  const junk = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7919 + (i >> 3) * 31) % 251); expect(why(() => soundStl(junk.buffer))!.title).toContain('not a real STL')
  expect(why(() => soundStl(new TextEncoder().encode('<html><body>Sign in to download this file</body></html>').buffer as ArrayBuffer))!.title).toContain('not a real STL')
  expect(why(() => soundStl(new TextEncoder().encode('solid a\nfacet normal 0 0 1\nouter loop\n').buffer as ArrayBuffer))).toBeNull()
  const many = new ArrayBuffer(84 + 50 * (MOST + 1)); new DataView(many).setUint32(80, MOST + 1, true); expect(why(() => soundStl(many))!.text).toContain('400,001')
})
it('shapes that cannot be tested say why', () => {
  expect(why(() => prepare(new Float32Array(9)))!.title).toContain('no solid shape')
  expect(why(() => prepare(box(40, 20, 0).map((x, i) => i % 3 === 2 ? 0 : x)))!.title).toMatch(/flat|no solid/)
  expect(why(() => prepare(box(40, 20, 10).slice(18)))!.title).toContain('not a closed solid')
  const mixed = box(40, 20, 10); for (let i = 0; i < 3; i++) { const a = mixed[i]; mixed[i] = mixed[i + 3]; mixed[i + 3] = a } expect(why(() => prepare(mixed))!.title).toContain('not a closed solid')
})
it('a small hole is a warning, not a refusal', () => {
  // A finely divided lid with one square missing.
  const p = [...box(40, 40, 10).slice(0, 18), ...box(40, 40, 10).slice(36)], n = 12, s = 40 / n
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== 5 || j !== 5) { const [x, y] = [i * s, j * s]; p.push(x, y, 10, x + s, y, 10, x + s, y + s, 10, x, y, 10, x + s, y + s, 10, x, y + s, 10) }
  expect(inspect(Float32Array.from(p), 12000).map(q => q.id)).toEqual(['gaps'])
})
it('wrong units are noticed, and the right size is offered', () => {
  expect(ids(times(hook, 1 / 25.4))).toEqual(['small']); expect(ids(times(hook, 10))).toEqual(['large']); expect(ids(times(hook, 10), { sure: true })).toEqual(['large']); expect(ids(times(hook, 1 / 25.4), { sure: true })).toEqual([])
  const big = why(() => prepare(times(hook, 100)))!; expect(big.title).toContain('too big'); expect(big.units).toBeGreaterThan(6000); expect(units(big.units!).length).toBeGreaterThan(0)
  const tiny = why(() => prepare(times(hook, 0.001)))!; expect(tiny.title).toContain('too small'); expect(units(tiny.units!).map(u => u.name)).toContain('Meters')
  const back = prepare(times(hook, 1 / 25.4), { by: 25.4 }), one = prepare(hook); back.size.forEach((s, a) => expect(s).toBeCloseTo(one.size[a], 2)); expect(back.notes).toEqual([])
})
it('separate parts are counted, and the biggest can be kept', () => {
  const two = both(beside(times(hook, 0.5), 200), hook), q = prepare(two); expect(q.notes.map(n => n.id)).toEqual(['many']); expect(q.notes[0].title).toContain('2 separate')
  const one = prepare(two, { biggest: true }); expect(one.notes).toEqual([]); one.size.forEach((s, a) => expect(s).toBeCloseTo(prepare(hook).size[a], 3))
  expect(ids(both(hook, beside(hook, 3)))).toEqual([])
})
it('walls too thin to print are a warning', () => expect(ids(box(80, 60, 0.3))).toEqual(['thin']))
it('a 3MF says which unit it uses', async () => {
  const f = (unit: string) => zipSync({ '3D/3dmodel.model': strToU8(`<?xml version="1.0"?>\n<model ${unit} xml:lang="en-US" xmlns="x"></model>`) }).buffer as ArrayBuffer
  expect(await unitOf(f('unit="inch"'))).toBe(25.4); expect(await unitOf(f('unit="millimeter"'))).toBe(1); expect(await unitOf(f(''))).toBe(1)
})
