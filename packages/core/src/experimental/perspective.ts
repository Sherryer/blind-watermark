import type { RgbaImage } from '../index.js';
import { fft2, pilotWindow, type PilotSpacing } from './spectrum.js';

type Window = ReturnType<typeof pilotWindow>;
const tapers = [128, 256].map(size =>
  Float64Array.from({ length: size }, (_, i) => Math.sin(Math.PI * i / size) ** 2));

// In a small patch the two pilot frequencies approximate the two rows of
// the local Jacobian (received pixels -> original pixels). No phase needed yet.
function localAxes({ signal, stride, spacing }: Window, left: number, top: number, taper: Float64Array,
  paired: boolean) {
  const size = taper.length;
  const real = new Float64Array(size * size), imag = new Float64Array(real.length);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      real[y * size + x] = signal[(top + y) * stride + left + x] * taper[x] * taper[y];
    }
  }
  fft2(real, imag, size);
  function power(x: number, y: number) {
    const i = ((y + size) % size) * size + (x + size) % size;
    return real[i] ** 2 + imag[i] ** 2;
  }
  const peaks = [];
  let total = 0, count = 0;
  const pitch = size / spacing, limit = 2 * pitch;
  for (let u = 0; u <= limit; u++) {
    for (let v = u ? -limit : 1; v <= limit; v++) {
      const r = Math.hypot(u, v);
      if (r < 0.4375 * pitch || r > limit) continue;
      const p = power(u, v);
      total += p;
      count++;
      if (p > power(u - 1, v) && p >= power(u + 1, v) && p > power(u, v - 1) && p >= power(u, v + 1)) {
        // Both harmonics undergo the same local warp. A genuine 8 px peak
        // must have a companion at half its frequency in the dual format.
        const score = paired ? p * power(Math.round(u / 2), Math.round(v / 2)) : p;
        peaks.push({ u, v, r, p, score });
      }
    }
  }
  peaks.sort((a, b) => b.score - a.score);
  const first = peaks[0];
  if (!first) return;
  const second = peaks.find(p => Math.abs(p.u * first.v - p.v * first.u) > 0.65 * p.r * first.r);
  if (!second || (paired ? Math.sqrt(second.score) : second.p) * count < (pitch === 16 ? 12 : 7) * total) return;
  return [first, second].flatMap(({ u, v, p }) => {
    function offset(dx: number, dy: number) {
      const l = Math.log(Math.max(1e-20, power(u - dx, v - dy) / p));
      const r = Math.log(Math.max(1e-20, power(u + dx, v + dy) / p));
      return (l - r) / (2 * (l + r));
    }
    return [(u + offset(1, 0)) / pitch, (v + offset(0, 1)) / pitch];
  });
}

// A small weighted least-squares system for the six shape parameters,
// then the same system including both phase offsets.
function equations(n: number) {
  const rows = Array.from({ length: n }, () => new Float64Array(n + 1));
  function add(row: number[], value: number, weight: number) {
    for (let i = 0; i < n; i++) {
      const factor = weight * row[i];
      for (let j = 0; j < n; j++) rows[i][j] += factor * row[j];
      rows[i][n] += factor * value;
    }
  }
  function solve() {
    for (let i = 0; i < n; i++) {
      let pivot = i;
      for (let j = i + 1; j < n; j++) if (Math.abs(rows[j][i]) > Math.abs(rows[pivot][i])) pivot = j;
      [rows[i], rows[pivot]] = [rows[pivot], rows[i]];
      const d = rows[i][i];
      if (!(Math.abs(d) > 1e-9)) throw new RangeError('Insufficient independent pilot measurements');
      for (let j = i; j <= n; j++) rows[i][j] /= d;
      for (let k = 0; k < n; k++) {
        if (k === i) continue;
        const factor = rows[k][i];
        for (let j = i; j <= n; j++) rows[k][j] -= factor * rows[i][j];
      }
    }
    return rows.map(r => r[n]);
  }
  return { add, solve };
}

// Cosines are unsigned, and either axis can be the strongest in a patch.
function align(axes: number[], reference: number[]) {
  const order = (i: number, j: number) => {
    const sign = axes[i] * reference[j] + axes[i + 1] * reference[j + 1] < 0 ? -1 : 1;
    return [sign * axes[i], sign * axes[i + 1]];
  };
  const options = [[...order(0, 0), ...order(2, 2)], [...order(2, 0), ...order(0, 2)]];
  return options.map(row => ({ row, error: Math.hypot(...row.map((v, i) => v - reference[i])) }))
    .sort((a, b) => a.error - b.error)[0];
}

// For a centred received coordinate r, source coordinates are A r / D
// plus an unknown translation, where D = 1 + g·r. Its derivative J obeys
// A = D (J + (J r) gᵀ). Iterate D, downweighting inconsistent local grids.
function shape(window: Window, paired = false) {
  const patches: { axes: number[]; x: number; y: number }[] = [];
  const { w, h } = window;
  if (Math.min(w, h) < 224) throw new RangeError('Too little area for perspective estimation');
  const taper = window.spacing === 16 && Math.min(w, h) >= 320 ? tapers[1] : tapers[0];
  const size = taper.length;
  // Overlap by at least half a window so a busy patch need not be trusted.
  const steps = size === 128 ? 6 : 4;
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const left = Math.round((w - size) * i / steps), top = Math.round((h - size) * j / steps);
      const axes = localAxes(window, left, top, taper, paired);
      if (axes) patches.push({ axes, x: left + (size - w) / 2, y: top + (size - h) / 2 });
    }
  }
  if (patches.length < 6) throw new RangeError('Not enough local grid peaks');
  // Choose the most representative patch rather than trusting the centre.
  const cost = patches.map(p => patches.reduce((s, q) => s + Math.min(0.5, align(p.axes, q.axes).error), 0));
  let model = [...patches[cost.indexOf(Math.min(...cost))].axes, 0, 0];
  for (const tolerance of [0.45, 0.2, 0.08, 0.04, 0.025]) {
    const system = equations(6);
    let used = 0;
    for (const { axes, x, y } of patches) {
      const [, , , , g, h] = model;
      const d = 1 + g * x + h * y;
      const predicted = [];
      for (const k of [0, 2]) {
        const z = (model[k] * x + model[k + 1] * y) / d;
        predicted.push((model[k] - z * g) / d, (model[k + 1] - z * h) / d);
      }
      const { row, error } = align(axes, predicted);
      if (error > tolerance) continue;
      used++;
      for (let i = 0; i < 4; i++) {
        const k = i & 2, radial = (row[k] * x + row[k + 1] * y) * d;
        const equation = [0, 0, 0, 0, -x * row[i], -y * row[i]];
        equation[i] = 1;
        equation[4 + i % 2] -= radial;
        system.add(equation, row[i], 1 - (error / tolerance) ** 2);
      }
    }
    if (used < 6) throw new RangeError('Inconsistent perspective grids');
    model = system.solve();
    if (Math.abs(model[4]) * w + Math.abs(model[5]) * h > 1) throw new RangeError('Excessive perspective');
  }
  return [...model, 0, 0];
}

// Demodulate both pilots against the curved grid. Measure residual phase
// in small regions, unwrapping relative to their common circular mean.
function refine({ signal, w, h, stride, spacing }: Window, model: number[]) {
  const radians = 2 * Math.PI / spacing;
  const system = equations(8);
  for (const k of [0, 2]) {
    const cells = [];
    let sumR = 0, sumI = 0;
    for (let top = 0; top + 32 <= h; top += 32) {
      for (let left = 0; left + 32 <= w; left += 32) {
        let r = 0, i = 0;
        for (let j = top; j < top + 32; j++) {
          const y = j - h / 2;
          for (let l = left; l < left + 32; l++) {
            const x = l - w / 2;
            const d = 1 + x * model[4] + y * model[5];
            const angle = radians * ((model[k] * x + model[k + 1] * y) / d + model[6 + k / 2]);
            const sample = signal[j * stride + l];
            r += sample * Math.cos(angle);
            i += sample * Math.sin(angle);
          }
        }
        sumR += r;
        sumI += i;
        cells.push({ r, i, x: left + 15.5 - w / 2, y: top + 15.5 - h / 2 });
      }
    }
    const mean = Math.atan2(sumI, sumR);
    for (const { r, i, x, y } of cells) {
      const residual = Math.atan2(i * sumR - r * sumI, r * sumR + i * sumI);
      if (Math.abs(residual) > 1.8) continue;
      const d = 1 + x * model[4] + y * model[5];
      const z = (model[k] * x + model[k + 1] * y) / d;
      const row = [0, 0, 0, 0, -z * x / d, -z * y / d, 0, 0];
      row[k] = x / d;
      row[k + 1] = y / d;
      row[6 + k / 2] = 1;
      system.add(row, (mean + residual) / radians, Math.hypot(r, i));
    }
  }
  return system.solve().map((delta, i) => model[i] - delta);
}

export function estimatePerspectiveGrid(image: RgbaImage, spacing: PilotSpacing = 8) {
  const window = pilotWindow(image, spacing);
  let model = shape(window);
  for (let i = 0; i < 3; i++) model = refine(window, model);
  return gridFromModel(window, model);
}

export function estimatePairedGrid(image: RgbaImage) {
  const fine = pilotWindow(image, 8);
  let model = shape(fine, true);
  const coarse = pilotWindow(image, 16);
  // Resolve the longer phase first, then correct sub-tile displacement.
  for (const window of [coarse, coarse, fine, fine]) model = refine(window, model);
  return gridFromModel(fine, model);
}

function gridFromModel(window: Window, model: number[]) {
  const [u, v, s, t, g, h, offsetX, offsetY] = model;
  const det = u * t - v * s;
  if (!model.every(Number.isFinite) || Math.abs(det) < 0.1 ||
      Math.abs(g) * window.w + Math.abs(h) * window.h > 1) throw new RangeError('Invalid perspective grid');
  return { x: window.left + window.w / 2, y: window.top + window.h / 2,
    a: t / det, b: -s / det, c: -v / det, d: u / det, g, h, offsetX, offsetY };
}
