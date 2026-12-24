import { readLL } from './haar.js';
import { REPLICAS, SIZE, TILE, columns, headerBits, payloadCapacity, placeHeader } from './layout.js';
import { tryDecodeHeader } from './message.js';
import { Carrier } from './quantization.js';

// Limits are per edge. The search estimates the old tile counts, not the
// original pixel dimensions: trailing pixels never belonged to the layout.
const MAX_TRIM = 4 * TILE;
const MAX_PHASES = 8;
const MAX_FINALISTS = 12;
const MIN_COHERENCE = 0.55;
const MIN_AGREEMENT = 0.95;

interface Grid {
  cols: number;
  rows: number;
  left: number;
  top: number;
  length: number;
  strength: number;
}

interface Evidence {
  scores: Float64Array;
  agreement: number;
}

function coherence(scores: Float64Array): number {
  let total = 0;
  for (const score of scores) total += Math.abs(score);
  return total / scores.length;
}

// The two bit values put the primary singular value at opposite extrema
// of the same sine wave. Measure alignment without knowing the bit values.
export function rankPhases(data: Uint8ClampedArray, width: number, height: number) {
  const svd = new Carrier(), ll = new Float64Array(SIZE * SIZE);
  const ranked = [];
  for (let dy = 0; dy < TILE; dy++) {
    for (let dx = 0; dx < TILE; dx++) {
      const cols = columns(width - dx), rows = columns(height - dy);
      if (cols <= 0 || rows <= 0) continue;
      let sum = 0;
      const samples = Math.min(96, cols * rows);
      for (let i = 0; i < samples; i++) {
        const tile = Math.floor((i + 0.5) * cols * rows / samples);
        const x = dx + (tile % cols) * TILE, y = dy + Math.floor(tile / cols) * TILE;
        let vote = 0;
        for (let c = 0; c < 2; c++) {
          readLL(data, (y * width + x) * 4 + c, width * 4, ll, SIZE);
          vote += Math.sin(2 * Math.PI * svd.factor(ll, false)[0] / svd.d1);
        }
        sum += Math.abs(vote);
      }
      ranked.push({ dx, dy, strength: sum / (2 * samples) });
    }
  }
  return ranked.sort((a, b) => b.strength - a.strength).slice(0, MAX_PHASES);
}

function* axis(size: number, offset: number) {
  // First intact tile starts at offset in the crop. Each additional missing
  // whole tile changes its original index but not that offset.
  for (let cut = (TILE - offset) % TILE; cut <= MAX_TRIM; cut += TILE) {
    for (let count = columns(size + cut); count <= columns(size + cut + MAX_TRIM); count++) {
      yield { cut, count };
    }
  }
}

// A 2.0 header repeats each bit 32 times. Check agreement within each
// group before trusting the CRC; several neighbouring grids can pass it.
function matchHeader(positions: Int32Array, cols: number, rows: number, left: number, top: number,
  width: number, height: number, vote: (offset: number) => number): Grid | undefined {
  const scores = new Float64Array(positions.length / REPLICAS);
  for (let bit = 0; bit < scores.length; bit++) {
    let sum = 0, count = 0;
    for (let i = 0; i < REPLICAS; i++) {
      const tile = positions[bit * REPLICAS + i];
      const x = (tile % cols) * TILE - left, y = Math.floor(tile / cols) * TILE - top;
      if (x < 0 || y < 0 || x + TILE > width || y + TILE > height) continue;
      sum += vote((y * width + x) * 4);
      count++;
    }
    if (count < REPLICAS / 4 || Math.abs(sum) < 0.35 * count) return;
    scores[bit] = sum / count;
  }
  const length = tryDecodeHeader(scores, cols * rows);
  if (!length) return;
  const strength = coherence(scores);
  if (strength >= MIN_COHERENCE) return { cols, rows, left, top, length, strength };
}

function findGrids(data: Uint8ClampedArray, width: number, height: number): Grid[] {
  const maxCols = columns(width + 2 * MAX_TRIM), maxRows = columns(height + 2 * MAX_TRIM);
  if (!payloadCapacity(maxCols * maxRows) || maxCols * maxRows * TILE * TILE * 4 > 0x7fffffff) return [];
  const offsets = rankPhases(data, width, height).filter(p => p.strength >= 0.75);
  if (!offsets.length) return [];

  const scratch = new Int16Array(maxCols * maxRows).fill(-1);
  const layouts = new Map<number, Int32Array>();
  const svd = new Carrier(), ll = new Float64Array(SIZE * SIZE);
  const candidates: Grid[] = [];
  for (const { dx, dy } of offsets) {
    // Overlapping hypotheses often read the same physical tile.
    const cache = new Map<number, number>();
    function vote(offset: number) {
      let value = cache.get(offset);
      if (value === undefined) {
        value = svd.voteTile(data, offset, width * 4, ll) / 2;
        cache.set(offset, value);
      }
      return value;
    }
    for (const { cut: left, count: cols } of axis(width, dx)) {
      for (const { cut: top, count: rows } of axis(height, dy)) {
        const blocks = cols * rows;
        if (!payloadCapacity(blocks)) continue;
        const key = rows * (maxCols + 1) + cols;
        let positions = layouts.get(key);
        if (!positions) {
          positions = new Int32Array(headerBits(blocks) * REPLICAS);
          placeHeader(scratch, cols, rows, positions);
          for (const tile of positions) scratch[tile] = -1;
          layouts.set(key, positions);
        }
        const grid = matchHeader(positions, cols, rows, left, top, width, height, vote);
        if (grid) candidates.push(grid);
      }
    }
  }

  candidates.sort((a, b) => b.strength - a.strength);
  return candidates.slice(0, MAX_FINALISTS);
}

export function extractScores(data: Uint8ClampedArray, width: number, height: number,
  header: Float64Array, read: (grid: Grid) => Float64Array): Float64Array {
  const cols = columns(width), rows = columns(height);
  const length = tryDecodeHeader(header, cols * rows);
  function evaluate(grid: Grid): Evidence {
    const result = read(grid);
    return { scores: result.subarray(0, grid.length), agreement: result[grid.length] };
  }
  const direct = length ? evaluate({ cols, rows, left: 0, top: 0, length, strength: 0 }) : undefined;
  if (direct && direct.agreement >= MIN_AGREEMENT && coherence(header) >= MIN_COHERENCE) {
    return direct.scores;
  }

  // Different row lengths can put the headers in identical places. Check
  // the payload replicas too, and reject close but incompatible answers.
  let best: Float64Array | undefined, quality = 0, conflict = 0;
  for (const grid of findGrids(data, width, height)) {
    const { scores, agreement } = direct && !grid.left && !grid.top && grid.cols === cols &&
      grid.rows === rows && grid.length === length ? direct : evaluate(grid);
    if (!scores.length || scores.some(s => Math.abs(s) < 0.1)) continue;
    const consistency = coherence(scores);
    if (consistency < MIN_COHERENCE || agreement < MIN_AGREEMENT) continue;
    const rank = grid.strength + consistency + 2 * agreement;
    if (best && (best.length !== scores.length || best.some((s, i) => s * scores[i] < 0))) {
      conflict = Math.max(conflict, Math.min(rank, quality));
    }
    if (rank > quality) {
      best = scores;
      quality = rank;
    }
  }
  if (best) {
    if (quality - conflict <= 0.05) throw new RangeError('Ambiguous crop alignment');
    return best;
  }
  // Preserve 2.0 extraction of weak, uncropped signals such as JPEG.
  if (direct) return direct.scores;
  throw new RangeError(header.length ? 'Invalid length header' : 'Image is too small for a length header');
}
