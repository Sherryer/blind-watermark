import { defineConfig } from 'vite';

// Hoisted icon packages may resolve an older React peer from the workspace.
export default defineConfig({
  // Resolve the module workers, sample images and WASM next to the site,
  // including when Pages serves it under /blind-watermark/.
  base: './',
  resolve: { dedupe: ['react', 'react-dom'] },
});
