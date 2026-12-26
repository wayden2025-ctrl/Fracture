import type { jsPDF } from 'jspdf'

export interface Report {
  part: string
  setup: [string, string][]
  verdict: string
  /** what was wrong and how the fix solves it */
  problem: string; solution: string
  results: [string, string][]
  changes: string[][]
  change: string
  steps: string[]
  pictures: string[]
  captions: string[]
  bar: { colors: string[]; low: string; high: string; name: string }
  notes: string[]
}

/** One page, ready to print or hand in. */
export async function makeReport(r: Report): Promise<jsPDF> {
  const { jsPDF } = await import('jspdf'), d = new jsPDF({ unit: 'mm', format: 'a4' }), L = 16, R = 194
  // The built-in PDF fonts have no true minus sign.
  const t = (s: string) => s.replace(/−/g, '-')
  const text = (s: string, x: number, y: number, size = 9.5, bold = false, color = '#17212c', align: 'left' | 'right' = 'left') => { d.setFont('helvetica', bold ? 'bold' : 'normal'); d.setFontSize(size); d.setTextColor(color); d.text(t(s), x, y, { align }) }
  const line = (y: number, a = L, b = R) => { d.setDrawColor('#d3d9e0'); d.setLineWidth(0.2); d.line(a, y, b, y) }
  const rows = (list: [string, string][], x: number, w: number, y: number) => { for (const [a, b] of list) { text(a, x, y, 9, false, '#56626f'); text(b, x + w, y, 9, true, '#17212c', 'right'); line(y + 1.9, x, x + w); y += 5.9 } return y }
  text('Strength report', L, 20, 17, true); text('Fracture', R, 20, 9.5, false, '#56626f', 'right')
  text(d.splitTextToSize(t(r.part), 130)[0], L, 26.5, 11, false, '#56626f'); text(new Date().toLocaleDateString('en-US', { dateStyle: 'long' }), R, 26.5, 9.5, false, '#56626f', 'right'); line(30)

  const two = r.pictures.length > 1, w = two ? 87 : 112, h = two ? 65.25 : 70
  r.pictures.forEach((p, i) => { const x = L + i * 91; d.addImage(p, 'JPEG', x, 34, w, h); text(r.captions[i], x, 34 + h + 5, 9, true) })
  let y = 34 + h + 9
  const n = r.bar.colors.length, cw = 60 / n
  r.bar.colors.forEach((c, i) => { d.setFillColor(...(c.match(/\d+/g)!.map(Number) as [number, number, number])); d.rect(L + 32 + i * cw, y, cw + 0.05, 3, 'F') })
  text(r.bar.name, L, y + 2.6, 8.5, false, '#56626f'); text(r.bar.low, L + 30.5, y + 2.6, 8.5, false, '#56626f', 'right'); text(r.bar.high, L + 94, y + 2.6, 8.5, false, '#56626f')
  y += 12
  text('Setup', L, y, 11, true); text(r.verdict, 109, y, 11, true)
  const a = rows(r.setup, L, 85, y + 6.5), b = rows(r.results, 109, 85, y + 6.5)
  y = Math.max(a, b) + 4
  for (const [name, said] of [['What was wrong', r.problem], ['How it was solved', r.solution]]) if (said) {
    text(name, L, y, 11, true); y += 5.2
    for (const q of (d.setFont('helvetica', 'normal'), d.setFontSize(9), d.splitTextToSize(t(said), 178) as string[])) { text(q, L, y, 9); y += 4.4 }
    y += 3
  }
  if (r.changes.length) {
    text('Design changes tested', L, y, 11, true); y += 6
    const X = [L, 104, 134, 164]
    ;['Change', 'Used of limit', 'Breaks near', 'Plastic'].forEach((c, i) => text(c, i ? X[i] + 30 - 0.5 : X[i], y, 8.5, false, '#56626f', i ? 'right' : 'left')); line(y + 1.9); y += 5.9
    for (const row of r.changes.slice(0, 5)) { row.forEach((c, i) => text(c, i ? X[i] + 29.5 : X[i], y, 9, !i, '#17212c', i ? 'right' : 'left')); line(y + 1.9); y += 5.9 }
    y += 4
  }
  // The drawing steps go on a page of their own when they would not fit above the notes.
  if (y + 6 + r.steps.reduce((n, s) => n + (d.setFont('helvetica', 'normal'), d.setFontSize(9), d.splitTextToSize(t(s), 170) as string[]).length * 4.6, 0) > 270) { d.addPage(); y = 20 }
  if (r.steps.length) {
    text(`In your CAD: ${r.change}`, L, y, 11, true); y += 6
    r.steps.forEach((s, i) => { for (const [k, q] of (d.setFont('helvetica', 'normal'), d.setFontSize(9), d.splitTextToSize(t(s), 170) as string[]).entries()) { if (!k) text(`${i + 1}.`, L, y, 9); text(q, L + 6, y, 9); y += 4.6 } })
    y += 3
  }
  line(272); y = 277
  for (const s of r.notes) for (const q of (d.setFont('helvetica', 'normal'), d.setFontSize(8), d.splitTextToSize(t(s), 178) as string[])) { text(q, L, y, 8, false, '#56626f'); y += 3.8 }
  return d
}
