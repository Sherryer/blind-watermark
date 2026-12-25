// npm run build:core && node packages/benchmark/compare-carriers.mjs [--fusion|--staged|--perf] [--smoke]
// Format-specific blind readers. Never give the extractor attack metadata.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import sharp from 'sharp';
import { packetPattern } from '../core/dist/experimental/periodic.js';
import { TILE, columns } from '../core/dist/layout.js';
import { asImage, fixtures, payload, rgba, side, warp } from './cases.mjs';
import { compare, quality } from './metrics.mjs';
import { carriers, experimental } from './carriers.mjs';
import { readHybrid, readStaged } from './fusion.mjs';

// Workers have their own argv. Explicitly propagate the benchmark mode.
const smoke = isMainThread ? process.argv.includes('--smoke') : workerData.smoke;
const fusion = isMainThread ? process.argv.includes('--fusion') : workerData.fusion;
const staged = isMainThread ? process.argv.includes('--staged') : workerData.staged;
const perf = isMainThread && process.argv.includes('--perf');
if (Number(fusion) + Number(staged) + Number(perf) > 1) {
  throw new Error('Use --fusion, --staged or --perf separately');
}
// Choose by pooled RGB error on seed 42 before testing recovery. Align both
// luminance extremes to a quantization centre. C7 is the previous writer.
const allocations = {
  C4: experimental(4, 255 / 75), C5: experimental(5, 255 / 79),
  C6: experimental(6, 255 / 81), C7: carriers.hybrid,
  C8: experimental(8, 255 / 99), C9: experimental(9, 255 / 115),
  C10: experimental(10, 255 / 150),
};
const formats = staged ? allocations : fusion ? { hybrid: carriers.hybrid } : carriers;
const length = 512, seeds = smoke ? [42] : [42, 9301];
const offsets = [[51, 79], [48, 64], [55, 75]];
const perspective = { gx: -0.13, gy: 0.14, angle: 27.3 };
const raw = ({ width, height }) => ({ width, height, channels: 4 });

async function jpeg(image, quality, chromaSubsampling = '4:2:0') {
  const bytes = await sharp(image.data, { raw: raw(image) }).jpeg({ quality, chromaSubsampling }).toBuffer();
  return { ...image, data: await rgba(bytes) };
}

function crop({ data, width }, left, top) {
  const size = 384, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const start = 4 * ((y + top) * width + left);
    pixels.set(data.subarray(start, start + 4 * size), 4 * size * y);
  }
  return { width: size, height: size, data: pixels };
}

async function* attacks(image, negative) {
  yield ['clean', image];
  for (const q of negative ? [80] : [90, 80, 70]) yield [`jpeg${q}`, await jpeg(image, q)];
  for (const [left, top] of offsets) {
    const window = crop(image, left, top);
    const primary = left === offsets[0][0] && top === offsets[0][1];
    if (primary && !negative) {
      yield ['crop', window, left, top];
      yield ['crop444q80', await jpeg(window, 80, '4:4:4'), left, top];
    }
    for (const q of negative ? [80] : [90, 80, 70]) {
      yield [`crop${q}@${left},${top}`, await jpeg(window, q), left, top];
    }
  }
  const input = sharp(image.data, { raw: raw(image) });
  const { data, info } = await input.clone().rotate(17.3).raw().toBuffer({ resolveWithObject: true });
  yield ['rotate', { data, width: info.width, height: info.height }, null];
  if (!negative) {
    const size = Math.round(side * 0.8);
    yield ['scale', { data: await input.resize(size, size).raw().toBuffer(), width: size, height: size }, null];
  }
  const tilted = warp(image, perspective);
  if (!negative) yield ['perspective', tilted, null];
  yield ['perspective90', await jpeg(tilted, 90), null];
}

// Post-hoc diagnostics only. These numbers are never used to choose a phase.
function signAccuracy(api, frame, { pattern, side: period }, left, top) {
  const dx = (TILE - left % TILE) % TILE, dy = (TILE - top % TILE) % TILE;
  const votes = api.votes(frame, dx, dy), cols = columns(frame.width - dx);
  let hits = 0;
  for (let i = 0; i < votes.length; i++) {
    const x = (left + dx) / TILE + i % cols, y = (top + dy) / TILE + Math.floor(i / cols);
    const bit = pattern[(y % period) * period + x % period];
    if (votes[i] * (bit ? 1 : -1) > 0) hits++;
  }
  return hits / votes.length;
}

async function measure(api, image, bits) {
  const pattern = !fusion && !staged && bits && packetPattern(bits, 'fec');
  const tests = {};
  for await (const [name, frame, left = 0, top = 0] of attacks(image, !bits)) {
    const start = performance.now();
    if (staged) {
      const { bits: decoded, conflict, stage } = readStaged(frame, api.format);
      const ms = performance.now() - start;
      const status = conflict ? 'conflict' : !decoded ? 'rejected'
        : bits && compare(bits, decoded).ok ? 'exact' : 'wrong';
      tests[name] = { status, stage, ms };
      continue;
    }
    if (fusion) {
      const outputs = readHybrid(frame);
      const ms = performance.now() - start;
      const readers = {};
      for (const [mode, { bits: decoded, conflict, stage, weight }] of Object.entries(outputs)) {
        const status = conflict ? 'conflict' : !decoded ? 'rejected'
          : bits && compare(bits, decoded).ok ? 'exact' : 'wrong';
        readers[mode] = { status, stage, weight };
      }
      tests[name] = { readers, ms };
      continue;
    }
    let decoded;
    try {
      decoded = api.read(frame);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    const ms = performance.now() - start;
    const status = !decoded ? 'rejected' : bits && compare(bits, decoded).ok ? 'exact' : 'wrong';
    const accuracy = bits && left !== null ? signAccuracy(api, frame, pattern, left, top) : undefined;
    tests[name] = { status, ms, accuracy };
  }
  return tests;
}

async function run({ mode, base, part, parts }) {
  const skipped = [];
  const inputs = await fixtures(true, { onMissing: path => skipped.push(path) });
  const api = formats[mode], records = [];
  let index = 0;
  for (const [name, source] of inputs) {
    const seed = base + index++;
    if (smoke && !['origin', 'solid-255'].includes(name)) continue;
    if ((index - 1) % parts !== part) continue;
    const bits = payload(length, seed, 'random'), image = asImage(source);
    const start = performance.now();
    const marked = api.embed(image, bits);
    const embedMs = performance.now() - start;
    const metrics = quality(source, marked.data, side);
    if (metrics.alphaChanges) throw new Error(`Alpha changed: ${mode}/${name}`);
    const tests = await measure(api, marked, bits);
    // Unmarked images have no seed: test each only once per reader.
    const negatives = base === seeds[0] ? await measure(api, image) : undefined;
    records.push({ name, seed, base, metrics, embedMs, tests, negatives });
  }
  return { mode, base, part, skipped, records };
}

const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
function median(a) {
  a.sort((x, y) => x - y);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
}

// Isolate latency from worker contention. Rotate the order on each frame,
// warm up with the first seed and check every output outside the timed region.
async function cleanLatency() {
  const records = [], skipped = [];
  const inputs = await fixtures(true, { onMissing: path => skipped.push(path) });
  const readers = [
    ['fixed', carriers.hybrid.read],
    ['combined', image => readHybrid(image).combined.bits],
    ['staged', image => readStaged(image).bits],
  ];
  let order = 0;
  for (const [round, base] of [seeds[0], ...seeds].entries()) {
    let index = 0;
    for (const [name, source] of inputs) {
      const seed = base + index++;
      if (smoke && !['origin', 'solid-255'].includes(name)) continue;
      const bits = payload(length, seed, 'random');
      const image = carriers.hybrid.embed(asImage(source), bits), ms = {};
      for (let i = 0; i < readers.length; i++) {
        const [key, read] = readers[(order + i) % readers.length];
        const start = performance.now();
        const decoded = read(image);
        ms[key] = performance.now() - start;
        if (!decoded || !compare(bits, decoded).ok) throw new Error(`${key} failed on ${name}/${seed}`);
      }
      order++;
      if (round) records.push({ name, seed, ms });
    }
  }
  const summary = {};
  for (const [key] of readers) {
    const times = records.map(r => r.ms[key]);
    const medianMs = median(times); // sorts in place
    summary[key] = { n: times.length, medianMs, p95Ms: times[Math.ceil(times.length * 0.95) - 1], maxMs: times.at(-1) };
  }
  return { node: process.version, format: carriers.hybrid.format, length, seeds, skipped, summary, records };
}

function summarize(records) {
  const tests = {}, negatives = [];
  for (const row of records) {
    for (const [test, result] of Object.entries(row.tests)) (tests[test] ??= []).push(result);
    if (row.negatives) negatives.push(...Object.values(row.negatives));
  }
  const count = a => ({
    n: a.length, exact: a.filter(r => r.status === 'exact').length,
    wrong: a.filter(r => r.status === 'wrong').length, medianMs: median(a.map(r => r.ms)),
    ...(staged && {
      conflicts: a.filter(r => r.status === 'conflict').length,
      stages: Object.fromEntries(['direct', 'crop', 'geometry', 'exhausted'].map(k =>
        [k, a.filter(r => r.stage === k).length])),
    }),
    accuracy: a[0].accuracy === undefined ? undefined : mean(a.map(r => r.accuracy)),
  });
  return {
    n: records.length,
    psnr: -10 * Math.log10(mean(records.map(r => 10 ** (-r.metrics.psnr / 10)))),
    ssim: mean(records.map(r => r.metrics.ssim)),
    peak: Math.max(...records.map(r => r.metrics.peak)),
    embedMedianMs: median(records.map(r => r.embedMs)),
    ...(staged && { all: count(Object.values(tests).flat()) }),
    crops420: Object.fromEntries([90, 80, 70].map(q => [
      q, count(offsets.flatMap(([x, y]) => tests[`crop${q}@${x},${y}`])),
    ])),
    tests: Object.fromEntries(Object.entries(tests).map(([name, results]) => [name, count(results)])),
    negatives: count(negatives),
  };
}

function summarizeFusion(records) {
  const tests = {}, negatives = [];
  for (const row of records) {
    for (const [test, result] of Object.entries(row.tests)) (tests[test] ??= []).push(result.readers);
    for (const result of Object.values(row.negatives ?? {})) negatives.push(result.readers);
  }
  function count(samples) {
    const modes = Object.keys(samples[0]);
    const counts = status => Object.fromEntries(modes.map(m => [m, samples.filter(r => r[m].status === status).length]));
    const ok = (r, m) => r[m].status === 'exact';
    return {
      n: samples.length, exact: counts('exact'), wrong: counts('wrong'), conflicts: counts('conflict'),
      independentGain: samples.filter(r => !ok(r, 'fixed') && ok(r, 'independent') && ok(r, 'combined')).length,
      adaptiveOnly: samples.filter(r => !ok(r, 'fixed') && !ok(r, 'independent') && ok(r, 'combined')).length,
      lost: samples.filter(r => ok(r, 'fixed') && !ok(r, 'combined')).length,
    };
  }
  return {
    all: count(Object.values(tests).flat()), negatives: count(negatives),
    crops420: Object.fromEntries([90, 80, 70].map(q => [
      q, count(offsets.flatMap(([x, y]) => tests[`crop${q}@${x},${y}`])),
    ])),
    tests: Object.fromEntries(Object.entries(tests).map(([k, v]) => [k, count(v)])),
  };
}

function dispatch(task) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { ...task, smoke, fusion, staged } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => { if (code) reject(new Error(`Worker exited with ${code}`)); });
  });
}

if (!isMainThread) {
  parentPort.postMessage(await run(workerData));
} else if (perf) {
  const data = await cleanLatency();
  const file = join(mkdtempSync(join(tmpdir(), 'watermark-perf-')), 'latency.json');
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  console.log(file, data.summary);
} else {
  const prefix = staged ? 'staged' : fusion ? 'fusion' : 'carriers';
  const directory = mkdtempSync(join(tmpdir(), `watermark-${prefix}-`));
  const modes = Object.keys(formats);
  const parts = smoke ? 1 : fusion ? 4 : staged ? 2 : 1;
  const queue = seeds.flatMap(base => Array.from({ length: parts }, (_, part) =>
    modes.map(mode => ({ mode, base, part, parts }))).flat());
  const jobs = Math.min(availableParallelism(), queue.length, 8);
  const settings = { length, seeds, offsets, perspective, jobs, parts, smoke, fusion, staged, node: process.version,
    ignoreBlackInAlignedLuma: true,
    sharp: sharp.versions, formats: Object.fromEntries(modes.map(k => [k, formats[k].format])) };
  const save = (file, data) => writeFileSync(join(directory, file), JSON.stringify(data, null, 2) + '\n');
  console.log(directory);
  save('settings.json', settings);
  const all = [];
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (queue.length) {
      const result = await dispatch(queue.shift());
      all.push(result);
      save(`${result.mode}-${result.base}${parts > 1 || fusion ? '-' + result.part : ''}.json`, result);
      console.log(result.mode, result.base, result.records.length, 'fixtures; skipped:', result.skipped);
    }
  }));
  const summary = {};
  for (const mode of modes) {
    const records = all.filter(r => r.mode === mode).flatMap(r => r.records);
    if (new Set(records.map(r => `${r.base}:${r.name}`)).size !== records.length) {
      throw new Error('Duplicate fixture across workers');
    }
    if (fusion) {
      const stats = summary[mode] = summarizeFusion(records);
      console.log(JSON.stringify({ all: stats.all, negatives: stats.negatives, crops420: stats.crops420 }));
      continue;
    }
    const stats = summary[mode] = summarize(records);
    if (staged) {
      console.log(mode, stats.psnr, stats.all.exact, stats.crops420[80].exact, stats.tests.perspective90.exact);
      continue;
    }
    const { tests, ...rest } = stats;
    console.log(mode, rest, Object.fromEntries(Object.entries(tests).map(([k, v]) => [k, v.exact])));
  }
  save('summary.json', summary);
}
