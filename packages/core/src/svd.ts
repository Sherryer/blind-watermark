// Row-major 4×4 matrices. A single workspace is reused for an entire image.
function rotate(a: Float64Array, p: i32, q: i32, c: f64, s: f64): void {
  for (let i = 0; i < 16; i += 4) {
    const x = a[i + p], y = a[i + q];
    a[i + p] = c * x - s * y;
    a[i + q] = s * x + c * y;
  }
}

function dot(a: Float64Array, p: i32, q: i32): f64 {
  return a[p] * a[q] + a[p + 4] * a[q + 4]
    + a[p + 8] * a[q + 8] + a[p + 12] * a[q + 12];
}

function swap(a: Float64Array, p: i32, q: i32): void {
  for (let i = 0; i < 16; i += 4) {
    const tmp = a[i + p];
    a[i + p] = a[i + q];
    a[i + q] = tmp;
  }
}

// A zero singular value does not determine its left vector. Complete the
// orthonormal basis deterministically, including constant and black blocks.
function complete(u: Float64Array, col: i32): void {
  for (let k = 0; k < 4; k++) {
    for (let j = 0; j < 4; j++) u[4 * j + col] = j === k ? 1 : 0;
    for (let p = 0; p < col; p++) {
      const projection = dot(u, p, col);
      for (let i = 0; i < 16; i += 4) u[i + col] -= projection * u[i + p];
    }
    const norm = Math.sqrt(dot(u, col, col));
    if (norm < 0.1) continue;
    for (let i = 0; i < 16; i += 4) u[i + col] /= norm;
    return;
  }
  throw new Error('Cannot complete SVD basis');
}

export class Svd4 {
  readonly u: Float64Array = new Float64Array(16);
  readonly v: Float64Array = new Float64Array(16);
  readonly s: Float64Array = new Float64Array(4);

  // One-sided Jacobi: orthogonalise columns of A·V without forming AᵀA.
  // During extraction only singular values are needed.
  factor(block: Float64Array, vectors: boolean = true): Float64Array {
    const u = this.u, v = this.v, s = this.s;
    u.set(block);
    if (vectors) {
      v.fill(0);
      v[0] = v[5] = v[10] = v[15] = 1;
    }
    for (let sweep = 0; sweep < 24; sweep++) {
      let changed = false;
      for (let p = 0; p < 3; p++) {
        for (let q = p + 1; q < 4; q++) {
          const a = dot(u, p, p), b = dot(u, q, q), ab = dot(u, p, q);
          if (Math.abs(ab) <= 1e-12 * Math.sqrt(a * b) || Math.min(a, b) < 1e-24) continue;
          const tau = (b - a) / (2 * ab);
          const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
          const cos = 1 / Math.sqrt(1 + t * t);
          rotate(u, p, q, cos, cos * t);
          if (vectors) rotate(v, p, q, cos, cos * t);
          changed = true;
        }
      }
      if (!changed) break;
      if (sweep === 23) throw new Error('4×4 SVD did not converge');
    }
    for (let j = 0; j < 4; j++) s[j] = Math.sqrt(dot(u, j, j));
    for (let j = 0; j < 4; j++) {
      let largest = j;
      for (let k = j + 1; k < 4; k++) if (s[k] > s[largest]) largest = k;
      if (largest !== j) {
        const tmp = s[j];
        s[j] = s[largest];
        s[largest] = tmp;
        if (vectors) {
          swap(u, j, largest);
          swap(v, j, largest);
        }
      }
      if (s[j] < 1e-10) {
        s[j] = 0;
        if (vectors) complete(u, j);
      } else if (vectors) {
        for (let i = 0; i < 16; i += 4) u[i + j] /= s[j];
      }
    }
    return s;
  }
}
