// Private channel-coding experiment. The period determines the trellis size,
// so even the length field can be corrected before it is interpreted.
export const MARKERS = 16;
const LENGTH = 10, CHECK = 16, MEMORY = 6, STATES = 1 << MEMORY;
const OVERHEAD = LENGTH + CHECK + MEMORY;

export function capacityFor(slots: number) {
  if (slots === 256) return 128;
  if (slots === 1024) return 512;
  throw new RangeError('Unexpected coded frame size');
}

function crc16(bits: Uint8Array) {
  let value = 0xffff;
  for (const bit of bits) {
    const feedback = (value >> 15) ^ bit;
    value = ((value << 1) & 0xffff) ^ (feedback ? 0x1021 : 0);
  }
  return value;
}

// Standard constraint-length 7 convolutional code (171, 133 octal).
// A register consists of six previous bits and one new bit.
function parity(value: number) {
  value ^= value >> 4;
  value ^= value >> 2;
  return (value ^ (value >> 1)) & 1;
}
const first = Uint8Array.from({ length: STATES * 2 }, (_, i) => parity(i & 0o171));
const second = Uint8Array.from({ length: STATES * 2 }, (_, i) => parity(i & 0o133));

// Send the first output at every step. Spread the remaining outputs
// evenly, puncturing 80 of 320 or 80 of 1088 encoded bits.
function keepSecond(step: number, steps: number, slots: number) {
  const omitted = 2 * steps - (slots - MARKERS);
  return Math.floor(step * omitted / steps) === Math.floor((step + 1) * omitted / steps);
}

function validLength(length: number, capacity: number) {
  return length > (capacity === 512 ? 128 : 0) && length <= capacity;
}

export function encodeFrame(bits: Uint8Array, slots: number) {
  const capacity = capacityFor(slots);
  if (!validLength(bits.length, capacity) || bits.some(b => b > 1)) throw new RangeError('Invalid coded payload');
  const input = new Uint8Array(capacity + OVERHEAD);
  for (let i = 0; i < LENGTH; i++) input[i] = (bits.length >> (LENGTH - 1 - i)) & 1;
  // Fill the unused part of a short packet with verifiable repetitions.
  for (let i = 0; i < capacity; i++) input[LENGTH + i] = bits[i % bits.length];
  const check = crc16(input.subarray(0, LENGTH + capacity));
  for (let i = 0; i < CHECK; i++) input[LENGTH + capacity + i] = (check >> (CHECK - 1 - i)) & 1;
  // The final six zeroes return the encoder to the known zero state.
  const frame = new Uint8Array(slots);
  frame.fill(1, 0, MARKERS);
  let state = 0, out = MARKERS;
  for (let i = 0; i < input.length; i++) {
    const reg = (state << 1) | input[i];
    frame[out++] = first[reg];
    if (keepSecond(i, input.length, slots)) frame[out++] = second[reg];
    state = reg & (STATES - 1);
  }
  return frame;
}

// Soft Viterbi: a near-zero vote barely affects a path, while a strong
// vote can outweigh several weak disagreements. Missing outputs cost zero.
export function decodeFrame(scores: Float64Array) {
  const capacity = capacityFor(scores.length), steps = capacity + OVERHEAD;
  let current = new Float64Array(STATES).fill(-Infinity), next = new Float64Array(STATES);
  current[0] = 0;
  const previous = new Uint8Array(steps * STATES);
  let pos = MARKERS;
  for (let i = 0; i < steps; i++) {
    const a = scores[pos++], b = keepSecond(i, steps, scores.length) ? scores[pos++] : 0;
    for (let state = 0; state < STATES; state++) {
      const low = state >> 1, high = low + STATES / 2;
      // Both polynomials include the oldest bit, so the two incoming
      // transitions to any state have exactly opposite signs.
      const delta = (first[state] ? a : -a) + (second[state] ? b : -b);
      const left = current[low] + delta, right = current[high] - delta;
      next[state] = Math.max(left, right);
      previous[i * STATES + state] = left >= right ? low : high;
    }
    [current, next] = [next, current];
  }
  const input = new Uint8Array(steps);
  let state = 0;
  for (let i = steps - 1; i >= 0; i--) {
    input[i] = state & 1;
    state = previous[i * STATES + state];
  }
  let length = 0;
  for (let i = 0; i < LENGTH; i++) length = length * 2 + input[i];
  if (!validLength(length, capacity)) return;
  if (crc16(input.subarray(0, steps - MEMORY)) !== 0) return;
  const bits = input.slice(LENGTH, LENGTH + length);
  for (let i = length; i < capacity; i++) if (input[LENGTH + i] !== bits[i % length]) return;
  return { bits, quality: current[0] / (scores.length - MARKERS) };
}
