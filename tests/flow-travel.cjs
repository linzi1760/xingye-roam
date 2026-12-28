'use strict';

// Run with node tests/flow-travel.cjs dist after tools/build-web.cjs.
// The hook exists only in a disposable browser. It paints the release layers
// to a transparent canvas so last frame's pixels cannot conceal holes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(process.argv[2] || 'dist', 'trial/flow');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const cut = html.lastIndexOf('})();', html.lastIndexOf('</script>'));
const origin = 'https://flow.invalid/';
assert.ok(cut > 0);

function probe() {
  // Fix the requested device scale. CPU readback is not a display frame.
  density.fit = () => {};
  if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
  requestDraw = () => {};
  musicOn = soundOn = false;
  const plane = document.createElement('canvas');
  plane.width = canvas.width;
  plane.height = canvas.height;
  const { width, height } = plane;
  const ink = plane.getContext('2d', { willReadFrequently: true });
  ink.setTransform(DPR, 0, 0, DPR, 0, 0);
  const wait = () => new Promise(resolve => setTimeout(resolve, 12));

  async function view(i, t, travel, adventure) {
    const reg = regions[i];
    gameMode = adventure ? 'challenge' : 'endless';
    selectedSceneId = reg.id;
    save.challengeIndex = i;
    stageElapsed = adventure ? t : 0;
    elapsed = adventure ? 270 * i + t : t;
    worldOffset = travel * 35 / 58;
    const deadline = performance.now() + 22000;
    while (!flightPaint.prepare(reg.id, t, adventure).ready) {
      if (performance.now() > deadline) throw Error(reg.id + ' assets missing');
      await wait();
    }
    const frame = flightPaint.routeFrame(reg);
    if (!frame) throw Error(reg.id + ' missing frame');

    const context = ctx;
    try {
      ctx = ink;
      const clear = () => ink.clearRect(0, 0, width / DPR, height / DPR);
      const read = () => ink.getImageData(0, 0, width, height).data;
      clear();
      flightPaint.ground(frame, travel);
      const bank = read();
      for (let x = 0; x < width; x++) {
        const y0 = Math.ceil((groundSurfaceY((x + .5) / DPR, reg) + Math.max(10, H * .013)) * DPR);
        if (y0 >= height) throw Error(reg.id + ' contact outside viewport');
        for (let y = y0; y < height; y++) {
          if (bank[4 * (y * width + x) + 3] !== 255) {
            throw Error(reg.id + ' unfilled bank at ' + x + ',' + y + ' t=' + t);
          }
        }
      }
      clear();
      flightPaint.background(frame);
      flightPaint.ground(frame, travel);
      flightPaint.wash(frame);
      const rgba = read();
      for (let k = 3; k < rgba.length; k += 4) {
        if (rgba[k] !== 255) throw Error(reg.id + ' incomplete scene at ' + ((k - 3) / 4) + ' t=' + t);
      }
      return rgba;
    } finally {
      ctx = context;
    }
  }
  window.verifyTravel = async () => {
    // Begin each flight without the selector's landscape preview or a
    // previous flight in the cache. Once the opening is accepted the next
    // five seconds must fit, even if no other request has completed yet.
    // In wide Shenyang the first tile ends only two pixels past the screen.
    let starts = 0;
    for (let i = 0; i < 5; i++) {
      for (const adventure of [false, true]) {
        flightPaint.clear();
        paintingImages.clear();
        const id = regions[i].id;
        await view(i, 0, 0, adventure);
        let x = -Infinity;
        for (let frame = 1; frame <= 300; frame++) {
          const f = flightPaint.prepare(id, frame / 60, adventure);
          if (!f.ready || f.position <= x) throw Error(id + ' opening interrupted at ' + frame + '/60 s');
          x = f.position;
        }
        starts++;
      }
    }
    let samples = 0;
    const period = bankShape.period;
    for (let i = 0; i < 5; i++) {
      const id = regions[i].id;
      flightPaint.prune(id, regions[i + 1].id);
      await view(i, 0, 0, true);
      samples++;
      for (const t of [10, 41, 90.5, 160, 246, 265.2]) {
        await view(i, t, (t * 80) % period, true);
        samples++;
      }
      // Put the deepest part of the Haihe in the middle of the next
      // panorama before its lower shoreline has finished coming into view.
      // Test independent offsets because the route speed varies by viewport.
      if (id === 'tianjin') {
        for (const t of [220.55, 222, 239, 243, 246, 249]) {
          for (const x of [.03, .5, .97]) {
            await view(i, t, period + .99 / .0034 - W * x, true);
            samples++;
          }
        }
      }
      if (i < 4) {
        const travel = period - W * .48;
        const last = await view(i, 270, travel, true);
        const next = await view(i + 1, 0, travel, true);
        for (let k = 0; k < last.length; k++) {
          if (last[k] !== next[k]) throw Error('Discontinuity leaving ' + id + ' at byte ' + k);
        }
        samples += 2;
      }
      // The free-flight scroll repeats. Locate the wrap using the actual
      // renderer and sample its left, centre and right edge positions.
      const a = flightPaint.prepare(id, 0, false);
      const speed = flightPaint.prepare(id, 1, false).position - a.position;
      if (!(speed > 0)) throw Error(id + ' stalled');
      for (const part of maps[id].near) {
        const x = part.start || maps[id].w;
        for (const fraction of [.001, .5, .999]) {
          let t = (x - a.left - a.span * fraction) / speed;
          if (t < 0) t += maps[id].w / speed;
          await view(i, t, period - W * fraction, false);
          samples++;
        }
      }
    }
    // Sample the falling leaves at their actual animated angles,
    // including the turn at 176.483s on a software-rendered landscape.
    let clock = 0;
    for (let tick = 1; tick <= 10597; tick++) {
      clock += 1 / 60;
      if (tick < 10581) continue;
      await view(3, clock, clock * (844 * 90 / 846), false);
      samples++;
    }
    return { samples, joins: 4, starts };
  };
}

// Hold back the large cover. The small one must match the viewport and
// flight textures must wait for the cover or an explicit mode selection.
async function checkHome(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const portrait = height > width;
  const requests = [], errors = [];
  const covers = html.match(/<picture class="home-scenery"[\s\S]*?<\/picture>/)[0]
    .match(/assets\/[a-f0-9]+\.webp/g);
  const cover = covers[portrait ? 0 : 1];
  let release;
  const held = new Promise(resolve => { release = resolve; });
  try {
    page.on('pageerror', e => errors.push(e.message));
    await page.route(origin + '**', async route => {
      const file = route.request().url().slice(origin.length);
      if (!file) return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
      if (!/^assets\/[a-f0-9]+\.(webp|mp3|svg|png)$/.test(file)) return route.abort();
      requests.push(file);
      if (file === cover) {
        await held;
        if (portrait) return route.abort();
      }
      return route.fulfill({ path: path.join(root, file) });
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const menu = await page.evaluate(async () => {
      const picture = document.querySelector('#homeScreen picture');
      const link = [...document.querySelectorAll('link[as=image]')].find(l => matchMedia(l.media).matches);
      const thumb = new Image();
      thumb.src = link.href;
      await thumb.decode();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const style = getComputedStyle(picture);
      return {
        preview: link.getAttribute('href'), avatar: document.querySelector('.profile-avatar').getAttribute('src'),
        matches: style.backgroundImage.includes(link.href) &&
          style.backgroundPosition === getComputedStyle(picture.querySelector('img')).objectPosition,
        portrait: thumb.width < thumb.height
      };
    });
    assert.equal(menu.matches, true);
    assert.equal(menu.portrait, portrait);
    assert.ok(fs.statSync(path.join(root, menu.preview)).size < 10240);
    assert.deepEqual(requests.slice().sort(), [menu.preview, menu.avatar, cover].sort());
    if (portrait) {
      await page.tap('#adventureModeCard');
      await page.waitForSelector('#journalDetail.decoded', { state: 'attached' });
      assert.ok(await page.locator('#journalDetail').evaluate(img => img.naturalWidth > 0));
      await page.tap('#continueFlightButton');
      await page.waitForSelector('#pauseButton');
      release(); // Simulate the original failing after the player has started.
    } else {
      release();
      await page.locator('#homeScreen picture img').evaluate(img => img.decode());
      await page.tap('#endlessModeCard');
      await page.tap('#startEndlessButton');
    }
    await page.waitForSelector('#pauseButton');
    await page.tap('#pauseButton');
    await page.waitForSelector('#resumeButton');
    assert.deepEqual(errors, []);
    console.log('PASS slow home cover and first tap', width, height);
  } finally {
    release();
    await page.close();
  }
}

// Exercise the actual animation loop with a missing sky, then an entire
// missing station. Accelerate only the approach to each boundary.
async function checkStreaming(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const errors = [];
  const air = JSON.parse(html.split('  const airArt = ')[1].split(';')[0]);
  const blocked = new Set([air.rose.src, air.rose.low]);
  let outage = false, denied = 0;
  const hook = `
    musicOn = soundOn = false;
    window.flowTest = {
      seek(t) { elapsed = stageElapsed = t; nextCheckpoint = t + 5; startPickupRoute(2); },
      read() {
        return { elapsed, worldOffset, paused, running, stage:save.challengeIndex, y:player.y,
          ready:!!paintingCache?.route?.ready, status:$("flowStatus")?.innerText || "" };
      }
    };
  `;
  try {
    page.on('pageerror', e => errors.push(e.message));
    await page.route(origin + '**', route => {
      const file = route.request().url().slice(origin.length);
      if (!file) return route.fulfill({ body: html.slice(0,cut) + hook + html.slice(cut), contentType:'text/html' });
      if (outage || blocked.has(file)) { denied++; return route.abort(); }
      if (!/^assets\/[a-f0-9]+\.(webp|mp3|svg|png)$/.test(file)) return route.abort();
      return route.fulfill({ path: path.join(root, file) });
    });
    await page.goto(origin, { waitUntil:'domcontentloaded' });
    await page.tap('#adventureModeCard');
    await page.tap('#continueFlightButton');
    const read = () => page.evaluate(() => flowTest.read());
    await page.waitForFunction(() => flowTest.read().ready && flowTest.read().elapsed > .1);
    const start = await read();
    await page.evaluate(() => flowTest.seek(31.1));
    await page.waitForTimeout(1200);
    const after = await read();
    console.log('missing sky', { denied, start, after });
    assert.ok(denied && after.elapsed > 31.3 && after.worldOffset > start.worldOffset && !after.paused);
    await page.keyboard.down('Space');
    await page.waitForFunction(y => flowTest.read().y < y - 10, after.y, { timeout: 3000 });
    await page.keyboard.up('Space');
    outage = true;
    await page.evaluate(() => flowTest.seek(269.85));
    await page.waitForFunction(() => flowTest.read().stage === 1, null, { timeout: 4000 });
    await page.setViewportSize({ width:844, height:390 });
    await page.waitForFunction(() => flowTest.read().elapsed > 270.3);
    assert.equal((await read()).ready, false);
    await page.tap('#pauseButton');
    const frozen = await read();
    await page.waitForTimeout(200);
    assert.ok(frozen.paused && (await read()).elapsed === frozen.elapsed);
    await page.tap('#resumeButton');
    outage = false;
    blocked.clear();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(t => flowTest.read().ready && flowTest.read().elapsed > t, frozen.elapsed);
    assert.deepEqual(errors, []);
    console.log('PASS missing sky, input, offline handoff, rotation, manual pause and network recovery');
  } finally { await page.close(); }
}

// Drop all image and audio responses. The menu and the playable, moving
// layers must both exist without relying on the browser's HTTP cache.
async function checkEmbedded(browser) {
  const page = await browser.newPage({ viewport: { width:390, height:844 }, hasTouch:true, isMobile:true });
  const errors = [];
  const hook = `
    musicOn = soundOn = false;
    window.checkBases = async () => {
      const images = [];
      for (const r of regions) {
        const card = new Image();
        card.src = compactURL(cardArt[r.id]);
        images.push(card);
      }
      for (const m of Object.values(maps)) {
        images.push(...[m.bank, m.far, m.join, m.lit, ...m.near].filter(Boolean).map(baseLayer));
      }
      images.push(...Object.values(airArt).map(baseLayer));
      await Promise.all(images.map(i => i.decode()));
      if (images.some(i => !i.naturalWidth)) throw Error('empty embedded image');
      return images.length;
    };
    window.localFlightState = () => {
      const f = paintingCache?.route;
      return running && !paused && elapsed > .2 && !f?.ready && f?.entry.bank.base &&
        !f.backing && f.first.base && f.entry.part0.base && worldOffset > 0 ? elapsed : 0;
    };
  `;
  try {
    page.on('pageerror', e => errors.push(e.message));
    await page.route(origin + '**', route => route.request().url() === origin
      ? route.fulfill({body:html.slice(0,cut) + hook + html.slice(cut),contentType:'text/html; charset=utf-8'})
      : route.abort());
    await page.goto(origin, {waitUntil:'domcontentloaded'});
    await page.tap('#adventureModeCard');
    await page.locator('#journalArt').evaluate(i => i.decode());
    assert.ok(await page.locator('#journalArt').evaluate(i => i.naturalWidth >= 320));
    await page.tap('#continueFlightButton');
    await page.waitForFunction(() => localFlightState() > 0);
    const before = await page.evaluate(() => localFlightState());
    await page.setViewportSize({ width:844, height:390 });
    await page.waitForFunction(t => localFlightState() > t + .3, before);
    assert.equal(await page.evaluate(() => checkBases()), 70);
    assert.deepEqual(errors, []);
    console.log('PASS embedded cards, layers, offline flight and rotation');
  } finally { await page.close(); }
}

async function check(browser, width, height, dpr, rescue) {
  const page = await browser.newPage({
    viewport: { width, height }, deviceScaleFactor: dpr, reducedMotion: 'no-preference',
    hasTouch: true, isMobile: true, serviceWorkers: 'block'
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 160)));
  try {
    const blocked = new Set();
    if (rescue) {
      for (const m of html.matchAll(/"src":"(assets\/[a-f0-9]+\.webp)","low":/g)) blocked.add(m[1]);
      assert.ok(blocked.size > 40);
    }
    const source = html.slice(0, cut) + '(' + probe.toString() + ')();\n' + html.slice(cut);
    await page.route(origin + '**', route => {
      const file = route.request().url().slice(origin.length);
      if (!file) return route.fulfill({ body: source, contentType: 'text/html; charset=utf-8' });
      if (blocked.has(file) || !/^assets\/[a-z0-9]+\.(svg|mp3|png|webp)$/.test(file)) return route.abort();
      return route.fulfill({ path: path.join(root, file) });
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const result = await page.evaluate(() => window.verifyTravel());
    assert.deepEqual(errors, []);
    assert.equal(result.starts, 10);
    assert.ok(result.samples >= 159);
    console.log('PASS', width, height, dpr, rescue ? 'backup' : 'full', result);
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ['--mute-audio']
  });
  try {
    await checkEmbedded(browser);
    await checkStreaming(browser);
    await checkHome(browser, 390, 844);
    await checkHome(browser, 844, 390);
    for (const rescue of [false, true]) {
      await check(browser, 390, 753, 1, rescue);
      await check(browser, 844, 390, 1, rescue);
      await check(browser, 844, 390, 1.5, rescue);
    }
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error.stack.slice(0, 1200));
  process.exitCode = 1;
});
