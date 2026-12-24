// Ground truth is only used for scoring, never for alignment or decoding.
import sharp from 'sharp';
import * as v3 from '@watermark/core';
import { asImage, fixtures, payload, side } from './cases.mjs';
import { embedWithPilot, readAligned } from '../core/dist/experimental/geometry.js';
import { estimateAffineGrid, estimateGrid } from '../core/dist/experimental/spectrum.js';

const length = Number(process.argv.find(arg => arg.startsWith('--length='))?.split('=')[1] ?? 512);
const stress = process.argv.includes('--stress');
const auto = process.argv.includes('--v3');
const spacing = auto || process.argv.includes('--wide') ? 16 : 8;
const cases = stress ? [
  { name: 'rotateStretch', angle: 38.6, postX: 2 },
  { name: 'fourToOne', sx: 2, sy: 0.5 },
  { name: 'stretchTriple', sx: 3 },
  { name: 'shrinkThreeEighths', sx: 0.375 },
  { name: 'steepShear', shear: 1.5 },
  { name: 'mirrorCrop', sx: 0.875, sy: 1.25, angle: 113.7, flip: true, crop: true },
] : [
  { name: 'stretchX', sx: 2 },
  { name: 'stretchY', sy: 2 },
  { name: 'shrinkX', sx: 0.5 },
  { name: 'stretchRotate', sx: 2, angle: 30 },
  { name: 'shear', shear: 0.35 },
  { name: 'mirror', flip: true },
  { name: 'mixedCrop', sx: 1.5, sy: 0.75, shear: -0.24, angle: -27.3, crop: true },
];
const readers = auto ? [['v3', null]] : [['affine', image => estimateAffineGrid(image, spacing)]];
if (process.argv.includes('--control')) readers.push(['square', image => estimateGrid(image, 'pilot', spacing)]);

async function transform(image, { sx = 1, sy = 1, angle = 0, shear = 0, flip = false, crop = false, postX = 1 }) {
  let frame = image;
  const apply = async operation => {
    const { data, info } = await operation(sharp(frame.data, { raw: {
      width: frame.width, height: frame.height, channels: 4,
    } })).raw().toBuffer({ resolveWithObject: true });
    frame = { width: info.width, height: info.height, data };
  };
  // Execute separately so the library cannot reorder the operations.
  if (sx !== 1 || sy !== 1) await apply(i => i.resize(side * sx, side * sy, { fit: 'fill' }));
  if (flip) await apply(i => i.flop());
  if (shear) await apply(i => i.affine([[1, shear], [0, 1]], { interpolator: sharp.interpolators.bicubic }));
  if (angle) await apply(i => i.rotate(angle));
  if (postX !== 1) await apply(i => i.resize(frame.width * postX, frame.height, { fit: 'fill' }));
  if (crop) await apply(i => i.extract({
    left: Math.floor(frame.width / 2) - 235, top: Math.floor(frame.height / 2) - 209, width: 488, height: 408,
  }));
  const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
  const axes = [[cos * sx * postX, sin * sx], [(shear * cos - sin) * sy * postX, (shear * sin + cos) * sy]];
  return { frame, axes };
}

// The two axes may be swapped or reversed. Compare both vectors, not just
// one scale or angle. Absolute translation is ambiguous modulo the grid.
function located({ a, b, c, d }, [p, q]) {
  function close(x, y, [u, v]) {
    return Math.min(Math.hypot(x - u, y - v), Math.hypot(x + u, y + v)) < 0.002 * Math.hypot(u, v);
  }
  return (close(a, b, p) && close(c, d, q)) || (close(a, b, q) && close(c, d, p));
}

const results = {};
let seed = 0;
for (const [name, source] of await fixtures(process.argv.includes('--full'))) {
  const bits = payload(length, (stress ? 9829 : 1731) + seed++, 'random');
  for (const mode of auto ? ['chroma', 'unmarked-chroma'] : ['svd', 'chroma', 'unmarked-svd', 'unmarked-chroma']) {
    const negative = mode.startsWith('unmarked-');
    const carrier = mode.endsWith('svd') ? 'svd' : 'chroma';
    const image = asImage(source);
    const marked = negative ? image : auto ? v3.embed(image, bits) : embedWithPilot(image, bits, 'fec', carrier, spacing);
    for (const test of cases) {
      const { frame, axes } = await transform(marked, test);
      for (const [reader, estimate] of readers) {
        const key = `${reader}/${mode}/${test.name}`;
        const stats = results[key] ??= { exact: 0, rejected: 0, wrong: 0, ...(estimate && { located: 0, locatedRejected: 0 }) };
        let grid;
        try {
          grid = estimate?.(frame);
          if (!negative && grid && located(grid, axes)) stats.located++;
          const result = grid ? readAligned(frame, grid, 'fec', carrier) : v3.extract(frame).bits;
          if (!negative && result.length === bits.length && bits.every((b, i) => b === result[i])) stats.exact++;
          else stats.wrong++;
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          stats.rejected++;
          if (!negative && grid && located(grid, axes)) stats.locatedRejected++;
          if (process.argv.includes('--verbose') && !negative) {
            console.log(name, key, grid && [grid.a, grid.b, grid.c, grid.d].map(x => x.toFixed(4)), error.message);
          }
        }
      }
    }
  }
}
console.log({ length, spacing, inputs: seed });
for (const [key, counts] of Object.entries(results)) console.log(key, JSON.stringify(counts));
