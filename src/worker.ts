import wasm from 'manifold-3d/manifold.wasm?url'
import { Analysis, GOAL, jobName, scoreOf, type Found, type Fix, type Job, type Known, type Rater, type Score, type Sketch, type Why } from './engine/analyze'
import { solids } from './engine/cut'
import { smooth } from './engine/smooth'
import { openness } from './engine/shade'
import type { Answer, Task } from './helper'
import ready from './engine/found.json'

export type Request = { type: 'job'; job: Job } | { type: 'lighter'; id: number } | { type: 'space'; id: number; space: Pick<Job, 'room' | 'keep' | 'taken'> }
export type Reply =
  | { type: 'cubes'; at: Float32Array; h: number; count: number }
  /** soft shading for the picture */
  | { type: 'open'; open: Float32Array }
  | { type: 'step'; i: number; residual: number }
  | { type: 'result'; result: Analysis['result'] }
  /** a design that was just scored, or null when one starts */
  | { type: 'trying'; id: Fix['id']; score: Score | null; count: number; normals?: Float32Array }
  | { type: 'fix'; fix: Fix }
  /** simple fixes that cannot be used here, and why */
  | { type: 'refused'; list: { id: Fix['id']; why: Why }[] }
  /** how many braces were just compared, and some of the best as lines: x y z x y z strength */
  | { type: 'look'; pairs: number; lines: Float32Array }
  /** This part was searched ahead of time, so only the best designs are tested now. */
  | { type: 'saved'; tries: number }
  /** arms being compared right now, and by which helper */
  | { type: 'sketch'; who: number; tries: number; bars: Float32Array }
  /** The space changed and the search starts over. Everything sent before this belongs to the old one. */
  | { type: 'again'; id: number }
  | { type: 'round'; i: number; of: number }
  | { type: 'changed'; id: number; fix: Fix | null }
  /** tries: how many designs were solved ahead of time */
  | { type: 'done'; tries?: number }
  | { type: 'error'; message: string }
/** The page only draws. Smooth shading for new shapes is worked out here, so the picture never waits for it. */
const send = (m: Reply) => {
  if (m.type === 'trying' && m.score?.added.length) m.normals = smooth(m.score.added)
  if ((m.type === 'fix' || m.type === 'changed') && m.fix?.patch.length) m.fix.normals = smooth(m.fix.patch)
  postMessage(m)
}
let a: Analysis

/** Share the designs between processor cores. Falls back to this one when helpers cannot start. */
function team(job: Job, known: Known, news: (who: number, s: Sketch) => void): Rater & { stop(): void } {
  const size = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 3)), waiting: { task: Task; done(a: Answer): void }[] = [], busy = new Map<Worker, typeof waiting[number]>(), free: Worker[] = [], all = new Set<Worker>(); let over = false
  const here = ({ design, full, weave }: Task): Answer => { if (weave) return { score: null, fix: null, woven: a.weave(weave) }; return { score: full ? null : scoreOf(a.build(design)), fix: full ? a.full(design, full.id, full.pick) : null } }
  const next = () => {
    if (!all.size) { for (const w of waiting.splice(0)) w.done(here(w.task)); return }
    while (free.length && waiting.length) { const w = free.pop()!, q = waiting.shift()!; busy.set(w, q); w.postMessage(q.task) }
  }
  const lost = (w: Worker) => { const q = busy.get(w); busy.delete(w); all.delete(w); w.terminate(); const i = free.indexOf(w); if (i >= 0) free.splice(i, 1); if (q) waiting.unshift(q); next() }
  try {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./helper.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<Answer>) => { if (over) return; if (e.data.sketch) return news(i, e.data.sketch); if (e.data.bad) return lost(w); const q = busy.get(w)!; busy.delete(w); free.push(w); q.done(e.data); next() }
      w.onerror = e => { console.warn('helper', e.message); lost(w) }
      w.postMessage({ job, known }); all.add(w); free.push(w)
    }
  } catch (err) { console.warn(err) }
  const give = (task: Task) => new Promise<Answer>(done => { if (over) return; const q = { task, done }; /* A finished fix never waits behind drawings that are still being compared. */ if (task.full) waiting.unshift(q); else waiting.push(q); next() })
  return { score: async design => (await give({ design })).score, finish: async (design, id, pick) => (await give({ design, full: { id, pick } })).fix, weave: async weave => (await give({ weave })).woven ?? [], stop: () => { over = true; for (const w of all) w.terminate(); all.clear() } }
}

const kit = solids(wasm).catch(err => { console.warn(err); return null })
async function start(job: Job) {
  a = new Analysis(job)
  const g = a.prepare(), at: number[] = [], plane = g.nx * g.ny
  let count = 0
  for (let c = 0; c < g.fill.length; c++) {
    if (!(g.fill[c] > 0)) continue
    count++
    if ([1, -1, g.nx, -g.nx, plane, -plane].every(d => g.fill[c + d] > 0)) continue
    at.push(g.ox + (c % g.nx + 0.5) * g.h, g.oy + (Math.floor(c / g.nx) % g.ny + 0.5) * g.h, g.oz + (Math.floor(c / plane) + 0.5) * g.h)
  }
  send({ type: 'cubes', at: Float32Array.from(at), h: g.h, count })
  send({ type: 'result', result: a.solve((i, residual) => send({ type: 'step', i, residual })) })
  send({ type: 'open', open: openness(g, job.fine) })
  const first = a; first.kit = await kit; if (a !== first) return
  // A part that already holds twice its load needs no plastic, so nothing is searched until someone asks.
  if (a.result.peak <= GOAL) { turn++; helpers?.stop(); helpers = null; send({ type: 'done' }) } else await search()
}
let turn = 0, helpers: { stop(): void } | null = null
async function search() {
  // A search that was replaced goes quiet. Its helpers stop, so it never gets another answer.
  const mine = ++turn, tell = (m: Reply) => { if (mine === turn) send(m) }, now = a, news = (who: number, s: Sketch) => tell({ type: 'sketch', who, ...s }); now.watch = s => news(-1, s); helpers?.stop(); helpers = null; let others: ReturnType<typeof team> | undefined
  try {
    // The examples were searched ahead of time, so only their best drawings are solved again here.
    const had = (ready as unknown as Record<string, Found>)[jobName(now.job)]
    if (had) {
      tell({ type: 'saved', tries: had.tries })
      // The best one is solved right here, where the part is already prepared, with the whole computer to itself. The helpers do the rest.
      const [first, ...rest] = had.list; now.kit = await kit; const best = first && now.full(first.d, first.id, first.pick); if (best) tell({ type: 'fix', fix: best })
      await new Promise(done => setTimeout(done)); if (mine !== turn) return
      const all = others = helpers = team(now.job, now.known, news); await Promise.all(rest.map(async q => { const fix = await all.finish(q.d, q.id, q.pick); if (fix) tell({ type: 'fix', fix }) })); tell({ type: 'refused', list: now.refused() }); tell({ type: 'done', tries: had.tries }); return
    }
    let tries = 0; others = helpers = team(now.job, now.known, news)
    await now.improve((id, score) => { if (score) tries++; tell({ type: 'trying', id, score, count: tries }) }, fix => tell({ type: 'fix', fix }), others, undefined, v => tell({ type: 'look', pairs: v.pairs, lines: v.lines })); tell({ type: 'refused', list: now.refused() })
    tell({ type: 'done' })
  } finally { others?.stop() }
}

onmessage = async (e: MessageEvent<Request>) => {
  const m = e.data
  if (m.type === 'job') {
    try { await start(m.job) } catch (err) { send({ type: 'error', message: err instanceof Error ? err.message : 'Something went wrong while testing the part.' }) }
    return
  }
  if (m.type === 'space') {
    try { const was = a; was.kit = await kit; a = was.again(m.space); send({ type: 'again', id: m.id }); await search() } catch (err) { send({ type: 'error', message: err instanceof Error ? err.message : 'Something went wrong while looking for a fix.' }) }
    return
  }
  let fix: Fix | null = null
  try { fix = a.lighter(a.kit?.cut ?? null, (i, of) => send({ type: 'round', i, of })) } catch (err) { console.warn(m.type, err) }
  send({ type: 'changed', id: m.id, fix })
}
