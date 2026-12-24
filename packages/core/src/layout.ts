// Shared by tsc and AssemblyScript. Positions depend only on image tiles.
export const TILE: i32 = 8;
export const SIZE: i32 = 4;
export const REPLICAS: i32 = 32;
export const CHECKSUM_BITS: i32 = 8;

export function columns(width: i32): i32 {
  return width >> 3;
}

function idiv(value: i32, divisor: i32): i32 {
  return Math.floor(value / divisor) as i32;
}

export function tiles(width: i32, height: i32): i32 {
  return columns(width) * columns(height);
}

export function lengthBits(maxPayload: i32): i32 {
  let bits: i32 = 1, limit: i32 = 1;
  while (limit < maxPayload) {
    limit <<= 1;
    bits++;
  }
  return bits;
}

export function headerBits(blocks: i32): i32 {
  const max = blocks >> 3;
  return max < 1 ? 0 : lengthBits(max) + CHECKSUM_BITS;
}

export function reservedCount(blocks: i32): i32 {
  return headerBits(blocks) * REPLICAS;
}

// Public capacity is floor(blocks / 8) when the length header still fits and
// every payload bit can be written at least once on the remaining tiles.
export function payloadCapacity(blocks: i32): i32 {
  const max = blocks >> 3;
  const reserved = reservedCount(blocks);
  const remaining = blocks - reserved;
  return max < 1 || reserved >= blocks || remaining < max ? 0 : max;
}

function nearestFree(map: Int16Array, cols: i32, rows: i32, col: i32, row: i32): i32 {
  const limit = cols + rows;
  for (let radius: i32 = 0; radius < limit; radius++) {
    for (let dy: i32 = -radius; dy <= radius; dy++) {
      for (let dx: i32 = -radius; dx <= radius; dx++) {
        const dist = dx < 0 ? -dx : dx;
        const other = dy < 0 ? -dy : dy;
        if ((dist > other ? dist : other) !== radius) continue;
        const x = col + dx, y = row + dy;
        if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
        const tile = y * cols + x;
        if (map[tile] < 0) return tile;
      }
    }
  }
  return -1;
}

// Place 32 replicas of every header bit on a 8×4 grid, then take the nearest
// free tile. The map depends only on image size, so extract can rebuild it.
export function headerMap(width: i32, blocks: i32): Int16Array {
  const map = new Int16Array(blocks);
  for (let i: i32 = 0; i < blocks; i++) map[i] = -1;
  const cols = columns(width);
  if (cols > 0) placeHeader(map, cols, idiv(blocks, cols), null);
  return map;
}

// Occupancy must start at -1. During crop search also record the sparse
// bit-major list so the same scratch map can serve many candidate grids.
export function placeHeader(map: Int16Array, cols: i32, rows: i32, positions: Int32Array | null): void {
  const header = headerBits(cols * rows);
  if (cols < 1 || rows < 1) return;
  for (let bit: i32 = 0; bit < header; bit++) {
    for (let replica: i32 = 0; replica < REPLICAS; replica++) {
      const gx = replica & 7, gy = replica >> 3;
      let col = idiv(((gx << 1) + 1) * cols, 16) + (bit % 3) - 1;
      let row = idiv(((gy << 1) + 1) * rows, 8) + (idiv(bit, 3) % 3) - 1;
      if (col < 0) col = 0;
      if (row < 0) row = 0;
      if (col >= cols) col = cols - 1;
      if (row >= rows) row = rows - 1;
      const tile = nearestFree(map, cols, rows, col, row);
      if (tile < 0) break;
      map[tile] = bit;
      if (positions) positions[bit * REPLICAS + replica] = tile;
    }
  }
}

export function payloadBefore(map: Int16Array, start: i32): i32 {
  let count: i32 = 0;
  for (let tile: i32 = 0; tile < start; tile++) if (map[tile] < 0) count++;
  return count;
}

// Shift each complete payload replica by a quarter row; keep the tail in order.
export class PayloadLayout {
  position: i32 = 0;
  shift: i32 = 0;
  step: i32;
  remaining: i32;
  length: i32;

  constructor(columns: i32, payloadTiles: i32, start: i32, length: i32) {
    this.step = columns < 4 ? 1 : columns >> 2;
    this.position = start % length;
    this.remaining = payloadTiles - start + this.position;
    const complete = Math.floor((start as f64) / length);
    this.shift = this.remaining >= length ? ((complete * this.step) % length) as i32 : 0;
    this.length = length;
  }

  next(): i32 {
    const index = (this.position + this.shift) % this.length;
    if (++this.position === this.length) {
      this.position = 0;
      this.remaining -= this.length;
      this.shift = this.remaining >= this.length ? (this.shift + this.step) % this.length : 0;
    }
    return index;
  }
}
