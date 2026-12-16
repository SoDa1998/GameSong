import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The UI lives in ui/; Tauri loads the built files from dist-ui/ (see src-tauri/tauri.conf.json).
export default defineConfig({
  root: 'ui',
  plugins: [react()],
  clearScreen: false,
  server: { port: 1431, strictPort: true },
  build: { outDir: '../dist-ui', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1500 },
});
