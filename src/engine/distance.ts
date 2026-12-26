/** Squared distance, in cubes, from every cube to the nearest one marked in the mask. */
export function distance2(nx: number, ny: number, nz: number, mask: (c: number) => boolean): Float32Array {
  const f = new Float32Array(nx * ny * nz), BIG = 1e9
  for (let c = 0; c < f.length; c++) f[c] = mask(c) ? 0 : BIG
  const m = Math.max(nx, ny, nz), row = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1)
  const pass = (start: number, step: number, n: number) => {
    for (let i = 0; i < n; i++) row[i] = f[start + i * step]
    let k = 0
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity
    for (let q = 1; q < n; q++) {
      let s = (row[q] + q * q - row[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k])
      while (k > 0 && s <= z[k]) { k--; s = (row[q] + q * q - row[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]) }
      v[++k] = q; z[k] = s; z[k + 1] = Infinity
    }
    k = 0
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; f[start + q * step] = (q - v[k]) ** 2 + row[v[k]] }
  }
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) pass(nx * (j + ny * k), 1, nx)
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) pass(i + nx * ny * k, nx, ny)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) pass(i + nx * j, nx * ny, nz)
  return f
}
