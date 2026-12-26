import * as T from 'three'

/** The lights of a photo studio, for reflections: one big soft box above, a tall one at each side, and a warm floor. */
export function studio() {
  const s = new T.Scene(), box = (color: string, power: number, w: number, h: number, at: number[]) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(power), side: T.DoubleSide })); m.position.set(at[0], at[1], at[2]); m.lookAt(0, 0, 0); s.add(m)
  }
  const room = new T.Mesh(new T.SphereGeometry(20, 48, 24), new T.ShaderMaterial({ side: T.BackSide, vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'varying vec3 d; void main() { float z = normalize(d).z; gl_FragColor = vec4(mix(vec3(0.30, 0.27, 0.24), z > 0.0 ? vec3(0.72, 0.80, 0.84) : vec3(0.20, 0.17, 0.15), smoothstep(0.0, 1.0, abs(z))), 1.0); }' }))
  s.add(room)
  box('#fff6ea', 7, 7, 7, [3, -5, 11]); box('#ffffff', 5, 2.5, 10, [11, 1, 3]); box('#dcecff', 3.5, 2.5, 11, [-11, -3, 4]); box('#ffd9ae', 2.6, 12, 2, [0, 12, 1.5])
  return s
}

/** Dark, soft contact under the part, so it sits on the plate. Made from the shape itself: the lower the plastic, the darker. */
export function contact() {
  const n = 160, c = document.createElement('canvas'); c.width = c.height = n
  const q = c.getContext('2d')!, map = new T.CanvasTexture(c), material = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, color: '#05090b', opacity: 0 }), mesh = new T.Mesh(new T.PlaneGeometry(1, 1), material)
  mesh.renderOrder = -1
  let top = 1
  return {
    mesh,
    fade(k: number) { material.opacity = k * top },
    set(p: Float32Array, box: T.Box3, d: number) {
      const w = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) + d * 0.5, cx = (box.min.x + box.max.x) / 2, cy = (box.min.y + box.max.y) / 2, reach = d * 0.16
      let near = new Float32Array(n * n), next = new Float32Array(n * n)
      for (let t = 0; t < p.length; t += 9) {
        const z = (p[t + 2] + p[t + 5] + p[t + 8]) / 3 - box.min.z, v = Math.exp(-z / reach * 2.2); if (v < 0.03) continue
        // A few points across each triangle, so large flat ones leave no gaps.
        for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4 - a; b++) {
          const u = a / 4, k = b / 4, l = 1 - u - k, x = p[t] * u + p[t + 3] * k + p[t + 6] * l, y = p[t + 1] * u + p[t + 4] * k + p[t + 7] * l
          const i = Math.floor(((x - cx) / w + 0.5) * n), j = Math.floor((0.5 - (y - cy) / w) * n); if (i >= 0 && j >= 0 && i < n && j < n) near[i + j * n] = Math.max(near[i + j * n], v)
        }
      }
      for (let pass = 0; pass < 14; pass++) { for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) { const o = i + j * n; next[o] = (near[o] * 2 + near[o - 1] + near[o + 1] + near[o - n] + near[o + n]) / 6 } [near, next] = [next, near] }
      const img = q.createImageData(n, n); for (let i = 0; i < n * n; i++) { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255; img.data[i * 4 + 3] = Math.min(1, near[i]) ** 0.8 * 210 }
      q.putImageData(img, 0, 0); map.needsUpdate = true; mesh.scale.set(w, w, 1); top = 1
    },
  }
}
