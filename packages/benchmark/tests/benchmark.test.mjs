import assert from 'node:assert/strict';
import test from 'node:test';
import { embed, extract } from '@watermark/core';
import { asImage, attacks, fixtures, payload, png, rgba, side } from '../cases.mjs';
import { compare, quality } from '../metrics.mjs';

test('length mismatch cannot pass, even when the entire prefix matches', () => {
  assert.equal(compare([1, 0], [1, 0, 0]).ok, false);
  assert.equal(compare([1, 0], [1, 1]).ber, 0.5);
  assert.equal(compare([1, 0], [1, 0]).ok, true);
});

test('RGB quality excludes alpha and keeps alpha changes visible', () => {
  const a = new Uint8Array(8 * 8 * 4), b = a.slice();
  b[3] = 255;
  assert.deepEqual(quality(a, b, 8), { psnr: Infinity, ssim: 1, peak: 0, alphaChanges: 1 });
  b.fill(255);
  assert.equal(quality(a, b, 8).psnr, 0);
  assert.ok(quality(a, b, 8).ssim < 0.001);
});

test('known seeded payload, independent PNG and JPEG variants', async () => {
  assert.equal(payload(8, 42, 'random').join(''), '00100000');
  const data = Buffer.alloc(side * side * 4, 128);
  const samples = await attacks(data, true);
  assert.deepEqual(samples.get('png'), data);
  assert.equal(samples.get('jpeg70').length, data.length);
  assert.equal(samples.get('cover25')[(256 * side + 256) * 4], 255);
  assert.equal(samples.get('dark')[0], 115);
  assert.equal(samples.get('dark')[3], 128);
});

test('clipped screenshots and transparency survive a real PNG round trip', async () => {
  const inputs = await fixtures(true);
  const bits = payload(512, 42, 'random');
  for (const name of ['screenshot-light', 'screenshot-contrast', 'alpha']) {
    const data = inputs.get(name);
    const output = await rgba(await png(embed(asImage(data), bits).data));
    assert.equal(quality(data, output, side).alphaChanges, 0);
    assert.deepEqual(extract(asImage(output)).bits, bits, name);
  }
});

test('replicas spread across columns even when bit count is a multiple of tiles per row', async () => {
  const data = (await fixtures(false)).get('gradient');
  const bits = payload(128, 99, 'random');
  const samples = await attacks(embed(asImage(data), bits).data, false);
  for (const condition of ['cover25', 'mosaic25']) {
    const recovered = extract(asImage(samples.get(condition)));
    assert.deepEqual(recovered.bits, bits, condition);
  }
});
