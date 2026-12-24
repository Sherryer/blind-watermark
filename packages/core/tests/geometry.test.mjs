import test from 'node:test';
import assert from 'node:assert/strict';
import { bytesToBits, embed, extract } from '@watermark/core';
import { embedPeriodic, extractPeriodic } from '../dist/experimental/periodic.js';
import { embedWithPilot, extractAffine, extractPerspective, extractTransformed, readAligned } from '../dist/experimental/geometry.js';
import { estimatePerspectiveGrid } from '../dist/experimental/perspective.js';
import { estimateGrid } from '../dist/experimental/spectrum.js';
import { embedDualPilot, extractDualPerspective } from '../dist/experimental/dual.js';

const bits = bytesToBits(Buffer.from('Sherry Watermark'));
const source = { width: 641, height: 577, data: new Uint8ClampedArray(641 * 577 * 4).fill(128) };

// Independent bilinear resampler, with a fractional translation, no border
// or metadata from which the original dimensions could be reconstructed.
function screenshot(image, degrees, sx, sy = sx, shear = 0, gx = 0, gy = 0) {
  const width = 327, height = 309;
  const data = new Uint8ClampedArray(width * height * 4);
  const radians = degrees * Math.PI / 180;
  const a = Math.cos(radians), b = Math.sin(radians);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rx = a * (x - width / 2) + b * (y - height / 2);
      const ry = -b * (x - width / 2) + a * (y - height / 2);
      const depth = 1 + gx * (x - width / 2) + gy * (y - height / 2);
      const u = 307.3 + (rx - shear * ry) / (sx * depth);
      const v = 291.8 + ry / (sy * depth);
      const dx = u - Math.floor(u), dy = v - Math.floor(v);
      const start = (Math.floor(v) * image.width + Math.floor(u)) * 4;
      for (let c = 0; c < 4; c++) {
        const i = start + c, j = i + image.width * 4;
        data[(y * width + x) * 4 + c] =
          (1 - dy) * ((1 - dx) * image.data[i] + dx * image.data[i + 4]) +
          dy * ((1 - dx) * image.data[j] + dx * image.data[j + 4]);
      }
    }
  }
  return { width, height, data };
}

test('pilot only changes blue and leaves the existing periodic payload readable', () => {
  const plain = embedPeriodic(source, bits), marked = embedWithPilot(source, bits);
  assert.ok(source.data.every(v => v === 128));
  assert.ok(marked.data.every((v, i) => Math.abs(v - plain.data[i]) <= (i % 4 === 2 ? 2 : 0)));
  assert.deepEqual(extractPeriodic(marked), bits);
});

test('wide pilot preserves payload pixels, capacity and alpha even at blue saturation', () => {
  const image = structuredClone(source);
  for (let i = 2; i < image.data.length; i += 4) image.data[i] = i % 8 === 2 ? 0 : 255;
  const payload = bytesToBits(Buffer.from('A'.repeat(64)));
  const plain = embedPeriodic(image, payload, 'fec', 'chroma');
  const wide = embedWithPilot(image, payload, 'fec', 'chroma', 16);
  assert.ok(wide.data.every((v, i) => Math.abs(v - plain.data[i]) <= (i % 4 === 2 ? 4 : 0)));
  assert.deepEqual(extractPeriodic(wide, 'fec', 'chroma'), payload);
  assert.throws(() => embedWithPilot(image, bits, 'fec', 'svd', 16, 0), RangeError);
  assert.throws(() => extractPerspective(image, 'fec', 'chroma', 12), RangeError);
});

test('3.0 automatic recovery uses the same wide pilot across all geometries', () => {
  const marked = embed(source, bits);
  for (const [transform, read] of [
    [[23.7, 0.87], extractTransformed],
    [[-69.4, 1.24, 0.92, 0.31], extractAffine],
    [[-34.6, 1.12, 0.99, 0.12, 0.00038, -0.00028], extractPerspective],
  ]) {
    const received = screenshot(marked, ...transform);
    assert.deepEqual(read(received, 'fec', 'chroma', 16), bits);
    assert.deepEqual(extract(received).bits, bits);
  }
  assert.throws(() => extract(embedWithPilot(source, bits, 'fec', 'svd', 16)), RangeError);
});

test('both dual pilot layouts respect the actual 8 px budget including clipping and partial periods', () => {
  const width = 269, height = 259;
  const image = { width, height, data: new Uint8Array(4 * width * height).fill(128) };
  const payload = bytesToBits(Buffer.from('Z'.repeat(64)));
  for (let p = 2; p < image.data.length; p += 4) {
    image.data[p] = [0, 1, 128, 254, 255][(p >> 2) % 5];
  }
  const copy = image.data.slice();
  const reference = embedWithPilot(image, payload, 'fec', 'chroma');
  for (const split of [false, true]) {
    const marked = embedDualPilot(image, payload, 'fec', 'chroma', split);
    let energy = 0, budget = 0;
    for (let p = 0; p < copy.length; p++) {
      if (p % 4 !== 2) {
        assert.equal(marked.data[p], reference.data[p]);
        continue;
      }
      const delta = marked.data[p] - copy[p];
      assert.ok(Math.abs(delta) <= 2);
      energy += delta ** 2;
      budget += (reference.data[p] - copy[p]) ** 2;
    }
    assert.ok(energy > 0 && energy <= budget);
    assert.deepEqual(extractPeriodic(marked, 'fec', 'chroma'), payload);
    assert.deepEqual(image.data, copy);
  }
});

test('dual readers recover the same bits from a perspective crop and reject an unmarked frame', () => {
  for (const split of [false, true]) {
    const marked = embedDualPilot(source, bits, 'fec', 'chroma', split);
    const received = screenshot(marked, 23.7, 1, 1, 0, 0.00022, -0.00016);
    assert.deepEqual(extractDualPerspective(received, 'fec', 'chroma'), bits);
  }
  assert.throws(() => extractDualPerspective(source, 'fec', 'chroma'), RangeError);
});

test('estimate the square lattice and resolve its orientation from a cropped, resampled frame', () => {
  const marked = embedWithPilot(source, bits);
  for (const [angle, scale] of [[23.7, 0.87], [-47.2, 1.13], [127.5, 1.32], [-162.8, 1]]) {
    const image = screenshot(marked, angle, scale);
    const copy = image.data.slice();
    const grid = estimateGrid(image);
    const error = grid.angle * 180 / Math.PI - angle;
    assert.ok(Math.abs(error - 90 * Math.round(error / 90)) < 0.1);
    assert.ok(Math.abs(grid.scale / scale - 1) < 0.002);
    assert.deepEqual(extractTransformed(image), bits);
    assert.deepEqual(image.data, copy);
  }
});

test('a grid alone is not a payload; malformed frames and missing peaks are rejected', () => {
  assert.throws(() => extractTransformed(source), /grid peaks/);
  assert.throws(() => extractTransformed({ ...source, width: 10 }), RangeError);
  const marked = embedWithPilot(source, bits);
  for (let i = 0; i < marked.data.length; i += 4) marked.data[i] = marked.data[i + 1] = 128;
  assert.throws(() => extractTransformed(marked), /No complete periodic message/);
  assert.throws(() => extractTransformed(marked, 'fec'), /No complete periodic message/);
  assert.throws(() => extractAffine(source, 'fec'), /grid peaks/);
  assert.throws(() => extractAffine(marked, 'fec', 'chroma'), /No complete periodic message/);
  assert.throws(() => extractPerspective(source, 'fec'), /grid peaks/);
  assert.throws(() => extractPerspective(marked, 'fec', 'chroma'), /No complete periodic message/);
  assert.throws(() => extractPerspective({ width: 192, height: 192, data: source.data.slice(0, 192 ** 2 * 4) }),
    /Too little area/);
});

for (const carrier of ['svd', 'chroma']) {
  test(`blind affine recovery from a fractional crop with ${carrier} and unchanged pilots`, () => {
    const marked = embedWithPilot(source, bits, 'fec', carrier);
    for (const transform of [[0, 2, 1], [30, 2, 1], [-69.4, 1.24, 0.92, 0.31], [121.3, -1.26, 1.1, -0.27]]) {
      const image = screenshot(marked, ...transform);
      const copy = image.data.slice();
      assert.deepEqual(extractAffine(image, 'fec', carrier), bits, String(transform));
      assert.deepEqual(image.data, copy);
    }
  });

  test(`recover both perspective coefficients and ${carrier} data without visible corners`, () => {
    const marked = embedWithPilot(source, bits, 'fec', carrier);
    const gx = 0.00038, gy = -0.00028;
    const received = screenshot(marked, -34.6, 1.12, 0.99, 0.12, gx, gy);
    const copy = received.data.slice();
    const grid = estimatePerspectiveGrid(received);
    assert.ok(Math.abs(grid.g - gx) < 0.00002 && Math.abs(grid.h - gy) < 0.00002);
    assert.deepEqual(readAligned(received, grid, 'fec', carrier), bits);
    assert.deepEqual(received.data, copy);
    const wide = embedWithPilot(source, bits, 'fec', carrier, 16);
    const crop = screenshot(wide, -34.6, 1.12, 0.99, 0.12, gx, gy);
    assert.deepEqual(extractPerspective(crop, 'fec', carrier, 16), bits);
  });
}

test('coded long payload survives rotation, scaling and an off-centre crop', () => {
  const payload = Uint8Array.from({ length: 512 }, (_, i) => bits[(i * 37) % bits.length]);
  const marked = embedWithPilot(source, payload, 'fec');
  const received = screenshot(marked, -47.2, 1.03);
  assert.deepEqual(extractTransformed(received, 'fec'), payload);
});

test('colour-difference modulation survives interpolation over high-contrast texture', () => {
  const payload = bytesToBits(Buffer.from('水'.repeat(21) + 'A'));
  const image = structuredClone(source);
  let state = 42;
  for (let i = 0; i < image.data.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    image.data.set([state >>> 24, state >>> 24, state >>> 24, 255], i);
  }
  const marked = embedWithPilot(image, payload, 'fec', 'chroma');
  const received = screenshot(marked, 127.5, 0.92);
  assert.deepEqual(extractTransformed(received, 'fec', 'chroma'), payload);
  const skewed = screenshot(marked, 24.1, 0.9, 1.05, 0.32);
  assert.deepEqual(extractAffine(skewed, 'fec', 'chroma'), payload);
  const tilted = screenshot(marked, 132.8, 0.95, 0.97, 0, -0.0003, 0.00019);
  assert.deepEqual(extractPerspective(tilted, 'fec', 'chroma'), payload);
});
