'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium,webkit}=require(process.env.PW_GAME||'playwright');
const file=path.join(__dirname,'..','trial','roam','index.html');
const live=pathToFileURL(file).href;
const portraitPage=pathToFileURL(path.join(path.dirname(file),'portrait.html')).href;
const html=fs.readFileSync(file,'utf8');
const testHtml=html.replace('return {begin,tick,paint,layout,back,mountShelf,countCards:readPages};',
  'return {begin,tick,paint,layout,back,mountShelf,countCards:readPages,inspect:()=>({flight,geo,night,wake,sparks,motes})};')
 .replace('  document.dispatchEvent(new Event("xingye-ready"));',`
  window.suzhouQA={
   info(){
    const {flight:f,geo,night,wake,sparks,motes}=riverBook.inspect();
    return {screen,selectedSceneId,stageCollected,holding,gameMode,running,paused,elapsed,
       total:save.totalCollected,bedtimeOn,unlocked:save.unlocked,checkpoint:localStorage.getItem(FLIGHT_KEY),
       timer:sleepTimerMinutes,phase:f?.t,z:f?.z,route:f?.route,lap:f?.lap,night,
       balls:f?.balls.length,tracks:f?.track.length,wake:wake.length,sparks:sparks.length,motes:motes.length,
       floor:geo?.floor,top:geo?.ceiling,muted:!musicOn};
   },
   advance(seconds){
    for(let i=0;i<Math.round(seconds*60)&&running&&!paused;i++)update(1/60);
    draw();lastTime=performance.now();
   }
  };
  document.dispatchEvent(new Event("xingye-ready"));`);
const saveKey='xingye-world-progress-v1',lamp='xingye-roam.suzhou.lamps.v1',moon='xingye-roam.suzhou.moon.v1';
const preview=process.env.SUZHOU_PREVIEW;
let prefix='',passed=0,failed=0;
const snap=async(p,name)=>{if(preview)await p.screenshot({path:path.join(preview,prefix+'-'+name+'.png')})};
const state=p=>p.evaluate(()=>suzhouQA.info());
const advance=(p,sec)=>p.evaluate(n=>suzhouQA.advance(n),sec);
const saved=(p,key)=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
const visible=(p,id)=>p.locator('#'+id).isVisible();
async function pick(p){
 await p.tap('#endlessModeCard');await p.waitForSelector('#startEndlessButton');
 assert.equal(await p.textContent('#selectedSceneName'),'苏州');
 assert.equal(await p.textContent('#sceneLitCount'),'2');
}
async function bounds(p,selector){
 const b=await p.locator(selector).evaluateAll(items=>items.filter(e=>e.getClientRects().length).map(e=>{
  const r=e.getBoundingClientRect();
  return {id:e.id,x:r.x,y:r.y,right:r.right,bottom:r.bottom,out:r.left<-1||r.top<-1||r.right>innerWidth+1||r.bottom>innerHeight+1}
 }));
 assert.ok(b.length);
 for(let i=0;i<b.length;i++){
  const a=b[i];assert.ok(!a.out,JSON.stringify(a));
  for(const c of b.slice(i+1))assert.ok(Math.min(a.right,c.right)-Math.max(a.x,c.x)<3||Math.min(a.bottom,c.bottom)-Math.max(a.y,c.y)<3,JSON.stringify({a,c}));
 }
}
async function run(engine){
 const browser=await engine.launch({headless:true});
 const isWebKit=engine===webkit;
 async function check(name,w,h,fn,useFile=false,init){
  prefix=engine.name()+'-'+name;
  const ctx=await browser.newContext({viewport:{width:w,height:h},hasTouch:true,acceptDownloads:true,offline:useFile&&!isWebKit});
  const p=await ctx.newPage();p.setDefaultTimeout(5500);
  const errors=[];
  try{
   p.on('pageerror',e=>errors.push(e.message+' '+e.stack?.slice(0,320)));
   if(init)await p.addInitScript(init);
   if(!useFile)await ctx.route('**/*',route=>route.request().url()==='http://localhost/album'?route.fulfill({status:200,body:testHtml,contentType:'text/html;charset=utf-8'}):route.abort());
   else p.on('request',req=>{if(/^https?:/.test(req.url()))errors.push(req.url())});
   await p.goto(useFile==='portrait'?portraitPage:useFile?live:'http://localhost/album');
   if(useFile!=='portrait')await p.waitForSelector('#endlessModeCard');
   await fn(p);
   assert.deepEqual(errors,[]);
   ++passed;console.log('PASS',prefix)
  }catch(e){++failed;console.error('FAIL',prefix,e.message.slice(0,600),errors.slice(0,3));
   await snap(p,'failed').catch(()=>{});
  }finally{await ctx.close()}
 }
 try{
  if(process.argv.includes('--realtime')&&!isWebKit){
   await check('uninterrupted',844,390,async p=>{
    await pick(p);await p.tap('#startEndlessButton');
    const started=Date.now();
    await p.waitForFunction(()=>localStorage.getItem('xingye-roam.suzhou.moon.v1'),null,{timeout:31000});
    const card=await saved(p,moon);
    const score=await saved(p,saveKey);
    assert.ok(card.n>0);
    console.log('first card',card.n);
    await p.waitForFunction(()=>document.getElementById('bottomHint').textContent.includes('按住走桥上'),null,{timeout:80000});
    const cdp=await p.context().newCDPSession(p);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:371,y:199}]});
    await p.waitForFunction(()=>localStorage.getItem('xingye-roam.suzhou.lamps.v1'),null,{timeout:17500});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await p.waitForTimeout(13000);
    const wall=(Date.now()-started)/1000;
    assert.ok(wall>90);
    assert.ok(await visible(p,'pauseButton'));
    assert.ok(!await visible(p,'riverAlbum'));
    assert.ok(!await visible(p,'pauseOverlay'));
    assert.deepEqual(await saved(p,moon),card);
    assert.ok((await saved(p,saveKey)).totalCollected>score.totalCollected);
    await snap(p,'after90');
    await p.tap('#pauseButton');assert.match(await p.textContent('#riverCards'),/2 \/ 2/);
    console.log({wall,first:score.totalCollected,after:(await saved(p,saveKey)).totalCollected});
   },true);
   return;
  }
  // Exercise the actual self-contained game, including file:// under restricted storage.
  const memberOnly=process.argv.includes('--member');
  async function checkContactOnly(scope){
   const pane=scope.locator('#supportOverlay');
   assert.ok(await pane.isVisible());
   assert.equal((await pane.innerText()).replace(/\s+/g,''),'联系作者微信号复制邮箱复制');
   assert.deepEqual(await pane.locator('input,button,textarea,select,fieldset,a').evaluateAll(nodes=>nodes.map(n=>n.id||n.dataset.copy)),
    ['closeSupport','authorWechat','authorWechat','authorEmail','authorEmail']);
   assert.equal(await pane.locator('input[readonly]').count(),2);
   assert.equal(await pane.locator('[data-copy]').count(),2);
  }
  await check('member-portrait',1366,768,async p=>{
   const phone=p.frameLocator('iframe');
   const main=phone.locator('#memberScreen');
   await main.waitFor({state:'visible'});
   const dims=await main.boundingBox();
   assert.ok(dims.width>=320&&dims.width<dims.height&&dims.height<=768);
   assert.equal(await phone.locator('.member-letter span').innerText(),'游戏免费，感谢赞助。');
   await phone.locator('.member-view .vista-art').evaluate(img=>img.decode());
   assert.equal(await phone.locator('.member-view .vista-art').getAttribute('data-vista'),'finish-tall');
   await snap(p,'desktop');
   await phone.locator('#memberContact').tap();
   await checkContactOnly(phone);
   await p.setViewportSize({width:390,height:844});
   await p.waitForFunction(()=>document.querySelector('iframe').clientWidth===390);
   assert.equal((await main.boundingBox()).width,390);
   await checkContactOnly(phone);
   await phone.locator('#closeSupport').tap();
   await snap(p,'phone');
   const [download]=await Promise.all([p.waitForEvent('download'),phone.locator('#saveJourneyCard').tap()]);
   const card=fs.readFileSync(await download.path());
   assert.deepEqual([card.readUInt32BE(16),card.readUInt32BE(20)],[1080,1920]);
   await phone.locator('#memberFree').tap();
   await phone.locator('#startEndlessButton').tap();
   await phone.locator('#pauseButton').tap();
   await phone.locator('#pauseHomeButton').tap();
   await phone.locator('#memberButton').tap();
   await phone.locator('#memberBack').tap();
   assert.ok(await phone.locator('#adventureModeCard').isVisible());
  },'portrait');
  for(const [w,h] of (isWebKit?[[390,844],[844,390],[320,568],[320,480]]:[[390,844],[844,390],[740,240],[1366,768],[320,568],[568,320],[768,1024],[1024,768],[375,667],[667,375],[320,480]])){
   await check('member-'+w+'x'+h,w,h,async p=>{
    await bounds(p,'#homeScreen button');
    await snap(p,'home');
    await p.getByRole('button',{name:'会员中心'}).tap();
    await p.locator('#memberScreen .vista-art').evaluate(art=>art.decode());
    assert.equal(await p.locator('.member-letter span').innerText(),'游戏免费，感谢赞助。');
    assert.equal(await p.textContent('#memberLights'),'0');
    assert.equal(await p.textContent('#memberPlaces'),'2');
    assert.equal(await p.textContent('#memberCards'),'0');
    await snap(p,'center');
    await bounds(p,'#memberScreen button,.member-letter,.member-stats dt,.member-stats dd');
    assert.ok(!await visible(p,'supportOverlay'));
    assert.equal(await p.locator('.member-support').innerText().then(s=>s.replace(/\s+/g,'')),'游戏免费，感谢赞助。继续漫游随心赞助');
    const issues=await p.evaluate(()=>['#memberScreen','.member-view','.member-support','.member-bar','.member-actions','.member-stats'].filter(s=>{
     const el=document.querySelector(s);return el.scrollWidth>el.clientWidth+2||el.scrollHeight>el.clientHeight+2;
    }));
    assert.deepEqual(issues,[]);
    await p.tap('#memberContact');
    assert.ok(await visible(p,'supportOverlay'));
    assert.equal(await p.locator('#memberScreen').evaluate(e=>e.inert),true);
    await checkContactOnly(p);
    await snap(p,'contact');
    await bounds(p,'#supportOverlay button,#supportOverlay input');
    assert.deepEqual(await p.evaluate(()=>['.contact-sheet','#authorWechat','#authorEmail'].filter(s=>{
      const e=document.querySelector(s);return e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2
    })),[]);
    await p.keyboard.press('Escape');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'memberContact');
    await p.tap('#memberContact');
    await checkContactOnly(p);
    await p.tap('#closeSupport');
    await p.keyboard.press('Escape');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'memberButton');
    await p.tap('#memberButton');
    await p.tap('#memberFree');assert.ok(await visible(p,'startEndlessButton'));
    await p.tap('#startEndlessButton');assert.ok(await visible(p,'pauseButton'));
    await p.tap('#pauseButton');await p.tap('#pauseHomeButton');assert.ok(await visible(p,'adventureModeCard'));
   },true)
  }
  await check('member-contact',390,844,async p=>{
    await p.keyboard.press('Tab');
    await p.focus('#memberButton');await p.keyboard.press('Enter');
    assert.ok(await visible(p,'memberScreen'));
    await p.focus('#memberContact');await p.keyboard.press('Enter');
    await checkContactOnly(p);
    for(const [width,height,format] of [[844,390,'wide'],[390,844,'tall']]){
     await p.setViewportSize({width,height});
     await p.waitForFunction(f=>document.querySelector('#memberScreen .vista-art').dataset.vista==='finish-'+f,format);
     await checkContactOnly(p);
    }
    for(const id of ['authorWechat','authorEmail']){
     await p.tap('#supportOverlay [data-copy="'+id+'"]');
     const value=await p.inputValue('#'+id);
     assert.ok(value.trim().length>5);assert.equal(await p.evaluate(()=>window.copied),value);
     assert.match(await p.textContent('#contactHint'),/已复制/);
    }
    await p.tap('#closeSupport');await p.tap('#memberContact');
    await checkContactOnly(p);
    await p.tap('#closeSupport');await p.tap('#memberBack');
    assert.equal(await saved(p,saveKey),null);
    await p.tap('#adventureModeCard');assert.ok(await visible(p,'pauseButton'));
  },true,()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value}}}));
  await check('member-fallback',375,667,async p=>{
    await p.emulateMedia({reducedMotion:'reduce'});
    await p.tap('#memberButton');await p.tap('#memberContact');
    for(const id of ['authorWechat','authorEmail']){
     await p.tap('#supportOverlay [data-copy="'+id+'"]');
     assert.match(await p.textContent('#contactHint'),/手动复制/);
     assert.ok(await p.locator('#'+id).evaluate(e=>e.selectionStart===0&&e.selectionEnd===e.value.length));
    }
    await p.tap('#closeSupport');await p.tap('#memberFree');
    assert.ok(await visible(p,'startEndlessButton'));
  },true,()=>{
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('refused')}}});
   document.execCommand=()=>false;
   Storage.prototype.setItem=()=>{throw Error('no storage')};
  });
  await check('member-postcard',390,844,async p=>{
   await pick(p);await p.tap('#startEndlessButton');await advance(p,23);
   await p.tap('#pauseButton');await p.tap('#pauseHomeButton');await p.reload();
   const old=await saved(p,saveKey);
   assert.ok(old.totalCollected>0);
   await p.tap('#memberButton');
   assert.equal(await p.textContent('#memberLights'),old.totalCollected.toLocaleString('zh-CN'));
   assert.equal(await p.textContent('#memberCards'),'1');
   await p.tap('#memberContact');
   await checkContactOnly(p);await p.tap('#closeSupport');
   for(const [width,height,w,h,format] of [[390,844,1080,1920,'tall'],[844,390,1520,934,'wide']]){
    await p.setViewportSize({width,height});
    await p.waitForFunction(f=>document.querySelector('#memberScreen .vista-art').dataset.vista==='finish-'+f,format);
    await p.locator('#memberScreen .vista-art').evaluate(art=>art.decode());
    const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#saveJourneyCard')]);
    const bytes=fs.readFileSync(await dl.path());
    assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[w,h]);
    assert.ok(dl.suggestedFilename().includes('我的旅程'));
    if(preview)fs.writeFileSync(path.join(preview,prefix+'-'+format+'.png'),bytes);
   }
   await p.tap('#memberBack');
   await p.reload();await p.tap('#memberButton');
   assert.deepEqual(await saved(p,saveKey),old);
   assert.equal(await p.textContent('#memberCards'),'1');
  });
  if(!isWebKit)await check('member-safe',390,844,async p=>{
    const client=await p.context().newCDPSession(p);
    await client.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:59,bottom:34,left:0,right:0}});
    await p.evaluate(()=>localStorage.setItem('xingye-world-progress-v1',JSON.stringify({
     challengeIndex:2,unlocked:['inner-mongolia','beijing','tianjin'],totalCollected:Number.MAX_SAFE_INTEGER,revision:1
    })));
    await p.reload();
    await p.tap('#memberButton',{position:{x:15,y:20}});
    assert.equal(await p.textContent('#memberPlaces'),'4');
    assert.equal(await p.getAttribute('#memberLights','title'),Number.MAX_SAFE_INTEGER.toLocaleString('zh-CN'));
    await snap(p,'tall');
    await bounds(p,'#memberScreen button,.member-stats dd,.member-stats dt');
    await p.tap('#memberContact');
    await p.setViewportSize({width:844,height:390});
    await client.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:0,bottom:21,left:47,right:47}});
    await checkContactOnly(p);await snap(p,'wide');
    await bounds(p,'#supportOverlay button,#supportOverlay input');
    await p.tap('#closeSupport');
    const controls=await p.locator('#memberScreen button').evaluateAll(items=>items.map(e=>e.getBoundingClientRect().toJSON()));
    assert.ok(controls.every(r=>r.left>=46&&r.right<=798&&r.bottom<=370),JSON.stringify(controls));
    await p.tap('#memberFree');await p.tap('#selectBackButton');
    await p.tap('#memberButton');
    assert.equal((await saved(p,saveKey)).totalCollected,Number.MAX_SAFE_INTEGER);
  },true);
  if(memberOnly)return;
  await check('entry',390,844,async p=>{
   await pick(p);await snap(p,'select');
   await p.tap('#startEndlessButton');
   await p.waitForSelector('#pauseButton');await p.waitForTimeout(400);
   await snap(p,'fly');
   await p.tap('#pauseButton');assert.ok(await visible(p,'riverCards'));
   await p.tap('#riverCards');await snap(p,'locked');
   assert.ok(!await visible(p,'riverDownload'));
   await p.tap('#riverContinue');await p.tap('#homeButton');
   assert.ok(await visible(p,'endlessModeCard'));
  },true);
  for(const [w,h] of (isWebKit?[[390,844],[844,390]]:[[390,844],[844,390],[1280,720],[320,568],[568,320],[768,1024],[1024,768]])){
   await check(String(w),w,h,async p=>{
    await pick(p);await snap(p,'picker');
    await p.tap('#startEndlessButton');await advance(p,10.6);
    await snap(p,'fork');
    const upper=w>h;
    if(upper)await p.keyboard.down('Space');
    await advance(p,10);if(upper)await p.keyboard.up('Space');
    await snap(p,'fly');
    const s=await state(p);
    assert.equal(s.route,upper?'upper':'lower');
    assert.ok(s.stageCollected>0);
    assert.deepEqual(s.unlocked,['inner-mongolia']);
    await p.tap('#pauseButton');await snap(p,'pause');
    await bounds(p,'#pauseOverlay button');
    await p.tap('#riverCards');await snap(p,'card');
    assert.ok(await visible(p,'riverDownload'));
    await bounds(p,'#riverAlbum button,#riverDownload,#riverImage');
    assert.equal(await p.getAttribute(upper?'#riverUpper':'#riverLower','aria-pressed'),'true');
    await p.tap(upper?'#riverLower':'#riverUpper');assert.ok(!await visible(p,'riverDownload'));
    await p.tap('#riverBack');assert.ok(await visible(p,'resumeButton'));
    await p.tap('#resumeButton');await advance(p,2);
    assert.ok((await state(p)).elapsed>s.elapsed+1.9);
   })
  }
  await check('through',390,844,async p=>{
   await p.tap('#adventureModeCard');await p.waitForSelector('#pauseButton');await advance(p,2.5);
   await p.tap('#homeButton');
   const cp=(await state(p)).checkpoint;assert.ok(cp);
   await pick(p);await p.tap('#postcardsLink');await p.keyboard.press('Escape');
   assert.ok(await visible(p,'startEndlessButton'));await p.tap('#postcardsLink');await p.tap('#riverContinue');
   await advance(p,24);const s1=await state(p);
   assert.equal(s1.route,'lower');assert.equal(s1.z,0);
   const first=await saved(p,moon);assert.ok(first&&first.n>0);
   await p.setViewportSize({width:844,height:390});await advance(p,48.5);
   await p.mouse.move(240,145);await p.mouse.down();await advance(p,12);
   await p.mouse.up();await advance(p,17);
   const s2=await state(p);console.log(prefix,'continuous',s2.night,s2.stageCollected,s2.lap,s2.route);
   assert.equal(s2.lap,1);assert.equal(s2.route,'upper');assert.ok(s2.running&&!s2.paused);
   assert.equal(s2.screen,'endless');assert.equal(s2.checkpoint,cp);assert.ok(s2.stageCollected>s1.stageCollected);
   const second=await saved(p,lamp);assert.ok(second);
   await p.tap('#pauseButton');await p.tap('#riverCards');await snap(p,'both');
   const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#riverDownload')]);
   assert.ok(dl.suggestedFilename().includes('桥上灯火'));
   const bytes=fs.readFileSync(await dl.path());assert.equal(bytes.readUInt32BE(16),1520);assert.equal(bytes.readUInt32BE(20),1110);
   await p.tap('#riverContinue');await advance(p,650);
   const later=await state(p);
   assert.ok(later.running&&!later.paused&&later.night>750&&later.balls<140&&later.tracks<70&&later.wake<85&&later.motes<9&&later.sparks<80);
   assert.deepEqual(await saved(p,moon),first);
   assert.deepEqual(await saved(p,lamp),second);
   await p.tap('#pauseButton');await p.waitForTimeout(240);
   const frozen=await state(p);
   assert.equal(frozen.total,frozen.stageCollected);
   assert.equal((await saved(p,saveKey)).totalCollected,frozen.stageCollected);
   console.log(prefix,'long flight',frozen.night,frozen.stageCollected,'lights');
   await p.tap('#pauseHomeButton');await p.reload();await pick(p);
   assert.match(await p.textContent('#postcardsLink'),/2 \/ 2/);
   await p.tap('#postcardsLink');await p.tap('#riverLower');
   assert.ok(await visible(p,'riverDownload'));
   await p.tap('#riverBack');await p.tap('#selectBackButton');
   await p.tap('#adventureModeCard');
   assert.ok(await visible(p,'continueFlightButton'));
   assert.equal((await state(p)).checkpoint,cp);
   await p.tap('#continueFlightButton');await p.tap('#pauseButton');
   assert.equal((await state(p)).gameMode,'challenge');
   assert.equal(await visible(p,'riverCards'),false);
  });
  await check('other',844,390,async p=>{
   await pick(p);await p.tap('#allScenesButton');
   await p.tap('#scenePicker [data-locked-id="beijing"]');
   assert.match(await p.textContent('#sceneHint'),/北京/);
   assert.equal(await p.textContent('#selectedSceneName'),'苏州');
   await p.tap('#scenePicker [data-scene-id="inner-mongolia"]');await p.tap('#startEndlessButton');
   await advance(p,12);
   assert.equal((await state(p)).selectedSceneId,'inner-mongolia');
   await p.tap('#pauseButton');assert.equal(await visible(p,'riverCards'),false);await p.tap('#pauseHomeButton');
   await p.reload();await p.tap('#endlessModeCard');
   assert.match(await p.textContent('#selectedSceneName'),/内蒙古/);
   await p.tap('#allScenesButton');await p.tap('#scenePicker [data-scene-id="suzhou"]');await p.tap('#startEndlessButton');
   assert.equal((await state(p)).selectedSceneId,'suzhou');
  });
  await check('quiet',375,812,async p=>{
   await p.evaluate(()=>{localStorage.setItem('xingye-settings-bedtime','true');localStorage.setItem('xingye-settings-music','false');localStorage.setItem('xingye-roam.suzhou.moon.v1','bad')});
   await p.reload();await pick(p);await p.tap('#startEndlessButton');await advance(p,11);
   assert.equal(await p.textContent('#bottomHint'),''); await advance(p,10);
   assert.equal(await p.textContent('#bottomHint'),'');const st=await state(p);
   assert.ok(st.running&&st.bedtimeOn&&st.muted&&st.z===0);
   await snap(p,'bedtime');
   assert.ok(await saved(p,moon));await p.tap('#pauseButton');await p.tap('#riverCards');assert.ok(await visible(p,'riverDownload'));
  });
  await check('temporary',390,844,async p=>{
   await pick(p);await p.tap('#startEndlessButton');await advance(p,20);assert.match(await p.textContent('#bottomHint'),/暂存/);
   await p.tap('#pauseButton');await p.tap('#riverCards');assert.ok(await visible(p,'riverDownload'));
  },false,()=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith('xingye-roam.suzhou.'))throw Error('storage limited');return set.call(this,k,v)}});
 }finally{await browser.close()}
}
(async()=>{
 const engines=process.argv.includes('--both')?[chromium,webkit]:[chromium];
 for(const browser of engines)await run(browser);
 console.log({passed,failed});if(failed)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
