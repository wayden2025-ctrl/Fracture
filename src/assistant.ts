type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown }
type Message = { role: 'user' | 'assistant'; content: Block[] }
export interface Tools { about(): string; state(): string; run(name: string, input: Record<string, unknown>): Promise<unknown> }

const DOING: Record<string, string> = { guide: 'Showing you', use_site: 'Working', set_up: 'Setting up the study', solve: 'Solving', test_change: 'Testing a change', make_lighter: 'Removing plastic' }

/** The conversation lives in the page, because the solver does too. The server only passes messages on. */
export class Assistant {
  private messages: Message[] = []
  private turn = 0
  /** the part Claude was last told about */
  private told = ''
  /** Set while a guide waits for the person, so a message then answers the guide instead of being refused. */
  listen: ((text: string) => void) | null = null
  busy = false
  constructor(private tools: Tools, private show: (who: 'you' | 'claude' | 'step' | 'bad', text: string) => void, private status: (text: string) => void) {}

  reset() { this.messages = []; this.told = ''; this.listen = null; this.turn++; this.busy = false; this.status('') }

  /** The part, if it is not the one Claude already knows. */
  private news(before = '') { const now = this.tools.about(); if (now === this.told) return ''; const first = !this.told; this.told = now; return `${before}${first ? 'The part' : 'A new part is open'}:\n${now}\n\n` }

  async say(text: string) {
    if (this.busy) { if (this.listen) { this.show('you', text); const f = this.listen; this.listen = null; f(text) } return }
    const mine = ++this.turn, kept = this.messages.length, knew = this.told, start = this.news()
    this.busy = true; this.show('you', text)
    this.messages.push({ role: 'user', content: [{ type: 'text', text: `${start}Current study:\n${this.tools.state()}\n\nThey say: ${text}` }] })
    try {
      for (let step = 0; ; step++) {
        this.status('Thinking')
        const r = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: this.messages }) })
        const body = await r.json().catch(() => ({ error: 'The assistant could not be reached.' })) as { error?: string; content?: Block[]; stop?: string }
        if (mine !== this.turn) return
        if (!r.ok || !body.content) throw new Error(body.error ?? 'The assistant had a problem. Try again.')
        if (body.stop === 'refusal') throw new Error('The assistant could not answer that. Try asking in another way.')
        if (body.stop === 'schema_enforcement_failed' || body.stop === 'max_tokens' || !body.content.length) throw new Error('That answer was cut off. Try again.')
        this.messages.push({ role: 'assistant', content: body.content })
        // Notes between tool calls arrive as thinking blocks with text. Its private reasoning arrives empty.
        for (const b of body.content) { const said = (b.type === 'text' ? b.text : b.type === 'thinking' ? b.thinking : '')?.trim(); if (said) this.show('claude', said) }
        const calls = body.content.filter(b => b.type === 'tool_use')
        if (body.stop !== 'tool_use' || !calls.length) return
        const results: Block[] = []
        for (const c of calls) {
          let out: unknown, bad = step >= 14
          this.status(DOING[c.name!] ?? 'Working')
          // Solves share one solver, so they run one after another.
          if (bad) out = 'Too many steps for one question. Answer with what you have.'
          else try { out = await this.tools.run(c.name!, (c.input ?? {}) as Record<string, unknown>) } catch (e) { out = e instanceof Error ? e.message : 'That did not work.'; bad = true }
          if (mine !== this.turn) return
          results.push({ type: 'tool_result', tool_use_id: c.id, content: `${typeof out === 'string' ? out : JSON.stringify(out)}${this.news('\n\n')}`.trim(), ...(bad ? { is_error: true } : {}) } as Block)
        }
        this.messages.push({ role: 'user', content: results })
        if (step > 16) return
      }
    } catch (e) {
      if (mine !== this.turn) return
      // Forget the unfinished turn so the next message starts clean.
      this.messages.length = kept; this.told = knew
      this.show('bad', e instanceof TypeError ? 'The assistant could not be reached. Check the connection and try again.' : (e as Error).message)
    } finally { if (mine === this.turn) { this.busy = false; this.status('') } }
  }
}
