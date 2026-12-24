// Compiled by both tsc and asc. The caller validates dimensions and payloads.
import { Carrier, writeTile } from './quantization.ts';
import {
  SIZE, TILE, columns, headerBits, headerMap, payloadBefore, reservedCount, tiles, PayloadLayout,
} from './layout.ts';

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
        scores[mark] += svd.voteTile(data, y * stride + x * 4, stride, ll);
        votes[mark] += 2;
      }
      tile++;
    }
  }
  for (let i = 0; i < header; i++) scores[i] /= votes[i];
  return scores;
}

export function readPayload(data: Uint8ClampedArray, width: i32, height: i32, length: i32,
  cols: i32, rows: i32, left: i32, top: i32): Float64Array {
  const blocks = cols * rows;
  const map = headerMap(cols * TILE, blocks);
  const layout = new PayloadLayout(cols, blocks - reservedCount(blocks), 0, length);
  // The last slot carries replica agreement through the raw WASM binding.
  // Normalize by the total absolute vote so that weak but unanimous
  // replicas score as highly as strong unanimous replicas.
  const scores = new Float64Array(length + 1);
  let mass: f64 = 0;
  const votes = new Int32Array(length);
  const ll = new Float64Array(SIZE * SIZE);
  const svd = new Carrier();
  const stride = width * 4;
  let tile = 0;
  // Advance in the original grid, including missing tiles. Only intact tiles
  // have a vote; never read a partial tile or fabricate pixels outside the crop.
  for (let y = -top; y < rows * TILE - top; y += TILE) {
    for (let x = -left; x < cols * TILE - left; x += TILE) {
      if (map[tile] < 0) {
        const index = layout.next();
        if (x >= 0 && y >= 0 && x + TILE <= width && y + TILE <= height) {
          const vote = svd.voteTile(data, y * stride + x * 4, stride, ll);
          scores[index] += vote;
          mass += Math.abs(vote);
          votes[index] += 2;
        }
      }
      tile++;
    }
  }
  for (let i = 0; i < length; i++) {
    if (!votes[i]) return new Float64Array(0);
    scores[length] += Math.abs(scores[i]);
    scores[i] /= votes[i];
  }
  scores[length] = mass > 0 ? scores[length] / mass : 0;
  return scores;
}
