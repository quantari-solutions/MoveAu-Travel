import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin, type PluginOption } from 'vite';

/**
 * `vite build` builds the app the API serves.
 * `vite build --mode prototype` builds a self-contained prototype into dist-prototype/:
 * the API runs inside the page on demonstration data, and every path is relative,
 * so the folder can be opened from any static host.
 * `vite build --mode app` builds the iOS and Android apps' web layer into dist-app/
 * (Capacitor copies it into the native projects). With VITE_API_BASE set, for example
 * https://api.example.com/api/v1, the app talks to that API; without it, the app is
 * the demo and runs the API inside itself on demonstration data, like the prototype.
 */
const demoEntry = (title: string): Plugin => ({
  name: 'moveau-demo-entry',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html.replace('/src/main.tsx', '/prototype/main.ts').replace('<title>MoveAU · Quantari Solutions</title>', `<title>${title}</title>`),
  },
});

// The API runs on 8787 in development; the built app is served by the API itself.
export default defineConfig(({ mode }) => {
  const prototype = mode === 'prototype';
  const app = mode === 'app';
  const appIsDemo = app && !loadEnv(mode, process.cwd(), 'VITE_').VITE_API_BASE;
  const plugins: PluginOption[] = [react()];
  if (prototype) plugins.push(demoEntry('MoveAU prototype · Quantari Solutions'));
  if (appIsDemo) plugins.push(demoEntry('MoveAU'));
  return {
    base: prototype || app ? './' : '/',
    plugins,
    server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8787' } },
    preview: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8787' } },
    build: {
      target: app ? ['es2022', 'safari16', 'chrome111'] : 'es2022',
      sourcemap: !prototype && !app,
      outDir: prototype ? 'dist-prototype' : app ? 'dist-app' : 'dist',
      chunkSizeWarningLimit: prototype || appIsDemo ? 2500 : 1500,
    },
  };
});
