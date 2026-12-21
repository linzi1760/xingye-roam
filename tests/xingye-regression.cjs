const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const scriptEnd = html.lastIndexOf("</script>");
const scriptStart = html.lastIndexOf("<script>", scriptEnd);
const closureEnd = html.lastIndexOf("})();", scriptEnd);
assert.ok(scriptStart >= 0 && scriptEnd > scriptStart && closureEnd > scriptStart, "inline game script boundaries must exist");

const inlineScript = html.slice(scriptStart + "<script>".length, scriptEnd);
const syntaxFile = path.join(os.tmpdir(), "xingye-v34-inline-check.js");
fs.writeFileSync(syntaxFile, inlineScript);
const syntax = spawnSync(process.execPath, ["--check", syntaxFile], { encoding: "utf8" });
fs.unlinkSync(syntaxFile);
assert.equal(syntax.status, 0, "inline JavaScript syntax check failed: " + syntax.stderr);

const qaHook = [
  "  window.__xingyeQA = {",
  "    snapshot() {",
  "      const region = gameMode === \"challenge\" ? regions[save.challengeIndex] : (regions.find(r => r.id === selectedSceneId) || regions[0]);",
  "      return { screen, gameMode, selectedMode, running, paused, musicOn, musicPaused, sleepDeadline, schedulerActive: musicScheduler !== null,",
  "        playerY: player ? player.y : null, playerVy: player ? player.vy : null, groundClearance: player ? playerGroundFloor(region) - player.y : null, holding, activePointer, terrainGrounded, flightCeiling: player ? flightCeiling(region) : null, selectedSceneId,",
  "        canvasWidth: canvas.getBoundingClientRect().width, canvasHeight: canvas.getBoundingClientRect().height };",
  "    },",
  "    forceFlightUp(seconds) {",
  "      const region = regions[save.challengeIndex];",
  "      lights = []; ghosts = []; particles = []; energyFruits = []; purgeWaves = [];",
  "      purificationUntil = 0; nextFruitArrival = elapsed + 18; spawnClock = elapsed; player.vy = 0;",
  "      holding = true; terrainGrounded = false; terrainAirborne = true;",
  "      const startY = player.y;",
  "      for (let i = 0; i < Math.ceil(seconds * 60); i++) update(1 / 60);",
  "      holding = false; updateAscent();",
  "      return { startY, endY: player.y, ceiling: flightCeiling(region), oldCeiling: flightTopInset + playerHaloRadius(region) + 8, height: H };",
  "    },",
  "    forceMiss() {",
  "      let light = lights.find(item => !item.taken && !item.dissolving);",
  "      if (!light) { spawnLight(W + 80); light = lights[lights.length - 1]; }",
  "      light.x = player.x - 65; light.y = player.y + 150; light.clearance = undefined;",
  "      light.taken = false; light.dissolving = false; light.r = 7; light.age = 0;",
  "      const reference = light;",
  "      update(1 / 60);",
  "      return { sameObject: ghosts.includes(reference), stillInLights: lights.includes(reference), ghostCount: ghosts.length, radius: reference.r };",
  "    }",
  "  };"
].join("\n");

const instrumentedHtml = html.slice(0, closureEnd) + qaHook + "\n})();" + html.slice(closureEnd + 4);
const server = http.createServer((req, res) => {
  if (req.url === "/" || req.url.startsWith("/index.html")) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(instrumentedHtml);
  } else {
    res.writeHead(404);
    res.end("not found");
  }
});

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--autoplay-policy=no-user-gesture-required"]
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block"
  });
  const page = await context.newPage();

  await page.addInitScript(() => {
    window.__qaAudioContexts = [];
    window.__qaOscillators = [];
    window.__qaOscillatorEnded = 0;
    const NativeAudioContext = window.AudioContext || window.webkitAudioContext;
    if (!NativeAudioContext) return;
    const WrappedAudioContext = new Proxy(NativeAudioContext, {
      construct(target, args, newTarget) {
        const audioContext = Reflect.construct(target, args, newTarget);
        window.__qaAudioContexts.push(audioContext);
        const createOscillator = audioContext.createOscillator.bind(audioContext);
        audioContext.createOscillator = function () {
          const oscillator = createOscillator();
          window.__qaOscillators.push(oscillator);
          oscillator.addEventListener("ended", () => { window.__qaOscillatorEnded += 1; });
          return oscillator;
        };
        return audioContext;
      }
    });
    Object.defineProperty(window, "AudioContext", { value: WrappedAudioContext, configurable: true, writable: true });
    Object.defineProperty(window, "webkitAudioContext", { value: WrappedAudioContext, configurable: true, writable: true });
  });

  const results = [];
  try {
    await page.goto("http://127.0.0.1:" + address.port + "/", { waitUntil: "domcontentloaded" });
    await page.locator("#adventureModeCard").click();
    await page.waitForFunction(() => window.__xingyeQA && window.__xingyeQA.snapshot().running);
    assert.equal((await page.evaluate(() => window.__xingyeQA.snapshot())).selectedMode, "challenge");
    results.push("冒险模式启动及模式状态");

    await page.waitForFunction(() => window.__qaAudioContexts.length > 0 && window.__qaAudioContexts[0].state === "running", null, { timeout: 8000 });
    await page.waitForFunction(() => window.__qaOscillators.length > 0, null, { timeout: 5000 });
    const initialMusicOscillators = await page.evaluate(() => window.__qaOscillators.length);

    await page.locator("#musicButton").click();
    assert.equal(await page.locator("#musicButton").getAttribute("aria-label"), "开启音乐");
    assert.equal((await page.evaluate(() => window.__xingyeQA.snapshot())).schedulerActive, false);
    const stoppedCount = await page.evaluate(() => window.__qaOscillators.length);
    await wait(450);
    assert.equal(await page.evaluate(() => window.__qaOscillators.length), stoppedCount, "music scheduler must not add oscillators after stop");

    await page.locator("#musicButton").click();
    assert.equal(await page.locator("#musicButton").getAttribute("aria-label"), "关闭音乐");
    await page.waitForFunction(n => window.__qaOscillators.length > n, stoppedCount, { timeout: 5000 });
    results.push("音乐关闭、停止排程及重新播放");

    const beforeSound = await page.evaluate(() => window.__qaOscillators.length);
    await page.locator("#soundButton").click();
    assert.equal(await page.locator("#soundButton").getAttribute("aria-label"), "关闭音效");
    await page.waitForFunction(n => window.__qaOscillators.length > n, beforeSound, { timeout: 3000 });
    await page.locator("#soundButton").click();
    assert.equal(await page.locator("#soundButton").getAttribute("aria-label"), "开启音效");
    results.push("右上角音效开关");

    const beforePause = await page.evaluate(() => window.__qaOscillators.length);
    await page.locator("#pauseButton").click();
    assert.equal(await page.locator("#pauseOverlay").isVisible(), true);
    await page.waitForFunction(() => window.__qaAudioContexts[0].state === "suspended", null, { timeout: 5000 });
    assert.equal((await page.evaluate(() => window.__xingyeQA.snapshot())).musicPaused, true);
    await wait(450);
    assert.equal(await page.evaluate(() => window.__qaOscillators.length), beforePause, "paused audio context must not schedule new music nodes");
    await page.locator("#resumeButton").click();
    await page.waitForFunction(() => window.__qaAudioContexts[0].state === "running", null, { timeout: 5000 });
    assert.equal((await page.evaluate(() => window.__xingyeQA.snapshot())).musicPaused, false);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#pauseOverlay").isVisible(), true);
    await page.waitForFunction(() => window.__qaAudioContexts[0].state === "suspended", null, { timeout: 5000 });
    await page.locator("#resumeButton").click();
    await page.waitForFunction(() => window.__qaAudioContexts[0].state === "running", null, { timeout: 5000 });
    results.push("暂停按钮及 Escape 快捷键同步暂停/恢复音频");

    const canvasBox = await page.locator("#world").boundingBox();
    const beforeLift = await page.evaluate(() => window.__xingyeQA.snapshot().groundClearance);
    await page.mouse.move(canvasBox.x + canvasBox.width * 0.5, canvasBox.y + canvasBox.height * 0.5);
    await page.mouse.down();
    await wait(350);
    const lifted = await page.evaluate(() => window.__xingyeQA.snapshot().groundClearance);
    await page.mouse.up();
    await wait(2800);
    const releaseState = await page.evaluate(() => window.__xingyeQA.snapshot());
    const released = releaseState.groundClearance;
    console.log("Pointer flight trace:", { beforeLift, lifted, released, releaseState });
    assert.ok(lifted > beforeLift + 5, "holding the canvas must lift the traveler above the moving terrain");
    assert.ok(released < lifted - 5, "releasing the canvas must allow the traveler to descend toward the moving terrain");
    results.push("真实指针按住上升、松开下降");

    const flight = await page.evaluate(() => window.__xingyeQA.forceFlightUp(2.5));
    assert.ok(flight.endY <= flight.ceiling + 1, "flight must reach its configured upper boundary");
    assert.ok(flight.startY - flight.endY > flight.height * 0.25, "flight space must extend well above the ground");
    assert.ok(flight.ceiling < flight.oldCeiling - 20, "upper boundary must be materially higher than the old halo-based limit");
    results.push("飞行可到达扩展后的最高区域");

    const miss = await page.evaluate(() => window.__xingyeQA.forceMiss());
    assert.equal(miss.sameObject, true, "missed light must become the same ghost object");
    assert.equal(miss.stillInLights, false, "converted light must leave the light collection");
    assert.ok(miss.ghostCount > 0 && miss.radius === 10, "converted object must use the shadow collision radius");
    results.push("漏接光球原对象直接转换为影子");

    await page.locator("#musicButton").click();
    await page.locator("#homeButton").click();
    await page.locator("#endlessModeCard").click();
    await page.locator("#startEndlessButton").click();
    const endless = await page.evaluate(() => window.__xingyeQA.snapshot());
    assert.equal(endless.gameMode, "endless");
    assert.equal(endless.selectedMode, "endless");
    await page.locator("#homeButton").click();
    await page.locator("#myJourneyButton").click();
    assert.equal(await page.locator("#journeyModeCaption").textContent(), "无限漫游");
    assert.ok((await page.locator("#journeyCurrentPlace").textContent()).trim().length > 0);
    results.push("无限漫游与旅程图鉴状态一致");

    await page.locator("#journeyBackButton").click();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.locator("#adventureModeCard").click();
    if (await page.locator("#checkpointOverlay").isVisible()) await page.locator("#continueFlightButton").click();
    await page.waitForFunction(() => window.__xingyeQA.snapshot().running);
    const landscape = await page.evaluate(() => window.__xingyeQA.snapshot());
    assert.ok(Math.abs(landscape.canvasWidth - 844) < 2);
    assert.ok(Math.abs(landscape.canvasHeight - 390) < 2);
    await page.setViewportSize({ width: 568, height: 320 });
    await wait(180);
    const compact = await page.evaluate(() => window.__xingyeQA.snapshot());
    assert.ok(Math.abs(compact.canvasWidth - 568) < 2);
    assert.ok(Math.abs(compact.canvasHeight - 320) < 2);
    results.push("横屏及短屏 Canvas 尺寸适配");

    await page.mouse.move(compact.canvasWidth / 2, compact.canvasHeight / 2);
    await page.mouse.down();
    assert.equal((await page.evaluate(() => window.__xingyeQA.snapshot())).holding, true);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    const away = await page.evaluate(() => window.__xingyeQA.snapshot());
    assert.ok(away.paused && !away.holding && away.activePointer === null, "pagehide must pause flight and clear the held pointer");
    await page.mouse.up();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    assert.ok(await page.locator("#pauseOverlay").isVisible());
    await page.waitForFunction(() => window.__qaAudioContexts[0].state === "suspended");
    await page.locator("#resumeButton").click();
    assert.equal((await page.evaluate(() => window.__xingyeQA.snapshot())).holding, false);
    results.push("按住飞行时离开页面，返回后显式继续");

    // The earlier sound-control checks left music off. Start it from a real gesture.
    await page.locator("#musicButton").click();
    await page.waitForFunction(() => window.__qaAudioContexts[0].state === "running" && window.__xingyeQA.snapshot().schedulerActive);
    await page.locator("#homeButton").click();
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForFunction(() => window.__qaAudioContexts[0].state === "suspended", null, { timeout: 3000 });
    const backgroundCount = await page.evaluate(() => window.__qaOscillators.length);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await wait(350);
    assert.equal(await page.evaluate(() => window.__qaAudioContexts[0].state), "suspended");
    assert.equal(await page.evaluate(() => window.__qaOscillators.length), backgroundCount);
    await page.locator("#adventureModeCard").click();
    if (await page.locator("#checkpointOverlay").isVisible()) await page.locator("#continueFlightButton").click();
    await page.waitForFunction(() => window.__qaAudioContexts[0].state === "running");
    results.push("首页切入后台静音，回前台后由玩家恢复音乐");

    await page.waitForFunction(() => window.__xingyeQA.snapshot().sleepDeadline > 0);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await page.waitForFunction(() => window.__qaAudioContexts[0].state === "suspended");
    await page.evaluate(() => {
      const deadline = window.__xingyeQA.snapshot().sleepDeadline;
      const now = Date.now;
      Date.now = () => deadline + 1;
      try {
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      } finally {
        Date.now = now;
      }
    });
    assert.equal(await page.locator("#musicButton").getAttribute("aria-label"), "开启音乐");
    await page.locator("#resumeButton").click();
    const expired = await page.evaluate(() => window.__xingyeQA.snapshot());
    assert.ok(!expired.paused && !expired.musicOn && !expired.schedulerActive && expired.sleepDeadline === 0);
    results.push("后台跨过助眠截止时间，显式继续飞行时仍保持静音");

    // A returning player keeps their progress when changing sound preferences.
    const returning = await browser.newContext({ serviceWorkers: "block" });
    try {
      const home = await returning.newPage();
      await home.goto(page.url());
      assert.equal(await home.locator("#homeCollected").textContent(), "0");
      const modeButtons = home.locator("#adventureModeCard, #endlessModeCard");
      assert.deepEqual((await modeButtons.allInnerTexts()).map(text => text.trim()), ["冒险模式", "无限漫游"]);
      await home.evaluate(() => localStorage.setItem("xingye-world-progress-v1", JSON.stringify({
        unlocked: ["inner-mongolia", "beijing"], challengeIndex: 2, totalCollected: 181, completed: false
      })));
      await home.reload();
      const savedProgress = await home.evaluate(() => localStorage.getItem("xingye-world-progress-v1"));
      await home.locator("#homeSettingsButton").click();
      for (const id of ["settingsMusicToggle", "settingsSoundToggle", "settingsTimerButton"]) {
        await home.locator("#" + id).click();
      }
      await home.reload();
      assert.equal(await home.locator("#homeCollected").textContent(), "181");
      assert.deepEqual((await modeButtons.allInnerTexts()).map(text => text.trim()), ["冒险模式", "无限漫游"]);
      await home.locator("#myJourneyButton").click();
      assert.match(await home.locator("#journeyCurrentPlace").textContent(), /天津/);
      assert.equal(await home.locator("#journeyUnlockedCount").textContent(), "2");
      await home.locator("#journeyBackButton").click();
      await home.locator("#homeSettingsButton").click();
      assert.equal(await home.locator("#settingsMusicState").evaluate(el => el.classList.contains("on")), false);
      assert.equal(await home.locator("#settingsSoundState").evaluate(el => el.classList.contains("on")), true);
      assert.match(await home.locator("#settingsTimerValue").textContent(), /20/);
      assert.equal(await home.evaluate(() => localStorage.getItem("xingye-world-progress-v1")), savedProgress);
      results.push("模式按钮仅显示标题，微光、旅程进度和声音设置刷新后保留");
    } finally {
      await returning.close();
    }
    await page.locator("#homeButton").click();
    await page.locator("#homeSettingsButton").click();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.closest(".overlay")?.id), "settingsOverlay");
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#settingsOverlay").isHidden());
    await page.locator("#atlasButton").click();
    const hangzhou = page.locator('#journeyDestinations [data-scene-id="hangzhou"]');
    await hangzhou.click();
    assert.equal(await page.locator(".journey-selected-preview img").getAttribute("src"),
      await hangzhou.locator("img").getAttribute("src"));
    await page.locator("#journeyBackButton").click();
    results.push("设置弹窗隔离键盘焦点，图鉴预览图对应所选地点");

    await page.locator("#adventureModeCard").click();
    if (await page.locator("#checkpointOverlay").isVisible()) await page.locator("#freshFlightButton").click();
    await page.locator("#musicButton").click();
    const musicBeforeFlight = await page.locator("#musicButton").getAttribute("aria-label");
    await page.keyboard.down("Space");
    assert.ok(await page.evaluate(() => window.__xingyeQA.snapshot().holding));
    await page.keyboard.up("Space");
    assert.equal(await page.locator("#musicButton").getAttribute("aria-label"), musicBeforeFlight);
    await page.locator("#pauseButton").click();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.closest(".overlay")?.id), "pauseOverlay");
    await page.locator("#resumeButton").click();
    await page.waitForFunction(() => window.__xingyeQA.snapshot().running && !window.__xingyeQA.snapshot().paused);
    results.push("点击音乐后可用空格飞行，暂停时键盘无法触发底层按钮");
    console.log("PASS: " + results.length + " regression groups");
    for (const item of results) console.log(" - " + item);
    console.log("Audio oscillators created: " + initialMusicOscillators + " initial, " + (await page.evaluate(() => window.__qaOscillators.length)) + " total");
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
