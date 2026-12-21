const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const cases = [
  // Width, height, top inset, horizontal inset, bottom inset (CSS pixels).
  [390, 844, 59, 0, 34], [844, 390, 0, 47, 21], [568, 320, 0, 0, 0],
  [320, 568, 20, 0, 0], [768, 1024, 24, 0, 20], [1024, 768, 24, 0, 20],
  [740, 240, 10, 40, 22], [1180, 300, 10, 0, 18]
];

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    const context = await browser.newContext({ isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const client = await context.newCDPSession(page);
    const url = pathToFileURL(path.join(__dirname, "..", "index.html")).href;
    await page.goto(url);
    for (const [width, height, top, side, bottom] of cases) {
      const size = width + "×" + height;
      await page.setViewportSize({ width, height });
      await client.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, bottom, left: side, right: side } });
      async function inside(selector) {
        const box = await page.locator(selector).boundingBox();
        assert.ok(box && box.x >= side - 1 && box.y >= top - 1 &&
          box.x + box.width <= width - side + 1 && box.y + box.height <= height - bottom + 1,
          size + " " + selector + " outside the usable area: " + JSON.stringify(box));
      }
      await inside("#homeSettingsButton");
      await page.locator("#homeSettingsButton").tap();
      await inside("#settingsOverlay .dialog");
      await inside("#settingsCloseButton");
      await inside("#archiveButton");
      await page.locator("#archiveButton").tap();
      for (const item of ["#archiveOverlay .dialog","#importSave","#exportSave","#archiveBack","#archiveStatus"]) {
        await inside(item);
      }
      for (const action of ["#importSave","#exportSave","#archiveBack"]) {
        assert.ok(await page.locator(action).evaluate(button => {
          const b = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        }), size + " " + action + " obscured");
      }
      await page.locator("#archiveBack").tap();
      await page.locator("#settingsTimerButton").tap();
      await page.locator("#settingsCloseButton").tap();

      await page.locator("#endlessModeCard").tap();
      await inside("#selectedSceneName");
      await inside("#startEndlessButton");
      assert.ok(await page.locator("#selectedSceneName").evaluate(el => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }), size + " selected scene label obscured");
      await page.locator(".scene-choice").first().tap();
      await page.locator("#startEndlessButton").tap();
      await page.locator("#pauseButton").tap();
      await inside("#pauseOverlay .dialog");
      await page.locator("#pauseHomeButton").tap();

      await page.locator("#atlasButton").tap();
      await inside("#journeyBackButton");
      if (width >= 761 && height > 560) {
        assert.ok(await page.locator(".journey-progress-card").evaluate(card =>
          card.querySelector(".journey-current-place").getBoundingClientRect().bottom <= card.getBoundingClientRect().bottom),
          size + " current destination falls outside its card");
      }
      const lastStation = page.locator("#journeyDestinations button").last();
      await lastStation.tap();
      assert.equal(await lastStation.getAttribute("aria-pressed"), "true");
      const thumbnail = page.locator(".journey-quick-thumb").first();
      if (await thumbnail.isVisible()) {
        await thumbnail.scrollIntoViewIfNeeded();
        await inside(".journey-quick-thumb:first-child");
        await thumbnail.tap();
      }
      await page.locator("#journeyBackButton").tap();
      await page.locator("#failOverlay").evaluate(el => el.classList.remove("hidden"));
      await inside("#failOverlay .dialog");
      await page.locator("#failHomeButton").tap();
      // Revisit a completed route through the same menu as a returning player.
      await page.evaluate(() => localStorage.setItem("xingye-world-progress-v1", JSON.stringify({
        challengeIndex: 11, completed: true, totalCollected: 12345, unlocked: ["inner-mongolia"]
      })));
      await page.locator("#adventureModeCard").tap();
      await page.locator("#completeTitle").waitFor({state:"visible"});
      for (const item of ["#completeTitle",".finish-route","#completeSummary","#completeEndlessButton",
          "#completeRestartButton","#completeHomeButton"]) await inside(item);
      assert.ok(await page.locator("#completeOverlay button").evaluateAll(buttons => buttons.every(button => {
        const b = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
      })), size + " ending actions are obscured");
      await page.locator("#completeHomeButton").tap();
      await page.evaluate(() => localStorage.removeItem("xingye-world-progress-v1"));
      console.log("PASS " + size);
    }
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
