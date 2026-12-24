import * as js from './kernel.js';
import { TILE, payloadCapacity, tiles } from './layout.js';
import { decodeHeader, encodeHeader } from './message.js';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export { bytesToBits, bitsToBytes } from './message.js';

export function capacity(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || !Number.isSafeInteger(width * height * 4)) {
    throw new RangeError('Invalid image dimensions');
  }
  return payloadCapacity(tiles(width, height));
}

// The optimized WASM loop omits per-access bounds checks. Validate the exact
// frame passed to the kernel once, including strides and 32-bit offsets.
function validate({ width, height, data }: RgbaImage, top = 0, fullHeight = height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || !Number.isSafeInteger(width * height * 4)) {
    throw new RangeError('Invalid image dimensions');
  }
  const blocks = tiles(width, fullHeight);
  if (!Number.isSafeInteger(top) || top < 0 || top % TILE ||
      !Number.isSafeInteger(height) || height < 1 || top + height > fullHeight ||
      (top + height !== fullHeight && height % TILE)) throw new RangeError('Invalid stripe boundaries');
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray) ||
      data.length !== width * height * 4) throw new TypeError('Expected 8-bit RGBA pixels');
  if (width * fullHeight * 4 > 0x7fffffff) throw new RangeError('RGBA buffer exceeds the 32-bit kernel limit');
  const max = payloadCapacity(blocks);
  if (max < 1) throw new RangeError('Image is too small for a length header');
  return {
    width, height, blocks, max,
    start: (top / TILE) * Math.floor(width / TILE),
    pixels: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
  };
}

function payloadBits(bits: Uint8Array, max: number) {
  if (!(bits instanceof Uint8Array) || bits.some(bit => bit > 1)) {
    throw new TypeError('Expected a Uint8Array of binary digits');
  }
  if (bits.length < 1 || bits.length > max) {
    throw new RangeError(`Payload is too long: expected 1…${max} bits, got ${bits.length}`);
  }
}

interface Kernel {
  embedPixels(data: Uint8ClampedArray, width: number, height: number, payload: Uint8Array,
    header: Uint8Array, start: number, blocks: number): Uint8ClampedArray;
  readHeader(data: Uint8ClampedArray, width: number, height: number): Float64Array;
  readPayload(data: Uint8ClampedArray, width: number, height: number, length: number): Float64Array;
}

export function bindKernel(kernel: Kernel) {
  function embedStripe(image: RgbaImage, bits: Uint8Array, top: number, fullHeight: number): RgbaImage {
    const { pixels, width, height, start, blocks, max } = validate(image, top, fullHeight);
    payloadBits(bits, max);
    return {
      width, height,
      data: kernel.embedPixels(pixels, width, height, bits, encodeHeader(bits.length, blocks), start, blocks),
    };
  }
  return {
    embedStripe,
    embed(image: RgbaImage, bits: Uint8Array): RgbaImage {
      return embedStripe(image, bits, 0, image.height);
    },
    /** Raw decisions, not evidence of watermark presence. */
    extract(image: RgbaImage) {
      const { pixels, width, height, blocks, max } = validate(image);
      const length = decodeHeader(kernel.readHeader(pixels, width, height), blocks);
      if (length > max) throw new RangeError('Invalid length header');
      const scores = kernel.readPayload(pixels, width, height, length);
      return { bits: Uint8Array.from(scores, score => +(score > 0)), scores };
    },
  };
}

export const { embed, embedStripe, extract } = bindKernel(js);
