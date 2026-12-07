import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * `vite build` builds the app the API serves.
 * `vite build --mode prototype` builds a self-contained prototype into dist-prototype/:
 * the API runs inside the page on demonstration data, and every path is relative,
 * so the folder can be opened from any static host.
 */
const prototypeEntry: Plugin = {
  name: 'moveau-prototype-entry',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html.replace('/src/main.tsx', '/prototype/main.ts').replace('<title>MoveAU · Quantari Solutions</title>', '<title>MoveAU prototype · Quantari Solutions</title>'),
  },
};

// The API runs on 8787 in development; the built app is served by the API itself.
export default defineConfig(({ mode }) => {
  const prototype = mode === 'prototype';
  return {
    base: prototype ? './' : '/',
    plugins: prototype ? [react(), prototypeEntry] : [react()],
    server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8787' } },
    build: {
      target: 'es2022',
      sourcemap: !prototype,
      outDir: prototype ? 'dist-prototype' : 'dist',
      chunkSizeWarningLimit: prototype ? 2500 : 1500,
    },
  };
});
