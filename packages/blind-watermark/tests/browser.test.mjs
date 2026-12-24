import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capacity, embed, extract } from '../dist/browser.js';
import { embed as writeNode, extract as readNode } from '../dist/node.js';
import sharp from 'sharp';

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
  const encoded = Buffer.from(await png.arrayBuffer());
  assert.deepEqual(await readNode(encoded), Buffer.from('Sherry!!'));
  const marked = await writeNode(encoded, 'Sherry!!');
  const data = await sharp(marked).ensureAlpha().raw().toBuffer();
  const payload = await extract({ ...image, data }, { engine: 'js' });
  assert.equal(new TextDecoder().decode(payload), 'Sherry!!');
  assert.equal(capacity(256, 256), 512);
  await assert.rejects(embed(frame(128, 128), '水'.repeat(6), { engine: 'js', fastPng: true }), RangeError);
});

test('browser rejects empty payload and unknown engines', async () => {
  await assert.rejects(embed(frame(), '', { engine: 'js' }), RangeError);
  await assert.rejects(embed(frame(), 'Hi', { engine: 'other' }), RangeError);
});
