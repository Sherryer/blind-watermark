import { readFile } from 'node:fs/promises';
import * as js from '@watermark/core';
import { createWasmEngine } from '@watermark/core/wasm';
import { asImage } from './cases.mjs';

function current(name, api) {
  return {
    name,
    embed: (data, bits) => api.embed(asImage(data), bits).data,
    extract: frames => frames.map(data => api.extract(asImage(data)).bits),
  };
}

async function wasm() {
  const bytes = await readFile(new URL(import.meta.resolve('@watermark/core/kernel.wasm')));
  return current('wasm', await createWasmEngine(bytes));
}

export async function engines(names) {
  const available = { core: () => current('core', js), wasm };
  return Promise.all(names.map(name => {
    if (!Object.hasOwn(available, name)) throw new Error(`Unknown engine: ${name}`);
    return available[name]();
  }));
}
