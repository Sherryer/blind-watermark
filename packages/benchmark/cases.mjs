import sharp from 'sharp';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const side = 512;
const raw = { width: side, height: side, channels: 4 };
export const asImage = data => ({ width: side, height: side, data });
export const png = data => sharp(data, { raw }).png().toBuffer();
export const rgba = buffer => sharp(buffer).ensureAlpha().raw().toBuffer();

// Shared synthetic perspective fixture. Pixel coordinates refer to centres.
export const shiftX = 7.31, shiftY = -12.73;
export function warp(image, { gx, gy, angle = 0, sx = 1, sy = 1, width = side, height = side }) {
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

function random(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

export function payload(length, seed, pattern) {
  const next = random(seed);
  if (pattern === 'random') return Uint8Array.from({ length }, () => +(next() >= 0.5));
  if (pattern === 'alternating') return Uint8Array.from({ length }, (_, i) => i % 2);
  if (pattern === 'zeros' || pattern === 'ones') return new Uint8Array(length).fill(+(pattern === 'ones'));
  if (pattern !== 'zh' && pattern !== 'en') throw new Error(`Unknown pattern: ${pattern}`);
  const bytes = Buffer.from(pattern === 'zh' ? '盲水印测试' : 'Watermark test');
  return Uint8Array.from({ length }, (_, i) => (bytes[(i >> 3) % bytes.length] >> (7 - i % 8)) & 1);
}

function synthetic(pixel) {
  const data = Buffer.alloc(side * side * 4);
  for (let i = 0; i < side * side; i++) {
    const [r, g = r, b = r, a = 255] = pixel(i % side, Math.floor(i / side));
    data.set([r, g, b, a], 4 * i);
  }
  return data;
}

export async function fixtures(full, { onMissing } = {}) {
  const images = new Map();
  for (const [name, path] of Object.entries({
    origin: 'origin.png', lenna: 'Lenna.jpeg', photo: 'tools/examplePic.jpeg', screenshot: 'example.png',
  })) {
    if (onMissing && !existsSync(root + path)) {
      onMissing(path);
      continue;
    }
    const image = sharp(root + path).resize(side, side, { fit: 'fill' }).ensureAlpha();
    images.set(name, await image.raw().toBuffer());
    if (full) {
      for (const [variant, edit] of [
        ['gray', i => i.modulate({ saturation: 0 })], ['dark', i => i.modulate({ brightness: 0.45 })],
        ['light', i => i.modulate({ brightness: 1.6 })], ['blur', i => i.blur(2)],
        ['contrast', i => i.linear(1.5, -64)],
      ]) images.set(`${name}-${variant}`, await edit(image.clone()).raw().toBuffer());
    }
  }
  const lines = Array.from({ length: 16 }, (_, i) =>
    `<text x="12" y="${30 * i + 36}" font-size="23">Example 0123456789 / Watermark</text>`).join('');
  images.set('document', await rgba(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="white"/>${lines}</svg>`)));
  images.set('gradient', synthetic(x => [x >> 1]));
  if (full) {
    for (const value of [0, 128, 255]) images.set(`solid-${value}`, synthetic(() => [value]));
    images.set('checker', synthetic((x, y) => [((x >> 3) ^ (y >> 3)) & 1 ? 255 : 0]));
    images.set('alpha', synthetic((x, y) => [x >> 1, y >> 1, 180, x >> 1]));
    const next = random(42);
    images.set('texture', synthetic(() => [Math.floor(next() * 256)]));
  }
  return images;
}

function brightness(data, scale) {
  return Buffer.from(Uint8ClampedArray.from(data, (v, i) => i % 4 === 3 ? v : v * scale));
}

function cover(data, mosaic) {
  const out = Buffer.from(data);
  for (let y = 128; y < 384; y++) {
    for (let x = 128; x < 384; x++) {
      const p = (y * side + x) * 4;
      const src = ((y & ~15) * side + (x & ~15)) * 4;
      for (let k = 0; k < 3; k++) out[p + k] = mosaic ? data[src + k] : 255;
    }
  }
  return out;
}

export async function attacks(marked, full) {
  // Every decoder receives the same decoded bytes, including a real PNG round trip.
  const data = await rgba(await png(marked));
  const cases = new Map([['png', data]]);
  const jpeg = async (pixels, quality) => rgba(await sharp(pixels, { raw })
    .jpeg({ quality, chromaSubsampling: '4:2:0' }).toBuffer());
  for (const q of full ? [90, 80, 70, 60, 50] : [70, 50]) cases.set(`jpeg${q}`, await jpeg(data, q));
  cases.set('dark', brightness(data, 0.9));
  cases.set('light', brightness(data, 1.1));
  cases.set('cover25', cover(data, false));
  cases.set('mosaic25', cover(data, true));
  if (full) {
    cases.set('blur', await sharp(data, { raw }).blur(0.8).raw().toBuffer());
    const next = random(1234);
    cases.set('noise', Buffer.from(Uint8ClampedArray.from(data, (v, i) => i % 4 === 3 ? v : v + next() * 10 - 5)));
    cases.set('dark-jpeg70', await jpeg(cases.get('dark'), 70));
  }
  return cases;
}
