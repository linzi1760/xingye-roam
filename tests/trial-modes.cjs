'use strict';
// node tests/trial-modes.cjs dist
// Run the built pages, including the main game's actual checkpoint writer,
// against isolated browser storage. No user profile or real save is accessed.
const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(process.argv[2] || 'dist');
const preview = process.argv[3] || 'http://127.0.0.1/game/trial/';
const origin = new URL(preview).origin;
const game = new URL('../',preview).href;
const save = 'xingye-world-progress-v1', trial = 'xingye-painting-demo-only';
const pref = 'xingye-settings-', demoPref = 'xingye-trial-settings-';
const stations = ['inner-mongolia','beijing','tianjin','shenyang','changchun','harbin',
  'dalian','qingdao','nanjing','suzhou','shanghai','hangzhou'];

async function test(browser, seed, exercise) {
  const localStorage = Object.entries(seed).map(([name,v])=>({name,value:JSON.stringify(v)}));
  const context = await browser.newContext({
    hasTouch:true, isMobile:true, viewport:{width:390,height:753}, serviceWorkers:'block',
    userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.50',
    storageState:{cookies:[],origins:[{origin,localStorage}]}
  });
  const errors=[];
  try {
    if (!process.argv[3]) await context.route('**/*',r=>{
      const u = new URL(r.request().url());
      if(u.origin!==origin || !u.pathname.startsWith('/game/')) return r.abort();
      const rel=u.pathname.slice(6).replace(/^(trial\/)?$/, '$1index.html');
      if(!/^(trial\/)?(index\.html|assets\/[a-f0-9]{24}\.(mp3|webp|png|svg))$/.test(rel)) return r.abort();
      return r.fulfill({path:path.join(root,rel)});
    });
    const p=await context.newPage();
    p.setDefaultTimeout(15000);
    p.on('pageerror',e=>errors.push(e.message.slice(0,90)));
    p.on('response',r=>{if(r.status()>=400)errors.push(r.url().slice(0,140)+' '+r.status())});
    const c={
      tap:id=>p.locator('#'+id).tap(),
      visible:id=>p.locator('#'+id).waitFor({state:'visible'}),
      label:id=>p.locator('#'+id).innerText(),
      read:key=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key),
      production:()=>p.evaluate(()=>Object.fromEntries(Object.entries(localStorage)
        .filter(([key])=>key.startsWith('xingye-world-progress-') || key.startsWith('xingye-settings-')))),
      async home(url=preview) {
        const res=await p.goto(url,{waitUntil:'domcontentloaded',timeout:40000});
        assert.equal(res.status(),200);
        const expected = fs.readFileSync(path.join(root,url===game?'index.html':'trial/index.html'),'utf8');
        assert.ok((await res.text()).replace(/\r\n/g,'\n')===expected.replace(/\r\n/g,'\n'),'Unexpected release '+url);
        await c.visible('homeScreen');
        assert.deepEqual(await p.locator('#homeScreen .mode-title').allInnerTexts(),['冒险模式','无限漫游']);
      }
    };
    await exercise(p,c);
    assert.deepEqual(errors,[]);
  } finally {await context.close()}
}

async function run() {
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--mute-audio']});
  try {
    await test(browser,{},async(p,{home,tap,visible,label,production})=>{
      await home();
      await tap('homeSettingsButton');
      assert.ok(await p.locator('#settingsMusicState.on').count());
      assert.equal(await p.locator('#settingsSoundState.on').count(),0);
      assert.match(await label('settingsTimerValue'),/10 分钟/);
      await tap('settingsCloseButton');
      await tap('endlessModeCard');
      assert.equal(await p.locator('#scenePicker button').count(),1);
      assert.equal(await label('selectedSceneName'),'内蒙古');
      await tap('selectBackButton');
      await tap('adventureModeCard');
      assert.equal(await label('modeLabel'),'冒险模式');
      assert.match(await label('progressLabel'),/01\s*\/\s*12/);
      await tap('homeButton'); await visible('homeScreen');
      assert.deepEqual(await production(),{});
      console.log('PASS fresh save, original defaults, home cards, first scene and back');
    });
    await test(browser,{
      [save]:{challengeIndex:2,unlocked:stations.slice(0,2),totalCollected:73,completed:false,journeyRound:0},
      [pref+'scene']:'beijing',[pref+'music']:false,[pref+'sound']:true,[pref+'timerMinutes']:20
    },async(p,{home,tap,visible,label,read,production})=>{
      await home(game);
      await tap('adventureModeCard');
      await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key))?.stageElapsed>=5,save+':flight');
      await tap('pauseButton');await tap('pauseHomeButton');
      const before=await production();
      const point=await read(save+':flight');
      assert.equal(point.scene,'tianjin');
      await home();
      assert.equal(await label('homeCollected'),'73');
      assert.deepEqual(await read(trial+':flight'),point);
      await tap('homeSettingsButton');
      assert.match(await label('settingsTimerValue'),/20 分钟/);
      assert.ok(await p.locator('#settingsSoundState.on').count());
      assert.equal(await p.locator('#settingsMusicState.on').count(),0);
      await tap('settingsTimerButton');await tap('settingsMusicToggle');await tap('settingsCloseButton');
      await tap('adventureModeCard');await visible('checkpointOverlay');
      assert.match(await label('checkpointInfo'),/天津/);
      await tap('continueFlightButton');await visible('gameHeader');
      assert.equal(await label('locationName'),'天津');
      await tap('pauseButton');await tap('pauseHomeButton');
      const later=await read(trial+':flight');
      assert.ok(later.stageElapsed>=point.stageElapsed);
      await tap('endlessModeCard');
      assert.deepEqual(await p.locator('#scenePicker button').evaluateAll(b=>b.map(e=>e.dataset.sceneId)),stations.slice(0,2));
      assert.equal(await label('selectedSceneName'),'北京');
      await tap('startEndlessButton');
      assert.equal(await label('modeLabel'),'无限漫游');
      assert.equal(await label('locationName'),'北京');
      await tap('soundButton');await tap('pauseButton');await tap('resumeButton');await tap('homeButton');
      await home();
      assert.equal(await read(demoPref+'music'),true);
      assert.equal(await read(demoPref+'sound'),false);
      assert.equal(await read(demoPref+'timerMinutes'),30);
      assert.deepEqual(await read(trial+':flight'),later);
      await tap('adventureModeCard');await tap('continueFlightButton');
      assert.equal(await label('locationName'),'天津');
      await tap('homeButton');
      assert.deepEqual(await production(),before);
      console.log('PASS real Tianjin checkpoint, Beijing endless, reload, resume, preferences and original data intact');
    });
    await test(browser,{[save]:{unlocked:stations,completed:true,challengeIndex:11,totalCollected:211}},async(p,{home,tap,visible,label,production})=>{
      await home();
      const before=await production();
      await tap('endlessModeCard');
      assert.equal(await p.locator('#scenePicker button').count(),12);
      for(const [width,height] of [[320,568],[844,390],[740,240],[390,753]]) {
        await p.setViewportSize({width,height});
        const row=await p.locator('#scenePicker').evaluate(el=>({
          rects:[...el.children].map(c=>Math.round(c.getBoundingClientRect().top)),
          overflow:el.scrollWidth>el.clientWidth
        }));
        assert.ok(row.overflow && new Set(row.rects).size===1);
        for(const id of ['hangzhou','inner-mongolia','beijing','tianjin']){
          await p.locator('#scenePicker [data-scene-id="'+id+'"]').tap();
          if(id==='hangzhou')assert.equal(await label('selectedSceneName'),'杭州');
          else await p.locator('#sceneSelectScreen.live-landmark').waitFor();
        }
      }
      await tap('startEndlessButton');assert.equal(await label('locationName'),'天津');
      await tap('homeButton');await tap('adventureModeCard');
      await visible('completeOverlay');assert.equal(await label('completeCollected'),'211');
      await tap('completeRestartButton');assert.equal(await label('locationName'),'内蒙古');
      await tap('homeButton');await tap('endlessModeCard');
      assert.equal(await p.locator('#scenePicker button').count(),12);
      assert.deepEqual(await production(),before);
      console.log('PASS unlocked picker, 4 phone layouts, Hangzhou, restart and retained unlocks');
    });
  } finally {await browser.close()}
}
run().catch(e=>{console.error(String(e.stack).slice(0,1400));process.exitCode=1});
