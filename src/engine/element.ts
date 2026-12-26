/** Stiffness of one cube, side 1, stiffness modulus 1, with bending modes added
 *  (Wilson incompatible modes) so thin walls bend correctly. */
export const NU = 0.35
const c0 = 1 / ((1 + NU) * (1 - 2 * NU))
const D = [
  [1 - NU, NU, NU, 0, 0, 0], [NU, 1 - NU, NU, 0, 0, 0], [NU, NU, 1 - NU, 0, 0, 0],
  [0, 0, 0, (1 - 2 * NU) / 2, 0, 0], [0, 0, 0, 0, (1 - 2 * NU) / 2, 0], [0, 0, 0, 0, 0, (1 - 2 * NU) / 2],
].map(r => r.map(v => v * c0))
export const CORNER = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]]

// Strain order: xx yy zz xy yz zx. Columns 0-23 are corner moves, 24-32 bending modes.
function strainRows(xi: number[]): number[][] {
  const B = Array.from({ length: 6 }, () => new Array(33).fill(0))
  const put = (col: number, d: number[]) => {
    B[0][col] = d[0]; B[1][col + 1] = d[1]; B[2][col + 2] = d[2]
    B[3][col] = d[1]; B[3][col + 1] = d[0]
    B[4][col + 1] = d[2]; B[4][col + 2] = d[1]
    B[5][col] = d[2]; B[5][col + 2] = d[0]
  }
  CORNER.forEach((c, n) => {
    const s = c.map(v => 2 * v - 1), f = s.map((v, a) => 1 + v * xi[a])
    put(n * 3, [s[0] * f[1] * f[2] / 4, f[0] * s[1] * f[2] / 4, f[0] * f[1] * s[2] / 4])
  })
  for (let m = 0; m < 3; m++) { const d = [0, 0, 0]; d[m] = -4 * xi[m]; put(24 + m * 3, d) }
  return B
}

function build() {
  const F = Array.from({ length: 33 }, () => new Array(33).fill(0))
  const q = 1 / Math.sqrt(3)
  for (const c of CORNER) {
    const B = strainRows(c.map(v => (2 * v - 1) * q))
    const DB = D.map(r => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)))
    for (let i = 0; i < 33; i++) for (let j = 0; j < 33; j++) {
      let s = 0
      for (let k = 0; k < 6; k++) s += B[k][i] * DB[k][j]
      F[i][j] += s / 8
    }
  }
  // Remove the 9 bending modes: X = -Kaa^-1 Kau
  const M = F.slice(24).map(r => [...r.slice(24), ...r.slice(0, 24).map(v => -v)])
  for (let i = 0; i < 9; i++) {
    let piv = i
    for (let r = i; r < 9; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r
    ;[M[i], M[piv]] = [M[piv], M[i]]
    const d = M[i][i]
    for (let c = 0; c < 33; c++) M[i][c] /= d
    for (let r = 0; r < 9; r++) if (r !== i) { const f = M[r][i]; for (let c = 0; c < 33; c++) M[r][c] -= f * M[i][c] }
  }
  const X = M.map(r => r.slice(9))
  const K = new Float64Array(576)
  for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
    let s = F[i][j]
    for (let k = 0; k < 9; k++) s += F[i][24 + k] * X[k][j]
    K[i * 24 + j] = s
  }
  // Stress at each of the 8 corners from the 24 corner moves
  const S = CORNER.map(c => {
    const B = strainRows(c.map(v => 2 * v - 1))
    const out = new Float64Array(144)
    for (let i = 0; i < 6; i++) for (let j = 0; j < 24; j++) {
      let s = 0
      for (let k = 0; k < 6; k++) {
        let b = B[k][j]
        for (let m = 0; m < 9; m++) b += B[k][24 + m] * X[m][j]
        s += D[i][k] * b
      }
      out[i * 24 + j] = s
    }
    return out
  })
  return { K, S }
}
export const { K, S } = build()
