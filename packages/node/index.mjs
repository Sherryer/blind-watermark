import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import * as js from '@watermark/core';
import { bytesToBits, bitsToBytes } from '@watermark/core';
import { createWasmEngine } from '@watermark/core/wasm';

let wasm;
async function load(engine) {
  if (engine === 'js') return js;
  if (engine !== 'wasm') throw new RangeError(`Unknown engine: ${engine}`);
  wasm ??= readFile(new URL(import.meta.resolve('@watermark/core/kernel.wasm')))
    .then(createWasmEngine)
    .catch(error => { wasm = undefined; throw error; });
  return wasm;
}

async function decode(input) {
  const { data, info } = await sharp(input).autoOrient().toColourspace('srgb')
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}

function payloadBits(payload) {
  if (typeof payload === 'string') {
    if (!payload.length) throw new RangeError('Payload is empty');
    return bytesToBits(Buffer.from(payload, 'utf8'));
  }
  if (payload instanceof Uint8Array) {
    if (!payload.length) throw new RangeError('Payload is empty');
    return bytesToBits(payload);
  }
  throw new TypeError('Expected a string or byte array');
}

/** Input: encoded image Buffer or local path. Output: PNG Buffer. */
export async function embed(input, payload, { engine = 'js', fastPng = false } = {}) {
  const [api, image] = await Promise.all([load(engine), decode(input)]);
  const { data, width, height } = api.embed(image, payloadBits(payload));
  return sharp(data, { raw: { width, height, channels: 4 } })
    .png(fastPng ? { compressionLevel: 0 } : {}).toBuffer();
}

export async function extract(input, { engine = 'js' } = {}) {
  const [api, image] = await Promise.all([load(engine), decode(input)]);
  return Buffer.from(bitsToBytes(api.extract(image).bits));
}
