import { readFile } from 'node:fs/promises';
import * as js from '@watermark/core';
import { bitsToBytes, capacity as coreCapacity } from '@watermark/core';
import { createWasmEngine } from '@watermark/core/wasm';
import { engineName, maskBits, passwordMask, payloadBits, type EngineName, type Payload } from './payload.js';

export type { EngineName, Payload };

export function capacity(width: number, height: number) {
  return coreCapacity(width, height);
}

export interface NodeOptions {
  engine?: EngineName;
  fastPng?: boolean;
  /** Optional obfuscation, not encryption. 4–8 ASCII letters/digits, case-sensitive. Wrong passwords are not detected. */
  password?: string;
}

interface Kernel {
  embed(image: { width: number; height: number; data: Uint8Array }, bits: Uint8Array): {
    width: number; height: number; data: Uint8Array | Uint8ClampedArray;
  };
  extract(image: { width: number; height: number; data: Uint8Array }): { bits: Uint8Array };
}

type Sharp = typeof import('sharp');

let sharpModule: Promise<Sharp> | undefined;
let wasm: Promise<Kernel> | undefined;

async function sharp(): Promise<Sharp> {
  sharpModule ??= import('sharp').then(module => module.default).catch(error => {
    sharpModule = undefined;
    throw new Error('Node image support requires the sharp package', { cause: error });
  });
  return sharpModule;
}

async function load(engine: EngineName): Promise<Kernel> {
  if (engine === 'js') return js;
  wasm ??= readFile(new URL('./watermark.wasm', import.meta.url))
    .then(createWasmEngine)
    .catch(error => {
      wasm = undefined;
      throw error;
    });
  return wasm;
}

async function decode(input: Buffer | string) {
  const { data, info } = await (await sharp())(input).autoOrient().toColourspace('srgb')
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}

/** Input: encoded image Buffer or local path. Output: PNG Buffer. */
export async function embed(input: Buffer | string, payload: Payload, options: NodeOptions = {}): Promise<Buffer> {
  const mask = await passwordMask(options.password);
  const [api, image] = await Promise.all([load(engineName(options.engine)), decode(input)]);
  const marked = api.embed(image, maskBits(payloadBits(payload), mask));
  return (await sharp())(marked.data, { raw: { width: marked.width, height: marked.height, channels: 4 } })
    .png(options.fastPng ? { compressionLevel: 0 } : {}).toBuffer();
}

/** Extract payload bytes from a watermarked image. */
export async function extract(input: Buffer | string, options: NodeOptions = {}): Promise<Buffer> {
  const mask = await passwordMask(options.password);
  const [api, image] = await Promise.all([load(engineName(options.engine)), decode(input)]);
  return Buffer.from(bitsToBytes(maskBits(api.extract(image).bits, mask)));
}
