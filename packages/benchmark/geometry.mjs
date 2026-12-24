// No image dimensions, angle, scale, crop coordinates or expected bits are
// passed to the locator or reader except the received RGBA frame itself.
import sharp from 'sharp';
import * as v3 from '@watermark/core';
import { asImage, fixtures, payload, side } from './cases.mjs';
import { embedPeriodic } from '../core/dist/experimental/periodic.js';
import { embedWithPilot, readAligned } from '../core/dist/experimental/geometry.js';
import { estimateGrid } from '../core/dist/experimental/spectrum.js';

const cross = process.argv.includes('--cross');
const auto = process.argv.includes('--v3');
const modulation = auto || process.argv.includes('--modulation');
const compare = modulation || cross || process.argv.includes('--coding');
const spacing = auto || process.argv.includes('--wide') ? 16 : 8;
const length = Number(process.argv.find(arg => arg.startsWith('--length='))?.split('=')[1] ?? 128);
// Preserve the image-major seed order of the original cross-validation run.
const crossLengths = [64, 128, 512];
if (cross && !crossLengths.includes(length)) throw new Error('Use --length=64, 128 or 512 with --cross');
const cases = cross ? [
  ['angle6', 1, 6.4], ['angle44', 620 / side, 44.8],
  ['angle72', 480 / side, -72.3], ['angle152', 544 / side, -152.91],
] : [
  ['down', 0.8, 0], ['up', 1.25, 0], ['rotate', 1, 17.3], ['rotateNegative', 1, -31.7],
  ['combined', 1.2, 123.4], ['cropped', 0.875, -11.5, true],
];
async function transform({ data }, size, angle, crop) {
  const raw = { width: side, height: side, channels: 4 };
  const resized = await sharp(data, { raw }).resize(size, size).raw().toBuffer();
  const rotated = await sharp(resized, { raw: { ...raw, width: size, height: size } })
    .rotate(angle).raw().toBuffer({ resolveWithObject: true });
  const { width, height } = rotated.info;
  if (!crop) return { width, height, data: rotated.data };
  const region = { left: 79, top: 83, width: 368, height: 352 };
  const pixels = await sharp(rotated.data, { raw: rotated.info }).extract(region).raw().toBuffer();
  return { width: region.width, height: region.height, data: pixels };
}

const results = {}, errors = {};
const modes = auto ? ['v3', 'unmarked'] : modulation ? ['svd', 'chroma', 'unmarked']
  : compare ? ['pilot', 'fec', 'unmarked'] : ['edges', 'pilot', 'unmarked'];
let seed = 0;
for (const [name, source] of await fixtures(process.argv.includes('--full'))) {
  const messageSeed = cross ? 9301 + seed * crossLengths.length + crossLengths.indexOf(length) : 42 + seed;
  const bits = payload(length, messageSeed, 'random');
  seed++;
  for (const mode of modes) {
    const coding = modulation || mode === 'fec' || (compare && mode === 'unmarked') ? 'fec' : 'repeat';
    const carrier = modulation && mode !== 'svd' ? 'chroma' : 'svd';
    const image = asImage(source);
    const marked = mode === 'unmarked' ? image : auto ? v3.embed(image, bits) : mode === 'edges' ? embedPeriodic(image, bits)
      : embedWithPilot(image, bits, coding, carrier, spacing);
    if (mode !== 'unmarked') {
      const quality = errors[mode] ??= { sum: 0, peak: 0, blue: 0, blueSum: 0 };
      for (let i = 0; i < source.length; i++) {
        if (i % 4 === 3) continue;
        const delta = Math.abs(marked.data[i] - source[i]);
        quality.sum += delta ** 2;
        quality.peak = Math.max(quality.peak, delta);
        if (i % 4 === 2) {
          quality.blue = Math.max(quality.blue, delta);
          quality.blueSum += delta ** 2;
        }
      }
    }
    for (const [test, factor, angle, crop] of cases) {
      const stats = results[`${mode}/${test}`] ??= { ...(!auto && { located: 0 }), exact: 0, rejected: 0, wrong: 0 };
      const size = Math.round(side * factor);
      const received = await transform(marked, size, angle, crop);
      let grid;
      try {
        if (!auto) {
          grid = mode === 'edges' ? estimateGrid(received, 'edges') : estimateGrid(received, 'pilot', spacing);
          const angleError = Math.abs((grid.angle * 180 / Math.PI - angle + 405) % 90 - 45);
          if (angleError < 0.1 && Math.abs(grid.scale * side / size - 1) < 0.002) stats.located++;
        }
        const result = auto ? v3.extract(received).bits : readAligned(received, grid, coding, carrier);
        if (mode !== 'unmarked' && bits.length === result.length && bits.every((b, i) => b === result[i])) stats.exact++;
        else stats.wrong++;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        stats.rejected++;
        if (process.argv.includes('--verbose') && mode === modes[1]) {
          console.log(name, test, grid && [grid.angle * 180 / Math.PI, grid.scale], error.message);
        }
      }
    }
  }
}
const psnr = squared => 10 * Math.log10(255 ** 2 * 3 * side * side * seed / squared);
if (modulation) {
  for (const [mode, { sum, peak, blue }] of Object.entries(errors)) {
    console.log({ length, mode, psnr: psnr(sum), maxDelta: peak, maxBlueDelta: blue });
  }
} else {
  const { sum, blue, blueSum } = errors.pilot;
  console.log({ length, maxBlueDelta: blue, periodicPSNR: psnr(sum - blueSum), pilotPSNR: psnr(sum),
    ...(compare && { fecPSNR: psnr(errors.fec.sum) }) });
}
console.log({ spacing, results });
