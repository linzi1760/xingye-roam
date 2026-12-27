const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const build = html.match(/name="xingye-build" content="([^"]+)"/)[1];
const worker = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
let offline = false;
let installStatus = 200;
let staleEntry = false;
let workerRevision = 1;
const scope = '/xingye-roam/';
const server = http.createServer((req, res) => {
  if (offline) return req.socket.destroy();
  const { pathname } = new URL(req.url, 'http://localhost');
  res.setHeader('Cache-Control', 'no-store');
  if (pathname === scope || pathname === scope + 'index.html') {
    res.writeHead(pathname === scope ? 200 : installStatus, { 'Content-Type': 'text/html' });
    res.end(staleEntry ? html.replace(build, 'previous-release') : html);
  } else if (pathname === scope + 'sw.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    res.end(worker + '\n// Update check ' + workerRevision);
  } else if (pathname === scope + 'README.md') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(readme);
  } else {
    res.writeHead(404);
    res.end();
  }
});

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + scope;
    const entry = base + 'index.html';
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(base + 'README.md');
    // Both older installations and other projects can have caches on a Pages origin.
    await page.evaluate(async entry => {
      const legacy = await caches.open('xingye-mobile-v33-20261204');
      await legacy.put(entry, new Response('previous game build'));
      await legacy.put('/second-site/index.html', new Response('second site'));
      const other = await caches.open('unrelated-project');
      await other.put(entry, new Response('unrelated cache'));
    }, entry);

    await page.goto(base);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const docs = await page.goto(base + 'README.md');
    assert.equal(await docs.text(), readme);
    offline = true;
    for (const url of [base + '?from=qr', entry + '?mode=roam', base + 'play.html?v=' + build]) {
      const response = await page.goto(url);
      const body = await response.text();
      assert.equal(body.includes('name="xingye-build" content="' + build + '"'), true,
        'Offline navigation returned ' + body.slice(0, 80));
    }
    const documents = await context.newPage();
    await assert.rejects(documents.goto(base + 'play.html?v=future-build'), /net::ERR_/);
    await assert.rejects(documents.goto(base + 'README.md?offline'), /net::ERR_/);
    await documents.close();
    console.log('PASS: root and index query navigations open the game offline; the README stays independent.');

    offline = false;
    await page.goto(base);
    const migrated = await page.evaluate(async entry => ({
      legacyEntry: !!(await caches.match(entry, { cacheName: 'xingye-mobile-v33-20261204' })),
      sibling: await (await caches.match('/second-site/index.html', { cacheName: 'xingye-mobile-v33-20261204' })).text(),
      other: await (await caches.match(entry, { cacheName: 'unrelated-project' })).text()
    }), entry);
    assert.deepEqual(migrated, { legacyEntry: false, sibling: 'second site', other: 'unrelated cache' });
    console.log('PASS: migrated the old game entry and preserved an unrelated cache.');

    installStatus = 503;
    assert.equal((await page.goto(entry + '?temporary-error')).status(), 200);
    assert.equal(await page.locator('meta[name=xingye-build]').getAttribute('content'), build);
    const updateWorker = () => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      const result = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Worker update did not settle')), 15000);
        reg.addEventListener('updatefound', () => {
          const next = reg.installing;
          next.addEventListener('statechange', () => {
            if (['redundant', 'activated'].includes(next.state)) {
              clearTimeout(timer);
              resolve(next.state);
            }
          });
        }, { once: true });
      });
      await reg.update();
      return result;
    });
    workerRevision++;
    assert.equal(await updateWorker(), 'redundant');
    // A CDN may serve the new worker while still serving the previous HTML.
    installStatus = 200;
    staleEntry = true;
    workerRevision++;
    assert.equal(await updateWorker(), 'redundant', 'reject HTTP 200 from a different release');
    staleEntry = false;
    console.log('PASS: a stale HTTP 200 cannot replace the installed game.');
    offline = true;
    await page.goto(entry + '?after=failed-update');
    assert.equal(await page.locator('meta[name=xingye-build]').getAttribute('content'), build);
    console.log('PASS: a failed update preserves the previous worker and its offline game.');

    await page.evaluate(async entry => {
      for (const name of await caches.keys()) {
        if (name !== 'unrelated-project') await (await caches.open(name)).delete(entry);
      }
    }, entry);
    await assert.rejects(page.goto(base + '?evicted'), /net::ERR_/);
    console.log('PASS: an evicted game entry does not use a copy from another project.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
