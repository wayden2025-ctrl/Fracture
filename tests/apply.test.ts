import { expect, it } from 'vitest'
import { K } from '../src/engine/element'
import { makeLevel, multiply } from '../src/engine/solve'

it('the fast cube multiply gives the same answer as the full matrix', () => {
  const L = makeLevel(4, 3, 2, Float32Array.from({ length: 24 }, (_, i) => i % 5 ? 0.3 + (i % 7) / 10 : 0), 7), N = L.nn * 3, x = Float64Array.from({ length: N }, (_, i) => Math.sin(i * 7.7)), y = new Float64Array(N), slow = new Float64Array(N)
  multiply(L, x, y)
  for (let e = 0; e < L.ne; e++) for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) slow[L.conn[e * 8 + (i / 3 | 0)] * 3 + i % 3] += L.k[e] * K[i * 24 + j] * x[L.conn[e * 8 + (j / 3 | 0)] * 3 + j % 3]
  const top = Math.max(...slow.map(Math.abs)); for (let i = 0; i < N; i++) expect(Math.abs(y[i] - slow[i]) / top).toBeLessThan(1e-12)
})
