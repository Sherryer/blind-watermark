import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
await mkdir(dist, { recursive: true });

const shared = {
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  logLevel: 'info',
};

await esbuild.build({
  ...shared,
  entryPoints: [join(root, 'src/browser.ts')],
  outfile: join(dist, 'browser.js'),
});

await esbuild.build({
  ...shared,
  platform: 'node',
  entryPoints: [join(root, 'src/node.ts')],
  outfile: join(dist, 'node.js'),
  external: ['sharp', 'node:fs/promises'],
});

await copyFile(join(root, '../core/dist/watermark.wasm'), join(dist, 'watermark.wasm'));
