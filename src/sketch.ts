/** Outlines for CAD: a cut through a closed surface, straight across the way it prints, written as a DXF drawing in millimeters. */
export type Loop = [number, number][]

/** Where a flat cut at this height meets the surface, as closed loops. a and b are the two directions of the drawing. */
export function section(p: Float32Array, axis: number, height: number, a: number, b: number): Loop[] {
  // Just off the exact height, so the cut never runs along a corner.
  const z = height + 1.3e-4, name = (q: number[]) => `${Math.round(q[0] * 500)},${Math.round(q[1] * 500)}`, next = new Map<string, { at: [number, number]; to: string }[]>(), ends = new Map<string, [number, number]>()
  for (let t = 0; t < p.length; t += 9) {
    const hit: [number, number][] = []; let out = true
    for (let k = 0; k < 3; k++) { const i = t + k * 3, j = t + (k + 1) % 3 * 3, u = p[i + axis] - z, v = p[j + axis] - z; if (u < 0 === v < 0) continue; const s = u / (u - v), q: [number, number] = [p[i + a] + (p[j + a] - p[i + a]) * s, p[i + b] + (p[j + b] - p[i + b]) * s]; if (u < 0) { hit.unshift(q); out = false } else hit.push(q) }
    if (hit.length < 2 || out) continue
    const [q, r] = hit, m = name(q), n = name(r); if (m === n) continue
    ends.set(n, r); const l = next.get(m); if (l) l.push({ at: q, to: n }); else next.set(m, [{ at: q, to: n }])
  }
  const loops: Loop[] = []
  for (const [start, list] of next) while (list.length) {
    const loop: Loop = []; let at = start
    for (let i = 0; i < 1e5; i++) { const go = next.get(at)?.pop(); if (!go) break; loop.push(go.at); at = go.to; if (at === start) break }
    const tidy = straight(loop); if (at === start && tidy.length > 2 && Math.abs(area(tidy)) > 0.02) loops.push(tidy)
  }
  return loops
}
/** The outline to draw for a piece that is extruded from lo to hi. On a round part the cut is widest where the part falls away, and that is the one that leaves no gap. */
export function outline(p: Float32Array, axis: number, lo: number, hi: number, a: number, b: number): Loop[] {
  let best: Loop[] = [], most = 0
  for (const k of [0.5, 0.03, 0.25, 0.75, 0.97]) { const l = section(p, axis, lo + (hi - lo) * k, a, b), size = Math.abs(l.reduce((t, q) => t + area(q), 0)); if (size > most * 1.005) { best = l; most = size } }
  return best
}
export const area = (l: Loop) => l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0) / 2
/** Without the points that only sit on a straight line. */
function straight(l: Loop): Loop {
  let out = l
  for (let round = 0; round < 4; round++) { const n = out.length, keep = out.filter((q, i) => { const p = out[(i + n - 1) % n], r = out[(i + 1) % n], x = r[0] - p[0], y = r[1] - p[1], len = Math.hypot(x, y); return i % 2 !== round % 2 || len < 1e-6 || Math.abs((q[0] - p[0]) * y - (q[1] - p[1]) * x) / len > 0.004 }); if (keep.length === n || keep.length < 3) { if (round) break; continue } out = keep }
  return out
}

/** A plain DXF that Fusion, Onshape, SolidWorks and FreeCAD all read. Each layer holds closed outlines. */
export function dxf(layers: { name: string; color: number; loops: Loop[] }[]): string {
  const out: (string | number)[] = [0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, layers.length]
  for (const { name, color } of layers) out.push(0, 'LAYER', 2, name, 70, 0, 62, color, 6, 'CONTINUOUS')
  out.push(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES')
  for (const { name, loops } of layers) for (const l of loops) {
    out.push(0, 'POLYLINE', 8, name, 66, 1, 70, 1, 10, 0, 20, 0, 30, 0)
    for (const [x, y] of l) out.push(0, 'VERTEX', 8, name, 10, x.toFixed(4), 20, y.toFixed(4), 30, 0)
    out.push(0, 'SEQEND', 8, name)
  }
  return [...out, 0, 'ENDSEC', 0, 'EOF', ''].join('\n')
}
