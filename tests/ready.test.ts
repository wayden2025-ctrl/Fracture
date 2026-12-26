import { expect, it, vi } from 'vitest'
import { prepare } from '../src/engine/ready'
import { samples } from '../src/engine/samples'
// Opening a part takes about a second, and longer on a busy computer.
vi.setConfig({ testTimeout: 30000 })

/** A model as a file might hold it: another size, and far from the middle. */
const moved = (p: Float32Array, k: number, by: number) => p.map((x, i) => x * k + by * (i % 3 + 1))
it.each([['tiny', 0.05, 900], ['huge', 12, -5000], ['as drawn', 1, 0]])('a %s file is ready to show', (_, k, by) => {
  const raw = samples[0].make(), q = prepare(moved(raw, k as number, by as number)), one = prepare(raw)
  expect([...q.p, ...q.normals, ...q.fine.positions].every(Number.isFinite)).toBe(true)
  q.size.forEach((s, a) => expect(s / (one.size[a] * (k as number))).toBeCloseTo(1, 2))
  expect(q.normals.length).toBe(q.fine.positions.length); expect(q.lines.length).toBeGreaterThan(20)
  expect(q.volume / (one.volume * (k as number) ** 3)).toBeCloseTo(1, 1); expect(q.best).toBe(one.best)
})
it('an empty file is refused in plain words', () => expect(() => prepare(new Float32Array(9))).toThrow('no solid shape'))
