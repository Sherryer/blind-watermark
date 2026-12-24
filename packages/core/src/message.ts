import { CHECKSUM_BITS, headerBits, lengthBits, payloadCapacity } from './layout.js';

export function crc8(bits: Uint8Array): number {
  let crc = 0;
  for (const bit of bits) {
    const mix = ((crc >> 7) & 1) ^ bit;
    crc = (crc << 1) & 0xff;
    if (mix) crc ^= 0x07;
  }
  return crc;
}

function writeBits(target: Uint8Array, offset: number, value: number, width: number) {
  for (let i = 0; i < width; i++) target[offset + i] = (value >> (width - 1 - i)) & 1;
}

function readBits(bits: Uint8Array, offset: number, width: number): number {
  let value = 0;
  for (let i = 0; i < width; i++) value = (value << 1) | bits[offset + i];
  return value;
}

export function encodeHeader(length: number, blocks: number): Uint8Array {
  const max = payloadCapacity(blocks);
  if (!Number.isSafeInteger(length) || length < 1 || length > max) {
    throw new RangeError(`Expected 1…${max} bits, got ${length}`);
  }
  const width = lengthBits(max);
  const header = new Uint8Array(headerBits(blocks));
  writeBits(header, 0, length, width);
  writeBits(header, width, crc8(header.subarray(0, width)), CHECKSUM_BITS);
  return header;
}

export function decodeHeader(scores: Float64Array, blocks: number): number {
  const length = tryDecodeHeader(scores, blocks);
  if (!length) throw new RangeError('Invalid length header');
  return length;
}

// Zero is not a valid payload length. Mismatches are expected during grid search.
export function tryDecodeHeader(scores: Float64Array, blocks: number): number {
  const max = payloadCapacity(blocks);
  const width = lengthBits(max);
  if (!max || scores.length !== headerBits(blocks)) return 0;
  const bits = Uint8Array.from(scores, score => +(score > 0));
  const length = readBits(bits, 0, width);
  const checksum = readBits(bits, width, CHECKSUM_BITS);
  if (length < 1 || length > max || checksum !== crc8(bits.subarray(0, width))) {
    return 0;
  }
  return length;
}

export function bytesToBits(bytes: Uint8Array): Uint8Array {
  return Uint8Array.from({ length: bytes.length * 8 }, (_, i) => (bytes[i >> 3] >> (7 - i % 8)) & 1);
}

export function bitsToBytes(bits: Uint8Array): Uint8Array {
  if (bits.length % 8) throw new RangeError('Expected a whole number of bytes');
  const bytes = new Uint8Array(bits.length / 8);
  for (let i = 0; i < bits.length; i++) bytes[i >> 3] |= bits[i] << (7 - i % 8);
  return bytes;
}
