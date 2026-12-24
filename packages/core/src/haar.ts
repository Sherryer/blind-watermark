// Promote the first byte before summing: WASM otherwise keeps u8 arithmetic.
function sum(data: Uint8ClampedArray, p: i32, stride: i32): i32 {
  return (data[p] as i32) + data[p + 4] + data[p + stride] + data[p + stride + 4];
}

// Uint8ClampedArray stores floats with ties to even in JS. AssemblyScript
// accepts integer stores only, so make that rounding rule explicit.
function pixel(value: f64): i32 {
  const lower = Math.floor(value) as i32;
  const part = value - lower;
  return part > 0.5 || (part === 0.5 && (lower & 1) !== 0) ? lower + 1 : lower;
}

// One orthonormal 2D Haar level. offset addresses the selected RGBA channel.
export function readLL(data: Uint8ClampedArray, offset: i32, stride: i32, ll: Float64Array, size: i32 = 4): void {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = offset + 2 * y * stride + 8 * x;
      ll[size * y + x] = sum(data, p, stride) * 0.5;
    }
  }
}

// Keeping all three detail bands is equivalent to adding ΔLL / 2 to
// each of the four original samples. Clamp once, at the pixel boundary.
export function addLL(data: Uint8ClampedArray, offset: i32, stride: i32, delta: Float64Array, source: Uint8ClampedArray = data, size: i32 = 4): f64 {
  let squaredError: f64 = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = offset + 2 * y * stride + 8 * x;
      const d = delta[size * y + x] / 2;
      const original = sum(source, p, stride);
      data[p] = pixel(source[p] + d);
      data[p + 4] = pixel(source[p + 4] + d);
      data[p + stride] = pixel(source[p + stride] + d);
      data[p + stride + 4] = pixel(source[p + stride + 4] + d);
      const stored = sum(data, p, stride);
      squaredError += ((stored - original) * 0.5 - 2 * d) ** 2;
    }
  }
  return squaredError;
}
