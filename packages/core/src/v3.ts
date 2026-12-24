import * as js from './chroma-kernel.js';
import { columns, TILE } from './layout.js';
import { capacityFor } from './experimental/channel.js';
import { rankChroma } from './experimental/chroma.js';
import { ConflictingMessageError, packetPattern, readGrid, selectMessage } from './experimental/periodic.js';
import { extractAffine, extractPerspective, extractTransformed, pilotTable } from './experimental/geometry.js';

export { bytesToBits, bitsToBytes } from './message.js';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

const spacing = 16;
const pilot = pilotTable(spacing);

export function capacity(width: number, height: number): number {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width * height * 4 > 0x7fffffff) throw new RangeError('Invalid image dimensions');
  const side = Math.min(width, height);
  return side < 128 ? 0 : capacityFor(side < 256 ? 256 : 1024);
}

function pixels({ width, height, data }: RgbaImage) {
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.length !== width * height * 4) {
    throw new TypeError('Expected 8-bit RGBA pixels');
  }
  return new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
}

interface Kernel {
  writeFrame(source: Uint8ClampedArray, width: number, height: number, top: number,
    pattern: Uint8Array, side: number, pilot: Int8Array, spacing: number): Uint8ClampedArray;
  readVotes(data: Uint8ClampedArray, width: number, height: number, dx: number, dy: number): Float64Array;
}

// Stripes may be shorter than a period. Both the packet and the pilot use
// the absolute row, so any combination of workers produces identical pixels.
export function bindKernel(kernel: Kernel) {
  function embedStripe(image: RgbaImage, bits: Uint8Array, top: number, fullHeight: number): RgbaImage {
    const { width, height } = image;
    const max = capacity(width, fullHeight);
    if (!Number.isSafeInteger(top) || top < 0 || top % TILE ||
        !Number.isSafeInteger(height) || height < 1 || top + height > fullHeight ||
        (top + height !== fullHeight && height % TILE)) throw new RangeError('Invalid stripe boundaries');
    if (!max) throw new RangeError('Image must be at least 128 × 128 pixels');
    if (!(bits instanceof Uint8Array) || bits.some(bit => bit > 1)) throw new TypeError('Expected binary digits');
    if (!bits.length || bits.length > max) throw new RangeError(`Expected 1…${max} bits, got ${bits.length}`);
    const { pattern, side } = packetPattern(bits, 'fec');
    const data = kernel.writeFrame(pixels(image), width, height, top, pattern, side, pilot, spacing);
    return { width, height, data };
  }

  function extract(image: RgbaImage) {
    const { width, height } = image;
    if (!capacity(width, height)) throw new RangeError('Image must be at least 128 × 128 pixels');
    const data = pixels(image);
    function aligned(dx: number, dy: number) {
      const votes = kernel.readVotes(data, width, height, dx, dy);
      return readGrid(votes, columns(width - dx), columns(height - dy), 1, 'fec');
    }

    // The common case never pays for phase search, Fourier transforms or resampling.
    const direct = [...aligned(0, 0)];
    if (direct.length) return { bits: selectMessage(direct) };
    const cropped = [];
    for (const { dx, dy } of rankChroma(data, width, height)) {
      if (dx || dy) cropped.push(...aligned(dx, dy));
    }
    if (cropped.length) return { bits: selectMessage(cropped) };

    for (const read of [extractAffine, extractTransformed, extractPerspective]) {
      if (read === extractPerspective && Math.min(width, height) < 224) break;
      try {
        return { bits: read(image, 'fec', 'chroma', spacing) };
      } catch (error) {
        // A conflicting valid packet is not permission to try another orientation.
        if (!(error instanceof RangeError) || error instanceof ConflictingMessageError) throw error;
      }
    }
    throw new RangeError('No complete watermark found');
  }

  return {
    embedStripe,
    embed: (image: RgbaImage, bits: Uint8Array) => embedStripe(image, bits, 0, image.height),
    extract,
  };
}

export const { embed, embedStripe, extract } = bindKernel(js);
