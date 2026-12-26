import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

/**
 * The 3D printer every part is made on: an open cube of slotted aluminium bars. The head moves over the bed up top and the bed sinks as the part grows.
 * Sizes are in part diagonals, so any part fits. X is right, Y is back, Z is up and 0 is the table.
 */
const S = 3, E = 0.15, A = S / 2 - E / 2, W = 2.1, FRONT = -S / 2
/** Height of the nozzle tip above the table. */
export const NOZZLE = 1.62
const N = NOZZLE, RAIL = N + 0.74, TOP = N + 1.2, SIDE = A - 0.2, BEAM = 0.2, BZ = N + 0.5

const join = (g: T.BufferGeometry[]) => mergeGeometries(g.map(q => { const o = q.index ? q.toNonIndexed() : q; o.deleteAttribute('uv'); return o }))
const box = (x: number, y: number, z: number, at: number[], r = 0.01) => new RoundedBoxGeometry(x, y, z, 4, Math.min(r, x / 2.01, y / 2.01, z / 2.01)).translate(at[0], at[1], at[2])
const rod = (r: number, l: number, at: number[], axis: 'x' | 'y' | 'z', n = 28) => { const g = new T.CylinderGeometry(r, r, l, n); if (axis === 'x') g.rotateZ(Math.PI / 2); if (axis === 'z') g.rotateX(Math.PI / 2); return g.translate(at[0], at[1], at[2]) }
const ring = (r: number, t: number, at: number[], axis: 'x' | 'y' | 'z', n = 72) => { const g = new T.TorusGeometry(r, t, 12, n); if (axis === 'x') g.rotateY(Math.PI / 2); if (axis === 'y') g.rotateX(Math.PI / 2); return g.translate(at[0], at[1], at[2]) }
/** Rounded rectangle, as an outline or as a hole. */
function rounded<P extends T.Path>(p: P, w: number, h: number, r: number, x = 0, y = 0): P {
  const a = x - w / 2, b = x + w / 2, c = y - h / 2, d = y + h / 2
  p.moveTo(a + r, c); p.lineTo(b - r, c); p.absarc(b - r, c + r, r, -Math.PI / 2, 0, false); p.lineTo(b, d - r); p.absarc(b - r, d - r, r, 0, Math.PI / 2, false); p.lineTo(a + r, d); p.absarc(a + r, d - r, r, Math.PI / 2, Math.PI, false); p.lineTo(a, c + r); p.absarc(a + r, c + r, r, Math.PI, Math.PI * 1.5, false)
  return p
}
const plateShape = (w: number, h: number, r: number, holes: [number, number, number, number?, number?][] = []) => { const s = rounded(new T.Shape(), w, h, r); for (const [a, b, c, x, y] of holes) s.holes.push(rounded(new T.Path(), a, b, c, x, y)); return s }
const solid = (s: T.Shape, depth: number, z: number, bevel = 0.014) => new T.ExtrudeGeometry(s, { depth: depth - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 4, curveSegments: 20 }).translate(0, 0, z + bevel)
/** Turn a shape drawn flat so it stands up facing the front. */
const stand = (g: T.BufferGeometry, x: number, y: number, z: number) => g.rotateX(Math.PI / 2).translate(x, y, z)

/** A flat outline through these points with soft corners. */
function outline(p: number[][], r: number, holes: T.Path[] = []) {
  const s = new T.Shape(), n = p.length
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [p[(i + n - 1) % n], p[i], p[(i + 1) % n]], la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]), q = Math.min(r, la / 2.1, lc / 2.1)
    const x = b[0] + (a[0] - b[0]) / la * q, y = b[1] + (a[1] - b[1]) / la * q; if (i) s.lineTo(x, y); else s.moveTo(x, y)
    s.quadraticCurveTo(b[0], b[1], b[0] + (c[0] - b[0]) / lc * q, b[1] + (c[1] - b[1]) / lc * q)
  }
  s.closePath(); s.holes.push(...holes); return s
}
/** A side view, back to front and bottom to top, given a width. */
const slab = (p: number[][], r: number, wide: number, bevel = 0.012) => solid(outline(p, r), wide, -wide / 2, bevel).applyMatrix4(new T.Matrix4().makeBasis(new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1), new T.Vector3(1, 0, 0)))
/** One fan blade: swept back along its length and twisted like a real one. */
function blade(r0: number, r1: number, turn: number) {
  const g = new T.PlaneGeometry(1, 1, 10, 5), p = g.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const k = p.getX(i) + 0.5, w = p.getY(i), r = r0 + (r1 - r0) * k, a = turn + 0.62 * k * k + w * (0.74 - 0.12 * k)
    p.setXYZ(i, Math.cos(a) * r, w * 0.026 * (1.1 - 0.35 * k), Math.sin(a) * r)
  }
  g.computeVertexNormals(); return g
}
/** A lead screw: a rod with real rings down its length. */
function thread(r: number, l: number, at: number[]) {
  const n = 150, pts: T.Vector2[] = []; for (let i = 0; i <= n * 2; i++) pts.push(new T.Vector2(i % 2 ? r : r * 0.93, i / (n * 2) * l))
  return new T.LatheGeometry(pts, 18).rotateX(Math.PI / 2).translate(at[0], at[1], at[2])
}

/** An aluminium bar with the open slots of the real ones. w and h count slots: 1 by 2 is a tall bar. Its middle is at `at`. */
function bar(w: number, h: number, l: number, at: number[], axis: 'x' | 'y' | 'z') {
  const s = new T.Shape(), W = w * E, H = h * E, r = 0.012, pts: number[][] = []
  const side = (from: number[], way: number[], n: number, long: number) => {
    const inn = [-way[1], way[0]], put = (a: number, b: number) => pts.push([from[0] + way[0] * a + inn[0] * b, from[1] + way[1] * a + inn[1] * b])
    put(r, 0); for (let i = 0; i < n; i++) { const c = (i + 0.5) * E; for (const [a, b] of [[-0.046, 0], [-0.026, 0.02], [-0.026, 0.028], [-0.042, 0.028], [-0.042, 0.036], [-0.018, 0.058], [0.018, 0.058], [0.042, 0.036], [0.042, 0.028], [0.026, 0.028], [0.026, 0.02], [0.046, 0]]) put(c + a, b) } put(long - r, 0)
  }
  side([-W / 2, -H / 2], [1, 0], w, W); side([W / 2, -H / 2], [0, 1], h, H); side([W / 2, H / 2], [-1, 0], w, W); side([-W / 2, H / 2], [0, -1], h, H)
  pts.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y)); s.closePath()
  const g = new T.ExtrudeGeometry(s, { depth: l, bevelEnabled: false }).translate(0, 0, -l / 2)
  if (axis === 'x') g.applyMatrix4(new T.Matrix4().makeBasis(new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1), new T.Vector3(1, 0, 0)))
  if (axis === 'y') g.applyMatrix4(new T.Matrix4().makeBasis(new T.Vector3(-1, 0, 0), new T.Vector3(0, 0, 1), new T.Vector3(0, 1, 0)))
  return g.translate(at[0], at[1], at[2])
}
type Axis = 'x' | 'y' | 'z'
const turn = (g: T.BufferGeometry, axis: Axis, at: number[]) => { if (axis === 'x') g.rotateY(Math.PI / 2); if (axis === 'y') g.rotateX(-Math.PI / 2); return g.translate(at[0], at[1], at[2]) }
/** A button-head bolt with its six-sided socket: the head, and the dark hole in it. */
const bolt = (at: number[], axis: Axis, out: 1 | -1, r = 0.024) => {
  const g = new T.LatheGeometry([[0, r * 0.5], [r * 0.5, r * 0.5], [r * 0.52, r * 0.62], [r * 0.82, r * 0.5], [r, r * 0.12], [r, 0]].map(([a, b]) => new T.Vector2(a, b)), 28).rotateX(Math.PI / 2), hex = new T.CircleGeometry(r * 0.5, 6).translate(0, 0, r * 0.51)
  if (out < 0) { g.rotateX(Math.PI); hex.rotateX(Math.PI) } return [turn(g, axis, at), turn(hex, axis, at)]
}
/** A wheel that runs in the slot of a bar: a wide black tyre with slanted shoulders, and its bearing. */
const wheel = (at: number[], axis: Axis, r = 0.062) => [
  turn(new T.LatheGeometry([[r * 0.5, -0.032], [r * 0.82, -0.032], [r, -0.014], [r, 0.014], [r * 0.82, 0.032], [r * 0.5, 0.032]].map(([a, b]) => new T.Vector2(a, b)), 48).rotateX(Math.PI / 2), axis, at),
  rod(r * 0.52, 0.056, at, axis, 36), rod(r * 0.24, 0.074, at, axis, 6)]
/** A thumb wheel with a grip all around. */
const knob = (r: number, h: number, at: number[], axis: Axis, teeth = 22) => {
  const s = new T.Shape(); for (let i = 0; i <= teeth * 6; i++) { const a = i / (teeth * 6) * Math.PI * 2, q = r * (1 - 0.055 * Math.max(0, Math.cos(a * teeth)) ** 0.7); if (i) s.lineTo(Math.cos(a) * q, Math.sin(a) * q); else s.moveTo(q, 0) }
  return turn(solid(s, h, -h / 2, h * 0.12), axis, at)
}
const coil = (r: number, h: number, turns: number, wire: number, at: number[]) => { const p: T.Vector3[] = []; for (let i = 0; i <= turns * 16; i++) { const a = i / 16 * Math.PI * 2; p.push(new T.Vector3(Math.cos(a) * r, Math.sin(a) * r, i / (turns * 16) * h)) } return new T.TubeGeometry(new T.CatmullRomCurve3(p), turns * 16, wire, 7).translate(at[0], at[1], at[2]) }
/** A stepper motor along an axis: dark middle, bright ends, a round boss and a shaft. Returns dark and bright pieces. */
const motor = (at: number[], axis: Axis, out: 1 | -1 = 1, w = 0.27, l = 0.24) => {
  const m = (g: T.BufferGeometry) => { if (out < 0) g.rotateX(Math.PI); return turn(g, axis, at) }
  return { dark: [m(solid(plateShape(w, w, 0.03), l * 0.56, -l * 0.28, 0.004))], bright: [m(solid(plateShape(w, w, 0.045), l * 0.2, l * 0.28, 0.008)), m(solid(plateShape(w, w, 0.045), l * 0.2, -l * 0.48, 0.008)), m(rod(w * 0.24, 0.02, [0, 0, l * 0.5], 'z', 40)), m(rod(0.016, 0.14, [0, 0, l * 0.5 + 0.07], 'z', 20))] }
}
/** A flat L-shaped plate with bolts, over a corner of the frame. sx and sz point into the frame. */
const elbow = (x: number, y: number, z: number, sx: number, sz: number) => stand(solid(outline([[-E / 2, -E / 2], [0.42, -E / 2], [0.42, E / 2], [E * 1.05, E * 1.05], [E / 2, 0.42], [-E / 2, 0.42]].map(([a, b]) => [a * sx, b * sz]), 0.03), 0.02, 0, 0.005), x, y, z)

/** Textured spring steel: fine powder grain, a quiet grid and corner marks. */
function steel() {
  const c = document.createElement('canvas'), n = c.width = c.height = 2048, q = c.getContext('2d')!
  q.fillStyle = '#2b3134'; q.fillRect(0, 0, n, n)
  const grain = q.createImageData(512, 512); for (let i = 0; i < grain.data.length; i += 4) { const v = Math.random() ** 3 * 255; grain.data.set([v, v * 0.96, v * 0.9, 34], i) }
  const t = document.createElement('canvas'); t.width = t.height = 512; t.getContext('2d')!.putImageData(grain, 0, 0); q.fillStyle = q.createPattern(t, 'repeat')!; q.fillRect(0, 0, n, n)
  const m = 110, step = (n - 2 * m) / 16
  for (let i = 0; i <= 16; i++) { const at = m + i * step; q.strokeStyle = i % 8 === 0 ? '#59666a' : '#384145'; q.lineWidth = i % 8 === 0 ? 3 : 2; q.beginPath(); q.moveTo(at, m); q.lineTo(at, n - m); q.moveTo(m, at); q.lineTo(n - m, at); q.stroke() }
  q.strokeStyle = '#a9b3b4'; q.lineWidth = 6
  for (const [x, y, a, b] of [[m, m, 1, 1], [n - m, m, -1, 1], [m, n - m, 1, -1], [n - m, n - m, -1, -1]]) { q.beginPath(); q.moveTo(x + a * 70, y); q.lineTo(x, y); q.lineTo(x, y + b * 70); q.stroke() }
  const x = new T.CanvasTexture(c); x.colorSpace = T.SRGBColorSpace; x.anisotropy = 8; return x
}

/** A blurred dark square, for the shade under something heavy. */
function shade(size: number, wide: number, z: number) {
  const n = 256, c = document.createElement('canvas'); c.width = c.height = n; const q = c.getContext('2d')!, img = q.createImageData(n, n), in_ = 1 / wide
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = Math.max(0, Math.abs(i / n * 2 - 1) - in_ + 0.06), y = Math.max(0, Math.abs(j / n * 2 - 1) - in_ + 0.06), d = Math.min(1, Math.hypot(x, y) / (1 - in_ + 0.06)); img.data[(i + j * n) * 4 + 3] = (1 - d) ** 2.2 * 255 }
  q.putImageData(img, 0, 0); const m = new T.Mesh(new T.PlaneGeometry(size * wide, size * wide), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false, color: '#05090b', opacity: 0.55 })); m.position.z = z; m.renderOrder = -3; return m
}

/** A soft tube that is bent anew for each picture, its corners moved in place. */
class Hose {
  mesh: T.Mesh<T.BufferGeometry, T.Material>
  constructor(private r: number, m: T.Material, private n = 26) { this.mesh = new T.Mesh(new T.TubeGeometry(new T.LineCurve3(new T.Vector3(), new T.Vector3(0, 0, 1)), n, r, 8), m); this.mesh.frustumCulled = false }
  bend(A: number[], B: number[], C: number[], D: number[]) {
    const p = this.mesh.geometry.getAttribute('position') as T.BufferAttribute, m = this.mesh.geometry.getAttribute('normal') as T.BufferAttribute, R = this.r
    for (let i = 0; i <= this.n; i++) {
      const t = i / this.n, s = 1 - t, c = [0, 1, 2].map(a => s ** 3 * A[a] + 3 * s * s * t * B[a] + 3 * s * t * t * C[a] + t ** 3 * D[a]), g = [0, 1, 2].map(a => 3 * s * s * (B[a] - A[a]) + 6 * s * t * (C[a] - B[a]) + 3 * t * t * (D[a] - C[a])), l = Math.hypot(...g) || 1, [gx, gy, gz] = g.map(q => q / l)
      const n = Math.hypot(gy, gz) || 1, uy = gz / n, uz = -gy / n, vx = gy * uz - gz * uy, vy = -gx * uz, vz = gx * uy
      for (let j = 0; j <= 8; j++) { const a = j / 8 * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), nx = vx * sa, ny = uy * ca + vy * sa, nz = uz * ca + vz * sa; p.setXYZ(i * 9 + j, c[0] + nx * R, c[1] + ny * R, c[2] + nz * R); m.setXYZ(i * 9 + j, nx, ny, nz) }
    }
    p.needsUpdate = m.needsUpdate = true
  }
}

export class Printer {
  group = new T.Group()
  /** The steel sheet. It comes out of the printer with the part and stays under it. */
  plate = new T.Group()
  private body = new T.Group()
  private bed = new T.Group()
  private beam = new T.Group()
  private head = new T.Group()
  private fan = new T.Group()
  private gears: T.Group[] = []
  private spool = new T.Group()
  private feed: Hose; private wires: Hose
  private screen = document.createElement('canvas')
  private map = new T.CanvasTexture(this.screen)
  private told = ''
  private at = PARK
  private shade: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>[]

  constructor() {
    const std = (color: string, roughness: number, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness }), coat = (color: string, roughness: number, metalness: number, clearcoat = 0.3) => new T.MeshPhysicalMaterial({ color, roughness, metalness, clearcoat, clearcoatRoughness: 0.35 })
    const alloy = std('#59656c', 0.36, 0.7), shell = coat('#e9e4d8', 0.42, 0.05), dark = std('#23292d', 0.52, 0.2), graphite = std('#3f4a50', 0.42, 0.3), chrome = std('#e8eef0', 0.24, 0.85), silver = std('#b9c2c5', 0.32, 0.9), rubber = std('#0f1315', 0.85), orange = coat('#f0581f', 0.42, 0.1), brass = std('#f3c163', 0.3, 0.6), light = new T.MeshBasicMaterial({ color: '#fff3de' }), yellow = std('#f0bc3e', 0.4, 0.3)
    const add = (to: T.Group, m: T.Material, ...g: T.BufferGeometry[]) => { const o = new T.Mesh(join(g), m); o.receiveShadow = true; to.add(o); return o }
    const casts = (o: T.Mesh) => { o.castShadow = true; return o }, body = this.body, both = [-1, 1] as const
    // Bolts, wheels and motors are collected first, so each material is drawn once.
    const kit = () => ({ steel: [] as T.BufferGeometry[], black: [] as T.BufferGeometry[], bright: [] as T.BufferGeometry[], dark: [] as T.BufferGeometry[] })
    const bolts = (k: ReturnType<typeof kit>, axis: Axis, out: 1 | -1, r: number, ...at: number[][]) => at.forEach(p => { const [a, b] = bolt(p, axis, out, r); k.steel.push(a); k.black.push(b) })
    const wheels = (k: ReturnType<typeof kit>, axis: Axis, r: number, ...at: number[][]) => at.forEach(p => { const [a, b, c] = wheel(p, axis, r); k.black.push(a); k.bright.push(b); k.steel.push(c) })
    const motors = (k: ReturnType<typeof kit>, ...l: ReturnType<typeof motor>[]) => l.forEach(m => { k.dark.push(...m.dark); k.bright.push(...m.bright) })
    const put = (to: T.Group, k: ReturnType<typeof kit>) => { if (k.steel.length) add(to, chrome, ...k.steel); if (k.black.length) add(to, rubber, ...k.black); if (k.bright.length) add(to, silver, ...k.bright); if (k.dark.length) add(to, dark, ...k.dark) }

    // The sheet, with a tab to lift it by.
    const top = new T.ShapeGeometry(plateShape(W, W, 0.07), 10), uv = top.getAttribute('uv') as T.BufferAttribute, pos = top.getAttribute('position')
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / W + 0.5, pos.getY(i) / W + 0.5)
    const face = new T.Mesh(top, new T.MeshStandardMaterial({ map: steel(), roughness: 0.62, metalness: 0.35 })); face.receiveShadow = true; face.position.z = -0.0008
    this.plate.add(face); add(this.plate, std('#6f787b', 0.6, 0.6), solid(plateShape(W, W, 0.07), 0.014, -0.0155, 0.004), solid(plateShape(0.46, 0.16, 0.05), 0.014, -0.0155, 0.004).translate(0, -W / 2 - 0.03, 0))

    // Heated bed on four yellow springs with thumb wheels, on a frame of bars that two screws carry.
    const bedKit = kit(), corners = both.flatMap(x => both.map(y => [x * 0.9, y * 0.9]))
    add(this.bed, silver, solid(plateShape(W + 0.05, W + 0.05, 0.08), 0.045, -0.063, 0.008)); add(this.bed, yellow, ...corners.map(([x, y]) => coil(0.036, 0.15, 5, 0.0085, [x, y, -0.215])))
    add(this.bed, orange, ...corners.map(([x, y]) => knob(0.1, 0.055, [x, y, -0.41], 'z'))); add(this.bed, chrome, ...corners.map(([x, y]) => rod(0.012, 0.36, [x, y, -0.25], 'z', 16)))
    add(this.bed, alloy, ...both.map(x => bar(1, 1, 2.1, [x * 0.9, 0, -0.295], 'y')), bar(1, 1, 1.65, [0, 0.3, -0.295], 'x'), bar(1, 1, 1.65, [0, -0.62, -0.295], 'x'))
    add(this.bed, graphite, ...both.map(x => solid(outline([[0.82, 0.12], [1.13, 0.17], [1.3, 0.2], [1.3, 0.4], [1.13, 0.43], [0.82, 0.48]].map(([a, b]) => [a * x, b]), 0.05), 0.035, -0.215, 0.007)))
    add(this.bed, brass, ...both.flatMap(x => [rod(0.085, 0.02, [x * 1.17, 0.3, -0.17], 'z', 48), rod(0.05, 0.13, [x * 1.17, 0.3, -0.215], 'z', 40)])); bolts(bedKit, 'z', 1, 0.022, ...both.flatMap(x => [[x * 0.9, 0.18, -0.18], [x * 0.9, 0.42, -0.18]])); put(this.bed, bedKit)

    // The frame: posts, a deep base and a top ring, joined with bolted plates.
    const k = kit(), low = 0.26, long = S - 2 * E, tall = TOP - 0.1
    casts(add(body, alloy, ...both.flatMap(x => both.map(y => bar(1, 1, tall, [x * A, y * A, 0.1 + tall / 2], 'z'))), ...both.flatMap(s => [bar(1, 2, long, [0, s * A, low], 'x'), bar(1, 2, long, [s * A, 0, low], 'y'), bar(1, 1, long, [0, s * A, TOP - E / 2], 'x'), bar(1, 1, long, [s * A, 0, TOP - E / 2], 'y'), bar(1, 1, long, [s * A, 0, RAIL], 'y')])))
    add(body, shell, ...both.flatMap(s => [elbow(s * A, FRONT, low - E / 2, -s, 1), elbow(s * A, FRONT, TOP - E / 2, -s, -1), elbow(s * A, -FRONT + 0.02, TOP - E / 2, -s, -1)]), ...both.flatMap(x => both.map(y => solid(plateShape(E + 0.03, E + 0.03, 0.03), 0.03, TOP, 0.008).translate(x * A, y * A, 0))))
    for (const s of both) { bolts(k, 'y', -1, 0.026, ...[[0, 0], [0.13, 0], [0.33, 0], [0, 0.13], [0, 0.33]].flatMap(([a, b]) => [[s * (A - a), FRONT - 0.02, low - E / 2 + b], [s * (A - a), FRONT - 0.02, TOP - E / 2 - b]])); for (const y of both) bolts(k, 'x', s, 0.026, [s * S / 2, y * A, low - E / 2], [s * S / 2, y * A, low + E / 2], [s * S / 2, y * A, RAIL], [s * S / 2, y * A, TOP - E / 2]) }
    add(body, rubber, ...both.flatMap(x => both.map(y => rod(0.1, 0.1, [x * A, y * A, 0.05], 'z', 40))))
    // Base tray with air slots, and the power box at the back.
    add(body, dark, solid(plateShape(long + 0.02, long + 0.02, 0.04), 0.03, 0.29, 0.006), box(0.62, 0.9, 0.26, [-0.92, 0.72, 0.44], 0.03)); add(body, rubber, ...Array.from({ length: 13 }, (_, i) => box(0.5, 0.018, 0.006, [0.72, -0.1 + i * 0.05, 0.322], 0.002)), ...Array.from({ length: 11 }, (_, i) => box(0.44, 0.018, 0.006, [-0.92, 0.42 + i * 0.05, 0.572], 0.002)))
    // Two lead screws in shaft couplers, each on its own motor, and two guide rods beside them.
    add(body, chrome, ...both.map(x => thread(0.03, RAIL - 0.62, [x * 1.17, 0.3, 0.58])), ...both.map(x => rod(0.024, RAIL - 0.4, [x * 1.17, 0.12, (RAIL + 0.3) / 2], 'z')))
    motors(k, ...both.map(x => motor([x * 1.17, 0.3, 0.42], 'z', 1, 0.25, 0.22))); add(body, orange, ...both.map(x => rod(0.05, 0.13, [x * 1.17, 0.3, 0.6], 'z', 40))); add(body, graphite, ...both.map(x => box(0.16, 0.44, 0.08, [x * 1.2, 0.22, RAIL - 0.12], 0.02)))
    // The belt drive: motors at the back corners, belts beside the rails, and a tension wheel at the front of each.
    motors(k, ...both.map(x => motor([x * (A - 0.02), A - 0.02, TOP + 0.17], 'z', -1, 0.27, 0.24)))
    add(body, graphite, ...both.map(x => solid(plateShape(0.36, 0.36, 0.04), 0.03, TOP + 0.025, 0.006).translate(x * (A - 0.05), A - 0.05, 0)), ...both.map(x => box(0.13, 0.12, 0.13, [x * A, FRONT - 0.05, RAIL], 0.02)))
    add(body, orange, ...both.map(x => knob(0.085, 0.07, [x * A, FRONT - 0.145, RAIL], 'y')))
    add(body, rubber, ...both.flatMap(x => both.map(z => box(0.034, 2.62, 0.008, [x * (A - 0.13), 0, RAIL + z * 0.036], 0.002)))); add(body, chrome, ...both.flatMap(x => both.map(y => rod(0.045, 0.05, [x * (A - 0.13), y * 1.3, RAIL], 'x', 40))))
    // A row of light under the top bar.
    add(body, graphite, box(2.3, 0.07, 0.03, [0, -A, TOP - E - 0.016], 0.008)); add(body, light, box(2.2, 0.045, 0.012, [0, -A, TOP - E - 0.034], 0.004)).receiveShadow = false
    put(body, k)

    // The tilted screen with its control wheel, low on the right.
    this.screen.width = 640; this.screen.height = 360; this.map.colorSpace = T.SRGBColorSpace; this.map.anisotropy = 8
    const desk = new T.Group(); desk.position.set(0.72, FRONT - 0.13, 0.36); desk.rotation.x = -0.5
    add(desk, shell, box(1.14, 0.09, 0.56, [0, 0.045, 0], 0.036)); add(desk, graphite, box(1.06, 0.012, 0.48, [0, 0, 0], 0.005)); const show = new T.Mesh(new T.PlaneGeometry(0.74, 0.416).rotateX(Math.PI / 2), new T.MeshBasicMaterial({ map: this.map })); show.position.set(-0.13, -0.0075, 0); desk.add(show)
    add(desk, orange, knob(0.082, 0.06, [0.385, -0.036, 0.05], 'y', 30)); add(desk, silver, rod(0.056, 0.066, [0.385, -0.037, 0.05], 'y', 48)); add(desk, rubber, ...[-1, 0, 1].map(i => rod(0.014, 0.006, [0.385 + i * 0.055, -0.008, -0.15], 'y', 20))); body.add(desk)
    add(body, graphite, ...both.map(x => slab([[FRONT - 0.09, 0.2], [FRONT, 0.2], [FRONT, 0.42], [FRONT - 0.06, 0.42]], 0.02, 0.05).translate(0.72 + x * 0.42, 0, 0)))

    // One spool on top, on an arm of its own.
    const hub = TOP + 0.5, sx = -0.62, sy = 0.62
    add(body, alloy, bar(1, 1, long, [0, sy, TOP - E / 2], 'x')); add(body, graphite, ...both.map(x => stand(solid(outline([[-0.2, 0], [0.2, 0], [0.055, 0.5], [0, 0.56], [-0.055, 0.5]], 0.05, [rounded(new T.Path(), 0.09, 0.2, 0.03, 0, 0.17)]), 0.04, 0, 0.007), 0, 0, 0).rotateZ(Math.PI / 2).translate(sx + x * 0.32 + 0.02, sy, TOP)))
    this.spool.position.set(sx, sy, hub); const wind = std('#e6dfcf', 0.4), reel = (x: number) => { const s = new T.Shape(); s.absarc(0, 0, 0.46, 0, Math.PI * 2, false); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3, h = new T.Path(), n = 14; for (let q = 0; q <= n; q++) { const b = a + 0.13 + (Math.PI / 3 - 0.26) * q / n; if (q) h.lineTo(Math.cos(b) * 0.4, Math.sin(b) * 0.4); else h.moveTo(Math.cos(b) * 0.4, Math.sin(b) * 0.4) } for (let q = n; q >= 0; q--) { const b = a + 0.2 + (Math.PI / 3 - 0.4) * q / n; h.lineTo(Math.cos(b) * 0.2, Math.sin(b) * 0.2) } h.closePath(); s.holes.push(h) } const hole = new T.Path(); hole.absarc(0, 0, 0.09, 0, Math.PI * 2, true); s.holes.push(hole); return new T.ExtrudeGeometry(s, { depth: 0.018, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.005, bevelSegments: 3, curveSegments: 64 }).translate(0, 0, -0.009).rotateY(Math.PI / 2).translate(x, 0, 0) }
    casts(add(this.spool, graphite, reel(-0.2), reel(0.2), rod(0.2, 0.38, [0, 0, 0], 'x', 64)))
    const turns = Array.from({ length: 25 }, (_, i) => [0.372, -0.18 + i * 0.015]).flatMap(([r, x]) => [[r, x - 0.0075], [r + 0.006, x - 0.004], [r + 0.0075, x], [r + 0.006, x + 0.004]]); add(this.spool, wind, new T.LatheGeometry(turns.map(([r, x]) => new T.Vector2(r, x)), 96).rotateZ(-Math.PI / 2)); add(body, silver, rod(0.075, 0.74, [sx, sy, hub], 'x', 40)); add(body, orange, knob(0.12, 0.05, [sx + 0.38, sy, hub], 'x', 24)); body.add(this.spool)

    // The beam: one bar on wheels that run along both side rails.
    const b = kit(); casts(add(this.beam, alloy, bar(1, 1, 2 * SIDE - 0.02, [0, BEAM, BZ], 'x')))
    add(this.beam, graphite, ...both.map(x => slab([[-0.02, BZ - 0.13], [0.42, BZ - 0.13], [0.46, RAIL + 0.16], [-0.06, RAIL + 0.16]], 0.05, 0.03).translate(x * SIDE, 0, 0)))
    wheels(b, 'x', 0.06, ...both.flatMap(x => [[0.03, 1], [0.37, 1], [0.2, -1]].map(([y, z]) => [x * A, y, RAIL + z * (E / 2 + 0.045)]))); bolts(b, 'x', -1, 0.022, ...[[0.03, RAIL + 0.12], [0.37, RAIL + 0.12], [0.2, BZ], [0.2, RAIL - 0.12]].map(([y, z]) => [SIDE - 0.015, y, z])); bolts(b, 'x', 1, 0.022, ...[[0.03, RAIL + 0.12], [0.37, RAIL + 0.12], [0.2, BZ], [0.2, RAIL - 0.12]].map(([y, z]) => [-SIDE + 0.015, y, z]))
    add(this.beam, rubber, ...both.map(z => box(2 * SIDE - 0.1, 0.034, 0.008, [0, BEAM - 0.1, BZ + z * 0.03], 0.002))); add(this.beam, chrome, ...both.map(x => rod(0.04, 0.05, [x * (SIDE - 0.07), BEAM - 0.1, BZ], 'y', 40))); put(this.beam, b)
    this.build(add, casts, { graphite, shell, dark, silver, chrome, rubber, orange, brass, light }, kit, bolts, wheels, put)
    this.feed = new Hose(0.0085, wind); this.wires = new Hose(0.026, std('#171c1f', 0.7))
    this.beam.add(this.head); body.add(this.beam, this.feed.mesh, this.wires.mesh); this.group.add(this.plate, body, this.bed)
    // Soft shade where the machine, and later the sheet, meet the table.
    this.shade = [shade(S, 1.32, 0.002), shade(W, 1.16, -0.0162)]; body.add(this.shade[0]); this.plate.add(this.shade[1]); this.start()
  }

  /** The print head: a drive on top, a light cover with one big fan, an air blower on each side, and a short hot end below. */
  private build(add: (to: T.Group, m: T.Material, ...g: T.BufferGeometry[]) => T.Mesh, casts: (o: T.Mesh) => T.Mesh, m: Record<'graphite' | 'shell' | 'dark' | 'silver' | 'chrome' | 'rubber' | 'orange' | 'brass' | 'light', T.Material>, kit: () => { steel: T.BufferGeometry[]; black: T.BufferGeometry[]; bright: T.BufferGeometry[]; dark: T.BufferGeometry[] }, bolts: (k: ReturnType<typeof kit>, axis: Axis, out: 1 | -1, r: number, ...at: number[][]) => void, wheels: (k: ReturnType<typeof kit>, axis: Axis, r: number, ...at: number[][]) => void, put: (to: T.Group, k: ReturnType<typeof kit>) => void) {
    const h = this.head, k = kit(), both = [-1, 1] as const, up = (p: number[][]) => p.map(([a, z]) => [a, z + N]), F = 0.36, front = -0.115
    // Back plate on three wheels that hold the bar.
    casts(add(h, m.graphite, stand(solid(plateShape(0.38, 0.44, 0.05), 0.026, 0, 0.006), 0, 0.107, BZ))); wheels(k, 'y', 0.056, [-0.13, BEAM, BZ + 0.119], [0.13, BEAM, BZ + 0.119], [0, BEAM, BZ - 0.119])
    // Housing: straight sides that close in to a narrow foot.
    const side = [[-0.15, 0.6], [0.15, 0.6], [0.15, 0.24], [0.092, 0.128], [-0.092, 0.128], [-0.15, 0.24]]
    casts(add(h, m.graphite, stand(solid(outline(up(side), 0.022), 0.17, 0, 0.01), 0, 0.08, 0)))
    const hole = new T.Path(); hole.absarc(0, F + N, 0.108, 0, Math.PI * 2, false)
    casts(add(h, m.shell, stand(solid(outline(up([[-0.142, 0.59], [0.142, 0.59], [0.142, 0.246], [0.086, 0.14], [-0.086, 0.14], [-0.142, 0.246]]), 0.028, [hole]), 0.034, 0, 0.009), 0, front + 0.024, 0)))
    // The fan sits deep behind a thin guard of three rings.
    add(h, m.rubber, new T.CylinderGeometry(0.106, 0.106, 0.03, 72, 1, true).scale(-1, 1, 1).translate(0, front + 0.012, N + F), rod(0.108, 0.003, [0, front + 0.026, N + F], 'y', 72)); add(h, m.graphite, ring(0.109, 0.0055, [0, front - 0.01, N + F], 'y', 96))
    add(this.fan, m.graphite, ...Array.from({ length: 7 }, (_, i) => blade(0.03, 0.097, i / 7 * Math.PI * 2)), rod(0.034, 0.022, [0, 0, 0], 'y', 40)); ((this.fan.children[0] as T.Mesh).material as T.Material) = new T.MeshStandardMaterial({ color: '#7d888d', roughness: 0.4, metalness: 0.2, side: T.DoubleSide }); this.fan.position.set(0, front + 0.01, N + F); h.add(this.fan)
    add(h, m.chrome, ...[0.056, 0.082].map(r => ring(r, 0.0024, [0, front - 0.011, N + F], 'y', 72)), ...[0, 1].map(i => new T.CylinderGeometry(0.0024, 0.0024, 0.215, 10).rotateZ(Math.PI / 2).rotateY(Math.PI / 4 + i * Math.PI / 2).translate(0, front - 0.011, N + F))); add(h, m.orange, rod(0.021, 0.005, [0, front - 0.012, N + F], 'y', 40))
    bolts(k, 'y', -1, 0.0135, ...both.flatMap(x => [0.252, 0.468].map(z => [x * 0.113, front - 0.0095, N + z]))); add(h, m.light, box(0.14, 0.004, 0.012, [0, front - 0.0105, N + 0.545], 0.0015))
    // Drive on top: a gearbox with its big white wheel turning a small one, a flat motor behind, and the lever.
    casts(add(h, m.graphite, box(0.27, 0.13, 0.17, [0, 0.0, N + 0.69], 0.022))); add(h, m.dark, rod(0.115, 0.07, [0.02, 0.1, N + 0.7], 'y', 60)); add(h, m.silver, rod(0.1, 0.012, [0.02, 0.138, N + 0.7], 'y', 60))
    const cog = (r: number, teeth: number, x: number, z: number, mat: T.Material) => { const g = new T.Group(), s = new T.Shape(), n = teeth * 4; for (let i = 0; i <= n; i++) { const a = (i + 0.5) / n * Math.PI * 2, q = i % 4 < 2 ? r : r * (1 - 0.32 / teeth * 6); if (i) s.lineTo(Math.cos(a) * q, Math.sin(a) * q); else s.moveTo(Math.cos(a) * q, Math.sin(a) * q) } if (r > 0.05) for (let i = 0; i < 5; i++) { const o = new T.Path(), a = i / 5 * Math.PI * 2; o.absarc(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, r * 0.17, 0, Math.PI * 2, true); s.holes.push(o) } add(g, mat, stand(solid(s, 0.022, -0.011, 0.002), 0, 0, 0)); add(g, m.chrome, rod(r * 0.2, 0.03, [0, 0, 0], 'y', 24)); g.position.set(x, -0.079, N + z); this.gears.push(g); h.add(g) }
    cog(0.066, 32, -0.05, 0.69, m.shell); cog(0.025, 12, 0.0415, 0.69, m.orange)
    casts(add(h, m.orange, stand(solid(outline(up([[0.075, 0.63], [0.115, 0.63], [0.115, 0.74], [0.17, 0.775], [0.165, 0.8], [0.095, 0.77], [0.075, 0.74]]), 0.008), 0.03, 0, 0.004), 0, -0.063, 0))); add(h, m.brass, rod(0.024, 0.04, [-0.012, 0, N + 0.79], 'z', 6)); add(h, m.rubber, rod(0.017, 0.03, [-0.012, 0, N + 0.82], 'z', 28))
    // A round blower on each side. Its duct follows the housing down and points at the fresh plastic.
    casts(add(h, m.graphite, ...both.flatMap(x => [rod(0.098, 0.052, [x * 0.183, -0.012, N + 0.41], 'x', 64), box(0.052, 0.092, 0.2, [x * 0.183, 0.032, N + 0.3], 0.012), stand(solid(outline(up([[0.15, 0.27], [0.209, 0.27], [0.209, 0.215], [0.132, 0.09], [0.084, 0.07], [0.074, 0.088], [0.088, 0.13], [0.148, 0.24]].map(([a, z]) => [a * x, z])), 0.012), 0.086, 0, 0.006), 0, 0.05, 0)])))
    add(h, m.rubber, ...both.map(x => rod(0.058, 0.004, [x * 0.21, -0.012, N + 0.41], 'x', 48)), ...both.map(x => box(0.003, 0.066, 0.01, [x * 0.0775, 0.007, N + 0.0785], 0.001))); add(h, m.silver, ...both.map(x => ring(0.06, 0.004, [x * 0.211, -0.012, N + 0.41], 'x', 48)), ...both.map(x => rod(0.02, 0.008, [x * 0.212, -0.012, N + 0.41], 'x', 32)), ...both.flatMap(x => Array.from({ length: 12 }, (_, i) => new T.BoxGeometry(0.004, 0.003, 0.03).translate(0, 0, 0.04).rotateX(i * Math.PI / 6).translate(x * 0.212, -0.012, N + 0.41))))
    // The hot end: a short steel neck, the heater in its black sleeve, and the brass nozzle.
    add(h, m.silver, rod(0.03, 0.012, [0, 0, N + 0.122], 'z', 40), rod(0.013, 0.05, [0, 0, N + 0.112], 'z', 24)); casts(add(h, m.rubber, box(0.096, 0.082, 0.046, [0, 0, N + 0.081], 0.01), rod(0.032, 0.01, [0, 0, N + 0.056], 'z', 40)))
    add(h, m.brass, rod(0.023, 0.017, [0, 0, N + 0.0435], 'z', 6), new T.LatheGeometry([[0.0001, 0], [0.0052, 0], [0.0062, 0.0012], [0.0185, 0.0215], [0.0205, 0.026], [0.0205, 0.036]].map(([r, z]) => new T.Vector2(r, z)), 48).rotateX(Math.PI / 2).translate(0, 0, N))
    put(h, k)
  }

  size(d: number) { this.group.scale.setScalar(d) }
  start() { this.body.visible = this.bed.visible = true; this.body.position.set(0, 0, 0); this.bed.position.set(0, 0, 0); this.told = ''; this.away(0) }
  gone() { this.away(20); this.body.visible = this.bed.visible = false }
  /** The table is this far below the plate, in part diagonals. */
  drop(z: number) { this.body.position.z = -z }
  /** Slide the machine back, off the plate, and to the side. Its bed sinks out of the way as it goes. */
  away(y: number, x = 0) { this.body.position.y = this.bed.position.y = y; this.body.position.x = this.bed.position.x = x; const k = Math.min(1, y / 2), low = Math.min(1, y / 2.6); this.bed.position.z = -0.8 * low * low * (3 - 2 * low); this.shade[1].material.opacity = k * 0.5 }

  /** k: how far along the print is. on: 0 parked, 1 at the part. x, y: where the plastic goes down right now. */
  print(k: number, dt: number, on: number, x: number, y: number, layer: number, layers: number) {
    const was = this.at; this.at = [PARK[0] + (x - PARK[0]) * on, PARK[1] + (y - PARK[1]) * on]
    this.beam.position.y = this.at[1]; this.head.position.x = this.at[0]; this.fan.rotation.y += dt * 11
    if (k > 0 && k < 1) { const l = Math.min(0.06, Math.hypot(this.at[0] - was[0], this.at[1] - was[1])); this.gears[0].rotation.y += l * 1.6; this.gears[1].rotation.y -= l * 1.6 * 32 / 12; this.spool.rotation.x -= l * 0.5 }
    const [a, b] = this.at
    // Filament from the spool to the drive, and the cable from the head to the back corner.
    this.feed.bend([a - 0.012, b, N + 0.83], [a - 0.012, b, N + 1.2], [-0.62, -0.02, TOP + 0.34], [-0.62, 0.3, TOP + 0.31]); this.wires.bend([a + 0.09, b + 0.09, N + 0.72], [a + 0.12, b + 0.24, N + 1.35], [0.75, 0.9, TOP + 0.55], [1.12, 1.3, TOP + 0.04])
    this.tell(Math.round(Math.min(1, Math.max(0, k)) * 100), layer, layers)
  }
  /** What the little screen says. Drawn again only when a number changes. */
  private tell(pct: number, layer: number, layers: number) {
    const key = `${pct}`; if (key === this.told) return; this.told = key
    const q = this.screen.getContext('2d')!, w = 640, h = 360, done = pct >= 100
    q.fillStyle = '#10191d'; q.fillRect(0, 0, w, h); q.fillStyle = '#fdf3e1'; q.font = '800 150px "Archivo", "Inter", sans-serif'; q.textBaseline = 'alphabetic'; q.fillText(`${pct}%`, 36, 176)
    q.font = '500 36px "Inter", sans-serif'; q.fillStyle = '#9fb0b3'; q.fillText(done ? 'Done' : `Layer ${layer} of ${layers}`, 40, 244)
    // The part's layers as a stack of lines that fills up.
    for (let i = 0; i < 12; i++) { q.fillStyle = (i + 0.5) / 12 * 100 <= pct ? done ? '#4fb286' : '#f2561d' : '#26333a'; q.fillRect(w - 150, h - 74 - i * 23, 110, 14) }
    q.fillStyle = '#26333a'; q.fillRect(40, 290, w - 230, 16); q.fillStyle = done ? '#4fb286' : '#f2561d'; q.fillRect(40, 290, (w - 230) * pct / 100, 16); this.map.needsUpdate = true
  }
}
/** Where the head waits: back right, clear of the part. */
const PARK = [0.72, 0.8]
