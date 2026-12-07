/**
 * Entry point of the shareable prototype build (`npm run build:prototype`).
 * It starts the in-page API on demonstration data, then loads the normal app.
 */
import { installFetch, startBrowserApi } from './browser-api';

const root = document.getElementById('root');
const say = (text: string) => {
  if (root) root.innerHTML = `<p style="margin:0;padding:48px 24px;font:15px/1.5 system-ui,sans-serif;color:#c5cad6;background:#050508;min-height:100%">${text}</p>`;
};
say('Starting the MoveAU prototype…');

try {
  const { api } = await startBrowserApi({ keepRefreshing: true });
  installFetch(api);
  await import('../src/main');
} catch (error) {
  console.error(error);
  say('The prototype could not start in this browser.');
}
