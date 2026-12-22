#!/usr/bin/env node
/**
 * The device sweep: opens the built app as each iPhone, iPad and desktop
 * browser MoveAU supports, visits every tab, and fails the build when any
 * of them shows a page error, scrolls sideways, or pushes the tab bar, the
 * search bar or the map buttons off the screen. Screenshots of every
 * device and tab land in apps/web/device-shots for a person to look at.
 *
 * Runs against a server at WEB_URL (default http://127.0.0.1:5173) that
 * proxies /api to a MoveAU API in demo mode: `vite dev` or `vite preview`.
 * Safari is checked with Playwright's WebKit when it is installed
 * (`npx playwright install webkit`); otherwise it is skipped with a note,
 * never passed silently.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// createRequire honours NODE_PATH, so a global Playwright install works as well as the devDependency.
const { chromium, devices, webkit } = createRequire(import.meta.url)('playwright');

const WEB_URL = process.env.WEB_URL ?? 'http://127.0.0.1:5173';
const OUT = resolve(process.env.DEVICE_SHOTS ?? 'apps/web/device-shots');
mkdirSync(OUT, { recursive: true });

/** Every size the app must fit: the smallest iPhone to the largest, iPads both ways, and a desktop window. */
const PROFILES = [
  ['iPhone SE', 'iPhone SE'],
  ['iPhone 13 Mini', 'iPhone 13 Mini'],
  ['iPhone 15 Pro Max', 'iPhone 15 Pro Max'],
  ['iPhone 15 Pro Max landscape', 'iPhone 15 Pro Max landscape'],
  ['iPad Mini', 'iPad Mini'],
  ['iPad Pro 11', 'iPad Pro 11'],
  ['iPad Pro 11 landscape', 'iPad Pro 11 landscape'],
  ['Desktop Chrome', 'Desktop Chrome'],
  ['Desktop Safari', 'Desktop Safari'],
];
const TABS = ['Where to', 'Drive', 'Plan trip', 'Dashboard', 'Profile'];
const GEO = { longitude: 150.9244, latitude: -33.6913 };

const failures = [];
const notes = [];
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** Whether an element sits wholly inside the window. */
const inside = (box, width, height) => box && box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1;

async function checkProfile(name, deviceName) {
  const device = devices[deviceName];
  if (!device) throw new Error(`Playwright has no device named ${deviceName}`);
  const wantsWebkit = device.defaultBrowserType === 'webkit';
  let browser;
  try {
    browser = await (wantsWebkit ? webkit : chromium).launch();
  } catch (error) {
    if (wantsWebkit) {
      // Chromium stands in for Safari's size here; the engine itself is checked where WebKit is installed (CI).
      notes.push(`${name}: WebKit is not installed here, so its size was checked in Chromium (${String(error.message).split('\n')[0]})`);
      browser = await chromium.launch();
    } else throw error;
  }
  const ctx = await browser.newContext({ ...device, ...(browser.browserType().name() === 'chromium' ? { defaultBrowserType: undefined } : {}), geolocation: GEO, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error.message).split('\n')[0]));
  const width = device.viewport.width;
  const height = device.viewport.height;
  const fail = (what) => failures.push(`${name}: ${what}`);
  try {
    await page.goto(WEB_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    // The opening film plays on a first launch; a tap ends it.
    // Its 3D scene is fetched first, behind a plain black cover: wait for the app, and for that cover to give way to the film.
    await page.waitForSelector('.app', { timeout: 30_000 });
    await page.waitForFunction(() => !document.querySelector('.intro-wait'), null, { timeout: 30_000 }).catch(() => fail('the opening film never loaded'));
    const intro = page.locator('.intro');
    if (await intro.count()) {
      // The 3D film renders in software on CI, which can keep the page busy: allow the tap time to land,
      // and if Playwright still cannot click, send the same press and release the opening listens for.
      await intro.click({ position: { x: 40, y: 40 }, timeout: 10_000 }).catch(() => page.evaluate(() => {
        const el = document.querySelector('.intro');
        el?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 40, clientY: 40 }));
        el?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 40, clientY: 40 }));
      }).catch(() => undefined));
      await page.waitForFunction(() => !document.querySelector('.intro'), null, { timeout: 15_000 }).catch(() => fail('the opening did not end after a tap'));
    }
    await page.waitForSelector('.tabbar', { timeout: 30_000 });
    // The welcome questions show on a first launch: they must fit the screen, and Skip all must close them.
    const welcome = page.locator('.onboard-sheet');
    if (await welcome.count()) {
      // It slides up into place; measure it once it has settled.
      await page.waitForTimeout(700);
      const sheet = await welcome.boundingBox();
      if (!sheet || !inside(sheet, width, height)) fail('the welcome questions are not fully on screen');
      await page.screenshot({ path: `${OUT}/${slug(name)}-welcome.png` });
      await page.getByRole('button', { name: 'Skip all' }).click();
      await page.waitForFunction(() => !document.querySelector('.onboard'), null, { timeout: 5_000 }).catch(() => fail('the welcome questions did not close on Skip all'));
    } else fail('the welcome questions did not show on a first launch');
    for (const tab of TABS) {
      await page.getByRole('link', { name: tab, exact: true }).first().click();
      await page.waitForTimeout(tab === 'Drive' ? 1_500 : 600);
      const measures = await page.evaluate(() => {
        const box = (selector) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const r = element.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          tabbar: box('.tabbar'),
          search: box('.map-search-row'),
          fabs: box('.map-fabs'),
          main: box('main'),
          overflowing: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > window.innerWidth + 1) && getComputedStyle(el).position !== 'fixed' && !el.closest('.map, .maplibregl-map, .mode-chips, .map-chips, .segmented, .chips, [data-scroll-x]'); }).slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`),
        };
      });
      if (measures.scrollWidth > measures.innerWidth + 1) fail(`${tab}: the page scrolls sideways (${measures.scrollWidth}px wide in a ${measures.innerWidth}px window)`);
      if (measures.overflowing.length) fail(`${tab}: spills past the right edge: ${measures.overflowing.join(', ')}`);
      if (!inside(measures.tabbar, width, height)) fail(`${tab}: the tab bar is not fully on screen`);
      if (tab === 'Drive') {
        if (!inside(measures.search, width, height)) fail('Drive: the search bar is not fully on screen');
        if (!inside(measures.fabs, width, height)) fail('Drive: the map buttons are not fully on screen');
      }
      await page.screenshot({ path: `${OUT}/${slug(name)}-${slug(tab)}.png` });
    }
    if (errors.length) fail(`page errors: ${[...new Set(errors)].join(' | ')}`);
  } catch (error) {
    fail(`could not be checked: ${String(error.message).split('\n')[0]}`);
  } finally {
    await browser.close();
  }
}

for (const [name, deviceName] of PROFILES) {
  await checkProfile(name, deviceName);
  console.log(`checked ${name}`);
}
for (const note of notes) console.log(`note: ${note}`);
if (failures.length) {
  console.error(`\n${failures.length} device problem(s):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error(`\nScreenshots: ${OUT}`);
  process.exit(1);
}
console.log(`\nEvery device fits. Screenshots: ${OUT}`);
