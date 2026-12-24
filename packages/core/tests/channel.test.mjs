import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFrame, decodeFrame, MARKERS } from '../dist/experimental/channel.js';
import { embedPeriodic, extractPeriodic } from '../dist/experimental/periodic.js';

function message(length) {
  let state = 17;
  return Uint8Array.from({ length }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 31;
  });
}

test('soft decisions correct errors in the protected length and payload for both periods', () => {
  for (const n of [1, 7, 64, 127, 128, 129, 511, 512]) {
    const bits = message(n);
    const frame = encodeFrame(bits, n <= 128 ? 256 : 1024);
    const votes = Float64Array.from(frame, bit => 2 * bit - 1);
    assert.deepEqual(decodeFrame(votes)?.bits, bits);
    // The first altered symbol is in the length, before the first payload bit.
    for (let i = MARKERS + 4; i < votes.length; i += 27) votes[i] *= -1;
    assert.deepEqual(decodeFrame(votes)?.bits, bits);
    // A run of unreliable, opposite decisions should not dominate the path.
    for (let i = 88; i < 93; i++) votes[i] = (1 - 2 * frame[i]) * 0.01;
    assert.deepEqual(decodeFrame(votes)?.bits, bits);
  }
});

test('a plausible path alone is insufficient when the packet check fails', () => {
  for (const length of [128, 512]) {
    const slots = length === 128 ? 256 : 1024;
    const frame = encodeFrame(message(length), slots);
    const votes = Float64Array.from(frame, bit => 2 * bit - 1);
    for (let i = 60; i < 110; i++) votes[i] *= -1;
    assert.equal(decodeFrame(votes), undefined);
  }
});

test('coded period supports a displaced crop without passing the length or reference pixels', () => {
  const image = { width: 399, height: 387, data: new Uint8ClampedArray(399 * 387 * 4).fill(128) };
  for (const length of [128, 129, 512]) {
    const bits = message(length);
    const marked = embedPeriodic(image, bits, 'fec');
    const width = length <= 128 ? 135 : 263;
    const data = new Uint8Array(width * width * 4);
    for (let y = 0; y < width; y++) {
      const start = ((y + 83) * image.width + 65) * 4;
      data.set(marked.data.subarray(start, start + width * 4), y * width * 4);
    }
    assert.deepEqual(extractPeriodic({ width, height: width, data }, 'fec'), bits);
  }
  assert.throws(() => embedPeriodic(image, message(513), 'fec'), RangeError);
  assert.throws(() => extractPeriodic(image, 'fec'), RangeError);
  const ordinary = embedPeriodic(image, message(992));
  assert.deepEqual(extractPeriodic(ordinary), message(992));
  assert.throws(() => extractPeriodic(ordinary, 'fec'), RangeError);
});
