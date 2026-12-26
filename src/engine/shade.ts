import { weld } from './mesh'
import { smooth } from './skin'
import type { Grid } from './voxel'

/** Directions spread evenly over a ball. */
const WAYS = Array.from({ length: 48 }, (_, i) => { const z = 1 - (2 * i + 1) / 48, r = Math.sqrt(1 - z * z), a = i * 2.399963; return [Math.cos(a) * r, Math.sin(a) * r, z] })

/** How much open sky each surface corner sees, 0 to 1. Inside corners and holes come out darker, as in a real photo. */
export function openness(g: Grid, p: Float32Array): Float32Array {
  const n = p.length / 3, first = weld(p, 1e3), out = new Float32Array(n).fill(1), normal = new Float32Array(p.length)
  for (let t = 0; t < p.length; t += 9) {
    const a = [p[t + 3] - p[t], p[t + 4] - p[t + 1], p[t + 5] - p[t + 2]], b = [p[t + 6] - p[t], p[t + 7] - p[t + 1], p[t + 8] - p[t + 2]], c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    for (let v = 0; v < 3; v++) { const o = first[t / 3 + v] * 3; normal[o] += c[0]; normal[o + 1] += c[1]; normal[o + 2] += c[2] }
  }
  const { nx, ny, nz, h, fill } = g, far = 16
  for (let i = 0; i < n; i++) {
    if (first[i] < i) { out[i] = out[first[i]]; continue }
    const o = i * 3, l = Math.hypot(normal[o], normal[o + 1], normal[o + 2]) || 1, N = [normal[o] / l, normal[o + 1] / l, normal[o + 2] / l]
    let open = 0, all = 0
    for (const w of WAYS) {
      const c = w[0] * N[0] + w[1] * N[1] + w[2] * N[2]; if (c < 0.12) continue
      all += c; let blocked = 0
      // Partly filled cubes block part of the light, so the shading has no steps.
      for (let s = 1.3; s < far && blocked < 0.98; s += 1 + s * 0.12) {
        const x = (p[o] + N[0] * h * 0.55 + w[0] * h * s - g.ox) / h - 0.5, y = (p[o + 1] + N[1] * h * 0.55 + w[1] * h * s - g.oy) / h - 0.5, z = (p[o + 2] + N[2] * h * 0.55 + w[2] * h * s - g.oz) / h - 0.5, i0 = Math.floor(x), j0 = Math.floor(y), k0 = Math.floor(z)
        if (i0 < 0 || j0 < 0 || k0 < 0 || i0 >= nx - 1 || j0 >= ny - 1 || k0 >= nz - 1) break
        const a = x - i0, b = y - j0, d = z - k0, q = i0 + nx * (j0 + ny * k0), at = (u: number) => (fill[u] * (1 - a) + fill[u + 1] * a) * (1 - b) + (fill[u + nx] * (1 - a) + fill[u + nx + 1] * a) * b
        const v = at(q) * (1 - d) + at(q + nx * ny) * d; if (v > 0.35) blocked = Math.max(blocked, Math.min(1, (v - 0.35) / 0.4) * (1 - s / far * 0.8))
      }
      open += c * (1 - blocked)
    }
    out[i] = all ? open / all : 1
  }
  return smooth(p, out, 8)
}
