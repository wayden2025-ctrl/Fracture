import { Mesh, Vector3, type Object3D } from 'three'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { Refused, soundStl, type Trouble } from './engine/check'
import { prepare, type Reading, type Ready } from './engine/ready'

export interface Book { id: number; kind: 'stl' | 'obj' | 'mesh'; data: ArrayBuffer; how?: Reading }
export interface Read { id: number; ready?: Ready; bad?: string; trouble?: Trouble }

/** All triangles of a loaded scene, as one list of corners. */
export function flat(o: Object3D): Float32Array {
  const q = new Vector3(), out: number[] = []; o.updateMatrixWorld(true)
  o.traverse(c => { if (c instanceof Mesh) { const g = c.geometry.index ? c.geometry.toNonIndexed() : c.geometry, a = g.getAttribute('position'); for (let i = 0; i < a.count; i++) { q.fromBufferAttribute(a, i).applyMatrix4(c.matrixWorld); out.push(q.x, q.y, q.z) } } })
  return Float32Array.from(out)
}
/** Reads a model file beside the page, so nothing on screen has to stop for it. */
if (typeof document === 'undefined') onmessage = (e: MessageEvent<Book>) => {
  const { id, kind, data, how } = e.data, answer = (m: Read) => postMessage(m)
  try { if (kind === 'stl') soundStl(data); answer({ id, ready: prepare(kind === 'mesh' ? new Float32Array(data) : kind === 'stl' ? Float32Array.from(new STLLoader().parse(data).attributes.position.array) : flat(new OBJLoader().parse(new TextDecoder().decode(data))), how) }) }
  catch (err) { answer({ id, bad: err instanceof Error ? err.message : '', trouble: err instanceof Refused ? err.trouble : undefined }) }
}
