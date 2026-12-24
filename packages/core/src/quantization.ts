import { Svd4 } from './svd.ts';
import { SIZE } from './layout.ts';

export class Carrier {
  readonly svd: Svd4 = new Svd4();
  readonly d1: f64 = 8.0 * SIZE;
  readonly d2: f64 = 4.5 * SIZE;
  readonly max: f64 = 510.0 * SIZE;

  factor(ll: Float64Array, vectors: boolean): Float64Array {
    return this.svd.factor(ll, vectors);
  }

  vote(ll: Float64Array): f64 {
    const s = this.factor(ll, false);
    return -(3 * Math.sin(2 * Math.PI * s[0] / this.d1) + Math.sin(2 * Math.PI * s[1] / this.d2)) / 4;
  }
}

function nearest(value: f64, step: f64, phase: f64, min: f64, max: f64): f64 {
  const lower = Math.ceil(min / step - phase);
  const upper = Math.floor(max / step - phase);
  const k = Math.round(value / step - phase);
  return (Math.max(lower, Math.min(k, upper)) + phase) * step;
}

export function modulate(carrier: Carrier, bit: i32, delta: Float64Array, alternate: boolean = false): void {
  const svd = carrier.svd;
  const s = svd.s;
  const phase = 0.25 + 0.5 * bit;
  // The zero matrix admits any first vector. Spread its energy evenly instead
  // of creating a bright square in the corner of each black tile.
  if (s[0] === 0) {
    delta.fill(carrier.d1 * phase / SIZE);
    return;
  }
  // Preserve singular value order so the decoder sees the same two carriers.
  // Avoid introducing an arbitrary direction on rank-one (e.g. flat) blocks.
  const second = s[1] === 0 ? 0 : nearest(s[1], carrier.d2, phase, s[2], carrier.max);
  let first = nearest(s[0], carrier.d1, phase, second, carrier.max);
  if (alternate) {
    const candidate = first + (first > s[0] ? -carrier.d1 : carrier.d1);
    if (candidate >= second && candidate <= carrier.max) first = candidate;
  }
  const d1 = first - s[0], d2 = second - s[1];
  const u = svd.u, v = svd.v;
  for (let i = 0; i < 16; i += 4) {
    for (let j = 0; j < 4; j++) {
      delta[i + j] = d1 * u[i] * v[j * 4] + d2 * u[i + 1] * v[j * 4 + 1];
    }
  }
}
