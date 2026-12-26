// Builds the sample parts once and stores them in src/engine/sample-data.ts. Run: node tools/make-samples.mjs
import { writeFileSync } from 'node:fs'
import Module from 'manifold-3d'
const m = await Module(); m.setup()
const { Manifold: M, CrossSection: C } = m
const box = (x0, y0, z0, x1, y1, z1) => M.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0])
/** A side view (x, z) pushed out along y, centered. */
const side = (c, w) => M.extrude(c, w).translate([0, 0, -w / 2]).rotate([90, 0, 0])
const ball = r => M.sphere(r, 16)
/** Every outside edge gets a round of r. Inside corners stay sharp, as people often draw them. */
const soften = (c, w, r, plan) => { let s = side(c.offset(-r, 'Miter'), w - 2 * r); if (plan) s = s.intersect(plan); return s.minkowskiSum(ball(r)) }
/** Countersunk screw hole along +x, head side at x1. */
const screwX = (x0, x1, y, z, d, head) => M.union([M.cylinder(x1 - x0 + 2, d / 2, d / 2, 32).translate([0, 0, x0 - 1]), M.cylinder((head - d) / 2, d / 2, head / 2, 32).translate([0, 0, x1 - (head - d) / 2]), M.cylinder(2, head / 2, head / 2, 32).translate([0, 0, x1])]).rotate([0, 90, 0]).translate([0, y, z])
const arc = (x, y, r, a, b, n = 28) => Array.from({ length: n + 1 }, (_, i) => { const t = a + (b - a) * i / n; return [x + r * Math.cos(t), y + r * Math.sin(t)] })
const P = Math.PI

const bracket = () => {
  const r = 1.2, w = 24, L = new C([[[0, 0], [6, 0], [6, 54], [75, 54], [75, 60], [0, 60]]])
  // Seen from above, the end of the arm is rounded. Seen from the front, so is the foot.
  const plan = M.extrude(new C([[[-5, -w / 2 + r], [75 - 7, -w / 2 + r], ...arc(68, -w / 2 + 7, 7 - r, -P / 2, 0, 8), ...arc(68, w / 2 - 7, 7 - r, 0, P / 2, 8), [-5, w / 2 - r]]]), 100).translate([0, 0, -10])
  const front = M.extrude(new C([[[-w / 2 + r, 80], [-w / 2 + r, 7], ...arc(-w / 2 + 7, 7, 7 - r, P, P * 1.5, 8), ...arc(w / 2 - 7, 7, 7 - r, -P / 2, 0, 8), [w / 2 - r, 80]]]), 100).rotate([90, 0, 90]).translate([-10, 0, 0])
  const holeUp = x => screwX(0, 6, 0, 0, 4.2, 8).rotate([0, 90, 0]).translate([x, 0, 60])
  return soften(L, w, r, plan.intersect(front)).subtract(M.union([screwX(0, 6, 0, 11, 4.6, 9), screwX(0, 6, 0, 33, 4.6, 9), holeUp(58)]))
}
const hook = () => {
  const s = new C([[[0, 0], [5, 0], [5, 12], [28, 12], ...arc(28, 24, 12, -P / 2, 0), [40, 34], ...arc(38, 34, 2, 0, P, 16), [36, 34], ...arc(28, 24, 8, 0, -P / 2), [5, 16], [5, 62], [0, 62]]])
  return soften(s, 14, 1).subtract(M.union([screwX(0, 5, 0, 54, 4.2, 8.4), screwX(0, 5, 0, 25, 4.2, 8.4)]))
}
const link = () => {
  const a = Math.asin(6 / 13), s = new C([[...arc(0, 0, 13, a, 2 * P - a, 56), ...arc(80, 0, 13, P + a, 3 * P - a, 56)]])
  const pin = x => M.cylinder(20, 6, 6, 48, true).rotate([90, 0, 0]).translate([x, 0, 0])
  return soften(s, 7, 1).subtract(M.union([pin(0), pin(80)]))
}
/** Round all over: a bent rod with ball ends and no flat face anywhere. */
const shook = () => {
  const R = 13, r = 3.6, N = 28
  // Upper loop, a straight neck, then the lower loop the other way round.
  const line = [...arc(0, 24, R, -0.1, P, 40), ...Array.from({ length: 11 }, (_, i) => [-R, 22 - i * 2]), ...arc(-2 * R, 0, R, 0, -P - 0.1, 40)]
  const v = [], t = [], rings = []
  const add = (c, d, k, s = 0) => { const n = [-d[1], d[0]]; rings.push(v.length / 3); for (let i = 0; i < N; i++) { const a = 2 * P * i / N; v.push(c[0] + d[0] * s + n[0] * Math.cos(a) * k, Math.sin(a) * k, c[1] + d[1] * s + n[1] * Math.cos(a) * k) } }
  const dir = i => { const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] }
  const z = line.length - 1
  for (let i = 1; i < 7; i++) add(line[0], dir(0), r * Math.sin(P / 2 * i / 7), -r * Math.cos(P / 2 * i / 7))
  line.forEach((c, i) => add(c, dir(i), r))
  for (let i = 6; i > 0; i--) add(line[z], dir(z), r * Math.sin(P / 2 * i / 7), r * Math.cos(P / 2 * i / 7))
  for (let q = 0; q < rings.length - 1; q++) for (let i = 0; i < N; i++) { const a = rings[q] + i, b = rings[q] + (i + 1) % N, c = rings[q + 1] + i, d = rings[q + 1] + (i + 1) % N; t.push(a, c, b, b, c, d) }
  const s0 = v.length / 3; v.push(line[0][0] - dir(0)[0] * r, 0, line[0][1] - dir(0)[1] * r, line[z][0] + dir(z)[0] * r, 0, line[z][1] + dir(z)[1] * r)
  for (let i = 0; i < N; i++) { t.push(s0, i, (i + 1) % N); const e = rings.at(-1); t.push(s0 + 1, e + (i + 1) % N, e + i) }
  return new M(new m.Mesh({ numProp: 3, vertProperties: Float32Array.from(v), triVerts: Uint32Array.from(t) }))
}

/**
 * A drive arm the way people really draw them: a curved channel (thin floor, tall rims) from a bolted flange, over a motor mount, down to a bearing.
 * The floor sits on one side only, so the load twists the arm as well as bending it. It prints lying on the floor, without supports.
 */
const arm = () => {
  const disc = (x, y, r, n = 64) => C.circle(r, n).translate([x, y]), tube = pts => C.union(pts.slice(1).map((p, i) => C.hull([disc(pts[i][0], pts[i][1], pts[i][2], 40), disc(p[0], p[1], p[2], 40)])))
  // A smooth line through the points, with the width changing along it.
  const curve = (k, n = 9) => k.slice(0, -1).flatMap((p, i) => Array.from({ length: n }, (_, q) => { const t = q / n, a = k[Math.max(0, i - 1)], b = k[i + 1], c = k[Math.min(k.length - 1, i + 2)]; return p.map((v, d) => 0.5 * (2 * v + (b[d] - a[d]) * t + (2 * a[d] - 5 * v + 4 * b[d] - c[d]) * t * t + (3 * v - a[d] - 3 * b[d] + c[d]) * t ** 3)) })).concat([k.at(-1)])
  const up = (c, y0, y1) => M.extrude(c, y1 - y0).translate([0, 0, -y1]).rotate([90, 0, 0]), rounded = (c, r) => c.offset(r, 'Round', 2, 40).offset(-2 * r, 'Round', 2, 40).offset(r, 'Round', 2, 40)
  const neck = tube(curve([[2, 58, 13], [22, 66, 11.5], [46, 78, 10.5], [72, 76, 9.5], [94, 58, 9], [106, 36, 9], [110, 20, 9]]))
  const motor = disc(47, 77, 17), bearing = disc(110, 20, 16), flange = new C([[[0, 0], [7, 0], [7, 82], [0, 82]]])
  const plan = rounded(C.union([neck, motor, bearing, flange]), 2.5).intersect(new C([[[0, -20], [160, -20], [160, 120], [0, 120]]])), rim = plan.subtract(plan.offset(-2.8, 'Round', 2, 40))
  const clip = rounded(C.union([tube(curve([[4, 12, 3.2], [16, 11, 2.6], [27, 16, 2.4]])), disc(33, 20, 7.5)]), 1).subtract(disc(33, 20, 4.8)).subtract(new C([[[33, 21.5], [48, 21.5], [48, 28], [33, 28]]]))
  // Lightening slots follow the arm.
  const slots = C.union([tube([[17, 62, 4], [25, 66, 4]]), tube(curve([[70, 75, 3.6], [80, 70.5, 3.6], [88, 63, 3.6]])), tube([[97, 50, 3.2], [102, 41, 3.2]])])
  const body = M.union([up(plan, 0, 3), up(rim, 0, 17), up(plan.intersect(flange), 0, 26), up(bearing, 0, 20), up(motor.subtract(disc(47, 77, 13.4)), 0, 17), ...[0, 1, 2, 3].map(i => up(disc(47 + 12 * Math.cos(P / 4 + i * P / 2), 77 + 12 * Math.sin(P / 4 + i * P / 2), 3.6, 32), 0, 11)), up(clip.subtract(new C([[[-5, -5], [2, -5], [2, 40], [-5, 40]]])), 0, 9)])
  return body.subtract(M.union([up(slots, -1, 20), up(disc(110, 20, 11), 13, 30), up(disc(110, 20, 6), -1, 30), up(disc(47, 77, 6.5), -1, 30), ...[0, 1, 2, 3].map(i => up(disc(47 + 12 * Math.cos(P / 4 + i * P / 2), 77 + 12 * Math.sin(P / 4 + i * P / 2), 1.6, 20), -1, 30)), screwX(0, 7, 13, 72, 5.2, 10), screwX(0, 7, 13, 34, 5.2, 10), screwX(0, 7, 20, 10, 4.2, 8)]))
}

const out = {}
for (const [name, make] of Object.entries({ hook, bracket, link, shook, arm })) {
  let s = make(); s = s.simplify ? s.simplify(0.004) : s
  const q = s.getMesh(), n = q.numProp, count = q.vertProperties.length / n, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], q.vertProperties[i * n + a]); hi[a] = Math.max(hi[a], q.vertProperties[i * n + a]) }
  if (count > 65535) throw new Error(name)
  const v = new Uint16Array(count * 3)
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) v[i * 3 + a] = Math.round((q.vertProperties[i * n + a] - lo[a]) / 0.002)
  const b = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')
  out[name] = { lo: lo.map(x => Math.round(x * 1e4) / 1e4), v: b(v), t: b(Uint16Array.from(q.triVerts)) }
  console.log(name, String(s.status()), 'genus', s.genus(), 'tris', q.triVerts.length / 3, 'size', hi.map((h, a) => (h - lo[a]).toFixed(1)).join(' x '), 'cm3', (s.volume() / 1000).toFixed(2))
}
writeFileSync(new URL('../src/engine/sample-data.ts', import.meta.url), `// Made by tools/make-samples.mjs. Corners in steps of 0.002 mm, then triangles.\nexport const data: Record<string, { lo: number[]; v: string; t: string }> = ${JSON.stringify(out)}\n`)
