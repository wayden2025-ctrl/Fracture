import { existsSync, readFileSync } from 'node:fs'
import { BoxGeometry } from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { expect, it } from 'vitest'
import { layDown, supports, unheld } from '../src/engine/lay'
import { clean } from '../src/engine/mesh'
import { samples } from '../src/engine/samples'
import { meshVolume } from '../src/engine/voxel'

const box = (x: number, y: number, z: number, at: number[]) => Float32Array.from(new BoxGeometry(x, y, z).translate(at[0], at[1], at[2]).toNonIndexed().attributes.position.array)
it('samples lie on their side and need next to no supports', () => { for (const s of samples) { const p = clean(s.make()), l = layDown(p); expect(l.axis).toBe(s.layers); expect(supports(p, l).need).toBeLessThan(meshVolume(p) * 0.03) } })
it('a table is printed upside down', () => {
  const p = clean(Float32Array.from([...box(40, 40, 4, [0, 0, 32]), ...[-1, 1].flatMap(x => [-1, 1].flatMap(y => [...box(4, 4, 30, [x * 18, y * 18, 15])]))]))
  expect(layDown(p)).toEqual({ axis: 2, sign: -1 })
})
it('new plastic may sit on the plate or on the part, but not in the air', () => {
  const up = { axis: 2, sign: 1 }, none = () => false, bad = (p: Float32Array, solid: (x: number, y: number, z: number) => boolean) => unheld(p, up, 0, 1, solid).bad
  expect(bad(box(10, 10, 4, [0, 0, 2]), none)).toBe(0); expect(bad(box(10, 10, 4, [0, 0, 12]), none)).toBeCloseTo(100); expect(bad(box(10, 10, 4, [0, 0, 12]), (_x, _y, z) => z < 10)).toBe(0)
})
it('real parts are quick to lay down', () => {
  for (const f of ['drone_frame/stl/motor_mount.stl', 'drone_frame/stl/knuckle_A.stl', 'plotter/out/stl/arm_link.stl', 'plotter/out/stl/z_gear.stl']) if (existsSync(`../${f}`)) {
    const b = readFileSync(`../${f}`), p = clean(Float32Array.from(new STLLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer).attributes.position.array)), t = performance.now(), l = layDown(p)
    console.log(f, p.length / 9, l, { ...supports(p, l) }, Math.round(performance.now() - t) + ' ms'); expect(performance.now() - t).toBeLessThan(3000)
  }
})
