type Vec = ArrayLike<number>
/** One piece of new plastic. at: the corner or spot it belongs to. edge: the direction of the corner it fills, if it fills one. arms: its legs along both walls. */
export interface Seed { at: number[]; edge?: number[]; arms?: number[][]; /** a brace: it reaches out from one end to the other. box: its width and height */ from?: number[]; to?: number[]; box?: number[] }

/** Nearest point on a triangle. */
function onTriangle(q: Vec, p: Vec, o: number, out: number[]) {
  const ax = p[o], ay = p[o + 1], az = p[o + 2], ux = p[o + 3] - ax, uy = p[o + 4] - ay, uz = p[o + 5] - az, vx = p[o + 6] - ax, vy = p[o + 7] - ay, vz = p[o + 8] - az, x = q[0] - ax, y = q[1] - ay, z = q[2] - az
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, uq = ux * x + uy * y + uz * z, vq = vx * x + vy * y + vz * z, det = uu * vv - uv * uv
  let s = det > 1e-12 ? (vv * uq - uv * vq) / det : -1, t = det > 1e-12 ? (uu * vq - uv * uq) / det : -1
  if (s < 0 || t < 0 || s + t > 1) {
    const clamp = (k: number) => k > 0 ? Math.min(1, k) : 0, a = clamp(uq / (uu || 1)), b = clamp(vq / (vv || 1)), c = clamp((uu - uv - uq + vq) / (uu + vv - 2 * uv || 1))
    const off = (i: number, j: number) => { const X = ux * i + vx * j - x, Y = uy * i + vy * j - y, Z = uz * i + vz * j - z; return X * X + Y * Y + Z * Z }, da = off(a, 0), db = off(0, b), dc = off(1 - c, c)
    if (da <= db && da <= dc) { s = a; t = 0 } else if (db <= dc) { s = 0; t = b } else { s = 1 - c; t = c }
  }
  out[0] = ax + ux * s + vx * t; out[1] = ay + uy * s + vy * t; out[2] = az + uz * s + vz * t
  return (out[0] - q[0]) ** 2 + (out[1] - q[1]) ** 2 + (out[2] - q[2]) ** 2
}

/**
 * Where each point of the new plastic starts, so it can swell out of the part instead of popping up.
 * A rib or a rounded corner grows out of its corner. A brace reaches from one wall to the other. Everything else rises from the nearest place on the surface.
 * wait: 0 to 1, how late each point starts.
 */
export function rise(patch: Float32Array, body: Float32Array, seeds: Seed[]): { root: Float32Array; wait: Float32Array } {
  const n = patch.length / 3, root = new Float32Array(patch.length), wait = new Float32Array(n), late: number[] = []
  let far = 1e-6
  const dot = (x: Vec, y: Vec) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2]
  // Big ribs first. A point belongs to the rib whose triangle it lies in.
  const ribs = seeds.filter(q => q.edge && q.arms).map(q => ({ ...q, aa: dot(q.arms![0], q.arms![0]), bb: dot(q.arms![1], q.arms![1]), ab: dot(q.arms![0], q.arms![1]) })).sort((x, y) => y.aa * y.bb - x.aa * x.bb), only = ribs.length > 0 && seeds.every(q => q.from || q.edge), d = [0, 0, 0]
  const beams = seeds.filter(q => q.from && q.to && q.arms && q.box).map(q => ({ ...q, long: Math.hypot(...q.to!.map((v, a) => v - q.from![a])) }))
  for (let i = 0; i < n; i++) {
    const o = i * 3
    const beam = beams.find(q => { for (let a = 0; a < 3; a++) d[a] = patch[o + a] - q.from![a]; const s = dot(d, q.arms![0]); return s > -q.box![0] * 4 && s < q.long + q.box![0] * 4 && Math.abs(dot(d, q.arms![1])) < q.box![0] * 1.7 && Math.abs(dot(d, q.arms![2])) < q.box![1] * 0.5 + 0.6 })
    if (beam) { for (let a = 0; a < 3; a++) d[a] = patch[o + a] - beam.from![a]; const s = Math.max(0, dot(d, beam.arms![0])); for (let a = 0; a < 3; a++) root[o + a] = patch[o + a] - beam.arms![0][a] * s; continue }
    let home: typeof ribs[number] | undefined, least = Infinity
    for (const q of ribs) {
      for (let a = 0; a < 3; a++) d[a] = patch[o + a] - q.at[a]
      const x = dot(d, q.arms![0]), y = dot(d, q.arms![1]), det = q.aa * q.bb - q.ab * q.ab, u = (q.bb * x - q.ab * y) / det, w = (q.aa * y - q.ab * x) / det, out = Math.max(-u, -w, u + w - 1)
      if (out < 0.06) { home = q; break }
      if (only && out < least) { least = out; home = q }
    }
    if (home) { const w = [0, 1, 2].reduce((a, k) => a + (patch[o + k] - home!.at[k]) * home!.edge![k], 0); for (let a = 0; a < 3; a++) root[o + a] = home.at[a] + home.edge![a] * w }
    else { late.push(i); let best = Infinity; for (const q of seeds) if (!q.edge || only) best = Math.min(best, Math.hypot(patch[o] - q.at[0], patch[o + 1] - q.at[1], patch[o + 2] - q.at[2])); wait[i] = best < Infinity ? best : 0; far = Math.max(far, wait[i]) }
  }
  if (!late.length) return { root, wait }
  for (const i of late) wait[i] /= far

  // The surface near these points, sorted into boxes, so each point only looks close by.
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]
  for (const i of late) for (let a = 0; a < 3; a++) { const x = patch[i * 3 + a]; if (x < lo[a]) lo[a] = x; if (x > hi[a]) hi[a] = x }
  const span = Math.max(...hi.map((h, a) => h - lo[a]), 1e-3), h = span / 36, pad = span * 0.12 + h, size = lo.map((l, a) => Math.ceil((hi[a] - l + pad * 2) / h) + 1), first = new Int32Array(size[0] * size[1] * size[2]).fill(-1), next: number[] = [], tri: number[] = [], cell = (x: number, a: number) => Math.floor((x - lo[a] + pad) / h)
  for (let t = 0; t < body.length; t += 9) {
    const from = [0, 0, 0], to = [0, 0, 0]; let out = false
    for (let a = 0; a < 3; a++) { const x = body[t + a], y = body[t + 3 + a], z = body[t + 6 + a]; from[a] = Math.max(0, cell(Math.min(x, y, z), a)); to[a] = Math.min(size[a] - 1, cell(Math.max(x, y, z), a)); if (from[a] > to[a]) out = true }
    if (out) continue
    for (let x = from[0]; x <= to[0]; x++) for (let y = from[1]; y <= to[1]; y++) for (let z = from[2]; z <= to[2]; z++) { const k = x + size[0] * (y + size[1] * z); next.push(first[k]); tri.push(t); first[k] = next.length - 1 }
  }
  const known = new Map<string, number>(), seen = new Int32Array(body.length / 9).fill(-1), at = [0, 0, 0], got = [0, 0, 0], most = Math.max(...size)
  for (const i of late) {
    const o = i * 3, q = patch.subarray(o, o + 3), key = `${Math.round(q[0] * 1e3)},${Math.round(q[1] * 1e3)},${Math.round(q[2] * 1e3)}`, old = known.get(key)
    if (old !== undefined) { root.copyWithin(o, old, old + 3); continue }
    known.set(key, o); root.set(q, o)
    const c = [0, 1, 2].map(a => cell(q[a], a)); let best = Infinity
    for (let r = 0; r <= most && best > ((r - 1) * h) ** 2; r++) for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) {
      const edge = Math.abs(x) === r || Math.abs(y) === r
      for (let z = -r; z <= r; z += edge ? 1 : Math.max(1, 2 * r)) {
        const X = c[0] + x, Y = c[1] + y, Z = c[2] + z; if (X < 0 || Y < 0 || Z < 0 || X >= size[0] || Y >= size[1] || Z >= size[2]) continue
        for (let e = first[X + size[0] * (Y + size[1] * Z)]; e >= 0; e = next[e]) { const t = tri[e]; if (seen[t / 9] === i) continue; seen[t / 9] = i; const d = onTriangle(q, body, t, at); if (d < best) { best = d; got[0] = at[0]; got[1] = at[1]; got[2] = at[2] } }
      }
    }
    if (best < Infinity) root.set(got, o)
  }
  return { root, wait }
}
