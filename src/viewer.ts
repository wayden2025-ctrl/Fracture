import * as T from 'three'
import { edges, smooth } from './engine/smooth'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Fields } from './engine/analyze'
import { Markers, type Marker } from './markers'
import type { Lay } from './engine/lay'
import { NOZZLE, Printer } from './printer'
import { chart, GRID, route, where } from './engine/slice'
import { contact, studio } from './studio'
import type { Piece, Snap } from './engine/snap'
import { launch, type Tumble } from './tumble'
import { rise, type Seed } from './rise'

export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
export type Mode = 'stress' | 'limit' | 'light'

/** The plot colors, low to high. The scale beside the part uses the same steps. */
const RAMP = [[0.15, 0.27, 0.66], [0.14, 0.62, 0.78], [0.42, 0.76, 0.42], [0.98, 0.81, 0.22], [0.85, 0.14, 0.09]]
export const STEPS = 12
export function rampColor(step: number) {
  const t = step / (STEPS - 1) * 4, i = Math.min(3, Math.floor(t)), f = t - i
  return `rgb(${RAMP[i].map((v, a) => Math.round((v + (RAMP[i + 1][a] - v) * f) * 255)).join()})`
}
const glsl = (c: number[]) => `vec3(${c.map(v => v.toFixed(3)).join()})`

/** A value that moves like a weight on a spring. */
class Spring {
  v = 0
  constructor(public x: number, public to = x, public k = 60, public c = 11) {}
  step(dt: number) {
    if (calm) { this.x = this.to; return }
    for (let n = 0; n < 4; n++) { this.v += (this.k * (this.to - this.x) - this.c * this.v) * dt / 4; this.x += this.v * dt / 4 }
  }
}

const uniforms = () => ({
  uLoad: { value: 0 }, uBend: { value: 0 }, uMix: { value: 1 }, uOrders: { value: 0 }, uUse: { value: 1 }, uMode: { value: 0 }, uShow: { value: 0 },
  uTime: { value: 0 }, uPrint: { value: 1e9 }, uWave: { value: -1 }, uGrow: { value: 1e9 }, uFrom: { value: new T.Vector3() }, uNew: { value: 0 }, uMarks: { value: 1 }, uSoft: { value: 1 }, uTop: { value: 1 }, uEat: { value: -1 }, uOpen: { value: 0 }, /** new plastic swelling out of the part, 0 to 1, and how strong its outline is */ uRise: { value: 1 }, uFade: { value: 1 }, uAxis: { value: new T.Vector3(0, 0, 1) }, uEye: { value: new T.Vector3() },
  /** which way was up on the printer, and how the part is turned right now */ uUp: { value: new T.Vector3(0, 0, 1) }, /** thick lines that show how the layers would lie: their direction, then the bottom, the distance between lines and how high they reach */ uRowUp: { value: new T.Vector3(0, 0, 1) }, uRows: { value: new T.Vector3(0, 1, 0) }, uTurn: { value: new T.Matrix3() },
  /** the print plan: when each place gets its plastic, where the picture lies, the layer heights, how far along it is, the layer it is on, and how long the whole route is */
  uPath: { value: null as T.Texture | null }, uPlan: { value: new T.Vector4(0, 0, 1, 1) }, uSteps: { value: new Array<number>(14).fill(1e9) }, uDone: { value: 0 }, uPass: { value: 0 }, uSpan: { value: 1 }, uLie: { value: new T.Matrix4() },
})
/** Looks up the print plan. The same few lines decide what is drawn, what casts a shadow and which edges show. */
const PLAN = `uniform sampler2D uPath; uniform vec4 uPlan; uniform float uSteps[14], uDone, uPass, uSpan; uniform mat4 uLie;
      vec2 plan(vec2 p, float n) { vec2 q = clamp((p - uPlan.xy) / uPlan.z, 0.004, 0.996); return texture2D(uPath, vec2(q.x, (n + q.y) / uPlan.w)).rg; }
      float passAt(float z) { float n = 0.0; for (int i = 1; i < 13; i++) if (z >= uSteps[i]) n = float(i); return min(n, uPlan.w - 1.0); }
      float born(vec3 p) { return plan(p.xy, passAt(p.z)).r; }`

/** New plastic swells out of the part: every point travels from its place on the part to where it belongs. */
const RISE = `attribute vec3 root; attribute float wait; uniform float uRise; varying float vRisen;
      vec3 risen() { vRisen = 1.0; if (uRise >= 1.0) return position; float s = clamp(uRise * 1.7 - wait * 0.7, 0.0, 1.0); vec3 p = mix(root, position, s * s * s * (s * (s * 6.0 - 15.0) + 10.0)); vRisen = distance(p, root); return p; }`

function material(u: ReturnType<typeof uniforms>) {
  const m = new T.MeshPhysicalMaterial({ color: '#e6dfcf', roughness: 0.46, metalness: 0, clearcoat: 0.18, clearcoatRoughness: 0.5, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u)
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 moveA, moveB; attribute vec3 dataA, dataB; attribute float mark, delay, open;
      uniform float uBend, uMix; varying vec3 vData; varying float vMark, vDelay, vOpen; varying vec3 vRest;
      ${RISE}`)
      .replace('#include <begin_vertex>', `vec3 grownTo = risen(), transformed = grownTo + mix(moveA, moveB, uMix) * uBend;
      vData = mix(dataA, dataB, uMix); vMark = mark; vDelay = delay; vOpen = open; vRest = grownTo;`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uLoad, uOrders, uUse, uMode, uShow, uTime, uPrint, uWave, uGrow, uNew, uMarks, uSoft, uTop, uEat, uOpen; uniform vec3 uFrom, uAxis, uEye, uUp, uRowUp, uRows; uniform mat3 uTurn;
      varying vec3 vData; varying float vMark, vDelay, vOpen, vRisen; varying vec3 vRest; bool isCut, isTop, isFront; float infill, fresh, depth_; vec3 cut, lie, eye_, ray_;
      ${PLAN}
      // Stressed clear plastic between two polarizers: each color of light
      // goes dark and bright at its own spacing, set by its wavelength.
      vec3 bands(float order) {
        vec3 wave = vec3(620.0, 540.0, 455.0) / 560.0;
        vec3 c = pow(sin(3.14159 * order / wave), vec3(2.0));
        return mix(c * c * 0.92 + 0.02, vec3(0.32), 0.45 * smoothstep(3.5, 7.0, order));
      }
      vec3 heat(float t) {
        // Clean band edges: each step blends into the next over one pixel.
        t = clamp(t, 0.0, 0.9999) * ${STEPS}.0; float edge = clamp(fwidth(t), 0.0, 0.5);
        t = min(floor(t) + smoothstep(1.0 - edge, 1.0, fract(t)), ${STEPS - 1}.0) / ${STEPS - 1}.0 * 4.0;
        vec3 c = mix(${glsl(RAMP[0])}, ${glsl(RAMP[1])}, clamp(t, 0.0, 1.0));
        c = mix(c, ${glsl(RAMP[2])}, clamp(t - 1.0, 0.0, 1.0)); c = mix(c, ${glsl(RAMP[3])}, clamp(t - 2.0, 0.0, 1.0));
        return pow(mix(c, ${glsl(RAMP[4])}, clamp(t - 3.0, 0.0, 1.0)), vec3(2.2));
      }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      bool making = uPrint < 1e8; isCut = isTop = isFront = false; fresh = 0.0; infill = 1.0;
      if (making) {
        lie = (uLie * vec4(vRest, 1.0)).xyz; float at = born(lie); bool laid = at <= uDone && uDone > 0.0; fresh = laid ? exp(-(uDone - at) * uSpan * 9.0) : 0.0;
        if (gl_FrontFacing) { if (!laid) discard; }
        else {
          // Looking into the open top. Follow the view down through the layer being laid: it meets fresh plastic, its front end, or the layer below.
          eye_ = (uLie * vec4(uEye, 1.0)).xyz; ray_ = lie - eye_; if (ray_.z > -1e-4 || uDone <= 0.0) discard;
          float from = (uSteps[int(uPass) + 1] - eye_.z) / ray_.z, low = (uSteps[int(uPass)] - eye_.z) / ray_.z, to = min(1.0, low), hit = -1.0; if (from > 1.0) discard;
          vec2 s; float last = from;
          for (int i = 0; i <= 7; i++) { float t = mix(from, to, float(i) / 7.0); s = plan(eye_.xy + ray_.xy * t, uPass); if (s.g > 0.5 && s.r <= uDone) { hit = t; isTop = i == 0; break; } last = t; }
          if (hit < 0.0) { if (low >= 1.0 || uPass < 0.5) discard; hit = low; s = plan(eye_.xy + ray_.xy * hit, max(0.0, uPass - 1.0)); }
          else if (!isTop) { isFront = true; for (int i = 0; i < 5; i++) { float t = (last + hit) * 0.5; vec2 q = plan(eye_.xy + ray_.xy * t, uPass); if (q.g > 0.5 && q.r <= uDone) { hit = t; s = q; } else last = t; } }
          isCut = true; cut = eye_ + ray_ * hit; depth_ = (s.g - 0.5) * 16.0 * uPlan.z / 128.0; fresh = exp(-max(0.0, uDone - s.r) * uSpan * 9.0);
        }
      }
      // Plastic less than 0.2 mm above the part would flicker against it, so it stays hidden.
      if (vDelay < uWave || vRisen < 0.2) discard;
      float grown = distance(vRest, uFrom); if (grown > uGrow || grown < uEat) discard;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 lit = uMode < 0.5 ? heat(vData.z * uLoad / uTop) : uMode < 1.5 ? heat(vData.y * uLoad) : bands(vData.x * uLoad * uOrders);
      // The top of the print: an outer wall, crossed lines inside, and full lines for the first and last layer.
      if (isCut && !isFront) {
        vec2 q = vec2(cut.x + cut.y, cut.x - cut.y) * 0.7071 / 2.1, w = fwidth(q) + 0.001, line = abs(fract(q) - 0.5); float level = isTop ? uPass : uPass - 1.0;
        vec2 bar = 1.0 - smoothstep(vec2(0.11) - w * 0.5, vec2(0.11) + w * 0.5, line);
        float wall = 1.0 - smoothstep(1.1, 1.4, depth_), full = level < 0.5 || level > uPlan.w - 1.5 ? 1.0 : 0.0;
        float rows = fract(q.x * 4.2), fine = 1.0 - smoothstep(0.2, 0.6, w.x * 4.2);
        infill = max(max(max(bar.x, bar.y), wall), full * (1.0 - 0.3 * fine * smoothstep(0.62, 1.0, abs(rows - 0.5) * 2.0)));
        diffuseColor.rgb *= mix(vec3(0.20, 0.16, 0.13), vec3(1.0), infill) * (isTop ? 1.0 : 0.86);
      }
      bool torn = vMark > 4.5 && vMark < 5.5; float added = max(uNew, step(5.5, vMark));
      float on = uShow * (torn ? 0.0 : 1.0) * (1.0 - added * 0.75) * (uMode < 1.5 ? 1.0 : smoothstep(0.05, 0.45, vData.x * uLoad * uOrders) * 0.94);
      diffuseColor.rgb = mix(diffuseColor.rgb, lit, on);
      // New material: amber outline color over the plot.
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.22, 0.03), added);
      // Where it tore, the plastic turns pale, with the printed layers showing.
      if (torn) { float row = dot(vRest, uAxis) / 0.6; diffuseColor.rgb = vec3(1.0, 0.94, 0.83) * mix(0.9, 1.0, mix(smoothstep(0.12, 0.3, abs(fract(row) - 0.5)), 0.95, smoothstep(0.3, 0.8, fwidth(row)))); }
      diffuseColor.rgb *= mix(1.0, mix(0.32, 1.0, vOpen), uOpen * (1.0 - on * 0.45));
      if (uRows.z > 0.0) {
        float high = dot(vRest, uRowUp) - uRows.x, row = high / uRows.y, thin = fwidth(row), line = 1.0 - smoothstep(0.13, 0.13 + max(thin, 0.02) * 1.5, abs(fract(row) - 0.5));
        diffuseColor.rgb *= mix(1.0, 0.42, line * smoothstep(0.002, 0.012, thin) * smoothstep(0.0, uRows.y * 2.0, uRows.z - high));
      }
      float mk = vMark > 0.5 && vMark < 4.5 && !isCut ? uMarks : 0.0;
      vec3 tint = vMark > 3.5 ? vec3(0.66, 0.05, 0.07) : vMark > 2.5 ? vec3(0.95, 0.55, 0.06) : vMark > 1.5 ? vec3(0.12, 0.36, 0.86) : vec3(0.08, 0.46, 0.27);
      diffuseColor.rgb = mix(diffuseColor.rgb, tint, mk * 0.85);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      // Plots stay close to the scale colors: mostly own color, a little shading.
      totalEmissiveRadiance += diffuseColor.rgb * on * 0.62; diffuseColor.rgb *= 1.0 - on * 0.68;
      float seam = fresh * 0.9 + smoothstep(uSoft, 0.0, uGrow - grown) * step(uGrow, 1e8);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.42, 0.12), min(seam, 1.0) * 0.75); totalEmissiveRadiance += vec3(1.0, 0.30, 0.05) * fresh * fresh * 0.22;`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
      material.clearcoat *= 1.0 - max(uShow, isCut ? 1.0 : 0.0) * 0.8; if (uShow > 0.0) material.specularF90 *= 0.5;
      if (isCut) { material.clearcoat = 0.0; material.specularColor = vec3(0.0); material.specularF90 = 0.0; }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        // Real printed layers, 0.2 mm each, and 0.42 mm lines on flat tops. They fade out before they get finer than the screen.
        vec3 up = normalize((viewMatrix * vec4(uTurn * uAxis, 0.0)).xyz); float flat_ = smoothstep(0.9, 0.99, abs(dot(normal, up)));
        vec3 way = normalize(cross(uAxis, abs(uAxis.x) > 0.5 ? vec3(0.0, 1.0, 1.0) : vec3(1.0, 1.0, 0.0) * (abs(uAxis.y) > 0.5 ? vec3(1.0, 0.0, 0.0) : vec3(1.0)) + vec3(0.0, 0.0, abs(uAxis.y) > 0.5 ? 1.0 : 0.0)));
        float layer = dot(vRest, uAxis) / 0.2, row = dot(vRest, way) / 0.42;
        float a = (fract(layer) - 0.5) * (1.0 - smoothstep(0.16, 0.55, fwidth(layer))) * (1.0 - flat_), b = (fract(row) - 0.5) * (1.0 - smoothstep(0.16, 0.55, fwidth(row))) * flat_;
        vec3 side = normalize((viewMatrix * vec4(uTurn * way, 0.0)).xyz);
        if (isFront) normal = normalize(mix(normalize(vViewPosition), normalize((viewMatrix * vec4(uTurn * uUp, 0.0)).xyz), 0.35)); else if (isCut) normal = normalize((viewMatrix * vec4(uTurn * uUp, 0.0)).xyz); else normal = normalize(normal + (up - normal * dot(up, normal)) * a * 0.62 + (side - normal * dot(side, normal)) * b * 0.4);
      }`)
  }
  return m
}

export function mises(s: ArrayLike<number>, o: number) {
  const x = s[o], y = s[o + 1], z = s[o + 2]
  return Math.sqrt(Math.max(0, ((x - y) ** 2 + (y - z) ** 2 + (z - x) ** 2) / 2 + 3 * (s[o + 3] ** 2 + s[o + 4] ** 2 + s[o + 5] ** 2)))
}

/** The shadow of a part that is still being printed: only what is already there. */
function growing(u: ReturnType<typeof uniforms>) {
  const m = new T.MeshDepthMaterial({ side: T.DoubleSide })
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u)
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vRest; ${PLAN}`).replace('#include <clipping_planes_fragment>', 'if (born((uLie * vec4(vRest, 1.0)).xyz) >= uDone) discard;')
  }
  return m
}

/** The shadow of new plastic grows with it. */
function rising(u: ReturnType<typeof uniforms>) {
  const m = new T.MeshDepthMaterial({ side: T.DoubleSide })
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u)
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${RISE}`).replace('#include <begin_vertex>', 'vec3 transformed = risen();')
  }
  return m
}

/** 1 while edge lines are shown. */
const LINES = { value: 1 }
/** Crisp part edges that bend together with the surface. */
function edgeLines(g: T.BufferGeometry, u: ReturnType<typeof uniforms>, lines?: Int32Array) {
  const p = g.getAttribute('position').array as Float32Array, from = lines ?? edges(p, 28), at = new Float32Array(from.length * 3), e = new T.BufferGeometry()
  for (let i = 0; i < from.length; i++) for (let k = 0; k < 3; k++) at[i * 3 + k] = p[from[i] * 3 + k]
  e.setAttribute('position', new T.BufferAttribute(at, 3))
  for (const n of ['moveA', 'moveB']) e.setAttribute(n, new T.BufferAttribute(new Float32Array(at.length), 3))
  const m = new T.ShaderMaterial({
    uniforms: { ...u, uLine: LINES }, transparent: true,
    vertexShader: 'attribute vec3 moveA, moveB; uniform float uBend, uMix; varying vec3 vRest; void main() { vRest = position; vec4 at = modelViewMatrix * vec4(position + mix(moveA, moveB, uMix) * uBend, 1.0); at.xyz *= 0.9994; gl_Position = projectionMatrix * at; }',
    fragmentShader: 'uniform float uPrint, uGrow, uWave, uEat, uFade, uLine; uniform vec3 uFrom, uUp; varying vec3 vRest; ' + PLAN + ' void main() { if (uLine < 0.5 || uPrint < 1e8 && born((uLie * vec4(vRest, 1.0)).xyz) >= uDone || distance(vRest, uFrom) > uGrow || distance(vRest, uFrom) < uEat || uWave >= 0.0) discard; gl_FragColor = vec4(0.09, 0.12, 0.16, 0.8 * uFade); }',
  })
  const l = new T.LineSegments(e, m); l.frustumCulled = false; l.userData.from = from
  return l
}

function geometry(p: Float32Array, normals?: Float32Array) {
  const g = new T.BufferGeometry(), n = p.length / 3
  g.setAttribute('position', new T.BufferAttribute(p, 3))
  if (normals) g.setAttribute('normal', new T.BufferAttribute(normals, 3)); else g.computeVertexNormals()
  for (const [name, d] of [['moveA', 3], ['moveB', 3], ['dataA', 3], ['dataB', 3], ['mark', 1], ['delay', 1], ['open', 1]] as const) g.setAttribute(name, new T.BufferAttribute(new Float32Array(n * d), d))
  ;(g.getAttribute('open') as T.BufferAttribute).array.fill(1)
  return g
}

/** The new plastic of one version, with its results. seeds: where each piece grows from. */
export interface Patch { p: Float32Array; f: Fields; at: number[]; whole: boolean; open?: Float32Array; normals?: Float32Array; soft?: boolean; seeds?: Seed[] }
const even = (x: number) => { const k = Math.min(1, Math.max(0, x)); return k * k * k * (k * (k * 6 - 15) + 10) }

export class Viewer {
  renderer: T.WebGLRenderer
  scene = new T.Scene()
  camera = new T.PerspectiveCamera(17, 1, 1, 5000)
  controls: OrbitControls
  root = new T.Group()
  /** Turns the part between lying on the printer and standing for the test. */
  private pose = new T.Group()
  u = uniforms(); pu = uniforms()
  body?: T.Mesh<T.BufferGeometry, T.Material>
  patch?: T.Mesh<T.BufferGeometry, T.Material>
  edges?: T.LineSegments
  private pickMesh?: T.Mesh
  private cubes?: T.InstancedMesh
  markers = new Markers()
  private sun = new T.DirectionalLight('#fff1dc', 2.3)
  private floor: T.Mesh
  private printer = new Printer()
  /** full-screen opening: slower print, wider view, and a slow sway */
  opening = false
  /** moves the picture sideways and up, in pixels, without turning the part */
  shiftX = new Spring(0, 0, 26, 10); shiftY = new Spring(0, 0, 26, 10)
  private cubeU = { uFront: { value: 0 }, uOut: { value: -1 }, uTime: { value: 0 } }
  size = 100
  load = new Spring(0, 0, 46, 5.2)
  mix = new Spring(1, 1, 24, 9)
  private fly?: { t: number; d: number; p0: T.Vector3; p1: T.Vector3; q0: T.Vector3; q1: T.Vector3 }
  private runs: { t: number; d: number; f: (k: number) => void; end?: () => void }[] = []
  private last = 0; private avg = 1 / 60; private rough = 0; private owed = 0; private time = 0
  /** Seconds to move on by. A late frame does not make everything jump: the lost time is made up over the next frames. */
  private beat(now: number) {
    const real = this.last ? Math.max(0, (now - this.last) / 1000) : 1 / 60, r = Math.min(real, 0.5); this.last = now
    this.rough += (Math.abs(r - this.avg) - this.rough) * 0.05; this.avg += (r - this.avg) * 0.12
    const step = Math.min(r, Math.max(this.avg * 1.5, 0.02)); this.owed = Math.min(0.5, this.owed + r - step)
    const back = Math.min(this.owed, step * 0.15); this.owed -= back; return { real, step: step + back }
  }
  private touch = contact(); private under = contact()
  /** soft shadows under the two halves of a broken part: the one that stays, and where the loose one stood */
  private soles = [contact(), contact()] as const
  private center = new T.Vector3()
  onFrame?: () => void
  /** original on one side, the changed version on the other */
  compare = false
  /** where the divider stands, 0 to 1 from the left */
  split = 0.5
  private whole = false

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 1
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    const light = () => { this.scene.environment = new T.PMREMGenerator(this.renderer).fromScene(studio(), 0.02).texture }; light()
    // The computer can take the graphics card away, for example after sleep. The studio light was drawn on it, so it is made again.
    canvas.addEventListener('webglcontextrestored', light)
    this.scene.environmentIntensity = 0.55
    this.camera.up.set(0, 0, 1)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.radius = 5; this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.02
    const rim = new T.DirectionalLight('#cfe4f5', 1.1); rim.position.set(-3, 4, 1.5)
    this.floor = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShadowMaterial({ opacity: 0.16, color: '#1b2733', depthWrite: false }))
    this.floor.receiveShadow = true
    this.floor.renderOrder = -2
    this.scene.add(this.sun, this.sun.target, rim, this.floor, this.printer.group, this.touch.mesh, this.under.mesh, ...this.soles.map(q => q.mesh), this.pose)
    this.pose.add(this.root)
    this.root.add(this.markers.group)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.07; this.controls.enablePan = false
    this.controls.addEventListener('start', () => { this.fly = undefined })
    new ResizeObserver(() => { const w = this.wide2, h = this.high2; this.resize(); if (!this.warm && this.last && (w !== this.wide2 || h !== this.high2)) this.draw() }).observe(canvas.parentElement!)
    this.resize()
    this.renderer.setAnimationLoop(now => this.frame(now))
  }

  private wide2 = 0; private high2 = 0
  resize() {
    const r = this.canvas.parentElement!.getBoundingClientRect(), w = Math.max(r.width, 1), h = Math.max(r.height, 1)
    // Setting the size wipes the picture, so only do it when the size is new.
    if (w === this.wide2 && h === this.high2) return
    this.wide2 = w; this.high2 = h
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  animate(seconds: number, f: (k: number) => void, end?: () => void) {
    if (calm) { f(1); end?.(); return }
    f(0); const r = { t: 0, d: seconds, f, end }; this.runs.push(r); return r
  }

  /** lay: which way up it prints. quiet: just show it, without printing it again. */
  setPart(original: Float32Array, fine: Float32Array, normals: Float32Array, lay: Lay, ready?: () => void, quiet = false, lines?: Int32Array) {
    this.runs = []; this.making = null; this.lean = undefined; this.tilted = false; for (const u of [this.u, this.pu]) u.uRows.value.z = 0
    this.mend(true); this.dropCubes(); this.ghost(null, undefined, true); this.web(null); this.sketch(null); this.setPatch(null, true); this.markers.clear()
    if (this.edges) { this.root.remove(this.edges); this.edges.geometry.dispose(); (this.edges.material as T.Material).dispose() }
    if (this.body) { this.root.remove(this.body); this.body.geometry.dispose(); this.body.material.dispose() }
    const g = geometry(fine, normals), other = original !== this.pickMesh?.geometry.getAttribute('position').array
    g.computeBoundingBox()
    const box = g.boundingBox!, c = box.getCenter(new T.Vector3()), s = box.getSize(new T.Vector3())
    this.center.copy(c); this.size = s.length()
    this.root.position.set(-c.x, -c.y, -c.z)
    this.body = new T.Mesh(g, material(this.u)); this.body.castShadow = true; this.body.receiveShadow = true; this.body.frustumCulled = false
    const pg = new T.BufferGeometry(); pg.setAttribute('position', new T.BufferAttribute(original, 3)); pg.computeBoundingSphere()
    this.pickMesh = new T.Mesh(pg, new T.MeshBasicMaterial({ side: T.DoubleSide })); this.pickMesh.position.copy(this.root.position); this.pickMesh.updateMatrixWorld(true)
    this.edges = edgeLines(g, this.u, lines); this.body.userData.edges = this.edges
    this.root.add(this.body, this.edges)
    const d = this.size, up = new T.Vector3().setComponent(lay.axis, lay.sign), floor = -s.z / 2
    this.floor.scale.setScalar(d * 8); this.floor.position.z = floor - d * 0.0175
    this.touch.set(fine, box, d); this.touch.mesh.position.set(0, 0, floor + d * 0.0006); this.u.uOpen.value = 0
    for (const u of [this.u, this.pu]) u.uUp.value.copy(up)
    this.printer.size(d); this.printer.group.position.z = floor
    this.sun.position.set(d * 0.7, -d * 0.9, d * 1.7)
    const sc = this.sun.shadow.camera; sc.left = sc.bottom = -d; sc.right = sc.top = d; sc.near = d * 0.1; sc.far = d * 5; sc.updateProjectionMatrix(); this.sun.shadow.normalBias = d * 0.004
    this.camera.near = d * 0.15; this.camera.far = d * 60
    this.controls.minDistance = d * 1.1; this.controls.maxDistance = d * 14
    this.u.uShow.value = 0; this.u.uWave.value = -1; this.u.uSoft.value = this.pu.uSoft.value = d * 0.016; this.u.uMarks.value = 1
    this.load.x = this.load.to = 0; this.load.v = 0
    // Another part has another size, so the camera starts over. The same part keeps the view it had.
    if (calm || quiet) { this.warm = 0; this.heavy = undefined; this.settle(); if (other) { this.fly = undefined; this.home(true) } ready?.(); return }
    this.make(fine, up, floor, ready)
  }
  /** Trade the part for another one: the old one fades out, and the new one is only seen once it is ready. */
  async swap(change: () => void) {
    const c = this.canvas, wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms)); if (calm) return change()
    const out = c.animate([{ opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' }); await wait(230)
    try { change(); this.last = 0; this.draw(); await wait(60) } finally { out.cancel(); c.animate([{ opacity: 0, scale: 1.03 }, { opacity: 1, scale: 1 }], { duration: 560, easing: 'cubic-bezier(.2,.8,.2,1)' }) }
  }

  private making: (() => void) | null = null
  private shadow = growing(this.u)
  private wide = new Spring(0, 0, 22, 9); private comp = new Spring(1, 1, 26, 10)
  get busy() { return !!this.making }
  /** Go straight to the finished part. */
  skip() { this.making?.() }
  /** The part stands on its plate, ready for the test, and the printer is gone. */
  private settle() {
    this.making = null; this.scene.environmentIntensity = 0.55; this.sun.intensity = 2.3; if (this.body) { this.body.customDepthMaterial = undefined; this.body.material.polygonOffset = true } this.printer.gone(); this.printer.group.position.z = this.touch.mesh.position.z - this.size * 0.0006
    this.pose.position.set(0, 0, 0); this.pose.quaternion.identity(); this.u.uPrint.value = 1e9; this.touch.fade(1); this.under.fade(0); (this.floor.material as T.ShadowMaterial).opacity = 0.16; this.controls.enabled = true
    for (const u of [this.u, this.pu]) u.uTurn.value.identity()
  }

  /** Print the part lying down, layer by layer, then slide it out of the printer and stand it up. */
  private make(fine: Float32Array, up: T.Vector3, floor: number, ready?: () => void) {
    const d = this.size, n = fine.length / 3, c = this.center, z = new T.Vector3(0, 0, 1), lay = new T.Quaternion().setFromUnitVectors(up, z), q = new Float32Array(fine.length), v = new T.Vector3()
    const place = () => { const b = new T.Box3(); for (let i = 0; i < n; i++) { v.fromArray(fine, i * 3).sub(c).applyQuaternion(lay).toArray(q, i * 3); b.expandByPoint(v) } return b }
    let box = place()
    // The long side runs across the plate.
    if (box.max.y - box.min.y > (box.max.x - box.min.x) * 1.15) { lay.premultiply(new T.Quaternion().setFromAxisAngle(z, Math.PI / 2)); box = place() }
    const tall = box.max.z - box.min.z, big = this.opening
    this.under.set(q, box, d)
    // One plan for the nozzle and for the plastic, made from the part itself, so the nozzle is always where the part grows.
    const r = route(q, { min: box.min.toArray(), max: box.max.toArray() }, d, big ? 10.5 : 6), N = r.passes, map = chart(r), half = new Uint16Array(map.length); for (let i = 0; i < map.length; i++) half[i] = T.DataUtils.toHalfFloat(map[i])
    this.u.uPath.value?.dispose(); const pic = new T.DataTexture(half, GRID, GRID * N, T.RGFormat, T.HalfFloatType); pic.minFilter = pic.magFilter = T.LinearFilter; pic.needsUpdate = true
    this.u.uPath.value = pic; this.u.uPlan.value.set(r.x, r.y, r.size, N); this.u.uSteps.value = Array.from({ length: 14 }, (_, i) => r.heights[i] ?? 1e9); this.u.uSpan.value = r.lengths.reduce((a, b) => a + b) / d
    this.u.uLie.value.makeTranslation(0, 0, -box.min.z).multiply(new T.Matrix4().makeRotationFromQuaternion(lay)).multiply(new T.Matrix4().makeTranslation(-c.x, -c.y, -c.z)); this.body!.customDepthMaterial = this.shadow
    // The part is normally pushed back a hair so its edge lines show. On the plate that would hide its bottom, which carries the picture of the open top.
    this.body!.material.polygonOffset = false
    // While it turns, its lowest point stays on the plate. Worked out once for 32 steps of the turn.
    const turn = new T.Quaternion(), low32 = Array.from({ length: 33 }, (_, i) => { turn.slerpQuaternions(lay, new T.Quaternion(), i / 32); const w = z.clone().applyQuaternion(turn.clone().invert()); let m = Infinity; for (let k = 0; k < n; k++) m = Math.min(m, (fine[k * 3] - c.x) * w.x + (fine[k * 3 + 1] - c.y) * w.y + (fine[k * 3 + 2] - c.z) * w.z); return m })
    const wait = big ? 1.1 : 0.45, T1 = big ? 7 : 3.2, T2 = big ? 3.4 : 2.1, layers = Math.max(1, Math.round(tall / 0.2)), hh = tall / d, GAP = 0.1, soft = (x: number) => { const k = Math.min(1, Math.max(0, x)); return k * k * k * (k * (k * 6 - 15) + 10) }
    this.printer.start(); this.controls.enabled = false; this.u.uMarks.value = 0; this.fly = undefined; this.wide.x = this.wide.to = big ? 1 : 0; this.comp.x = 1; (this.floor.material as T.ShadowMaterial).opacity = 0; this.touch.fade(0)
    // The print starts and stops gently and moves evenly in between.
    const even = (x: number) => { const a = 0.05, w = 1 / (1 - a); return x < a ? w * x * x / (2 * a) : x > 1 - a ? 1 - w * (1 - x) ** 2 / (2 * a) : w * (x - a / 2) }
    // The plate sinks by one layer each time a layer is full. The nozzle tip is always exactly on top of the new one.
    const top = (k: number) => { let h = r.heights[1]; for (let i = 1; i < N; i++) h += (r.heights[i + 1] - r.heights[i]) * soft((k - r.starts[i]) / 0.016 + 0.5); return h / d }
    const way = r, show = (t: number) => {
      const k = even(Math.min(1, Math.max(0, (t - wait) / (T1 - wait)))), e = Math.min(1, Math.max(0, (t - T1) / T2)), near_ = soft(t / wait), rest = soft(e / 0.16), h = top(k) + GAP * (1 - near_ + rest), plate = floor + (hh + GAP - h) * d, s = soft((e - 0.42) / 0.55), back = 15 * Math.max(0, (e - 0.07) / 0.93) ** 2.2
      const at = where(way, k); this.u.uPrint.value = k >= 1 ? 1e9 : 0; this.u.uDone.value = k; this.u.uPass.value = at.pass
      this.printer.group.position.z = plate; this.printer.drop(NOZZLE - h)
      // It backs off the part first, shuts its door once that is clear, then curves away out of the picture.
      this.printer.away(back, 16 * Math.max(0, (e - 0.42) / 0.58) ** 2)
      this.printer.print(k, this.tick, near_ * (1 - rest), at.x / d, at.y / d, Math.round(Math.min(1, top(k) / hh) * (k > 0 ? 1 : 0) * layers), layers)
      this.pose.quaternion.slerpQuaternions(lay, new T.Quaternion(), s); const i = Math.min(31, Math.floor(s * 32)), f = s * 32 - i, [L0, L1, L2, L3] = [Math.max(0, i - 1), i, i + 1, Math.min(32, i + 2)].map(j => low32[j])
      this.pose.position.z = plate - (L1 + 0.5 * f * (L2 - L0 + f * (2 * L0 - 5 * L1 + 4 * L2 - L3 + f * (3 * (L1 - L2) + L3 - L0)))) + Math.sin(Math.PI * s) * d * 0.14
      turn.copy(this.pose.quaternion); const m = new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(turn)); for (const u of [this.u, this.pu]) u.uTurn.value.copy(m)
      this.under.mesh.position.z = plate - d * 0.0004; this.under.fade(soft((k / way.starts[1] - 0.4) / 0.8) * (1 - soft(s * 4))); this.touch.fade(soft((s - 0.75) * 4)); (this.floor.material as T.ShadowMaterial).opacity = 0.16 * soft((e - 0.5) * 2)
      // One camera move: the whole machine, in close while it prints, then back out for the test.
      const near = soft((t - 0.15) / (T1 * 0.62)), out = soft((e - 0.05) / 0.95), slim = this.camera.aspect < 1, W = this.wide.x, home = this.homeView()
      const far = big ? { dir: [0.5, -0.88, 0.2], r: slim ? 31 : 17.5, z: (slim ? 0.95 : 1.66) - NOZZLE } : { dir: [0.46, -0.86, 0.36], r: slim ? 9 : 6.6, z: 0.05 }, close = { dir: [0.26 + 0.1 * Math.sin(t * 0.35), -0.9, 0.3], r: slim ? 7 : 4.3 + 0.5 * W, z: 0.06 }
      // A bit more studio light on the machine and the fresh plastic. It fades to normal for the test.
      this.scene.environmentIntensity = 0.55 + 0.33 * (1 - out); this.sun.intensity = 2.3 + 0.7 * (1 - out)
      const dir = new T.Vector3(...far.dir).normalize().lerp(new T.Vector3(...close.dir).normalize(), near).normalize().lerp(home.dir, out).normalize(), r = Math.exp(T.MathUtils.lerp(T.MathUtils.lerp(Math.log(far.r), Math.log(close.r), near), Math.log(home.r), out)) * this.comp.x
      const look = new T.Vector3(0, 0, T.MathUtils.lerp(T.MathUtils.lerp(floor + (hh + far.z) * d, floor + (hh + close.z) * d, near), 0, out)); this.controls.target.copy(look); this.camera.position.copy(look).addScaledVector(dir, r * d); this.camera.lookAt(look)
    }
    const end = () => { if (this.making !== end) return; if (run) this.runs = this.runs.filter(q => q !== run); const done = !run || !this.opening || run.t < run.d; this.settle(); this.animate(0.4, k => { this.u.uMarks.value = Math.max(this.u.uMarks.value, k) }); if (done) this.home(); ready?.() }
    this.making = end
    const run = this.animate(T1 + T2, k => show(k * (T1 + T2)), end)
    if (big && !calm) { this.heavy = () => { show(T1 * 0.55); return () => show(0) }; this.prepare() }
  }
  /** The part lies the way it would print, instead of standing the way it is used. */
  tilted = false
  private lean?: Viewer['runs'][number]
  /** Lay the part down one way and show its layers, or null to stand it up again. */
  tilt(lay: Lay | null) {
    if (!this.body || this.making || this.parts || (!lay && !this.tilted)) return
    const d = this.size, c = this.center, up = new T.Vector3(0, 0, 1), from = this.pose.quaternion.clone(), to = new T.Quaternion(), high = this.pose.position.z, floor = this.touch.mesh.position.z - d * 0.0006, v = new T.Vector3(), turn = new T.Quaternion(), was = this.tilted
    let end = 0
    if (lay) {
      const way = new T.Vector3().setComponent(lay.axis, lay.sign), fine = this.body.geometry.getAttribute('position').array as Float32Array, q = new Float32Array(fine.length), box = new T.Box3(), more = this.patch?.geometry.getAttribute('position').array
      to.setFromUnitVectors(way, up); let low = Infinity, base = Infinity, top = -Infinity
      const m = new T.Matrix4().makeRotationFromQuaternion(to).elements, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]
      for (let i = 0; i < fine.length; i += 3) {
        const X = fine[i] - c.x, Y = fine[i + 1] - c.y, Z = fine[i + 2] - c.z
        for (let a = 0; a < 3; a++) { const s = q[i + a] = m[a] * X + m[a + 4] * Y + m[a + 8] * Z; if (s < lo[a]) lo[a] = s; if (s > hi[a]) hi[a] = s }
      }
      box.min.fromArray(lo); box.max.fromArray(hi); base = lo[2] + c.dot(way); top = hi[2] + c.dot(way); low = lo[2]; if (more) for (let i = 0; i < more.length; i += 3) { v.fromArray(more, i); base = Math.min(base, v.dot(way)); low = Math.min(low, v.sub(c).applyQuaternion(to).z) }
      end = floor - low; this.under.set(q, box, d); this.under.mesh.position.z = floor + d * 0.0006
      for (const u of [this.u, this.pu]) { u.uRowUp.value.copy(way); u.uRows.value.set(base, d / 34, 0) }
      this.reach = (top - base) * 1.15 + d * 0.06
    }
    if (this.lean) this.runs = this.runs.filter(r => r !== this.lean)
    this.tilted = true; const ease = (x: number) => { const k = Math.min(1, Math.max(0, x)); return k * k * k * (k * (k * 6 - 15) + 10) }, far = from.angleTo(to), rows = this.u.uRows.value.z
    this.lean = this.animate(lay ? 1.7 : 0.9, k => {
      const s = ease(lay ? k / 0.62 : k); turn.slerpQuaternions(from, to, s); this.pose.quaternion.copy(turn); this.pose.position.z = high + (end - high) * s + Math.sin(Math.PI * s) * d * 0.1 * Math.min(1, far)
      const m = new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(turn)); for (const u of [this.u, this.pu]) { u.uTurn.value.copy(m); u.uRows.value.z = lay ? this.reach * ease((k - 0.42) / 0.58) : rows * (1 - ease(k * 1.6)) }
      if (lay) { this.touch.fade(was ? 0 : 1 - ease(s * 4)); this.under.fade(ease((s - 0.75) * 4)) } else { this.under.fade(1 - ease(s * 4)); this.touch.fade(ease((s - 0.75) * 4)) }
    }, () => { this.lean = undefined; if (!lay) { this.tilted = false; this.pose.position.set(0, 0, 0); this.pose.quaternion.identity(); this.under.fade(0) } })
    const { dir, r } = this.homeView(), look = new T.Vector3(0, 0, end); if (lay) this.flyTo(dir.multiplyScalar(r * d).add(look), look)
  }
  private reach = 0
  private tick = 0
  /** Goes to the moment that takes the longest to draw, and returns the way back. */
  private heavy?: () => () => void

  private homeView() {
    const slim = this.camera.aspect < 1, W = this.making ? this.wide.x : this.opening ? 1 : 0, dir = new T.Vector3(0.62, -0.72, 0.36).normalize().lerp(new T.Vector3(0.5, -0.82, 0.2).normalize(), W).normalize()
    return { dir, r: slim ? 4.9 + 1.7 * W : 3.9 + 0.8 * W }
  }
  home(jump = false) {
    const { dir, r } = this.homeView(), to = dir.multiplyScalar(r * this.size), look = new T.Vector3()
    if (jump) { this.controls.target.copy(look); this.camera.position.copy(to); this.controls.update(); return }
    this.flyTo(to, look)
  }

  flyTo(p: T.Vector3, look: T.Vector3, d = 1.5) {
    // The printer has its own camera move, which ends at the usual view.
    if (this.making) return
    if (calm) { this.camera.position.copy(p); this.controls.target.copy(look); return }
    this.fly = { t: 0, d, p0: this.camera.position.clone(), p1: p, q0: this.controls.target.clone(), q1: look }
  }

  /** Look along a direction, as the view cube does. */
  viewFrom(d: number[]) {
    const v = new T.Vector3(...d).normalize()
    if (Math.abs(v.z) > 0.99) { v.y = -0.001; v.normalize() }
    this.flyTo(v.multiplyScalar(this.size * (this.camera.aspect < 1 ? 4.9 : 3.9)), new T.Vector3())
  }

  /** World axes as seen on screen: rows are screen right, up and toward you. */
  axes() { const e = this.camera.matrixWorldInverse.elements; return [[e[0], e[4], e[8]], [e[1], e[5], e[9]], [e[2], e[6], e[10]]] }

  /** Swing around to look straight at a spot on the surface. */
  lookAt(at: number[], normal: number[]) {
    const q = this.world(at), n = new T.Vector3(...normal), v = this.camera.position.clone().sub(this.controls.target).normalize()
    const dir = n.multiplyScalar(0.8).add(v.multiplyScalar(0.7)); if (dir.length() < 0.2) dir.set(0.6, -0.7, 0.3)
    dir.normalize(); if (dir.z < -0.35) { dir.z = -0.35; dir.normalize() }
    // The whole part stays in the picture.
    this.flyTo(q.clone().multiplyScalar(0.35).add(dir.multiplyScalar(this.size * (this.camera.aspect < 1 ? 5.4 : 4.5) * this.back)), q.clone().multiplyScalar(0.35))
  }

  /** Walks around to another side, from as far away as the usual view, and a little higher in the picture, clear of the cards below. */
  walkTo(dir: number[], seconds: number) { const low = new T.Vector3(0, 0, -0.17 * this.size); this.flyTo(new T.Vector3(...dir).normalize().multiplyScalar(this.homeView().r * this.size).add(low), low, seconds) }

  /** Keep the bottom of the picture free for this many pixels: the part moves up and new views stand back a little. */
  roomBelow(px: number) { if (this.opening) return; this.shiftY.to = -px / 2; this.back = px ? 1 + Math.min(0.32, px / Math.max(1, this.canvas.clientHeight) * 0.75) : 1; if (calm) this.shiftY.x = this.shiftY.to }
  private back = 1
  /** Look along a direction at a point, with the whole part still in the picture. */
  lookFrom(at: number[], dir: number[]) {
    const q = this.world(at).multiplyScalar(0.3)
    this.flyTo(q.clone().add(new T.Vector3(...dir).normalize().multiplyScalar(this.size * (this.camera.aspect < 1 ? 5.6 : 4.5) * this.back)), q)
  }

  world(at: number[]) { return new T.Vector3(...at).sub(this.center) }

  /** Screen position of a point on the part, following its bend. */
  project(at: number[], move?: number[]) {
    const v = this.world(at)
    if (move) v.add(new T.Vector3(...move).multiplyScalar(this.u.uBend.value))
    const seen = v.clone().project(this.camera), r = this.canvas.getBoundingClientRect()
    return { x: (seen.x + 1) / 2 * r.width, y: (1 - seen.y) / 2 * r.height }
  }

  pick(e: { clientX: number; clientY: number }): { tri: number; at: number[] } | null {
    if (!this.pickMesh || this.making) return null
    const r = this.canvas.getBoundingClientRect(), ray = new T.Raycaster()
    ray.setFromCamera(new T.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera)
    const hit = ray.intersectObject(this.pickMesh, false)[0]
    return hit ? { tri: hit.faceIndex!, at: hit.point.add(this.center).toArray() } : null
  }

  /** Soft shading from how much sky each corner sees. Fades in when it is ready. */
  setOpen(open: Float32Array) {
    const a = this.body?.geometry.getAttribute('open') as T.BufferAttribute | undefined; if (!a || a.count !== open.length) return
    a.array.set(open); a.needsUpdate = true; this.animate(0.8, k => { this.u.uOpen.value = k })
  }
  /** Printed layers follow the direction chosen for the print. */
  setLayers(axis: number) { for (const u of [this.u, this.pu]) u.uAxis.value.set(+(axis === 0), +(axis === 1), +(axis === 2)) }
  mark(values: Float32Array) {
    const a = this.body!.geometry.getAttribute('mark') as T.BufferAttribute
    a.array.set(values); a.needsUpdate = true
  }

  setMarkers(list: Marker[]) {
    const ray = new T.Raycaster(), mesh = this.pickMesh!, simple = mesh.geometry.getAttribute('position').count < 180000
    this.markers.set(list, {
      size: this.size, vertices: this.body!.geometry.getAttribute('position').array,
      hits: (from, dir) => { if (!simple) return []; ray.set(from.clone().sub(this.center).addScaledVector(dir, this.size * 0.002), dir); 
        // The same spots are asked for again when the result comes in, and looking through a detailed part takes a while.
        const key = [from.x, from.y, from.z, dir.x, dir.y, dir.z].map(x => x.toFixed(3)).join(), known: Map<string, number[]> = mesh.userData.hits ??= new Map(); let far = known.get(key)
        if (!far) known.set(key, far = ray.intersectObject(mesh, false).map(h => h.distance))
        return far },
    })
  }
  /** How far one corner of the surface has moved on screen. */
  private moved = (i: number, out: T.Vector3) => {
    const g = this.body!.geometry, a = g.getAttribute('moveA').array, b = g.getAttribute('moveB').array, k = this.u.uMix.value, s = this.u.uBend.value
    return out.set(a[i] + (b[i] - a[i]) * k, a[i + 1] + (b[i + 1] - a[i + 1]) * k, a[i + 2] + (b[i + 2] - a[i + 2]) * k).multiplyScalar(s)
  }

  /** The real cubes from the solver take the place of the part, spreading out from the force. */
  private gray = (() => {
    const m = new T.MeshStandardMaterial({ color: '#c3ccd5', roughness: 0.6 }), u = this.cubeU
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, u)
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float wait; uniform float uFront, uOut, uTime; varying float vHot;')
        .replace('#include <begin_vertex>', `float a = smoothstep(wait - 0.02, wait + 0.10, uFront) * (1.0 - smoothstep(wait - 0.02, wait + 0.10, uOut));
          float ring = exp(-pow((fract(uTime * 0.55) * 1.3 - wait) * 9.0, 2.0)); vHot = ring;
          vec3 transformed = position * a * (1.0 - ring * 0.22);`)
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHot;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.30, 0.85), vHot);')
    }
    return m
  })()
  showCubes(at: Float32Array, h: number, from: number[]) {
    this.dropCubes()
    const n = at.length / 3, g = new T.BoxGeometry(h * 0.92, h * 0.92, h * 0.92), delay = new Float32Array(n), body = this.body!.geometry
    let far = 1
    const pos = body.getAttribute('position').array, bd = body.getAttribute('delay') as T.BufferAttribute
    for (let i = 0; i < bd.count; i++) far = Math.max(far, bd.array[i] = Math.hypot(pos[i * 3] - from[0], pos[i * 3 + 1] - from[1], pos[i * 3 + 2] - from[2]))
    for (let i = 0; i < bd.count; i++) bd.array[i] /= far
    bd.needsUpdate = true
    const m = this.gray, u = this.cubeU
    const c = new T.InstancedMesh(g, m, n), mat = new T.Matrix4()
    for (let i = 0; i < n; i++) { c.setMatrixAt(i, mat.makeTranslation(at[i * 3], at[i * 3 + 1], at[i * 3 + 2])); delay[i] = Math.hypot(at[i * 3] - from[0], at[i * 3 + 1] - from[1], at[i * 3 + 2] - from[2]) / far }
    g.setAttribute('wait', new T.InstancedBufferAttribute(delay, 1))
    c.frustumCulled = false; c.castShadow = true
    this.cubes = c; this.root.add(c)
    u.uOut.value = -1
    this.cubing = this.animate(1.1, k => { u.uFront.value = k * 1.15; this.u.uWave.value = k >= 1 ? 2 : k * 1.15 })
  }
  private cubing?: unknown
  dropCubes() { if (this.cubes) { this.root.remove(this.cubes); this.cubes.geometry.dispose(); this.cubes.dispose(); this.cubes = undefined } }

  private write(mesh: T.Mesh<T.BufferGeometry, T.Material>, f: Fields, now: number, fresh: boolean) {
    const g = mesh.geometry, a3 = g.getAttribute('moveA') as T.BufferAttribute, b3 = g.getAttribute('moveB') as T.BufferAttribute, a2 = g.getAttribute('dataA') as T.BufferAttribute, b2 = g.getAttribute('dataB') as T.BufferAttribute
    for (const [a, b] of [[a3, b3], [a2, b2]]) for (let i = 0; i < a.array.length; i++) a.array[i] += (b.array[i] - a.array[i]) * now
    b3.array.set(f.move)
    for (let i = 0; i < f.use.length; i++) { b2.array[i * 3] = f.bands[i]; b2.array[i * 3 + 1] = f.use[i]; b2.array[i * 3 + 2] = mises(f.stress, i * 6) }
    if (fresh) { a3.array.set(b3.array); a2.array.set(b2.array) }
    for (const a of [a3, b3, a2, b2]) a.needsUpdate = true
    const lines = mesh.userData.edges as T.LineSegments | undefined
    if (lines) {
      const from = lines.userData.from as Int32Array
      for (const [n, src] of [['moveA', a3], ['moveB', b3]] as const) {
        const e = lines.geometry.getAttribute(n) as T.BufferAttribute
        for (let i = 0; i < from.length; i++) for (let k = 0; k < 3; k++) e.array[i * 3 + k] = src.array[from[i] * 3 + k]
        e.needsUpdate = true
      }
    }
  }

  bendScale = 1
  /** draw the bending, made larger so it can be seen */
  bend = false
  /** Plot scale: color tops out at this stress, MPa. */
  setTop(mpa: number) { this.u.uTop.value = this.pu.uTop.value = mpa }
  /** Show the chosen faces over the plot while someone looks at the setup again. */
  /** While the sides are being picked, the part is plain and shows only what is fixed and pushed. */
  /** The edge lines can be switched off. The setting stays for the next part and the next fix. */
  showEdges(on: boolean) { LINES.value = on ? 1 : 0 }
  showMarks(on: boolean) { this.u.uMarks.value = on ? 1 : 0; this.u.uShow.value = on ? 0 : 1; const lines = this.patch?.userData.edges as T.Object3D | undefined; if (this.patch) this.patch.visible = !on; if (lines) lines.visible = !on && !!this.edges?.visible }
  /** Fit the polarized bands and the drawn bending to this load. */
  scaleTo(f: Fields, peak: number, biggest: number) {
    let top = 0
    for (let i = 0; i < f.bands.length; i++) if (f.use[i] <= peak) top = Math.max(top, f.bands[i])
    for (const u of [this.u, this.pu]) { u.uOrders.value = 4.2 / top; u.uUse.value = 1 }
    this.bendScale = Math.max(1, this.size * 0.045 / Math.max(biggest, 1e-9))
  }
  showResult(f: Fields, peak: number, biggest: number, done: () => void) {
    this.write(this.body!, f, 1, true)
    this.mix.x = this.mix.to = 1; this.mix.v = 0
    this.scaleTo(f, peak, biggest)
    this.u.uMarks.value = 0
    this.load.x = 0; this.load.v = 0; this.load.to = 0
    // On a slow computer the change to cubes may still be running. It must not hide the part again afterwards.
    this.runs = this.runs.filter(q => q !== this.cubing); this.cubeU.uFront.value = 1.15
    this.animate(1.0, k => { this.cubeU.uOut.value = k * 1.15; this.u.uWave.value = k >= 1 ? -1 : 2; if (k > 0) this.revealBody(k * 1.15) }, () => { this.dropCubes(); this.u.uWave.value = -1; this.u.uGrow.value = 1e9; done() })
  }
  private from = new T.Vector3()
  setForceCenter(p: number[]) { this.from.set(p[0], p[1], p[2]) }
  /** Part returns in the same wave the cubes leave in. */
  private revealBody(k: number) {
    const far = this.size
    this.u.uWave.value = -1; this.u.uFrom.value.copy(this.from); this.u.uGrow.value = k * far
    this.u.uShow.value = 1
  }

  setMode(m: Mode) { this.u.uMode.value = this.pu.uMode.value = m === 'stress' ? 0 : m === 'limit' ? 1 : 2 }

  /** Blend from the current stresses to the stresses of another version. Whole: the patch replaces the part. */
  preview(f: Fields, patch: Patch | null, original: Fields, quiet = false) {
    this.mend(true)
    // Side by side needs the original kept exactly, not the blend on screen.
    if (this.compare && patch) { this.write(this.body!, original, 1, true); this.write(this.body!, f, 1, false); this.mix.x = this.mix.to = 1 }
    else { this.write(this.body!, f, Math.min(1, Math.max(0, this.mix.x)), false); this.mix.x = calm ? 1 : 0; this.mix.to = 1 }
    this.mix.v = 0
    // The colors cool down once the new plastic has reached the spot, not before.
    const cool = () => { this.mix.to = 1; if (!this.opening) this.load.v += this.load.to * 2.5 }
    if (!quiet && !calm && patch?.p.length) this.mix.to = this.mix.x
    this.setPatch(patch, quiet, cool)
    if (!quiet && !patch?.p.length) cool()
  }

  private trials: { m: T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>; to: number; now: number }[] = []
  /** Show a shape the search is trying: a see-through draft that fades into the next one. */
  private orange = new T.MeshPhysicalMaterial({ color: '#f08a3c', roughness: 0.45, clearcoat: 0.18, transparent: true, opacity: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
  ghost(p: Float32Array | null, normals?: Float32Array, now = false) {
    if (this.parts) p = null
    for (const q of this.trials) q.to = 0
    if (now || calm) { for (const q of this.trials) this.dropTrial(q); this.trials = [] }
    if (!p) return
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(p, 3)); g.setAttribute('normal', new T.BufferAttribute(normals ?? smooth(p), 3))
    const m = new T.Mesh(g, this.orange.clone()); m.renderOrder = 2; this.root.add(m); this.trials.push({ m, to: 0.62, now: 0 })
    if (calm) m.material.opacity = 0.62
  }
  private dropTrial(q: Viewer['trials'][number]) { this.root.remove(q.m); q.m.geometry.dispose(); q.m.material.dispose() }
  private fadeTrials(dt: number) {
    for (const q of [...this.trials]) {
      q.now += Math.max(-dt / 0.45, Math.min(dt / 0.3, q.to - q.now)); q.m.material.opacity = Math.max(0, q.now)
      if (q.to === 0 && q.now <= 0) { this.dropTrial(q); this.trials.splice(this.trials.indexOf(q), 1) }
    }
  }

  /** The arms the search is trying right now. They slide from one drawing to the next, so you can watch it look for the best spot. */
  private beams: { m: T.Mesh<T.BoxGeometry, T.MeshPhysicalMaterial>; now: Float32Array; to: Float32Array; k: number; on: boolean }[] = []
  private box = new T.BoxGeometry(1, 1, 1)
  private rim = new T.EdgesGeometry(this.box)
  private rimLook = new T.LineBasicMaterial({ color: '#ffe2c4', transparent: true, opacity: 0.9 })
  private stack = 2
  sketch(bars: Float32Array | null, axis = this.stack) {
    if (this.parts) bars = null
    this.stack = axis; const n = bars ? bars.length / 8 : 0
    while (this.beams.length < n) {
      const m = new T.Mesh(this.box, this.orange.clone()); m.material.opacity = 0.86; m.matrixAutoUpdate = false; m.frustumCulled = false; m.visible = false; m.renderOrder = 2
      const e = new T.LineSegments(this.rim, this.rimLook); e.frustumCulled = false; e.renderOrder = 3; m.add(e); this.root.add(m); this.beams.push({ m, now: new Float32Array(8), to: new Float32Array(8), k: 0, on: false })
    }
    for (const [i, b] of this.beams.entries()) {
      b.on = i < n; if (!b.on) continue
      b.to.set(bars!.subarray(i * 8, i * 8 + 8))
      // An arm has no front or back. Without this it would spin around when its ends trade places.
      const far = (o: number) => { let s = 0; for (let k = 0; k < 3; k++) s += (b.now[k] - b.to[o + k]) ** 2 + (b.now[3 + k] - b.to[3 - o + k]) ** 2; return s }
      if (b.k > 0 && far(3) < far(0)) for (let k = 0; k < 3; k++) { const t = b.to[k]; b.to[k] = b.to[3 + k]; b.to[3 + k] = t }
      if (b.k <= 0 || calm) b.now.set(b.to)
    }
  }
  private slide(dt: number) {
    const x = new T.Vector3(), y = new T.Vector3(), z = new T.Vector3().setComponent(this.stack, 1), a = new T.Vector3(), b = new T.Vector3(), near = calm ? 1 : 1 - Math.exp(-dt * 8)
    for (const q of this.beams) {
      q.k = calm ? +q.on : Math.max(0, Math.min(1, q.k + (q.on ? dt : -dt) / 0.28)); q.m.visible = q.k > 0; if (!q.m.visible) continue
      for (let i = 0; i < 8; i++) q.now[i] += (q.to[i] - q.now[i]) * near
      a.fromArray(q.now, 0); b.fromArray(q.now, 3); x.subVectors(b, a); const L = x.length() || 1e-3; x.divideScalar(L); y.crossVectors(z, x).normalize()
      const s = even(q.k); q.m.matrix.makeBasis(x.multiplyScalar(L), y.multiplyScalar(Math.max(1e-3, q.now[6] * s)), z.clone().multiplyScalar(Math.max(1e-3, q.now[7]))).setPosition(a.add(b).multiplyScalar(0.5)); q.m.matrixWorldNeedsUpdate = true
    }
  }

  /** The braces being compared, as thin lines across the part. The strongest are drawn last and stay longest. */
  private threads: { m: T.LineSegments<T.BufferGeometry, T.LineBasicMaterial>; n: number; age: number; out: boolean }[] = []
  web(lines: Float32Array | null) {
    for (const q of this.threads) q.out = true
    if (!lines?.length || this.parts) return
    const n = lines.length / 7, order = Array.from({ length: n }, (_, i) => i).sort((a, b) => lines[a * 7 + 6] - lines[b * 7 + 6]), at = new Float32Array(n * 6), tint = new Float32Array(n * 6), a = new T.Color('#4fb3bf'), b = new T.Color('#ff9a4a'), c = new T.Color()
    order.forEach((o, i) => { at.set(lines.subarray(o * 7, o * 7 + 6), i * 6); c.lerpColors(a, b, Math.max(0, Math.min(1, lines[o * 7 + 6])) ** 2); for (const k of [0, 3]) tint.set([c.r, c.g, c.b], i * 6 + k) })
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(at, 3)); g.setAttribute('color', new T.BufferAttribute(tint, 3)); g.setDrawRange(0, calm ? n * 2 : 0)
    const m = new T.LineSegments(g, new T.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: calm ? 0.7 : 0, depthWrite: false })); m.renderOrder = 3; m.frustumCulled = false; this.root.add(m); this.threads.push({ m, n, age: 0, out: false })
  }
  private weave(dt: number) {
    for (const q of [...this.threads]) {
      q.age += dt; const o = q.m.material, k = Math.min(1, q.age / 1.6)
      if (!calm) q.m.geometry.setDrawRange(0, Math.ceil(q.n * (1 - (1 - k) ** 2)) * 2)
      o.opacity += Math.max(-dt / 0.7, Math.min(dt / 0.5, (q.out ? 0 : 0.7) - o.opacity))
      if (q.out && o.opacity <= 0.001) { this.root.remove(q.m); q.m.geometry.dispose(); o.dispose(); this.threads.splice(this.threads.indexOf(q), 1) }
    }
  }

  /** The version that was on the part before. It sinks back while the new one grows. */
  private leaving: { m: T.Mesh<T.BufferGeometry, T.Material>; lines?: T.LineSegments; u: ReturnType<typeof uniforms>; whole: boolean }[] = []
  private clear() { for (const q of this.leaving) this.dropOld(q); this.leaving = []; if (!this.whole) this.u.uEat.value = -1 }
  private dropOld(q: Viewer['leaving'][number]) { this.root.remove(q.m); q.m.geometry.dispose(); q.m.material.dispose(); q.m.customDepthMaterial?.dispose(); if (q.lines) { this.root.remove(q.lines); q.lines.geometry.dispose(); (q.lines.material as T.Material).dispose() } }
  private roots = new WeakMap<Float32Array, ReturnType<typeof rise>>()
  /** Work out where new plastic grows from. Done once, when a version arrives, so showing it later is instant. */
  rootsOf(q: Pick<Patch, 'p' | 'at' | 'seeds'>) {
    let r = this.roots.get(q.p); if (!r) this.roots.set(q.p, r = rise(q.p, this.body!.geometry.getAttribute('position').array as Float32Array, q.seeds?.length ? q.seeds : [{ at: q.at }]))
    return r
  }
  private setPatch(q: Patch | null, quiet = false, reached = () => {}) {
    const d = this.size
    if (this.patch) {
      // Its look moves to its own settings, so the new plastic can use the shared ones.
      const old = { m: this.patch, lines: this.patch.userData.edges as T.LineSegments | undefined, u: this.pu, whole: this.whole }, from = old.u.uRise.value, r0 = old.u.uGrow.value; this.patch = undefined
      this.pu = uniforms(); for (const k of Object.keys(this.pu) as (keyof ReturnType<typeof uniforms>)[]) { const a = old.u[k].value as unknown, b = this.pu[k] as { value: unknown }; b.value = a && typeof a === 'object' && 'clone' in a && !(a instanceof T.Texture) ? (a as T.Vector3).clone() : Array.isArray(a) ? [...a] : a }
      this.leaving.push(old)
      if (quiet || calm || (old.whole && q?.whole)) this.clear()
      else {
        old.m.castShadow = true
        this.animate(old.whole ? 1.1 : 0.75, k => {
          if (!this.leaving.includes(old)) return
          if (old.whole) { const r = Math.min(r0, d * 1.3) * (1 - even(k)); old.u.uGrow.value = r; this.u.uEat.value = r }
          else { old.u.uRise.value = from * (1 - k); old.u.uFade.value = Math.max(0, 1 - k * 3) }
          if (k >= 1) { this.leaving.splice(this.leaving.indexOf(old), 1); this.dropOld(old); if (old.whole) this.u.uEat.value = -1 }
        })
      }
    } else if (quiet) this.clear()
    const wasWhole = this.leaving.some(o => o.whole)
    this.whole = !!q?.whole; if (!wasWhole) this.u.uEat.value = -1
    if (this.body) this.body.castShadow = !this.whole
    if (!q) return
    const u = this.pu, m = new T.Mesh(geometry(q.p, q.normals ?? smooth(q.p)), material(u)); m.castShadow = true; m.frustumCulled = false; m.receiveShadow = this.whole
    // A flowing layer has no real edges to draw.
    if (!q.soft) { const e = edgeLines(m.geometry, u); e.visible = this.edges?.visible ?? true; m.userData.edges = e; this.root.add(e) }
    this.write(m, q.f, 1, true)
    if (q.open) (m.geometry.getAttribute('open') as T.BufferAttribute).array.set(q.open); u.uOpen.value = q.open ? 1 : 0
    u.uNew.value = q.whole ? 0 : 1; u.uMarks.value = 0; u.uRise.value = u.uFade.value = 1; u.uGrow.value = 1e9
    for (const o of [this.u, u]) o.uFrom.value.set(q.at[0], q.at[1], q.at[2])
    const move = !quiet && !calm && q.p.length > 0
    if (move && !q.whole) {
      const from = this.rootsOf(q)
      m.geometry.setAttribute('root', new T.BufferAttribute(from.root, 3)); m.geometry.setAttribute('wait', new T.BufferAttribute(from.wait, 1)); m.customDepthMaterial = rising(u)
    }
    let far = 0
    if (q.whole) for (let i = 0; i < q.p.length; i += 3) far = Math.max(far, Math.hypot(q.p[i] - q.at[0], q.p[i + 1] - q.at[1], q.p[i + 2] - q.at[2]))
    this.patch = m; this.root.add(m); let told = false
    const at = (k: number) => {
      if (q.whole) { const r = k >= 1 ? 1e9 : even(k) * far * 1.05; u.uGrow.value = r; u.uShow.value = 1; this.u.uEat.value = r }
      // First the outline, then the plastic fills it, then the colors.
      else { u.uFade.value = even(Math.min(1, k / 0.22)); u.uRise.value = Math.min(1, Math.max(0, (k - 0.14) / 0.74)); u.uShow.value = 0.86 * even(Math.max(0, (k - 0.66) / 0.34)) }
      if (!told && k >= 0.5) { told = true; if (!quiet) reached() }
    }
    if (!move) return at(1)
    // Turn to the spot first, so nobody misses the plastic going on.
    let run: { t: number } | undefined
    run = this.animate(q.whole ? 2 : 2.5, k => { if (this.patch !== m) return; if (run && k < 0.1 && this.fly && this.fly.t < 0.62) run.t = 0; else at(k) })
  }

  private crumb = new T.MeshStandardMaterial({ color: '#f4e6c8', roughness: 0.7, flatShading: true })
  /** The two halves after it broke, and the crumbs. */
  private parts?: { stay: T.Mesh; loose: T.Mesh; tumble: Tumble; chips: T.InstancedMesh; bits: { at: T.Vector3; v: T.Vector3; r: T.Vector3; w: T.Vector3; s: number }[]; t: number; back: number; floor: number; done?: () => void; rest?: () => void }
  get broken() { return !!this.parts }
  /** it broke, and there was time to look at it */
  get still() { return !!this.parts && this.parts.t > 2.6 }
  /** Snap the part at its weak spot. push: the load's direction, at: its middle. rest is called when the loose piece lies still. */
  snap(q: Snap, push: number[], at: number[], rest: () => void) {
    this.mend(true); this.clear(); const d = this.size, m = this.body!, second = this.patch, g0 = m.geometry, g1 = second?.geometry, split = g0.getAttribute('position').count
    const half = (s: Piece) => {
      const g = geometry(s.p, s.normals), mark = g.getAttribute('mark') as T.BufferAttribute
      for (const n of ['moveA', 'moveB', 'dataA', 'dataB'] as const) { const to = g.getAttribute(n).array, a = g0.getAttribute(n).array, b = g1?.getAttribute(n).array; for (let i = 0; i < s.from.length; i++) { const f = s.from[i], w = s.share[i], src = f < split ? a : b, k = f < split ? f : f - split, o = Math.floor(i / 3) * 3; if (src && w) for (let c = 0; c < 3; c++) to[o + c] += w * src[k * 3 + c] } }
      for (let i = 0; i < s.kind.length; i++) mark.array[i] = s.kind[i] === 1 ? 5 : s.kind[i] === 2 ? 6 : 0
      const o = new T.Mesh(g, material(this.u)); o.castShadow = o.receiveShadow = true; o.frustumCulled = false
      const l = edgeLines(g, this.u, s.lines); for (const n of ['moveA', 'moveB'] as const) { const to = l.geometry.getAttribute(n).array, src = g.getAttribute(n).array; for (let i = 0; i < s.lines.length; i++) for (let c = 0; c < 3; c++) to[i * 3 + c] = src[s.lines[i] * 3 + c] }
      o.add(l); return o
    }
    const stay = half(q.stay), loose = half(q.fall), c = this.center
    const floor = this.touch.mesh.position.z, body = launch(q, push, at, c, d, floor), crack = new T.Vector3(...q.at).sub(c)
    const bits = Array.from({ length: 34 }, (_, i) => { const r = (k: number) => { const s = Math.sin(i * 91.7 + k * 47.3) * 9341.7; return s - Math.floor(s) }; return { at: crack.clone().add(new T.Vector3(r(1) - 0.5, r(2) - 0.5, r(3) - 0.5).multiplyScalar(d * 0.05)), v: new T.Vector3(r(4) - 0.5, r(5) - 0.5, r(6) * 0.75).multiplyScalar(d * 2.1), r: new T.Vector3(r(7), r(8), r(9)).multiplyScalar(6), w: new T.Vector3(r(10) - 0.5, r(11) - 0.5, r(12) - 0.5).multiplyScalar(18), s: d * (0.003 + 0.008 * r(13) ** 2) } })
    const chips = new T.InstancedMesh(new T.TetrahedronGeometry(1), this.crumb, bits.length); chips.castShadow = true; chips.frustumCulled = false
    const box = g0.boundingBox!; this.soles.forEach((s, i) => { s.set((i ? q.fall : q.stay).p, box, d); s.mesh.position.set(0, 0, floor); s.fade(1) }); this.touch.fade(0)
    this.scene.add(chips); this.root.add(stay); this.scene.add(loose)
    for (const o of [m, second, this.edges, second?.userData.edges as T.Object3D | undefined]) if (o) { o.userData.was = o.visible; o.visible = false }
    this.parts = { stay, loose, tumble: body, chips, bits, t: 0, back: -1, floor, rest }
    if (calm) { for (let i = 0; i < 900; i++) this.fall(1 / 120) }
  }
  private fall(dt: number) {
    const q = this.parts; if (!q) return
    q.t += dt
    // The snap itself plays slowly, then the piece drops at normal speed.
    const slow = q.t < 0.32 ? 0.22 : Math.min(1, 0.22 + (q.t - 0.32) * 2.6), h = dt * slow, o = new T.Object3D()
    if (q.back < 0) {
      q.tumble.step(h)
      for (const b of q.bits) { b.v.z -= this.size * 11 * h; b.at.addScaledVector(b.v, h); b.r.addScaledVector(b.w, h); if (b.at.z < q.floor + b.s * 0.5) { b.at.z = q.floor + b.s * 0.5; b.v.set(b.v.x * 0.45, b.v.y * 0.45, Math.abs(b.v.z) < this.size * 0.4 ? 0 : -b.v.z * 0.3); b.w.multiplyScalar(0.4) } }
      if (q.rest && (q.tumble.still > 0.2 || q.t > 3.2)) { const f = q.rest; q.rest = undefined; f() }
    } else {
      // Run it back: the piece goes home the way it came and the crack closes.
      q.back = Math.min(1, q.back + dt / 1.25)
    }
    // Backwards along its own path, so it never cuts through the half that stayed.
    if (q.back >= 0) { const e = q.back < 0.5 ? 4 * q.back ** 3 : 1 - (-2 * q.back + 2) ** 3 / 2; q.tumble.rewind(1 - e) }
    q.tumble.place(q.loose, this.center.clone()); this.soles[1].fade(even(1 - q.tumble.moved / (this.size * 0.07)))
    q.bits.forEach((b, i) => { o.position.copy(b.at); o.rotation.set(b.r.x, b.r.y, b.r.z); o.scale.setScalar(b.s * (q.back < 0 ? 1 : 1 - q.back)); o.updateMatrix(); q.chips.setMatrixAt(i, o.matrix) }); q.chips.instanceMatrix.needsUpdate = true
    if (q.back >= 1) { const f = q.done; this.mend(true); f?.() }
  }
  /** Put the part back together. now: at once. */
  mend(now = false, done?: () => void) {
    const q = this.parts; if (!q) { done?.(); return }
    if (!now && !calm) { q.rest = undefined; q.done = done; q.back = 0; return }
    this.parts = undefined
    for (const o of [q.stay, q.loose]) { const l = o.children[0] as T.LineSegments; l.geometry.dispose(); (l.material as T.Material).dispose(); o.removeFromParent(); o.geometry.dispose(); (o.material as T.Material).dispose() }
    for (const s of this.soles) s.fade(0)
    this.touch.fade(1); q.chips.removeFromParent(); q.chips.geometry.dispose(); q.chips.dispose()
    for (const o of [this.body, this.patch, this.edges, this.patch?.userData.edges as T.Object3D | undefined]) if (o) o.visible = o.userData.was ?? true
    done?.()
  }

  /** Draw one side: 0 the original, 1 the changed version. */
  private side(n: 0 | 1) {
    const eat = this.u.uEat.value, mix = this.u.uMix.value, cast = this.body!.castShadow, lines = this.patch?.userData.edges as T.LineSegments | undefined, seen = lines?.visible
    if (!n) { this.u.uEat.value = -1; this.u.uMix.value = 0; this.body!.castShadow = true; if (this.patch) this.patch.visible = false; if (lines) lines.visible = false }
    this.renderer.render(this.scene, this.camera)
    this.u.uEat.value = eat; this.u.uMix.value = mix; this.body!.castShadow = cast; if (this.patch) this.patch.visible = true; if (lines) lines.visible = seen!
  }

  private aspect(a: number, zoom = 1) { if (this.camera.aspect !== a || this.camera.zoom !== zoom) { this.camera.aspect = a; this.camera.zoom = zoom; this.camera.updateProjectionMatrix() } }

  /** Slide the picture without changing the view of the part. */
  private offset(on: boolean) {
    const x = Math.abs(this.shiftX.x) < 0.05 ? 0 : this.shiftX.x, y = Math.abs(this.shiftY.x) < 0.05 ? 0 : this.shiftY.x, w = this.canvas.clientWidth, h = this.canvas.clientHeight, c = this.camera
    if (on && (x || y)) c.setViewOffset(w, h, -x, -y, w, h); else if (c.view?.enabled) { c.clearViewOffset() }
  }
  /** The canvas changed place on the page: start from where the part was, then glide to the middle. from: the old frame. */
  glideFrom(from: DOMRect) {
    const now = this.canvas.parentElement!.getBoundingClientRect(); this.resize(); if (from.height < 2 || now.height < 2) return this.home(true)
    this.camera.position.sub(this.controls.target).multiplyScalar(now.height / from.height).add(this.controls.target)
    this.comp.x = now.height / from.height; this.wide.to = 0
    this.shiftX.x += from.left + from.width / 2 - now.left - now.width / 2; this.shiftY.x += from.top + from.height / 2 - now.top - now.height / 2
    this.shiftX.to = this.shiftY.to = 0; if (calm) this.shiftX.x = this.shiftY.x = 0
  }

  private draw() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, two = this.compare && !!this.patch, r = this.renderer
    this.offset(true); this.aspect(w / h); r.setViewport(0, 0, w, h)
    if (!two) { r.setScissorTest(false); r.render(this.scene, this.camera); return }
    // Both versions fill the same view. The divider decides how much of each one shows.
    const x = Math.round(w * this.split); r.setScissorTest(true)
    for (const n of [0, 1] as const) { const from = n ? x : 0, wide = n ? w - x : x; if (wide <= 0) continue; r.setScissor(from, 0, wide, h); this.side(n) }
  }

  /** Still pictures for the report: the original, and the changed version if one is shown, at the study load. */
  pictures(w: number, h: number): string[] {
    const r = this.renderer, p = this.camera.position.clone(), t = this.controls.target.clone(), q = this.camera.quaternion.clone(), old = [this.u, this.pu].map(u => [u.uLoad.value, u.uBend.value, u.uMix.value]), out: string[] = []
    r.setPixelRatio(1); r.setSize(w, h, false); r.setScissorTest(false); r.setViewport(0, 0, w, h); this.offset(false); this.aspect(w / h)
    this.camera.position.set(0.62, -0.72, 0.36).normalize().multiplyScalar(this.size * 3.7); this.camera.lookAt(0, 0, 0)
    for (const u of [this.u, this.pu]) { u.uLoad.value = 1; u.uBend.value = this.bend ? this.bendScale : 0; u.uMix.value = 1 }
    r.setClearColor('#eef2f6', 1)
    for (const n of this.patch ? [0, 1] as const : [1] as const) { this.side(n); out.push(this.canvas.toDataURL('image/jpeg', 0.9)) }
    r.setClearColor('#000000', 0)
    ;[this.u, this.pu].forEach((u, i) => { [u.uLoad.value, u.uBend.value, u.uMix.value] = old[i] })
    this.camera.position.copy(p); this.controls.target.copy(t); this.camera.quaternion.copy(q)
    r.setPixelRatio(this.ratio); this.wide2 = 0; this.resize(); this.draw()
    return out
  }

  private slow = 0
  private ratio = Math.min(devicePixelRatio, 2)
  get sharp() { return this.ratio }
  /** Slower computers get fewer pixels instead of a choppy picture, in one step. A steady 30 frames a second is left alone. */
  private pace(real: number) {
    if (document.hidden || real > 0.4) return
    this.slow = this.avg > 0.036 || (this.avg > 0.021 && this.rough > 0.005) ? this.slow + 1 : Math.max(0, this.slow - 2)
    if (this.slow > (this.opening ? 150 : 40) && this.ratio > 1 && !this.making) { this.ratio = Math.max(1, Math.min(this.ratio - 0.25, this.ratio * Math.sqrt(0.017 / this.avg))); this.slow = -60; this.renderer.setPixelRatio(this.ratio) }
  }
  /** Everything is prepared for drawing before the first picture, so nothing stops to load while it moves. */
  private warm = 0
  private prepare() {
    const mine = ++this.warm, go = () => { if (this.warm !== mine) return; this.warm = 0; this.trySharp(); this.last = 0; this.hold = 4; this.canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, easing: 'ease-out' }) }
    // The cubes and the trial shapes come later. One tiny piece of each, out of sight, gets their materials ready now.
    const g = new T.BoxGeometry(1e-6, 1e-6, 1e-6); g.setAttribute('wait', new T.InstancedBufferAttribute(new Float32Array(1), 1))
    const early = [new T.Mesh(g, this.orange), new T.InstancedMesh(g, this.gray, 1), new T.InstancedMesh(g, this.crumb, 1)]; for (const m of early) { m.castShadow = true; m.frustumCulled = false; this.root.add(m) }
    const done = () => { go(); for (const m of early) this.root.remove(m); g.dispose() }
    this.renderer.compileAsync(this.scene, this.camera).then(done, done); setTimeout(go, 2500)
  }
  /** Draw a few hidden pictures and time them, so the sharpness suits this computer from the start. Changing it later stops the motion for a moment. */
  private trySharp() {
    const gl = this.renderer.getContext(), dot = new Uint8Array(4), t: number[] = [], back = this.heavy?.(); this.pose.updateMatrixWorld(true); this.pose.worldToLocal(this.u.uEye.value.copy(this.camera.position)).add(this.center)
    for (let i = 0; i < 5; i++) { const a = performance.now(); this.draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, dot); t.push(performance.now() - a) }
    back?.(); this.heavy = undefined; const ms = Math.min(...t.slice(1)), low = Math.min(1.35, this.ratio)
    if (ms > 5.5 && this.ratio > low) { this.ratio = Math.max(low, this.ratio * Math.sqrt(5.5 / ms)); this.renderer.setPixelRatio(this.ratio); this.draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, dot) }
  }
  private hold = 0
  private sway = { t: 0, a: 0 }

  private frame(now: number) {
    if (this.warm) return
    const { real, step } = this.beat(now), dt = Math.min(step, 0.05), t = this.time += step; this.tick = dt; this.load.c = this.opening ? 13 : 5.2; this.wide.step(dt); this.comp.step(dt)
    // The first pictures are the slow ones, so the motion waits for them.
    if (this.hold) this.hold--
    else for (const r of [...this.runs]) {
      r.t += step; const k = Math.min(1, r.t / r.d); r.f(k)
      if (k >= 1) { this.runs.splice(this.runs.indexOf(r), 1); r.end?.() }
    }
    if (this.fly) {
      const f = this.fly; f.t = Math.min(1, f.t + dt / f.d)
      const e = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2
      this.controls.target.lerpVectors(f.q0, f.q1, e)
      // Swing along an arc instead of cutting through the part.
      // It walks around the part at a steady height, so even a half turn never tips over the top.
      const a = f.p0.clone().sub(f.q0), b = f.p1.clone().sub(f.q1), l = T.MathUtils.lerp(a.length(), b.length(), e), high = (p: T.Vector3) => Math.asin(T.MathUtils.clamp(p.z / p.length(), -1, 1)), z = T.MathUtils.lerp(high(a), high(b), e), t0 = Math.atan2(a.y, a.x), turn = Math.atan2(b.y, b.x) - t0, way = t0 + Math.atan2(Math.sin(turn), Math.cos(turn)) * e
      this.camera.position.set(Math.cos(way) * Math.cos(z), Math.sin(way) * Math.cos(z), Math.sin(z)).multiplyScalar(l).add(this.controls.target)
      if (f.t >= 1) this.fly = undefined
    }
    this.pace(real)
    this.load.step(dt); this.mix.step(dt); this.shiftX.step(dt); this.shiftY.step(dt)
    for (const u of [this.u, this.pu, ...this.leaving.map(q => q.u)]) { u.uLoad.value = Math.max(0, this.load.x); u.uBend.value = this.bend ? this.load.x * this.bendScale : 0; u.uMix.value = Math.min(1.2, this.mix.x); u.uTime.value = t }
    this.cubeU.uTime.value = t; this.pose.updateMatrixWorld(true); this.pose.worldToLocal(this.u.uEye.value.copy(this.camera.position)).add(this.center)
    // The force and supports appear once the part stands ready for the test.
    this.markers.group.visible = !this.making && !this.parts && !this.tilted
    this.fall(dt); this.fadeTrials(dt); this.weave(dt); this.slide(dt)
    if (this.body) this.markers.update(t, this.u.uShow.value ? Math.max(0, this.load.x) : null, this.moved, calm)
    this.controls.update()
    // Whatever happens to the view, the part never gets lost.
    if (!this.making && !Number.isFinite(this.camera.position.lengthSq() + this.controls.target.lengthSq())) this.home(true)
    // Seen from below, the plate would hide the part.
    this.printer.plate.visible = this.touch.mesh.visible = this.under.mesh.visible = this.soles[0].mesh.visible = this.soles[1].mesh.visible = this.camera.position.z > this.printer.group.position.z
    // A slow sway keeps the opening alive without ever hiding the supports.
    if (this.opening && !calm && !this.fly && !this.making) {
      const w = this.sway; w.t += dt; const k = Math.min(1, w.t / 4), a = 0.17 * Math.sin(w.t * 0.42) * k * k * (3 - 2 * k)
      this.camera.position.sub(this.controls.target).applyAxisAngle(this.camera.up, a - w.a).add(this.controls.target); w.a = a; this.camera.lookAt(this.controls.target)
    } else this.sway.t = this.sway.a = 0
    this.draw()
    this.onFrame?.()
  }
}
