/** A block of equal cubes. fill = how much of each cube is solid, 0 to 1. */
export interface Grid {
  nx: number; ny: number; nz: number
  h: number
  ox: number; oy: number; oz: number
  fill: Float32Array
  /** stiffness next to solid plastic, when infill makes it differ from fill */
  stiff?: Float32Array
}

export const cell = (g: Grid, i: number, j: number, k: number) => i + g.nx * (j + g.ny * k)

export function meshVolume(p: ArrayLike<number>): number {
  let v = 0
  for (let i = 0; i < p.length; i += 9) {
    v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7])
      - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6])
      + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])
  }
  return Math.abs(v / 6)
}

export function bounds(p: ArrayLike<number>) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i++) {
    const a = i % 3
    if (p[i] < min[a]) min[a] = p[i]
    if (p[i] > max[a]) max[a] = p[i]
  }
  return { min, max }
}

/**
 * Turn a triangle mesh (9 numbers per triangle, mm) into cubes.
 * Rays run along Z on a finer 6x6 pattern per cube, and each ray gives exact
 * solid lengths, so thin walls keep their true thickness in the stiffness.
 */
export function voxelize(p: Float32Array, target = 40000, pad = 0, like?: Grid): Grid {
  const { min, max } = bounds(p)
  const size = max.map((m, a) => m - min[a])
  const boxVol = Math.max(size[0] * size[1] * size[2], 1e-9)
  const vol = Math.min(Math.max(meshVolume(p), boxVol * 0.002), boxVol)
  let h = Math.cbrt(vol / target)
  h = Math.max(h, Math.cbrt(boxVol / 3e6))
  if (like) h = like.h
  const n = like ? [like.nx, like.ny, like.nz] : size.map(s => Math.max(1, Math.ceil(s / h - 1e-6)) + 2 * pad)
  const o = like ? [like.ox, like.oy, like.oz] : min.map((m, a) => m - (n[a] * h - size[a]) / 2)
  const g: Grid = { nx: n[0], ny: n[1], nz: n[2], h, ox: o[0], oy: o[1], oz: o[2], fill: new Float32Array(n[0] * n[1] * n[2]) }

  const S = 6, rx = n[0] * S, ry = n[1] * S, d = h / S
  const hits: (number[] | undefined)[] = new Array(rx * ry)
  // Tiny uneven offsets stop rays from landing exactly on edges.
  const jx = d * 0.5 + d * 0.00137, jy = d * 0.5 + d * 0.00219
  for (let t = 0; t < p.length; t += 9) {
    const ax = p[t], ay = p[t + 1], az = p[t + 2], bx = p[t + 3], by = p[t + 4], bz = p[t + 5], cx = p[t + 6], cy = p[t + 7], cz = p[t + 8]
    const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (Math.abs(det) < 1e-12) continue
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - o[0] - jx) / d)), i1 = Math.min(rx - 1, Math.floor((Math.max(ax, bx, cx) - o[0] - jx) / d))
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - o[1] - jy) / d)), j1 = Math.min(ry - 1, Math.floor((Math.max(ay, by, cy) - o[1] - jy) / d))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = o[0] + jx + i * d, y = o[1] + jy + j * d
      const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / det
      const v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / det
      if (u < 0 || v < 0 || u + v > 1) continue
      ;(hits[i + rx * j] ??= []).push(az + u * (bz - az) + v * (cz - az), det > 0 ? 1 : -1)
    }
  }
  const w = 1 / (S * S)
  for (let j = 0; j < ry; j++) for (let i = 0; i < rx; i++) {
    const q = hits[i + rx * j]
    if (!q) continue
    const e: [number, number][] = []
    for (let a = 0; a < q.length; a += 2) e.push([q[a], q[a + 1]])
    e.sort((a, b) => a[0] - b[0])
    // Winding count, so overlapping shells inside one file merge correctly.
    let wind = 0, start = 0
    const flip = e[0][1] > 0 ? 1 : -1
    for (const [z, s] of e) {
      const before = wind
      wind += s * flip
      if (before === 0 && wind !== 0) start = z
      else if (before !== 0 && wind === 0) {
        const a = (start - o[2]) / h, b = (z - o[2]) / h
        const k0 = Math.max(0, Math.floor(a)), k1 = Math.min(n[2] - 1, Math.floor(b))
        const c0 = Math.floor(i / S) + n[0] * Math.floor(j / S)
        for (let k = k0; k <= k1; k++) {
          const len = Math.min(b, k + 1) - Math.max(a, k)
          if (len > 0) g.fill[c0 + n[0] * n[1] * k] += len * w
        }
      }
    }
  }
  for (let c = 0; c < g.fill.length; c++) g.fill[c] = g.fill[c] < 0.12 ? 0 : Math.min(1, g.fill[c])
  return g
}
