// Benchmark only. Each experimental reader knows its format, never the
// original image, message, crop offset, JPEG quality or transform.
import { embed, extract } from '@watermark/core';
import { readVotes, sampleWeight } from '../core/dist/chroma-kernel.js';
import { TILE, columns } from '../core/dist/layout.js';
import { rankChroma } from '../core/dist/experimental/chroma.js';
import { pilotTable, readAligned } from '../core/dist/experimental/geometry.js';
import { estimateAffineGrid, estimateGrid } from '../core/dist/experimental/spectrum.js';
import { estimatePerspectiveGrid } from '../core/dist/experimental/perspective.js';
import { ConflictingMessageError, packetPattern, readGrid, selectMessage } from '../core/dist/experimental/periodic.js';

const pilot = pilotTable(16);
const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));

// Each pair's contribution after 2x2 box subsampling and centred bilinear
// reconstruction under the reader's [0,1,2,2,2,2,1,0]/10 window.
const reconstructed = [1, 3, 3, 1].map(w => w / 16);
const emphasis = [1, 2, 2, 1];
const weights = new Float64Array(64), gain = new Float64Array(64);
let response = 0;
for (let i = 0; i < 64; i++) {
  const x = i % 8, y = i >> 3;
  weights[i] = (sampleWeight(x, y) + reconstructed[x >> 1] * reconstructed[y >> 1]) / 2;
  gain[i] = emphasis[x >> 1] * emphasis[y >> 1];
  response += weights[i] * gain[i];
}
// Unit weighted response. Concentrate energy in the middle, with shifts
// constant within each 2x2 group. This models one sampling phase, not JPEG.
for (let i = 0; i < 64; i++) gain[i] /= response;

function bluePilot(b, x, y) {
  const plane = b === 0 ? 256 : b === 255 ? 512 : 0;
  return pilot[plane + (y % 16) * 16 + x % 16];
}

function write(image, bits, { chroma, luminance }) {
  const { width, height } = image;
  const { pattern, side } = packetPattern(bits, 'fec');
  if (width % TILE || height % TILE || Math.min(width, height) < side * TILE) {
    throw new RangeError('Benchmark expects full tiles and at least one period');
  }
  const data = new Uint8ClampedArray(image.data);
  for (let y = 0; y < height; y += TILE) {
    for (let x = 0; x < width; x += TILE) {
      const bit = pattern[(y / TILE % side) * side + x / TILE % side];
      let c = 0, light = 0;
      for (let i = 0; i < 64; i++) {
        const u = x + i % 8, v = y + (i >> 3), p = (v * width + u) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        data[p + 2] = b + bluePilot(b, u, v);
        c += weights[i] * (r - g);
        light += sampleWeight(i % 8, i >> 3) * luma(r, g, data[p + 2]);
      }
      const phase = bit ? 0.25 : -0.25;
      const dc = chroma ? chroma * (Math.round(c / chroma - phase) + phase) - c : 0;
      // Anchor one luminance coset at black. Restrict centres to the gamut.
      const offset = bit ? 0 : 0.5;
      const level = luminance ? clamp(Math.round(light / luminance - offset),
        0, Math.floor(255 / luminance - offset)) : 0;
      const dy = luminance ? (level + offset) * luminance - light : 0;
      for (let i = 0; i < 64; i++) {
        const p = ((y + (i >> 3)) * width + x + i % 8) * 4;
        const r = data[p], g = data[p + 1];
        const shift = Math.round(dc * gain[i]);
        // Correct the BT.601 luma change of an antisymmetric R/G shift.
        const common = luminance ? dy + 0.144 * shift : 0;
        const checker = (i ^ (i >> 3)) & 1;
        const dr = Math.floor(common + shift / 2 + (checker ? 0.75 : 0.25));
        const red = clamp(dr, Math.max(-r, shift - g), Math.min(255 - r, 255 + shift - g));
        data[p] = r + red;
        data[p + 1] = g + red - shift;
        data[p + 2] += Math.round(common);
      }
    }
  }
  return { data, width, height };
}

// Internal floating point views only: map a scalar to the existing JS
// reader's R-G coordinate (period 10), without rounding/clipping it to RGB.
// The locator always sees the actual received pixels, never the views.
export function projections({ data, width, height }, { chroma, luminance }) {
  const planes = [];
  for (const [isChroma, step] of [[true, chroma], [false, luminance]]) {
    if (!step) continue;
    const values = new Float32Array(data.length);
    for (let p = 0; p < data.length; p += 4) {
      values[p] = isChroma ? (data[p] - data[p + 1]) * 10 / step
        : luma(data[p], data[p + 1], data[p + 2]) * 10 / step + 2.5;
    }
    planes.push({ data: values, width, height });
  }
  return planes;
}

function votesAt(planes, dx, dy) {
  const [a, b] = planes.map(({ data, width, height }) => readVotes(data, width, height, dx, dy));
  if (b) {
    for (let i = 0; i < a.length; i++) a[i] = 0.6 * a[i] + 0.4 * b[i];
  }
  return a;
}

export function attempt(fn) {
  try {
    return fn();
  } catch (error) {
    if (!(error instanceof RangeError) || error instanceof ConflictingMessageError) throw error;
  }
}

// Only for the geometric fallback. Do not suppress black in straight reads.
export function maskBlack(image, plane) {
  const values = plane.data;
  for (let p = 0; p < values.length; p += 4) {
    if (!(image.data[p] | image.data[p + 1] | image.data[p + 2])) values[p] = 0;
  }
}

export function locators(image) {
  return [() => estimateAffineGrid(image, 16), () => estimateGrid(image, 'pilot', 16),
    () => estimatePerspectiveGrid(image, 16)];
}

function read(image, format) {
  const { width, height } = image;
  const planes = projections(image, format);
  function aligned(dx, dy) {
    return readGrid(votesAt(planes, dx, dy), columns(width - dx), columns(height - dy), 1, 'fec');
  }
  const direct = [...aligned(0, 0)];
  if (direct.length) return selectMessage(direct);
  const seen = new Set([0]), cropped = [];
  for (const { data } of planes) {
    for (const { dx, dy } of rankChroma(data, width, height)) {
      const key = dy * TILE + dx;
      if (seen.has(key)) continue;
      seen.add(key);
      cropped.push(...aligned(dx, dy));
    }
  }
  if (cropped.length) return selectMessage(cropped);
  // readAligned skips tiles whose projected signal is identically zero.
  // Without this guard the luma phase offset turns black rotation padding
  // into a unanimous +1 vote. Leave ordinary straight-grid reads untouched.
  if (format.luminance) maskBlack(image, planes.at(-1));
  // readAligned returns messages, not raw votes. For geometrical retries
  // use independent branch decoding, rejecting any conflicting messages.
  for (const locate of locators(image)) {
    const grid = attempt(locate);
    if (!grid) continue;
    const messages = [];
    for (const plane of planes) {
      const bits = attempt(() => readAligned(plane, grid, 'fec', 'chroma'));
      if (bits) messages.push({ bits, quality: 1 });
    }
    if (messages.length) return selectMessage(messages);
  }
  throw new RangeError('No complete watermark found');
}

export function experimental(chroma, luminance) {
  const format = { chroma, luminance };
  return {
    format,
    embed: (image, bits) => write(image, bits, format),
    read: image => read(image, format),
    votes: (image, dx, dy) => votesAt(projections(image, format), dx, dy),
  };
}

export const carriers = {
  v31: { format: { chroma: 10 }, embed, read: image => extract(image).bits,
    votes: ({ data, width, height }, dx, dy) => readVotes(data, width, height, dx, dy) },
  // Calibrated by aggregate RGB distortion on the first seed, before attacks.
  chroma420: experimental(11, 0),
  luma: experimental(0, 255 / 73),
  hybrid: experimental(7, 3),
};
