import test from 'node:test';
import assert from 'node:assert/strict';
import {
  columns, headerBits, headerMap, payloadBefore, payloadCapacity, reservedCount, tiles,
} from '../dist/layout.js';
import { bitsToBytes, bytesToBits, decodeHeader, encodeHeader } from '../dist/message.js';

test('length header places 32 replicas of every bit using only the image size', () => {
  for (const [width, height] of [[256, 256], [512, 512], [3360, 2200], [263, 199], [240, 180]]) {
    const blocks = tiles(width, height);
    const header = headerBits(blocks);
    const map = headerMap(width, blocks);
    const counts = Array(header).fill(0);
    let reserved = 0;
    for (const mark of map) {
      if (mark < 0) continue;
      reserved++;
      counts[mark]++;
    }
    assert.equal(reserved, reservedCount(blocks));
    assert.deepEqual(counts, Array(header).fill(32));
    assert.equal(payloadBefore(map, blocks), blocks - reserved);
  }
});

test('capacity is one eighth of the tiles when the header fits', () => {
  assert.equal(payloadCapacity(tiles(512, 512)), 512);
  assert.equal(payloadCapacity(tiles(3360, 2200)), Math.floor(tiles(3360, 2200) / 8));
  assert.equal(payloadCapacity(tiles(64, 64)), 0);
  assert.equal(headerBits(tiles(512, 512)), 18);
  assert.equal(columns(263), 32);
});

test('header round trip rejects a damaged checksum or out-of-range length', () => {
  const blocks = tiles(512, 512);
  const header = encodeHeader(48, blocks);
  const scores = Float64Array.from(header, bit => bit ? 1 : -1);
  assert.equal(decodeHeader(scores, blocks), 48);
  scores[0] *= -1;
  assert.throws(() => decodeHeader(scores, blocks), RangeError);
  assert.throws(() => encodeHeader(513, blocks), RangeError);
});

test('bytes convert with MSB-first ordering', () => {
  assert.equal(bytesToBits(Uint8Array.of(0x41)).join(''), '01000001');
  assert.deepEqual(bitsToBytes(bytesToBits(Uint8Array.of(1, 2, 255))), Uint8Array.of(1, 2, 255));
  assert.throws(() => bitsToBytes(Uint8Array.of(1, 0)), RangeError);
});
