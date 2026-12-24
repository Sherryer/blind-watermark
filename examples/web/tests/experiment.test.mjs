import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjust, decode, encode, errors, quality } from '../src/experiment.js';

test('UTF-8 payload uses byte length and MSB-first ordering', () => {
  assert.equal(encode('A').join(''), '01000001');
  assert.equal(encode('水印').length, 48);
  assert.equal(decode(encode('水印💧\nA')), '水印💧\nA');
  assert.equal(decode(Uint8Array.of(1, 0)), '10');
});

test('BER counts bit errors and rejects length mismatch', () => {
  assert.equal(errors(encode('A'), encode('B')), 2);
  assert.throws(() => errors(encode('A'), encode('BC')));
});

test('quality counts changed RGB pixels once and ignores alpha', () => {
  const input = new Uint8ClampedArray(8);
  const output = Uint8ClampedArray.of(255, 255, 255, 0, 0, 0, 0, 255);
  const { coverage, psnr } = quality(input, output);
  assert.equal(coverage, 50);
  assert.ok(Math.abs(psnr - 3.0103) < 0.0001);
});

test('brightness clamps, noise is reproducible, and both preserve alpha', () => {
  const pixels = Uint8ClampedArray.of(210, 100, 20, 55);
  adjust(pixels, 'light', 150);
  assert.deepEqual([...pixels], [255, 150, 30, 55]);
  const copy = pixels.slice();
  adjust(pixels, 'noise', 20);
  adjust(copy, 'noise', 20);
  assert.deepEqual(copy, pixels);
  assert.equal(pixels[3], 55);
});
