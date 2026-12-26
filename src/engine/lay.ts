import { meshVolume } from './voxel'

/** Which way up a part prints. Plastic can lean out about 45 degrees by itself; anything flatter needs supports. */
export interface Lay { axis: number; /** 1 or -1: which way along the axis is up */ sign: number }
const LEAN = -0.72

/** Gaps this small inside a part, like screw holes, bridge by themselves, mm. */
const BRIDGE = 10

/** How much support a part would need, mm³, its footprint on the plate, its height, and some places that need holding up: x, y, z of the plastic and how far down the support goes. */
export function supports(p: Float32Array, { axis, sign }: Lay) {
  let low = Infinity, high = -Infinity
  for (let i = axis; i < p.length; i += 3) { const v = p[i] * sign; low = Math.min(low, v); high = Math.max(high, v) }
  const a = (axis + 1) % 3, b = (axis + 2) % 3, over: number[][] = [], posts: number[][] = []; let foot = 0, total = 0
  for (let t = 0; t < p.length; t += 9) {
    const n = cross(p, t), l = Math.hypot(...n), up = l < 1e-12 ? 0 : n[axis] / l * sign; if (up >= LEAN) continue
    const at = (k: number) => (p[t + k] + p[t + 3 + k] + p[t + 6 + k]) / 3, z = at(axis) * sign
    if (z < low + 0.05) foot += l / 2; else { over.push([at(a), at(b), z, l / 2 * -up]); total += l / 2 * -up }
  }
  // Below each overhang: how far down is the next surface, or the plate? A spread of them is enough to tell.
  const step = Math.max(1, Math.ceil(over.length / 150)); let need = 0, seen = 0
  for (let i = 0; i < over.length; i += step) {
    const [x, y, z, w] = over[i]; let floor = low, own = false; seen += w
    for (let t = 0; t < p.length; t += 9) {
      const ax = p[t + a] - x, bx = p[t + 3 + a] - x, cx = p[t + 6 + a] - x; if ((ax > 0 && bx > 0 && cx > 0) || (ax < 0 && bx < 0 && cx < 0)) continue
      const ay = p[t + b] - y, by = p[t + 3 + b] - y, cy = p[t + 6 + b] - y; if ((ay > 0 && by > 0 && cy > 0) || (ay < 0 && by < 0 && cy < 0)) continue
      const u = bx * cy - by * cx, v = cx * ay - cy * ax, q = ax * by - ay * bx, d = u + v + q; if (Math.abs(d) < 1e-9 || !((u >= 0 && v >= 0 && q >= 0) || (u <= 0 && v <= 0 && q <= 0))) continue
      const h = (u * p[t + axis] + v * p[t + 3 + axis] + q * p[t + 6 + axis]) / d * sign; if (h < z - 0.05 && h > floor) { floor = h; own = true }
    }
    if (!own || z - floor > BRIDGE) { need += w * (z - floor); const q = [0, 0, 0, floor * sign]; q[a] = x; q[b] = y; q[axis] = z * sign; posts.push(q) }
  }
  return { need: seen ? need * total / seen : 0, foot, height: high - low, posts }
}
const cross = (p: Float32Array, t: number) => { const a = p[t + 3] - p[t], b = p[t + 4] - p[t + 1], c = p[t + 5] - p[t + 2], d = p[t + 6] - p[t], e = p[t + 7] - p[t + 1], f = p[t + 8] - p[t + 2]; return [b * f - c * e, c * d - a * f, a * e - b * d] }

export type Laid = Lay & ReturnType<typeof supports>
/** Of these ways, the ones that need the least support count, and of those the lowest and steadiest wins. */
function pick(all: Laid[], room: number) {
  const least = Math.min(...all.map(q => q.need)), ok = all.filter(q => q.need <= least + room), low = Math.min(...ok.map(q => q.height)), flat = ok.filter(q => q.height < low * 1.02), wide = Math.max(...flat.map(q => q.foot))
  return flat.find(q => q.foot >= wide * 0.98)!
}
/** The part laid down along each direction, the better end down, and which of the three prints best without supports. */
export function lays(p: Float32Array): { best: Laid; each: Laid[] } {
  const room = meshVolume(p) * 0.03, both = [0, 1, 2].map(axis => [1, -1].map(sign => ({ axis, sign, ...supports(p, { axis, sign }) })))
  return { best: pick([2, 0, 1].flatMap(a => both[a]), room), each: both.map(q => pick(q, room)) }
}
/** Lay the part down so it prints without supports. */
export function layDown(p: Float32Array, only?: number): Lay {
  const all = lays(p), { axis, sign } = only === undefined ? all.best : all.each[only]
  return { axis, sign }
}

/** New plastic that starts in the air, mm². solid: whether the original part is there to print on. */
export function unheld(added: Float32Array, lay: Lay, low: number, h: number, solid: (x: number, y: number, z: number) => boolean) {
  const { axis, sign } = lay; let bad = 0, all = 0
  for (let t = 0; t < added.length; t += 9) {
    const n = cross(added, t), l = Math.hypot(...n); if (l < 1e-12) continue
    const c = [0, 1, 2].map(a => (added[t + a] + added[t + 3 + a] + added[t + 6 + a]) / 3); all += l / 2
    if (n[axis] / l * sign >= LEAN || c[axis] * sign < low + 0.1) continue
    c[axis] -= sign * h * 0.6; if (!solid(c[0], c[1], c[2])) bad += l / 2
  }
  return { bad, all }
}
