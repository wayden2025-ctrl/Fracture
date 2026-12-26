import { calm } from './viewer'

/** Colors from the light in the middle out to the nearest, darkest sheet. */
const PALETTES = {
  calm: ['#86cfc6', '#3fa3a3', '#1c7c83', '#0e5764', '#083945'],
  hot: ['#ffa14a', '#f0692d', '#cf4023', '#982220', '#5c1419'],
  safe: ['#b4d873', '#62b463', '#2c8f5b', '#146c50', '#0a463d'],
  tool: ['#b3dad2', '#83bfbb', '#5aa1a5', '#38838b', '#22666f'],
}
export type Mood = keyof typeof PALETTES
const rgb = (c: string) => [1, 3, 5].map(i => (parseInt(c.slice(i, i + 2), 16) / 255) ** 2)
/** One color for each of the eleven sheets, blended from the five above. */
const sheets = (m: Mood) => { const c = PALETTES[m].map(rgb); return Array.from({ length: 11 }, (_, n) => { const x = n * 0.4, i = Math.min(3, Math.floor(x)); return c[i].map((v, a) => v + (c[i + 1][a] - v) * (x - i)) }) }

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size, middle, tilt; uniform float unit, time, wave, press, quiet, dot_;
uniform vec3 was[11], now_[11];
out vec4 color;
// How high the stack stands here. Low in the middle, higher toward the edges, in slow wide folds.
float rise(vec2 p) {
  vec2 q = p + vec2(0.20, 0.15) * vec2(sin(p.y * 2.3 + time * 0.050 + 0.9), sin(p.x * 1.9 - time * 0.043 + 2.4));
  // One long valley runs up to the right, with the part at its widest place.
  vec2 v = vec2(0.92 * q.x - 0.39 * q.y, 0.39 * q.x + 0.92 * q.y);
  float r = length(v * vec2(0.52, 1.12)), away_ = smoothstep(0.08, 0.8, length(p));
  float fold = 0.20 * sin(v.x * 2.6 + v.y * 1.1 + 0.4 + time * 0.061) + 0.15 * sin(v.x * 1.2 - v.y * 3.3 + 2.1 - time * 0.047) + 0.02 * sin(v.x * 5.0 + v.y * 2.4 + 4.0 + time * 0.07);
  return r * (0.98 + 0.12 * press) + fold * away_ + 0.12 * away_;
}
// Few and wide. Each one takes every second color.
const float N = 5.0;
void main() {
  vec2 p = (vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) - middle) / unit;
  // Nearer sheets slide further than the ones behind when the view turns.
  float far = length(p), k = rise(p + tilt * (far - 0.3)) * 3.9 - 0.35;
  vec2 g = vec2(dFdx(k), dFdy(k)); float steep = max(length(g), 1e-5), sheet = clamp(floor(k), 0.0, N), f = k - floor(k); if (k < 0.0) f = 0.5; if (k >= N) f = 0.4;
  // Light comes from the upper left. gl y points up.
  float lit = dot(g / steep, normalize(vec2(-0.55, 0.83)));
  float below = f / steep / dot_, above = (1.0 - f) / steep / dot_; if (k < 0.0) { below = 1e4; above = -k / steep / dot_; } if (k >= N) above = 1e4;
  float soft = 1.0 - 0.45 * quiet, on = smoothstep(0.0, 0.34, wave * 1.5 - far * 0.62); int n = int(sheet) * 2;
  vec3 c = mix(was[n], now_[n], on);
  // Each sheet falls away a little from its edge, so it reads as a curved surface.
  c *= 1.0 + 0.10 * soft * (exp(-below / 90.0) * (0.6 + 0.4 * -lit) - 0.5 * f);
  // The sheet above throws a shadow: a thin dark one at the edge and a wide faint one.
  float side = 0.62 + 0.38 * lit;
  c *= 1.0 - soft * side * (0.36 * exp(-above / 8.0) + 0.36 * exp(-above / 54.0));
  // Its cut edge catches the light.
  float rim = smoothstep(3.0, 1.6, below) * step(0.5, sheet);
  c = mix(c, c * (1.0 + 0.38 * max(0.0, -lit)) + 0.012 * max(0.0, -lit), rim * soft);
  // Smooth edge between two sheets.
  if (n < 10) c = mix(c, mix(was[n + 2], now_[n + 2], on), clamp(0.5 - above * dot_, 0.0, 1.0));
  c *= 1.0 - 0.16 * smoothstep(0.7, 1.9, far);
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  color = vec4(sqrt(c) + grain / 255.0, 1.0);
}`

/** The scene behind the words and the part: wide sheets stacked like printed layers, open in the middle. It follows the view, the load and the result. */
export class Backdrop {
  private gl: WebGL2RenderingContext | null
  private at: Record<string, WebGLUniformLocation | null> = {}
  private was = sheets('calm'); private now = sheets('calm'); private mood: Mood = 'calm'
  private turn = false; private wait = 0
  private wave = 1; private time = 20; private press = 0; private quiet = 0
  private x = 0; private y = 0; private unit = 0; private gliding = 0; private w = 0; private h = 0; private ratio = 0

  constructor(private canvas: HTMLCanvasElement) {
    this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' })
    if (!this.gl || !this.build()) { this.gl = null; canvas.hidden = true; return }
    // If the graphics card drops the picture, the plain color fade under it shows until it is back.
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); canvas.hidden = true })
    canvas.addEventListener('webglcontextrestored', () => { canvas.hidden = !this.build(); this.w = 0 })
  }
  private build() {
    const gl = this.gl!, p = gl.createProgram()!
    for (const [type, code] of [[gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1), 0, 1); }'], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(p, s) }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn('Backdrop:', gl.getAttachedShaders(p)!.map(s => gl.getShaderInfoLog(s)).join('\n')); return false }
    gl.useProgram(p); for (const n of ['size', 'middle', 'tilt', 'unit', 'time', 'wave', 'press', 'quiet', 'dot_', 'was', 'now_']) this.at[n] = gl.getUniformLocation(p, n)
    return true
  }

  /** The frame changed place on the page: keep the picture where it was, then let it settle. from: the old frame. */
  glide(from: DOMRect) { const to = this.canvas.getBoundingClientRect(); this.x += from.left - to.left; this.y += from.top - to.top; this.gliding = 1.6 }

  /** view: turn and height of the camera, in radians. used: share of the limit in use. */
  frame(dt: number, mood: Mood, opening: boolean, view: [number, number], used: number, ratio: number) {
    const gl = this.gl; if (!gl || this.canvas.hidden) return
    // It moves slowly, so every second picture is enough. The part in front gets the rest of the time.
    this.wait += dt; const around = Math.sin(view[0] + 1.05), lift = view[1] - 0.25
    if ((this.turn = !this.turn) && !this.gliding && this.w === this.canvas.clientWidth && this.h === this.canvas.clientHeight) return
    dt = this.wait; this.wait = 0
    if (mood !== this.mood) { const k = this.wave; this.was = this.was.map((c, i) => c.map((v, a) => v + (this.now[i][a] - v) * k)); this.now = sheets(mood); this.mood = mood; this.wave = calm ? 1 : 0 }
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, r = Math.min(ratio, 1), wide = w > h; if (!w || !h) return
    const X = w * (opening && wide ? 0.6 : 0.5), Y = h * (opening ? wide ? 0.4 : 0.36 : 0.42), U = wide ? Math.max(h * 0.86, w * 0.5) : Math.max(w * 0.92, h * 0.5)
    if (w !== this.w || h !== this.h || r !== this.ratio) { this.canvas.width = Math.round(w * r); this.canvas.height = Math.round(h * r); if (!this.gliding || !this.unit) { this.x = X; this.y = Y; this.unit = U } this.w = w; this.h = h; this.ratio = r }
    const ease = calm ? 1 : 1 - Math.exp(-dt * 4); this.gliding = Math.max(0, this.gliding - dt)
    this.x += (X - this.x) * ease; this.y += (Y - this.y) * ease; this.unit += (U - this.unit) * ease
    this.press += (Math.min(1.3, used) - this.press) * (1 - Math.exp(-dt * 2.2)); this.quiet += ((opening ? 0 : 1) - this.quiet) * ease
    if (!calm) this.time += dt; this.wave = Math.min(1, this.wave + dt / 1.7)
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.uniform2f(this.at.size, this.canvas.width, this.canvas.height); gl.uniform2f(this.at.middle, this.x * r, this.y * r); gl.uniform2f(this.at.tilt, around * 0.16, lift * 0.14); gl.uniform1f(this.at.unit, this.unit * r); gl.uniform1f(this.at.dot_, r)
    gl.uniform1f(this.at.time, this.time); gl.uniform1f(this.at.wave, this.wave); gl.uniform1f(this.at.press, this.press); gl.uniform1f(this.at.quiet, this.quiet)
    gl.uniform3fv(this.at.was, this.was.flat()); gl.uniform3fv(this.at.now_, this.now.flat()); gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}
