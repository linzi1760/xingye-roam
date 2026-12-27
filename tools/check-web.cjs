'use strict';

// Offline release check. Rebuild each original URI from the published bytes
// and assert that splitting the files changed nothing else in the game.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Script } = require('node:vm');

if (process.argv.length !== 3) throw Error('Usage: node tools/check-web.cjs <output-directory>');
const dir = path.resolve(process.argv[2]);
const read = name => fs.readFileSync(path.join(dir, name), 'utf8');
const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const mime = { webp: 'image/webp', png: 'image/png', svg: 'image/svg+xml', mp3: 'audio/mpeg' };
const html = read('index.html');
const files = new Set();
const restored = html.replace(/assets\/([a-f0-9]{24})\.(webp|png|svg|mp3)\b/g, (name, hash, ext) => {
  const bytes = fs.readFileSync(path.join(dir, name));
  assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0, 24), hash, name);
  files.add(name);
  return `data:${mime[ext]};base64,${bytes.toString('base64')}`;
});
assert.ok(files.size && !/data:(image|audio)\//.test(html), 'Expected external game assets');
assert.ok(restored === source('index.html'), 'Game source differs after reconstructing assets');
const urls = [...files].sort();
const assetBytes = urls.reduce((total, file) => total + fs.statSync(path.join(dir, file)).size, 0);
console.log('Offline cache:', urls.length, 'assets,', assetBytes, 'bytes');
assert.deepEqual(fs.readdirSync(path.join(dir, 'assets')).sort(), urls.map(url => path.basename(url)));
assert.deepEqual(fs.readdirSync(dir).sort(), ['assets', 'index.html', 'play.html', 'sw.js', 'trial']);
assert.ok(read('play.html') === html, 'The mobile trial must use the tested game');
const worker = read('sw.js');
assert.ok(worker.includes(`const GAME_ASSETS = ${JSON.stringify(urls)};`), 'Missing service worker asset list');
assert.ok(worker === source('sw.js').replace('const GAME_ASSETS = [];',
  `const GAME_ASSETS = ${JSON.stringify(urls)};`), 'Service worker asset list mismatch');
new Script(worker, { filename: 'sw.js' });
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.ok(scripts.length, 'No game script found');
for (const [, js] of scripts) new Script(js, { filename: 'index.html' });
console.log('PASS web package: image digests, round-trip, worker cache list, JavaScript syntax');

const preview = read('trial/index.html');
assert.ok(preview.includes('xingye-painting-demo-only') && !preview.includes('serviceWorker.register'));
assert.ok(!/data:(image|audio)\//.test(preview));
const embedded = preview.replace(/assets\/([a-f0-9]{24})\.(webp|png|svg|mp3)\b/g, (name, hash, ext) => {
  const bytes = fs.readFileSync(path.join(dir, 'trial', name));
  assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0, 24), hash);
  return 'data:' + mime[ext] + ';base64,' + bytes.toString('base64');
});
assert.ok(embedded === source('trial/index.html'), 'Trial asset round-trip failed');
for (const [, js] of preview.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(js, { filename: 'trial/index.html' });
console.log('PASS standalone trial, scripts and media');

const journeyPath = 'trial/journey/index.html';
const journey = read(journeyPath);
assert.ok(journey.includes('const SAVE_KEY = "xingye-painting-demo-only:journey";'));
assert.ok(journey.includes('v36-journey-') && !journey.includes('serviceWorker.register'));
assert.ok(!/data:(image|audio)\//.test(journey));
const journeyFiles = new Set();
const journeyEmbedded = journey.replace(/assets\/([a-f0-9]{24})\.(webp|png|svg|mp3)\b/g, (name, hash, ext) => {
  const bytes = fs.readFileSync(path.join(dir, 'trial/journey', name));
  assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0, 24), hash, name);
  journeyFiles.add(path.basename(name));
  return 'data:' + mime[ext] + ';base64,' + bytes.toString('base64');
});
assert.ok(journeyFiles.size && journeyEmbedded === source(journeyPath), 'Journey asset round-trip failed');
assert.deepEqual(fs.readdirSync(path.join(dir, 'trial/journey/assets')).sort(), [...journeyFiles].sort());
for (const [, js] of journey.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(js, { filename: journeyPath });
console.log('PASS journey trial, isolated saves, scripts and media');
