import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Assistant } from '../src/assistant'
import { TOOLS } from '../server/ask.mjs'
import SPOTS from '../server/spots.json'
import { meshVolume } from '../src/engine/voxel'
import { clean, lyingOn, subdivide, topology } from '../src/engine/mesh'
import { describeFaces } from '../src/faces'
import { samples } from '../src/engine/samples'
import { fusion, type FromFusion } from '../src/fusion'

afterEach(() => vi.unstubAllGlobals())
describe('page and outside links', () => {
  it('a part sent by the Fusion add-in arrives in mm with the right faces', () => {
    const w: { fusionJavaScriptHandler?: { handle(a: string, d: string): string } } = {}
    vi.stubGlobal('window', w)
    const got: FromFusion[] = []
    fusion(p => got.push(p), t => { throw new Error(t) })
    for (const [a, d] of JSON.parse(execFileSync('python3', ['-B', 'tests/fusion_fake.py', 'fusion/Fracture/Fracture.py']).toString())) expect(w.fusionJavaScriptHandler!.handle(a, d)).toBeTruthy()
    const [p] = got, fine = subdivide(clean(p.positions), 2), each = topology(fine.positions).area, area = (ids: number[]) => ids.reduce((s, t) => s + each[t], 0)
    expect(p.name).toBe('Bar'); expect(p.loads[0].kg).toBe(2)
    expect(meshVolume(p.positions)).toBeCloseTo(40 * 10 * 5, 0)
    expect(area(lyingOn(fine.positions, p.held, 0.12))).toBeCloseTo(50, 0)
    expect(area(lyingOn(fine.positions, p.loads[0].faces, 0.12))).toBeCloseTo(400, 0)
    const d = describeFaces(p.positions, topology(p.positions))
    expect(d.faces.length).toBe(6); expect(d.faces[0].text).toMatch(/flat, faces .*400 mm2/)
  }, 20000)

  it('the top of a curved arm is its own face for the assistant', () => {
    const p = clean(samples[0].make()), all = describeFaces(p, topology(p)).faces.map(f => f.text)
    console.log(all.join('\n'))
    expect(all.some(t => /faces -?0,0,1;.*x 5 to|mostly faces .*,1;.*x 5 to/.test(t))).toBe(true)
  })

  const reply = (body: object, ok = true) => ({ ok, json: async () => body })
  it('the assistant runs tools, returns every result and keeps the replies unchanged', async () => {
    const first = [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 'a', name: 'solve', input: {} }, { type: 'tool_use', id: 'b', name: 'nope', input: {} }]
    const sent: { messages: { role: string; content: unknown }[] }[] = [], answers = [reply({ content: first, stop: 'tool_use' }), reply({ content: [{ type: 'text', text: 'It holds.' }], stop: 'end_turn' })]
    vi.stubGlobal('fetch', async (_: string, o: { body: string }) => { sent.push(JSON.parse(o.body)); return answers.shift() })
    const lines: string[] = [], a = new Assistant({ about: () => 'part', state: () => 'state', run: async n => { if (n !== 'solve') throw new Error('Unknown tool.'); return { percent_of_limit: 44 } } }, (w, t) => lines.push(`${w}:${t}`), () => {})
    await a.say('Will it hold?')
    expect(sent[1].messages[1]).toEqual({ role: 'assistant', content: first })
    expect(sent[1].messages[2].content).toEqual([{ type: 'tool_result', tool_use_id: 'a', content: '{"percent_of_limit":44}' }, { type: 'tool_result', tool_use_id: 'b', content: 'Unknown tool.', is_error: true }])
    expect(lines).toEqual(['you:Will it hold?', 'claude:It holds.']); expect(a.busy).toBe(false)
  })

  it('writing during a guide answers it, and a new part is told once', async () => {
    const sent: { messages: { content: { text?: string; content?: string }[] }[] }[] = [], answers = [reply({ content: [{ type: 'thinking', thinking: 'I will show you.', signature: 's' }, { type: 'tool_use', id: 'g', name: 'guide', input: {} }], stop: 'tool_use' }), reply({ content: [{ type: 'text', text: 'Sure.' }], stop: 'end_turn' })]
    vi.stubGlobal('fetch', async (_: string, o: { body: string }) => { sent.push(JSON.parse(o.body)); return answers.shift() })
    let about = 'cube'; const lines: string[] = [], a: Assistant = new Assistant({ about: () => about, state: () => 'state', run: () => new Promise(done => { a.listen = t => { about = 'hook'; done({ they_wrote_instead: t }) } }) }, (w, t) => lines.push(`${w}:${t}`), () => {})
    const all = a.say('help'); await new Promise(r => setTimeout(r, 5)); void a.say('just do it'); await all
    expect(lines).toEqual(['you:help', 'claude:I will show you.', 'you:just do it', 'claude:Sure.'])
    expect(sent[0].messages[0].content[0].text).toContain('cube'); expect(sent[1].messages[2].content[0].content).toMatch(/just do it[^]*A new part is open:\nhook/)
  })

  it('the assistant knows every place the page can point at', () => {
    const steps = TOOLS.find(t => t.name === 'guide')!.input_schema.properties.steps as { items: { properties: { target: { enum: string[] } } } }
    expect(steps.items.properties.target.enum).toEqual(Object.keys(SPOTS)); expect(new Set(TOOLS.map(t => t.name)).size).toBe(6)
  })

  it('a cut-off reply runs no tools and the next message starts clean', async () => {
    let runs = 0; const bodies: string[] = [], answers = [reply({ content: [{ type: 'tool_use', id: 'a', name: 'solve', input: {} }], stop: 'schema_enforcement_failed' }), reply({ error: 'Not connected.' }, false)]
    vi.stubGlobal('fetch', async (_: string, o: { body: string }) => { bodies.push(o.body); return answers.shift() })
    const lines: string[] = [], a = new Assistant({ about: () => '', state: () => '', run: async () => { runs++ } }, (w, t) => lines.push(`${w}:${t}`), () => {})
    await a.say('one'); await a.say('two')
    expect(runs).toBe(0); expect(JSON.parse(bodies[1]).messages.length).toBe(1); expect(lines.at(-1)).toBe('bad:Not connected.')
  })
})
