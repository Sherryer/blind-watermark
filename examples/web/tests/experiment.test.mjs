import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjust, attackLabel, attackSteps, comparisonView, decode, effects, encode, errors, geometry, previewBounds, quality, warpDistort } from '../src/experiment.js';

test('preview uses the same scale and the actual output dimensions, not a second resize', () => {
  const before = { width: 1014, height: 566 };
  const crop = geometry(before.width, before.height, 'crop', 60);
  assert.deepEqual(crop, { width: 608, height: 340 });
  assert.deepEqual(previewBounds(before, crop), before);
  assert.deepEqual(previewBounds(before, { width: 1521, height: 566 }), { width: 1521, height: 566 });
  assert.deepEqual(previewBounds(before, { width: 566, height: 1014 }), { width: 1014, height: 1014 });
});

test('geometric effects open side-by-side, pixel effects open the slider', () => {
  for (const [type, { initial }] of Object.entries(effects)) {
    assert.equal(comparisonView(type), geometry(640, 480, type, initial) ? 'pair' : 'wipe', type);
  }
});

test('geometry controls keep the full rotated frame and distinguish stretching from scaling', () => {
  assert.deepEqual(geometry(640, 480, 'rotate', 90), { width: 480, height: 640, angle: Math.PI / 2 });
  assert.deepEqual(geometry(640, 480, 'stretch', 200), { width: 1280, height: 480 });
  assert.deepEqual(geometry(640, 480, 'scale', 75), { width: 480, height: 360 });
  assert.deepEqual(geometry(511, 513, 'crop', 60), { width: 307, height: 308 });
  assert.equal(geometry(640, 480, 'jpeg', 90), undefined);
  assert.deepEqual(geometry(640, 480, 'distort', 16), { width: 640, height: 480 });
  assert.equal(comparisonView({ type: 'combo', id: 'rotateCrop' }), 'pair');
  assert.equal(attackLabel({ type: 'combo', id: 'cropMosaic' }), '裁剪后马赛克');
  assert.deepEqual(attackSteps({ type: 'combo', id: 'scaleRotate' }), [
    { type: 'scale', value: 72 }, { type: 'rotate', value: 12 },
  ]);
});

test('distort keeps dimensions and paints uncovered corners', () => {
  const width = 8, height = 6;
  const data = new Uint8ClampedArray(width * height * 4).fill(180);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const warped = warpDistort(data, width, height, 28);
  assert.equal(warped.length, data.length);
  assert.equal(warped[3], 255);
  assert.notDeepEqual([...warped.slice(0, 3)], [180, 180, 180]);
});

test('UTF-8 payload uses byte length and MSB-first ordering', () => {
  assert.equal(encode('A').join(''), '01000001');
  assert.equal(encode('水印').length, 48);
  assert.equal(decode(encode('水印💧\nA')), '水印💧\nA');
  assert.equal(decode(Uint8Array.of(1, 0)), '10');
});

test('masked or binary bytes remain legible without assuming a wrong password', () => {
  assert.equal(decode(Uint8Array.of(1, 1, 1, 1, 1, 1, 1, 1)), '十六进制：ff');
  assert.equal(decode(encode('A\0B')), '十六进制：41 00 42');
  assert.equal(decode(encode(' ')), '十六进制：20');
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
