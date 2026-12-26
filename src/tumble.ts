import * as T from 'three'
import type { Snap, Solid } from './engine/snap'

/** Distance from a body's surface at a point, and which way is out. The point is given in the body's own place. */
class Field {
  g = new T.Vector3()
  constructor(private s: Solid, private c: T.Vector3) {}
  /** Less than zero inside. Outside the block of numbers it is at least the empty rim around the body. */
  at(x: number, y: number, z: number): number {
    const { n: [nx, ny, nz], o, h, d } = this.s, a = (x + this.c.x - o[0]) / h - 0.5, b = (y + this.c.y - o[1]) / h - 0.5, c = (z + this.c.z - o[2]) / h - 0.5, i = Math.floor(a), j = Math.floor(b), k = Math.floor(c)
    if (i < 0 || j < 0 || k < 0 || i > nx - 2 || j > ny - 2 || k > nz - 2) return h * 4
    const u = a - i, v = b - j, w = c - k, q = i + nx * (j + ny * k), X = 1, Y = nx, Z = nx * ny
    const p00 = d[q] * (1 - u) + d[q + X] * u, p10 = d[q + Y] * (1 - u) + d[q + Y + X] * u, p01 = d[q + Z] * (1 - u) + d[q + Z + X] * u, p11 = d[q + Y + Z] * (1 - u) + d[q + Y + Z + X] * u
    const lo = p00 * (1 - v) + p10 * v, hi = p01 * (1 - v) + p11 * v
    this.g.set(((d[q + X] - d[q]) * (1 - v) + (d[q + Y + X] - d[q + Y]) * v) * (1 - w) + ((d[q + Z + X] - d[q + Z]) * (1 - v) + (d[q + Y + Z + X] - d[q + Y + Z]) * v) * w, (p10 - p00) * (1 - w) + (p11 - p01) * w, hi - lo)
    return lo * (1 - w) + hi * w
  }
}

/** A point on one half. was: how deep it sat in the other half at the start. free: how far it can still move before it could touch. */
interface Dot { r: T.Vector3; was: number; free: number }

/** One loose body that falls, bounces off the plate and off the half that stayed, and comes to rest. Positions are measured from its own middle. */
export class Tumble {
  at = new T.Vector3(); turn = new T.Quaternion(); v = new T.Vector3(); w = new T.Vector3()
  still = 0
  private near = 0; private back = new T.Matrix3(); private feet: T.Vector3[] = []; private world = new T.Matrix3()
  private age = 0
  /** The way it came, so it can go home the same way. Seven numbers a step: place and turn. */
  private path: number[] = []
  private mine: Dot[] = []; private theirs: Dot[] = []; private long = 0
  private rest?: Field; private own?: Field
  /** It slides on until the crack stands open this far, so the two halves never look like one part. */
  private apart?: { way: T.Vector3; crack: T.Vector3; far: number }
  part(crack: T.Vector3, way: T.Vector3, far: number) { this.apart = { way: way.clone().setZ(0).normalize(), crack: crack.clone().sub(this.middle), far } }
  /** How far it is from where it broke off. */
  get moved() { return this.at.distanceTo(this.middle) }
  /** How far the crack is open along the plate. */
  get open() { const q = this.apart; return q ? q.crack.clone().applyQuaternion(this.turn).add(this.at).sub(this.middle).sub(q.crack).dot(q.way) : 0 }

  /** feet: the outermost points. inertia: three rows, for a mass of 1. halves: both bodies, with c the place their numbers are measured from. */
  constructor(feet: number[][], private middle: T.Vector3, inertia: number[], private size: number, private floor: number, halves?: { loose: Solid; stay: Solid; c: T.Vector3 }) {
    this.back.set(...inertia as [number, number, number, number, number, number, number, number, number]).invert()
    this.feet = feet.map(q => new T.Vector3(...q).sub(middle))
    this.at.copy(middle)
    if (halves) {
      const { loose, stay, c } = halves, list = (p: Float32Array) => Array.from({ length: p.length / 3 }, (_, i) => new T.Vector3().fromArray(p, i * 3).sub(c))
      this.rest = new Field(stay, c); this.own = new Field(loose, c)
      // Along the crack both halves touch from the start. That much contact is allowed at first, and less and less as they part.
      this.mine = list(loose.points).map(q => ({ was: Math.min(0, this.rest!.at(q.x, q.y, q.z)), r: q.sub(middle), free: 0 }))
      this.theirs = list(stay.points).map(q => ({ was: Math.min(0, this.own!.at(q.x, q.y, q.z)), r: q, free: 0 }))
      this.long = Math.max(...this.mine.map(q => q.r.length()))
    }
    this.mark()
  }
  private mark() { this.path.push(this.at.x, this.at.y, this.at.z, this.turn.x, this.turn.y, this.turn.z, this.turn.w) }
  /** An even push at a point. */
  kick(at: T.Vector3, j: T.Vector3) { this.v.add(j); this.w.add(at.clone().sub(this.at).cross(j).applyMatrix3(this.inverse())) }
  private inverse() { const r = new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(this.turn)); return this.world.copy(r).multiply(this.back).multiply(r.clone().transpose()) }

  /** Where the two halves are pressed into each other: the point from the middle of the loose one, the way out, and how deep. */
  private touching(slack: number, moved: number, f: (r: T.Vector3, n: T.Vector3, deep: number) => void) {
    if (!this.rest || !this.own) return
    const r = new T.Vector3(), n = new T.Vector3(), home = this.turn.clone().invert(), far = this.size * 0.004
    for (const q of this.mine) {
      if ((q.free -= moved) > 0) continue
      r.copy(q.r).applyQuaternion(this.turn); const d = this.rest.at(this.at.x + r.x, this.at.y + r.y, this.at.z + r.z) - q.was * slack; q.free = d; if (d > -far * (1 - slack) - 1e-9) continue
      n.copy(this.rest.g); if (n.lengthSq() > 1e-12) f(r, n.normalize(), -d)
    }
    for (const q of this.theirs) {
      if ((q.free -= moved) > 0) continue
      r.copy(q.r).sub(this.at); const s = n.copy(r).applyQuaternion(home).add(this.middle), d = this.own.at(s.x, s.y, s.z) - q.was * slack; q.free = d; if (d > -far * (1 - slack) - 1e-9) continue
      n.copy(this.own.g).applyQuaternion(this.turn).negate(); if (n.lengthSq() > 1e-12) f(r, n.normalize(), -d)
    }
  }
  /** How deep the halves are in each other right now, beyond the contact they started with. */
  get overlap() { let m = 0; this.touching(1, Infinity, (_, __, d) => { m = Math.max(m, d) }); return m }

  step(dt: number) {
    if (this.still > 0.35) return
    const g = this.size * 11, n = Math.max(1, Math.ceil(dt * 300)), h = dt / n, r = new T.Vector3(), u = new T.Vector3(), j = new T.Vector3(), spin = new T.Quaternion(), move = new T.Vector3()
    for (let s = 0; s < n; s++) {
      // No point can travel farther than this in one step, so points well clear of the other half can wait.
      const from = this.at.clone(), spun = (this.w.length() + 1) * h * this.long * 1.5
      this.age += h
      this.v.z -= g * h; this.at.addScaledVector(this.v, h)
      const a = this.w.length() * h; if (a > 1e-9) this.turn.premultiply(spin.setFromAxisAngle(u.copy(this.w).normalize(), a)).normalize()
      const inv = this.inverse(), push = (r: T.Vector3, d: T.Vector3) => { const c = r.clone().cross(d).applyMatrix3(inv).cross(r); return 1 / (1 + c.dot(d)) }; let deep = 0, on = 0
      const q = this.apart, slide_ = !!q && this.age < 1.6 && this.open < q.far; if (slide_) { const v = this.v.dot(q.way), want = this.size * 0.5; if (v < want) this.v.addScaledVector(q.way, Math.min(want - v, this.size * 5 * h)) }
      // Bounce a little, and rub along whatever it hits.
      const hit = (r: T.Vector3, d: T.Vector3, bounce: number, grip: number) => {
        u.copy(this.w).cross(r).add(this.v); const into = u.dot(d); if (into >= 0) return
        const hard = -into * (into < -this.size * 0.5 ? 1 + bounce : 1) * push(r, d); j.copy(d).multiplyScalar(hard)
        const slide = u.clone().addScaledVector(d, -into), l = slide.length(); if (l > 1e-6) { slide.divideScalar(l); j.addScaledVector(slide, -Math.min(l * push(r, slide), hard * grip)) }
        this.v.add(j); this.w.add(r.clone().cross(j).applyMatrix3(inv))
      }
      for (const f of this.feet) {
        r.copy(f).applyQuaternion(this.turn); const gap = this.at.z + r.z - this.floor; if (gap > 0) continue
        deep = Math.min(deep, gap); on++; hit(r, UP, 0.28, 0.45)
      }
      if (deep < 0) this.at.z -= deep * 0.35
      const moved = from.distanceTo(this.at) + spun + this.size * 1e-4; let most = 0; this.touching(Math.max(0, 1 - this.age / 0.25), moved, (r, n, d) => { on++; hit(r, n, 0.15, 0.2); if (d > most) { most = d; move.copy(n) } })
      if (most) this.at.addScaledVector(move, most * 0.4)
      if (on) { this.near = 0.05; const k = Math.exp(-h * (slide_ ? 1.5 : 6)); this.v.x *= k; this.v.y *= k; this.w.multiplyScalar(k) } else this.near -= h
      this.still = !slide_ && this.near > 0 && this.v.length() < this.size * 0.14 && this.w.length() < 0.6 ? this.still + h : 0
      this.mark()
    }
  }
  /** Go back along the way it came. k: 1 where it lies now, 0 home. */
  rewind(k: number) {
    const p = this.path, last = p.length / 7 - 1, x = Math.min(1, Math.max(0, k)) * last, i = Math.min(Math.max(0, last - 1), Math.floor(x)), a = i * 7, b = Math.min(last, i + 1) * 7, f = x - i
    this.at.fromArray(p, a).lerp(new T.Vector3().fromArray(p, b), f); this.turn.fromArray(p, a + 3).slerp(new T.Quaternion().fromArray(p, b + 3), f)
  }
  /** Where to draw a mesh whose own points sit `off` away from the ones given here. */
  place(o: T.Object3D, off: T.Vector3) { o.quaternion.copy(this.turn); o.position.copy(this.middle).add(off).applyQuaternion(this.turn).negate().add(this.at) }
}
const UP = new T.Vector3(0, 0, 1)

/** The moment it snaps. push: the load's direction, at: where the load sits, c: the middle of the whole part, which is the zero point on screen. */
export function launch(q: Snap, push: number[], at: number[], c: T.Vector3, size: number, floor: number): Tumble {
  const middle = new T.Vector3(...q.body.middle).sub(c), crack = new T.Vector3(...q.at).sub(c), body = new Tumble(q.body.feet.map(p => p.map((v, a) => v - c.getComponent(a))), middle, q.body.inertia.map(x => x / q.body.volume), size, floor, { ...q.body, c })
  // It gives way where the load sits, and jumps clear of the half that stays.
  body.kick(new T.Vector3(...at).sub(c), new T.Vector3(...push).normalize().multiplyScalar(size * 0.55)); const out = middle.clone().sub(crack); out.z = Math.max(0, out.z) * 0.4; body.v.addScaledVector(out.normalize(), size * 0.62); body.w.clampLength(0, 5)
  const way = middle.clone().sub(crack).setZ(0); if (way.length() < size * 0.04) way.set(push[0], push[1], 0); if (way.length() < 1e-6) way.set(1, 0, 0); body.part(crack, way, size * 0.15)
  return body
}
