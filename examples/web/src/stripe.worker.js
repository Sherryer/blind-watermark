import { engineFor } from './engine.js';

self.onmessage = async ({ data: job }) => {
  try {
    const { engine, image, bits, top, fullHeight } = job;
    const api = await engineFor(engine);
    const { data } = api.embedStripe(image, bits, top, fullHeight);
    self.postMessage({ data }, [data.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
