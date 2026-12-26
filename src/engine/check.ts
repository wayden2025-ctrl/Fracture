import { weld } from './mesh'
import { bounds, meshVolume } from './voxel'

/** Share of straight lines through a part that go in and never come out, or the other way round. A closed solid has none. The worst of three directions. */
export function leaks(p: Float32Array, n = 48): number {
  const { min, max } = bounds(p); let worst = 0
  for (let a = 0; a < 3; a++) {
    const x = (a + 1) % 3, y = (a + 2) % 3, dx = (max[x] - min[x]) / n || 1, dy = (max[y] - min[y]) / n || 1, sum = new Int32Array(n * n), hit = new Uint8Array(n * n)
    // Uneven offsets, so a line hardly ever runs exactly along an edge.
    const ox = min[x] + dx * 0.50137, oy = min[y] + dy * 0.49781
    for (let t = 0; t < p.length; t += 9) {
      const ax = p[t + x], ay = p[t + y], bx = p[t + 3 + x], by = p[t + 3 + y], cx = p[t + 6 + x], cy = p[t + 6 + y], det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
      if (Math.abs(det) < 1e-12) continue
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - ox) / dx)), i1 = Math.min(n - 1, Math.floor((Math.max(ax, bx, cx) - ox) / dx)), j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - oy) / dy)), j1 = Math.min(n - 1, Math.floor((Math.max(ay, by, cy) - oy) / dy))
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const u = ((ox + i * dx - ax) * (cy - ay) - (cx - ax) * (oy + j * dy - ay)) / det, v = ((bx - ax) * (oy + j * dy - ay) - (ox + i * dx - ax) * (by - ay)) / det
        if (u >= 0 && v >= 0 && u + v <= 1) { sum[i + n * j] += det > 0 ? 1 : -1; hit[i + n * j] = 1 }
      }
    }
    let all = 0, bad = 0; for (let i = 0; i < n * n; i++) if (hit[i]) { all++; if (sum[i]) bad++ }
    if (all) worst = Math.max(worst, bad / all)
  }
  return worst
}

/** Pieces with a clear gap between them: the triangles of each, biggest first. Shells that overlap count as one. */
export function pieces(p: Float32Array): number[][] {
  const v = weld(p), up = Int32Array.from(v), top = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }
  for (let t = 0; t < v.length; t += 3) { const a = top(v[t]); up[top(v[t + 1])] = a; up[top(v[t + 2])] = a }
  const all = new Map<number, { tris: number[]; min: number[]; max: number[] }>()
  for (let t = 0; t < v.length / 3; t++) {
    const k = top(v[t * 3]); let q = all.get(k); if (!q) all.set(k, q = { tris: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] })
    q.tris.push(t); for (let i = 0; i < 9; i++) { const x = p[t * 9 + i], a = i % 3; if (x < q.min[a]) q.min[a] = x; if (x > q.max[a]) q.max[a] = x }
  }
  let list = [...all.values()]
  if (list.length > 600) return [list.flatMap(q => q.tris)]
  for (let again = true; again;) {
    again = false; const next: typeof list = []
    for (const q of list) {
      const o = next.find(o => [0, 1, 2].every(a => o.min[a] <= q.max[a] + 0.02 && q.min[a] <= o.max[a] + 0.02))
      if (!o) { next.push(q); continue }
      again = true; for (const t of q.tris) o.tris.push(t); for (let a = 0; a < 3; a++) { o.min[a] = Math.min(o.min[a], q.min[a]); o.max[a] = Math.max(o.max[a], q.max[a]) }
    }
    list = next
  }
  const size = (q: typeof list[number]) => q.max.reduce((s, m, a) => s * (m - q.min[a]), 1)
  return list.sort((a, b) => size(b) - size(a)).map(q => q.tris)
}

/** How thick the walls are on average: twice the solid, shared over the skin. */
export function thickness(p: Float32Array) {
  let skin = 0; for (let t = 0; t < p.length; t += 9) { const u = [0, 1, 2].map(a => p[t + 3 + a] - p[t + a]), w = [0, 1, 2].map(a => p[t + 6 + a] - p[t + a]); skin += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2 }
  return skin ? 2 * meshVolume(p) / skin : 0
}

export const MOST = 400000, LONGEST = 3000
/** Something in a file that the person should know. units: it may be drawn in inches or another unit. biggest: one part can be kept. */
export interface Note { id: 'small' | 'large' | 'gaps' | 'many' | 'thin'; title: string; text: string; act?: 'units' | 'biggest' }
/** Why a file cannot be tested, and what to do about it. */
export interface Trouble { title: string; text: string; todo: string; units?: number }
export class Refused extends Error { constructor(public trouble: Trouble) { super(`${trouble.title}. ${trouble.text} ${trouble.todo}`) } }
const no = (title: string, text: string, todo: string, units?: number): never => { throw new Refused({ title, text, todo, units }) }
const say = (n: number) => Number(n.toPrecision(n < 10 ? 2 : 3)).toLocaleString('en'), long = (mm: number) => mm >= 1000 ? `${say(mm / 1000)} m` : `${say(mm)} mm`

const CAD = 'step stp iges igs f3d f3z sldprt sldasm ipt iam prt x_t x_b sat catpart par 3dm scad fcstd skp dwg dxf'.split(' '), PICTURE = 'png jpg jpeg gif webp heic svg pdf bmp tif tiff'.split(' ')
/** Look at a file from the outside, before any of it is read. */
export function fits(name: string, bytes: number): 'stl' | 'obj' | '3mf' {
  const end = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  if (CAD.includes(end)) no('That is a CAD file', `Browsers cannot read .${end} files.`, 'Open it in your CAD program and export it as STL or 3MF. Then drop that here.')
  if (['gcode', 'bgcode', 'gco', 'x3g', 'ufp'].includes(end)) no('That is printer code', 'It tells a printer how to move. The shape is no longer in there.', 'Use the STL or 3MF you sliced it from.')
  if (PICTURE.includes(end)) no('That is a picture', 'A test needs the 3D shape itself.', 'Export the model from your CAD program as STL.')
  if (['zip', 'rar', '7z', 'gz'].includes(end)) no('That is a packed folder', 'The model is still inside it.', 'Unpack it first, then drop the STL, OBJ or 3MF here.')
  if (['blend', 'fbx', 'glb', 'gltf', 'dae', 'ply', 'max', 'ma', 'c4d', 'usdz', 'amf', 'wrl'].includes(end)) no('That kind of 3D file does not work here', `This site reads STL, OBJ and 3MF, not .${end}.`, 'Export it again as STL.')
  if (end !== 'stl' && end !== 'obj' && end !== '3mf') no('That is not a 3D model', 'This site reads STL, OBJ and 3MF files.', 'Most CAD programs can export STL.')
  if (!bytes) no('That file is empty', 'There is nothing in it.', 'Export it again from your CAD program.')
  if (bytes > 150e6) no('That file is too big', `It is ${say(bytes / 1e6)} MB. This site takes up to 150 MB, so your browser does not freeze.`, 'Export it with less detail, or one part at a time.')
  return end as 'stl'
}
/** An STL says in its first bytes how long it should be. Check that before trusting it. */
export function soundStl(data: ArrayBuffer) {
  const size = data.byteLength, start = new TextDecoder().decode(data.slice(0, 2000)), words = /^\s*solid/.test(start) && /facet/.test(start), n = size >= 84 ? new DataView(data).getUint32(80, true) : 0, full = 84 + 50 * n
  if (n && full === size) return crowd(n)
  if (words) return
  const d = new DataView(data), real = size >= 134 && [96, 100, 104, 108, 112, 116].every(o => { const x = d.getFloat32(o, true); return Number.isFinite(x) && Math.abs(x) < 1e6 && (x === 0 || Math.abs(x) > 1e-9) })
  if (n && real && n < 5e7 && full > size) no('That file is cut off', `It should hold ${n.toLocaleString('en')} triangles, but it ends early.`, 'Copy, download or export it again.')
  if (!n || !real || full > size) no('That is not a real STL', 'Its name ends in .stl, but the inside is something else.', 'Export it again from your CAD program as STL.')
  crowd(n)
}
const crowd = (n: number) => { if (n > MOST) no('That model has too much detail', `It has ${n.toLocaleString('en')} triangles. The most this site can test is ${MOST.toLocaleString('en')}.`, 'Export it with a lower resolution, or simplify it first.') }

/** Look at the shape itself. Throws when it cannot be tested, and otherwise tells what to watch out for. sure: the file says which unit it uses. */
export function inspect(p: Float32Array, cubes: number, sure = false): Note[] {
  crowd(p.length / 9)
  if (p.length < 36) no('There is no solid shape in that file', 'It may only hold lines, points or a sketch.', 'Export the solid body from your CAD program.')
  const { min, max } = bounds(p), size = max.map((m, a) => m - min[a]), most = Math.max(...size), out: Note[] = []
  if (Math.min(...size) < most * 2e-4) no('That shape is flat', 'It has no thickness, so it cannot be printed or tested.', 'Extrude it in your CAD program first.')
  if (most > LONGEST) no('That part is too big', `It is ${long(most)} long. This site tests parts up to ${long(LONGEST)}.`, sure ? 'Export a smaller part.' : 'If it was drawn in another unit, pick its real size.', sure ? undefined : most)
  if (most < 1) no('That part is too small', `It is ${long(most)} long, smaller than a grain of rice.`, sure ? 'Export it at its real size.' : 'It was probably drawn in another unit. Pick its real size.', sure ? undefined : most)
  const open = leaks(p)
  if (open > 0.1) no('That model is not a closed solid', 'It has large holes in its surface, or faces that point the wrong way. The site cannot tell what is plastic and what is air.', 'Repair it in your CAD program or slicer, then export it again.')
  if (open > 0.004) out.push({ id: 'gaps', title: 'The surface has small holes', text: 'The result may be wrong near them. Repair the model for a result you can trust.' })
  if (most > 500) out.push({ id: 'large', title: `This part is ${long(most)} long`, text: sure ? 'That does not fit on most printers. You can still test it.' : 'That does not fit on most printers. Is the size right?', act: sure ? undefined : 'units' })
  else if (most < 10 && !sure) out.push({ id: 'small', title: `This part is only ${long(most)} long`, text: 'It may be drawn in inches or another unit. Is the size right?', act: 'units' })
  const n = pieces(p).length
  if (n > 1) out.push({ id: 'many', title: `This file has ${n} separate parts`, text: 'This site tests one part at a time, not a whole project. Only the part that is held gets tested.', act: 'biggest' })
  const wall = thickness(p), cube = Math.max(Math.cbrt(meshVolume(p) / cubes), Math.cbrt(size[0] * size[1] * size[2] / 3e6))
  if (wall < 0.5 && most >= 10) out.push({ id: 'thin', title: `The walls are about ${long(wall)} thick`, text: 'Most printers cannot print that. The result is only a rough guess.' })
  else if (wall < cube) out.push({ id: 'thin', title: 'The walls are very thin for this size', text: 'The result is only a rough guess. Testing a smaller piece works better.' })
  return out
}
/** Sizes a part could really have, when its file was read in the wrong unit. */
export const UNITS: Record<'small' | 'large', [string, number][]> = { small: [['Inches', 25.4], ['Centimeters', 10], ['Meters', 1000]], large: [['10 times smaller', 0.1], ['25.4 times smaller', 1 / 25.4], ['1,000 times smaller', 0.001]] }
/** Which of those would make sense for a printed part. */
export const units = (most: number) => UNITS[most > 100 ? 'large' : 'small'].map(([name, by]) => ({ name, by, most: most * by })).filter(u => u.most >= 5 && u.most <= 1000)
/** How many mm one unit of a 3MF file is. Its first tag says so. */
export async function unitOf(data: ArrayBuffer): Promise<number> {
  const { unzipSync } = await import('three/addons/libs/fflate.module.js'), files = unzipSync(new Uint8Array(data), { filter: f => /^3D\/[^/]*\.model$/i.test(f.name) })
  const unit = Object.values(files).map(f => /<model[^>]*\sunit="(\w+)"/.exec(new TextDecoder().decode(f.subarray(0, 4000)))?.[1]).find(Boolean)
  return { micron: 0.001, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }[unit ?? ''] ?? 1
}
