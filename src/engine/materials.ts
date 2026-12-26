/**
 * Printed (not molded) values from maker data sheets, rounded.
 * E: stiffness, MPa. along / between: strength inside a layer and pulling layers apart, MPa. density: g per cubic mm.
 */
export interface Material { id: string; name: string; E: number; along: number; between: number; density: number; from: string; note?: string }
export const materials: Material[] = [
  { id: 'pla', name: 'PLA', E: 2600, along: 50, between: 27, density: 1.24e-3, from: 'typical published values' },
  { id: 'petg', name: 'PETG', E: 1460, along: 48, between: 39, density: 1.25e-3, from: 'Bambu PETG Basic data sheet' },
  { id: 'abs', name: 'ABS', E: 1620, along: 34, between: 26, density: 1.05e-3, from: 'UltiMaker ABS data sheet, layer ratio from Bambu ABS' },
  { id: 'nylon', name: 'Nylon', E: 2700, along: 66, between: 43, density: 1.12e-3, from: 'Polymaker PolyMide CoPA data sheet, dry', note: 'Values are for dry nylon. It gets several times softer as it takes in moisture.' },
  { id: 'tpu', name: 'TPU 95A', E: 9.2, along: 29.6, between: 23.2, density: 1.22e-3, from: 'Bambu TPU 95A data sheet', note: 'TPU stretches a lot before it breaks. Trust the movement more than the breaking load.' },
]
export const materialOf = (id: string) => materials.find(m => m.id === id) ?? materials[0]

/**
 * Stiffness of gyroid infill next to solid plastic, for infill from 0 to 1.
 * Fitted formula from Bean, Lopez-Anido and Vel, Applied Sciences 2022, 12, 2180.
 */
export const infillStiffness = (d: number) => d >= 1 ? 1 : Math.max(0.004, d - (1 - d) ** 0.77 * d ** 1.2)
