import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { capacity, embed, extract } from '../dist/node.js';

test('3.1 mask uses the entire password and keeps the 3.0 byte format', async () => {
  const input = await sharp({ create: { width: 128, height: 128, channels: 3, background: '#777' } })
    .png().toBuffer();
  const marked = await embed(input, 'ABCD', { password: '123456' });
  const mask = createHash('sha512').update('blind-watermark:mask:v1:123456').digest();
  const masked = Buffer.from(Buffer.from('ABCD').map((byte, i) => byte ^ mask[i]));
  assert.deepEqual(await extract(marked), masked);
  assert.deepEqual(await embed(input, masked), marked);
  assert.deepEqual(await extract(marked, { password: '123456', engine: 'js' }), Buffer.from('ABCD'));
  for (const password of ['1234', '123499']) {
    const bytes = await extract(marked, { password });
    assert.equal(bytes.length, 4);
    assert.notDeepEqual(bytes, Buffer.from('ABCD'));
  }
});

test('invalid passwords reject before image processing instead of disabling obfuscation', async () => {
  for (const password of ['', 'abc', '123456789', 'a b2', 'ab12!', '密码密码', 'abcd\n', null, 1234]) {
    await assert.rejects(embed(Buffer.alloc(0), 'ABCD', { password }), /password/);
    await assert.rejects(extract(Buffer.alloc(0), { password }), /password/);
  }
});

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

test('extract accepts a cropped PNG with no reference image, dimensions or trim options', async () => {
  const input = await sharp({ create: { width: 512, height: 512, channels: 3, background: '#773' } })
    .png().toBuffer();
  const text = 'Sherry Watermark';
  const marked = await embed(input, text, { engine: 'js' });
  const crop = await sharp(marked).extract({ left: 137, top: 153, width: 135, height: 135 }).png().toBuffer();
  assert.deepEqual(await extract(crop), Buffer.from(text));
  assert.deepEqual(await extract(crop, { engine: 'js' }), Buffer.from(text));
});

test('oversized payload and undersized images fail with a clear error', async () => {
  const small = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#111' } }).png().toBuffer();
  const image = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#111' } }).png().toBuffer();
  await assert.rejects(embed(small, 'Hi'), RangeError);
  await assert.rejects(embed(image, 'x'.repeat(65)), RangeError);
  await assert.rejects(embed(image, 'x'.repeat(65), { password: 'Ab12' }), /512 bits/);
  assert.equal(capacity(127, 512), 0);
  assert.equal(capacity(128, 128), 128);
  assert.equal(capacity(1024, 255), 128);
  assert.equal(capacity(256, 256), 512);
  assert.equal(capacity(3840, 2160), 512);
  const full = '水'.repeat(21) + 'A';
  assert.deepEqual(await extract(await embed(image, full)), Buffer.from(full));
  await assert.rejects(embed(image, `${full}A`), RangeError);
});

test('automatic 3.0 recovery after rotation, non-uniform resize and crop across engines', async () => {
  const input = await sharp({ create: { width: 640, height: 512, channels: 3, background: '#888' } }).png().toBuffer();
  const bytes = Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 97) & 255));
  const marked = await embed(input, bytes);
  const stretched = await sharp(marked).resize(960, 448, { fit: 'fill' }).png().toBuffer();
  const crop = await sharp(stretched).rotate(24.7)
    .extract({ left: 282, top: 198, width: 480, height: 400 }).png().toBuffer();
  assert.deepEqual(await extract(crop, { engine: 'js' }), bytes);
  assert.deepEqual(await extract(crop), bytes);
  await assert.rejects(extract(input), RangeError);
  const gray = await sharp(marked).greyscale().png().toBuffer();
  await assert.rejects(extract(gray), RangeError);
});
