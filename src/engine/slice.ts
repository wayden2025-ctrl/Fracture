/** Grid size of each layer picture. */
export const GRID = 128
/**
 * The route of the nozzle and what it leaves behind, from one plan, so the two can never disagree.
 * Lengths are in the units of the part. Each pass is one visible layer.
 */
export interface Route {
  passes: number
  /** height of the bottom of each pass above the plate, plus the top of the last one */
  heights: number[]
  /** share of the print time at which each pass begins, plus 1 */
  starts: number[]
  /** route length of each pass */
  lengths: number[]
  /** when each place in each pass gets its plastic: 0 at the start of the pass, 1 at its end */
  when: Float32Array
  /** true where a pass has plastic */
  inside: Uint8Array
  /** corner and width of the square the pictures cover */
  x: number; y: number; size: number
  /** nozzle positions at even steps in time: x, y */
  path: Float32Array
}
interface Step { x: number; y: number; t: number }

/** Where the solid is at one height. Rows are filled between the crossings of the surface. */
function section(p: Float32Array, z: number, x0: number, y0: number, cell: number): Uint8Array {
  const rows: [number, number][][] = Array.from({ length: GRID }, () => []), out = new Uint8Array(GRID * GRID)
  for (let t = 0; t < p.length; t += 9) {
    const above = [p[t + 2] > z, p[t + 5] > z, p[t + 8] > z]; if (above[0] === above[1] && above[1] === above[2]) continue
    let a: number[] | null = null, b: number[] | null = null
    for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; if (above[i] === above[j]) continue; const P = t + i * 3, Q = t + j * 3, f = (z - p[P + 2]) / (p[Q + 2] - p[P + 2]), at = [p[P] + (p[Q] - p[P]) * f, p[P + 1] + (p[Q + 1] - p[P + 1]) * f]; if (above[i]) a = at; else b = at }
    if (!a || !b || a[1] === b[1]) continue
    const way = a[1] < b[1] ? 1 : -1, [lo, hi] = way > 0 ? [a, b] : [b, a]
    for (let j = Math.max(0, Math.ceil((lo[1] - y0) / cell - 0.5)); j < GRID; j++) { const y = y0 + (j + 0.5) * cell; if (y >= hi[1]) break; rows[j].push([lo[0] + (hi[0] - lo[0]) * (y - lo[1]) / (hi[1] - lo[1]), way]) }
  }
  rows.forEach((r, j) => { r.sort((a, b) => a[0] - b[0]); let w = 0; r.forEach(([x, d], k) => { w += d; if (w !== 0 && k + 1 < r.length) for (let i = Math.max(0, Math.ceil((x - x0) / cell - 0.5)); i < GRID && x0 + (i + 0.5) * cell < r[k + 1][0]; i++) out[i + j * GRID] = 1 }) })
  return out
}

const NEAR = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]] as const
/** Distance from one place to every other, walking only over plastic. Returns the places in order. */
function walk(mask: Uint8Array, from: number, far: Float32Array): number[] {
  // Steps are 1 or 1.41, so a ring of short lists keeps the order without a heap.
  const seen: number[] = [], bins: number[][] = [[from]]; far[from] = 0
  for (let b = 0; b < bins.length; b++) for (let k = 0; k < (bins[b]?.length ?? 0); k++) {
    const c = bins[b][k]; if (Math.floor(far[c] * 4) !== b) continue
    seen.push(c); const i = c % GRID, j = (c - i) / GRID
    for (const [u, v, l] of NEAR) { const a = i + u, e = j + v, n = a + e * GRID; if (a < 0 || e < 0 || a >= GRID || e >= GRID || !mask[n] || far[n] <= far[c] + l + 1e-5) continue; far[n] = far[c] + l; (bins[Math.floor(far[n] * 4)] ??= []).push(n) }
  }
  return [...new Set(seen)]
}

/** Plan one pass: sweep along thin walls, and go back and forth over wide areas. at: where the nozzle is now. */
function pass(mask: Uint8Array, cell: number, unit: number, at: number[], x0: number, y0: number, when: Float32Array) {
  const steps: Step[] = [], X = (c: number) => x0 + (c % GRID + 0.5) * cell, Y = (c: number) => y0 + (Math.floor(c / GRID) + 0.5) * cell, W = Math.max(3, unit * 0.055 / cell), wide = unit * 0.17
  let t = 0, here = at
  const go = (x: number, y: number) => { const l = Math.hypot(x - here[0], y - here[1]); if (l > unit * 0.09) { steps.push({ x: here[0], y: here[1], t }); t += l / 3; steps.push({ x, y, t }) } here = [x, y] }
  const far = new Float32Array(GRID * GRID).fill(Infinity), used = new Uint8Array(GRID * GRID), bodies: { cells: number[]; ends: number[] }[] = []
  for (let c = 0; c < mask.length; c++) {
    if (!mask[c] || used[c]) continue
    const one = walk(mask, c, far); for (const q of one) used[q] = 1; if (one.length < 6) continue
    // The two places furthest apart, found by walking to the far end twice.
    const a = one.reduce((m, q) => far[q] > far[m] ? q : m, one[0]); for (const q of one) far[q] = Infinity
    const back = walk(mask, a, far), b = back.reduce((m, q) => far[q] > far[m] ? q : m, a); for (const q of one) far[q] = Infinity
    bodies.push({ cells: one, ends: [a, b] })
  }
  const away = (c: number) => Math.hypot(X(c) - here[0], Y(c) - here[1])
  while (bodies.length) {
    bodies.sort((p, q) => Math.min(...p.ends.map(away)) - Math.min(...q.ends.map(away)))
    const { ends } = bodies.shift()!, start = away(ends[0]) <= away(ends[1]) ? ends[0] : ends[1], cells = walk(mask, start, far), node = new Int32Array(GRID * GRID).fill(-1), band = (c: number) => Math.floor(far[c] / W), nodes: number[][] = [], next: Set<number>[] = []
    for (const c of cells) {
      if (node[c] >= 0) continue
      const id = nodes.length, list = [c]; node[c] = id
      for (let k = 0; k < list.length; k++) { const i = list[k] % GRID, j = (list[k] - i) / GRID; for (const [u, v] of NEAR) { const a = i + u, e = j + v, n = a + e * GRID; if (a >= 0 && e >= 0 && a < GRID && e < GRID && mask[n] && node[n] < 0 && band(n) === band(c)) { node[n] = id; list.push(n) } } }
      nodes.push(list); next.push(new Set())
    }
    // The two sides of a small hole are done in one sweep, so the front stays straight.
    const mid = nodes.map(l => [l.reduce((s, c) => s + X(c), 0) / l.length, l.reduce((s, c) => s + Y(c), 0) / l.length])
    for (let a = 0; a < nodes.length; a++) for (let b = a + 1; b < nodes.length && nodes[a].length; b++) if (nodes[b].length && band(nodes[a][0]) === band(nodes[b][0]) && Math.hypot(mid[a][0] - mid[b][0], mid[a][1] - mid[b][1]) < unit * 0.13) { for (const c of nodes[b]) node[c] = a; nodes[a].push(...nodes[b]); nodes[b] = [] }
    for (const c of cells) { const i = c % GRID, j = (c - i) / GRID; for (const [u, v] of NEAR) { const a = i + u, e = j + v, n = a + e * GRID; if (a >= 0 && e >= 0 && a < GRID && e < GRID && node[n] >= 0 && node[n] !== node[c]) next[node[c]].add(node[n]) } }
    // Follow each arm to its end before starting on the next one, the short ones first.
    const order: number[] = [], done = new Set<number>(), stack = [node[start]]
    while (stack.length) { const n = stack.pop()!; if (done.has(n)) continue; done.add(n); order.push(n); stack.push(...[...next[n]].filter(q => !done.has(q)).sort((p, q) => nodes[q].length - nodes[p].length)) }
    for (const n of order) {
      const l = nodes[n], cx = l.reduce((s, c) => s + X(c), 0) / l.length, cy = l.reduce((s, c) => s + Y(c), 0) / l.length, lo = band(l[0]) * W, hi = l.reduce((m, c) => Math.max(m, far[c]), 0)
      if (l.length * cell / W > wide) {
        // Wide: one stroke across, starting at the side the nozzle is already on.
        let xx = 0, xy = 0, yy = 0; for (const c of l) { const a = X(c) - cx, b = Y(c) - cy; xx += a * a; xy += a * b; yy += b * b }
        const turn = 0.5 * Math.atan2(2 * xy, xx - yy); let a = [Math.cos(turn), Math.sin(turn)]; if ((here[0] - cx) * a[0] + (here[1] - cy) * a[1] > 0) a = [-a[0], -a[1]]
        const along = l.map(c => (X(c) - cx) * a[0] + (Y(c) - cy) * a[1]), from = Math.min(...along), to = Math.max(...along), inset = Math.min(unit * 0.03, (to - from) / 3)
        go(cx + a[0] * (from + inset), cy + a[1] * (from + inset)); steps.push({ x: here[0], y: here[1], t }); l.forEach((c, k) => { when[c] = t + along[k] - from }); t += to - from; here = [cx + a[0] * (to - inset), cy + a[1] * (to - inset)]; steps.push({ x: here[0], y: here[1], t }); continue
      }
      // Thin: slide along it, in the middle of the wall.
      const run = Math.max(cell, (hi - lo) * cell), thirds = [0, 1, 2].map(k => { const q = l.filter(c => Math.min(2, Math.floor((far[c] - lo) * cell / run * 3)) === k); return q.length ? { x: q.reduce((s, c) => s + X(c), 0) / q.length, y: q.reduce((s, c) => s + Y(c), 0) / q.length, k } : null }).filter(q => q)
      go(thirds[0]!.x, thirds[0]!.y); for (const c of l) when[c] = t + (far[c] - lo) * cell
      for (const q of thirds) steps.push({ x: q!.x, y: q!.y, t: t + run * (q!.k + 0.5) / 3 }); here = [thirds.at(-1)!.x, thirds.at(-1)!.y]; t += run
    }
  }
  return { steps, length: Math.max(t, unit * 0.05), here }
}

/** Every empty place takes the time of the nearest plastic, so walls between two grid points are covered too. */
function spread(when: Float32Array, inside: Uint8Array) {
  let edge: number[] = []; const known = new Uint8Array(when.length); for (let c = 0; c < when.length; c++) if (inside[c] && when[c] >= 0) { known[c] = 1; edge.push(c) }
  while (edge.length) { const out: number[] = []; for (const c of edge) { const i = c % GRID, j = (c - i) / GRID; for (const [u, v] of NEAR) { const a = i + u, e = j + v, n = a + e * GRID; if (a >= 0 && e >= 0 && a < GRID && e < GRID && !known[n]) { known[n] = 1; when[n] = when[c]; out.push(n) } } } edge = out }
}

/** Plan the whole print. p: the part as it lies, z up. reach: how far the nozzle should travel in all, in part sizes. */
export function route(p: Float32Array, box: { min: number[]; max: number[] }, unit: number, reach: number): Route {
  const tall = box.max[2] - box.min[2], span = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1]) * 1.06, cell = span / GRID, x = (box.min[0] + box.max[0] - span) / 2, y = (box.min[1] + box.max[1] - span) / 2
  const once = (z0: number, z1: number, at: number[]) => { const inside = section(p, box.min[2] + (z0 + z1) / 2, x, y, cell), when = new Float32Array(GRID * GRID).fill(-1), q = pass(inside, cell, unit, at, x, y, when); return { inside, when, ...q } }
  // A first look at the middle tells how long a pass is, and so how many fit in the time.
  const probe = [0.1, 0.5, 0.9].reduce((s, k) => s + once(tall * k * 0.98, tall * k * 1.02, [x, y]).length, 0) / 3, passes = Math.max(4, Math.min(11, Math.round(reach * unit / probe), Math.ceil(tall / (unit * 0.012))))
  // The first pass is thinner and slower, like on a real printer.
  const first = tall / passes * 0.55, heights = [0, ...Array.from({ length: passes }, (_, i) => first + (tall - first) * i / (passes - 1))]
  const when = new Float32Array(GRID * GRID * passes), inside = new Uint8Array(GRID * GRID * passes), steps: Step[] = [], lengths: number[] = [], time: number[] = []; let at = [box.min[0], box.min[1]], total = 0
  for (let n = 0; n < passes; n++) {
    const q = once(heights[n], heights[n + 1], at), slow = n === 0 ? 1.9 : n === 1 ? 1.25 : 1, l = q.length * slow
    for (let c = 0; c < q.when.length; c++) if (q.when[c] >= 0) q.when[c] /= q.length; spread(q.when, q.inside)
    when.set(q.when, n * GRID * GRID); inside.set(q.inside, n * GRID * GRID); for (const s of q.steps) steps.push({ x: s.x, y: s.y, t: total + s.t * slow }); lengths.push(q.length); time.push(total); total += l; at = q.here
  }
  // Positions at even steps in time, then softened a little: the head has weight and takes corners in a small arc.
  const N = 3072, raw = new Float32Array(N * 2), path = new Float32Array(N * 2); let k = 0
  for (let i = 0; i < N; i++) { const t = i / (N - 1) * total; while (k < steps.length - 2 && steps[k + 1].t < t) k++; const a = steps[k], b = steps[Math.min(k + 1, steps.length - 1)], f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0; raw[i * 2] = a.x + (b.x - a.x) * f; raw[i * 2 + 1] = a.y + (b.y - a.y) * f }
  const r = Math.max(2, Math.round(unit * 0.045 / total * N)), g = Array.from({ length: r * 2 + 1 }, (_, i) => Math.exp(-(((i - r) / r) ** 2) * 3.2)), sum = g.reduce((a, b) => a + b)
  for (let i = 0; i < N; i++) for (const a of [0, 1]) { let s = 0; for (let j = -r; j <= r; j++) s += raw[Math.min(N - 1, Math.max(0, i + j)) * 2 + a] * g[j + r]; path[i * 2 + a] = s / sum }
  return { passes, heights, starts: [...time.map(t => t / total), 1], lengths, when, inside, x, y, size: span, path }
}

/** Where the print stands after this share of its time. */
export function where(r: Route, k: number) {
  const t = Math.min(1, Math.max(0, k)); let n = 0; while (n < r.passes - 1 && r.starts[n + 1] <= t) n++
  const along = (t - r.starts[n]) / (r.starts[n + 1] - r.starts[n]), M = r.path.length / 2 - 1, i = Math.min(M - 1, Math.floor(t * M)), f = t * M - i
  return { pass: n, along, x: r.path[i * 2] + (r.path[i * 2 + 2] - r.path[i * 2]) * f, y: r.path[i * 2 + 1] + (r.path[i * 2 + 3] - r.path[i * 2 + 1]) * f }
}

/** The plan as a picture for the graphics card, passes stacked: when each place gets its plastic (share of the whole time), and how deep inside the wall it is (0.5 is the edge, 1 is 8 squares in). */
export function chart(r: Route) {
  const n = GRID * GRID, out = new Float32Array(n * r.passes * 2), d = new Float32Array(n), D = Math.SQRT2
  for (let p = 0; p < r.passes; p++) {
    const from = r.starts[p], span = r.starts[p + 1] - from, m = r.inside.subarray(p * n, (p + 1) * n)
    for (const side of [1, 0]) {
      for (let c = 0; c < n; c++) d[c] = m[c] === side ? 99 : 0
      // Two sweeps give the distance to the nearest edge.
      for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) { const c = i + j * GRID; if (!d[c]) continue; let v = d[c]; if (i) v = Math.min(v, d[c - 1] + 1); if (j) { v = Math.min(v, d[c - GRID] + 1); if (i) v = Math.min(v, d[c - GRID - 1] + D); if (i < GRID - 1) v = Math.min(v, d[c - GRID + 1] + D) } d[c] = v }
      for (let j = GRID - 1; j >= 0; j--) for (let i = GRID - 1; i >= 0; i--) { const c = i + j * GRID; if (!d[c]) continue; let v = d[c]; if (i < GRID - 1) v = Math.min(v, d[c + 1] + 1); if (j < GRID - 1) { v = Math.min(v, d[c + GRID] + 1); if (i) v = Math.min(v, d[c + GRID - 1] + D); if (i < GRID - 1) v = Math.min(v, d[c + GRID + 1] + D) } d[c] = v }
      for (let c = 0; c < n; c++) if (m[c] === side) out[(p * n + c) * 2 + 1] = 0.5 + (side ? 1 : -1) * Math.min(8, d[c] - 0.5) / 16
    }
    for (let c = 0; c < n; c++) out[(p * n + c) * 2] = from + Math.min(1, r.when[p * n + c]) * span
  }
  return out
}
