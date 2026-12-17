// The static build must work under a subpath (GitHub Pages: /ifc-sentinel/) as well as at
// the root (Cloudflare Pages, the Tailscale server). Root-absolute asset URLs break that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';

const read = (p) => fs.readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');

test('index.html, fonts.css and the manifest use only relative asset URLs', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /(href|src)="\/(?!\/)/, 'root-absolute href/src in index.html');
  assert.doesNotMatch(html, /"\/vendor\//, 'root-absolute importmap entry');
  assert.doesNotMatch(read('css/fonts.css'), /url\(\//);
  const man = JSON.parse(read('manifest.webmanifest'));
  assert.ok(!man.start_url.startsWith('/'));
  for (const i of man.icons) assert.ok(!i.src.startsWith('/'), i.src);
});

test('static fetches and the wasm path are relative', () => {
  assert.doesNotMatch(read('js/actions.js'), /fetch\('\/(samples|data)\//);
  assert.doesNotMatch(read('js/ifc/worker.js'), /SetWasmPath\('\//);
});

test('_headers CSP carries the current importmap hash', () => {
  const im = read('index.html').match(/<script type="importmap">([\s\S]*?)<\/script>/)[1];
  const h = 'sha256-' + crypto.createHash('sha256').update(im).digest('base64');
  assert.ok(read('_headers').includes(`'${h}'`), `CSP missing ${h}`);
});
