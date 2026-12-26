/** Talks to the Fusion add-in when this page is open inside Fusion. */
export interface FromFusion { name: string; positions: Float32Array; held: Float32Array; loads: { name: string; faces: Float32Array; kg: number; dir: string }[] }
declare global { interface Window { adsk?: { fusionSendData(action: string, data: string): unknown }; fusionJavaScriptHandler?: { handle(action: string, data: string): string } } }

export const bytes = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
const floats = (s: string) => new Float32Array(bytes(s).buffer)
export function text64(b: Uint8Array) { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s) }
const PIECE = 200_000

export function fusion(onPart: (p: FromFusion) => void, onNote: (t: string, bad?: boolean) => void) {
  let parts: string[] = []
  window.fusionJavaScriptHandler = {
    handle(action, data) {
      try {
        if (action === 'begin') parts = []
        else if (action === 'piece') parts.push(data)
        else if (action === 'end') {
          const m = JSON.parse(parts.join('')); parts = []
          onPart({ name: String(m.name), positions: floats(m.positions), held: floats(m.held), loads: m.loads.map((l: { name: string; faces: string; kg: number; dir: string }) => ({ name: String(l.name), faces: floats(l.faces), kg: Number(l.kg), dir: String(l.dir) })) })
        } else if (action === 'note') onNote(data)
      } catch (e) { onNote(e instanceof Error ? e.message : 'The part from Fusion could not be read.', true) }
      return 'ok'
    },
  }
  return {
    /** Fusion adds its side of the link a moment after the page loads. */
    async ready(found: () => void) {
      for (let i = 0; i < 40; i++) { if (window.adsk) { found(); await window.adsk.fusionSendData('ready', '{}'); return } await new Promise(r => setTimeout(r, 150)) }
    },
    async insert(name: string, stl: ArrayBuffer) {
      const all = text64(new Uint8Array(stl))
      await window.adsk!.fusionSendData('begin', JSON.stringify({ name }))
      for (let i = 0; i < all.length; i += PIECE) await window.adsk!.fusionSendData('piece', all.slice(i, i + PIECE))
      await window.adsk!.fusionSendData('end', '{}')
    },
  }
}
