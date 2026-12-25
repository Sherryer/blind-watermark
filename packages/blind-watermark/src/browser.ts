import * as js from '@watermark/core';
import { bitsToBytes, capacity as coreCapacity } from '@watermark/core';
import { createWasmEngine } from '@watermark/core/wasm';
import { engineName, maskBits, passwordMask, payloadBits, type EngineName, type Payload } from './payload.js';
import { fastPng } from './png.js';

export type { EngineName, Payload };

export function capacity(width: number, height: number) {
  return coreCapacity(width, height);
}

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export type ImageSource = Blob | ImageData | ImageBitmap | HTMLImageElement | RgbaImage;

export interface BrowserOptions {
  engine?: EngineName;
  fastPng?: boolean;
  /** Optional obfuscation, not encryption. 4–8 ASCII letters/digits, case-sensitive. Wrong passwords are not detected. */
  password?: string;
}

interface Kernel {
  embed(image: RgbaImage, bits: Uint8Array): RgbaImage;
  extract(image: RgbaImage): { bits: Uint8Array };
}

let wasm: Promise<Kernel> | undefined;

async function load(engine: EngineName): Promise<Kernel> {
  if (engine === 'js') return js;
  wasm ??= fetch(new URL('./watermark.wasm', import.meta.url))
    .then(response => {
      if (!response.ok) throw new Error(`WASM load failed: HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .then(createWasmEngine)
    .catch(error => {
      wasm = undefined;
      throw error;
    });
  return wasm;
}

function isRaw(image: ImageSource): image is RgbaImage {
  return typeof image === 'object' && image !== null && 'data' in image
    && (image.data instanceof Uint8Array || image.data instanceof Uint8ClampedArray);
}

async function readImage(source: ImageSource): Promise<RgbaImage> {
  if (isRaw(source)) return { width: source.width, height: source.height, data: source.data };
  if (typeof createImageBitmap !== 'function') {
    throw new Error('Image decoding requires createImageBitmap');
  }
  const bitmap = source instanceof ImageBitmap ? source : await createImageBitmap(source);
  try {
    const canvas = typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(bitmap.width, bitmap.height)
      : Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Unable to read image pixels');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  } finally {
    if (!(source instanceof ImageBitmap)) bitmap.close();
  }
}

function clamped(data: Uint8Array | Uint8ClampedArray) {
  const copy = new Uint8ClampedArray(data.length);
  copy.set(data);
  return copy;
}

async function writePng(image: RgbaImage, fast: boolean): Promise<Blob> {
  if (fast) return fastPng(image);
  const pixels = new ImageData(clamped(image.data), image.width, image.height);
  if (typeof OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to encode PNG');
    ctx.putImageData(pixels, 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
  }
  const canvas = Object.assign(document.createElement('canvas'), {
    width: image.width, height: image.height,
  });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to encode PNG');
  ctx.putImageData(pixels, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Unable to encode PNG')), 'image/png');
  });
}

/** Embed payload into an image and return a PNG Blob. */
export async function embed(image: ImageSource, payload: Payload, options: BrowserOptions = {}): Promise<Blob> {
  const mask = await passwordMask(options.password);
  const api = await load(engineName(options.engine));
  const marked = api.embed(await readImage(image), maskBits(payloadBits(payload), mask));
  return writePng(marked, options.fastPng === true);
}

/** Extract payload bytes from a watermarked image. */
export async function extract(image: ImageSource, options: BrowserOptions = {}): Promise<Uint8Array> {
  const mask = await passwordMask(options.password);
  const api = await load(engineName(options.engine));
  return bitsToBytes(maskBits(api.extract(await readImage(image)).bits, mask));
}
