import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as js from '@watermark/core/v2';
import { instantiate } from '../dist/v2.js';

// The 2.0 crop experiment stays reproducible but is not a 3.0 fallback.
const module = await WebAssembly.compile(await readFile(new URL('../dist/v2.wasm', import.meta.url)));
const raw = await instantiate(module);
const frame = fn => (...args) => {
  try { return fn(...args); } finally { raw.__collect(); }
};
const wasm = js.bindKernel({
  embedPixels: frame(raw.embedPixels), readHeader: frame(raw.readHeader), readPayload: frame(raw.readPayload),
});

function image(width, height) {
  let seed = 42;
  const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return i % 4 === 3 ? 255 : seed >>> 24;
  });
  return { width, height, data };
}

function crop(input, left, top, right, bottom) {
  const width = input.width - left - right, height = input.height - top - bottom;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const offset = ((row + top) * input.width + left) * 4;
    data.set(input.data.subarray(offset, offset + width * 4), row * width * 4);
  }
  return { width, height, data };
}

test('unknown trims on any combination of edges preserve original tile numbering', () => {
  const bits = js.bytesToBits(new TextEncoder().encode('Sherry Watermark'));
  const marked = js.embed(image(512, 512), bits);
  for (const cuts of [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1],
    [3, 5, 2, 6], [7, 7, 7, 7], [13, 9, 21, 11], [32, 32, 32, 32]]) {
    const input = crop(marked, ...cuts);
    const copy = input.data.slice();
    for (const api of [js, wasm]) {
      const result = api.extract(input);
      assert.deepEqual(result.bits, bits, cuts.join(','));
      assert.equal(result.scores.length, bits.length);
      assert.ok(result.scores.every(s => Math.abs(s) <= 1));
    }
    assert.deepEqual(input.data, copy);
  }
});

test('a surviving length header is insufficient when removing a column changes the payload stride', () => {
  const bits = Uint8Array.of(0, 0, 1, 0, 0, 0, 0, 0);
  const marked = wasm.embed(image(520, 512), bits);
  assert.deepEqual(js.extract(crop(marked, 0, 0, 1, 0)).bits, bits);
});

test('odd sizes, byte offsets, non-byte payloads and crops below normal capacity', () => {
  const bits = Uint8Array.from({ length: 53 }, (_, i) => +(i % 7 < 3));
  const input = crop(wasm.embed(image(263, 199), bits), 23, 15, 24, 25);
  assert.equal(js.capacity(input.width, input.height), 0);
  const buffer = new Uint8Array(input.data.length + 5).subarray(5);
  buffer.set(input.data);
  for (const api of [js, wasm]) assert.deepEqual(api.extract({ ...input, data: buffer }).bits, bits);
});

test('reject conflicting alignments and images without a readable header', () => {
  const source = image(512, 512);
  const bits = js.bytesToBits(new TextEncoder().encode('12345678'));
  const ambiguous = crop(js.embed(source, bits), 13, 9, 21, 11);
  for (const api of [js, wasm]) {
    assert.throws(() => api.extract(ambiguous), /Ambiguous crop alignment/);
    assert.throws(() => api.extract(crop(source, 3, 5, 2, 6)), /Invalid length header/);
    assert.throws(() => api.extract({ ...source, data: new Uint8Array(source.data.length).fill(129) }),
      /Invalid length header/);
  }
});

test('2.0 ambiguity: losing a whole row can exactly mimic another uncropped message', () => {
  const source = { width: 512, height: 512, data: new Uint8ClampedArray(512 * 512 * 4).fill(128) };
  const mark = (input, text) => js.embed(input, js.bytesToBits(new TextEncoder().encode(text)));
  // Removing 64 payload tiles advances the cyclic shift by 16 bits. Even
  // the length header matches, so no blind reader can distinguish the two.
  const cropped = crop(mark(source, '12345678'), 0, 8, 0, 0);
  const uncropped = mark(crop(source, 0, 8, 0, 0), '34567812');
  assert.deepEqual(cropped, uncropped);
});
