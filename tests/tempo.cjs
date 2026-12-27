const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const source = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const end = source.lastIndexOf("})();");
assert.ok(end > 0);
const fixture = `
window.tempoQA = {
  trailCost() {
    // Count costly filtered blend operations, independent of the runner's GPU.
    const originalStroke = ctx.stroke, originalFill = ctx.fill;
    let strokes = 0, filteredBlends = 0;
    function track(draw) {
      return function(...args) {
        strokes++;
        if (this.shadowBlur > 0 && this.globalCompositeOperation !== "source-over") filteredBlends++;
        return draw.apply(this, args);
      };
    }
    ctx.stroke = track(originalStroke);
    ctx.fill = track(originalFill);
    try { drawFlightTrail(regions[0]); }
    finally { ctx.stroke = originalStroke; ctx.fill = originalFill; }
    return {strokes, filteredBlends};
  },
  flight() {
    return { y: player.y, vy: player.vy, holding, elapsed, collected: stageCollected, ghostCount: ghosts.length,
      target: lights[0]?.y, clearance: playerGroundFloor(regions[0]) - player.y };
  },
  sampleOpening() {
    const gates = [], seen = new Set();
    const misses = [];
    let fruitArrival = null, autoProtection = null, pixelsPerSecond = 0, maxSyncError = 0;
    const startOffset = worldOffset;
    for (let frame = 0; frame < 19 * 60 && running; frame++) {
      const first = lights[0], oldX = first?.x, oldOffset = worldOffset;
      const distance = (worldOffset - startOffset) * (58/35);
      for (const light of lights) {
        if (seen.has(light)) continue;
        seen.add(light);
        gates.push({distance: distance + light.x - player.x, at: null});
      }
      update(1/60);
      if (fruitArrival === null && energyFruits[0]?.x <= player.x) fruitArrival = elapsed;
      if (first && !first.taken && !lights.includes(first) && elapsed < 15) {
        misses.push({at: elapsed, becameGhost: ghosts.includes(first)});
      }
      const traveled = (worldOffset - startOffset) * (58/35);
      for (const gate of gates) {
        if (gate.at === null && traveled >= gate.distance) gate.at = elapsed;
      }
      if (first && lights.includes(first)) {
        maxSyncError = Math.max(maxSyncError, Math.abs(oldX - first.x - (worldOffset-oldOffset)*(58/35)));
      }
      if (frame === 59) pixelsPerSecond = traveled;
      if (autoProtection === null && purifying()) autoProtection = elapsed;
    }
    const arrivals = gates.filter(g => g.at !== null).map(g => g.at).sort((a,b)=>a-b);
    return { fruitArrival, autoProtection, misses, arrivals, pixelsPerSecond, maxSyncError, stationSeconds: regions[0].minutes*60 };
  },
  lateSpeed() {
    while (elapsed < 180 && running) update(1/60);
    const start = worldOffset;
    for (let i = 0; i < 60; i++) update(1/60);
    return (worldOffset - start) * (58/35);
  },
  checkFruit() {
    // Miss the opening lights, then steer toward the first fruit on its real path.
    for (let i = 0; i < 16*60 && running; i++) update(1/60);
    const fruit = energyFruits[0];
    const before = ghosts.length;
    for (let i = 0; i < 3*60 && running && !fruit.taken; i++) {
      if (i % 6 === 0) {
        if (player.y + .24*player.vy > fruit.y) ascentKeys.add("Space");
        else ascentKeys.clear();
        updateAscent();
      }
      update(1/60);
    }
    ascentKeys.clear();
    updateAscent();
    const caught = fruit.taken ? elapsed : null;
    const duration = purificationUntil - elapsed;
    let protectedMisses = 0, leaked = ghosts.length;
    // On a 320px-tall screen the grounded player can catch the first low
    // light after protection. Allow the next gap, but require the very first
    // actual miss to turn into a pursuer. The 10 s duration is checked below.
    for (let i = 0; i < 15*60 && running; i++) {
      const first = lights[0];
      update(1/60);
      if (!purifying()) {
        if (first?.dissolving || ghosts.length) break;
        continue;
      }
      if (first?.dissolving) protectedMisses++;
      leaked += ghosts.length;
    }
    return { caught, before, duration, protectedMisses, leaked, resumed:ghosts.length };
  }
};`;
const html = source.slice(0, end) + fixture + source.slice(end);
const round = n => Math.round(n * 1000) / 1000;

async function measure(browser, width, height, mode) {
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: "block"
  });
  try {
    const session = await page.context().newCDPSession(page);
    const touch = down => session.send("Input.dispatchTouchEvent", {
      type: down ? "touchStart" : "touchEnd",
      touchPoints: down ? [{ x: width * .58, y: height * .54, id: 1 }] : []
    });
    await page.route("http://127.0.0.1/tempo-test", r =>
      r.fulfill({ body: html, contentType: "text/html;charset=utf-8" }));
    await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
    await page.goto("http://127.0.0.1/tempo-test");
    await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
    async function tap(id) {
      const box = await page.locator(id).boundingBox();
      assert.ok(box && box.width > 0);
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    }
    async function start() {
      if (mode === "challenge") {
        await tap("#adventureModeCard");
        if (await page.locator("#checkpointOverlay").isVisible()) await tap("#freshFlightButton");
        return;
      }
      await tap("#endlessModeCard");
      await tap("#startEndlessButton");
    }
    await start();
    const opening = await page.evaluate(() => tempoQA.sampleOpening());
    console.log(width, mode, "Opening misses", opening.misses.map(m => [round(m.at),m.becameGhost]),
      "fruit arrival", opening.fruitArrival, "speed", round(opening.pixelsPerSecond));
    const expected = Math.max(80, Math.min(140, Math.max(width,height) * 90 / 846));
    assert.ok(Math.abs(opening.pixelsPerSecond - expected) < .1, "unexpected opening scroll speed");
    assert.ok(opening.misses.length >= 5);
    assert.ok(opening.misses.every(m => m.becameGhost === (mode === "challenge")));
    assert.equal(opening.autoProtection, null);
    if (mode === "challenge") {
      assert.ok(Math.abs(opening.fruitArrival - 18) < .03);
      await tap("#homeButton");
      await start();
      const effect = await page.evaluate(() => tempoQA.checkFruit());
      assert.ok(effect.caught > 17.5 && effect.caught <= 18.3, JSON.stringify(effect));
      assert.ok(effect.before >= 5 && effect.protectedMisses >= 3 && effect.resumed === 1, JSON.stringify(effect));
      assert.ok(Math.abs(effect.duration - 10) < 1e-6);
      assert.equal(effect.leaked, 0);
    } else {
      assert.equal(opening.fruitArrival, null);
      const lateSpeed = await page.evaluate(() => tempoQA.lateSpeed());
      assert.ok(Math.abs(lateSpeed - opening.pixelsPerSecond) < .01, "no late speed surge");
    }
    await tap("#homeButton");
    await start();
    await touch(true);
    await page.clock.runFor(352);
    const lifted = await page.evaluate(() => tempoQA.flight());
    assert.ok(lifted.holding && lifted.vy < 0);
    await touch(false);
    let released = lifted;
    for (let i = 0; i < 16 && released.vy < 0; i++) {
      await page.clock.runFor(48);
      released = await page.evaluate(() => tempoQA.flight());
    }
    await tap("#homeButton");
    await start();
    // Aim for the first light using only touch input and normal animation frames.
    await page.clock.runFor(288);
    let flight = await page.evaluate(() => tempoQA.flight());
    for (let i = 0; i < 100 && flight.collected === 0; i++) {
      const rise = flight.y + .31 * flight.vy > flight.target;
      if (rise !== flight.holding) await touch(rise);
      await page.clock.runFor(100);
      flight = await page.evaluate(() => tempoQA.flight());
    }
    if (flight.holding) await touch(false);
    // Deliver only one animation frame per 80ms to simulate a busy device.
    // The same amount of game time should pass as on a fast display.
    const startSlowFrames = await page.evaluate(() => tempoQA.flight().elapsed);
    for (let i = 0; i < 12; i++) await page.clock.fastForward(80);
    const afterCatch = await page.evaluate(() => tempoQA.flight());
    assert.equal(afterCatch.ghostCount, 0, "a collected first light must never turn into a shadow");
    const slowSeconds = afterCatch.elapsed - startSlowFrames;
    assert.ok(Math.abs(slowSeconds - .96) < .05, "960ms under load advanced " + slowSeconds + "s");
    const trail = await page.evaluate(() => tempoQA.trailCost());
    await tap("#homeButton");
    await start();
    // A press and release before the next RAF must still lift a grounded player.
    await touch(true);
    await touch(false);
    await page.clock.runFor(64);
    const brief = await page.evaluate(() => tempoQA.flight());
    console.log("Between-frame tap:", brief, "Trail work:", trail);
    assert.ok(!brief.holding && brief.vy < 0 && brief.clearance > 0.5, "a quick tap must not be dropped");
    assert.ok(trail.strokes > 0 && trail.filteredBlends === 0, "preserve the trail without repeated filtered blends");
    assert.ok(released.vy >= 0 && released.elapsed - lifted.elapsed <= .16, "flight must respond to release");
    return { width, height, mode, speed: round(opening.pixelsPerSecond),
      slowSeconds: round(slowSeconds),
      firstLane: round(opening.arrivals[0]), firstCatch: flight.collected ? round(flight.elapsed) : null,
      gaps: opening.arrivals.slice(1).map((t, i) => round(t - opening.arrivals[i])),
      liftVelocity: round(-lifted.vy / height), turnAfterRelease: round(released.elapsed - lifted.elapsed),
      syncError: opening.maxSyncError, stationSeconds: opening.stationSeconds };
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    const cases = [];
    for (const [w,h,m] of [[390,844,"challenge"],[844,390,"challenge"],[360,640,"challenge"],[568,320,"challenge"],[1280,720,"challenge"],[1920,1080,"challenge"],[844,390,"endless"]]) {
      const data = await measure(browser,w,h,m);
      cases.push(data);
      console.log(JSON.stringify(data));
    }
    for (const row of cases) {
      assert.ok(Math.abs(row.firstLane - 1.65) < .03);
      assert.ok(row.firstCatch !== null && row.firstCatch < 2);
      assert.ok(row.speed >= 80 && row.speed <= 140);
      assert.ok(row.liftVelocity > .17 && row.turnAfterRelease <= .34);
      assert.ok(row.syncError < 1e-6);
      assert.equal(row.stationSeconds, 270);
      if (row.mode === "challenge") {
        assert.ok(row.gaps.every(t => t >= 1.65 && t <= 2.45));
      } else {
        assert.ok(row.gaps.every(t => t >= .65 && t <= 1.25));
      }
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
