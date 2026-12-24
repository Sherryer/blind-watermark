import { bindKernel } from './dist/v3.js';
import { instantiate } from './dist/watermark.js';

// The caller supplies bytes, so the generated bindings need neither browser
// URL detection nor a Node filesystem shim. Await once per worker.
export async function createWasmEngine(bytes) {
  const module = await WebAssembly.compile(bytes);
  const wasm = await instantiate(module);
  // The raw bindings copy the return value out before we collect the frame.
  // With the minimal runtime no GC barriers are needed in the per-tile loop.
  const frame = fn => (...args) => {
    try { return fn(...args); }
    finally { wasm.__collect(); }
  };
  return bindKernel({
    writeFrame: frame(wasm.writeFrame),
    readVotes: frame(wasm.readVotes),
  });
}
