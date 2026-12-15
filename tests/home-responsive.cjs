const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const gameUrl = process.env.XINGYE_TEST_URL || pathToFileURL(path.join(__dirname, "..", "index.html")).href;
const portrait = { width: 390, height: 844, top: 59, bottom: 34 };
const landscape = { width: 844, height: 390, side: 47, bottom: 21 };
const mobileSizes = [
  { width: 320, height: 480, top: 20 }, { width: 320, height: 568, top: 20 }, portrait, landscape,
  { width: 568, height: 320 }, { width: 740, height: 240, top: 10, side: 40, bottom: 22 },
  { width: 768, height: 1024, top: 24, bottom: 20 },
  { width: 1024, height: 768, top: 24, bottom: 20 }
];
const desktopSizes = [
  { width: 1180, height: 300, top: 10, bottom: 18 },
  { width: 1366, height: 768 }, { width: 1920, height: 1080 }, { width: 3440, height: 1440 }
];
const entryIds = ["adventureModeCard", "endlessModeCard", "atlasButton", "myJourneyButton", "homeSettingsButton"];

async function setDisplay(client, page, size, mobile) {
  const { width, height, top = 0, side = 0, bottom = 0 } = size;
  const horizontal = width > height;
  await client.send("Emulation.setDeviceMetricsOverride", {
    width, height, screenWidth: width, screenHeight: height, mobile, deviceScaleFactor: 1,
    screenOrientation: { type: horizontal ? "landscapePrimary" : "portraitPrimary", angle: horizontal ? 90 : 0 }
  });
  await client.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, right: side, bottom, left: side } });
  if (page.url() !== "about:blank") {
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  }
}

async function checkHome(page, size) {
  const { width, height, side = 0, top = 0, bottom = 0 } = size;
  await page.locator("#homeScreen").waitFor({ state: "visible" });
  const scenery = await page.locator("#homeScreen picture > img").evaluate(async image => {
    await new Promise(requestAnimationFrame);
    await image.decode();
    const bounds = image.getBoundingClientRect();
    const style = getComputedStyle(image);
    return {
      imageWidth: image.naturalWidth, imageHeight: image.naturalHeight, loaded: image.complete && !!image.currentSrc,
      x: bounds.x, y: bounds.y, right: bounds.right, bottom: bounds.bottom, fit: style.objectFit
    };
  });
  assert.ok(scenery.loaded && scenery.imageWidth > 0 && scenery.imageHeight > 0, "Background failed to decode");
  assert.equal(scenery.imageWidth > scenery.imageHeight, width > height, "Wrong background orientation: " + JSON.stringify(scenery));
  assert.ok(scenery.fit === "cover" && scenery.x <= 1 && scenery.y <= 1 &&
    scenery.right >= width - 1 && scenery.bottom >= height - 1, "Background does not cover viewport: " + JSON.stringify(scenery));
  assert.equal(await page.locator("#homeScreen button img").count(), 0, "A bitmap is nested in a home button");
  const modes = await page.locator("#adventureModeCard, #endlessModeCard").evaluateAll(async buttons => {
    await document.fonts.ready;
    return buttons.map(button => {
      const bounds = button.getBoundingClientRect();
      const title = button.querySelector("strong").getBoundingClientRect();
      const icon = button.querySelector(".mode-symbol").getBoundingClientRect();
      const arrow = button.querySelector(".mode-arrow").getBoundingClientRect();
      return {
        title: button.innerText.trim(), height: bounds.height,
        offsetX: (title.left + title.right - bounds.left - bounds.right) / 2,
        offsetY: (title.top + title.bottom - bounds.top - bounds.bottom) / 2,
        visibleIcons: icon.width > 0 && arrow.width > 0 && icon.right <= title.left && arrow.left >= title.right
      };
    });
  });
  assert.deepEqual(modes.map(mode => mode.title), ["冒险模式", "无限漫游"]);
  for (const mode of modes) {
    const detail = JSON.stringify(mode);
    assert.ok(mode.height >= 44, "Undersized mode button: " + detail);
    assert.ok(Math.abs(mode.offsetX) <= 1 && Math.abs(mode.offsetY) <= 1, "Off-center mode title: " + detail);
    assert.ok(mode.visibleIcons, "Mode icon or arrow hidden or overlapping the title: " + detail);
  }
  const controls = await page.locator("#homeScreen").evaluate(async home => {
    await document.fonts.ready;
    return Array.from(home.querySelectorAll('button, a[href], [role="button"]'))
      .filter(el => el.getClientRects().length && getComputedStyle(el).visibility === "visible")
      .map(el => {
        const r = el.getBoundingClientRect();
        const points = [[.5,.5], [.2,.5], [.8,.5], [.5,.2], [.5,.8]];
        const hit = points.every(([x,y]) => el.contains(document.elementFromPoint(r.left + x*r.width, r.top + y*r.height)));
        const clipped = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (!node.textContent.trim()) continue;
          range.selectNodeContents(node);
          for (const textBox of range.getClientRects()) {
            if (!textBox.width || !textBox.height) continue;
            for (let parent = node.parentElement; parent; parent = parent.parentElement) {
              const limit = parent.getBoundingClientRect();
              const style = getComputedStyle(parent);
              const outsideX = textBox.left < limit.left - 1 || textBox.right > limit.right + 1;
              const outsideY = textBox.top < limit.top - 1 || textBox.bottom > limit.bottom + 1;
              if ((outsideX && (parent === el || style.overflowX !== "visible")) ||
                  (outsideY && (parent === el || style.overflowY !== "visible"))) {
                clipped.push({ text: node.textContent.trim(), x: textBox.x, y: textBox.y,
                  right: textBox.right, bottom: textBox.bottom, container: parent.id || parent.tagName,
                  containerRight: limit.right, containerBottom: limit.bottom });
                break;
              }
              if (parent === el) break;
            }
          }
        }
        return { id: el.id || el.textContent.trim(), x: r.left, y: r.top, right: r.right, bottom: r.bottom, hit, clipped };
      });
  });
  for (const id of entryIds) assert.ok(controls.some(control => control.id === id), "Missing home action #" + id);
  for (const [index, control] of controls.entries()) {
    const detail = JSON.stringify(control);
    assert.ok(control.x >= side - 1 && control.y >= top - 1 &&
      control.right <= width - side + 1 && control.bottom <= height - bottom + 1,
      "Home control outside the first safe viewport: " + detail);
    assert.ok(control.hit, "Home control blocked: " + detail);
    assert.equal(control.clipped.length, 0, "Home control text overflows: " + detail);
    for (const other of controls.slice(index + 1)) {
      const overlapWidth = Math.min(control.right, other.right) - Math.max(control.x, other.x);
      const overlapHeight = Math.min(control.bottom, other.bottom) - Math.max(control.y, other.y);
      assert.ok(overlapWidth <= 1 || overlapHeight <= 1, "Overlapping controls: " + control.id + " and " + other.id);
    }
  }
}

async function checkGame(page, mode, size) {
  await page.locator("#gameHeader").waitFor({ state: "visible" });
  assert.match(await page.locator("#modeLabel").innerText(), mode);
  await page.waitForFunction(([w, h]) => {
    const canvas = document.querySelector("#world");
    const bounds = canvas.getBoundingClientRect();
    return canvas.width > 0 && canvas.height > 0 && Math.abs(bounds.width - w) <= 1 && Math.abs(bounds.height - h) <= 1;
  }, [size.width, size.height]);
}

async function runSize(page, client, mobile, size) {
  await setDisplay(client, page, size, mobile);
  await page.goto(gameUrl);
  await checkHome(page, size);
  if (size === portrait) {
    await setDisplay(client, page, landscape, mobile);
    await checkHome(page, landscape);
    await setDisplay(client, page, portrait, mobile);
    await checkHome(page, portrait);
  }
  const press = id => mobile ? page.locator("#" + id).tap() : page.locator("#" + id).click();
  async function checkFlight(mode) {
    await checkGame(page, mode, size);
    if (size !== portrait && size !== landscape) return;
    const rotated = size === portrait ? landscape : portrait;
    const location = await page.locator("#locationName").innerText();
    await setDisplay(client, page, rotated, mobile);
    await checkGame(page, mode, rotated);
    assert.equal(await page.locator("#locationName").innerText(), location);
    await press("pauseButton");
    await press("resumeButton");
    await page.locator("#pauseOverlay").waitFor({ state: "hidden" });
    await setDisplay(client, page, size, mobile);
    await checkGame(page, mode, size);
  }
  await press("adventureModeCard");
  if (await page.locator("#checkpointOverlay").isVisible()) await press("freshFlightButton");
  await checkFlight(/冒险/);
  await press("homeButton");
  await checkHome(page, size);
  await press("endlessModeCard");
  await page.locator("#sceneSelectScreen").waitFor({ state: "visible" });
  await press("startEndlessButton");
  await checkFlight(/无限/);
  await press("pauseButton");
  await press("pauseHomeButton");
  await checkHome(page, size);
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  const failures = [];
  try {
    for (const [mobile, sizes] of [[true, mobileSizes], [false, desktopSizes]]) {
      const context = await browser.newContext({ isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const client = await context.newCDPSession(page);
      for (const size of sizes) {
        const label = size.width + "×" + size.height;
        try {
          await runSize(page, client, mobile, size);
          console.log("PASS " + label);
        } catch (error) {
          failures.push(label + " " + error.message);
          console.error("FAIL " + failures.at(-1));
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  assert.equal(failures.length, 0, failures.join("\n"));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
