import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as js from '@watermark/core';
import { createWasmEngine } from '@watermark/core/wasm';

const wasm = await createWasmEngine(await readFile(new URL(import.meta.resolve('@watermark/core/kernel.wasm'))));
const width = 263, height = 199;
const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * 17 + (i >> 4)) % 256);
const frame = { width, height, data };

test('stripes preserve header positions, replica offsets, tail and odd edges', () => {
  const count = js.capacity(width, height);
  for (const length of [1, 13, Math.floor(count * 0.6), count]) {
    const bits = Uint8Array.from({ length }, (_, i) => +(i % 7 < 4));
    const expected = js.embed(frame, bits);
    const joined = new Uint8ClampedArray(data.length);
    for (const [top, end] of [[0, 40], [40, 96], [96, 160], [160, height]]) {
      const part = { width, height: end - top, data: data.subarray(top * width * 4, end * width * 4) };
      joined.set(wasm.embedStripe(part, bits, top, height).data, top * width * 4);
    }
    assert.deepEqual(joined, expected.data);
    assert.deepEqual(wasm.extract(expected).bits, bits);
    assert.deepEqual(js.extract(expected).bits, bits);
  }
});

test('invalid size or stripe boundaries never reach the unchecked kernel', () => {
  for (const api of [js, wasm]) {
    assert.throws(() => api.embedStripe(frame, Uint8Array.of(1), 1, 200), RangeError);
    assert.throws(() => api.embedStripe(frame, Uint8Array.of(1), 0, 208), RangeError);
    assert.throws(() => api.extract({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) }), RangeError);
  }
});
