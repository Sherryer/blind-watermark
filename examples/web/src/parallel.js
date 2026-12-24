// One job at a time per coordinator. The coordinator computes the last
// stripe itself; the first N−1 are transferred to persistent child workers.
const pool = [];
const TILE = 8;

export function workerCount(width, height, parallel, concurrency) {
  if (!parallel || width * height < 1024 * 1024 || typeof Worker === 'undefined') return 1;
  return Math.min(4, concurrency || 2, Math.floor(height / TILE));
}

function dispatch(worker, job) {
  return new Promise((resolve, reject) => {
    worker.onerror = event => reject(new Error(event.message || '分片 Worker 出错'));
    worker.onmessageerror = () => reject(new Error('无法读取分片结果'));
    worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.data);
    worker.postMessage(job, [job.image.data.buffer]);
  });
}

export async function embedFrame(api, frame, bits, engine, count) {
  if (count === 1) return api.embed(frame, bits);
  const { width, height, data } = frame;
  const rows = Math.floor(height / TILE);
  const output = new Uint8ClampedArray(data.length);
  const tasks = [];
  let top = 0;
  for (let i = 0; i < count - 1; i++) {
    pool[i] ??= new Worker(new URL('./stripe.worker.js', import.meta.url), { type: 'module' });
    const end = Math.floor(rows * (i + 1) / count) * TILE;
    const offset = top * width * 4;
    const image = { width, height: end - top, data: data.slice(offset, end * width * 4) };
    const job = { image, top, fullHeight: height, engine, bits };
    tasks.push(dispatch(pool[i], job).then(part => output.set(part, offset)));
    top = end;
  }
  const offset = top * width * 4;
  const last = { width, height: height - top, data: data.subarray(offset) };
  output.set(api.embedStripe(last, bits, top, height).data, offset);
  await Promise.all(tasks);
  return { width, height, data: output };
}
