// Shared periodic packet layout. The 3.0 engine uses only the FEC format.
import type { RgbaImage } from '../index.js';
import { SIZE, TILE, columns } from '../layout.js';
import { crc8 } from '../message.js';
import { Carrier, writeTile } from '../quantization.js';
import { rankPhases } from '../recovery.js';
import { capacityFor, decodeFrame, encodeFrame, MARKERS } from './channel.js';
import { chromaVote, difference, rankChroma, writeChroma } from './chroma.js';

export type Coding = 'repeat' | 'fec';
export type Modulation = 'svd' | 'chroma';

// A square repeats independently along both axes. Each period contains
// [14 known signs | 8 check bits | 10 length bits | repeated payload].
const SYNC = 14, LENGTH_START = SYNC + 8, HEADER = LENGTH_START + 10;

function layout(side: number) {
  // A fixed permutation spreads the sync cells and a fixed polarity mask
  // keeps even a constant message from looking like a uniform field.
  let state = 0x51ed270b ^ side;
  function next() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  }
  const cells = Uint16Array.from({ length: side * side }, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  const flip = Uint8Array.from(cells, () => +(next() < 0.5));
  return { side, cells, flip };
}

const layouts = [layout(16), layout(32)];
const forLength = (length: number) => layouts.find(l => length + HEADER <= l.cells.length);

function pixels({ width, height, data }: RgbaImage) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) ||
      data.length !== width * height * 4 || data.length > 0x7fffffff) throw new RangeError('Invalid RGBA image');
  return new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
}

function repeatedFrame(bits: Uint8Array, slots: number) {
  const packet = new Uint8Array(slots);
  for (let i = HEADER; i < slots; i++) packet[i] = bits[(i - HEADER) % bits.length];
  for (let i = LENGTH_START; i < HEADER; i++) packet[i] = (bits.length >> (HEADER - i - 1)) & 1;
  const check = crc8(packet.subarray(LENGTH_START, HEADER + bits.length));
  for (let i = 0; i < 8; i++) packet[SYNC + i] = (check >> (7 - i)) & 1;
  return packet;
}

export function packetPattern(bits: Uint8Array, coding: Coding) {
  const frame = coding === 'fec' ? layouts.find(l => bits.length <= capacityFor(l.cells.length)) : forLength(bits.length);
  if (!frame || !bits.length || bits.some(b => b > 1)) {
    throw new RangeError(`Expected 1…${coding === 'fec' ? 512 : 992} bits`);
  }
  const { side, cells, flip } = frame;
  const packet = coding === 'fec' ? encodeFrame(bits, cells.length) : repeatedFrame(bits, cells.length);
  const pattern = new Uint8Array(cells.length);
  for (let i = 0; i < cells.length; i++) pattern[cells[i]] = flip[i] ^ packet[i];
  return { pattern, side };
}

export function embedPeriodic(image: RgbaImage, bits: Uint8Array, coding: Coding = 'repeat',
  modulation: Modulation = 'svd'): RgbaImage {
  const source = pixels(image), { width, height } = image;
  const { pattern, side } = packetPattern(bits, coding);
  if (Math.min(width, height) < side * TILE) throw new RangeError('Image smaller than one period');

  const data = source.slice(), svd = new Carrier(), verify = new Carrier();
  const ll = new Float64Array(SIZE * SIZE), delta = ll.slice(), alternate = ll.slice();
  for (let y = 0; y < columns(height); y++) {
    for (let x = 0; x < columns(width); x++) {
      const bit = pattern[(y % side) * side + x % side];
      const offset = (y * width + x) * TILE * 4;
      if (modulation === 'chroma') writeChroma(data, offset, width * 4, bit);
      else writeTile(source, data, offset, width * 4, bit, ll, delta, alternate, svd, verify);
    }
  }
  return { width, height, data };
}

// Fold all intact tiles onto one period before testing cyclic translations.
// A 16×16 window crossing four original periods is as useful as an aligned one.
function* decode(votes: Float64Array, cols: number, rows: number, frame: typeof layouts[number], coding: Coding) {
  const { side, cells, flip } = frame;
  if (Math.min(cols, rows) < side) return;
  const folded = new Float64Array(cells.length);
  const count = new Uint32Array(cells.length);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const cell = (y % side) * side + x % side;
      const vote = votes[y * cols + x];
      if (Number.isNaN(vote)) continue; // outside a rotated image
      folded[cell] += vote;
      count[cell]++;
    }
  }
  let missing = 0;
  for (let i = 0; i < folded.length; i++) {
    if (!count[i]) missing++;
    else folded[i] /= count[i];
  }
  if (missing > (coding === 'fec' ? cells.length / 5 : 0)) return;

  function score(origin: number, i: number) {
    const ox = origin % side, oy = Math.floor(origin / side);
    const x = (cells[i] % side + ox) % side;
    const y = (Math.floor(cells[i] / side) + oy) % side;
    return folded[y * side + x] * (flip[i] ? -1 : 1);
  }
  if (coding === 'fec') {
    // Use a different sync word from the repetition layout. Only attempt
    // the trellis at the strongest two translations per orientation.
    const peaks = [];
    for (let origin = 0; origin < cells.length; origin++) {
      let strength = 0;
      for (let i = 0; i < MARKERS; i++) strength += score(origin, i);
      if (strength >= MARKERS * 0.2) peaks.push({ strength, origin });
    }
    peaks.sort((a, b) => b.strength - a.strength);
    for (const { origin } of peaks.slice(0, 2)) {
      const candidate = decodeFrame(Float64Array.from(cells, (_, i) => score(origin, i)));
      if (candidate) yield candidate;
    }
    return;
  }

  for (let origin = 0; origin < cells.length; origin++) {
    let sync = 0, mismatches = 0;
    for (let i = 0; i < SYNC && mismatches <= 1; i++) {
      const vote = score(origin, i);
      sync -= vote;
      if (vote >= 0) mismatches++;
    }
    if (mismatches > 1 || sync < SYNC * 0.3) continue;
    let length = 0, check = 0;
    for (let i = SYNC; i < LENGTH_START; i++) check = check * 2 + +(score(origin, i) > 0);
    for (let i = LENGTH_START; i < HEADER; i++) length = length * 2 + +(score(origin, i) > 0);
    if (!length || forLength(length) !== frame) continue;

    const sums = new Float64Array(length);
    let mass = 0;
    for (let i = HEADER; i < cells.length; i++) {
      const vote = score(origin, i);
      sums[(i - HEADER) % length] += vote;
      mass += Math.abs(vote);
    }
    // A shifted packet can pass a short check by chance. Require that the
    // repeated slots at different locations actually agree on the message.
    const strength = sums.reduce((total, s) => total + Math.abs(s), 0);
    if (strength < 0.95 * mass || sums.some(s => s === 0)) continue;
    const packet = new Uint8Array(HEADER - LENGTH_START + length);
    for (let i = LENGTH_START; i < HEADER; i++) packet[i - LENGTH_START] = +(score(origin, i) > 0);
    const bits = Uint8Array.from(sums, s => +(s > 0));
    packet.set(bits, HEADER - LENGTH_START);
    if (crc8(packet) === check) yield { bits, quality: strength / (cells.length - HEADER) };
  }
}

// A square grid only fixes the angle modulo 90 degrees. Haar/SVD votes
// are invariant to a quarter turn, so rotate the grid, not the pixels.
export function* readGrid(votes: Float64Array, cols: number, rows: number, turns = 1, coding: Coding = 'repeat') {
  for (let turn = 0; turn < turns; turn++) {
    if (turn) {
      const rotated = new Float64Array(votes.length);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) rotated[x * rows + rows - y - 1] = votes[y * cols + x];
      }
      votes = rotated;
      [cols, rows] = [rows, cols];
    }
    for (const frame of layouts) yield* decode(votes, cols, rows, frame, coding);
  }
}

export function extractPeriodic(image: RgbaImage, coding: Coding = 'repeat', modulation: Modulation = 'svd'): Uint8Array {
  const data = pixels(image), { width, height } = image;
  const svd = new Carrier(), ll = new Float64Array(SIZE * SIZE);
  // JPEG can weaken the entire grid but preserve the relative peak. Test
  // the best phase, near ties and the native grid; the packet has its own sync.
  const offsets = modulation === 'chroma' ? rankChroma(data, width, height) :
    rankPhases(data, width, height).filter((p, i, ranked) =>
      i === 0 || (p.strength >= 0.75 && ranked[0].strength - p.strength <= 0.05));
  if (!offsets.some(p => !p.dx && !p.dy)) offsets.push({ dx: 0, dy: 0, strength: 0 });
  const candidates = [];
  for (const { dx, dy } of offsets) {
    const cols = columns(width - dx), rows = columns(height - dy);
    if (Math.min(cols, rows) < layouts[0].side) continue;
    const votes = new Float64Array(cols * rows);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const offset = ((dy + y * TILE) * width + dx + x * TILE) * 4;
        votes[y * cols + x] = modulation === 'chroma' ? chromaVote(difference(data, offset, width * 4))
          : svd.voteTile(data, offset, width * 4, ll) / 2;
      }
    }
    candidates.push(...readGrid(votes, cols, rows, 1, coding));
  }
  return selectMessage(candidates);
}

export class ConflictingMessageError extends RangeError {}

export function selectMessage(candidates: { bits: Uint8Array; quality: number }[]) {
  const [best, ...others] = candidates.sort((a, b) => b.quality - a.quality);
  if (!best) throw new RangeError('No complete periodic message');
  for (const { bits } of others) {
    if (best.bits.length !== bits.length || best.bits.some((b, i) => b !== bits[i])) {
      throw new ConflictingMessageError('Conflicting periodic messages');
    }
  }
  return best.bits;
}
