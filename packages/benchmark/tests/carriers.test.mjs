import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { embed } from '@watermark/core';
import { carriers } from '../carriers.mjs';
import { asImage, payload, side } from '../cases.mjs';
import { quality } from '../metrics.mjs';

const bits = payload(512, 42, 'random');
const source = asImage(Uint8Array.from({ length: 4 * side ** 2 }, (_, i) => {
  const x = (i >> 2) % side, y = Math.floor(i / (4 * side));
  return [x >> 1, y >> 1, (x + y) >> 2, x >> 1][i % 4];
}));

test('black rotation padding is not a field of positive luminance votes', async () => {
  const frame = asImage(new Uint8Array(side * side * 4).fill(128));
  for (let i = 3; i < frame.data.length; i += 4) frame.data[i] = 255;
  const message = payload(512, 63, 'random');
  const marked = carriers.luma.embed(frame, message);
  const { data, info } = await sharp(marked.data, { raw: { width: side, height: side, channels: 4 } })
    .rotate(17.3).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual(carriers.luma.read({ width: info.width, height: info.height, data }), message);
});

for (const [name, api] of Object.entries(carriers)) {
  test(`${name}: blind full and unaligned crop recovery without changing source or alpha`, () => {
    const before = source.data.slice();
    const marked = api.embed(source, bits);
    assert.deepEqual(source.data, before);
    assert.equal(quality(before, marked.data, side).alphaChanges, 0);
    if (name === 'v31') assert.deepEqual(marked, embed(source, bits));
    assert.deepEqual(api.read(marked), bits);
    const width = 384, height = 384, data = new Uint8Array(4 * width * height);
    for (let y = 0; y < height; y++) {
      const start = ((y + 79) * side + 51) * 4;
      data.set(marked.data.subarray(start, start + 4 * width), y * width * 4);
    }
    assert.deepEqual(api.read({ data, width, height }), bits);
  });

  test(`${name}: rejects unmarked grey, preserves messages at the gamut limits`, () => {
    const frame = asImage(new Uint8Array(4 * side ** 2).fill(128));
    assert.throws(() => api.read(frame), RangeError);
    for (const value of [0, 255]) {
      frame.data.fill(value);
      assert.deepEqual(api.read(api.embed(frame, bits)), bits);
    }
  });
}
