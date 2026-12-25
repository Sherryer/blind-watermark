import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));

test('npm pack includes only the published runtime files', async () => {
  const { stdout } = await exec('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root });
  const files = JSON.parse(stdout)[0].files.map(file => file.path).sort();
  assert.deepEqual(files, [
    'CHANGELOG.md',
    'LICENSE',
    'README.md',
    'README.zh-CN.md',
    'dist/browser.d.ts',
    'dist/browser.js',
    'dist/node.d.ts',
    'dist/node.js',
    'dist/payload.d.ts',
    'dist/png.d.ts',
    'dist/watermark.wasm',
    'package.json',
  ]);
});
