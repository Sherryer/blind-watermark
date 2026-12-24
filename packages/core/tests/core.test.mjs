import test from 'node:test';
import assert from 'node:assert/strict';
import { capacity, embed, extract } from '@watermark/core/v2';
import { addLL, readLL } from '../dist/haar.js';
import { Svd4 } from '../dist/svd.js';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test('LL and singular values agree with PyWavelets dwt2(haar) and numpy.linalg.svd', () => {
  const pixels = Uint8ClampedArray.from({ length: 256 }, (_, i) => ((i >> 2) ** 2 * 17 + 61) % 256);
  const ll = new Float64Array(16);
  readLL(pixels, 1, 32, ll);
  assert.deepEqual([...ll], [211,319,315,199,243,223,219,103,275,127,251,263,307,287,283,295]);
  const s = new Svd4().factor(ll);
  [992.9856168026402, 158.84647623649042, 80.70643793285184, 48.433796945112526]
    .forEach((expected, i) => close(s[i], expected));
  const before = pixels.slice();
  addLL(pixels, 1, 32, new Float64Array(16).fill(-4));
  pixels.forEach((v, i) => assert.equal(v, i % 4 === 1 ? Math.max(0, before[i] - 2) : before[i]));
});

test('SVD reconstructs zero, rank-deficient, repeated and random matrices with orthogonal bases', () => {
  const svd = new Svd4();
  let seed = 42;
  for (let n = 0; n < 400; n++) {
    const a = Float64Array.from({ length: 16 }, (_, i) => {
      if (n < 2) return n * 510;
      if (n === 2) return i % 5 === 0 ? 100 : 0;
      if (n === 3) return i === 7 ? 510 : 0;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return n % 2 ? seed % 3 : (seed % 1021) / 2;
    });
    const s = svd.factor(a).slice();
    const { u, v } = svd;
    for (let i = 0; i < 4; i++) {
      assert.ok(s[i] >= 0 && (i === 0 || s[i] <= s[i - 1]));
      for (let j = 0; j < 4; j++) {
        let value = 0, left = 0, right = 0;
        for (let k = 0; k < 4; k++) {
          value += u[4 * i + k] * s[k] * v[4 * j + k];
          left += u[4 * k + i] * u[4 * k + j];
          right += v[4 * k + i] * v[4 * k + j];
        }
        close(value, a[4 * i + j]);
        close(left, +(i === j));
        close(right, +(i === j));
      }
    }
    assert.deepEqual(svd.factor(a, false), s);
  }
});

test('flat colors recover a short payload, including black and white', () => {
  const bits = Uint8Array.of(0, 1, 1, 0, 1, 0, 0, 1);
  for (let c = 0; c < 256; c += 17) {
    const input = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4).fill(c) };
    assert.deepEqual(extract(embed(input, bits)).bits, bits);
  }
});

test('non-square and odd size, uneven repeats, immutable input and unchanged edges/B/alpha', () => {
  const width = 263, height = 199;
  const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * 17 + (i >> 4)) % 256);
  const copy = data.slice();
  const bits = Uint8Array.of(1, 1, 0, 0, 1, 0, 1, 1);
  const output = embed({ width, height, data }, bits);
  assert.deepEqual(data, copy);
  assert.equal(capacity(width, height), Math.floor(Math.floor(width / 8) * Math.floor(height / 8) / 8));
  data.forEach((v, i) => {
    if (i % 4 >= 2 || (i >> 2) % width >= 256 || i >= 192 * width * 4) assert.equal(output.data[i], v);
  });
  const result = extract(output);
  assert.deepEqual(result.bits, bits);
  assert.ok(result.scores.every(x => Math.abs(x) <= 1));
});

test('reject malformed images, non-binary payloads, excess length and undersized frames', () => {
  const image = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) };
  assert.throws(() => embed(image, Uint8Array.of(2)), TypeError);
  assert.throws(() => embed(image, new Uint8Array(capacity(256, 256) + 1)), RangeError);
  assert.throws(() => extract({ ...image, width: 257 }), TypeError);
  assert.throws(() => extract({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) }), RangeError);
  assert.throws(() => capacity(1.5, 2), RangeError);
  assert.equal(capacity(7, 16), 0);
  assert.equal(capacity(512, 512), 512);
});
