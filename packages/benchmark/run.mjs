import { parseArgs } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { capacity } from '@watermark/core';
import { fixtures, attacks, payload, png, root, side } from './cases.mjs';
import { engines } from './engines.mjs';
import { compare, quality } from './metrics.mjs';
import { report } from './report.mjs';

const { values } = parseArgs({ options: {
  full: { type: 'boolean' },
  engines: { type: 'string', default: 'core' },
  lengths: { type: 'string' },
  seeds: { type: 'string', default: '42' },
  pattern: { type: 'string', default: 'random' },
  images: { type: 'string' },
  out: { type: 'string', default: 'baseline' },
} });

function numbers(str, min, max) {
  const list = str.split(',').map(Number);
  if (list.some(n => !Number.isInteger(n) || n < min || n > max)) throw new Error(`Invalid list: ${str}`);
  return [...new Set(list)];
}

if (!/^[a-zA-Z0-9_-]+$/.test(values.out)) throw new Error('Expected an output directory name');
const output = join(root, 'artifacts', values.out);
const names = [...new Set(values.engines.split(','))];
const maxBits = capacity(side, side);
const lengths = numbers(values.lengths ?? (values.full ? '32,64,128,256,512' : '128,512'), 1, maxBits);
const seeds = numbers(values.seeds, 0, 0xffffffff);
const runners = await engines(names);
const images = await fixtures(values.full);
const selected = values.images ? [...new Set(values.images.split(','))] : [...images.keys()];
for (const name of selected) if (!images.has(name)) throw new Error(`Unknown image: ${name}`);
const rows = [];
const metadata = {
  node: process.version, sharp: sharp.versions.sharp, side, pattern: values.pattern,
  full: Boolean(values.full), seeds, lengths, images: selected,
  engines: runners.map(e => e.name),
};
await mkdir(output, { recursive: true });
for (const name of selected) {
  const source = images.get(name);
  await writeFile(join(output, `${name}.png`), await png(source));
  for (const length of lengths) {
    for (const seed of seeds) {
      const bits = payload(length, seed, values.pattern);
      const folder = `${name}-${length}-${seed}`;
      const dir = join(output, folder);
      await mkdir(dir, { recursive: true });
      for (const engine of runners) {
        const marked = await engine.embed(source, bits, dir);
        const samples = await attacks(marked, values.full);
        const pixels = samples.get('png');
        const tests = {};
        for (const [test, pixels] of samples) {
          try { tests[test] = compare(bits, (await engine.extract([pixels]))[0]); }
          catch { tests[test] = { ok: false, errors: null, ber: null, received: 0 }; }
        }
        const metrics = quality(source, pixels, side);
        const image = `${folder}/${engine.name}.png`;
        await writeFile(join(output, image), await png(pixels));
        rows.push({ name, length, seed, engine: engine.name, image, ...metrics, tests });
        console.log(`${folder} ${engine.name}: ${metrics.psnr.toFixed(2)} dB, PNG ${tests.png.ok ? 'OK' : 'FAIL'}`);
      }
    }
  }
}
await writeFile(join(output, 'results.json'), JSON.stringify({ metadata, rows }, null, 2));
await writeFile(join(output, 'index.html'), report(metadata, rows));
console.log(`Report: ${join(output, 'index.html')}`);
