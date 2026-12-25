import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { packetPattern } from '../../core/dist/experimental/periodic.js';
import { asImage, payload, side, warp } from '../cases.mjs';
import { carriers, experimental } from '../carriers.mjs';
import { fuse, readHybrid, readStaged, reconcile, reliability } from '../fusion.mjs';

test('constant offsets are not evidence, and either branch can dominate', () => {
  const constant = new Float64Array(64 * 64).fill(1);
  const random = payload(1024, 819, 'random');
  const copies = Float64Array.from(constant, (_, i) => 2 * random[((i >> 6) % 32) * 32 + i % 32] - 1);
  assert.equal(reliability(constant, 64, 64), 0);
  assert.equal(fuse(copies, constant, 64, 64).weight, 1);
  assert.equal(fuse(constant, copies, 64, 64).weight, 0);
  const missing = new Float64Array(16 * 16).fill(NaN);
  const observed = missing.slice();
  observed[0] = -0.7;
  const { votes, weight } = fuse(missing, observed, 16, 16);
  assert.equal(weight, 0.6);
  assert.equal(votes[0], -0.7);
  assert.ok(Number.isNaN(votes[1]));
});

test('disagreeing valid packets cannot be overwritten by voting or retries', () => {
  const a = { bits: payload(512, 42, 'random') }, b = { bits: payload(512, 9301, 'random') };
  assert.deepEqual(reconcile([a, {}, a]), a);
  assert.deepEqual(reconcile([{}, {}]), {});
  const conflict = reconcile([a, b]);
  assert.deepEqual(conflict, { conflict: true });
  assert.deepEqual(reconcile([conflict, a, a]), conflict);
});

test('staged reader rejects two valid messages in different planes before exiting direct', () => {
  const c = packetPattern(payload(512, 42, 'random'), 'fec').pattern;
  const y = packetPattern(payload(512, 9301, 'random'), 'fec').pattern;
  const data = new Uint8Array(256 * 256 * 4);
  for (let i = 0; i < 256 * 256; i++) {
    const tile = (i >> 11) * 32 + (i % 256 >> 3);
    const d = c[tile] ? 1 : -1;
    // R-G = ±2, luminance near either 126 or 127.5 (period 3).
    const level = y[tile] ? 126 : c[tile] ? 128 : 127;
    data.set([level + d, level - d, level, 255], i * 4);
  }
  assert.deepEqual(readStaged({ width: 256, height: 256, data }), { conflict: true, stage: 'direct' });
});

test('a weaker secondary plane does not force a geometric retry on a clean frame', () => {
  const source = asImage(new Uint8Array(4 * side * side).fill(255));
  const bits = payload(512, 64, 'random');
  assert.throws(() => readStaged(source, carriers.luma.format), RangeError);
  for (const api of [experimental(5, 255 / 79), carriers.hybrid, experimental(9, 255 / 115)]) {
    const image = api.embed(source, bits);
    if (api === carriers.hybrid) assert.equal(readHybrid(image).luma.bits, undefined);
    assert.deepEqual(readStaged(image, api.format), { bits, stage: 'direct' });
  }
});

test('half-tile offsets require phase search but no geometry', async () => {
  const bits = payload(512, 42, 'random');
  const marked = carriers.hybrid.embed(asImage(new Uint8Array(4 * side * side).fill(128)), bits);
  const data = await sharp(marked.data, { raw: { width: side, height: side, channels: 4 } })
    .extract({ left: 52, top: 76, width: 384, height: 384 }).raw().toBuffer();
  assert.deepEqual(readStaged({ data, width: 384, height: 384 }), { bits, stage: 'crop' });
});

test('hybrid readers receive one shared image; fixed matches previous geometric control', async () => {
  const bits = payload(512, 42, 'random');
  const source = asImage(new Uint8Array(4 * side * side).fill(128));
  for (let i = 3; i < source.data.length; i += 4) source.data[i] = 255;
  const marked = carriers.hybrid.embed(source, bits);
  const { data, info } = await sharp(marked.data, { raw: { width: side, height: side, channels: 4 } })
    .rotate(17.3).raw().toBuffer({ resolveWithObject: true });
  for (const image of [marked, { width: info.width, height: info.height, data },
    warp(marked, { gx: -0.13, gy: 0.14, angle: 27.3 })]) {
    const copy = Uint8Array.from(image.data);
    const results = readHybrid(image);
    assert.deepEqual(results.fixed.bits, carriers.hybrid.read(image));
    assert.deepEqual(results.combined.bits, bits);
    const staged = readStaged(image);
    assert.deepEqual(staged.bits, bits);
    assert.equal(staged.stage, image === marked ? 'direct' : 'geometry');
    if (image === marked) {
      assert.deepEqual(results.chroma.bits, bits);
      assert.deepEqual(results.luma.bits, bits);
      assert.deepEqual(results.adaptive.bits, bits);
    }
    assert.deepEqual(Uint8Array.from(image.data), copy);
  }
  assert.deepEqual(readHybrid(source).combined, {});
  assert.deepEqual(readStaged(source), { stage: 'exhausted' });
});
