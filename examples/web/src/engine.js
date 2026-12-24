import * as js from '@watermark/core';
import { createWasmEngine } from '@watermark/core/wasm';
import wasmURL from '@watermark/core/kernel.wasm?url';

let wasm;
export async function engineFor(name) {
  if (name === 'js') return js;
  if (name !== 'wasm') throw new Error('未知的执行引擎');
  if (!wasm) {
    const response = await fetch(wasmURL);
    if (!response.ok) throw new Error(`WASM 加载失败：HTTP ${response.status}`);
    wasm = await createWasmEngine(await response.arrayBuffer());
  }
  return wasm;
}
