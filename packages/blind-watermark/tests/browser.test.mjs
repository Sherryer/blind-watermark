import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capacity, embed, extract } from '../dist/browser.js';

function frame(width = 256, height = 256) {
  return {
    width, height,
    data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => (i * 13 + 40) % 256),
  };
}

test('browser RGBA embed returns PNG and extract recovers the payload', async () => {
  const image = frame();
  const png = await embed(image, 'Sherry!!', { engine: 'js', fastPng: true });
  assert.equal(png.type, 'image/png');
  assert.ok(png.size > 0);
  const core = await import('@watermark/core');
  const bits = Uint8Array.from({ length: 64 }, (_, i) => ('Sherry!!'.charCodeAt(i >> 3) >> (7 - i % 8)) & 1);
  const marked = core.embed(image, bits);
  const payload = await extract(marked, { engine: 'js' });
  assert.equal(new TextDecoder().decode(payload), 'Sherry!!');
  assert.equal(capacity(256, 256), 128);
});

test('browser rejects empty payload and unknown engines', async () => {
  await assert.rejects(embed(frame(), '', { engine: 'js' }), RangeError);
  await assert.rejects(embed(frame(), 'Hi', { engine: 'other' }), RangeError);
});
