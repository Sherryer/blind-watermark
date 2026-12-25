// Evaluate readers on the same received frame. No encoder state, attack
// metadata or known message is available to these functions.
import { chromaVote, readVotes, sampleWeight } from '../core/dist/chroma-kernel.js';
import { TILE, columns } from '../core/dist/layout.js';
import { rankChroma } from '../core/dist/experimental/chroma.js';
import { ConflictingMessageError, readGrid, selectMessage } from '../core/dist/experimental/periodic.js';
import { attempt, carriers, locators, maskBlack, projections } from './carriers.mjs';

// After removing DC, distant copies of a bit share signal but not necessarily
// noise. Estimate signal amplitude from covariance and penalize residual
// variance. Check both supported periods; no payload length hint is needed.
export function reliability(votes, cols, rows) {
  let best = 0;
  for (const period of [16, 32]) {
    let count = 0, sum = 0, squares = 0, product = 0;
    function pair(a, b) {
      if (!Number.isFinite(a) || !Number.isFinite(b)) return;
      count++;
      sum += a + b;
      squares += a * a + b * b;
      product += a * b;
    }
    for (let i = 0; i < votes.length; i++) {
      if (i % cols + period < cols) pair(votes[i], votes[i + period]);
      if (i < cols * (rows - period)) pair(votes[i], votes[i + cols * period]);
    }
    if (count < 64) continue;
    const dc = (sum / (2 * count)) ** 2;
    const variance = squares / (2 * count) - dc;
    const covariance = product / count - dc;
    // Discount weak peaks and bound the weight of near-identical copies.
    const signal = Math.max(0, covariance - 2 * variance / Math.sqrt(count));
    best = Math.max(best, Math.sqrt(signal) / (0.05 + Math.max(0, variance - signal)));
  }
  return best;
}

export function fuse(c, y, cols, rows) {
  const rc = reliability(c, cols, rows), ry = reliability(y, cols, rows);
  const weight = rc + ry ? rc / (rc + ry) : 0.6;
  const votes = new Float64Array(c.length);
  for (let i = 0; i < votes.length; i++) {
    votes[i] = Number.isNaN(c[i]) ? y[i] : Number.isNaN(y[i]) ? c[i]
      : weight * c[i] + (1 - weight) * y[i];
  }
  return { votes, weight };
}

// readAligned returns decoded messages. Mirror its chroma-only sampling on
// the two scalar projections here so we can fuse *before* FEC on warped
// images too. The projected value is in R, with G identically zero.
function cubic(a, b, c, d, t, sharp) {
  const base = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  return base + sharp * ((1 - t) * (2 * b - a - c) + t * (2 * c - b - d));
}

function resample(planes, grid, sharp) {
  const { width, height } = planes[0], stride = width * 4;
  const { a, b, c, d } = grid, perspective = 'g' in grid;
  const inverse = 'scale' in grid ? 1 / grid.scale
    : Math.max(Math.hypot(a, b), Math.hypot(c, d)) / Math.abs(a * d - b * c);
  const half = Math.min(48, Math.ceil(Math.hypot(width, height) * inverse / (2 * TILE)));
  const size = 2 * half;
  function sample(data, p, t) {
    return cubic(data[p - 4], data[p], data[p + 4], data[p + 8], t, sharp);
  }
  function tile(data, x, y) {
    if (perspective) {
      x -= grid.offsetX;
      y -= grid.offsetY;
    }
    let sum = 0;
    for (let j = 1; j < TILE - 1; j++) {
      let u = (perspective ? 0 : grid.x) + a * (x + 0.5) + c * (y + j + 0.5);
      let v = (perspective ? 0 : grid.y) + b * (x + 0.5) + d * (y + j + 0.5);
      for (let i = 1; i < TILE - 1; i++) {
        u += a;
        v += b;
        const z = perspective ? 1 - grid.g * u - grid.h * v : 1;
        if (z <= 0) return NaN;
        const px = perspective ? grid.x + u / z : u, py = perspective ? grid.y + v / z : v;
        if (px < 1 || py < 1 || px >= width - 2 || py >= height - 2) return NaN;
        const ix = Math.floor(px), iy = Math.floor(py), dx = px - ix;
        const p = iy * stride + ix * 4;
        sum += sampleWeight(i, j) * cubic(sample(data, p - stride, dx), sample(data, p, dx),
          sample(data, p + stride, dx), sample(data, p + 2 * stride, dx), py - iy, sharp);
      }
    }
    return sum === 0 ? NaN : chromaVote(sum);
  }
  const planesVotes = planes.map(({ data }) => Float64Array.from({ length: size * size }, (_, i) =>
    tile(data, (i % size - half) * TILE, (Math.floor(i / size) - half) * TILE)));
  return { planesVotes, cols: size, rows: size, grid };
}

function decode(votes, cols, rows, grid) {
  const out = [...readGrid(votes, cols, rows, grid ? 4 : 1, 'fec')];
  if (grid && !('scale' in grid)) {
    const reflected = votes.slice();
    for (let y = 0; y < rows; y++) reflected.subarray(y * cols, (y + 1) * cols).reverse();
    out.push(...readGrid(reflected, cols, rows, 4, 'fec'));
  }
  return out;
}

// A conflict is terminal, including when a different strategy recovered data.
export function reconcile(results) {
  if (results.some(r => r.conflict)) return { conflict: true };
  const candidates = results.filter(r => r.bits);
  if (!candidates.length) return {};
  try {
    const bits = selectMessage(candidates.map(r => ({ bits: r.bits, quality: 1 })));
    return { bits };
  } catch (error) {
    if (!(error instanceof ConflictingMessageError)) throw error;
    return { conflict: true };
  }
}

export function readHybrid(image) {
  return runReaders(image, carriers.hybrid.format, false);
}

// Stop only between complete stages. All readers (and all selected crop
// phases) in the current stage must agree, even when the first one passes.
export function readStaged(image, format = carriers.hybrid.format) {
  if (![format.chroma, format.luminance].every(step => Number.isFinite(step) && step > 0)) {
    throw new RangeError('Staged reading requires two positive quantization steps');
  }
  return runReaders(image, format, true);
}

function runReaders(image, format, staged) {
  const { width, height } = image;
  const planes = projections(image, format);
  const result = {};
  const modes = ['chroma', 'luma', 'fixed', 'adaptive'];
  function finish(stage) {
    return { ...reconcile(Object.values(result)), stage };
  }
  function straight(dx, dy) {
    const planesVotes = planes.map(({ data }) => readVotes(data, width, height, dx, dy));
    return { planesVotes, cols: columns(width - dx), rows: columns(height - dy) };
  }
  function evaluate({ planesVotes: [c, y], cols, rows, grid }, include) {
    const candidates = {};
    if (include('chroma')) candidates.chroma = decode(c, cols, rows, grid);
    if (include('luma')) candidates.luma = decode(y, cols, rows, grid);
    if (!grid && include('fixed')) {
      const fixed = c.map((value, i) => 0.6 * value + 0.4 * y[i]);
      candidates.fixed = decode(fixed, cols, rows);
    }
    if (include('adaptive')) {
      const { votes, weight } = fuse(c, y, cols, rows);
      candidates.adaptive = decode(votes, cols, rows, grid).map(r => ({ ...r, weight }));
    }
    return candidates;
  }
  function accept(mode, candidates, stage) {
    if (!candidates?.length) return;
    result[mode] = { ...reconcile(candidates), stage, weight: candidates[0].weight };
  }
  const direct = evaluate(straight(0, 0), () => true);
  for (const mode of modes) accept(mode, direct[mode], 'direct');
  if (staged && Object.keys(result).length) return finish('direct');
  if (modes.some(mode => !result[mode])) {
    const ranked = planes.map(({ data }) =>
      new Set(rankChroma(data, width, height).map(({ dx, dy }) => dy * TILE + dx)));
    const cropped = Object.fromEntries(modes.map(m => [m, []]));
    for (const key of new Set([...ranked[0], ...ranked[1]])) {
      if (!key) continue;
      const frame = straight(key % TILE, Math.floor(key / TILE));
      const candidates = evaluate(frame, m => !result[m] && (m === 'chroma' ? ranked[0].has(key)
        : m === 'luma' ? ranked[1].has(key) : true));
      for (const m of Object.keys(candidates)) cropped[m].push(...candidates[m]);
    }
    for (const m of modes) accept(m, cropped[m], 'crop');
    if (staged && Object.keys(result).length) return finish('crop');
  }
  if (modes.some(m => !result[m])) maskBlack(image, planes[1]);
  for (const locate of locators(image)) {
    if (modes.every(m => result[m])) break;
    const grid = attempt(locate);
    if (!grid) continue;
    // The previous fixed reader already used independent branch retries on
    // geometric grids. Preserve that control, including per-branch sharpen.
    const found = {};
    for (const sharp of [0, 0.2]) {
      const needed = m => !found[m]?.length && (!result[m] || (m !== 'adaptive' && !result.fixed));
      if (!['chroma', 'luma', 'adaptive'].some(needed)) break;
      Object.assign(found, evaluate(resample(planes, grid, sharp), needed));
    }
    for (const m of ['chroma', 'luma', 'adaptive']) if (!result[m]) accept(m, found[m], 'geometry');
    if (!result.fixed) accept('fixed', [...found.chroma, ...found.luma], 'geometry');
    if (staged && Object.keys(result).length) return finish('geometry');
  }
  if (staged) return { stage: 'exhausted' };
  for (const m of modes) result[m] ??= {};
  result.independent = reconcile([result.chroma, result.luma]);
  result.combined = reconcile([result.independent, result.fixed, result.adaptive]);
  return result;
}
