import type { RgbaImage } from '../index.js';
import { ConflictingMessageError, type Coding, type Modulation } from './periodic.js';
import { embedWithPilot, extractPerspective, readAligned } from './geometry.js';
import { estimatePairedGrid } from './perspective.js';

// A 16 px tile contains two complete cycles of the original pilot. Mix
// before rounding, not after. The small bias cancels the DC component
// introduced by rounding this particular pair of harmonics to integers.
const wave = (position: number, period: number) => Math.cos(2 * Math.PI * (position + 0.5) / period);
const high = Float64Array.from({ length: 256 }, (_, i) => wave(i % 16, 8) + wave(i >> 4, 8));
const dual = Int8Array.from(high, (v, i) => {
  const low = wave(i % 16, 16) + wave(i >> 4, 16);
  return Math.max(-2, Math.min(2, Math.round(1.08 * low + 0.4 * v - 0.01)));
});
const fine = Int8Array.from(high, v => Math.round(0.75 * v));
const coarse = Int8Array.from(high, (_, i) =>
  Math.max(-2, Math.min(2, Math.round(2 * (wave(i % 16, 16) + wave(i >> 4, 16))))));

export function embedDualPilot(image: RgbaImage, bits: Uint8Array, coding: Coding = 'repeat',
  carrier: Modulation = 'svd', split = false) {
  // Use the real reference output, including saturation and odd edges.
  // Replace its blue channel in place; do not stack two sets of pilots.
  const marked = embedWithPilot(image, bits, coding, carrier);
  const { width, height, data } = marked;
  let budget = 0, energy = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y % 16) * 16 + x % 16, p = 4 * (y * width + x) + 2;
      const blue = image.data[p];
      budget += (data[p] - blue) ** 2;
      // In split mode, stagger the wide signal in one of every four
      // 32 px patches and keep a weaker fine pilot on the other three.
      const wide = ((x >> 5) + 2 * (y >> 5)) % 4 === 0;
      const pattern = split ? (wide ? coarse : fine) : dual;
      data[p] = blue + pattern[i];
      energy += (data[p] - blue) ** 2;
    }
  }
  // Partial periods and clipping can change the budget. Thin out changes
  // proportionally across the frame rather than cutting off the last rows.
  if (energy > budget) {
    let spent = 0, allowed = 0;
    for (let p = 2; p < data.length; p += 4) {
      const delta = data[p] - image.data[p];
      allowed += delta * delta * (budget / energy);
      if (spent + delta * delta <= Math.min(allowed, budget)) spent += delta * delta;
      else data[p] = image.data[p];
    }
  }
  return marked;
}

// The two readers never see the original pixels, transform or expected
// message. A conflict must not silently turn into a successful extraction.
export function readDualBands(image: RgbaImage, coding: Coding, carrier: Modulation) {
  let message: Uint8Array | undefined;
  const bands: (8 | 16 | 'paired')[] = [];
  for (const spacing of [8, 16] as const) {
    let bits;
    try {
      bits = extractPerspective(image, coding, carrier, spacing);
    } catch (error) {
      if (!(error instanceof RangeError) || error instanceof ConflictingMessageError) throw error;
      continue;
    }
    if (message && (message.length !== bits.length || message.some((v, i) => v !== bits[i]))) {
      throw new ConflictingMessageError('Conflicting dual pilot messages');
    }
    message = bits;
    bands.push(spacing);
  }
  if (!message) {
    message = readAligned(image, estimatePairedGrid(image), coding, carrier);
    bands.push('paired');
  }
  return { bits: message, bands };
}

export function extractDualPerspective(image: RgbaImage, coding: Coding = 'repeat', carrier: Modulation = 'svd') {
  return readDualBands(image, coding, carrier).bits;
}
