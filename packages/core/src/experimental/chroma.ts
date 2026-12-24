import { TILE, columns } from '../layout.js';
import { chromaVote, difference } from '../chroma-kernel.js';
export { chromaVote, difference, sampleWeight, writeChroma } from '../chroma-kernel.js';

export function rankChroma(data: Uint8ClampedArray, width: number, height: number) {
  const ranked = [];
  for (let dy = 0; dy < TILE; dy++) {
    for (let dx = 0; dx < TILE; dx++) {
      const cols = columns(width - dx), rows = columns(height - dy);
      if (cols <= 0 || rows <= 0) continue;
      const count = Math.min(96, cols * rows);
      let total = 0;
      for (let i = 0; i < count; i++) {
        const index = Math.floor((i + 0.5) * rows * cols / count);
        const x = dx + index % cols * TILE, y = dy + Math.floor(index / cols) * TILE;
        total += Math.abs(chromaVote(difference(data, (y * width + x) * 4, width * 4)));
      }
      ranked.push({ dx, dy, strength: total / count });
    }
  }
  ranked.sort((a, b) => b.strength - a.strength);
  if (!ranked.length) return ranked;
  const peak = ranked[0].strength;
  if (peak >= 0.9) {
    return ranked.filter(p => peak - p.strength <= 0.05).slice(0, 8);
  }

  // Chroma subsampling can weaken every phase. Look for agreement between
  // distant copies of a symbol instead of relying on local magnitude alone.
  for (const phase of ranked) {
    const { dx, dy } = phase;
    const cols = columns(width - dx), rows = columns(height - dy);
    const vote = (x: number, y: number) => chromaVote(difference(data,
      ((dy + y * TILE) * width + dx + x * TILE) * 4, width * 4));
    let best = 0;
    for (const period of [16, 32]) {
      const across = Math.max(0, cols - period) * rows;
      const pairs = across + Math.max(0, rows - period) * cols;
      if (pairs < 64) continue;
      let sum = 0;
      const samples = Math.min(256, pairs);
      for (let i = 0; i < samples; i++) {
        const pair = Math.floor((i + 0.5) * pairs / samples);
        const horizontal = pair < across;
        const index = horizontal ? pair : pair - across;
        const stride = horizontal ? cols - period : cols;
        const x = index % stride, y = Math.floor(index / stride);
        sum += vote(x, y) * (horizontal ? vote(x + period, y) : vote(x, y + period));
      }
      best = Math.max(best, sum / samples);
    }
    phase.strength = best;
  }
  return ranked.sort((a, b) => b.strength - a.strength).slice(0, 4);
}
