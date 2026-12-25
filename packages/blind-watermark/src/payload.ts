import { bytesToBits } from '@watermark/core';

export type Payload = string | Uint8Array;

export function validPassword(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]{4,8}$/.test(value);
}

// A deterministic mask for casual obfuscation only. There is no password
// verifier in the image. Keep this input stable across all 3.x readers.
export async function passwordMask(password?: string): Promise<Uint8Array | undefined> {
  if (password === undefined) return undefined;
  if (!validPassword(password)) throw new RangeError('Expected 4–8 ASCII letters or digits for password');
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Watermark passwords require Web Crypto (HTTPS or localhost)');
  const input = new TextEncoder().encode(`blind-watermark:mask:v1:${password}`);
  return bytesToBits(new Uint8Array(await subtle.digest('SHA-512', input)));
}

// The core owns capacity. Only future payloads longer than one mask wrap.
export function maskBits(bits: Uint8Array, mask?: Uint8Array): Uint8Array {
  if (!mask) return bits;
  if (!mask.length) throw new RangeError('Mask is empty');
  return bits.map((bit, i) => bit ^ mask[i % mask.length]);
}

export function payloadBits(payload: Payload): Uint8Array {
  if (typeof payload === 'string') {
    if (!payload.length) throw new RangeError('Payload is empty');
    return bytesToBits(new TextEncoder().encode(payload));
  }
  if (payload instanceof Uint8Array) {
    if (!payload.length) throw new RangeError('Payload is empty');
    return bytesToBits(payload);
  }
  throw new TypeError('Expected a string or byte array');
}

export type EngineName = 'js' | 'wasm';

export function engineName(engine: EngineName | undefined): EngineName {
  if (engine === undefined || engine === 'wasm' || engine === 'js') return engine ?? 'wasm';
  throw new RangeError(`Unknown engine: ${engine}`);
}
