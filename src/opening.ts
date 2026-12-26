import { calm, type Viewer } from './viewer'

/** The first screen. It is the real tool with its panels away: the part prints, solves and gets its supports live. */
export class Opening {
  private on = true
  private text = ''
  private huge = document.getElementById('huge')!
  private now = document.getElementById('now')!
  private stage = document.getElementById('stage')!

  constructor(private v: Viewer, private caption: () => string, private after: (from: DOMRect) => void) {
    v.opening = true
    document.getElementById('enter')!.onclick = () => this.leave()
    this.place(); void document.fonts.ready.then(() => { if (this.on) this.fit(true) }); addEventListener('resize', () => { if (this.on) this.place() })
  }

  /** Keep the part clear of the words: to the right on wide screens, higher up on phones. */
  private place() {
    const w = innerWidth, h = innerHeight, wide = w > h
    this.v.resize(); this.v.shiftX.x = this.v.shiftX.to = wide ? w * 0.12 : 0; this.v.shiftY.x = this.v.shiftY.to = wide ? h * 0.03 : -h * 0.13; this.fit(true)
  }

  /** Widest text at the largest size that still fits. Every number gets the size of a three-digit one, so it never jumps in size. */
  private long = ''; private digit = 0
  private width(t: string) { this.huge.textContent = t; const q = document.createRange(); q.selectNodeContents(this.huge); return q.getBoundingClientRect().width }
  private fit(again = false) {
    const key = /\d/.test(this.text) ? '000%' : this.text; if (!key || (key === this.long && !again)) return
    this.long = key; this.huge.style.fontSize = '200px'
    const wide = this.width(key), size = Math.min(200 * innerWidth * 0.95 / wide, innerHeight * (innerWidth > innerHeight ? 0.86 : 0.42))
    this.digit = key === '000%' ? (wide - this.width('00%')) * size / 200 : 0; this.huge.style.fontSize = `${size}px`; this.huge.textContent = this.text
  }

  /** used: how much of the limit the load on screen takes, or null before the solver has an answer. */
  frame(used: number | null, word = '') {
    if (!this.on) return
    const text = used === null ? 'Fracture' : word || `${Math.max(0, Math.round(used * 100))}%`, heat = word ? 'hot' : used === null || used < 0.2 ? 'calm' : used >= 0.62 ? 'hot' : 'safe', say = this.caption()
    if (text !== this.text) {
      const more = /\d/.test(this.text) && /\d/.test(text) ? text.length - this.text.length : 0
      this.huge.textContent = this.text = text; this.huge.classList.toggle('word', !/\d/.test(text)); this.fit()
      if (word && !calm) this.huge.animate([{ scale: 1.12 }, { scale: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' })
      // One digit more or less: glide to the new middle instead of hopping there.
      if (more && !calm) this.huge.animate([{ translate: `${-more * this.digit / 2}px 0` }, { translate: '0 0' }], { duration: 500, easing: 'cubic-bezier(.2,.8,.2,1)' })
    }
    // On the way up the color goes straight to hot. Green is only for a part that has been strengthened.
    const solved = !word && this.v.patch ? heat === 'hot' ? 'hot' : 'safe' : heat === 'safe' ? document.body.dataset.heat! : heat
    if (document.body.dataset.heat !== solved) document.body.dataset.heat = solved
    if (this.now.textContent !== say) { const same = say.replace(/[\d.]+/g, '') === this.now.textContent!.replace(/[\d.]+/g, ''); this.now.textContent = say; if (!calm && !same) this.now.animate([{ opacity: 0, translate: '0 8px' }, { opacity: 1, translate: '0 0' }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' }) }
  }

  /** The panels slide in around the part, which stays where it is and glides to its new middle. new: another part takes its place, so it starts in the middle. */
  leave(how: 'glide' | 'quick' | 'new' = 'glide') {
    if (!this.on) return
    this.on = false
    const from = this.stage.getBoundingClientRect(), b = document.body
    this.v.opening = false; b.classList.remove('opening'); b.dataset.heat = 'calm'
    if (how !== 'quick' && !calm) { b.classList.add('entering'); setTimeout(() => b.classList.remove('entering'), 1100) }
    this.v.glideFrom(from); if (how !== 'glide') this.v.shiftX.x = this.v.shiftY.x = 0
    if (how === 'new') this.v.home(true)
    this.after(from)
  }
}
