/** One place on the page to point at. */
export interface Spot {
  find(): HTMLElement | null
  /** opens the panel it lives in */
  open?(): void
  /** how a step ends: a click on it, a new value, or a true answer from here. Without it, the person presses Next. */
  until?: 'click' | 'change' | (() => boolean)
}
export type Ended = 'done' | 'skipped' | 'stopped' | 'missing'

/** Points at one control at a time and waits for the person to use it. The page stays free to use. */
export class Coach {
  private box = document.createElement('div')
  private ring = document.createElement('i')
  private end?: (how: Ended) => void
  get on() { return !!this.end }
  /** cover: the 3D view, which stays on top of the page on phones while the panel scrolls under it */
  constructor(private calm: boolean, private cover?: HTMLElement) {
    this.box.className = 'coach'; this.box.hidden = true; this.box.setAttribute('role', 'dialog'); this.box.setAttribute('aria-label', 'Next step'); this.ring.className = 'ring'; this.ring.hidden = true
    this.box.innerHTML = '<small></small><p aria-live="polite"></p><div><button class="btn main" data-next>Next</button><button class="link" data-skip>Skip</button><button class="link" data-stop>Stop guide</button></div>'
    document.body.append(this.ring, this.box)
    this.box.onclick = e => { const b = (e.target as HTMLElement).closest<HTMLElement>('button'); if (b) this.end?.('next' in b.dataset ? 'done' : 'skip' in b.dataset ? 'skipped' : 'stopped') }
  }
  stop() { this.end?.('stopped') }

  point(spot: Spot, text: string, step: number, of: number): Promise<Ended> {
    this.stop(); spot.open?.()
    const { box, ring, calm } = this, [count, words] = box.children, wait = typeof spot.until === 'function'
    count.textContent = of > 1 ? `Step ${step} of ${of}` : 'Your turn'; words.textContent = text
    box.querySelector<HTMLElement>('[data-next]')!.hidden = spot.until === 'click' || wait
    const behavior = calm ? 'auto' : 'smooth', under = (el: HTMLElement | null) => !!el && !!this.cover && getComputedStyle(this.cover).position === 'sticky' && !this.cover.contains(el) && !!(this.cover.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
    const first = spot.find(); if (first) { if (under(first)) scrollTo({ top: scrollY + first.getBoundingClientRect().top - this.cover!.offsetHeight - 22, behavior }); else first.scrollIntoView({ block: 'center', behavior }) }
    box.hidden = ring.hidden = false; if (!calm) box.animate([{ opacity: 0, translate: '0 8px' }, { opacity: 1, translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' })
    return new Promise(done => {
      let raf = 0, now: number[] | null = null, was = 0, gone = 0
      const used = (e: Event) => { if (spot.find()?.contains(e.target as Node)) setTimeout(() => finish('done'), 180) }, type = typeof spot.until === 'string' ? spot.until : ''
      const finish = (how: Ended) => { if (this.end !== finish) return; this.end = undefined; cancelAnimationFrame(raf); if (type) removeEventListener(type, used, true); box.hidden = ring.hidden = true; done(how) }
      this.end = finish; if (type) addEventListener(type, used, true)
      const frame = (t: number) => {
        raf = requestAnimationFrame(frame); if (typeof spot.until === 'function' && spot.until()) return finish('done')
        const el = spot.find(), r = el?.getBoundingClientRect(), dt = Math.min(0.05, (t - (was || t)) / 1000); was = t
        const seen = !!r && r.width > 0; ring.style.visibility = box.style.visibility = seen ? '' : 'hidden'
        // A control that is gone for good ends the step instead of leaving someone stuck.
        if (!seen) { if ((gone += dt) > 4) finish('missing'); return } gone = 0
        // The frame glides from one control to the next.
        const big = r.width > innerWidth * 0.3 && r.height > innerHeight * 0.3, below = under(el), pad = big && !below ? -8 : 5, top = below ? Math.max(r.top - pad, this.cover!.getBoundingClientRect().bottom + 4) : r.top - pad, to = [r.left - pad, top, r.width + pad * 2, Math.max(0, r.bottom + pad - top)], k = calm || !now ? 1 : 1 - Math.exp(-dt * 11); now = now ? now.map((x, i) => x + (to[i] - x) * k) : to
        ring.style.transform = `translate(${now[0]}px, ${now[1]}px)`; ring.style.width = `${now[2]}px`; ring.style.height = `${now[3]}px`
        // The note goes where there is room: left, below, above, or inside a big area.
        const w = box.offsetWidth, h = box.offsetHeight, [x, y, W, H] = now, gap = 14, fit = (v: number, most: number) => Math.max(10, Math.min(most - 10, v))
        const at = below ? [x + (W - w) / 2, y - h - gap] : big ? [x + (W - w) / 2, y + H - h - 74] : x > w + gap + 10 && y + H > 70 ? [x - w - gap, y + H / 2 - h / 2] : y + H + gap + h < innerHeight ? [x + W / 2 - w / 2, y + H + gap] : [x + W / 2 - w / 2, y - h - gap]
        box.style.transform = `translate(${fit(at[0], innerWidth - w)}px, ${fit(at[1], innerHeight - h)}px)`
      }
      raf = requestAnimationFrame(frame)
    })
  }
}
