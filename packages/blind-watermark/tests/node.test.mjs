import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { capacity, embed, extract } from '../dist/node.js';

test('PNG Buffer round trip across engines preserves dimensions and alpha', async () => {
  const input = await sharp({ create: {
    width: 256, height: 256, channels: 4, background: { r: 190, g: 64, b: 31, alpha: 0.5 },
  } }).png().toBuffer();
  for (const engine of ['js', 'wasm']) {
    const png = await embed(input, 'Sherry', { engine });
    assert.ok(Buffer.isBuffer(png));
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height, info.channels], [256, 256, 4]);
    assert.ok(data.every((n, i) => i % 4 !== 3 || n === 128));
    const result = await extract(png, { engine: engine === 'js' ? 'wasm' : 'js' });
    assert.equal(result.toString('utf8'), 'Sherry');
  }
});

test('grayscale JPEG is normalized to RGBA and invalid engines fail explicitly', async () => {
  const jpeg = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#888' } })
    .toColourspace('b-w').jpeg().toBuffer();
  assert.equal((await extract(await embed(jpeg, 'Hi'))).toString('utf8'), 'Hi');
  await assert.rejects(embed(jpeg, 'Hi', { engine: 'other' }), RangeError);
});

test('fast PNG and compressed PNG return identical raw pixels', async () => {
  const input = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#773' } }).png().toBuffer();
  const payload = Buffer.from('watermark-bytes');
  const png = await embed(input, payload);
  const fast = await embed(input, payload, { engine: 'wasm', fastPng: true });
  assert.deepEqual(await sharp(fast).raw().toBuffer(), await sharp(png).raw().toBuffer());
  assert.deepEqual(await extract(fast), payload);
});

test('oversized payload and undersized images fail with a clear error', async () => {
  const small = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#111' } }).png().toBuffer();
  const image = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#111' } }).png().toBuffer();
  await assert.rejects(embed(small, 'Hi'), RangeError);
  await assert.rejects(embed(image, 'x'.repeat(32)), RangeError);
  assert.equal(capacity(256, 256), 128);
});
