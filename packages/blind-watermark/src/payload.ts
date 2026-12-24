import { bytesToBits } from '@watermark/core';

export type Payload = string | Uint8Array;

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
