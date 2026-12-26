/**
 * Works out the best fixes for the examples ahead of time and keeps their drawings in src/engine/found.json.
 * Run it again after a change to the search or to an example: npm run examples [id ...]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { Analysis, jobName, scoreOf, type Found, type Job } from '../src/engine/analyze'
import { opener, solids } from '../src/engine/cut'
import { samples } from '../src/engine/samples'
import { jobOf } from './job'

if (!isMainThread) {
  const { id, known } = workerData, a = new Analysis(jobOf(samples.find(s => s.id === id)!)); a.prepare(); a.solve(undefined, known); a.kit = await solids()
  parentPort!.on('message', m => { let r = null; try { r = m.weave ? a.weave(m.weave) : m.full ? a.full(m.design, m.full.id, m.full.pick) : scoreOf(a.build(m.design)) } catch (err) { console.warn(err) } parentPort!.postMessage(r) })
} else {
  const [,, file, ...ids] = process.argv, cores = Number(process.env.CORES ?? 5), all: Record<string, Found> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, fresh: Record<string, Found> = {}
  for (const s of samples) {
    const job = jobOf(s), name = jobName(job); if (ids.length && !ids.includes(s.id)) { if (all[name]) fresh[name] = all[name]; continue }
    const from = performance.now(), a = new Analysis(job); a.kit = await solids(); a.prepare(); a.solve()
    const free: Worker[] = [], every: Worker[] = [], queue: { m: unknown; done(r: any): void }[] = [], next = () => { while (free.length && queue.length) { const w = free.pop()!, t = queue.shift()!; w.once('message', r => { free.push(w); t.done(r); next() }); w.postMessage(t.m) } }
    for (let i = 0; i < cores; i++) { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { id: s.id, known: a.known } }); free.push(w); every.push(w) }
    const give = (m: unknown) => new Promise<any>(done => { queue.push({ m, done }); next() }), list: Found['list'] = [], fixes: any[] = []; let tries = 0
    await a.improve((_, t) => { if (t) tries++ }, f => { fixes.push(f) }, { score: design => give({ design }), finish: (design, id, pick) => give({ design, full: { id, pick } }), weave: weave => give({ weave }) }, undefined, undefined, q => {
      // Only the last of each kind of choice is kept.
      const i = list.findIndex(o => q.pick ? o.pick === q.pick : !o.pick && o.id === q.id); if (i >= 0) list.splice(i, 1); if (q.id !== 'pad' && q.id !== 'grow') list.push(q)
    })
    // A search takes another road each time. What an earlier one found stays when it is better.
    for (const o of all[name]?.list ?? []) {
      if (o.pick !== 'lean' && o.pick !== 'strong') continue
      const i = list.findIndex(q => q.pick === o.pick), was = await give({ design: o.d, full: { id: o.id, pick: o.pick } }), now = fixes.filter(f => f.pick === o.pick).at(-1); if (!was || i < 0 || !now) continue
      const lean = o.pick === 'lean', fits = (f: any) => f.peak <= 0.5
      if (lean ? (fits(was) && !fits(now)) || (fits(was) === fits(now) && (fits(was) ? was.grams < now.grams * 0.99 : was.peak < now.peak * 0.99)) : was.peak < now.peak * 0.99 && was.grams < now.grams * 1.2) { list[i] = o; fixes.push(was); console.log(`  the ${o.pick} one from before stays`) }
    }
    for (const w of every) void w.terminate()
    const rank = (q: Found['list'][number]) => ['lean', 'mid', 'strong'].indexOf(q.pick ?? '') >>> 0; list.sort((x, y) => rank(x) - rank(y))
    // Numbers in a drawing need no more than a thousandth of a millimeter.
    fresh[name] = JSON.parse(JSON.stringify({ tries, list }, (_, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))
    console.log(`${s.name}: uses ${a.result.peak.toFixed(2)} of its limit. ${tries} designs in ${((performance.now() - from) / 1000).toFixed(0)} s`)
    for (const f of fixes) console.log(`  ${(f.pick ?? '').padEnd(6)} ${f.pieces.map((q: any) => `${q.id}[${q.legs}]`).join('+').padEnd(40)} ${f.peak.toFixed(2)} ${f.grams.toFixed(2)} g`)
    if (process.env.DRAW) await draw(job, s.id, fixes)
    writeFileSync(file, JSON.stringify({ ...all, ...fresh }))
  }
  writeFileSync(file, JSON.stringify(fresh)); process.exit()
}

/** A picture of each fix, cut through at half its height. */
async function draw(job: Job, id: string, fixes: any[]) {
  const { solid, keep, clean } = await opener(), z = job.layers, A = (z + 1) % 3, B = (z + 2) % 3, p = job.positions
  const range = (q: ArrayLike<number>, a: number) => { let lo = 1e9, hi = -1e9; for (let i = a; i < q.length; i += 3) { lo = Math.min(lo, q[i]); hi = Math.max(hi, q[i]) } return [lo, hi] }
  const cut = (q: Float32Array, at: number) => (clean(() => { const t = new Array(16).fill(0); [A, B, z].forEach((x, i) => { t[x * 4 + i] = 1 }); t[15] = 1; return keep(keep(solid(q).transform(t as never)).slice(at)).toPolygons() as [number, number][][] }) ?? []).map(l => 'M' + l.map(([x, y]) => `${x.toFixed(2)} ${(-y).toFixed(2)}`).join('L') + 'Z').join('')
  const X = range(p, A), Y = range(p, B), W = X[1] - X[0] + 10, H = Y[1] - Y[0] + 14; let out = '', k = 0
  for (const f of fixes) { if (!f.patch.length) continue; const [lo, hi] = range(f.patch, z), at = (lo + hi) / 2; out += `<g transform="translate(${(k % 4) * W - X[0] + 5},${Math.floor(k / 4) * H + Y[1] + 10})"><path d="${cut(p, at)}" fill="#9ab"/><path d="${cut(f.patch, at)}" fill="#f63"/><text x="${X[0]}" y="${-Y[1] - 2}" font-size="4">${f.id} ${f.pick ?? ''} ${f.peak.toFixed(2)} ${f.grams.toFixed(1)}g</text></g>`; k++ }
  const Q = Math.max(W * 4, H * Math.ceil(k / 4)); writeFileSync(`${process.env.DRAW}/found-${id}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Q} ${Q}" width="1400" height="1400"><rect width="100%" height="100%" fill="#fff"/>${out}</svg>`)
}
