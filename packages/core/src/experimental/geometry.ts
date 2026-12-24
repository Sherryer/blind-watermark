import type { RgbaImage } from '../index.js';
import { SIZE, TILE } from '../layout.js';
import { Carrier } from '../quantization.js';
import { embedPeriodic, readGrid, selectMessage, type Coding, type Modulation } from './periodic.js';
import { chromaVote, sampleWeight } from './chroma.js';
import { estimateAffineGrid, estimateGrid, type PilotSpacing } from './spectrum.js';
import { estimatePerspectiveGrid } from './perspective.js';

// Precompute the normal and two saturated blue planes once per format.
export function pilotTable(spacing: PilotSpacing, strength = spacing / TILE) {
  if ((spacing !== 8 && spacing !== 16) || !Number.isInteger(strength) || strength < 1 || strength > 3) {
    throw new RangeError('Expected pilot spacing 8 or 16 and integer strength 1…3');
  }
  const wave = Float64Array.from({ length: spacing }, (_, i) => Math.cos(2 * Math.PI * (i + 0.5) / spacing));
  const area = spacing ** 2, table = new Int8Array(area * 3);
  for (let i = 0; i < area; i++) {
    const pilot = strength * (wave[i % spacing] + wave[Math.floor(i / spacing)]);
    table[i] = Math.round(pilot);
    table[i + area] = strength + Math.round(pilot / 2);
    table[i + 2 * area] = -strength + Math.round(pilot / 2);
  }
  return table;
}

export function embedWithPilot(image: RgbaImage, bits: Uint8Array, coding: Coding = 'repeat',
  modulation: Modulation = 'svd', spacing: PilotSpacing = 8, strength = spacing / TILE) {
  const table = pilotTable(spacing, strength);
  const marked = embedPeriodic(image, bits, coding, modulation);
  for (let y = 0; y < marked.height; y++) {
    for (let x = 0; x < marked.width; x++) {
      const p = (y * marked.width + x) * 4 + 2;
      const blue = marked.data[p], plane = blue === 0 ? 1 : blue === 255 ? 2 : 0;
      marked.data[p] += table[(plane * spacing + y % spacing) * spacing + x % spacing];
    }
  }
  return marked;
}

// Catmull-Rom interpolation at the original pixel centres. Accumulate
// samples directly, without an intermediate rounded, deskewed RGBA image.
function cubic(a: number, b: number, c: number, d: number, t: number, sharpen: number) {
  const base = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  return base + sharpen * ((1 - t) * (2 * b - a - c) + t * (2 * c - b - d));
}

type Grid = ReturnType<typeof estimateGrid> | ReturnType<typeof estimateAffineGrid> |
  ReturnType<typeof estimatePerspectiveGrid>;

function candidates({ data, width, height }: RgbaImage, grid: Grid, sharpen: number, coding: Coding,
  modulation: Modulation) {
  const { a, b, c, d } = grid;
  const perspective = 'g' in grid ? grid : undefined;
  const originX = perspective ? 0 : grid.x, originY = perspective ? 0 : grid.y;
  const stride = width * 4;
  const chroma = modulation === 'chroma';
  // Interpolation is linear, so one pass on R-G is sufficient.
  function sample(p: number, dx: number) {
    if (chroma) {
      return cubic(data[p - 4] - data[p - 3], data[p] - data[p + 1],
        data[p + 4] - data[p + 5], data[p + 8] - data[p + 9], dx, sharpen);
    }
    return cubic(data[p - 4], data[p], data[p + 4], data[p + 8], dx, sharpen);
  }
  const svd = chroma ? undefined : new Carrier(), red = new Float64Array(SIZE * SIZE), green = red.slice();
  function tile(x: number, y: number) {
    if (perspective) {
      x -= perspective.offsetX;
      y -= perspective.offsetY;
    }
    red.fill(0);
    green.fill(0);
    let difference = 0;
    for (let j = 0; j < TILE; j++) {
      let u = originX + a * (x + 0.5) + c * (y + j + 0.5);
      let v = originY + b * (x + 0.5) + d * (y + j + 0.5);
      for (let i = 0; i < TILE; i++, u += a, v += b) {
        const weight = chroma ? sampleWeight(i, j) : 0.5;
        if (!weight) continue;
        let px = u, py = v;
        if (perspective) {
          // Invert the projective denominator before adding the window centre.
          const divisor = 1 - perspective.g * u - perspective.h * v;
          if (divisor <= 0) return NaN;
          px = grid.x + u / divisor;
          py = grid.y + v / divisor;
        }
        if (px < 1 || py < 1 || px >= width - 2 || py >= height - 2) return NaN;
        const ix = Math.floor(px), iy = Math.floor(py);
        const dx = px - ix, dy = py - iy;
        const cell = (j >> 1) * SIZE + (i >> 1);
        for (let channel = 0; channel < (chroma ? 1 : 2); channel++) {
          const p = iy * stride + ix * 4 + channel;
          const value = cubic(sample(p - stride, dx), sample(p, dx), sample(p + stride, dx),
            sample(p + 2 * stride, dx), dy, sharpen);
          if (chroma) difference += weight * value;
          else (channel ? green : red)[cell] += value * weight;
        }
      }
    }
    if (!svd) return difference === 0 ? NaN : chromaVote(difference);
    // Do not dilute the folded votes with solid padding added by rotation.
    if (red[0] === 0 && green[0] === 0 && red.every(v => !v) && green.every(v => !v)) return NaN;
    return (svd.vote(red) + svd.vote(green)) / 2;
  }
  // Limit work and accumulated subpixel drift on very large inputs.
  const inverseScale = 'scale' in grid ? 1 / grid.scale
    : Math.max(Math.hypot(a, b), Math.hypot(c, d)) / Math.abs(a * d - b * c);
  const half = Math.min(48, Math.ceil(Math.hypot(width, height) * inverseScale / (2 * TILE)));
  const side = 2 * half;
  const votes = new Float64Array(side * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      votes[y * side + x] = tile((x - half) * TILE, (y - half) * TILE);
    }
  }
  const messages = [...readGrid(votes, side, side, 4, coding)];
  if (!('scale' in grid)) {
    // Independent cosine peaks have no handedness. Test the other four
    // orientations by reflecting the votes, without resampling pixels.
    for (let y = 0; y < side; y++) votes.subarray(y * side, (y + 1) * side).reverse();
    messages.push(...readGrid(votes, side, side, 4, coding));
  }
  return messages;
}

export function readAligned(image: RgbaImage, grid: Grid, coding: Coding = 'repeat', modulation: Modulation = 'svd') {
  const direct = candidates(image, grid, 0, coding, modulation);
  // One bounded retry compensates for smoothing from earlier resampling.
  // Never retry a conflict or weaken the sync and packet checks.
  return selectMessage(direct.length ? direct : candidates(image, grid, 0.2, coding, modulation));
}

export function extractTransformed(image: RgbaImage, coding: Coding = 'repeat', modulation: Modulation = 'svd',
  spacing: PilotSpacing = 8) {
  return readAligned(image, estimateGrid(image, 'pilot', spacing), coding, modulation);
}

export function extractAffine(image: RgbaImage, coding: Coding = 'repeat', modulation: Modulation = 'svd',
  spacing: PilotSpacing = 8) {
  return readAligned(image, estimateAffineGrid(image, spacing), coding, modulation);
}

export function extractPerspective(image: RgbaImage, coding: Coding = 'repeat', modulation: Modulation = 'svd',
  spacing: PilotSpacing = 8) {
  return readAligned(image, estimatePerspectiveGrid(image, spacing), coding, modulation);
}
