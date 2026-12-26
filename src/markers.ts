import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** What acts on the part. points: x y z nx ny nz on the chosen faces, main one first. */
export interface Marker { kind: 'force' | 'held'; points: number[][]; dir: number[]; quiet?: boolean }

const join = (...g: T.BufferGeometry[]) => mergeGeometries(g.map(q => q.index ? q.toNonIndexed() : q))
const Y = new T.Vector3(0, 1, 0)
// Arrow parts point along +Y with the tip at 0.
const HEAD = join(new T.ConeGeometry(0.115, 0.3, 28).translate(0, -0.15, 0), new T.CylinderGeometry(0.075, 0.075, 0.03, 24).translate(0, -0.315, 0))
const SHAFT = new T.CylinderGeometry(0.042, 0.042, 1, 20).translate(0, -0.5, 0)
const TAIL = join(new T.CylinderGeometry(0.09, 0.09, 0.035, 24), new T.CylinderGeometry(0.06, 0.06, 0.03, 24).translate(0, 0.05, 0))
const BAND = new T.CylinderGeometry(0.052, 0.068, 0.05, 20, 1, true)
const RING = join(new T.TorusGeometry(0.2, 0.012, 8, 40).rotateX(Math.PI / 2), new T.TorusGeometry(0.11, 0.009, 8, 32).rotateX(Math.PI / 2))
const SMALL = join(new T.ConeGeometry(0.13, 0.36, 18).translate(0, -0.18, 0), new T.CylinderGeometry(0.04, 0.04, 0.64, 12).translate(0, -0.68, 0), new T.CylinderGeometry(0.085, 0.085, 0.04, 16).translate(0, -1, 0))
// Fixed support: a cone standing on the face, a plate, and the hatch lines engineers draw for "cannot move".
const FIXED = join(new T.ConeGeometry(0.46, 0.8, 4).rotateY(Math.PI / 4).rotateX(Math.PI).translate(0, 0.42, 0), new T.BoxGeometry(1.05, 0.12, 1.05).translate(0, 0.88, 0),
  ...[-0.36, -0.12, 0.12, 0.36].map(x => new T.BoxGeometry(0.05, 0.34, 0.9).rotateZ(-0.7).translate(x + 0.1, 1.07, 0)))

const paint = (color: string, glow: string, more = {}) => new T.MeshStandardMaterial({ color, emissive: glow, emissiveIntensity: 0.3, roughness: 0.45, metalness: 0.1, ...more })
const BLUE = paint('#1f63d6', '#1b56c0'), PALE = paint('#5c92ea', '#3f78d8'), BRIGHT = paint('#cfe0ff', '#9dbdf5', { side: T.DoubleSide }), GREEN = paint('#177a4c', '#0f6a3f')
const FADED = paint('#7f9fd6', '#5c7fbe', { transparent: true, opacity: 0.4 })

interface Moving { o: T.Object3D; at: T.Vector3; near: number; dir?: T.Vector3; shaft?: T.Mesh; tail?: T.Mesh; bands?: T.Mesh[]; length: number; ring?: T.Object3D; pull: boolean }
interface Surface { size: number; vertices: ArrayLike<number>; hits(from: T.Vector3, dir: T.Vector3): number[] }

export class Markers {
  group = new T.Group()
  /** Where each label goes, one per marker, in part coordinates. */
  labels: T.Vector3[] = []
  private moving: Moving[] = []
  private ends: { m: Moving; i: number; out: T.Vector3 }[] = []

  clear() { this.group.clear(); this.moving = []; this.ends = []; this.labels = [] }

  set(list: Marker[], s: Surface) {
    this.clear()
    const add = (o: T.Object3D, at: T.Vector3, more: Partial<Moving> = {}) => {
      let near = 0, best = Infinity; const v = s.vertices
      for (let i = 0; i < v.length; i += 3) { const d = (v[i] - at.x) ** 2 + (v[i + 1] - at.y) ** 2 + (v[i + 2] - at.z) ** 2; if (d < best) { best = d; near = i } }
      o.position.copy(at); this.group.add(o)
      const m: Moving = { o, at: at.clone(), near, length: 0, pull: false, ...more }; this.moving.push(m); return m
    }
    const mesh = (g: T.BufferGeometry, m: T.Material) => new T.Mesh(g, m)
    for (const [i, q] of list.entries()) {
      const spots = q.points.map(p => ({ at: new T.Vector3(p[0], p[1], p[2]), n: new T.Vector3(p[3], p[4], p[5]).normalize() }))
      this.labels.push(spots[0].at.clone())
      if (q.kind === 'held') {
        const tight = Math.min(...spots.map(({ at, n }) => s.hits(at, n)[0] ?? Infinity))
        for (const [k, { at, n }] of (tight < s.size * 0.2 ? spots.filter((_, k) => k % 2 === 0) : spots).entries()) {
          // Inside a hole there is less room, so the support gets smaller.
          const h = Math.min(s.size * 0.034, tight * 0.24), o = mesh(FIXED, GREEN)
          o.scale.setScalar(h); o.quaternion.setFromUnitVectors(Y, n)
          const m = add(o, at); if (!k) this.ends.push({ m, i, out: n.clone().multiplyScalar(h * 1.6) })
        }
        continue
      }
      const d = new T.Vector3(...q.dir).normalize(), back = d.clone().negate(), turn = new T.Quaternion().setFromUnitVectors(Y, d), l = s.size * 0.066, L = s.size * 0.21
      if (!q.quiet) for (const { at, n } of spots.slice(1)) {
        const pull = d.dot(n) > 0.25, room = pull ? Infinity : (s.hits(at, back)[0] ?? Infinity) * 0.8, o = mesh(SMALL, PALE), size = Math.min(l, room)
        o.scale.setScalar(size); o.quaternion.copy(turn); add(o, at, { dir: d, pull, length: size })
      }
      // The main arrow sits on the face when there is room, or past the far side of the part when there is not.
      const { at, n } = spots[0], from = at.clone(); let pull = d.dot(n) > 0.25 || (s.hits(at, back)[0] ?? Infinity) < L * 1.1
      // On the side of a part, the arrow stands on the edge above the face, where it can be seen.
      if (Math.abs(d.dot(n)) < 0.5) { const inside = at.clone().addScaledVector(n, -s.size * 0.012), up = s.hits(inside, back); if (up.length && up[0] < s.size * 0.35 && (up[1] ?? Infinity) - up[0] > L * 1.1) { from.copy(inside).addScaledVector(back, up[0] + s.size * 0.002); pull = false } else if (up[0] >= s.size * 0.35) pull = true }
      if (pull) from.addScaledVector(d, (s.hits(at, d).at(-1) ?? 0) + s.size * 0.012)
      const o = new T.Group(), color = q.quiet ? FADED : BLUE, shaft = mesh(SHAFT, color), tail = mesh(TAIL, color), bands = calmBands(q.quiet)
      o.add(mesh(HEAD, color), shaft, tail, ...bands); o.scale.setScalar(L); o.quaternion.copy(turn)
      const m = add(o, from, { dir: d, shaft, tail, bands, length: L, pull })
      if (!q.quiet) { const ring = mesh(RING, BLUE); ring.scale.setScalar(s.size * 0.12); ring.quaternion.setFromUnitVectors(Y, n); add(ring, at.clone().addScaledVector(n, s.size * 0.003)) }
      this.ends.push({ m, i, out: d.clone() })
    }
  }

  /** load: how much of the study load is on, or null before solving. move: how far a vertex has bent. */
  update(t: number, load: number | null, move: (vertex: number, out: T.Vector3) => T.Vector3, still: boolean) {
    const shift = new T.Vector3(), k = load === null ? 1 : Math.min(1.45, 0.5 + 0.5 * load)
    for (const m of this.moving) {
      m.o.position.copy(m.at).add(move(m.near, shift))
      if (!m.dir) continue
      const size = m.shaft ? m.length * k : m.length
      if (m.pull) m.o.position.addScaledVector(m.dir, size)
      if (!m.shaft) continue
      // The arrow grows with the load. Its head keeps its size.
      m.shaft.scale.y = k - 0.3; m.shaft.position.y = -0.3; m.tail!.position.y = -k
      m.bands!.forEach((b, i) => { b.position.y = -k + 0.08 + (k - 0.46) * (still ? (i + 0.5) / 3 : (t * 0.55 + i / 3) % 1) })
    }
    for (const e of this.ends) { this.labels[e.i].copy(e.m.o.position); if (e.m.dir) this.labels[e.i].addScaledVector(e.out, e.m.pull ? 0 : -e.m.length * k); else this.labels[e.i].add(e.out) }
  }
}
const calmBands = (quiet?: boolean) => quiet ? [] : [0, 1, 2].map(() => new T.Mesh(BAND, BRIGHT))
