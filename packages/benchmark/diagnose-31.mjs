// Temporary read-only diagnosis of official 3.1 blind extract failures.
// Does not change extract() behaviour. Skip missing fixture files.
import { existsSync } from 'node:fs';
import sharp from 'sharp';
import { embed, extract } from '@watermark/core';
import { asImage, payload, rgba, root, side } from './cases.mjs';
import { readAligned } from '../core/dist/experimental/geometry.js';
import { estimatePerspectiveGrid } from '../core/dist/experimental/perspective.js';
import { estimateAffineGrid, estimateGrid } from '../core/dist/experimental/spectrum.js';
import { readGrid, selectMessage } from '../core/dist/experimental/periodic.js';
import { rankChroma } from '../core/dist/experimental/chroma.js';
import { decodeFrame, MARKERS } from '../core/dist/experimental/channel.js';
import { readVotes } from '../core/dist/chroma-kernel.js';
import { TILE, columns } from '../core/dist/layout.js';

const length = 512;
const jpegQualityDefault = 90;
const cropLeft = 51, cropTop = 79, cropSize = 384;
const cropDx = cropLeft % TILE, cropDy = cropTop % TILE;

function random(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

function synthetic(pixel) {
  const data = Buffer.alloc(side * side * 4);
  for (let i = 0; i < side * side; i++) {
    const [r, g = r, b = r, a = 255] = pixel(i % side, Math.floor(i / side));
    data.set([r, g, b, a], 4 * i);
  }
  return data;
}

async function loadFixtures(full) {
  const images = new Map();
  const skipped = [];
  for (const [name, path] of Object.entries({
    origin: 'origin.png', lenna: 'Lenna.jpeg', photo: 'tools/examplePic.jpeg', screenshot: 'example.png',
  })) {
    if (!existsSync(root + path)) {
      skipped.push(path);
      continue;
    }
    const image = sharp(root + path).resize(side, side, { fit: 'fill' }).ensureAlpha();
    images.set(name, await image.raw().toBuffer());
    if (full) {
      for (const [variant, edit] of [
        ['gray', i => i.modulate({ saturation: 0 })], ['dark', i => i.modulate({ brightness: 0.45 })],
        ['light', i => i.modulate({ brightness: 1.6 })], ['blur', i => i.blur(2)],
        ['contrast', i => i.linear(1.5, -64)],
      ]) images.set(`${name}-${variant}`, await edit(image.clone()).raw().toBuffer());
    }
  }
  const lines = Array.from({ length: 16 }, (_, i) =>
    `<text x="12" y="${30 * i + 36}" font-size="23">Example 0123456789 / Watermark</text>`).join('');
  images.set('document', await rgba(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="white"/>${lines}</svg>`)));
  images.set('gradient', synthetic(x => [x >> 1]));
  if (full) {
    for (const value of [0, 128, 255]) images.set(`solid-${value}`, synthetic(() => [value]));
    images.set('checker', synthetic((x, y) => [((x >> 3) ^ (y >> 3)) & 1 ? 255 : 0]));
    images.set('alpha', synthetic((x, y) => [x >> 1, y >> 1, 180, x >> 1]));
    const next = random(42);
    images.set('texture', synthetic(() => [Math.floor(next() * 256)]));
  }
  return { images, skipped };
}

const shiftX = 7.31, shiftY = -12.73;
const perspectiveCases = [
  { name: 'vertical', gx: 0, gy: 0.12 },
  { name: 'horizontal', gx: 0.22, gy: 0 },
  { name: 'rotated', gx: -0.13, gy: 0.14, angle: 27.3 },
  { name: 'cropped', gx: 0.12, gy: -0.16, angle: -63.4, sx: 1.15, sy: 0.9, width: 400, height: 368 },
];

function warp(image, { gx, gy, angle = 0, sx = 1, sy = 1, width = side, height = side }) {
  const data = new Uint8ClampedArray(width * height * 4);
  const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
  for (let i = 0; i < width * height; i++) {
    const x = i % width - width / 2 + 0.5, y = Math.floor(i / width) - height / 2 + 0.5;
    const d = 1 + (gx * x + gy * y) / side;
    const u = (cos * x + sin * y) / (sx * d) + side / 2 + shiftX;
    const v = (cos * y - sin * x) / (sy * d) + side / 2 + shiftY;
    if (u < 0 || v < 0 || u >= side - 1 || v >= side - 1) {
      data[i * 4 + 3] = 255;
      continue;
    }
    const ix = Math.floor(u), iy = Math.floor(v), fx = u - ix, fy = v - iy;
    for (let c = 0; c < 4; c++) {
      const a = (iy * side + ix) * 4 + c, b = a + side * 4;
      data[i * 4 + c] = (1 - fy) * ((1 - fx) * image.data[a] + fx * image.data[a + 4]) +
        fy * ((1 - fx) * image.data[b] + fx * image.data[b + 4]);
    }
  }
  return { width, height, data };
}

function groundTruth({ width, height }, { gx, gy, angle = 0, sx = 1, sy = 1 }) {
  const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
  const phase = shift => shift + 0.5 - 8 * Math.round((shift + 0.5) / 8);
  return { x: (width - 1) / 2, y: (height - 1) / 2, g: gx / side, h: gy / side,
    a: cos * sx, b: sin * sx, c: -sin * sy, d: cos * sy, offsetX: phase(shiftX), offsetY: phase(shiftY) };
}

async function jpeg(image, quality) {
  const compressed = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
    .jpeg({ quality, chromaSubsampling: '4:2:0' }).toBuffer();
  return { width: image.width, height: image.height, data: await rgba(compressed) };
}

function windowOf({ data, width }, left, top, size) {
  const pixels = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    const start = ((top + row) * width + left) * 4;
    pixels.set(data.subarray(start, start + size * 4), row * size * 4);
  }
  return { data: pixels, width: size, height: size };
}

function sameBits(a, b) {
  return a && b && a.length === b.length && a.every((bit, i) => bit === b[i]);
}

function tryCall(fn) {
  try {
    return { ok: true, value: fn() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error), type: error?.constructor?.name };
  }
}

function officialExtract(image) {
  const result = tryCall(() => extract(image).bits);
  if (!result.ok) return { recovered: false, error: result.error };
  return { recovered: true, bits: result.value };
}

function clamped(image) {
  return image.data instanceof Uint8ClampedArray ? image.data
    : new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.byteLength);
}

// Mirror of periodic.ts layout(); used only to inspect marker lock vs FEC.
function layout(period) {
  let state = 0x51ed270b ^ period;
  function next() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  }
  const cells = Uint16Array.from({ length: period * period }, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  const flip = Uint8Array.from(cells, () => +(next() < 0.5));
  return { side: period, cells, flip };
}
const layouts = [layout(16), layout(32)];

function inspectVotes(votes, cols, rows, turns = 1) {
  const report = {
    markerLocked: false, bestMarker: -Infinity, peaks: 0, fecTried: 0, fecOk: 0, decodedBits: null,
  };
  for (let turn = 0; turn < turns; turn++) {
    if (turn) {
      const rotated = new Float64Array(votes.length);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) rotated[x * rows + rows - y - 1] = votes[y * cols + x];
      }
      votes = rotated;
      [cols, rows] = [rows, cols];
    }
    for (const frame of layouts) {
      const { side: period, cells, flip } = frame;
      if (Math.min(cols, rows) < period) continue;
      const folded = new Float64Array(cells.length);
      const count = new Uint32Array(cells.length);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const cell = (y % period) * period + x % period;
          const vote = votes[y * cols + x];
          if (Number.isNaN(vote)) continue;
          folded[cell] += vote;
          count[cell]++;
        }
      }
      let missing = 0;
      for (let i = 0; i < folded.length; i++) {
        if (!count[i]) missing++;
        else folded[i] /= count[i];
      }
      if (missing > cells.length / 5) continue;
      function score(origin, i) {
        const ox = origin % period, oy = Math.floor(origin / period);
        const x = (cells[i] % period + ox) % period;
        const y = (Math.floor(cells[i] / period) + oy) % period;
        return folded[y * period + x] * (flip[i] ? -1 : 1);
      }
      const peaks = [];
      for (let origin = 0; origin < cells.length; origin++) {
        let strength = 0;
        for (let i = 0; i < MARKERS; i++) strength += score(origin, i);
        if (strength > report.bestMarker) report.bestMarker = strength;
        if (strength >= MARKERS * 0.2) peaks.push({ strength, origin });
      }
      if (peaks.length) report.markerLocked = true;
      peaks.sort((a, b) => b.strength - a.strength);
      report.peaks += peaks.length;
      for (const { origin } of peaks.slice(0, 2)) {
        report.fecTried++;
        const candidate = decodeFrame(Float64Array.from(cells, (_, i) => score(origin, i)));
        if (candidate) {
          report.fecOk++;
          report.decodedBits = candidate.bits;
        }
      }
    }
  }
  return report;
}

function readKnownCrop(image, dx, dy) {
  const data = clamped(image);
  const votes = readVotes(data, image.width, image.height, dx, dy);
  const cols = columns(image.width - dx), rows = columns(image.height - dy);
  const inspect = inspectVotes(votes, cols, rows, 1);
  const messages = [...readGrid(votes, cols, rows, 1, 'fec')];
  let bits = null, error = null;
  try {
    bits = selectMessage(messages);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  return { bits, error, inspect, cols, rows };
}

function emptyBucket() {
  return {
    samples: 0, recovered: 0, A: 0, B: 0, wrong: 0,
    oracleOk: 0, oracleFail: 0, oracleOkBlindFail: 0,
    locator: { perspective: 0, affine: 0, grid: 0, none: 0 },
    crop: { truePhaseRanked: 0, markerLockKnown: 0, fecOkKnown: 0, markerLockRanked: 0, anyPhaseOk: 0 },
    failures: [],
  };
}

function recordFailure(bucket, example) {
  bucket.failures.push(example);
}

function classifyPerspective(name, test, received, bits) {
  const official = officialExtract(received);
  if (official.recovered && sameBits(official.bits, bits)) {
    return { class: 'recovered', officialError: null };
  }
  const officialError = official.recovered ? 'wrong bits' : official.error;
  const locators = {};
  for (const [label, fn] of [
    ['perspective', () => estimatePerspectiveGrid(received, 16)],
    ['affine', () => estimateAffineGrid(received, 16)],
    ['grid', () => estimateGrid(received, 'pilot', 16)],
  ]) {
    const attempt = tryCall(fn);
    locators[label] = attempt.ok ? { ok: true, grid: attempt.value } : { ok: false, error: attempt.error };
  }
  let klass, payloadError = null;
  if (!locators.perspective.ok) {
    klass = 'A';
  } else {
    const aligned = tryCall(() => readAligned(received, locators.perspective.grid, 'fec', 'chroma'));
    if (aligned.ok && sameBits(aligned.value, bits)) {
      // Locator + aligned read succeeded even though official extract failed.
      klass = 'A';
      payloadError = 'perspective aligned recovered but official extract failed';
    } else {
      klass = 'B';
      payloadError = aligned.ok ? 'wrong bits' : aligned.error;
    }
  }
  const oracle = tryCall(() => readAligned(received, groundTruth(received, test), 'fec', 'chroma'));
  const oracleOk = oracle.ok && sameBits(oracle.value, bits);
  return {
    class: official.recovered ? 'wrong' : klass,
    officialError,
    payloadError,
    locators: {
      perspective: locators.perspective.ok,
      affine: locators.affine.ok,
      grid: locators.grid.ok,
      perspectiveError: locators.perspective.ok ? null : locators.perspective.error,
      affineError: locators.affine.ok ? null : locators.affine.error,
      gridError: locators.grid.ok ? null : locators.grid.error,
    },
    oracleOk,
    oracleError: oracleOk ? null : (oracle.ok ? 'wrong bits' : oracle.error),
    name, testName: test.name,
  };
}

function classifyCrop(name, received, bits, quality) {
  const official = officialExtract(received);
  if (official.recovered && sameBits(official.bits, bits)) {
    return { class: 'recovered', officialError: null };
  }
  const officialError = official.recovered ? 'wrong bits' : official.error;
  const data = clamped(received);
  const ranked = rankChroma(data, received.width, received.height);
  const truePhaseRanked = ranked.some(p => p.dx === cropDx && p.dy === cropDy);
  const rankedInspect = ranked.map(({ dx, dy, strength }) => {
    const votes = readVotes(data, received.width, received.height, dx, dy);
    const inspect = inspectVotes(votes, columns(received.width - dx), columns(received.height - dy), 1);
    return { dx, dy, strength, markerLocked: inspect.markerLocked, fecOk: inspect.fecOk, bestMarker: inspect.bestMarker };
  });
  const markerLockRanked = rankedInspect.some(p => p.markerLocked);
  const oracle = readKnownCrop(received, cropDx, cropDy);
  const oracleOk = !!sameBits(oracle.bits, bits);
  let anyPhaseOk = oracleOk, bestPhase = oracleOk ? { dx: cropDx, dy: cropDy } : null;
  if (!oracleOk) {
    for (let dy = 0; dy < TILE && !anyPhaseOk; dy++) {
      for (let dx = 0; dx < TILE; dx++) {
        if (dx === cropDx && dy === cropDy) continue;
        const trial = readKnownCrop(received, dx, dy);
        if (sameBits(trial.bits, bits)) {
          anyPhaseOk = true;
          bestPhase = { dx, dy };
          break;
        }
      }
    }
  }
  let klass;
  if (oracleOk && !truePhaseRanked) klass = 'A';
  else if (oracle.inspect.markerLocked && !oracleOk) klass = 'B';
  else if (!oracle.inspect.markerLocked) klass = 'A';
  else if (truePhaseRanked && !oracleOk) klass = 'B';
  else klass = markerLockRanked ? 'B' : 'A';
  return {
    class: official.recovered ? 'wrong' : klass,
    officialError,
    truePhaseRanked,
    ranked: rankedInspect,
    markerLockRanked,
    oracleOk,
    anyPhaseOk,
    bestPhase,
    oracleError: oracle.error,
    knownInspect: {
      markerLocked: oracle.inspect.markerLocked,
      bestMarker: oracle.inspect.bestMarker,
      fecTried: oracle.inspect.fecTried,
      fecOk: oracle.inspect.fecOk,
    },
    name, quality,
  };
}

function tallyPerspective(bucket, result) {
  bucket.samples++;
  if (result.class === 'recovered') {
    bucket.recovered++;
    return;
  }
  if (result.class === 'wrong') bucket.wrong++;
  else if (result.class === 'A') bucket.A++;
  else bucket.B++;
  if (result.oracleOk) {
    bucket.oracleOk++;
    bucket.oracleOkBlindFail++;
  } else bucket.oracleFail++;
  if (result.locators?.perspective) bucket.locator.perspective++;
  else if (result.locators?.affine) bucket.locator.affine++;
  else if (result.locators?.grid) bucket.locator.grid++;
  else bucket.locator.none++;
  recordFailure(bucket, result);
}

function tallyCrop(bucket, result) {
  bucket.samples++;
  if (result.class === 'recovered') {
    bucket.recovered++;
    return;
  }
  if (result.class === 'wrong') bucket.wrong++;
  else if (result.class === 'A') bucket.A++;
  else bucket.B++;
  if (result.oracleOk) {
    bucket.oracleOk++;
    bucket.oracleOkBlindFail++;
  } else bucket.oracleFail++;
  if (result.truePhaseRanked) bucket.crop.truePhaseRanked++;
  if (result.knownInspect?.markerLocked) bucket.crop.markerLockKnown++;
  if (result.knownInspect?.fecOk) bucket.crop.fecOkKnown++;
  if (result.markerLockRanked) bucket.crop.markerLockRanked++;
  if (result.anyPhaseOk) bucket.crop.anyPhaseOk++;
  recordFailure(bucket, result);
}

const { images, skipped } = await loadFixtures(true);
console.log(JSON.stringify({
  inputs: images.size, names: [...images.keys()], skipped, length, cropDx, cropDy,
}, null, 2));

const perspective = emptyBucket();
const perspectiveByCase = Object.fromEntries(perspectiveCases.map(c => [c.name, emptyBucket()]));
const crop90 = emptyBucket();
const crop80 = emptyBucket();
const cropPlain = emptyBucket();

let seed = 0;
for (const [name, source] of images) {
  const bits = payload(length, 7913 + seed, 'random');
  const image = asImage(source);
  const marked = embed(image, bits);
  process.stderr.write(`input ${seed + 1}/${images.size} ${name}\n`);

  for (const test of perspectiveCases) {
    const received = await jpeg(warp(marked, test), jpegQualityDefault);
    const result = classifyPerspective(name, test, received, bits);
    tallyPerspective(perspective, result);
    tallyPerspective(perspectiveByCase[test.name], result);
  }

  const cropBits = payload(length, 41 + seed + 1, 'random');
  const cropMarked = embed(image, cropBits);
  const cropped = windowOf(cropMarked, cropLeft, cropTop, cropSize);
  tallyCrop(cropPlain, classifyCrop(name, cropped, cropBits, 'none'));
  for (const [quality, bucket] of [[90, crop90], [80, crop80]]) {
    tallyCrop(bucket, classifyCrop(name, await jpeg(cropped, quality), cropBits, quality));
  }
  seed++;
}

function summarize(bucket) {
  const { failures, ...counts } = bucket;
  const oracleAmongFail = { ok: 0, fail: 0 };
  for (const failure of failures) {
    if (failure.oracleOk) oracleAmongFail.ok++;
    else oracleAmongFail.fail++;
  }
  return { ...counts, oracleAmongFail, failures };
}

const report = {
  perspectiveJpeg90: summarize(perspective),
  perspectiveByCase: Object.fromEntries(Object.entries(perspectiveByCase).map(([k, v]) => [k, summarize(v)])),
  cropPlain: summarize(cropPlain),
  cropJpeg90: summarize(crop90),
  cropJpeg80: summarize(crop80),
};
console.log(JSON.stringify(report, null, 2));
