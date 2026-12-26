import wasm from 'manifold-3d/manifold.wasm?url'
import { breaker, type SnapJob } from './engine/snap'

/** Breaks a part away from the page, so nothing on screen has to wait for it. */
const ready = breaker(wasm)
onmessage = async (e: MessageEvent<{ id: number; job: SnapJob }>) => {
  let snap = null
  try { snap = (await ready)(e.data.job) } catch (err) { console.warn(err) }
  postMessage({ id: e.data.id, snap }, { transfer: snap ? [snap.stay, snap.fall].flatMap(q => [q.p.buffer, q.normals.buffer, q.from.buffer, q.share.buffer, q.kind.buffer, q.lines.buffer]) as ArrayBuffer[] : [] })
}
