import sharp from 'sharp';
import { performance } from 'node:perf_hooks';
import { embed, extract } from '@watermark/core';
import { payload, root } from './cases.mjs';
import { compare, quality } from './metrics.mjs';

const median = times => times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
console.log(`Node ${process.version} / ${process.arch} · RGBA only, warm up 2 + median of 7`);
for (const [width, height] of [[512, 512], [1920, 1080]]) {
  const data = await sharp(root + 'origin.png').resize(width, height, { fit: 'fill' })
    .ensureAlpha().raw().toBuffer();
  const bits = payload(512, 42, 'random');
  const write = [], read = [];
  let marked;
  for (let round = 0; round < 9; round++) {
    const start = performance.now();
    marked = embed({ width, height, data }, bits);
    const middle = performance.now();
    const recovered = extract(marked);
    const end = performance.now();
    if (!compare(bits, recovered.bits).ok) throw new Error('Round trip failed');
    if (round >= 2) {
      write.push(middle - start);
      read.push(end - middle);
    }
  }
  const { psnr, ssim } = quality(data, marked.data, width);
  console.log(`${width}×${height}: embed ${median(write).toFixed(2)} ms, extract ${median(read).toFixed(2)} ms, `
    + `PSNR ${psnr.toFixed(2)} dB, SSIM ${ssim.toFixed(4)}`);
}
