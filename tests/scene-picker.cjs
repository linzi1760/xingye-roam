const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    await require("./route-completion.cjs")(browser);
    const page = await browser.newPage({
      isMobile: true, hasTouch: true, serviceWorkers: "block", viewport: { width: 568, height: 320 }
    });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(path.join(__dirname, "..", "index.html")).href);
    await page.locator("#atlasButton").tap();
    const ids = await page.locator("#journeyDestinations [data-scene-id]").evaluateAll(
      cards => cards.map(card => card.dataset.sceneId));
    assert.deepEqual(ids, ["inner-mongolia","beijing","tianjin","shenyang","changchun","harbin",
      "dalian","qingdao","nanjing","suzhou","shanghai","hangzhou"]);
    assert.match(await page.locator("#journeyProgressTotal").textContent(), /12 站/);
    assert.equal(await page.locator("#journeyStopTotal").textContent(), "12");
    // Seed only this browser's save. All scene changes use the actual game controls.
    await page.evaluate(unlocked => {
      localStorage.setItem("xingye-world-progress-v1", JSON.stringify({
        unlocked, challengeIndex: unlocked.length-1, totalCollected: 357, completed: true
      }));
      localStorage.setItem("xingye-settings-music", "false");
    }, ids);
    await page.reload();
    await page.locator("#endlessModeCard").tap();
    const count = await page.locator("#scenePicker img").evaluateAll(async images => {
      await Promise.all(images.map(image => { image.loading = "eager"; return image.decode(); }));
      return images.length;
    });
    assert.equal(count, ids.length);
    await page.locator("#selectBackButton").tap();
    const names = await page.evaluate(async ids => {
      const $ = selector => document.querySelector(selector);
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const thumb = document.createElement("canvas");
      thumb.width = 28;
      thumb.height = 16;
      const ctx = thumb.getContext("2d", { willReadFrequently: true });
      const names = [];
      for (const id of ids) {
        $("#endlessModeCard").click();
        const card = $('#scenePicker button[data-scene-id="' + id + '"]');
        card.click();
        $("#startEndlessButton").click();
        await frame();
        await frame();
        await frame();
        const name = $("#locationName").innerText;
        names.push(name);
        ctx.drawImage($("#world"), 0, 0, 28, 16);
        const colors = new Set(new Uint32Array(ctx.getImageData(0, 0, 28, 16).data.buffer));
        if (colors.size < 16 || !name || !card.textContent.includes(name.split(" · ")[0])) {
          throw Error(id + " selected, saw " + name + " with " + colors.size + " colors");
        }
        $("#pauseButton").click();
        $("#pauseHomeButton").click();
      }
      return names;
    }, ids);
    assert.equal(new Set(names).size, ids.length);
    await page.locator("#endlessModeCard").tap();
    await page.locator('[data-scene-id="hangzhou"].scene-choice').tap();
    await page.locator("#startEndlessButton").tap();
    await page.locator("#homeButton").tap();
    await page.locator("#myJourneyButton").tap();
    assert.equal(await page.locator(".journey-stop-card.current").getAttribute("data-scene-id"), "hangzhou");
    assert.deepEqual(errors, []);
    console.log("PASS: all 12 illustrations decode, all scenes open, Hangzhou stays selected in My Journey.");
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
