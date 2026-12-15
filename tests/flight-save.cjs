const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const key = "xingye-world-progress-v1";
const url = "http://127.0.0.1/flight-save";
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const end = html.lastIndexOf("})();", html.lastIndexOf("</script>"));
assert.ok(end > 0, "game closure found");
// Set up objects and advance the clock, leaving collisions, saves and restores to the game.
const hook = `
  window.flightQA = {
    fly(seconds) {
      for (let frame = 0; frame < seconds * 60 && running; frame++) update(1/60);
    },
    collect(count) {
      for (let i = 0; i < count; i++) {
        lights = [];
        spawnLight(player.x);
        Object.assign(lights[0], { y: player.y, clearance: undefined });
        update(0);
      }
      return stageCollected;
    },
    finish() { stageElapsed = regions[save.challengeIndex].minutes * 60 - .01; update(.015); },
    arrange() {
      stageElapsed = elapsed = 12.5;
      worldOffset = 710;
      spawnClock = elapsed + 15;
      nextFruitArrival = elapsed + 20;
      player.y = H * .45;
      player.vy = -H * .05;
      terrainGrounded = false;
      terrainAirborne = true;
      lights = []; ghosts = []; energyFruits = [];
      spawnLight(player.x - 64);
      lights[0].y = H * .37;
      update(0); // A real missed light becomes a shadow.
      spawnLight(player.x + 72);
      spawnEnergyFruit(player.x + 105);
    },
    collide() {
      ghosts[0].x = player.x;
      ghosts[0].y = player.y;
      update(0);
    },
    state() {
      const positions = items => items.map(({ x, y, r }) => ({ x, y, r }));
      return { scene: gameMode === "challenge" ? regions[save.challengeIndex].id : selectedSceneId,
        stageElapsed, elapsed, worldOffset, collected: stageCollected, running, paused, holding, W, H,
        player: { x: player.x, y: player.y, vy: player.vy }, lights: positions(lights),
        fruits: positions(energyFruits), ghosts: positions(ghosts) };
    }
  };
`;
const fixture = html.slice(0, end) + hook + html.slice(end);

function checkRestored(before, after) {
  assert.equal(after.scene, before.scene);
  assert.equal(after.collected, before.collected);
  assert.ok(after.running && !after.paused && !after.holding);
  for (const field of ["stageElapsed", "elapsed", "worldOffset"]) {
    assert.ok(Math.abs(after[field] - before[field]) < .1, field + " retained");
  }
  assert.ok(Math.abs(after.player.y / after.H - before.player.y / before.H) < .015, "flight height");
  assert.ok(Number.isFinite(after.player.vy) && after.player.vy < 0, "rising flight restored");
  for (const group of ["lights", "fruits", "ghosts"]) {
    assert.equal(before[group].length, 1, group + " fixture");
    assert.equal(after[group].length, 1, group + " restored");
    const item = after[group][0], original = before[group][0];
    assert.ok(item.r > 0 && Number.isFinite(item.r), group + " radius");
    assert.ok(item.x >= 0 && item.x <= after.W && item.y >= 0 && item.y <= after.H, group + " on screen");
    assert.equal(Math.sign(item.x - after.player.x), Math.sign(original.x - before.player.x), group + " side");
    if (before.W === after.W || group !== "ghosts") {
      assert.ok(Math.abs(item.y / after.H - original.y / before.H) < .025, group + " height");
    }
    if (before.W === after.W) assert.ok(Math.abs(item.x - original.x) < 1, group + " position");
  }
}

async function transferArchive(browser, page) {
  await page.locator("#homeSettingsButton").click();
  await page.locator("#archiveButton").click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#exportSave").click()]);
  const buffer = await fs.promises.readFile(await file.path());
  const copy = await browser.newContext({ serviceWorkers: "block" });
  try {
    await copy.route(url, route => route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture }));
    const other = await copy.newPage();
    await other.goto(url);
    await other.locator("#homeSettingsButton").click();
    await other.locator("#archiveButton").click();
    const upload = data => other.locator("#archiveFile").setInputFiles({name:"save.json", mimeType:"application/json", buffer:data});
    for (let n = 0; n < 2; n++) {
      await upload(buffer);
      await other.waitForFunction(({key,n}) => JSON.parse(localStorage.getItem(key))?.revision > n, {key,n});
      const state = await other.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
      assert.equal(state.totalCollected,8);
      assert.equal(state.challengeIndex,2);
      assert.deepEqual(state.unlocked,["inner-mongolia","beijing"]);
    }
    const broken = JSON.parse(buffer);
    broken.flight.spawnClock = -1e15;
    await upload(Buffer.from(JSON.stringify(broken)));
    await other.waitForFunction(() => document.querySelector("#archiveStatus").textContent.includes("无效"));
    await other.reload();
    await other.locator("#endlessModeCard").click();
    assert.equal(await other.locator("#selectedSceneName").innerText(),"北京");
    await other.locator("#selectBackButton").click();
    await other.locator("#adventureModeCard").click();
    await other.locator("#continueFlightButton").click();
    const state = await other.evaluate(() => flightQA.state());
    assert.equal(state.scene,"tianjin");
    assert.equal(state.collected,3);
    assert.ok(state.stageElapsed >= 12.5 && state.stageElapsed < 14);
    console.log("PASS: portable backup imports progress, last scene and active flight; rejects corrupted data");
  } finally { await copy.close(); }
  await page.locator("#archiveBack").click();
  await page.locator("#settingsCloseButton").click();
}

module.exports = async function testFlightSave(browser) {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });
  try {
    await context.addInitScript(() => {
      const schedule = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = cb => cb.name === "loop" ? 0 : schedule(cb);
    });
    await context.route(url, route => route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture }));
    const page = await context.newPage();
    const click = id => page.locator("#" + id).click();
    const state = () => page.evaluate(() => flightQA.state());
    const collect = n => page.evaluate(n => flightQA.collect(n), n);
    const finish = () => page.evaluate(() => flightQA.finish());
    const arrange = () => page.evaluate(() => flightQA.arrange());
    const savedFlight = () => page.evaluate(key => localStorage.getItem(key + ":flight"), key);
    const settled = (index, total) => page.waitForFunction(({ key, index, total }) => {
      const save = JSON.parse(localStorage.getItem(key));
      return save?.challengeIndex === index && save.totalCollected === total;
    }, { key, index, total }, { timeout: 8000 });
    const prompt = async () => {
      await click("adventureModeCard");
      await page.locator("#checkpointOverlay").waitFor({ state: "visible" });
    };
    const fresh = async scene => {
      await click("adventureModeCard");
      assert.ok(await page.locator("#checkpointOverlay").isHidden());
      const s = await state();
      assert.ok(s.running && !s.paused && s.stageElapsed < 2);
      assert.equal(s.scene, scene);
      assert.equal(s.collected, 0);
    };
    const beijing = page.locator('#scenePicker [data-scene-id="beijing"]');

    await page.goto(url);
    await click("endlessModeCard");
    assert.equal(await beijing.count(), 0);
    await click("selectBackButton");
    await fresh("inner-mongolia");
    assert.equal(await collect(2), 2);
    await finish();
    await settled(1, 2);
    assert.equal((await state()).scene, "beijing");
    await click("homeButton");
    await click("endlessModeCard");
    assert.equal(await beijing.count(), 0, "entering Beijing has not unlocked it in endless");
    await click("selectBackButton");
    await fresh("beijing");
    await finish();
    await settled(2, 2);
    assert.equal((await state()).scene, "tianjin");
    await click("homeButton");
    await click("endlessModeCard");
    await beijing.click();
    await click("selectBackButton");
    await page.reload();
    await click("endlessModeCard");
    assert.equal(await beijing.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#selectedSceneName").textContent(), "北京");
    await click("startEndlessButton");
    assert.equal((await state()).scene, "beijing");
    assert.equal(await collect(4), 4);
    await click("homeButton");
    await settled(2, 6);
    assert.equal(await savedFlight(), null, "endless leaves no adventure checkpoint");
    await click("endlessModeCard");
    await click("startEndlessButton");
    await click("homeButton");
    await page.reload();
    await settled(2, 6);
    await click("endlessModeCard");
    await click("startEndlessButton");
    assert.equal(await collect(2), 2);
    await page.reload();
    await settled(2, 8);
    await page.reload();
    await settled(2, 8);
    assert.equal(await savedFlight(), null);
    console.log("PASS: Beijing unlock, remembered selection, endless pickups credited once on exit and reload");

    await fresh("tianjin");
    assert.equal(await collect(3), 3);
    await arrange();
    await click("pauseButton");
    await page.locator("#pauseOverlay").waitFor({ state: "visible" });
    const paused = await state();
    assert.ok(await savedFlight(), "pause saves immediately");
    await page.reload();
    await transferArchive(browser, page);
    await prompt();
    await click("continueFlightButton");
    checkRestored(paused, await state());
    await click("homeButton");
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => flightQA.state().W === 844);
    await prompt();
    await click("continueFlightButton");
    const rotated = await state();
    assert.equal(rotated.H, 390);
    checkRestored(paused, rotated);
    await finish();
    await settled(3, 11);
    await click("homeButton");
    await page.reload();
    await settled(3, 11);
    await fresh("shenyang");
    console.log("PASS: paused adventure restores objects and flight across refresh and rotation; station credited once");

    assert.equal(await collect(1), 1);  // One pickup makes even a sub-two-second run resumable.
    await click("homeButton");
    await prompt();
    await click("freshFlightButton");
    const restarted = await state();
    assert.equal(restarted.scene, "shenyang");
    assert.ok(restarted.running && !restarted.paused && restarted.stageElapsed < 2 && restarted.collected === 0);
    await arrange();
    await click("homeButton");
    await prompt();
    await click("continueFlightButton");
    await page.evaluate(() => flightQA.collide());
    await page.locator("#failOverlay").waitFor({ state: "visible" });
    assert.equal(await savedFlight(), null, "collision clears the resumable flight");
    await click("failHomeButton");
    await page.reload();
    await fresh("shenyang");
    await settled(3, 11);
    console.log("PASS: starting over discards the old flight and a failed run cannot be resumed");

    const older = await context.newPage();
    await older.goto(url);
    await older.locator("#adventureModeCard").click();
    await finish();
    await settled(4, 11);
    await page.evaluate(() => flightQA.fly(6));
    const first = JSON.parse(await savedFlight());
    assert.equal(first.scene, "changchun");
    assert.ok(first.stageElapsed >= 5 && first.stageElapsed < 5.1);
    await page.evaluate(() => flightQA.fly(5));
    const second = JSON.parse(await savedFlight());
    assert.ok(second.stageElapsed >= 10 && second.stageElapsed < 10.1);
    await older.evaluate(() => flightQA.fly(12));
    await older.locator("#homeButton").click();
    assert.deepEqual(JSON.parse(await savedFlight()), second, "older station cannot overwrite next station");
    await older.close();
    await page.reload();
    await prompt();
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#adventureModeCard").evaluate(el => document.activeElement === el));
    await prompt();
    await click("continueFlightButton");
    assert.equal((await state()).scene, "changchun");
    assert.ok((await state()).stageElapsed >= 11, "navigation flushes a more recent checkpoint");
    console.log("PASS: timed checkpoints, navigation flush and stale-tab protection");
  } finally {
    await context.close();
  }
};
