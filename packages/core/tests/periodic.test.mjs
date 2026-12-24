import test from 'node:test';
import assert from 'node:assert/strict';
import { bytesToBits, embed } from '@watermark/core/v2';
import { embedPeriodic, extractPeriodic } from '../dist/experimental/periodic.js';

function flat(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(128) };
}

function cut(image, left, top, width, height) {
  const out = flat(width, height);
  for (let y = 0; y < height; y++) {
    const from = ((top + y) * image.width + left) * 4;
    out.data.set(image.data.subarray(from, from + width * 4), y * width * 4);
  }
  return out;
}

test('the two messages that collide in 2.0 stay distinct after losing a row', () => {
  const a = bytesToBits(Buffer.from('12345678')), b = bytesToBits(Buffer.from('34567812'));
  const cropped = cut(embedPeriodic(flat(512, 512), a), 0, 8, 512, 504);
  const uncropped = embedPeriodic(flat(512, 504), b);
  assert.notDeepEqual(cropped.data, uncropped.data);
  assert.deepEqual(extractPeriodic(cropped), a);
  assert.deepEqual(extractPeriodic(uncropped), b);
});

test('an unaligned window crossing period boundaries suffices without the original dimensions', () => {
  const image = flat(531, 489);
  const before = image.data.slice();
  for (const length of [1, 64, 128, 224, 225, 512, 992]) {
    const bits = Uint8Array.from({ length }, (_, i) => +(i % 7 < 3));
    const marked = embedPeriodic(image, bits);
    const size = length <= 224 ? 135 : 263;
    // Starting one pixel into a tile leaves seven unusable pixels.
    const input = cut(marked, 137, 153, size, size);
    const copy = input.data.slice();
    assert.deepEqual(extractPeriodic(input), bits);
    assert.deepEqual(input.data, copy);
  }
  assert.deepEqual(image.data, before);
});

test('a single altered payload cell fails the packet check even with intact sync and length', () => {
  const bits = new Uint8Array(224);
  const marked = embedPeriodic(flat(128, 128), bits);
  // Reverse one payload cell at a time. At full capacity every cell
  // belongs to exactly one field and no bit has a spare copy.
  for (const index of [0, 73, 223]) {
    const other = embedPeriodic(flat(128, 128), bits.with(index, 1));
    let altered = 0;
    for (let y = 0; y < 128; y += 8) {
      for (let x = 0; x < 128; x += 8) {
        const offset = (y * 128 + x) * 4;
        if (marked.data[offset] === other.data[offset]) continue;
        const input = structuredClone(marked);
        for (let row = 0; row < 8; row++) {
          const start = offset + row * 128 * 4;
          input.data.set(other.data.subarray(start, start + 32), start);
        }
        assert.throws(() => extractPeriodic(input), RangeError);
        altered++;
      }
    }
    assert.ok(altered > 1); // one payload cell plus changed check cells
  }
});

test('reject a missing column, unmarked image, 2.0 message and unsupported sizes', () => {
  const image = flat(256, 256);
  const bits = new Uint8Array(128);
  const marked = embedPeriodic(image, bits);
  assert.throws(() => extractPeriodic(cut(marked, 1, 0, 127, 128)), RangeError);
  assert.throws(() => extractPeriodic(image), RangeError);
  assert.throws(() => extractPeriodic(embed(image, bits)), RangeError);
  assert.throws(() => embedPeriodic(flat(255, 256), new Uint8Array(225)), RangeError);
  for (const invalid of [new Uint8Array(), new Uint8Array(993), Uint8Array.of(2)]) {
    assert.throws(() => embedPeriodic(image, invalid), RangeError);
  }
});
