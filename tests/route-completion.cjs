const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const key = "xingye-world-progress-v1";
const sceneKey = "xingye-settings-scene";
const url = "http://127.0.0.1/route-completion";
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const end = html.lastIndexOf("})();", html.lastIndexOf("</script>"));
assert.ok(end > 0);

// Skip the wait in this fixture only. The game owns the final physics step,
// station transition, unlock, checkpoint cleanup, accounting and every button.
const fixture = html.slice(0, end) + `
  window.routeQA = {
    arrive(collected, remaining) {
      stageElapsed = regions[save.challengeIndex].minutes * 60 - remaining;
      elapsed = stageElapsed + save.challengeIndex * 270;
      stageCollected = collected;
      spawnClock = nextFruitArrival = elapsed + 15;
      lights = []; ghosts = []; energyFruits = [];
      update(1 / 60);
    },
    state() { return { screen, running, index:save.challengeIndex, stageElapsed, stageCollected }; }
  };
` + html.slice(end);

async function runInNewProfile(browser, run) {
  const context = await browser.newContext({
    serviceWorkers:"block", viewport:{width:390,height:844}, isMobile:true, hasTouch:true
  });
  try {
    await context.addInitScript(() => {
      const schedule = requestAnimationFrame.bind(window);
      window.requestAnimationFrame = cb => cb.name === "loop" ? 0 : schedule(cb);
    });
    await context.route(url, route => route.fulfill({contentType:"text/html; charset=utf-8", body:fixture}));
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(6500);
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(url);
    const result = await run(page, id => page.locator("#" + id).tap());
    assert.deepEqual(errors, []);
    return result;
  } finally {
    await context.close();
  }
}

module.exports = async function testRouteCompletion(browser) {
  const old = await runInNewProfile(browser, async (page, tap) => {
    await tap("adventureModeCard");
    const state = () => page.evaluate(() => routeQA.state());
    const credit = n => page.waitForFunction(([k,count]) =>
      JSON.parse(localStorage.getItem(k))?.totalCollected === count, [key,n]);
    for (let i = 1; i < 12; i++) {
      await page.evaluate(n => routeQA.arrive(n,.01), i);
      assert.equal((await state()).index, i);
      assert.ok(await page.locator("#completeOverlay").isHidden());
    }
    await credit(66);
    assert.equal(await page.locator("#locationName").innerText(), "杭州");
    assert.match(await page.locator("#progressLabel").innerText(), /12\s*\/\s*12/);
    await page.evaluate(() => routeQA.arrive(12,1));
    await tap("pauseButton");
    const flight = await page.evaluate(k => JSON.parse(localStorage.getItem(k+":flight")), key);
    assert.equal(flight.scene, "hangzhou");
    await page.reload();
    await tap("adventureModeCard");
    await tap("continueFlightButton");
    assert.ok((await state()).stageElapsed >= 269);
    assert.ok(await page.locator("#completeOverlay").isHidden());
    await page.evaluate(() => routeQA.arrive(12,.01));
    const done = await state();
    assert.equal(done.screen,"complete");
    assert.equal(done.running,false);
    assert.equal(done.index,11);
    await credit(78);
    const saved = await page.evaluate(k => JSON.parse(localStorage.getItem(k)),key);
    assert.equal(saved.completed,true);
    assert.equal(saved.unlocked.length,12);
    assert.equal(saved.unlocked.at(-1),"hangzhou");
    assert.equal(await page.evaluate(k => localStorage.getItem(k+":flight"),key),null);
    assert.equal(await page.locator("#completeTitle").innerText(),"恭喜通关");
    assert.equal(await page.locator("#finishStars > *").count(),12);
    assert.equal(await page.locator("#completeCount").innerText(),"12");
    assert.equal(await page.locator("#completeCollected").innerText(),"78");
    assert.equal(await page.evaluate(() => document.activeElement.id),"completeTitle");
    assert.ok(await page.locator("#gameHeader").isHidden());
    await page.setViewportSize({width:844,height:390});
    await page.keyboard.press("Space");
    assert.equal((await state()).screen,"complete");
    await tap("completeEndlessButton");
    assert.equal(await page.locator(".scene-choice").count(),12);
    await page.locator('[data-scene-id="hangzhou"]').tap();
    await tap("startEndlessButton");
    assert.equal((await state()).screen,"endless");
    assert.equal(await page.locator("#locationName").innerText(),"杭州");
    await tap("homeButton");
    await page.reload();
    await tap("adventureModeCard");
    assert.equal(await page.locator("#completeCollected").innerText(),"78");
    await page.keyboard.press("Escape");
    await tap("adventureModeCard");
    await tap("completeHomeButton");
    await tap("adventureModeCard");
    await tap("completeRestartButton");
    assert.deepEqual(await state(),{screen:"challenge",running:true,index:0,stageElapsed:0,stageCollected:0});
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.journeyRound === 1,key);
    const restarted = await page.evaluate(k => JSON.parse(localStorage.getItem(k)),key);
    assert.equal(restarted.completed,false);
    assert.equal(restarted.totalCollected,78);
    assert.deepEqual(restarted.unlocked,saved.unlocked);
    console.log("PASS: all 12 stops, Hangzhou checkpoint, single settlement, recap, endless and restart");
    return {format:"xingye-1",scene:"suzhou",
      progress:{...saved,challengeIndex:12,completed:false,totalCollected:704},
      flight:{...flight,scene:"huangshan"}};
  });

  await runInNewProfile(browser, async (page,tap) => {
    await page.evaluate(([k,last,archive]) => {
      localStorage.setItem(k, JSON.stringify(archive.progress));
      localStorage.setItem(k+":flight", JSON.stringify(archive.flight));
      localStorage.setItem(last, JSON.stringify(archive.scene));
    },[key,sceneKey,old]);
    await page.reload();
    await tap("adventureModeCard");
    assert.equal(await page.locator("#completeCollected").innerText(),"704");
    await tap("completeRestartButton");
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.journeyRound === 1,key);
    const preserved = await page.evaluate(k => JSON.parse(localStorage.getItem(k+":previous-route")),key);
    assert.deepEqual(preserved,old);
    await tap("homeButton");
    await tap("endlessModeCard");
    assert.equal(await page.locator("#selectedSceneName").innerText(),"苏州");
    assert.equal(await page.locator(".scene-choice").count(),12);
    await tap("selectBackButton");
    await tap("homeSettingsButton");
    await tap("archiveButton");
    const [download] = await Promise.all([page.waitForEvent("download"), tap("exportPreviousRoute")]);
    assert.deepEqual(JSON.parse(fs.readFileSync(await download.path(), "utf8")),old);
    console.log("PASS: an old station-13 save counts as cleared, with its original flight preserved and exportable");
  });

  await runInNewProfile(browser, async (page,tap) => {
    await tap("homeSettingsButton");
    await tap("archiveButton");
    assert.equal(await page.locator("#exportPreviousRoute").count(),0);
    const upload = value => page.locator("#archiveFile").setInputFiles({
      name:"world-save.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify(value))
    });
    const later = {format:"xingye-1",scene:"tokyo",flight:null,progress:{...old.progress,
      unlocked:[...old.progress.unlocked,"huangshan","tokyo"],challengeIndex:59,completed:true}};
    await upload({...later,progress:{...later.progress,challengeIndex:60}});
    await page.waitForFunction(() => document.getElementById("archiveStatus").textContent.includes("无效"));
    assert.equal(await page.evaluate(k => localStorage.getItem(k), key),null);
    await upload(old);
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.completed,key);
    await upload(later);
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.revision >= 2,key);
    await page.reload();
    await tap("adventureModeCard");
    assert.equal(await page.locator("#completeCollected").innerText(),"704");
    await tap("completeEndlessButton");
    assert.equal(await page.locator(".scene-choice").count(),12);
    assert.equal(await page.locator("#selectedSceneName").innerText(),"杭州");
    console.log("PASS: legacy imports allow discontinued scenes and exclude them from live selections");
  });

  await runInNewProfile(browser, async (page,tap) => {
    await page.evaluate(([k,last,archive]) => {
      localStorage.setItem(k, JSON.stringify(archive.progress));
      localStorage.setItem(k+":flight", JSON.stringify(archive.flight));
      localStorage.setItem(last, JSON.stringify(archive.scene));
    },[key,sceneKey,old]);
    // A small in-place replacement might fit even when a separate backup does not.
    await page.addInitScript(k => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(name,value) {
        if (name === k+":previous-route") throw new DOMException("Full","QuotaExceededError");
        return set.call(this,name,value);
      };
    },key);
    await page.reload();
    await tap("adventureModeCard");
    await tap("completeRestartButton");
    await page.evaluate(() => routeQA.arrive(3,5));
    await tap("homeButton");
    await tap("homeSettingsButton");
    await tap("archiveButton");
    for (const id of ["exportPreviousRoute","exportSave"]) {
      const [file] = await Promise.all([page.waitForEvent("download"),tap(id)]);
      const data = JSON.parse(fs.readFileSync(await file.path(),"utf8"));
      if (id === "exportPreviousRoute") assert.deepEqual(data,old);
      else {
        assert.equal(data.progress.journeyRound,1);
        assert.equal(data.flight.scene,"inner-mongolia");
        assert.equal(data.flight.stageCollected,3);
      }
    }
    const prior = await page.evaluate(k => [k,k+":flight"].map(n => JSON.parse(localStorage.getItem(n))),key);
    assert.deepEqual(prior,[old.progress,old.flight]);
    console.log("PASS: backup quota failure preserves the previous journey and both versions can be exported");
  });
};
