import type { RgbaImage } from '../index.js';
import { TILE } from '../layout.js';

// Work in a bounded central window, at native resolution. Zero padding a
// smaller window changes the FFT bin spacing, not the observed pixel pitch.
const N = 512;
const TAU = 2 * Math.PI;

export function fft2(real: Float64Array, imag: Float64Array, N: number) {
  const cos = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(TAU * i / N));
  const sin = Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin(TAU * i / N));
  for (const stride of [1, N]) {
    for (let line = 0; line < N; line++) {
      const start = stride === 1 ? line * N : line;
      for (let i = 1, j = 0; i < N; i++) {
        let bit = N >> 1;
        while (j & bit) { j ^= bit; bit >>= 1; }
        j ^= bit;
        if (i >= j) continue;
        const a = start + i * stride, b = start + j * stride;
        [real[a], real[b]] = [real[b], real[a]];
        [imag[a], imag[b]] = [imag[b], imag[a]];
      }
      for (let size = 2; size <= N; size *= 2) {
        const half = size / 2;
        for (let i = 0; i < N; i += size) {
          for (let j = 0; j < half; j++) {
            const a = start + (i + j) * stride, b = a + half * stride, k = j * N / size;
            const r = real[b] * cos[k] - imag[b] * sin[k];
            const s = real[b] * sin[k] + imag[b] * cos[k];
            real[b] = real[a] - r;
            imag[b] = imag[a] - s;
            real[a] += r;
            imag[a] += s;
          }
        }
      }
    }
  }
}

export type Locator = 'edges' | 'pilot';

function windowedSignal({ data, width, height }: RgbaImage, mode: Locator, step: number) {
  const w = Math.min(N, width), h = Math.min(N, height);
  const left = Math.floor((width - w) / 2), top = Math.floor((height - h) / 2);
  const residual = new Float64Array(w * h);
  const signal = new Float64Array(N * N);
  // The payload modifies R and G. Subtract their mean from B to suppress
  // common scene detail before looking for a weak periodic component.
  for (let y = 0; y < h; y++) {
    let p = ((y + top) * width + left) * 4;
    for (let x = 0; x < w; x++, p += 4) {
      residual[y * w + x] = data[p + 2] - (data[p] + data[p + 1]) * 0.5;
    }
  }
  const taper = (t: number) => Math.sin(Math.PI * Math.min(0.5, 4 * t, 4 * (1 - t))) ** 2;
  const window = Float64Array.from({ length: w }, (_, x) => taper(x / w));
  for (let y = step; y < h - step; y++) {
    const weight = taper(y / h);
    for (let x = step; x < w - step; x++) {
      const p = y * w + x;
      let value;
      if (mode === 'pilot') {
        // Preserve the pilot's sign and phase, suppress slow colour ramps.
        value = 4 * residual[p] - residual[p - step] - residual[p + step]
          - residual[p - step * w] - residual[p + step * w];
        value = Math.max(-12, Math.min(12, value));
      } else {
        // With no pilot, transitions at tile boundaries can have either sign.
        const gx = residual[p + 1] - residual[p - 1], gy = residual[p + w] - residual[p - w];
        value = Math.min(3, Math.sqrt(gx * gx + gy * gy));
      }
      signal[y * N + x] = value * window[x] * weight;
    }
  }
  return { signal, w, h, left, top };
}

function spectrum(signal: Float64Array) {
  const real = signal.slice(), imag = new Float64Array(N * N);
  fft2(real, imag, N);
  return function power(x: number, y: number) {
    const i = ((y + N) % N) * N + (x + N) % N;
    return real[i] ** 2 + imag[i] ** 2;
  };
}

// Find two perpendicular, equally spaced peaks. A single strong line is
// often an edge in the photograph, not evidence of a square grid.
function gridPeak(signal: Float64Array, w: number, h: number, spacing: PilotSpacing) {
  const power = spectrum(signal);
  const pair = (x: number, y: number) => power(x, y) * power(-y, x);
  let u = 0, v = 0, best = 0, total = 0, count = 0;
  const lo = N / (spacing * 1.6), hi = N / (spacing * 0.65);
  for (let x = 1; x <= hi; x++) {
    for (let y = -x; y < x; y++) {
      const r2 = x * x + y * y;
      if (r2 < lo * lo || r2 > hi * hi) continue;
      const value = pair(x, y);
      total += Math.sqrt(value);
      count++;
      if (value > best) { u = x; v = y; best = value; }
    }
  }
  if (!best || Math.sqrt(best) * count < 20 * total) throw new RangeError('No distinct grid peaks');
  return refine(u, v, (x, y) =>
    Math.log(project(signal, w, h, x, y).power * project(signal, w, h, -y, x).power));
}

// A 0.1-bin error can move an outer tile almost half a pixel.
function refine(u: number, v: number, logPower: (x: number, y: number) => number) {
  for (const step of [0.4, 0.12]) {
    const centre = logPower(u, v);
    function offset(dx: number, dy: number) {
      const a = logPower(u - dx, v - dy) - centre;
      const b = logPower(u + dx, v + dy) - centre;
      const delta = (a - b) / (2 * (a + b));
      return Number.isFinite(delta) ? step * Math.max(-1, Math.min(1, delta)) : 0;
    }
    const du = offset(step, 0), dv = offset(0, step);
    u += du;
    v += dv;
  }
  return { u, v };
}

// Project at the fractional frequency to locate a tile boundary relative
// to the analysis window centre, independent of the unknown crop origin.
function project(signal: Float64Array, w: number, h: number, u: number, v: number) {
  const cx = Float64Array.from({ length: w }, (_, x) => Math.cos(TAU * (x - w / 2) * u / N));
  const sx = Float64Array.from({ length: w }, (_, x) => Math.sin(TAU * (x - w / 2) * u / N));
  let real = 0, imag = 0;
  for (let y = 0; y < h; y++) {
    let r = 0, i = 0;
    for (let x = 0; x < w; x++) {
      r += signal[y * N + x] * cx[x];
      i += signal[y * N + x] * sx[x];
    }
    const a = TAU * (y - h / 2) * v / N;
    real += r * Math.cos(a) - i * Math.sin(a);
    imag += i * Math.cos(a) + r * Math.sin(a);
  }
  return { cycles: Math.atan2(imag, real) / TAU, power: real * real + imag * imag };
}

function analyse(image: RgbaImage, mode: Locator, step = 2) {
  const { width, height, data } = image;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 128 || height < 128 ||
      !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.length !== 4 * width * height) {
    throw new RangeError('Expected an RGBA image at least 128 pixels across');
  }
  return windowedSignal(image, mode, step);
}

export function estimateGrid(image: RgbaImage, mode: Locator = 'pilot', spacing: PilotSpacing = 8) {
  if (mode === 'edges' && spacing !== TILE) throw new RangeError('Edges follow the 8 px tile grid');
  const { signal, w, h, left, top } = analyse(image, mode, spacing / 4);
  const { u, v } = gridPeak(signal, w, h, spacing);
  const scale = N / (spacing * Math.hypot(u, v)), angle = Math.atan2(v, u);
  const a = scale * Math.cos(angle), b = scale * Math.sin(angle);
  const x = project(signal, w, h, u, v).cycles * spacing, y = project(signal, w, h, -v, u).cycles * spacing;
  return { angle, scale, a, b, c: -b, d: a, x: left + w / 2 + a * x - b * y, y: top + h / 2 + b * x + a * y };
}

// An edge in the scene spreads energy over many frequencies. Prefer
// patches in which the weak pilot is not swamped by local colour detail.
function suppressEdges(signal: Float64Array, w: number, h: number) {
  const energy = new Float64Array(N * N);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++) {
      const i = y * N + x;
      sum += signal[i] ** 2;
      energy[i] = sum + (y ? energy[i - N] : 0);
    }
  }
  for (let y = 0; y < h; y++) {
    const top = N * Math.max(0, y - 5), bottom = N * Math.min(h - 1, y + 4);
    for (let x = 0; x < w; x++) {
      const l = Math.max(0, x - 5), r = Math.min(w - 1, x + 4);
      const sum = energy[bottom + r] - energy[bottom + l] - energy[top + r] + energy[top + l];
      signal[y * N + x] /= Math.max(1, sum / (81 * 9));
    }
  }
}

export type PilotSpacing = 8 | 16;

export function pilotWindow(image: RgbaImage, spacing: PilotSpacing = 8) {
  if (spacing !== 8 && spacing !== 16) throw new RangeError('Expected pilot spacing 8 or 16');
  const window = analyse(image, 'pilot', spacing / 4);
  suppressEdges(window.signal, window.w, window.h);
  return { ...window, stride: N, spacing };
}

// Unlike the square-grid control, let each pilot have its own direction
// and pitch. The two conjugate peaks of a real cosine describe one axis.
export function estimateAffineGrid(image: RgbaImage, spacing: PilotSpacing = 8) {
  const { signal, w, h, left, top } = pilotWindow(image, spacing);
  const power = spectrum(signal);
  const pitch = N / spacing;
  const peaks = [];
  let total = 0, count = 0;
  // Allow pilot spacings from 8/3 to 25.6 pixels. These are distances
  // between parallel lines, not lengths along the axes of a sheared tile.
  const limit = 3 * pitch;
  for (let u = 0; u <= limit; u++) {
    for (let v = u ? -limit : 1; v <= limit; v++) {
      const radius = Math.hypot(u, v);
      if (radius < pitch / 3.2 || radius > limit) continue;
      const energy = power(u, v);
      // Estimate background in the central band only. Adding high-frequency
      // bins for severe shrinkage must not dilute the floor for normal scales.
      if (radius <= 2 * pitch) {
        total += energy;
        count++;
      }
      if (energy > power(u - 1, v) && energy >= power(u + 1, v) &&
          energy > power(u, v - 1) && energy >= power(u, v + 1)) {
        peaks.push({ u, v, radius, strength: 0, energy });
      }
    }
  }
  const floor = total / count;
  for (const peak of peaks) {
    const { u, v, energy } = peak;
    if (energy < 10 * floor) continue;
    // Compare a peak to its local background. The Laplacian in windowedSignal
    // attenuates a stretched pilot more than its harmonics, so scale the
    // minimum noise floor by its squared frequency response.
    let background = 0;
    for (let i = -5; i <= 5; i++) {
      for (let j = -5; j <= 5; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) > 2) background += power(u + i, v + j);
      }
    }
    const step = spacing / 4;
    const gain = 4 - 2 * Math.cos(step * TAU * u / N) - 2 * Math.cos(step * TAU * v / N);
    peak.strength = energy / (background / 96 + floor * gain * gain / 4);
  }
  const ranked = peaks.filter(p => p.strength > 0).sort((p, q) => q.strength - p.strength);
  const first = ranked[0];
  if (!first) throw new RangeError('No distinct grid peaks');
  // Score the component independent of the first axis. Oblique harmonics
  // can be strong, but contribute little energy along the missing direction.
  let second, best = 0;
  for (const peak of ranked) {
    const sine = Math.abs(first.u * peak.v - first.v * peak.u) / (first.radius * peak.radius);
    const score = peak.strength * sine ** 2;
    if (sine >= 0.5 && score > best) {
      second = peak;
      best = score;
    }
  }
  if (!second) throw new RangeError('No independent grid peaks');

  const logPower = (u: number, v: number) => Math.log(project(signal, w, h, u, v).power);
  const p = refine(first.u, first.v, logPower), q = refine(second.u, second.v, logPower);
  // In frequency space the measured vectors are the ROWS of the inverse
  // spatial transform, not the directions to sample along after a shear.
  const det = p.u * q.v - p.v * q.u;
  if (Math.abs(det) < 0.5 * first.radius * second.radius) throw new RangeError('Degenerate grid');
  const a = pitch * q.v / det, b = -pitch * q.u / det;
  const c = -pitch * p.v / det, d = pitch * p.u / det;
  const x = project(signal, w, h, p.u, p.v).cycles * spacing, y = project(signal, w, h, q.u, q.v).cycles * spacing;
  return { a, b, c, d, x: left + w / 2 + a * x + c * y, y: top + h / 2 + b * x + d * y };
}
