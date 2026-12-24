import test from 'node:test';
import assert from 'node:assert/strict';
import { bytesToBits, bitsToBytes } from '@watermark/core';
import { chromaVote, difference, writeChroma } from '../dist/experimental/chroma.js';
import { embedPeriodic, extractPeriodic } from '../dist/experimental/periodic.js';

test('chroma shifts preserve B and alpha, including at the limits of red and green', () => {
  for (const red of [0, 1, 127, 254, 255]) {
    for (const green of [0, 1, 127, 254, 255]) {
      for (const bit of [0, 1]) {
        const data = new Uint8ClampedArray(8 * 8 * 4);
        for (let i = 0; i < 64; i++) data.set([red, green, 90, i], i * 4);
        writeChroma(data, 0, 32, bit);
        assert.equal(+(chromaVote(difference(data, 0, 32)) > 0), bit);
        for (let i = 0; i < 64; i++) {
          assert.equal(data[i * 4 + 2], 90);
          assert.equal(data[i * 4 + 3], i);
        }
      }
    }
  }
});

test('UTF-8 length at both FEC limits, including spaces, mixed text and non-BMP characters', () => {
  for (const [size, text] of [
    [128, 'Sherry Watermark'], [128, '盲水印测试A'], [128, '🌊'.repeat(4)],
    [256, '水'.repeat(21) + 'A'], [256, 'A'.repeat(64)],
  ]) {
    const image = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4).fill(128) };
    const bits = bytesToBits(Buffer.from(text));
    assert.equal(bits.length, size === 128 ? 128 : 512);
    const marked = embedPeriodic(image, bits, 'fec', 'chroma');
    assert.ok(image.data.every(v => v === 128));
    const recovered = extractPeriodic(marked, 'fec', 'chroma');
    assert.equal(Buffer.from(bitsToBytes(recovered)).toString('utf8'), text);
    assert.throws(() => embedPeriodic(image, bytesToBits(Buffer.from(text + 'B')), 'fec', 'chroma'), RangeError);
  }
});

test('a grayscale conversion removes the colour difference rather than returning a partial payload', () => {
  const image = { width: 256, height: 256, data: new Uint8ClampedArray(256 * 256 * 4).fill(128) };
  const marked = embedPeriodic(image, bytesToBits(Buffer.from('test')), 'fec', 'chroma');
  for (let p = 0; p < marked.data.length; p += 4) {
    const gray = Math.round((marked.data[p] + marked.data[p + 1] + marked.data[p + 2]) / 3);
    marked.data[p] = marked.data[p + 1] = marked.data[p + 2] = gray;
  }
  assert.throws(() => extractPeriodic(marked, 'fec', 'chroma'), /No complete periodic message/);
});
