// Shared by TypeScript and AssemblyScript. All buffers, dimensions and offsets
// are checked by the host before entering these unchecked pixel loops.
import { TILE, columns } from './layout.ts';

const step: f64 = 10;
const weights: i32[] = [0, 1, 2, 2, 2, 2, 1, 0];

export function sampleWeight(x: i32, y: i32): f64 {
  return ((weights[x] * weights[y]) as f64) / 100;
}

export function chromaVote(value: f64): f64 {
  return Math.sin(2 * Math.PI * value / step);
}

export function difference(data: Uint8ClampedArray, offset: i32, stride: i32): f64 {
  let sum: i32 = 0;
  for (let y = 1; y < TILE - 1; y++) {
    let p = offset + y * stride + 4;
    for (let x = 1; x < TILE - 1; x++, p += 4) {
      sum += weights[x] * weights[y] * ((data[p] as i32) - (data[p + 1] as i32));
    }
  }
  return (sum as f64) / 100;
}

export function writeChroma(data: Uint8ClampedArray, offset: i32, stride: i32, bit: i32): void {
  const mean = difference(data, offset, stride);
  const phase: f64 = bit ? 0.25 : -0.25;
  const centre = step * (Math.floor(mean / step - phase + 0.5) + phase);
  const target = centre > 255 ? centre - step : centre < -255 ? centre + step : centre;
  const delta = target - mean;
  // At half-integer ties prefer the smaller change in either direction.
  const magnitude = Math.ceil(Math.abs(delta) - 0.5) as i32;
  const shift = delta < 0 ? -magnitude : magnitude;
  for (let y = 0; y < TILE; y++) {
    let p = offset + y * stride;
    for (let x = 0; x < TILE; x++, p += 4) {
      const r = data[p] as i32, g = data[p + 1] as i32;
      // Split odd shifts, transferring the remainder at saturation.
      let dr = (shift + ((x + y) & 1)) >> 1;
      if (dr > 255 - r) dr = 255 - r;
      if (dr > 255 - g + shift) dr = 255 - g + shift;
      if (dr < -r) dr = -r;
      if (dr < shift - g) dr = shift - g;
      // At opposite extremes even the shared shift can be impossible.
      // Clamp before casting: AssemblyScript's u8 truncates modulo 256.
      const red = r + dr, green = g + dr - shift;
      data[p] = (red > 255 ? 255 : red) as u8;
      data[p + 1] = (green > 255 ? 255 : green) as u8;
    }
  }
}

export function writeFrame(source: Uint8ClampedArray, width: i32, height: i32, top: i32,
  pattern: Uint8Array, side: i32, pilot: Int8Array, spacing: i32): Uint8ClampedArray {
  const data = source.slice();
  for (let y = 0; y < columns(height); y++) {
    const row = ((columns(top) + y) % side) * side;
    for (let x = 0; x < columns(width); x++) {
      writeChroma(data, (y * width + x) * TILE * 4, width * 4, pattern[row + x % side]);
    }
  }
  // Three lookup planes: normal blue, black, white. The latter two use
  // half-amplitude waves shifted inwards to avoid clipping harmonics.
  const area = spacing * spacing;
  for (let y = 0; y < height; y++) {
    const row = ((top + y) % spacing) * spacing;
    let p = y * width * 4 + 2;
    for (let x = 0; x < width; x++, p += 4) {
      const blue = data[p] as i32;
      const plane = blue === 0 ? area : blue === 255 ? 2 * area : 0;
      const value = blue + (pilot[plane + row + x % spacing] as i32);
      data[p] = (value < 0 ? 0 : value > 255 ? 255 : value) as u8;
    }
  }
  return data;
}

export function readVotes(data: Uint8ClampedArray, width: i32, height: i32, dx: i32, dy: i32): Float64Array {
  const cols = columns(width - dx), rows = columns(height - dy);
  const votes = new Float64Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    let p = ((dy + y * TILE) * width + dx) * 4;
    for (let x = 0; x < cols; x++, p += TILE * 4) {
      votes[y * cols + x] = chromaVote(difference(data, p, width * 4));
    }
  }
  return votes;
}
