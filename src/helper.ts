import wasm from 'manifold-3d/manifold.wasm?url'
import { Analysis, scoreOf, type Fix, type Job, type Known, type Named, type Score, type Sketch, type Weave, type Woven } from './engine/analyze'
import { solids } from './engine/cut'

/** Another processor core for the search. It gets the answer for the plain part, then works on the designs it is handed. */
export type Task = { weave: Weave; design?: undefined; full?: undefined } | { weave?: undefined; design: Named; full?: { id: Fix['id']; pick?: Fix['pick'] } }
export type Answer = { bad?: boolean; score: Score | null; fix: Fix | null; woven?: Woven[]; /** news from a search that is still going */ sketch?: Sketch }
let ready: Promise<Analysis>
onmessage = async (e: MessageEvent<{ job: Job; known: Known } | Task>) => {
  const m = e.data
  if ('job' in m) { ready = (async () => { const kit = solids(wasm), a = new Analysis(m.job); a.prepare(); a.solve(undefined, m.known); a.kit = await kit; a.watch = sketch => postMessage({ score: null, fix: null, sketch } satisfies Answer); return a })(); ready.catch(() => {}); return }
  const out: Answer = { score: null, fix: null }
  try {
    const a = await ready
    if (m.weave) out.woven = a.weave(m.weave)
    else if (m.full) out.fix = a.full(m.design, m.full.id, m.full.pick)
    else out.score = scoreOf(a.build(m.design))
  } catch (err) { console.warn(err); out.bad = true }
  postMessage(out)
}
