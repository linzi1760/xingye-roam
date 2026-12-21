'use strict';

// Simulate an HTML response stalled immediately before the game logic.
// A tap on the visible menu must survive this gap and fire exactly once.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { gzipSync } = require('node:zlib');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2] || 'dist');
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const boundary = html.lastIndexOf('<script>');
assert.ok(boundary > html.indexOf('id="endlessModeCard"'));
assert.ok(gzipSync(html).length < 100 * 1024, 'Keep the interactive HTML under 100 KiB gzipped');
const types = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript',
  '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
let finishHTML;
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const name = url.pathname.slice('/play/'.length) || 'index.html';
  if (!url.pathname.startsWith('/play/') ||
      !/^(?:index\.html|sw\.js|assets\/[a-f0-9]{24}\.(?:webp|png|svg))$/.test(name)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': types[path.extname(name)] });
  if (name === 'index.html' && url.search === '?delayed') {
    res.write(html.slice(0, boundary));
    finishHTML = () => res.end(html.slice(boundary));
  } else res.end(fs.readFileSync(path.join(dist, name)));
});

async function checkSlowScene(browser, base) {
  const context = await browser.newContext({ isMobile: true, hasTouch: true,
    serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const art = html.match(/jiangnanPlate\.src = "(assets\/[^"]+)"/)[1];
  let release, held = false;
  const gate = new Promise(resolve => { release = resolve; });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route(base + art, async route => {
      held = true;
      await gate;
      await route.continue();
    });
    await page.addInitScript(() => {
      localStorage.setItem('xingye-world-progress-v1', JSON.stringify({
        challengeIndex: 9, completed: false, totalCollected: 1, unlocked: ['inner-mongolia', 'suzhou']
      }));
      window.framesBeforeAudio = 0;
      window.device = null;
      const Native = window.AudioContext;
      window.AudioContext = class extends Native {
        constructor(...args) {
          super(...args);
          window.device = this;
        }
      };
      document.addEventListener('click', () => {
        requestAnimationFrame(() => { if (!window.device) window.framesBeforeAudio++; });
      }, { once: true, capture: true });
    });
    await page.goto(base);
    await page.locator('#adventureModeCard').tap();
    await page.waitForFunction(() => window.device?.state === 'running');
    assert.equal(await page.evaluate(() => window.framesBeforeAudio), 1);
    assert.match(await page.locator('#locationName').textContent(), /苏州/);
    // Let the real checkpoint timer prove that physics advances before the artwork arrives.
    await page.waitForFunction(() => {
      const flight = JSON.parse(localStorage.getItem('xingye-world-progress-v1:flight'));
      return flight?.scene === 'suzhou' && flight.worldOffset > 0;
    }, null, { timeout: 15000 });
    assert.ok(held);
    const loaded = page.waitForResponse(base + art);
    release();
    assert.ok((await loaded).ok());
    await page.locator('#pauseButton').tap();
    await page.locator('#resumeButton').tap();
    assert.deepEqual(errors, []);
    console.log('PASS first frame before audio and flight during slow Suzhou download');
  } finally {
    release();
    await context.close();
  }
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/play/';
    await checkSlowScene(browser, base);
    const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: {width: 390, height: 844} });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base + 'index.html?delayed', { waitUntil: 'commit' });
    await page.locator('#endlessModeCard').tap();
    assert.ok(await page.locator('#sceneSelectScreen').isHidden());
    finishHTML();
    await page.locator('#startEndlessButton').waitFor({ state: 'visible' });
    await page.locator('#startEndlessButton').tap();
    await page.locator('#pauseButton').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.goto(base);
    await page.locator('.home-scenery img').evaluate(img => img.decode());
    await page.setViewportSize({ width: 844, height: 390 });
    await page.locator('.home-scenery img').evaluate(img => img.decode());
    await page.locator('#adventureModeCard').tap();
    await page.locator('#pauseButton').tap();
    await page.locator('#resumeButton').tap();
    assert.deepEqual(errors, []);
    console.log('PASS web start, delayed first tap, offline art and gameplay');
  } finally {
    await browser.close();
    server.close();
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
