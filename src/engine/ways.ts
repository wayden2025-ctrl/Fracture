import type { Laid } from './lay'

/** One way to put the part on the printer. use: share of the limit it reaches at the study load. free: prints without supports. */
export interface Way extends Laid { name: string; use: number; free: boolean }

/** What a person would call it, from the way the part is used. */
export function wayName({ axis, sign }: { axis: number; sign: number }, size: number[]) {
  const others = Math.max(...size.filter((_, a) => a !== axis))
  if (axis !== 2 && size[axis] > others * 1.5) return 'On its end'
  if (axis === 0) return sign > 0 ? 'On its back' : 'On its front'
  if (axis === 1) return 'On its side'
  return size[2] < Math.min(size[0], size[1]) * 0.5 ? 'Lying flat' : sign > 0 ? 'Upright' : 'Upside down'
}

/**
 * The stress in the part is the same however it was printed. What changes is where the layers can split, so each way gets its own reading of the same solve.
 * The best way is the strongest one that prints without supports. now: the way in use, which stays when it is as good within 5%.
 */
export function ways(each: Laid[], peaks: number[], size: number[], volume: number, now: number): { all: Way[]; best: Way } {
  const least = Math.min(...each.map(q => q.need)), all = each.map((q, a) => ({ ...q, name: wayName(q, size), use: peaks[a], free: q.need < volume * 0.06 }))
  // When every way needs supports, the ones that need about the least are compared.
  const fit = all.filter(q => q.need <= Math.max(volume * 0.06, least + volume * 0.03)), top = fit.reduce((a, b) => b.use < a.use * 0.95 || (b.use < a.use * 1.05 && b.axis === now) ? b : a)
  return { all, best: top }
}
