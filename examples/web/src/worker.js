import { engineFor } from './engine.js';
import { embedFrame, workerCount } from './parallel.js';
import { maskBits, passwordMask } from '../../../packages/blind-watermark/src/payload.ts';
import { fastPng } from './png.js';
import { adjust, attackSteps, geometry, quality, warpDistort } from './experiment.js';

async function draw(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('无法创建画布，请缩小图片后再试');
    ctx.drawImage(bitmap, 0, 0);
    return ctx;
  } finally {
    bitmap.close();
  }
}

const pixels = ctx => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);

async function disturb(ctx, { type, value }) {
  const { canvas } = ctx;
  const { width, height } = canvas;
  if (type === 'distort') {
    const frame = pixels(ctx);
    const output = new OffscreenCanvas(width, height);
    const target = output.getContext('2d');
    target.putImageData(new ImageData(warpDistort(frame.data, width, height, value), width, height), 0, 0);
    return output.convertToBlob();
  }
  const size = geometry(width, height, type, value);
  if (size) {
    const output = new OffscreenCanvas(size.width, size.height);
    const target = output.getContext('2d');
    if (type === 'rotate') {
      target.fillStyle = '#111827';
      target.fillRect(0, 0, size.width, size.height);
      target.translate(size.width / 2, size.height / 2);
      target.rotate(size.angle);
      target.drawImage(canvas, -width / 2, -height / 2);
    } else if (type === 'crop') {
      target.drawImage(canvas, -Math.floor((width - size.width) / 2), -Math.floor((height - size.height) / 2));
    } else {
      target.drawImage(canvas, 0, 0, size.width, size.height);
    }
    return output.convertToBlob();
  }
  switch (type) {
    case 'jpeg':
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, width, height);
      return canvas.convertToBlob({ type: 'image/jpeg', quality: value / 100 });
    case 'mask': {
      const scale = Math.sqrt(value / 100);
      ctx.fillStyle = 'white';
      ctx.fillRect(width * (1 - scale) / 2, height * (1 - scale) / 2, width * scale, height * scale);
      break;
    }
    case 'mosaic': {
      const small = new OffscreenCanvas(Math.ceil(width / value), Math.ceil(height / value));
      small.getContext('2d').drawImage(canvas, 0, 0, width / value, height / value);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(small, 0, 0, small.width * value, small.height * value);
      break;
    }
    case 'blur': {
      if (!('filter' in ctx)) throw new Error('当前浏览器不支持画布模糊');
      const output = new OffscreenCanvas(width, height);
      const target = output.getContext('2d');
      target.filter = `blur(${value}px)`;
      target.drawImage(canvas, 0, 0);
      return output.convertToBlob();
    }
    case 'noise':
    case 'light': {
      const frame = pixels(ctx);
      adjust(frame.data, type, value);
      ctx.putImageData(frame, 0, 0);
      break;
    }
    default: throw new Error('未知的干扰类型');
  }
  return canvas.convertToBlob();
}

async function run({ action, engine, source, bits, effect, parallel, fast, password }) {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new Error('此浏览器不支持 Worker 画布，请使用新版 Chrome 或 Edge');
  }
  const times = {};
  let last = performance.now();
  function lap(key) {
    const now = performance.now();
    times[key] = now - last;
    last = now;
  }
  if (password && !globalThis.crypto?.subtle) throw new Error('使用口令需要通过 HTTPS 或 localhost 打开实验室');
  const mask = await passwordMask(password);
  const api = await engineFor(engine);
  lap('init');
  let original, disturbed;
  if (action === 'embed') {
    const ctx = await draw(source);
    lap('draw');
    original = pixels(ctx);
    lap('read');
    const count = workerCount(original.width, original.height, parallel, navigator.hardwareConcurrency);
    const marked = await embedFrame(api, original, maskBits(bits, mask), engine, count);
    lap('core');
    if (!fast) ctx.putImageData(new ImageData(marked.data, marked.width, marked.height), 0, 0);
    lap('write');
    source = fast ? fastPng(marked) : await ctx.canvas.convertToBlob();
    lap('png');
    // Report a usable PNG immediately. Verification below decodes that Blob,
    // not the in-memory image, and is deliberately outside generation time.
    self.postMessage({ phase: 'generated', blob: source, times, count });
  } else if (action === 'disturb') {
    for (const step of attackSteps(effect)) {
      disturbed = await disturb(await draw(source), step);
      if (step.type === 'jpeg' && disturbed.type !== 'image/jpeg') throw new Error('浏览器未能生成 JPEG');
      source = disturbed;
    }
    lap('disturb');
  }
  const frame = pixels(await draw(source));
  lap('decode');
  // Preview the exact encoded file we just decoded, even if blind reading
  // takes a while or the packet cannot be recovered.
  if (disturbed) self.postMessage({ phase: 'disturbed', disturbed, width: frame.width, height: frame.height });
  let result;
  try {
    result = api.extract(frame);
  } catch (error) {
    // A missing watermark is a completed read with no bits, not a Worker error.
    if (!(error instanceof RangeError)) throw error;
  }
  const recovered = result && maskBits(result.bits, mask);
  lap('extract');
  const metrics = original ? quality(original.data, frame.data) : undefined;
  self.postMessage({ phase: 'done', times, bits: recovered, metrics }, recovered ? [recovered.buffer] : []);
}

self.onmessage = ({ data }) => {
  run(data).catch(error => self.postMessage({ phase: 'error', message: error.message }));
};
