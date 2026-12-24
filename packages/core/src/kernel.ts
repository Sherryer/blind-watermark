// Compiled by both tsc and asc. The caller validates dimensions and payloads.
import { readLL, addLL } from './haar.ts';
import { Carrier, modulate } from './quantization.ts';
import {
  SIZE, TILE, columns, headerBits, headerMap, payloadBefore, reservedCount, tiles, PayloadLayout,
} from './layout.ts';

function writeTile(source: Uint8ClampedArray, data: Uint8ClampedArray, offset: i32, stride: i32,
  bit: i32, ll: Float64Array, delta: Float64Array, alternative: Float64Array,
  svd: Carrier, verify: Carrier): void {
  for (let channel = 0; channel < 2; channel++) {
    const at = offset + channel;
    readLL(source, at, stride, ll, SIZE);
    svd.factor(ll, true);
    modulate(svd, bit, delta);
    const error = addLL(data, at, stride, delta, source, SIZE);
    // Rounding alone gives ||error||F ≤ size. Revisit only clipped blocks
    // at risk of losing their vote, starting from the original pixels.
    if (error <= SIZE * SIZE) continue;
    readLL(data, at, stride, ll, SIZE);
    const sign = bit ? 1 : -1;
    const score = sign * verify.vote(ll);
    if (score >= 0.25) continue;
    modulate(svd, bit, alternative, true);
    addLL(data, at, stride, alternative, source, SIZE);
    readLL(data, at, stride, ll, SIZE);
    if (sign * verify.vote(ll) <= score) {
      addLL(data, at, stride, delta, source, SIZE);
    }
  }
}

function voteTile(data: Uint8ClampedArray, offset: i32, stride: i32, ll: Float64Array, svd: Carrier): f64 {
  let score: f64 = 0;
  for (let channel = 0; channel < 2; channel++) {
    readLL(data, offset + channel, stride, ll, SIZE);
    score += svd.vote(ll);
  }
  return score;
}

export function embedPixels(source: Uint8ClampedArray, width: i32, height: i32, payload: Uint8Array,
  header: Uint8Array, start: i32, blocks: i32): Uint8ClampedArray {
  const data = source.slice();
  const map = headerMap(width, blocks);
  const cols = columns(width);
  const payloadTiles = blocks - reservedCount(blocks);
  const layout = new PayloadLayout(cols, payloadTiles, payloadBefore(map, start), payload.length);
  const stride = width * 4;
  const ll = new Float64Array(SIZE * SIZE), delta = new Float64Array(SIZE * SIZE);
  const svd = new Carrier(), verify = new Carrier();
  const alternative = new Float64Array(SIZE * SIZE);
  let tile = start;
  for (let y = 0; y + TILE <= height; y += TILE) {
    for (let x = 0; x + TILE <= width; x += TILE) {
      const mark = map[tile];
      const bit = mark >= 0 ? header[mark] as i32 : payload[layout.next()] as i32;
      writeTile(source, data, y * stride + x * 4, stride, bit, ll, delta, alternative, svd, verify);
      tile++;
    }
  }
  return data;
}

export function readHeader(data: Uint8ClampedArray, width: i32, height: i32): Float64Array {
  const blocks = tiles(width, height);
  const header = headerBits(blocks);
  const map = headerMap(width, blocks);
  const scores = new Float64Array(header);
  const votes = new Int32Array(header);
  const ll = new Float64Array(SIZE * SIZE);
  const svd = new Carrier();
  const stride = width * 4;
  let tile = 0;
  for (let y = 0; y + TILE <= height; y += TILE) {
    for (let x = 0; x + TILE <= width; x += TILE) {
      const mark = map[tile];
      if (mark >= 0) {
        scores[mark] += voteTile(data, y * stride + x * 4, stride, ll, svd);
        votes[mark] += 2;
      }
      tile++;
    }
  }
  for (let i = 0; i < header; i++) scores[i] /= votes[i];
  return scores;
}

export function readPayload(data: Uint8ClampedArray, width: i32, height: i32, length: i32): Float64Array {
  const blocks = tiles(width, height);
  const map = headerMap(width, blocks);
  const layout = new PayloadLayout(columns(width), blocks - reservedCount(blocks), 0, length);
  const scores = new Float64Array(length);
  const votes = new Int32Array(length);
  const ll = new Float64Array(SIZE * SIZE);
  const svd = new Carrier();
  const stride = width * 4;
  let tile = 0;
  for (let y = 0; y + TILE <= height; y += TILE) {
    for (let x = 0; x + TILE <= width; x += TILE) {
      if (map[tile] < 0) {
        const index = layout.next();
        scores[index] += voteTile(data, y * stride + x * 4, stride, ll, svd);
        votes[index] += 2;
      }
      tile++;
    }
  }
  for (let i = 0; i < length; i++) scores[i] /= votes[i];
  return scores;
}
