// Read-only diagnosis of remaining R-G payload votes and FEC failure reasons.
// Does not change extract() behaviour. Skip missing fixture files.
import { writeFileSync, existsSync } from 'node:fs';
import sharp from 'sharp';
import { embed, extract } from '@watermark/core';
import { asImage, payload, rgba, root, side } from './cases.mjs';
import { packetPattern, readGrid, selectMessage } from '../core/dist/experimental/periodic.js';
import { decodeFrame, encodeFrame, MARKERS, capacityFor } from '../core/dist/experimental/channel.js';
import { readVotes } from '../core/dist/chroma-kernel.js';
import { TILE, columns } from '../core/dist/layout.js';

const length = 512;
const cropLeft = 51, cropTop = 79, cropSize = 384;
// Crop remainder is (left%8, top%8)=(3,7). The first complete original tile
// inside the window starts at read phase ((8-left%8)%8, (8-top%8)%8)=(5,1).
const cropDx = (TILE - cropLeft % TILE) % TILE;
const cropDy = (TILE - cropTop % TILE) % TILE;
const remainderDx = cropLeft % TILE, remainderDy = cropTop % TILE;
const outPath = '/tmp/diagnose-payload.json';

const LENGTH = 10, CHECK = 16, MEMORY = 6, STATES = 1 << MEMORY;
const OVERHEAD = LENGTH + CHECK + MEMORY;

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
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function officialExtract(image) {
  const result = tryCall(() => extract(image).bits);
  if (!result.ok) return { recovered: false, error: result.error, bits: null };
  return { recovered: true, error: null, bits: result.value };
}

function clamped(image) {
  return image.data instanceof Uint8ClampedArray ? image.data
    : new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.byteLength);
}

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

function crc16(bits) {
  let value = 0xffff;
  for (const bit of bits) {
    const feedback = (value >> 15) ^ bit;
    value = ((value << 1) & 0xffff) ^ (feedback ? 0x1021 : 0);
  }
  return value;
}

function parity(value) {
  value ^= value >> 4;
  value ^= value >> 2;
  return (value ^ (value >> 1)) & 1;
}
const first = Uint8Array.from({ length: STATES * 2 }, (_, i) => parity(i & 0o171));
const second = Uint8Array.from({ length: STATES * 2 }, (_, i) => parity(i & 0o133));

function keepSecond(step, steps, slots) {
  const omitted = 2 * steps - (slots - MARKERS);
  return Math.floor(step * omitted / steps) === Math.floor((step + 1) * omitted / steps);
}

function validLength(len, capacity) {
  return len > (capacity === 512 ? 128 : 0) && len <= capacity;
}

// Diagnostic copy of decodeFrame that reports why a candidate was rejected.
function diagnoseDecode(scores) {
  let capacity;
  try {
    capacity = capacityFor(scores.length);
  } catch {
    return { outcome: 'other', reason: 'bad-frame-size' };
  }
  const steps = capacity + OVERHEAD;
  let current = new Float64Array(STATES).fill(-Infinity), next = new Float64Array(STATES);
  current[0] = 0;
  const previous = new Uint8Array(steps * STATES);
  let pos = MARKERS;
  for (let i = 0; i < steps; i++) {
    const a = scores[pos++], b = keepSecond(i, steps, scores.length) ? scores[pos++] : 0;
    for (let state = 0; state < STATES; state++) {
      const low = state >> 1, high = low + STATES / 2;
      const delta = (first[state] ? a : -a) + (second[state] ? b : -b);
      const left = current[low] + delta, right = current[high] - delta;
      next[state] = Math.max(left, right);
      previous[i * STATES + state] = left >= right ? low : high;
    }
    [current, next] = [next, current];
  }
  const input = new Uint8Array(steps);
  let state = 0;
  for (let i = steps - 1; i >= 0; i--) {
    input[i] = state & 1;
    state = previous[i * STATES + state];
  }
  let decodedLength = 0;
  for (let i = 0; i < LENGTH; i++) decodedLength = decodedLength * 2 + input[i];
  const quality = current[0] / (scores.length - MARKERS);
  if (!validLength(decodedLength, capacity)) {
    return { outcome: 'bad-length', length: decodedLength, quality };
  }
  if (crc16(input.subarray(0, steps - MEMORY)) !== 0) {
    return { outcome: 'crc', length: decodedLength, quality };
  }
  const bits = input.slice(LENGTH, LENGTH + decodedLength);
  for (let i = decodedLength; i < capacity; i++) {
    if (input[LENGTH + i] !== bits[i % decodedLength]) {
      return { outcome: 'padding', length: decodedLength, quality };
    }
  }
  return { outcome: 'success', bits, length: decodedLength, quality };
}

function foldVotes(votes, cols, rows, frame) {
  const { side: period, cells } = frame;
  if (Math.min(cols, rows) < period) return { tooSmall: true };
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
  return { tooSmall: false, folded, count, missing, period, cells };
}

function scoreAt(folded, frame, origin, i) {
  const { side: period, cells, flip } = frame;
  const ox = origin % period, oy = Math.floor(origin / period);
  const x = (cells[i] % period + ox) % period;
  const y = (Math.floor(cells[i] / period) + oy) % period;
  return folded[y * period + x] * (flip[i] ? -1 : 1);
}

function inspectFec(votes, cols, rows, expectedOrigin) {
  const report = {
    tooSmall: false, missingTiles: false, noSync: false,
    bestMarker: -Infinity, trueOriginMarker: null, peaks: 0,
    production: { outcome: 'other', reason: 'no-sync', origin: null, length: null },
    trueOrigin: null, attempts: [],
  };
  const frame = layouts.find(l => Math.min(cols, rows) >= l.side && l.cells.length === 1024) || layouts[1];
  const foldedState = foldVotes(votes, cols, rows, frame);
  if (foldedState.tooSmall) {
    report.tooSmall = true;
    report.production = { outcome: 'other', reason: 'too-small', origin: null, length: null };
    return report;
  }
  if (foldedState.missing > frame.cells.length / 5) {
    report.missingTiles = true;
    report.production = { outcome: 'other', reason: 'missing-tiles', origin: null, length: null };
    return report;
  }
  const { folded } = foldedState;
  const peaks = [];
  for (let origin = 0; origin < frame.cells.length; origin++) {
    let strength = 0;
    for (let i = 0; i < MARKERS; i++) strength += scoreAt(folded, frame, origin, i);
    if (strength > report.bestMarker) report.bestMarker = strength;
    if (strength >= MARKERS * 0.2) peaks.push({ strength, origin });
  }
  peaks.sort((a, b) => b.strength - a.strength);
  report.peaks = peaks.length;
  if (expectedOrigin != null) {
    let strength = 0;
    for (let i = 0; i < MARKERS; i++) strength += scoreAt(folded, frame, expectedOrigin, i);
    report.trueOriginMarker = strength;
    const scores = Float64Array.from(frame.cells, (_, i) => scoreAt(folded, frame, expectedOrigin, i));
    const diagnosed = diagnoseDecode(scores);
    const official = decodeFrame(scores);
    report.trueOrigin = {
      origin: expectedOrigin,
      marker: strength,
      outcome: diagnosed.outcome,
      length: diagnosed.length ?? null,
      quality: diagnosed.quality ?? null,
      officialOk: !!official,
      officialAgrees: (!!official) === (diagnosed.outcome === 'success'),
    };
  }
  if (!peaks.length) {
    report.noSync = true;
    report.production = { outcome: 'other', reason: 'no-sync', origin: null, length: null };
    return report;
  }
  const rank = { success: 4, padding: 3, crc: 2, 'bad-length': 1, other: 0 };
  let best = null;
  for (const peak of peaks.slice(0, 2)) {
    const scores = Float64Array.from(frame.cells, (_, i) => scoreAt(folded, frame, peak.origin, i));
    const diagnosed = diagnoseDecode(scores);
    const official = decodeFrame(scores);
    const attempt = {
      origin: peak.origin, marker: peak.strength, outcome: diagnosed.outcome,
      length: diagnosed.length ?? null, quality: diagnosed.quality ?? null,
      officialOk: !!official, officialAgrees: (!!official) === (diagnosed.outcome === 'success'),
      bitsMatch: official && diagnosed.bits ? sameBits(official.bits, diagnosed.bits) : official == null && diagnosed.outcome !== 'success',
    };
    report.attempts.push(attempt);
    if (!best || rank[attempt.outcome] > rank[best.outcome] ||
        (attempt.outcome === best.outcome && (attempt.quality ?? -Infinity) > (best.quality ?? -Infinity))) {
      best = attempt;
    }
  }
  report.production = {
    outcome: best.outcome,
    reason: best.outcome === 'success' ? 'success' : best.outcome,
    origin: best.origin,
    length: best.length,
  };
  return report;
}

function voteStats(votes, cols, rows, expectedAt) {
  let abs = 0, signed = 0, match = 0, n = 0, zeros = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const vote = votes[y * cols + x];
      if (Number.isNaN(vote)) continue;
      const expected = expectedAt(x, y);
      abs += Math.abs(vote);
      signed += vote * (expected ? 1 : -1);
      if (vote === 0) zeros++;
      else if ((vote > 0 ? 1 : 0) === expected) match++;
      n++;
    }
  }
  return {
    tiles: n,
    meanAbs: n ? abs / n : 0,
    meanSigned: n ? signed / n : 0,
    signAccuracy: n ? match / n : 0,
    zeros,
  };
}

function expectedLayout(bits, originX, originY, phaseDx, phaseDy, imageWidth, imageHeight) {
  const { pattern, side: period } = packetPattern(bits, 'fec');
  const tileX0 = Math.floor((originX + phaseDx) / TILE);
  const tileY0 = Math.floor((originY + phaseDy) / TILE);
  return {
    period, tileX0, tileY0,
    // Decoder origin is the inverse cyclic shift: cropped tile (x,y) is original (x+tileX0, y+tileY0).
    origin: ((((period - tileY0 % period) % period) * period) + ((period - tileX0 % period) % period)),
    expectedAt: (x, y) => pattern[((tileY0 + y) % period) * period + ((tileX0 + x) % period)],
    cols: columns(imageWidth - phaseDx),
    rows: columns(imageHeight - phaseDy),
  };
}

function measure(image, bits, { originX, originY, dx, dy }) {
  const data = clamped(image);
  const votes = readVotes(data, image.width, image.height, dx, dy);
  const layoutInfo = expectedLayout(bits, originX, originY, dx, dy, image.width, image.height);
  const stats = voteStats(votes, layoutInfo.cols, layoutInfo.rows, layoutInfo.expectedAt);
  const fec = inspectFec(votes, layoutInfo.cols, layoutInfo.rows, layoutInfo.origin);
  const messages = [...readGrid(votes, layoutInfo.cols, layoutInfo.rows, 1, 'fec')];
  let knownPhaseBits = null, knownPhaseError = null;
  try {
    knownPhaseBits = selectMessage(messages);
  } catch (error) {
    knownPhaseError = error instanceof Error ? error.message : String(error);
  }
  return {
    dx, dy, cols: layoutInfo.cols, rows: layoutInfo.rows,
    tileX0: layoutInfo.tileX0, tileY0: layoutInfo.tileY0, expectedOrigin: layoutInfo.origin,
    ...stats,
    marker: fec.bestMarker,
    trueOriginMarker: fec.trueOriginMarker,
    fec: fec.production.outcome,
    fecReason: fec.production.reason,
    fecLength: fec.production.length,
    fecPeaks: fec.peaks,
    fecTrueOrigin: fec.trueOrigin,
    fecAttempts: fec.attempts,
    knownPhaseRecovered: sameBits(knownPhaseBits, bits),
    knownPhaseError,
  };
}

function emptyAttack() {
  return {
    samples: 0, official: 0, knownPhase: 0,
    meanAbs: 0, meanSigned: 0, signAccuracy: 0, marker: 0, trueOriginMarker: 0,
    fec: { success: 0, 'bad-length': 0, crc: 0, padding: 0, other: 0 },
    otherReasons: { 'too-small': 0, 'missing-tiles': 0, 'no-sync': 0, 'bad-frame-size': 0 },
    officialFailFecSuccess: 0, officialOkFecFail: 0,
    samplesDetail: [],
  };
}

function addAttack(bucket, sample) {
  bucket.samples++;
  if (sample.official) bucket.official++;
  if (sample.knownPhaseRecovered) bucket.knownPhase++;
  bucket.meanAbs += sample.meanAbs;
  bucket.meanSigned += sample.meanSigned;
  bucket.signAccuracy += sample.signAccuracy;
  bucket.marker += sample.marker;
  bucket.trueOriginMarker += sample.trueOriginMarker ?? 0;
  bucket.fec[sample.fec] = (bucket.fec[sample.fec] || 0) + 1;
  if (sample.fec === 'other') bucket.otherReasons[sample.fecReason] = (bucket.otherReasons[sample.fecReason] || 0) + 1;
  if (!sample.official && sample.fec === 'success') bucket.officialFailFecSuccess++;
  if (sample.official && sample.fec !== 'success') bucket.officialOkFecFail++;
  bucket.samplesDetail.push(sample);
}

function finishAttack(bucket) {
  const n = bucket.samples || 1;
  return {
    samples: bucket.samples,
    official: bucket.official,
    knownPhase: bucket.knownPhase,
    meanAbs: bucket.meanAbs / n,
    meanSigned: bucket.meanSigned / n,
    signAccuracy: bucket.signAccuracy / n,
    marker: bucket.marker / n,
    trueOriginMarker: bucket.trueOriginMarker / n,
    fec: bucket.fec,
    otherReasons: bucket.otherReasons,
    officialFailFecSuccess: bucket.officialFailFecSuccess,
    officialOkFecFail: bucket.officialOkFecFail,
    samplesDetail: bucket.samplesDetail,
  };
}

function mean(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

// Sanity: diagnostic decoder must agree with production decodeFrame on clean frames.
{
  const bits = payload(length, 1, 'random');
  const frame = encodeFrame(bits, 1024);
  const votes = Float64Array.from(frame, bit => 2 * bit - 1);
  const diagnosed = diagnoseDecode(votes);
  const official = decodeFrame(votes);
  if (diagnosed.outcome !== 'success' || !sameBits(diagnosed.bits, bits) || !sameBits(official?.bits, bits)) {
    throw new Error('Diagnostic decodeFrame disagrees with production on a clean frame');
  }
}

const { images, skipped } = await loadFixtures(true);
console.log(JSON.stringify({
  inputs: images.size, names: [...images.keys()], skipped, length,
  cropLeft, cropTop, cropSize, cropDx, cropDy, remainderDx, remainderDy,
}, null, 2));

const attacks = {
  crop: emptyAttack(),
  cropJpeg90: emptyAttack(),
  cropJpeg80: emptyAttack(),
  fullJpeg90: emptyAttack(),
  fullJpeg80: emptyAttack(),
  fullClean: emptyAttack(),
};
const jpegCompare = { crop90: [], crop80: [] };

let seed = 0;
for (const [name, source] of images) {
  const bits = payload(length, 41 + seed + 1, 'random');
  const image = asImage(source);
  const marked = embed(image, bits);
  process.stderr.write(`input ${seed + 1}/${images.size} ${name}\n`);

  const clean = measure(marked, bits, { originX: 0, originY: 0, dx: 0, dy: 0 });
  const cleanOfficial = officialExtract(marked);
  addAttack(attacks.fullClean, {
    name, official: cleanOfficial.recovered && sameBits(cleanOfficial.bits, bits),
    officialError: cleanOfficial.recovered ? (sameBits(cleanOfficial.bits, bits) ? null : 'wrong bits') : cleanOfficial.error,
    ...clean,
  });

  const cropped = windowOf(marked, cropLeft, cropTop, cropSize);
  const cropMeasure = measure(cropped, bits, { originX: cropLeft, originY: cropTop, dx: cropDx, dy: cropDy });
  const cropOfficial = officialExtract(cropped);
  addAttack(attacks.crop, {
    name, official: cropOfficial.recovered && sameBits(cropOfficial.bits, bits),
    officialError: cropOfficial.recovered ? (sameBits(cropOfficial.bits, bits) ? null : 'wrong bits') : cropOfficial.error,
    ...cropMeasure,
  });

  for (const [quality, key, compareKey] of [[90, 'cropJpeg90', 'crop90'], [80, 'cropJpeg80', 'crop80']]) {
    const received = await jpeg(cropped, quality);
    const after = measure(received, bits, { originX: cropLeft, originY: cropTop, dx: cropDx, dy: cropDy });
    const official = officialExtract(received);
    addAttack(attacks[key], {
      name, official: official.recovered && sameBits(official.bits, bits),
      officialError: official.recovered ? (sameBits(official.bits, bits) ? null : 'wrong bits') : official.error,
      ...after,
    });
    jpegCompare[compareKey].push({
      name,
      before: {
        meanAbs: cropMeasure.meanAbs, meanSigned: cropMeasure.meanSigned,
        signAccuracy: cropMeasure.signAccuracy, marker: cropMeasure.marker,
        trueOriginMarker: cropMeasure.trueOriginMarker, fec: cropMeasure.fec,
      },
      after: {
        meanAbs: after.meanAbs, meanSigned: after.meanSigned,
        signAccuracy: after.signAccuracy, marker: after.marker,
        trueOriginMarker: after.trueOriginMarker, fec: after.fec,
      },
      delta: {
        meanAbs: after.meanAbs - cropMeasure.meanAbs,
        meanSigned: after.meanSigned - cropMeasure.meanSigned,
        signAccuracy: after.signAccuracy - cropMeasure.signAccuracy,
        marker: after.marker - cropMeasure.marker,
        trueOriginMarker: (after.trueOriginMarker ?? 0) - (cropMeasure.trueOriginMarker ?? 0),
      },
    });
  }

  for (const [quality, key] of [[90, 'fullJpeg90'], [80, 'fullJpeg80']]) {
    const received = await jpeg(marked, quality);
    const measured = measure(received, bits, { originX: 0, originY: 0, dx: 0, dy: 0 });
    const official = officialExtract(received);
    addAttack(attacks[key], {
      name, official: official.recovered && sameBits(official.bits, bits),
      officialError: official.recovered ? (sameBits(official.bits, bits) ? null : 'wrong bits') : official.error,
      ...measured,
    });
  }
  seed++;
}

function summarizeCompare(rows) {
  return {
    samples: rows.length,
    before: {
      meanAbs: mean(rows.map(r => r.before.meanAbs)),
      meanSigned: mean(rows.map(r => r.before.meanSigned)),
      signAccuracy: mean(rows.map(r => r.before.signAccuracy)),
      marker: mean(rows.map(r => r.before.marker)),
      trueOriginMarker: mean(rows.map(r => r.before.trueOriginMarker)),
    },
    after: {
      meanAbs: mean(rows.map(r => r.after.meanAbs)),
      meanSigned: mean(rows.map(r => r.after.meanSigned)),
      signAccuracy: mean(rows.map(r => r.after.signAccuracy)),
      marker: mean(rows.map(r => r.after.marker)),
      trueOriginMarker: mean(rows.map(r => r.after.trueOriginMarker)),
    },
    delta: {
      meanAbs: mean(rows.map(r => r.delta.meanAbs)),
      meanSigned: mean(rows.map(r => r.delta.meanSigned)),
      signAccuracy: mean(rows.map(r => r.delta.signAccuracy)),
      marker: mean(rows.map(r => r.delta.marker)),
      trueOriginMarker: mean(rows.map(r => r.delta.trueOriginMarker)),
    },
    samplesDetail: rows,
  };
}

const report = {
  meta: {
    inputs: images.size, names: [...images.keys()], skipped, length,
    cropLeft, cropTop, cropSize,
    truePhase: { dx: cropDx, dy: cropDy },
    remainderPhase: { dx: remainderDx, dy: remainderDy },
    note: 'Vote/FEC measurements use the aligned crop read phase (5,1). Remainder (3,7) is the crop origin modulo 8, not the first complete tile.',
  },
  attacks: Object.fromEntries(Object.entries(attacks).map(([k, v]) => [k, finishAttack(v)])),
  jpegCompare: {
    crop90: summarizeCompare(jpegCompare.crop90),
    crop80: summarizeCompare(jpegCompare.crop80),
  },
};

writeFileSync(outPath, JSON.stringify(report, null, 2));
const summary = {
  meta: report.meta,
  attacks: Object.fromEntries(Object.entries(report.attacks).map(([k, v]) => {
    const { samplesDetail, ...rest } = v;
    return [k, rest];
  })),
  jpegCompare: {
    crop90: (({ samplesDetail, ...rest }) => rest)(report.jpegCompare.crop90),
    crop80: (({ samplesDetail, ...rest }) => rest)(report.jpegCompare.crop80),
  },
};
console.log(JSON.stringify(summary, null, 2));
console.error(`wrote ${outPath}`);
