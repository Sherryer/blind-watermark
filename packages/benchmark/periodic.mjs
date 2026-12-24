// Compare layouts with identical source pixels, messages and crop windows.
// The extractor sees only a copy of the remaining pixels and its dimensions.
import sharp from 'sharp';
import { embed, extract } from '@watermark/core/v2';
import * as v3 from '@watermark/core';
import { embedWithPilot } from '../core/dist/experimental/geometry.js';
import { embedPeriodic, extractPeriodic } from '../core/dist/experimental/periodic.js';
import { asImage, fixtures, payload, rgba, side } from './cases.mjs';

function windowOf({ data, width }, left, top, size) {
  const pixels = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    const start = ((top + row) * width + left) * 4;
    pixels.set(data.subarray(start, start + size * 4), row * size * 4);
  }
  return { data: pixels, width: size, height: size };
}

async function jpeg({ width, height, data }, quality) {
  const jpeg = await sharp(data, { raw: { width, height, channels: 4 } })
    .jpeg({ quality, chromaSubsampling: '4:2:0' }).toBuffer();
  return { width, height, data: await rgba(jpeg) };
}

const results = {};
function check(name, read, image, expected) {
  const counts = results[name] ??= { exact: 0, rejected: 0, wrong: 0 };
  let bits;
  try {
    bits = read(image);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    counts.rejected++;
    return;
  }
  if (expected && bits.length === expected.length && bits.every((b, i) => b === expected[i])) counts.exact++;
  else counts.wrong++;
}

const auto = process.argv.includes('--v3');
const modulation = auto || process.argv.includes('--modulation');
const spacing = process.argv.includes('--wide') ? 16 : 8;
const formats = auto ? [['v3', v3.embed, image => v3.extract(image).bits]] : modulation ? ['svd', 'chroma'].map(mode => [
  mode,
  (image, bits) => embedWithPilot(image, bits, 'fec', mode, spacing),
  image => extractPeriodic(image, 'fec', mode),
]) : process.argv.includes('--coding') ? [
  ['pilot', embedWithPilot, extractPeriodic],
  ['fec', (image, bits) => embedWithPilot(image, bits, 'fec'), image => extractPeriodic(image, 'fec')],
] : [
  ['2.0', embed, image => extract(image).bits],
  ['periodic', embedPeriodic, extractPeriodic],
];
let seed = 0;
for (const source of (await fixtures(process.argv.includes('--full'))).values()) {
  const image = asImage(source);
  seed++;
  for (const [format, write, read] of formats) {
    check(`${format}/unmarked`, read, image);
    for (const length of [64, 128, 512]) {
      const bits = payload(length, 41 + seed, 'random');
      const marked = write(image, bits);
      const name = `${format}/${length}`;
      check(`${name}/original`, read, marked, bits);
      check(`${name}/top8`, read, {
        width: side, height: side - 8, data: marked.data.slice(8 * side * 4),
      }, bits);
      const size = length > 224 ? 263 : 135;
      for (let i = 0; i < 4; i++) {
        const left = (seed * 37 + i * 59) % (side - size + 1);
        const top = (seed * 71 + i * 29) % (side - size + 1);
        check(`${name}/window${size}`, read, windowOf(marked, left, top, size), bits);
      }
      for (const quality of modulation ? [90, 80] : [90]) {
        check(`${name}/jpeg${quality}`, read, await jpeg(marked, quality), bits);
        check(`${name}/window384-jpeg${quality}`, read, await jpeg(windowOf(marked, 51, 79, 384), quality), bits);
      }
    }
  }
}
console.log(JSON.stringify(results, null, 2));
