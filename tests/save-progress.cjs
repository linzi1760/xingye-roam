const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium } = require("playwright");

const key = "xingye-world-progress-v1";
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const closureEnd = html.lastIndexOf("})();", html.lastIndexOf("</script>"));
assert.ok(closureEnd > 0);
// Fast-forward just the station boundary; all progress writes use the game's own code.
const hook = "window.finishTestStation = n => { stageCollected = n; completeStage(); };";
const testHtml = html.slice(0, closureEnd) + hook + html.slice(closureEnd);
const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(req.url === "/storage-helper" ? "<!doctype html><title>Storage test</title>" : testHtml);
});

async function readSave(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
}

async function testReloadDuringSettlement(browser, url) {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 640 } });
  try {
    const blocker = await context.newPage();
    await blocker.goto(url + "/storage-helper");
    await blocker.evaluate(async key => {
      localStorage.setItem(key, JSON.stringify({
        unlocked: ["inner-mongolia"], challengeIndex: 1, totalCollected: 10, completed: false
      }));
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open(key, 1);
        open.onupgradeneeded = () => open.result.createObjectStore("settlements");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      // Hold a real write transaction until the old game document has unloaded.
      const tx = db.transaction("settlements", "readwrite");
      const store = tx.objectStore("settlements");
      let holding = true;
      const completed = new Promise(resolve => { tx.oncomplete = () => { db.close(); resolve(); }; });
      window.releaseTestTransaction = () => { holding = false; return completed; };
      await new Promise((resolve, reject) => {
        function keepAlive() {
          const request = store.get(key);
          request.onsuccess = () => { resolve(); if (holding) keepAlive(); };
          request.onerror = () => reject(request.error);
        }
        keepAlive();
      });
    }, key);

    const game = await context.newPage();
    await game.goto(url);
    await game.locator("#adventureModeCard").click();
    await game.evaluate(() => finishTestStation(7));
    await game.reload();
    await blocker.evaluate(() => window.releaseTestTransaction());
    try {
      await game.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.totalCollected === 17,
        key, { polling: 50, timeout: 3000 });
    } catch (error) {
      throw new Error("Reload during settlement stored " + JSON.stringify(await readSave(game)), { cause: error });
    }
    const recovered = await readSave(game);
    assert.equal(recovered.challengeIndex, 2);
    assert.deepEqual(recovered.unlocked, ["inner-mongolia", "beijing"]);
    // Another checkpoint and reload must not replay the recovered seven lights.
    await game.locator("#adventureModeCard").click();
    await game.evaluate(() => finishTestStation(2));
    await game.waitForFunction(key => JSON.parse(localStorage.getItem(key)).challengeIndex === 3, key);
    await game.reload();
    assert.equal((await readSave(game)).totalCollected, 19);
    console.log("PASS: reloading with a pending station write preserves its unlock and credits it once");
  } finally {
    await context.close();
  }
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const url = "http://127.0.0.1:" + server.address().port;
    await require("./flight-save.cjs")(browser);
    await testReloadDuringSettlement(browser, url);
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 640 } });
    await context.addInitScript(() => {
      // Stations are advanced explicitly; leave UI animation frames available.
      const schedule = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => callback.name === "loop" ? 0 : schedule(callback);
    });
    const [a, b, home] = await Promise.all([context.newPage(), context.newPage(), context.newPage()]);
    await Promise.all([a, b, home].map(p => p.goto(url)));
    for (const p of [a,b]) await p.locator("#adventureModeCard").click();
    await a.evaluate(() => { finishTestStation(5); finishTestStation(8); });
    await a.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.totalCollected === 13, key);
    await b.evaluate(() => finishTestStation(3));
    await b.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.totalCollected !== 13, key);
    const merged = await readSave(b);
    assert.equal(merged.totalCollected, 16, "both tabs' earned lights must be counted");
    assert.equal(merged.challengeIndex, 2);
    assert.ok(merged.unlocked.includes("beijing"));
    await home.waitForFunction(() => document.getElementById("homeCollected").textContent === "16");
    assert.match(await b.locator("#locationName").textContent(), /北京/);

    await Promise.all([a.evaluate(() => finishTestStation(7)), b.evaluate(() => finishTestStation(11))]);
    try {
      await home.waitForFunction(() => document.getElementById("homeCollected").textContent === "34",
        null, { polling: 100, timeout: 10000 });
    } catch (error) {
      throw new Error("Concurrent completion stored " + JSON.stringify(await readSave(home)), { cause: error });
    }
    console.log("PASS: two tabs, overlapping station completions, live menu and uninterrupted flight");

    const finalStation = { unlocked: ["china", "japan"], challengeIndex: 11, totalCollected: 40, completed: false };
    await home.evaluate(([key, state]) => localStorage.setItem(key, JSON.stringify(state)), [key, finalStation]);
    await Promise.all([a,b].map(p => p.reload()));
    for (const p of [a,b]) await p.locator("#adventureModeCard").click();
    await a.evaluate(() => finishTestStation(4));
    await a.locator("#completeRestartButton").click();
    await a.waitForFunction(key => JSON.parse(localStorage.getItem(key)).challengeIndex === 0, key);
    await b.evaluate(() => finishTestStation(6));
    await b.waitForFunction(key => JSON.parse(localStorage.getItem(key)).totalCollected === 50, key);
    const restarted = await readSave(b);
    assert.equal(restarted.completed, false);
    assert.equal(restarted.challengeIndex, 0);
    assert.equal(restarted.journeyRound, 1);
    assert.deepEqual(restarted.unlocked, ["inner-mongolia","beijing","tianjin","shenyang","changchun","harbin",
      "dalian","qingdao","nanjing","suzhou","shanghai","hangzhou"]);
    console.log("PASS: legacy unlocks and earned lights survive restarting and an older final-stage tab");

    await home.evaluate(key => localStorage.setItem(key, "{broken"), key);
    await home.reload();
    assert.match(await home.locator("#saveNotice").textContent(), /存档/);
    assert.equal(await home.locator("#homeCollected").textContent(), "0");
    await home.evaluate(() => {
      window.restoreSaveWrites = Storage.prototype.setItem;
      Storage.prototype.setItem = () => { throw new DOMException("Full", "QuotaExceededError"); };
    });
    await home.locator("#adventureModeCard").click();
    await home.evaluate(() => finishTestStation(2));
    await home.waitForFunction(() => /本页/.test(document.getElementById("saveNotice").textContent));
    await home.locator("#pauseButton").click();
    await home.locator("#pauseHomeButton").click();
    assert.equal(await home.locator("#homeCollected").textContent(), "2");
    await home.evaluate(() => { Storage.prototype.setItem = window.restoreSaveWrites; });
    await home.locator("#adventureModeCard").click();
    await home.evaluate(() => finishTestStation(5));
    await home.waitForFunction(key => {
      try { return JSON.parse(localStorage.getItem(key))?.totalCollected === 7; } catch { return false; }
    }, key);
    assert.equal(await home.locator("#saveNotice").textContent(), "");
    await home.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Denied", "SecurityError"); } });
    });
    await home.reload();
    assert.match(await home.locator("#saveNotice").textContent(), /无法读取/);
    await home.locator("#adventureModeCard").click();
    await home.evaluate(() => finishTestStation(4));
    await home.locator("#pauseButton").click();
    await home.locator("#pauseHomeButton").click();
    assert.equal(await home.locator("#homeCollected").textContent(), "4");
    console.log("PASS: malformed, full and denied storage; session progress and retry after recovery");

    const solo = await context.newPage();
    await solo.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", { get() { throw new DOMException("Denied", "SecurityError"); } });
    });
    await solo.goto(url);
    await solo.locator("#adventureModeCard").click();
    await solo.evaluate(() => finishTestStation(2));
    await solo.waitForFunction(key => JSON.parse(localStorage.getItem(key)).totalCollected === 9, key);
    assert.match(await solo.locator("#saveNotice").textContent(), /一个页面/);
    console.log("PASS: localStorage-only browsers still save, with single-tab guidance");
  } finally {
    await browser.close();
    server.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
