import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { makeServer } from '../src/server.ts';

const server = makeServer();
let browser;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const executablePath = process.env.MOVEAU_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  browser = await chromium.launch({ executablePath, headless: true });
  const desktop = await browser.newContext({ viewport: { width: 1400, height: 960 } });
  const page = await desktop.newPage();
  const errors = [];
  const external = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', request => {
    if (request.request().url().startsWith(base)) return request.continue();
    external.push(request.request().url());
    return request.abort();
  });
  await page.goto(base);
  assert.equal(await page.title(), 'MoveAU | Trip planning test surface');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Skip to main content');

  const send = async text => {
    await page.getByLabel('Your request').fill(text);
    await page.getByRole('button', { name: 'Send request' }).click();
    await page.waitForFunction(() => document.querySelector('#composer').getAttribute('aria-busy') === 'false');
  };
  await page.getByRole('button', { name: 'Drive & refuel' }).click();
  assert.match(await page.getByLabel('Your request').inputValue(), /Schofields/);
  await page.getByRole('button', { name: 'Send request' }).click();
  await page.getByRole('heading', { name: 'Journey options' }).waitFor();
  assert.match(await page.locator('#results').innerText(), /Orchard Fuel/);
  await send('Avoid tolls');
  await send('I need 50 litres of U95');
  await send('No more than 5 minutes detour');
  assert.match(await page.locator('#results').innerText(), /208\.9¢\/L.*50 L/);
  assert.match(await page.locator('#results').innerText(), /Toll-free route via River/);
  assert.equal(await page.locator('#map').isVisible(), true);
  assert.ok((await page.locator('#map').getAttribute('aria-label')).includes('Schofields'));
  assert.deepEqual(external, []);
  await page.getByLabel('Load OpenStreetMap tiles for this view').check();
  await page.waitForFunction(() => document.querySelector('#map').getAttribute('aria-label').includes('Some basemap tiles are unavailable'));
  assert.ok(external.length > 0);
  assert.ok(external.every(url => url.startsWith('https://tile.openstreetmap.org/')));
  assert.equal(await page.getByRole('link', { name: '© OpenStreetMap contributors' }).isVisible(), true);
  await page.getByLabel('Load OpenStreetMap tiles for this view').uncheck();
  external.length = 0;

  await page.getByRole('button', { name: 'Train by 9 pm' }).click();
  await page.getByRole('button', { name: 'Send request' }).click();
  await page.waitForFunction(() => document.querySelector('#results').textContent.includes('Western line'));
  await page.getByLabel('Scenario').selectOption('disrupted');
  await page.waitForFunction(() => document.querySelector('#results').textContent.includes('platform 1 (reported)'));
  await send('Actually take the Metro');
  assert.match(await page.locator('#results').innerText(), /M1 Metro/);
  assert.match(await page.locator('#results').innerText(), /Arrival deadline/);
  await page.getByRole('button', { name: 'Save trip' }).click();
  await page.getByRole('button', { name: 'Trips', exact: true }).click();
  await page.getByRole('heading', { name: 'Schofields → Town Hall, Sydney' }).waitFor();
  await page.getByRole('button', { name: 'Recalculate' }).click();
  await page.waitForFunction(() => document.querySelector('#results').textContent.includes('M1 Metro'));
  await page.getByRole('button', { name: 'Trips', exact: true }).click();
  await page.getByRole('button', { name: 'Delete trip' }).click();
  assert.match(await page.locator('#saved-trips').innerText(), /will appear here/);

  await page.getByRole('button', { name: 'Preferences', exact: true }).click();
  await page.getByLabel('Saved origin').fill('Schofields');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  assert.match(await page.locator('#preferences-status').innerText(), /saved/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('moveau.preferences.v1')).savedOrigin), 'Schofields');
  await page.getByRole('button', { name: 'Delete saved preferences' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('moveau.preferences.v1')), null);

  await page.getByRole('button', { name: 'Map & data', exact: true }).click();
  await page.getByLabel('Suburb or city').fill('Town Hall');
  await page.getByRole('button', { name: 'Show on journey map' }).click();
  await page.waitForFunction(() => document.querySelector('#results').textContent.includes('Spaces unknown'));
  await page.getByRole('button', { name: 'Costs', exact: true }).click();
  await page.getByRole('heading', { name: 'Operating cost register' }).waitFor();
  assert.match(await page.locator('#cost-content').innerText(), /Approved spend \$0\.00 AUD/);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await phone.goto(base);
  await phone.getByRole('button', { name: 'Compare modes' }).click();
  await phone.getByRole('button', { name: 'Send request' }).click();
  await phone.waitForFunction(() => document.querySelector('#results').textContent.includes('Park&Ride'));
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.match(await phone.locator('#results').innerText(), /Trip cost \$5\.18 AUD/);
  console.log('Desktop and 390 px viewport checks passed: keyboard entry, scenarios A/B/C, map, parking, trips, preferences, FinOps and zero default outbound requests.');
} finally {
  if (browser) await browser.close();
  server.closeAllConnections();
  server.close();
}
