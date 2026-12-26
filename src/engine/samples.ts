import { data } from './sample-data'

export interface Sample { id: string; name: string; job: string; kg: number; make(): Float32Array; held(n: number[], c: number[]): boolean; pushed(n: number[], c: number[]): boolean; dir: [number, number, number]; layers: number }

const bytes = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer
function solid(id: string) {
  const d = data[id], v = new Uint16Array(bytes(d.v)), t = new Uint16Array(bytes(d.t)), out = new Float32Array(t.length * 3)
  t.forEach((c, i) => { for (let a = 0; a < 3; a++) out[i * 3 + a] = d.lo[a] + v[c * 3 + a] * 0.002 })
  return out
}

export const samples: Sample[] = [
  { id: 'hook', name: 'Coat hook', job: 'Screwed to a wall', kg: 9, layers: 1, dir: [0, 0, -1], make: () => solid('hook'),
    held: (n, c) => n[0] < -0.99 && c[0] < 1, pushed: (n, c) => n[2] > 0.6 && c[0] > 20 && c[0] < 35 && c[2] < 22 },
  { id: 'shelf', name: 'Shelf bracket', job: 'Holds one end of a shelf', kg: 20, layers: 1, dir: [0, 0, -1], make: () => solid('bracket'),
    held: (n, c) => n[0] < -0.99 && c[0] < 1, pushed: (n, c) => n[2] > 0.99 && c[2] > 59.9 },
  { id: 'link', name: 'Pull link', job: 'Pulled from both ends', kg: 110, layers: 1, dir: [1, 0, 0], make: () => solid('link'),
    held: (n, c) => Math.abs(n[1]) < 0.5 && Math.hypot(c[0], c[2]) < 6.5, pushed: (n, c) => Math.abs(n[1]) < 0.5 && Math.hypot(c[0] - 80, c[2]) < 6.5 },
  { id: 'shook', name: 'S hook', job: 'Round all over, hangs from a rail', kg: 5, layers: 1, dir: [0, 0, -1], make: () => solid('shook'),
    held: (n, c) => c[2] > 28 && Math.hypot(c[0], c[2] - 24) < 10.6 && n[2] < -0.85, pushed: (n, c) => c[2] < -4 && Math.hypot(c[0] + 26, c[2]) < 10.6 && n[2] > 0.85 },
  // The complex one: a curved channel with a motor mount, bearing seat, slots and a cable clip. The obvious fix is not enough here.
  { id: 'arm', name: 'Drive arm', job: 'Bolted on, carries a bearing', kg: 14, layers: 1, dir: [0, 0, -1], make: () => solid('arm'),
    held: (n, c) => n[0] < -0.99 && c[0] < 0.5, pushed: (n, c) => Math.abs(n[1]) < 0.5 && Math.hypot(c[0] - 110, c[2] - 20) < 11.5 },
]
