import { defineConfig } from 'vite';

// Hoisted icon packages may resolve an older React peer from the workspace.
export default defineConfig({
  resolve: { dedupe: ['react', 'react-dom'] },
});
