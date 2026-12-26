/**
 * The small drawings on the buttons. Each one shows what its button does.
 * They are written once as a style sheet, so a button keeps its drawing when its words change.
 * L is the line, A the part that matters, F a soft fill.
 */
const cube = (side: string) => `<path fill="F" stroke="none" d="M12 3l8 4.500v9L12 21l-8-4.500v-9z"/>${side}<path d="M12 3l8 4.500v9L12 21l-8-4.500v-9z"/>`
const PICS: Record<string, string> = {
  // Files and views
  open: '<path fill="F" d="M4 14.500l8 4 8-4v3L12 21.500l-8-4z"/><path d="M4 14.500l8-4 8 4"/><path stroke="A" d="M12 2v10.500M8.500 9l3.500 3.500L15.500 9"/>',
  examples: '<path fill="F" d="M3 4h7v7H3z"/><circle cx="17.500" cy="7.500" r="3.500"/><path d="M6.500 14v4a3 3 0 1 1-3 2"/><path stroke="A" d="M14 14h7M14 14v7M14 20.500l6.500-6.500"/>',
  tools: '<path d="M4 7h9M18 7h2M4 17h2M11 17h9"/><circle fill="F" stroke="A" cx="15.500" cy="7" r="2.500"/><circle fill="F" stroke="A" cx="8.500" cy="17" r="2.500"/>',
  simple: '<path d="M4 12h9M18 12h2"/><circle fill="F" stroke="A" cx="15.500" cy="12" r="2.500"/>',
  arm: '<path fill="F" d="M3 3h3.500v4C13 4.500 20 9 20.500 16a3 3 0 1 1-4 1C15.500 12 11 9.500 6.500 11v10H3z"/><circle stroke="A" cx="18.500" cy="18.500" r="1"/>',
  hand: '<path fill="F" d="M3 9l8-5 8 5-8 5z"/><path d="M3 9v6l6 3.700"/><path stroke="A" fill="A" d="M13 12l8 4-3.500 1.200L16 21z"/>',
  center: '<path d="M4 8.500V4h4.500M15.500 4H20v4.500M20 15.500V20h-4.500M8.500 20H4v-4.500"/><circle stroke="A" fill="A" cx="12" cy="12" r="1.600"/>',
  file: '<path fill="F" d="M5 3h9l5 5v13H5z"/><path d="M14 3v5h5"/><path stroke="A" d="M12 18v-6M9.500 14.500L12 12l2.500 2.500"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>', ok: '<path stroke="A" d="M4.500 12.500l5 5L20 7"/>',
  // Testing and fixing
  next: '<path fill="F" d="M3 6h7v12H3z"/><path stroke="A" d="M10 12h10M16 8l4 4-4 4"/>',
  test: '<path d="M3 21h18M6 21v-4h12v4"/><path fill="F" d="M7.500 9h9v4h-9z"/><path stroke="A" d="M12 2v7M9 6l3 3 3-3"/>',
  snap: '<path fill="F" d="M10 6H3v12h6l2-4-3-3z"/><path stroke="A" d="M14 6h7v12h-8l2-4-3-3z"/>',
  less: '<path fill="F" d="M3 5h18v14H3z"/><circle stroke="A" cx="8.500" cy="12" r="2.500"/><circle stroke="A" cx="15.500" cy="12" r="2.500"/>',
  truss: '<path fill="F" d="M3 5h18v2.500H3zM3 16.500h18V19H3z"/><path stroke="A" d="M4 16.500l5.300-9 5.300 9 5.400-9"/>',
  compare: '<path fill="F" d="M3 5h7v14H3z"/><path stroke="A" d="M14 5h7v14h-7z"/><path d="M12 2v20"/>',
  block: '<path fill="F" d="M3 13h11v8H3z"/><path stroke="A" d="M11 3h10v10H11z"/><path stroke="A" d="M12.500 11.500l7-7"/>',
  clear: '<path fill="F" d="M3 5h7v14H3z"/><path stroke="A" stroke-dasharray="3 2.500" d="M14 5h7v14h-7z"/>',
  save: '<path fill="F" d="M12 9l7 3.700v5L12 21.500l-7-3.800v-5z"/><path d="M5 12.700l7 3.800 7-3.800"/><path stroke="A" d="M12 1.500V11M8.500 8l3.500 3.500L15.500 8"/>',
  fusion: '<path fill="F" d="M12 3l8 4.500v9L12 21l-8-4.500v-9z"/><path stroke="A" d="M12 8v8M8 12h8"/>',
  sketch: '<path fill="F" d="M4 20h16V4z"/><path stroke="A" d="M8 20v-4M12 20v-8M16 20V8"/>',
  back: '<path fill="F" d="M11 13h9v7h-9z"/><path stroke="A" d="M20 8.500c-4-4.500-11-4-14.500 1.500M5 4.500V10h5.500"/>',
  report: '<path fill="F" d="M5 3h9l5 5v13H5z"/><path stroke="A" d="M8.500 18v-3M12 18v-6M15.500 18v-4"/><path d="M14 3v5h5"/>',
  turn: '<path fill="F" d="M4 15h16v2.500H4zM4 19h16v2H4zM6 11h12v2.500H6z"/><path stroke="A" d="M6 6.500c3-3.500 9-3.500 12 0M18.500 2.500v4.300h-4.300"/>',
  // How much space a fix may use
  same: '<path stroke-dasharray="3 2.500" d="M3 3h18v18H3z"/><path fill="F" stroke="A" d="M7 7h4v6h6v4H7z"/>',
  grow: '<path fill="F" d="M8 8h8v8H8z"/><path stroke="A" d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/>',
  lock: '<path fill="F" d="M5 11h14v10H5z"/><path stroke="A" d="M8 11V7.500a4 4 0 0 1 8 0V11"/><path d="M12 15v2.500"/>',
  // Which way the weight pushes
  down: '<path fill="F" d="M3 16h18v5H3z"/><path stroke="A" d="M12 2v11M8 9l4 4 4-4"/>',
  up: '<path fill="F" d="M3 3h18v5H3z"/><path stroke="A" d="M12 22V11M8 15l4-4 4 4"/>',
  into: '<path fill="F" d="M15 3h6v18h-6z"/><path stroke="A" d="M2 12h10M8.500 8.500L12 12l-3.500 3.500"/>',
  away: '<path fill="F" d="M3 3h6v18H3z"/><path stroke="A" d="M12 12h10M18.500 8.500L22 12l-3.500 3.500"/>',
  // Sides of the part
  Holes: cube('<ellipse cx="12" cy="7.500" rx="3.600" ry="1.900" stroke="A" fill="A"/>') + '<path d="M4 7.500l8 4.500 8-4.500M12 12v9"/>',
  Top: cube('<path fill="A" stroke="none" d="M12 3l8 4.500L12 12 4 7.500z"/>') + '<path d="M4 7.500l8 4.500 8-4.500M12 12v9"/>',
  Front: cube('<path fill="A" stroke="none" d="M4 7.500l8 4.500v9l-8-4.500z"/>') + '<path d="M4 7.500l8 4.500 8-4.500M12 12v9"/>',
  'Right side': cube('<path fill="A" stroke="none" d="M20 7.500L12 12v9l8-4.500z"/>') + '<path d="M4 7.500l8 4.500 8-4.500M12 12v9"/>',
  Bottom: cube('<path fill="A" stroke="none" d="M4 16.500l8-4.500 8 4.500-8 4.500z"/>') + '<path d="M12 3v9M12 12l8 4.500M12 12l-8 4.500"/>',
  Back: cube('<path fill="A" stroke="none" d="M12 3l8 4.500v9L12 12z"/>') + '<path d="M12 3v9M12 12l8 4.500M12 12l-8 4.500"/>',
  'Left side': cube('<path fill="A" stroke="none" d="M12 3L4 7.500v9l8-4.500z"/>') + '<path d="M12 3v9M12 12l8 4.500M12 12l-8 4.500"/>',
  whole: cube('<path fill="A" stroke="none" d="M12 3l8 4.500L12 12 4 7.500z"/>') + '<path d="M4 7.500l8 4.500 8-4.500M12 12v9"/>',
  dot: cube('<circle fill="A" stroke="none" cx="12" cy="7.500" r="2"/>') + '<path d="M4 7.500l8 4.500 8-4.500M12 12v9"/>',
  // Things people know the weight of
  Phone: '<rect fill="F" x="7" y="2.500" width="10" height="19" rx="1.800"/><path stroke="A" d="M10.500 18.500h3"/>',
  Bottle: '<path fill="F" d="M9.500 6.500C7.500 8 7 9.500 7 11v10h10V11c0-1.500-.5-3-2.500-4.500V5h-5z"/><path stroke="A" d="M9.500 2.500h5M7 13h10M7 17h10"/>',
  Laptop: '<path fill="F" d="M5 5h14v10.500H5z"/><path stroke="A" d="M2.500 19h19l-2.500-3.500H5z"/>',
  Backpack: '<path fill="F" d="M6 21V10c0-3.500 2.500-5 6-5s6 1.500 6 5v11z"/><path d="M10 5V3h4v2"/><path stroke="A" d="M8.500 21v-6.500h7V21M8.500 17.500h7"/>',
  Bike: '<circle cx="5.500" cy="16" r="3.700"/><circle cx="18.500" cy="16" r="3.700"/><path stroke="A" d="M5.500 16L9 8.500h7L11.500 16zM16 8.500L18.500 16M9 8.500L11.500 16M15.500 5.500H18M7.500 7h3"/>',
  Adult: '<circle stroke="A" cx="12" cy="4.500" r="2.300"/><path fill="F" d="M8.500 9h7l1 6h-2.200L13.700 22h-3.400l-.6-7H7.500z"/>',
}
const COLORS = { dark: ['#dbe7e5', '#ff8250', '#ffffff24'], light: ['#1a1207', '#c8481a', '#1a12071f'], go: ['#2a1005', '#fff4de', '#2a100530'] }
const url = (d: string, [l, a, f]: string[]) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${l}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d.replaceAll('"A"', `"${a}"`).replaceAll('"F"', `"${f}"`)}</svg>`)}")`

export function drawPics() {
  const s = document.createElement('style')
  s.textContent = Object.entries(PICS).map(([k, d]) => `[data-pic="${k}"]{${Object.entries(COLORS).map(([n, c]) => `--pic-${n}:${url(d, c)}`).join(';')}}`).join('\n')
  document.head.append(s)
}
