import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean' } } });
const dryRun = values['dry-run'] || process.env.npm_config_dry_run === 'true';
const expected = [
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
];

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function read(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || '');
    process.exit(result.status ?? 1);
  }
  return result.stdout;
}

const pkg = JSON.parse(readFileSync(join(root, 'packages/blind-watermark/package.json'), 'utf8'));
if (pkg.name !== 'blind-watermark') {
  console.error(`发布包名不正确：${pkg.name}`);
  process.exit(1);
}

const registry = pkg.publishConfig?.registry;
if (registry !== 'https://registry.npmjs.org/') throw new Error('发布目标必须是 npm 官方源');
const publish = ['publish', '-w', pkg.name, '--registry', registry];
console.log(`准备发布 ${pkg.name}@${pkg.version} → ${registry}`);
console.log('1/4 运行测试并构建');
run('npm', ['test']);

console.log('2/4 检查打包文件');
const packed = JSON.parse(read('npm', ['pack', '-w', 'blind-watermark', '--dry-run', '--json', '--ignore-scripts']));
const files = packed[0].files.map(file => file.path).sort();
if (files.join('\n') !== expected.join('\n')) {
  console.error('打包文件与预期不一致：');
  console.error(files.join('\n'));
  process.exit(1);
}

if (!dryRun) {
  const who = spawnSync('npm', ['whoami', '--registry', registry], { cwd: root, encoding: 'utf8' });
  if (who.status !== 0) {
    console.error(`无法确认 npm 账号。请检查网络或执行 npm login --registry=${registry} 后重试。`);
    process.exit(1);
  }
  console.log(`当前 npm 账号：${who.stdout.trim()}`);
}

console.log(dryRun ? '3/4 预览发布内容' : '3/4 预览发布内容后正式发布');
run('npm', [...publish, '--dry-run']);

if (dryRun) {
  console.log('dry-run 完成，没有真正发布。');
  process.exit(0);
}

console.log('4/4 发布到 npm');
run('npm', publish);
console.log(`已发布 ${pkg.name}@${pkg.version}`);
