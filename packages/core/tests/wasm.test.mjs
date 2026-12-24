import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as js from '@watermark/core';
import { createWasmEngine } from '@watermark/core/wasm';

const wasm = await createWasmEngine(await readFile(new URL(import.meta.resolve('@watermark/core/kernel.wasm'))));

test('WASM and JS agree on complete, partial, clipped and flat frames across repeated calls', () => {
  let seed = 21;
  for (const [width, height, length] of [[256, 256, 16], [320, 240, 32], [263, 199, 17], [512, 512, 128]]) {
    const data = new Uint8Array(width * height * 4 + 9).subarray(9);
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = i < width * 32 ? (i % (width * 4) < 32 ? 0 : 255) : seed >>> 24;
    }
    const input = { width, height, data };
    const bits = Uint8Array.from({ length }, (_, i) => i % 2);
    const expected = js.embed(input, bits);
    const marked = wasm.embed(input, bits);
    assert.deepEqual(marked, expected);
    const a = wasm.extract(expected);
    const b = js.extract(marked);
    assert.deepEqual(a.bits, b.bits);
    assert.deepEqual(a.bits, bits);
    assert.ok(a.scores.every((s, i) => Math.abs(s - b.scores[i]) < 1e-10));
  }
});

test('WASM rejects invalid dimensions, payloads and undersized frames before entering the kernel', () => {
  const image = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) };
  assert.throws(() => wasm.embed(image, Uint8Array.of(2)), TypeError);
  assert.throws(() => wasm.extract({ ...image, width: 257 }), TypeError);
  assert.throws(() => wasm.extract({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) }), RangeError);
});
