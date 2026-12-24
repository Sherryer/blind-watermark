import type { bindKernel } from './dist/v3.js';

export function createWasmEngine(bytes: BufferSource): Promise<ReturnType<typeof bindKernel>>;
