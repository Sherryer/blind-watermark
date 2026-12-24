export function encode(text) {
  const bytes = new TextEncoder().encode(text);
  return Uint8Array.from({ length: bytes.length * 8 }, (_, i) => (bytes[i >> 3] >> (7 - i % 8)) & 1);
}

export function decode(bits) {
  if (bits.length % 8) return bits.join('');
  const bytes = new Uint8Array(bits.length / 8);
  bits.forEach((bit, i) => { bytes[i >> 3] |= bit << (7 - i % 8); });
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
}

export function errors(expected, actual) {
  if (expected.length !== actual.length) throw new Error('回读长度不匹配');
  return expected.reduce((n, bit, i) => n + Number(bit !== actual[i]), 0);
}

export function quality(original, marked) {
  let changed = 0, squared = 0;
  for (let i = 0; i < original.length; i += 4) {
    const r = original[i] - marked[i];
    const g = original[i + 1] - marked[i + 1];
    const b = original[i + 2] - marked[i + 2];
    if (r || g || b) changed++;
    squared += r * r + g * g + b * b;
  }
  const pixels = original.length / 4;
  return { coverage: 100 * changed / pixels, psnr: 10 * Math.log10(255 ** 2 * pixels * 3 / squared) };
}

export const effects = {
  jpeg: { name: 'JPEG 压缩', label: '质量', min: 1, max: 100, initial: 75, unit: '%' },
  light: { name: '亮度', label: '相对亮度', min: 50, max: 150, initial: 110, unit: '%' },
  mask: { name: '中心遮挡', label: '遮挡面积', min: 1, max: 90, initial: 25, unit: '%' },
  mosaic: { name: '马赛克', label: '方块边长', min: 2, max: 32, initial: 4, unit: ' px' },
  blur: { name: '高斯模糊', label: '标准差', min: 1, max: 10, initial: 1, unit: ' px' },
  noise: { name: '噪声', label: '通道振幅', min: 1, max: 64, initial: 12, unit: '' },
};

// Each operation starts from the decoded clean PNG. Keep noise deterministic
// so switching engines doesn't change the test image.
export function adjust(data, type, value) {
  let seed = 42;
  for (let i = 0; i < data.length; i++) {
    if (i % 4 === 3) continue;
    if (type === 'light') data[i] *= value / 100;
    else {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] += value * (seed / 2 ** 31 - 1);
    }
  }
}
