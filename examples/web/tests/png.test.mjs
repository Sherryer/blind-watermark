import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, inflateSync } from 'node:zlib';
import { fastPng } from '../src/png.js';

test('stored PNG has valid checksums and exact RGBA, even across DEFLATE block boundaries', async () => {
  for (const [width, height] of [[1, 1], [64, 255], [128, 222], [16384, 2]]) {
    const stride = width * 4;
    const data = Uint8ClampedArray.from({ length: stride * height }, (_, i) => i % 251);
    const file = fastPng({ data, width, height });
    assert.equal(file.type, 'image/png');
    const bytes = Buffer.from(await file.arrayBuffer());
    assert.equal(bytes.readUInt32BE(16), width);
    assert.equal(bytes.readUInt32BE(20), height);
    for (let pos = 8; pos < bytes.length;) {
      const end = pos + 8 + bytes.readUInt32BE(pos);
      assert.equal(crc32(bytes.subarray(pos + 4, end)), bytes.readUInt32BE(end));
      pos = end + 4;
    }
    const raw = inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)));
    assert.equal(raw.length, (stride + 1) * height);
    for (let y = 0; y < height; y++) {
      const row = y * (stride + 1);
      assert.equal(raw[row], 0);
      assert.deepEqual(raw.subarray(row + 1, row + 1 + stride), Buffer.from(data.buffer, y * stride, stride));
    }
  }
});
