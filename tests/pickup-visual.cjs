'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
const end = html.lastIndexOf('})();', html.lastIndexOf('</script>'));
assert.ok(end > 0, 'game closure found');
const key = 'xingye-world-progress-v1';

// Fix the camera, player and path for pixel comparisons. Keep the actual
// collision handling, effects, game clock, drawing and save code intact.
const hook = `
  window.pickupQA = (() => {
    const surface = document.createElement('canvas');
    surface.width = 220;
    surface.height = 160;
    const ink = surface.getContext('2d', { willReadFrequently: true });
    const trail = Array.from({ length: 36 }, (_, i) => ({
      x: 34 + 2 * i, y: 80, life: (i + 1) / 36, onGround: false
    }));
    function frame(drawLayer = drawObjects) {
      const original = { ctx, player };
      try {
        player = { ...player, x: 110, y: 80, vy: 0, trail };
        ctx = ink;
        ctx.fillStyle = '#122237';
        ctx.fillRect(0, 0, 220, 160);
        drawLayer(regions[0]);
        return ctx.getImageData(0, 0, 220, 160).data;
      } finally {
        ({ ctx, player } = original);
      }
    }
    const brightness = () => frame(drawFlightTrail).reduce((sum, value) => sum + value, 0);
    let fresh;
    const matchesFresh = () => frame().every((value, i) => value === fresh[i]);
    function collect(n) {
      for (let i = 0; i < n; i++) {
        spawnLight(player.x);
        Object.assign(lights.at(-1), { y: player.y, clearance: undefined });
        update(0);
      }
    }
    return {
      run() {
        lights = []; energyFruits = [];
        spawnClock = nextFruitArrival = elapsed + 20;
        fresh = frame();
        const before = brightness();
        collect(1);
        for (let i = 0; i < 6; i++) update(1/60);
        const brighter = brightness() > before;
        const debris = particles.length;
        collect(111); // Previously enough for all 16 orbiting companions.
        for (let i = 0; i < 36; i++) update(1/60);
        const faded = matchesFresh();
        for (let i = 0; i < 60; i++) update(1/60);
        return { stageCollected, brighter, debris, faded, settled: matchesFresh() };
      },
      restored() {
        const clean = matchesFresh();
        saveFlight();
        return { clean, stageCollected, companions: readFlight().companions };
      },
      finish() {
        stageElapsed = regions[save.challengeIndex].minutes * 60 - .01;
        update(.015);
      },
      endless() {
        lights = []; energyFruits = [];
        spawnClock = elapsed + 20;
        collect(7);
        for (let i = 0; i < 60; i++) update(1/60);
        return { clean: matchesFresh(), stageCollected };
      }
    };
  })();
`;

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({
      isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, serviceWorkers: 'block'
    });
    await page.addInitScript(() => {
      localStorage.setItem('xingye-settings-music', 'false');
      const schedule = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => callback.name === 'loop' ? 0 : schedule(callback);
    });
    const url = 'https://xingye.test/';
    await page.route(url, route => route.fulfill({
      contentType: 'text/html; charset=utf-8', body: html.slice(0, end) + hook + html.slice(end)
    }));
    await page.goto(url);
    const tap = id => page.locator('#' + id).tap();
    const settled = count => page.waitForFunction(({ key, count }) => {
      const saved = JSON.parse(localStorage.getItem(key));
      return saved?.challengeIndex === 1 && saved.totalCollected === count;
    }, { key, count }, { timeout: 8000 });
    await tap('adventureModeCard');
    assert.deepEqual(await page.evaluate(() => pickupQA.run()), {
      stageCollected: 112, brighter: true, debris: 0, faded: true, settled: true
    });
    await tap('homeButton');
    await page.evaluate(key => {
      const flight = JSON.parse(localStorage.getItem(key));
      flight.companions = Array.from({ length: 16 }, (_, i) => ({
        angle: i * Math.PI / 8, radius: 48, size: 4, phase: 0
      }));
      localStorage.setItem(key, JSON.stringify(flight));
    }, key + ':flight');
    await tap('adventureModeCard');
    await tap('continueFlightButton');
    assert.deepEqual(await page.evaluate(() => pickupQA.restored()), {
      clean: true, stageCollected: 112, companions: []
    });
    await page.evaluate(() => pickupQA.finish());
    await settled(112);
    await tap('homeButton');
    await tap('endlessModeCard');
    await tap('startEndlessButton');
    assert.deepEqual(await page.evaluate(() => pickupQA.endless()), { clean: true, stageCollected: 7 });
    await settled(119);
    console.log('PASS brief trail highlight, no orbiting lights, legacy checkpoint and both scoring modes');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
