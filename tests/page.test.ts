import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { meshVolume } from '../src/engine/voxel'
import { clean, lyingOn, subdivide, topology } from '../src/engine/mesh'
import { describeFaces } from '../src/faces'
import { samples } from '../src/engine/samples'
import { fusion, type FromFusion } from '../src/fusion'

afterEach(() => vi.unstubAllGlobals())
describe('page and outside links', () => {
  it('a part sent by the Fusion add-in arrives in mm with the right faces', () => {
    const w: { fusionJavaScriptHandler?: { handle(a: string, d: string): string } } = {}
    vi.stubGlobal('window', w)
    const got: FromFusion[] = []
    fusion(p => got.push(p), t => { throw new Error(t) })
    for (const [a, d] of JSON.parse(execFileSync('python3', ['-B', 'tests/fusion_fake.py', 'fusion/Fracture/Fracture.py']).toString())) expect(w.fusionJavaScriptHandler!.handle(a, d)).toBeTruthy()
    const [p] = got, fine = subdivide(clean(p.positions), 2), each = topology(fine.positions).area, area = (ids: number[]) => ids.reduce((s, t) => s + each[t], 0)
    expect(p.name).toBe('Bar'); expect(p.loads[0].kg).toBe(2)
    expect(meshVolume(p.positions)).toBeCloseTo(40 * 10 * 5, 0)
    expect(area(lyingOn(fine.positions, p.held, 0.12))).toBeCloseTo(50, 0)
    expect(area(lyingOn(fine.positions, p.loads[0].faces, 0.12))).toBeCloseTo(400, 0)
    const d = describeFaces(p.positions, topology(p.positions))
    expect(d.faces.length).toBe(6); expect(d.faces[0].text).toMatch(/flat, faces .*400 mm2/)
  }, 20000)

  it('the top of a curved arm is its own face', () => {
    const p = clean(samples[0].make()), all = describeFaces(p, topology(p)).faces.map(f => f.text)
    console.log(all.join('\n'))
    expect(all.some(t => /faces -?0,0,1;.*x 5 to|mostly faces .*,1;.*x 5 to/.test(t))).toBe(true)
  })
})
