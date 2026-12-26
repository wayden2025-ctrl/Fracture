import { expect, it } from 'vitest'
import * as T from 'three'
import { rise } from '../src/rise'
import { subdivide } from '../src/engine/mesh'

const tris = (g: T.BufferGeometry) => Float32Array.from(g.toNonIndexed().getAttribute('position').array)
it('a rib starts on its corner and keeps its place along it', () => {
  const p = new Float32Array([0, 3, 0, 10, 3, 0, 0, 3, 8]), { root, wait } = rise(p, p, [{ at: [0, 0, 0], edge: [0, 1, 0], arms: [[10, 0, 0], [0, 0, 10]] }])
  expect([...root]).toEqual([0, 3, 0, 0, 3, 0, 0, 3, 0]); expect([...wait]).toEqual([0, 0, 0])
})
it('each point goes to the rib it lies in, not to the nearest corner', () => {
  const big = { at: [0, 0, 0], edge: [0, 1, 0], arms: [[40, 0, 0], [0, 0, -40]] }, small = { at: [44, 0, 0], edge: [0, 1, 0], arms: [[8, 0, 0], [0, 0, -8]] }
  const p = new Float32Array([30, 1, -2, 45, 1, -1, 2, 1, -30]), { root } = rise(p, p, [small, big])
  expect([...root]).toEqual([0, 1, 0, 44, 1, 0, 0, 1, 0])
})
it('a layer rises from the nearest place on the surface, quickly', () => {
  const body = subdivide(tris(new T.SphereGeometry(20, 96, 64)), 1).positions, layer = subdivide(tris(new T.SphereGeometry(22, 64, 40, 0, 2, 0.5, 1.2)), 1.2).positions, t = performance.now(), { root, wait } = rise(layer, body, [{ at: [20, 0, 0] }]), ms = performance.now() - t
  let worst = 0; for (let i = 0; i < root.length; i += 3) { const r = Math.hypot(root[i], root[i + 1], root[i + 2]), l = Math.hypot(layer[i], layer[i + 1], layer[i + 2]), cos = (root[i] * layer[i] + root[i + 1] * layer[i + 1] + root[i + 2] * layer[i + 2]) / r / l; worst = Math.max(worst, Math.abs(r - 20), (1 - cos) * 20) }
  console.log(`${layer.length / 3} points, ${body.length / 9} triangles, ${ms.toFixed(0)} ms, worst ${worst.toFixed(3)} mm`)
  expect(worst).toBeLessThan(0.08); expect(Math.min(...wait)).toBeGreaterThanOrEqual(0); expect(Math.max(...wait)).toBeCloseTo(1, 5); expect(ms).toBeLessThan(400)
})

it('a brace starts at one end and keeps its place across the bar', () => {
  const seed = { at: [10, 0, 0], from: [0, 0, 0], to: [20, 0, 0], arms: [[1, 0, 0], [0, 0, 1], [0, 1, 0]], box: [3, 8] }, p = new Float32Array([0, 4, 1.5, 10, -4, 1.5, 20, 4, -1.5]), { root } = rise(p, p, [seed])
  expect([...root]).toEqual([0, 4, 1.5, 0, -4, 1.5, 0, 4, -1.5])
})
