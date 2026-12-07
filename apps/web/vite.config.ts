import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The API runs on 8787 in development; the built app is served by the API itself.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8787' } },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1500 },
});
