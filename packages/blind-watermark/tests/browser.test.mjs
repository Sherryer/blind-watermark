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
  await assert.rejects(embed(frame(), 'Hi', { password: 'bad' }), /password/);
  await assert.rejects(extract(frame(), { password: '' }), /password/);
});

test('passwords preserve both capacities across browser JS, Node WASM and cropping', async () => {
  const password = 'aB12';
  const text = '盲水印测试A'; // 16 UTF-8 bytes
  const options = { password, engine: 'js', fastPng: true };
  const small = await embed(frame(128, 128), text, options);
  assert.deepEqual(await readNode(Buffer.from(await small.arrayBuffer()), { password }), Buffer.from(text));
  await assert.rejects(embed(frame(128, 128), text + 'B', options), RangeError);

  const image = await embed(frame(), text, options);
  const crop = await sharp(Buffer.from(await image.arrayBuffer()))
    .extract({ left: 33, top: 51, width: 135, height: 135 }).png().toBuffer();
  assert.deepEqual(await readNode(crop, { password }), Buffer.from(text));
  assert.notDeepEqual(await readNode(crop, { password: 'ab12' }), Buffer.from(text));

  const binary = Buffer.alloc(64, 0xff);
  const marked = await writeNode(Buffer.from(await image.arrayBuffer()), binary, { password: '00001234' });
  assert.deepEqual(binary, Buffer.alloc(64, 0xff));
  const data = await sharp(marked).ensureAlpha().raw().toBuffer();
  const raw = { width: 256, height: 256, data };
  const masked = await extract(raw, { engine: 'js' });
  assert.equal(masked.length, 64);
  assert.notDeepEqual(masked.subarray(0, 32), masked.subarray(32));
  const recovered = await extract(raw, { engine: 'js', password: '00001234' });
  assert.deepEqual(Buffer.from(recovered), binary);
});
