'use strict';

// Run with node tests/flow-travel.cjs dist after tools/build-web.cjs.
// The hook exists only in a disposable browser. It paints the release layers
// to a transparent canvas so last frame's pixels cannot conceal holes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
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

// Keep the full cover pending. The matching embedded miniature, carousel
// and saved-stop warmup must not depend on its response.
async function checkHome(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const portrait = height > width;
  const requests = [], errors = [];
  await page.addInitScript(()=>localStorage.setItem('xingye-flow-settings-music','false'));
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
    await checkFixedHome(page);
    const menu = await page.evaluate(async () => {
      const picture = document.querySelector('#homeScreen picture');
      const source = picture.querySelector('source');
      const thumb = new Image();
      const style = getComputedStyle(picture);
      thumb.src = style.backgroundImage.slice(5,-2);
      await thumb.decode();
      return {
        original: matchMedia(source.media).matches ? source.srcset : picture.querySelector('img').getAttribute('src'),
        previewBytes: atob(thumb.src.split(',')[1]).length,
        matches: thumb.src.startsWith('data:image/webp;base64,') &&
          style.backgroundPosition === getComputedStyle(picture.querySelector('img')).objectPosition,
        portrait: thumb.width < thumb.height,
        progress: document.getElementById('launchTrack').getAttribute('aria-valuenow')
      };
    });
    assert.equal(menu.matches, true);
    assert.equal(menu.portrait, portrait);
    assert.ok(menu.previewBytes < 10240);
    assert.equal(menu.original, cover);
    assert.equal(menu.progress,'100');
    assert.ok(!requests.includes(covers[portrait ? 1 : 0]));
    assert.ok(requests.includes(cover));
    await page.touchscreen.tap(Math.round(width/2),Math.round(height/2));
    assert.equal(await page.getAttribute('#homeMusic','data-muted'),'true');
    assert.ok(await page.evaluate(()=>document.getElementById('introMusic').paused));
    assert.ok(!requests.some(file=>file.endsWith('.mp3')));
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
    assert.equal(await page.locator('#launchTrack').getAttribute('aria-valuenow'),'100');
    assert.ok(await page.locator('#launchPanel').isHidden());
    await page.tap('#pauseButton');
    await page.waitForSelector('#resumeButton');
    assert.deepEqual(errors, []);
    console.log('PASS slow home cover and first tap', width, height);
  } finally {
    release();
    await page.close();
  }
}

// Check decoded samples as well as the transport. A pressed icon or a
// moving media clock alone is not evidence of audible music.
async function checkIntroSignal(page) {
  const result = await page.evaluate(async () => {
    const song = document.getElementById('introMusic');
    const meter = new AudioContext();
    const stream = song.captureStream();
    try {
      const source = meter.createMediaStreamSource(stream);
      const analyser = meter.createAnalyser();
      source.connect(analyser);
      const values = new Float32Array(analyser.fftSize);
      let peak = 0;
      for (let n=0; n<40 && peak<.01; n++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        analyser.getFloatTimeDomainData(values);
        peak = Math.max(peak,...values.map(Math.abs));
      }
      return { peak, active: !song.muted && song.volume>0 && !song.paused,
        state:meter.state, shown:document.getElementById('homeMusic').dataset.active };
    } finally {
      for (const track of stream.getTracks()) track.stop();
      await meter.close();
    }
  });
  assert.equal(result.active,true);
  assert.equal(result.shown,'true');
  assert.ok(result.peak>.001,JSON.stringify(result));
  return result.peak;
}

async function hearIntro(page) {
  await page.waitForFunction(() => {
    const song=document.getElementById('introMusic');
    return (!song.paused && song.currentTime>.05) || document.getElementById('homeMusic').dataset.unlock==='true';
  }, null, {timeout:6000});
  // A real touch on the artwork must work even in a fresh mobile profile.
  await page.touchscreen.tap(188,390);
  await page.waitForFunction(() => !document.getElementById('introMusic').paused &&
    document.getElementById('introMusic').currentTime>.15 &&
    document.getElementById('homeMusic').dataset.active==='true', null, {timeout:6000});
  assert.equal(await page.getAttribute('#homeMusic','data-unlock'),'false');
  return checkIntroSignal(page);
}

// Stall the parser after the loading screen. Exercise the actual early
// controls, then let gameplay start with a camera layer still unavailable.
async function checkOpening(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'no-preference'
  });
  const page = await context.newPage();
  const errors = [], requests = [], ranges = [];
  const map = JSON.parse(html.split('  const maps = ')[1].split(';')[0])['inner-mongolia'];
  const end = html.indexOf('</script>', html.indexOf('const opening = ')) + 9;
  assert.ok(end > 9);
  const documentBody = html.slice(0,end) + '<script src="wait.js"></script>' + html.slice(end);
  let release, resume;
  const held = new Promise(resolve => { release = resolve; });
  const stalled = new Promise(resolve => { resume = resolve; });
  try {
    await page.addInitScript(() => {
      window.marks = [];
      new MutationObserver(records => {
        for (const { target } of records) {
          if (target.id === 'launchTrack') window.marks.push(Number(target.getAttribute('aria-valuenow')));
        }
      }).observe(document, { subtree:true, attributes:true, attributeFilter:['aria-valuenow'] });
    });
    page.on('pageerror', err => errors.push(err.message));
    await page.route(origin+'**', async route => {
      const file = route.request().url().slice(origin.length);
      if (!file) return route.fulfill({body:documentBody,contentType:'text/html; charset=utf-8'});
      if (file === 'wait.js') {
        await stalled;
        return route.fulfill({body:'',contentType:'text/javascript'});
      }
      if (!/^assets\/[a-f0-9]+\.(webp|mp3)$/.test(file)) return route.abort();
      requests.push(file);
      const range = route.request().headers().range;
      if (file.endsWith('.mp3') && range) {
        const data = fs.readFileSync(path.join(root, file));
        const [,lo,hi] = /^bytes=(\d+)-(\d*)$/.exec(range);
        const last = hi ? Number(hi) : data.length-1;
        ranges.push(range);
        return route.fulfill({
          status:206, contentType:'audio/mpeg', body:data.subarray(Number(lo), last+1),
          headers:{'Content-Range':'bytes '+lo+'-'+last+'/'+data.length}
        });
      }
      if (file === map.bank.low) await held;
      return route.fulfill({path:path.join(root,file)});
    });
    await page.goto(origin,{waitUntil:'commit'});
    await page.waitForSelector('#homeScreen[data-starting][data-gallery]');
    assert.ok(await page.locator('#launchPanel').isVisible());
    assert.ok(await page.locator('#adventureModeCard').isHidden());
    assert.ok(await page.evaluate(() => window.marks.at(-1) > 0 && window.marks.at(-1) < 100));
    const signal=await hearIntro(page);
    const waitFor = text => page.waitForFunction(t => document.getElementById('viewCaption').textContent.includes(t),text);
    await waitFor('北京'); // Automatic rotation only while the game is loading.
    await page.tap('#viewToggle');
    assert.equal(await page.getAttribute('#viewToggle','data-play'),'false');
    const song = html.match(/<audio id="introMusic"[^>]*src="([^"]+)"/)[1];
    assert.deepEqual([...new Set(requests)],[song], 'Only the opening theme should be requested during loading');
    await page.tap('#nextView');
    await waitFor('天津');
    for (const label of ['沈阳','长春','内蒙古']) {
      await page.keyboard.press('ArrowRight');
      await waitFor(label);
      assert.equal(await page.locator('#viewDots [aria-current=true]').count(),1);
      assert.ok(await page.locator('#sceneryDeck img').count() <= 2);
    }
    await page.tap('#previousView');
    await waitFor('长春');
    await page.waitForFunction(() => document.getElementById('introMusic').currentTime > .05);
    // Real audio at two speeds and through a loop. No gallery clock may
    // survive its handoff to the fixed home screen.
    await page.evaluate(() => {
      const song = document.getElementById('introMusic'), label = document.getElementById('viewCaption');
      window.phrases = [];
      song.pause();
      song.load();
      song.playbackRate = .65;
      new MutationObserver(() => window.phrases.push([label.textContent.split(' ')[0], song.currentTime]))
        .observe(label, { childList: true });
    });
    await page.tap('#viewToggle');
    await page.waitForFunction(() => window.phrases.length > 0);
    await page.evaluate(() => { document.getElementById('introMusic').playbackRate = 2; });
    await page.waitForFunction(() => window.phrases.length >= 19, null, { timeout: 45000 });
    const phrases = await page.evaluate(() => window.phrases.slice(0,19));
    const order = ['内蒙古','北京','天津','沈阳','长春'];
    if (await page.evaluate(()=>window.MediaSource?.isTypeSupported?.('audio/mpeg'))) {
      assert.ok(ranges.includes('bytes=0-32767') && ranges.some(r => r.startsWith('bytes=32768-')),JSON.stringify(ranges));
    }
    for(const [i,[,time]] of phrases.entries()) {
      assert.equal(phrases[i][0],order[i % order.length]);
      const delta=Math.abs(time-((i+1)*2)%36);
      assert.ok(Math.min(delta,Math.abs(delta-36)) < 1.25, JSON.stringify(phrases));
    }
    const carried = await page.evaluate(() => {
      const song = document.getElementById('introMusic');
      song.playbackRate=1;
      window.handoffs=[];
      for (const event of ['pause','emptied','loadstart','seeking']) {
        song.addEventListener(event, () => window.handoffs.push(event));
      }
      return song.currentTime;
    });
    resume();
    await page.waitForSelector('#adventureModeCard');
    await page.waitForFunction(t=>document.getElementById('introMusic').currentTime>t+.05,carried);
    assert.deepEqual(await page.evaluate(()=>window.handoffs),[]);
    const menuSignal=await checkIntroSignal(page);
    console.log('PASS actual opening and home signal',signal,menuSignal);
    assert.ok(requests.includes(map.bank.low));
    const marks = await page.evaluate(() => window.marks);
    assert.equal(marks.at(-1),100);
    assert.ok(marks.length > 1 && marks.every((n,i)=>n>=0 && n<=100 && (!i || n>=marks[i-1])));
    await checkFixedHome(page);
    await page.tap('#adventureModeCard');
    await page.waitForSelector('#continueFlightButton');
    assert.equal(await page.getAttribute('#journalArt','data-scene'),'inner-mongolia');
    await page.waitForFunction(() => document.getElementById('introMusic').paused);
    await page.tap('#continueFlightButton');
    await page.waitForSelector('#pauseButton');
    release();
    await page.tap('#pauseButton');
    await page.tap('#pauseHomeButton');
    await checkFixedHome(page);
    assert.deepEqual(errors,[]);
    console.log('PASS loading-only carousel, audio sync, fixed menu, saved station and flight with a stalled image');
  } finally { resume(); release(); await context.close(); }
}

async function checkFixedHome(page) {
  await page.waitForSelector('#adventureModeCard');
  const removed = '#sceneryDeck,.view-controls,#viewCaption,#previousView,#nextView,#viewDots,#viewToggle';
  assert.equal(await page.locator(removed).count(),0);
  assert.ok(await page.locator('#launchPanel').isHidden());
  assert.ok(await page.locator('#homeScreen picture').isVisible());
  assert.equal(await page.locator('#homeScreen[data-starting],#homeScreen[data-gallery]').count(),0);
  const blocked = await page.evaluate(() => ['ArrowLeft','ArrowRight'].map(key =>
    !window.dispatchEvent(new KeyboardEvent('keydown',{key,cancelable:true}))));
  assert.deepEqual(blocked,[false,false]);
  assert.equal(await page.locator(removed).count(),0);
}

// The downloadable standalone version uses the same fixed home with a
// working music button, including after a complete music phrase.
// WebViews without Web Audio have just the compact recording left after
// the primary request fails. A slow response still belongs to this visit.
async function checkLateRecording(browser) {
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page=await context.newPage(),errors=[];
  const [,backup,primary]=html.match(/<audio id="introMusic"[^>]*data-backup="([^"]+)"[^>]*src="([^"]+)"/);
  let release,requested;
  const held=new Promise(resolve=>{release=resolve});
  const started=new Promise(resolve=>{requested=resolve});
  try {
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      for (const name of ['AudioContext','webkitAudioContext','MediaSource']) {
        Object.defineProperty(window,name,{value:undefined,configurable:true});
      }
    });
    await page.route(origin+'**',async route=>{
      const file=route.request().url().slice(origin.length);
      if (!file) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
      if (file===primary) return route.abort();
      if (file!==backup) return route.abort();
      requested();
      await held;
      return route.fulfill({path:path.join(root,file),contentType:'audio/mpeg'});
    });
    await page.goto(origin,{waitUntil:'commit'});
    await page.waitForSelector('#adventureModeCard');
    await page.touchscreen.tap(150,320);
    await page.waitForFunction(()=>introMusic.getAttribute('src')===introMusic.dataset.backup,null,{timeout:5000});
    await Promise.race([started,page.waitForTimeout(4000).then(()=>{throw Error('no compact request')})]);
    await page.waitForTimeout(2700);
    assert.equal(await page.getAttribute('#launchTrack','aria-valuenow'),'100');
    assert.ok(await page.isVisible('#adventureModeCard'));
    assert.equal(await page.evaluate(()=>introMusic.paused),false,'a slow final recording should stay pending');
    release();
    await page.waitForFunction(()=>introMusic.currentTime>.2&&homeMusic.dataset.active==='true',null,{timeout:5000});
    await page.tap('#homeMusic');
    await page.waitForFunction(()=>introMusic.paused&&homeMusic.dataset.muted==='true');
    assert.deepEqual(errors,[]);
    console.log('PASS late compact recording, interactive menu and mute');
  } finally { release(); await context.close(); }
}

async function checkTheme(browser) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'no-preference'
  });
  const errors = [];
  try {
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const play=HTMLMediaElement.prototype.play;
      window.themeAttempts=0;
      HTMLMediaElement.prototype.play=function() {
        if (this.id==='introMusic') {
          window.themeAttempts++;
          if (!navigator.userActivation.isActive)
            return Promise.reject(new DOMException('Tap first','NotAllowedError'));
        }
        return play.call(this);
      };
    });
    const file = path.resolve(__dirname, '../trial/flow/index.html');
    await page.goto(pathToFileURL(file).href, { waitUntil: 'domcontentloaded' });
    await checkFixedHome(page);
    assert.equal(await page.evaluate(()=>window.themeAttempts),1);
    assert.equal(await page.getAttribute('#homeMusic','data-unlock'),'true');
    await hearIntro(page);
    await page.tap('#homeMusic');
    assert.ok(await page.evaluate(()=>document.getElementById('introMusic').paused));
    await page.touchscreen.tap(188,390);
    assert.equal(await page.getAttribute('#homeMusic','data-muted'),'true');
    await page.tap('#homeMusic');
    await page.evaluate(() => { document.getElementById('introMusic').playbackRate = 2; });
    await page.waitForFunction(() => document.getElementById('introMusic').currentTime > 6.2);
    await checkFixedHome(page);
    await page.tap('#adventureModeCard');
    await page.waitForFunction(() => document.getElementById('introMusic').paused &&
      document.getElementById('journeyMusic').currentTime > .5);
    await page.tap('#continueFlightButton');
    await page.waitForSelector('#pauseButton');
    assert.deepEqual(errors, []);
    console.log('PASS standalone fixed cover, music, adventure and flight');
  } finally { await page.close(); }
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
// Block only the tail of the HTML and take all external art offline.
// Both an old first-stop flight and a later save must fly before EOF.
async function checkReturningFlight(browser, index, seconds) {
  const context = await browser.newContext({
    viewport:{width:390,height:844},isMobile:true,hasTouch:true
  });
  const page = await context.newPage(), errors = [];
  const ids = ['inner-mongolia','beijing','tianjin','shenyang','changchun'];
  const key = 'xingye-painting-demo-only:flow';
  const gate = '<script id="scenePanels"';
  assert.ok(html.indexOf(gate)>cut);
  let release;
  const held = new Promise(resolve => { release=resolve; });
  const probe = 'window.flightFrame=()=>{const f=paintingCache?.route;' +
    'return {time:stageElapsed, scene:f?.id, card:f?.cardOpacity||0, covered:!!f&&!f.backing}};';
  const body = (html.slice(0,cut)+probe+html.slice(cut))
    .replace(gate,'<script src="wait.js"></script>'+gate);
  try {
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(({key,index,seconds,ids})=>{
      const elapsed=index*270+seconds;
      localStorage.setItem('xingye-flow-settings-music','false');
      localStorage.setItem(key,JSON.stringify({
        unlocked:ids.slice(0,Math.max(1,index)), totalCollected:517, challengeIndex:index,
        journeyRound:0, revision:3, completed:false
      }));
      localStorage.setItem(key+':flight',JSON.stringify({
        id:'current',scene:ids[index],round:0,W:390,H:844,y:396,vy:0,grounded:false,speed:90,
        worldOffset:elapsed*55,elapsed,stageElapsed:seconds,stageCollected:36,lightSpawnIndex:100,
        spawnClock:elapsed+1,nextFruitArrival:elapsed+12,purificationUntil:0,
        lights:[],fruits:[],ghosts:[],companions:[]
      }));
    },{key,index,seconds,ids});
    await page.route(origin+'**',async route=>{
      const name=route.request().url().slice(origin.length);
      if (!name) return route.fulfill({body,contentType:'text/html; charset=utf-8'});
      if (name!=='wait.js') return route.abort();
      await held;
      return route.fulfill({body:'',contentType:'text/javascript'});
    });
    await page.goto(origin,{waitUntil:'commit'});
    await page.waitForSelector('#adventureModeCard',{timeout:5000});
    assert.equal(await page.getAttribute('#launchTrack','aria-valuenow'),'100');
    await page.tap('#adventureModeCard');
    assert.equal(await page.getAttribute('#journalArt','data-scene'),ids[index]);
    await page.locator('#journalArt').evaluate(img=>img.decode());
    await page.tap('#continueFlightButton');
    await page.waitForFunction(t=>flightFrame().time>t+.2 && flightFrame().card===1,seconds,{timeout:5000});
    assert.equal(await page.evaluate(()=>document.readyState),'loading');
    assert.equal(await page.evaluate(()=>flightFrame().scene),ids[index]);
    await page.tap('#pauseButton');
    const read = () => page.evaluate(k=>JSON.parse(localStorage.getItem(k+':flight')),key);
    const before=await read();
    assert.equal(before.scene,ids[index]);
    assert.ok(before.stageElapsed>seconds && before.stageCollected>=36);
    release();
    await page.waitForLoadState('domcontentloaded');
    assert.equal((await read()).stageElapsed,before.stageElapsed);
    assert.ok(await page.isVisible('#resumeButton'));
    await page.tap('#resumeButton');
    await page.waitForFunction(t=>{
      const f=flightFrame();
      return f.covered && !f.card && f.time>t+.25;
    },before.stageElapsed,{timeout:6000});
    assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).totalCollected,key),517);
    assert.deepEqual(errors,[]);
    console.log('PASS saved flight before remaining scenery, pause and resume',ids[index],seconds);
  } finally { release(); await context.close(); }
}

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
    await page.waitForSelector('#homeScreen:not([data-starting])');
    const result = await page.evaluate(() => window.verifyTravel());
    assert.deepEqual(errors, []);
    assert.equal(result.starts, 10);
    assert.ok(result.samples >= 159);
    console.log('PASS', width, height, dpr, rescue ? 'backup' : 'full', result);
  } finally {
    await page.close();
  }
}

// Delay only the next recording. Gameplay and the previous song should
// continue even when the card, first flight and media arrive out of order.
async function checkMusicHandoff(browser) {
  const page = await browser.newPage({
    viewport:{width:390,height:844}, isMobile:true, hasTouch:true
  });
  const song = html.match(/<audio id="journeyMusic"[^>]*data-src="([^"]+)"/)[1];
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const errors = [];
  try {
    page.on('pageerror', e => errors.push(e.message));
    await page.route(origin+'**', async route => {
      const file = route.request().url().slice(origin.length);
      if (!file) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
      if (!/^assets\/[a-f0-9]+\.(webp|mp3|svg|png)$/.test(file)) return route.abort();
      if (file === song) await pending;
      return route.fulfill({path:path.join(root,file)});
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#adventureModeCard');
    await hearIntro(page);
    await page.evaluate(() => {
      const old=document.getElementById('introMusic'), next=document.getElementById('journeyMusic');
      window.switchEvents=[];
      for (const s of [old,next]) for (const name of ['pause','playing','volumechange']) {
        s.addEventListener(name,()=>switchEvents.push([s.id,name,old.volume,next.volume]));
      }
    });
    assert.equal(await page.getAttribute("#journeyMusic","src"),null);
    const before=await page.evaluate(()=>introMusic.currentTime);
    const requested=page.waitForRequest(origin+song,{timeout:5000});
    await page.tap('#adventureModeCard');
    await requested;
    await page.waitForSelector('#continueFlightButton');
    await page.waitForTimeout(720);
    assert.ok(await page.evaluate(t=>!introMusic.paused && introMusic.volume>.95 &&
      introMusic.currentTime>t+.4 && journeyMusic.currentTime===0,before),'Silent while flight music buffers');
    await checkIntroSignal(page);
    await page.tap('#checkpointBack');
    await page.waitForSelector('#adventureModeCard');
    assert.ok(await page.evaluate(()=>!introMusic.paused && journeyMusic.paused &&
      !switchEvents.some(([id,event])=>id==='introMusic' && event==='pause')),'Back interrupted the original song');
    await page.tap('#adventureModeCard');
    await page.tap('#continueFlightButton');
    await page.waitForSelector('#pauseButton');
    // The buffer can remain empty beyond the ordinary startup watchdog.
    await page.waitForTimeout(2250);
    assert.ok(await page.evaluate(()=>!introMusic.paused && journeyMusic.currentTime===0 &&
      !journeyMusic.paused && introMusic.volume===1));
    release();
    await page.waitForFunction(()=>introMusic.paused && !journeyMusic.paused &&
      journeyMusic.currentTime>.4 && journeyMusic.volume===1,null,{timeout:6000});
    const events = await page.evaluate(()=>switchEvents);
    const start = events.findIndex(([id,event])=>id==='journeyMusic'&&event==='playing');
    const end = events.findIndex(([id,event])=>id==='introMusic'&&event==='pause');
    assert.ok(start>=0 && end>start,'The outgoing song stopped before the new one played');
    assert.ok(events.slice(start,end).some(([,event,a,b])=>event==='volumechange' &&
      a>0 && a<1 && b>0 && b<1 && a+b>=.98),'Missing overlap');
    await page.tap('#pauseButton');
    assert.ok(await page.evaluate(()=>introMusic.paused && journeyMusic.paused));
    await page.tap('#pauseHomeButton');
    await page.waitForFunction(()=>!introMusic.paused && introMusic.volume===1 && journeyMusic.paused);
    await page.tap('#endlessModeCard');
    await page.waitForSelector('#startEndlessButton');
    assert.ok(await page.evaluate(()=>!introMusic.paused),'Picker lost the menu music');
    await page.tap('#startEndlessButton');
    await page.tap('#musicButton');
    await page.waitForTimeout(600);
    assert.ok(await page.evaluate(()=>introMusic.paused && journeyMusic.paused &&
      introMusic.volume===1 && journeyMusic.volume===1),'Mute left a fading track');
    assert.deepEqual(errors,[]);
    console.log('PASS cold music handoff, back, immediate takeoff, picker and mute');
  } finally { release(); await page.close(); }
}

async function checkMusicTimer(browser) {
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  try {
    // Only move the wall clock used by the sleep timer, never the flight clock.
    await page.addInitScript(()=>{
      const time=Date.now;
      let offset=0;
      Date.now=()=>time()+offset;
      window.later=minutes=>{
        offset+=minutes*60000;
        window.dispatchEvent(new Event('pageshow'));
      };
    });
    const file=path.resolve(__dirname,'../trial/flow/index.html');
    await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#adventureModeCard');
    await hearIntro(page);
    await page.tap('#homeSettingsButton');
    assert.match(await page.innerText('#settingsTimerValue'),/关闭/);
    await page.evaluate(()=>later(11));
    assert.ok(await page.evaluate(()=>!introMusic.paused));
    await page.tap('#settingsTimerButton');
    assert.match(await page.innerText('#settingsTimerValue'),/10 分钟/);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForSelector('#adventureModeCard');
    await hearIntro(page);
    await page.tap('#homeSettingsButton');
    assert.match(await page.innerText('#settingsTimerValue'),/10 分钟/);
    await page.evaluate(()=>later(9));
    assert.ok(await page.evaluate(()=>!introMusic.paused));
    await page.evaluate(()=>later(2));
    assert.ok(await page.evaluate(()=>introMusic.paused && journeyMusic.paused));
    assert.match(await page.innerText('#settingsTimerValue'),/已结束/);
    console.log('PASS opt-in timer, persisted choice and actual expiry');
  } finally { await page.close(); }
}

async function checkStageFeedback(browser) {
  const page = await browser.newPage({
    viewport:{width:320,height:568},isMobile:true,hasTouch:true,reducedMotion:'reduce'
  });
  const errors = [];
  try {
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>localStorage.setItem('xingye-flow-settings-music','false'));
    // Relocate only this disposable flight to test both sides of the boundary.
    const hooks = 'window.setStageTime=(seconds,count)=>{const dt=seconds-stageElapsed;elapsed+=dt;spawnClock+=dt;nextFruitArrival+=dt;stageElapsed=seconds;stageCollected=count;};' +
      'window.catchUp=()=>{ghosts.push({x:player.x,y:player.y,r:10,age:0,phase:0})};';
    const body = html.slice(0,cut)+hooks+html.slice(cut);
    await page.route(origin+'**',route=>{
      const file=route.request().url().slice(origin.length);
      if (!file) return route.fulfill({body,contentType:'text/html; charset=utf-8'});
      return /^assets\/[a-f0-9]+\.(webp|mp3|svg|png)$/.test(file)
        ? route.fulfill({path:path.join(root,file)}) : route.abort();
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.tap('#adventureModeCard');
    await page.tap('#continueFlightButton');
    const meter=page.locator('#stageMeter');
    await page.getByRole('progressbar',{name:'本站进度'}).waitFor();
    await page.evaluate(()=>setStageTime(135,41));
    await page.waitForFunction(()=>+document.getElementById('stageMeter').getAttribute('aria-valuenow')>=135);
    assert.equal(await meter.getAttribute('aria-valuemax'),'270');
    assert.match(await meter.getAttribute('aria-valuetext'),/北京/);
    const box = await meter.boundingBox(), music = await page.locator('#musicButton').boundingBox();
    assert.ok(box.width>60 && box.x+box.width < music.x && box.y+box.height < 100);
    await page.tap('#pauseButton');
    assert.match(await page.innerText('#pauseJourney'),/北京.*2:1\d.*41 微光/);
    const saved=await meter.getAttribute('aria-valuenow');
    await page.waitForTimeout(1100);
    assert.equal(await meter.getAttribute('aria-valuenow'),saved);
    await page.tap('#pauseHomeButton');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.tap('#adventureModeCard');
    await page.tap('#continueFlightButton');
    await meter.waitFor();
    assert.ok(Number(await meter.getAttribute('aria-valuenow'))>=135);
    await page.setViewportSize({width:568,height:320});
    await page.evaluate(()=>setStageTime(269.95,41));
    await page.waitForFunction(()=>document.getElementById('locationName').innerText==='北京');
    assert.ok(Number(await meter.getAttribute('aria-valuenow'))<3);
    assert.match(await meter.getAttribute('aria-valuetext'),/天津/);
    await page.evaluate(()=>{setStageTime(30,7);catchUp()});
    await page.waitForSelector('#retryButton');
    assert.match(await page.innerText('#failSummary'),/北京.*0:30.*7 微光/);
    await page.waitForTimeout(500);
    await page.tap('#retryButton');
    await meter.waitFor();
    assert.ok(Number(await meter.getAttribute('aria-valuenow'))<3);
    await page.tap('#pauseButton');await page.tap('#pauseHomeButton');
    await page.tap('#endlessModeCard');await page.tap('#startEndlessButton');
    await page.waitForSelector('#pauseButton');
    assert.ok(await page.locator('#stageMeter').isHidden());
    await page.tap('#pauseButton');
    assert.ok(await page.locator('#pauseJourney').isHidden());
    assert.deepEqual(errors,[]);
    console.log('PASS stage progress, pause, save, next stop, retry and free roam');
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ['--mute-audio']
  });
  try {
    await checkReturningFlight(browser,0,138);
    await checkReturningFlight(browser,4,211);
    await checkEmbedded(browser);
    await checkOpening(browser);
    await checkLateRecording(browser);
    await checkTheme(browser);
    await checkMusicHandoff(browser);
    await checkMusicTimer(browser);
    await checkStageFeedback(browser);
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
