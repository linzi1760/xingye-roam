'use strict';

// Model a restrictive WebView in Chromium. Keep the real Web Audio graph so
// a running but silent context cannot pass simply by scheduling oscillators.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

function installAudioProbe(blocked) {
  localStorage.setItem('xingye-settings-sound', 'false');
  const probe = window.probe = { blocked, contexts: [], attempts: 0 };
  const gesture = () => window.event?.isTrusted &&
    ['click', 'touchend', 'pointerup'].includes(window.event.type);
  const Native = window.AudioContext;
  window.AudioContext = class extends Native {
    constructor(...args) {
      super(...args);
      probe.contexts.push(this);
      probe.context = this;
      probe.startedByGesture = gesture();
      probe.meter = this.createAnalyser();
      if (probe.blocked === 'pending') {
        this.addEventListener('statechange', event => {
          if (probe.blocked) event.stopImmediatePropagation();
        });
      }
      if (probe.blocked || !gesture()) super.suspend();
    }
    get state() {
      if (super.state === 'suspended' && this.reportedState) return this.reportedState;
      return super.state;
    }
    resume() {
      probe.attempts++;
      if (probe.blocked === 'pending') return new Promise(() => {});
      if (probe.blocked || !gesture()) {
        return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
      }
      this.reportedState = null;
      return super.resume();
    }
  };
  // Tap the final mix in parallel without replacing the actual destination.
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...args) {
    if (to === this.context.destination) connect.call(this, probe.meter);
    return connect.call(this, to, ...args);
  };
  const samples = new Float32Array(2048);
  probe.peak = () => {
    probe.meter.getFloatTimeDomainData(samples);
    return samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  };
}

async function expectMusic(page) {
  // Wait past the analyser buffer so stale samples from before an interruption
  // don't count as successful recovery.
  const since = await page.evaluate(() => probe.context.currentTime);
  await page.waitForFunction(t => probe.context.state === 'running' &&
    probe.context.currentTime > t + 0.15 && probe.peak() > 0.0001, since);
  await page.locator('#musicRetry').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => probe.contexts.filter(c => c.state !== 'closed').length), 1);
}

async function testAudio(browser, blocked) {
  const page = await browser.newPage({
    userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36 MicroMessenger/8.0.49',
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
    serviceWorkers: 'block'
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  try {
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ path: path.resolve(__dirname, '../index.html'), contentType: 'text/html; charset=utf-8' })
      : route.abort());
    await page.addInitScript(installAudioProbe, blocked);
    await page.goto('https://xingye.test/');
    if (blocked === 'pending') {
      await page.locator('#endlessModeCard').tap();
      await page.locator('#startEndlessButton').tap();
    } else {
      await page.locator('#adventureModeCard').tap();
    }
    await page.waitForFunction(() => !!probe.context);
    const retry = page.locator('#musicRetry');
    if (blocked) {
      await retry.waitFor({ state: 'visible' });
      assert.equal(await page.evaluate(() => probe.context.state), 'suspended');
      await page.evaluate(() => { probe.blocked = false; });
      await retry.tap();
      await expectMusic(page);
      console.log('PASS music retry with ' + blocked + ' resume');
      if (blocked === 'pending') {
        // A WebView may claim to be running after losing the audio device.
        // Freeze the real clock, then require the retry to restore output.
        await page.evaluate(async () => {
          probe.context.reportedState = 'running';
          await probe.context.suspend();
        });
        await retry.waitFor({ state: 'visible' });
        await retry.tap();
        await expectMusic(page);
        console.log('PASS frozen audio clock recovery');
      }
    } else {
      assert.ok(await page.evaluate(() => probe.startedByGesture), 'WeChat must unlock audio during the initial tap');
      await expectMusic(page);

      // Simulate a system interruption without a page visibility change.
      await page.evaluate(async () => {
        probe.context.reportedState = 'interrupted';
        await probe.context.suspend();
      });
      await retry.waitFor({ state: 'visible' });
      await page.touchscreen.tap(190, 400);
      await expectMusic(page);

      await page.locator('#pauseButton').tap();
      await page.waitForFunction(() => probe.context.state === 'suspended');
      assert.equal(await retry.isVisible(), false);
      await page.locator('#resumeButton').tap();
      await expectMusic(page);

      await page.locator('#musicButton').tap();
      const attempts = await page.evaluate(() => probe.attempts);
      await page.touchscreen.tap(190, 400);
      await page.waitForTimeout(650);
      assert.equal(await page.evaluate(() => probe.attempts), attempts, 'flight must respect music off');
      assert.ok(await page.evaluate(() => probe.context.state === 'suspended' || probe.peak() < 0.00001));
      assert.equal(await retry.isVisible(), false);
      await page.locator('#musicButton').tap();
      await expectMusic(page);
      console.log('PASS WeChat touch activation, interrupted audio, pause and music toggle');
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.context().close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    await testAudio(browser, false);
    await testAudio(browser, 'rejected');
    await testAudio(browser, 'pending');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
