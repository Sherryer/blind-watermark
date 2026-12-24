import type { RgbaImage } from './dist/index.js';

export function createWasmEngine(bytes: BufferSource): Promise<{
  embed(image: RgbaImage, bits: Uint8Array): RgbaImage;
  embedStripe(image: RgbaImage, bits: Uint8Array, top: number, fullHeight: number): RgbaImage;
  extract(image: RgbaImage): { bits: Uint8Array; scores: Float64Array };
}>;
