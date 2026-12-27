'use strict';

// The local index remains self-contained. Only the published copy uses
// separate assets, relative to the game's mount point (including Pages).
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const extensions = { webp: 'webp', png: 'png', 'svg+xml': 'svg' };
const marker = 'const GAME_ASSETS = [];';

function build(output) {
  const original = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  if (worker.split(marker).length !== 2) throw Error('Expected one GAME_ASSETS marker in sw.js');

  const files = new Map();
  // CSS url(), HTML src/srcset and the scene tables all use quoted data URIs.
  const html = original.replace(/(["'])data:image\/(webp|png|svg\+xml);base64,([A-Za-z0-9+/]+=*)\1/g,
    (_, quote, format, base64) => {
      const bytes = Buffer.from(base64, 'base64');
      if (bytes.toString('base64') !== base64) throw Error('Invalid inline image');
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
      const url = `assets/${hash}.${extensions[format]}`;
      if (files.has(url) && !files.get(url).equals(bytes)) throw Error('Asset hash collision');
      files.set(url, bytes);
      return quote + url + quote;
    });
  if (!files.size || html.includes('data:image/')) throw Error('Unexpected inline image format');

  const urls = [...files.keys()].sort();
  const sw = worker.replace(marker, `const GAME_ASSETS = ${JSON.stringify(urls)};`);
  const dir = path.resolve(output);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.readdirSync(dir).length) throw Error('Choose an empty output directory');
  fs.mkdirSync(path.join(dir, 'assets'));
  const write = (file, content) => fs.writeFileSync(path.join(dir, file), content, { flag: 'wx' });
  for (const [name, bytes] of files) write(name, bytes);
  write('sw.js', sw);
  write('index.html', html);
  // The old cache-first worker intercepts / and /index.html even with a new query.
  // A second path lets returning mobile players open this build on their first tap.
  write('play.html', html);
  console.log(`HTML ${Buffer.byteLength(original)} -> ${Buffer.byteLength(html)} bytes, ${urls.length} images`);
}

if (process.argv.length !== 3) throw Error('Usage: node tools/build-web.cjs <empty-output-directory>');
build(process.argv[2]);
