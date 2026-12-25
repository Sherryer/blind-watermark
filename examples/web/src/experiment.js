export function encode(text) {
  const bytes = new TextEncoder().encode(text);
  return Uint8Array.from({ length: bytes.length * 8 }, (_, i) => (bytes[i >> 3] >> (7 - i % 8)) & 1);
}

export function decode(bits) {
  if (bits.length % 8) return bits.join('');
  const bytes = new Uint8Array(bits.length / 8);
  bits.forEach((bit, i) => { bytes[i >> 3] |= bit << (7 - i % 8); });
  // Binary or still-masked bytes need not be displayable UTF-8.
  try {
    const text = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(bytes);
    if (text.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) return text;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }
  return `十六进制：${Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ')}`;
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
  crop: { name: '裁剪', label: '保留边长', min: 10, max: 99, initial: 60, unit: '%' },
  rotate: { name: '旋转', label: '角度', min: -180, max: 180, initial: 23, unit: '°' },
  scale: { name: '等比缩放', label: '边长', min: 50, max: 150, initial: 85, unit: '%' },
  stretch: { name: '横向拉伸', label: '宽度', min: 50, max: 200, initial: 150, unit: '%' },
  distort: { name: '扭曲', label: '强度', min: 8, max: 28, initial: 16, unit: '%' },
  jpeg: { name: 'JPEG 压缩', label: '质量', min: 60, max: 100, initial: 80, unit: '%' },
  light: { name: '亮度', label: '相对亮度', min: 90, max: 115, initial: 110, unit: '%' },
  mask: { name: '中心遮挡', label: '遮挡面积', min: 1, max: 90, initial: 25, unit: '%' },
  mosaic: { name: '马赛克', label: '方块边长', min: 2, max: 8, initial: 4, unit: ' px' },
  blur: { name: '高斯模糊', label: '标准差', min: 1, max: 3, initial: 2, unit: ' px' },
  noise: { name: '噪声', label: '通道振幅', min: 1, max: 16, initial: 12, unit: '' },
};

// One scale for both real images. Fitting each image independently would
// make a 50% resize look exactly like the original.
export function previewBounds(before, after) {
  return { width: Math.max(before.width, after.width), height: Math.max(before.height, after.height) };
}

export const combos = {
  rotateCrop: { name: '旋转后裁剪', steps: [{ type: 'rotate', value: 15 }, { type: 'crop', value: 70 }] },
  cropMosaic: { name: '裁剪后马赛克', steps: [{ type: 'crop', value: 60 }, { type: 'mosaic', value: 4 }] },
  scaleRotate: { name: '缩小后旋转', steps: [{ type: 'scale', value: 72 }, { type: 'rotate', value: 12 }] },
  rotateJpeg: { name: '旋转后压缩', steps: [{ type: 'rotate', value: 12 }, { type: 'jpeg', value: 90 }] },
};

const paired = ['crop', 'rotate', 'scale', 'stretch', 'distort'];

export function attackSteps(attack) {
  return attack.type === 'combo' ? combos[attack.id].steps : [attack];
}

export function attackLabel(attack) {
  if (attack.type === 'combo') return combos[attack.id].name;
  const option = effects[attack.type];
  return `${option.name} ${attack.value}${option.unit}`;
}

export function comparisonView(attack) {
  const type = typeof attack === 'string' ? attack : attack.type;
  if (type === 'combo') return attackSteps(attack).some(step => paired.includes(step.type)) ? 'pair' : 'wipe';
  return paired.includes(type) ? 'pair' : 'wipe';
}

export function geometry(width, height, type, value) {
  if (type === 'rotate') {
    const angle = value * Math.PI / 180;
    const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
    return { width: Math.ceil(width * c + height * s - 1e-9), height: Math.ceil(height * c + width * s - 1e-9), angle };
  }
  if (type === 'crop' || type === 'scale' || type === 'stretch') {
    return { width: Math.round(width * value / 100), height: type === 'stretch' ? height : Math.round(height * value / 100) };
  }
  if (type === 'distort') return { width, height };
}

export function warpDistort(data, width, height, value) {
  const output = new Uint8ClampedArray(data.length);
  const side = Math.min(width, height);
  const gx = value / 100, gy = value / 180;
  for (let i = 0; i < width * height; i++) {
    const x = i % width - width / 2 + 0.5, y = Math.floor(i / width) - height / 2 + 0.5;
    const d = 1 + (gx * x + gy * y) / side;
    const u = x / d + width / 2, v = y / d + height / 2, p = i * 4;
    output[p + 3] = 255;
    if (d <= 0.15 || u < 0 || v < 0 || u >= width - 1 || v >= height - 1) {
      output[p] = 17; output[p + 1] = 24; output[p + 2] = 39;
      continue;
    }
    const ix = Math.floor(u), iy = Math.floor(v), fx = u - ix, fy = v - iy;
    for (let c = 0; c < 3; c++) {
      const a = (iy * width + ix) * 4 + c, b = a + width * 4;
      output[p + c] = (1 - fy) * ((1 - fx) * data[a] + fx * data[a + 4]) +
        fy * ((1 - fx) * data[b] + fx * data[b + 4]);
    }
  }
  return output;
}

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
