import { readFileSync, existsSync } from 'node:fs'
import { expect, it } from 'vitest'
import * as T from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { clean, subdivide, topology } from '../src/engine/mesh'
import { bounds } from '../src/engine/voxel'
import { Markers } from '../src/markers'
import { usesFor } from '../src/uses'

// A long flat link with a bolt hole at each end and slots in between.
const file = new URL('../../plotter/out/stl/arm_link.stl', import.meta.url)
it.skipIf(!existsSync(file))('a slotted link is pulled at its two bolt holes, and the arrow stands at the pulled end', () => {
  const raw = readFileSync(file), p = clean(new STLLoader().parse(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer).attributes.position.array as Float32Array)
  const topo = topology(p), fine = subdivide(p, 2), { min, max } = bounds(p), size = [0, 1, 2].map(a => max[a] - min[a]), long = size.indexOf(Math.max(...size))
  const u = usesFor({ p, topo, fine, size }).find(q => q.id === 'pull')!, q = fine.positions, at = (t: number) => (q[t * 9 + long] + q[t * 9 + 3 + long] + q[t * 9 + 6 + long]) / 3
  expect(u).toBeTruthy()
  // Nothing further in than the bolt hole itself.
  expect(Math.max(...u.held.map(at))).toBeLessThan(min[long] + size[long] * 0.1); expect(Math.min(...u.pushed.map(at))).toBeGreaterThan(max[long] - size[long] * 0.1)
  const mesh = new T.Mesh(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(p, 3)), new T.MeshBasicMaterial({ side: T.DoubleSide })), ray = new T.Raycaster()
  const hits = (from: T.Vector3, dir: T.Vector3) => { ray.set(from, dir); return ray.intersectObject(mesh).map(h => h.distance).filter(d => d > 1e-3) }
  const dir = [0, 1, 2].map(k => +(k === long)) as [number, number, number], m = new Markers()
  for (const t of u.pushed) {
    const c = [0, 1, 2].map(a => (q[t * 9 + a] + q[t * 9 + 3 + a] + q[t * 9 + 6 + a]) / 3), a = new T.Vector3().fromArray(q, t * 9), n = new T.Vector3().fromArray(q, t * 9 + 3).sub(a).cross(new T.Vector3().fromArray(q, t * 9 + 6).sub(a)).normalize()
    m.set([{ kind: 'pushed', points: [[...c, n.x, n.y, n.z]], dir } as unknown as Parameters<Markers['set']>[0][number]], { size: Math.max(...size), vertices: q, hits })
    m.update(0, 1, (_, out) => out.set(0, 0, 0), true)
    expect(m.group.children[0].position.getComponent(long)).toBeGreaterThan(max[long] - size[long] * 0.2)
  }
}, 30000)
