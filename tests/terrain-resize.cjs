const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const source = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const end = source.lastIndexOf("})();");
assert.ok(end > 0);

// Only the browser fixture can freeze a frame and arrange an incoming pickup.
const fixture = `
window.terrainFixture = {
  width: () => W,
  takeOff() {
    terrainGrounded = false;
    terrainAirborne = true;
    player.y = H * .4;
    player.vy = -H * .2;
  },
  verticalSpeed: () => player.vy / H,
  collide() {
    paused = false;
    holding = true;
    purificationUntil = 0;
    lights = []; energyFruits = [];
    ghosts = [{ x: player.x, y: player.y, r: 10, age: 0, phase: 0 }];
    update(1 / 60);
  },
  state: () => [regions[save.challengeIndex].id, running, paused, holding, ghosts.length],
  arrange(id) {
    save.challengeIndex = regions.findIndex(region => region.id === id);
    const region = regions[save.challengeIndex];
    paused = true;
    holding = false;
    settleOnTerrain(region);
    lights = []; energyFruits = []; ghosts = [];
    spawnLight(player.x + 24);
    spawnEnergyFruit(player.x + 48);
    ghosts.push({ x: player.x - 62, y: H * .24, r: 10, age: 0, phase: 0 });
  },
  snapshot() {
    const region = regions[save.challengeIndex];
    return {
      width: W, height: H, gap: playerGroundFloor(region) - player.y,
      pickups: [...lights, ...energyFruits].map(p => ({
        dx: p.x-player.x, y: p.y, floor: terrainDiskFloor(p.x, p.visibleRadius, region)
      })),
      ghostY: ghosts[0].y, ghostRadius: ghosts[0].r,
      ghostGap: Math.hypot(ghosts[0].x-player.x, ghosts[0].y-player.y)
    };
  },
  transitions() {
    const failures = [];
    for (let i = 0; i < regions.length - 1; i++) {
      save.challengeIndex = i;
      const oldRegion = regions[i], next = regions[i + 1];
      settleOnTerrain(oldRegion);
      completeStage();
      const gap = playerGroundFloor(next) - player.y;
      if (Math.abs(gap) > .01) failures.push({ from: oldRegion.id, to: next.id, gap });
    }
    return failures;
  }
};`;
const instrumented = source.slice(0, end) + fixture + source.slice(end);

async function test() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block"
    });
    await page.route("http://127.0.0.1/terrain-test", route =>
      route.fulfill({ contentType: "text/html;charset=utf-8", body: instrumented }));
    await page.goto("http://127.0.0.1/terrain-test");
    await page.locator("#adventureModeCard").tap();
    const failures = [];
    const check = (ok, label, data) => { if (!ok) failures.push({ label, data }); };
    for (const id of ["beijing", "inner-mongolia", "suzhou"]) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForFunction(() => terrainFixture.width() === 390);
      await page.evaluate(id => terrainFixture.arrange(id), id);
      // Move the player anchor from x=90 to x=194 without advancing world time.
      for (const [width, height] of [[844, 390], [568, 320], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await page.waitForFunction(w => terrainFixture.width() === w, width);
        const state = await page.evaluate(() => terrainFixture.snapshot());
        check(Math.abs(state.gap) < .01, id + " landed", state.gap);
        state.pickups.forEach((p, i) => {
          check(Math.abs(p.dx - [24, 48][i]) < .01, id + " approach distance", p);
          check(p.y > 0 && p.y <= p.floor + .01, id + " reachable pickup", p);
        });
        check(state.ghostY >= state.ghostRadius && state.ghostGap >= 21, id + " shadow", state);
      }
    }
    await page.evaluate(() => terrainFixture.takeOff());
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => terrainFixture.width() === 844);
    assert.ok(Math.abs((await page.evaluate(() => terrainFixture.verticalSpeed())) + .2) < 1e-6);
    await page.evaluate(() => terrainFixture.collide());
    await page.locator("#retryButton").waitFor({ state: "visible", timeout: 3000 });
    assert.deepEqual(await page.evaluate(() => terrainFixture.state()), ["suzhou", false, true, false, 1]);
    // Give the built-in 320ms accidental-tap guard time to expire.
    await page.waitForTimeout(350);
    await page.locator("#retryButton").tap();
    await page.locator("#failOverlay").waitFor({ state: "hidden", timeout: 3000 });
    assert.deepEqual(await page.evaluate(() => terrainFixture.state()), ["suzhou", true, false, false, 0]);
    const transitions = await page.evaluate(() => terrainFixture.transitions());
    check(transitions.length === 0, "landed station transitions", transitions);
    assert.deepEqual(failures, []);
    console.log("PASS: pickups, shadows and flight across three mobile viewports, collision, retry and all 11 grounded transitions.");
  } finally {
    await browser.close();
  }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
