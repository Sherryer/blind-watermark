// RGB PSNR and mean luminance SSIM over non-overlapping 8×8 windows.
export function quality(a, b, width) {
  if (a.length !== b.length || width <= 0 || width % 8 || !a.length || a.length % (32 * width)) {
    throw new RangeError('Expected matching RGBA images with full 8×8 windows');
  }
  let error = 0, peak = 0, alphaChanges = 0, ssim = 0;
  const height = a.length / (4 * width);
  const c1 = 2.55 ** 2, c2 = 7.65 ** 2;
  for (let y = 0; y < height; y += 8) {
    for (let x = 0; x < width; x += 8) {
      let sx = 0, sy = 0, xx = 0, xy = 0, yy = 0;
      for (let j = 0; j < 8; j++) {
        for (let i = 0; i < 8; i++) {
          const p = ((y + j) * width + x + i) * 4;
          for (let k = p; k < p + 3; k++) {
            const diff = a[k] - b[k];
            error += diff * diff;
            peak = Math.max(peak, Math.abs(diff));
          }
          alphaChanges += +(a[p + 3] !== b[p + 3]);
          const l = 0.299 * a[p] + 0.587 * a[p + 1] + 0.114 * a[p + 2];
          const r = 0.299 * b[p] + 0.587 * b[p + 1] + 0.114 * b[p + 2];
          sx += l; sy += r; xx += l * l; xy += l * r; yy += r * r;
        }
      }
      sx /= 64; sy /= 64;
      ssim += (2 * sx * sy + c1) * (2 * (xy / 64 - sx * sy) + c2)
        / ((sx * sx + sy * sy + c1) * (xx / 64 - sx * sx + yy / 64 - sy * sy + c2));
    }
  }
  const psnr = error === 0 ? Infinity : 10 * Math.log10(255 ** 2 * width * height * 3 / error);
  return { psnr, ssim: ssim * 64 / (width * height), peak, alphaChanges };
}

export function compare(expected, actual) {
  if (actual.length !== expected.length) {
    return { ok: false, errors: null, ber: null, received: actual.length };
  }
  let errors = 0;
  for (let i = 0; i < expected.length; i++) errors += +(expected[i] !== actual[i]);
  return { ok: errors === 0, errors, ber: errors / expected.length };
}
