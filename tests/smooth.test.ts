import * as T from 'three'
import { expect, test } from 'vitest'
import { edges, smooth } from '../src/engine/smooth'

const triangles = (g: T.BufferGeometry) => (g.index ? g.toNonIndexed() : g).getAttribute('position').array as Float32Array

test('a ball is shaded smoothly', () => {
  const p = triangles(new T.SphereGeometry(10, 48, 32)), n = smooth(p); let worst = 1
  for (let i = 0; i < p.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]); if (l > 0.5) worst = Math.min(worst, (p[i] * n[i] + p[i + 1] * n[i + 1] + p[i + 2] * n[i + 2]) / 10) }
  expect(worst).toBeGreaterThan(0.99)
})
test('a box keeps its crisp edges', () => {
  const n = smooth(triangles(new T.BoxGeometry(4, 5, 6)))
  for (let i = 0; i < n.length; i += 3) expect(Math.max(Math.abs(n[i]), Math.abs(n[i + 1]), Math.abs(n[i + 2]))).toBeCloseTo(1, 5)
})
test('a detailed part is quick', () => {
  const p = triangles(new T.TorusKnotGeometry(20, 6, 400, 60)); smooth(p); const t = performance.now(); smooth(p)
  expect(performance.now() - t).toBeLessThan(200)
})
test('edges match the known answer', () => {
  for (const g of [new T.BoxGeometry(4, 5, 6), new T.CylinderGeometry(5, 5, 12, 64), new T.ConeGeometry(4, 9, 7), new T.PlaneGeometry(4, 4, 3, 3)]) {
    const p = triangles(g), q = new T.BufferGeometry(); q.setAttribute('position', new T.BufferAttribute(p, 3))
    const known = new T.EdgesGeometry(q, 28).getAttribute('position').array, mine = edges(p, 28), name = (v: ArrayLike<number>, i: number) => [0, 1, 2].map(k => (v[i * 3 + k] + 0).toFixed(3).replace('-0.000', '0.000')).join()
    const all = (count: number, at: (i: number) => string) => Array.from({ length: count / 2 }, (_, i) => [at(i * 2), at(i * 2 + 1)].sort().join(' to ')).sort()
    expect(all(mine.length, i => name(p, mine[i]))).toEqual(all(known.length / 3, i => name(known, i)))
  }
})
