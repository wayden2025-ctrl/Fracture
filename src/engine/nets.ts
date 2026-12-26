import type { Grid } from './voxel'

/** Smooth closed surface around a set of cubes (surface nets on a softened mask). */
export function surface(g: Grid, mask: Uint8Array): Float32Array {
  const nx = g.nx + 2, ny = g.ny + 2, nz = g.nz + 2, at = (i: number, j: number, k: number) => i + nx * (j + ny * k)
  let f = new Float32Array(nx * ny * nz)
  for (let k = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) if (mask[i + g.nx * (j + g.ny * k)]) f[at(i + 1, j + 1, k + 1)] = 1
  for (const step of [1, nx, nx * ny]) {
    const b = f.slice()
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const c = at(i, j, k); b[c] = f[c] * 0.5 + (f[c - step] + f[c + step]) * 0.25 }
    f = b
  }
  return net(f, nx, ny, nz, 0.42, [g.ox - 0.5 * g.h, g.oy - 0.5 * g.h, g.oz - 0.5 * g.h], g.h, 24)
}

/** Closed surface where a field crosses iso. Solid is above it. o: place of the first sample. */
export function net(f: Float32Array, nx: number, ny: number, nz: number, iso: number, o: number[], h: number, passes: number): Float32Array {
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k), id = new Int32Array(f.length).fill(-1), v: number[] = [], out: number[] = [], tris: number[] = []
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let x = 0, y = 0, z = 0, n = 0
    const val = (a: number, b: number, c: number) => f[at(i + a, j + b, k + c)] - iso
    const edge = (a: number[], b: number[]) => {
      const p = val(a[0], a[1], a[2]), q = val(b[0], b[1], b[2])
      if (p > 0 === q > 0) return
      const t = p / (p - q)
      x += a[0] + t * (b[0] - a[0]); y += a[1] + t * (b[1] - a[1]); z += a[2] + t * (b[2] - a[2]); n++
    }
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { edge([0, a, b], [1, a, b]); edge([a, 0, b], [a, 1, b]); edge([a, b, 0], [a, b, 1]) }
    if (!n) continue
    id[at(i, j, k)] = v.length / 3
    v.push(o[0] + (i + x / n) * h, o[1] + (j + y / n) * h, o[2] + (k + z / n) * h)
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return
    for (const q of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) tris.push(q)
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = f[at(i, j, k)] > iso
    if (s !== f[at(i + 1, j, k)] > iso) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s)
    if (s !== f[at(i, j + 1, k)] > iso) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s)
    if (s !== f[at(i, j, k + 1)] > iso) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s)
  }
  // Smooth in and back out, so lumps go but the size stays.
  const n = v.length / 3, near = Array.from({ length: n }, () => new Set<number>())
  for (let t = 0; t < tris.length; t += 3) for (let e = 0; e < 3; e++) { const a = tris[t + e], b = tris[t + (e + 1) % 3]; near[a].add(b); near[b].add(a) }
  for (let pass = 0; pass < passes; pass++) {
    const w = pass % 2 ? -0.52 : 0.5, old = v.slice()
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { let m = 0; for (const q of near[i]) m += old[q * 3 + a]; v[i * 3 + a] = old[i * 3 + a] + w * (m / near[i].size - old[i * 3 + a]) }
  }
  for (const q of tris) out.push(v[q * 3], v[q * 3 + 1], v[q * 3 + 2])
  return Float32Array.from(out)
}
