// A synthetic planar warp, NOT a camera test. Only --known-grid bypasses
// blind estimation; never pool its results with the regular readers.
import sharp from 'sharp';
import * as v3 from '@watermark/core';
import { asImage, fixtures, payload, rgba, side } from './cases.mjs';
import { embedWithPilot, extractAffine, extractPerspective, readAligned } from '../core/dist/experimental/geometry.js';
import { embedDualPilot, readDualBands } from '../core/dist/experimental/dual.js';

const length = Number(process.argv.find(arg => arg.startsWith('--length='))?.split('=')[1] ?? 512);
const cross = process.argv.includes('--cross');
const jpeg = process.argv.includes('--jpeg');
const knownGrid = process.argv.includes('--known-grid');
const split = process.argv.includes('--split');
const dual = process.argv.includes('--dual') || split;
const auto = process.argv.includes('--v3');
if ((dual && auto) || ((dual || auto) && process.argv.some(a =>
  ['--wide', '--known-grid', '--control'].includes(a) || a.startsWith('--strength=')))) {
  throw new Error('Run --dual, --v3 and diagnostic modes separately');
}
const spacing = auto || process.argv.includes('--wide') ? 16 : 8;
const strength = Number(process.argv.find(arg => arg.startsWith('--strength='))?.split('=')[1] ?? spacing / 8);
const subsampling = process.argv.includes('--444') ? '4:4:4' : '4:2:0';
if (!jpeg && subsampling === '4:4:4') throw new Error('Use --444 with --jpeg');
const cases = cross ? [
  { name: 'tiltLeft', gx: -0.17, gy: 0.05, angle: 11.5 },
  { name: 'inverted', gx: 0.08, gy: -0.19, angle: 157.8, width: 448, height: 416 },
  { name: 'strong', gx: 0.28, gy: 0.19, angle: -42.7, sx: 1.13, sy: 0.93 },
] : [
  { name: 'vertical', gx: 0, gy: 0.12 },
  { name: 'horizontal', gx: 0.22, gy: 0 },
  { name: 'rotated', gx: -0.13, gy: 0.14, angle: 27.3 },
  { name: 'cropped', gx: 0.12, gy: -0.16, angle: -63.4, sx: 1.15, sy: 0.9, width: 400, height: 368 },
];

const shiftX = 7.31, shiftY = -12.73;
function warp(image, { gx, gy, angle = 0, sx = 1, sy = 1, width = side, height = side }) {
  const data = new Uint8ClampedArray(width * height * 4);
  const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
  for (let i = 0; i < width * height; i++) {
    const x = i % width - width / 2 + 0.5, y = Math.floor(i / width) - height / 2 + 0.5;
    const d = 1 + (gx * x + gy * y) / side;
    const u = (cos * x + sin * y) / (sx * d) + side / 2 + shiftX;
    const v = (cos * y - sin * x) / (sy * d) + side / 2 + shiftY;
    if (u < 0 || v < 0 || u >= side - 1 || v >= side - 1) {
      data[i * 4 + 3] = 255;
      continue;
    }
    const ix = Math.floor(u), iy = Math.floor(v), fx = u - ix, fy = v - iy;
    for (let c = 0; c < 4; c++) {
      const a = (iy * side + ix) * 4 + c, b = a + side * 4;
      data[i * 4 + c] = (1 - fy) * ((1 - fx) * image.data[a] + fx * image.data[a + 4]) +
        fy * ((1 - fx) * image.data[b] + fx * image.data[b + 4]);
    }
  }
  return { width, height, data };
}

// Diagnostic only: bypass pilot estimation to isolate payload damage.
// Bilinear coordinates index pixel centres; the reader indexes tile edges.
function groundTruth({ width, height }, { gx, gy, angle = 0, sx = 1, sy = 1 }) {
  const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
  const phase = shift => shift + 0.5 - 8 * Math.round((shift + 0.5) / 8);
  return { x: (width - 1) / 2, y: (height - 1) / 2, g: gx / side, h: gy / side,
    a: cos * sx, b: sin * sx, c: -sin * sy, d: cos * sy, offsetX: phase(shiftX), offsetY: phase(shiftY) };
}

const readers = auto ? [['v3', image => v3.extract(image).bits]]
  : dual ? [['dual', readDualBands]] : knownGrid ? [['known-grid', null]] : [['perspective', extractPerspective]];
if (process.argv.includes('--control')) {
  if (knownGrid) throw new Error('The affine control needs blind estimation');
  readers.push(['affine', extractAffine]);
}
const results = {};
const quality = {};
let seed = 0;
for (const [name, source] of await fixtures(process.argv.includes('--full'))) {
  const bits = payload(length, (cross ? 2139 : 7913) + seed++, 'random');
  const image = asImage(source);
  for (const carrier of auto ? ['chroma'] : ['svd', 'chroma']) {
    const marked = auto ? v3.embed(image, bits) : dual ? embedDualPilot(image, bits, 'fec', carrier, split)
      : embedWithPilot(image, bits, 'fec', carrier, spacing, strength);
    const error = quality[carrier] ??= { peakBlue: 0, squared: 0, blueSquared: 0 };
    for (let i = 0; i < source.length; i++) {
      if (i % 4 === 3) continue;
      const delta = marked.data[i] - source[i];
      error.squared += delta ** 2;
      if (i % 4 === 2) {
        error.peakBlue = Math.max(error.peakBlue, Math.abs(delta));
        error.blueSquared += delta ** 2;
      }
    }
    for (const test of cases) {
      for (const negative of [false, true]) {
        const received = warp(negative ? image : marked, test);
        if (jpeg) {
          const raw = { width: received.width, height: received.height, channels: 4 };
          const compressed = await sharp(received.data, { raw })
            .jpeg({ quality: 90, chromaSubsampling: subsampling }).toBuffer();
          received.data = await rgba(compressed);
        }
        for (const [reader, read] of readers) {
          const key = `${reader}/${carrier}/${negative ? 'unmarked' : test.name}`;
          const stats = results[key] ??= { exact: 0, rejected: 0, wrong: 0 };
          try {
            const output = read ? read(received, 'fec', carrier, spacing)
              : readAligned(received, groundTruth(received, test), 'fec', carrier);
            const result = dual ? output.bits : output;
            if (!negative && result.length === bits.length && result.every((b, i) => b === bits[i])) {
              stats.exact++;
              if (dual) {
                const band = output.bands.length === 2 ? 'both'
                  : output.bands[0] === 'paired' ? 'paired' : `only${output.bands[0]}`;
                stats[band] = (stats[band] ?? 0) + 1;
              }
            } else stats.wrong++;
          } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            stats.rejected++;
            if (!negative && process.argv.includes('--verbose')) console.log(name, key, error.message);
          }
        }
      }
    }
  }
}
for (const [carrier, { squared, peakBlue, blueSquared }] of Object.entries(quality)) {
  const psnr = 10 * Math.log10(255 ** 2 * seed * side ** 2 * 3 / squared);
  console.log({ carrier, psnr, peakBlue, blueMSE: blueSquared / (seed * side ** 2) });
}
console.log({ length, inputs: seed, jpeg: jpeg && subsampling, ...(dual ? { dual, split } : { spacing, strength }) });
for (const [key, counts] of Object.entries(results)) console.log(key, JSON.stringify(counts));
