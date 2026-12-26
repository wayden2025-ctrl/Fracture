import type { Way } from './engine/ways'

type V = [number, number, number]
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const AWAY = unit([0.52, -0.8, 0.46]), RIGHT = unit([0.8, 0.52, 0]), UP = cross(AWAY, RIGHT), SUN = unit([0.35, -0.55, 0.85])

/** A small picture of the part lying on the printer: its real shape, its layers, and the supports it would need. */
export function drawLaid(c: HTMLCanvasElement, p: Float32Array, w: Way) {
  const z: V = [0, 0, 0], a: V = [0, 0, 0]; z[w.axis] = w.sign; a[(w.axis + 1) % 3] = 1
  let x = a, y = cross(z, x); const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]
  const span = () => { lo.fill(1e9); hi.fill(-1e9); for (let i = 0; i < p.length; i += 3) for (const [k, e] of [x, y, z].entries()) { const v = p[i] * e[0] + p[i + 1] * e[1] + p[i + 2] * e[2]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v } }
  span(); if (hi[1] - lo[1] > (hi[0] - lo[0]) * 1.05) { const q = x; x = y; y = [-q[0], -q[1], -q[2]]; span() }
  // Drawn at twice the size and shrunk, so edges come out smooth.
  const W = c.width * 2, H = c.height * 2, size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), mid: V = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]], tall = hi[2] - lo[2], pad = size * 0.09
  // The corners of the plate and of the part decide how large it is drawn.
  const flat = (q: V): [number, number, number] => { const v: V = [q[0] - mid[0], q[1] - mid[1], q[2] - mid[2]]; return [dot(v, RIGHT), dot(v, UP), dot(v, AWAY)] }
  const hx = (hi[0] - lo[0]) / 2 + pad, hy = (hi[1] - lo[1]) / 2 + pad, plate = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => flat([mid[0] + i * hx, mid[1] + j * hy, lo[2]])), tops = plate.map(q => [q[0], q[1] + tall * UP[2]])
  const X = [...plate, ...tops].map(q => q[0]), Y = [...plate, ...tops].map(q => q[1]), x0 = (Math.min(...X) + Math.max(...X)) / 2, y0 = (Math.min(...Y) + Math.max(...Y)) / 2, s = Math.min(W * 0.94 / (Math.max(...X) - Math.min(...X)), H * 0.94 / (Math.max(...Y) - Math.min(...Y)), W * 1.15 / size)
  const px = (q: number[]) => W / 2 + (q[0] - x0) * s, py = (q: number[]) => H / 2 - (q[1] - y0) * s
  const big = document.createElement('canvas'); big.width = W; big.height = H; const g = big.getContext('2d')!
  g.beginPath(); plate.forEach((q, i) => i ? g.lineTo(px(q), py(q)) : g.moveTo(px(q), py(q))); g.closePath(); g.fillStyle = '#0c2226'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#3d6a72'; g.stroke()
  const img = g.getImageData(0, 0, W, H), near = new Float32Array(W * H).fill(-1e9), step = size / 30
  const at = (i: number): V => [dot([p[i], p[i + 1], p[i + 2]], x), dot([p[i], p[i + 1], p[i + 2]], y), dot([p[i], p[i + 1], p[i + 2]], z)]
  for (let t = 0; t < p.length; t += 9) {
    const A = at(t), B = at(t + 3), C = at(t + 6), n = unit(cross([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]])); if (dot(n, AWAY) <= 0) continue
    const [a2, b2, c2] = [A, B, C].map(flat), ax = px(a2), ay = py(a2), bx = px(b2), by = py(b2), cx = px(c2), cy = py(c2), area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(area) < 1e-6) continue
    const light = 0.5 + 0.5 * Math.max(0, dot(n, SUN)) + 0.08 * n[2], i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), i1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx))), j0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), j1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const v = ((i - ax) * (cy - ay) - (j - ay) * (cx - ax)) / area, u = ((bx - ax) * (j - ay) - (by - ay) * (i - ax)) / area; if (v < 0 || u < 0 || u + v > 1) continue
      const d = a2[2] + (b2[2] - a2[2]) * v + (c2[2] - a2[2]) * u, o = i + j * W; if (d <= near[o]) continue; near[o] = d
      const h = (A[2] + (B[2] - A[2]) * v + (C[2] - A[2]) * u - lo[2]) / step, k = light * (Math.abs(n[2]) < 0.92 && h - Math.floor(h) < 0.32 ? 0.7 : 1)
      img.data[o * 4] = 246 * k; img.data[o * 4 + 1] = 228 * k; img.data[o * 4 + 2] = 196 * k; img.data[o * 4 + 3] = 255
    }
  }
  // Supports: thin posts from the plate, or from the part below, up to the plastic that hangs.
  const seen = new Set<string>(), room = size * 0.045
  if (!w.free) for (const q of w.posts) {
    const T: V = [dot([q[0], q[1], q[2]], x), dot([q[0], q[1], q[2]], y), dot([q[0], q[1], q[2]], z)], key = `${Math.round(T[0] / room)}|${Math.round(T[1] / room)}`; if (seen.has(key)) continue; seen.add(key)
    const low = q[3] * w.sign, L = Math.max(2, Math.ceil((T[2] - low) * UP[2] * s))
    for (let k = 0; k <= L; k++) { const f = flat([T[0], T[1], low + (T[2] - low) * k / L]), i = Math.round(px(f)), j = Math.round(py(f)); for (let e = -2; e <= 2; e++) { const o = i + e + j * W; if (i + e < 0 || i + e >= W || j < 0 || j >= H || f[2] <= near[o] - step * 0.1) continue; const m = Math.abs(e) > 1 ? 0.7 : 1; img.data[o * 4] = 70 * m; img.data[o * 4 + 1] = 178 * m; img.data[o * 4 + 2] = 190 * m; img.data[o * 4 + 3] = 255 } }
  }
  g.putImageData(img, 0, 0); const out = c.getContext('2d')!; out.imageSmoothingQuality = 'high'; out.clearRect(0, 0, c.width, c.height); out.drawImage(big, 0, 0, c.width, c.height)
}
