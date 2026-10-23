// IFC Sentinel — static host + thin VPS API.
// Zero dependencies (node:http). Meant to listen on the Tailscale interface only:
//   HOST=100.x.y.z PORT=8790 STORE=~/ifc-sentinel-store node server.js
//
// All IFC parsing happens in the browser (web-ifc WASM). The server only:
//   • serves public/ (gzip, SPA fallback)
//   • /api/projects  — git-backed project store (REQ-36)
//   • /data/value-presets.json + /api/presets — shared presets (REQ-37)
//   • /api/share     — read-only share links for a run's results (REQ-38)

import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8790);
const STORE = path.resolve((process.env.STORE || path.join(os.homedir(), 'ifc-sentinel-store')).replace(/^~/, os.homedir()));
const MAX_BODY = 25 * 1024 * 1024;
const VERSION = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8')).version;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.ifc': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.wasm', '.svg', '.ifc', '.txt', '.webmanifest']);

// ---------- store (git) ----------

async function git(...args) {
  const { stdout } = await run('git', args, { cwd: STORE, maxBuffer: 8 * 1024 * 1024 });
  return stdout.trim();
}

async function initStore() {
  for (const d of ['projects', 'shares', 'presets']) mkdirSync(path.join(STORE, d), { recursive: true });
  const presets = path.join(STORE, 'presets', 'value-presets.json');
  if (!existsSync(presets)) copyFileSync(path.join(PUBLIC, 'data', 'value-presets.json'), presets);
  if (!existsSync(path.join(STORE, '.git'))) {
    await git('init', '-q', '-b', 'main');
    await git('config', 'user.name', 'IFC Sentinel');
    await git('config', 'user.email', 'ifc-sentinel@localhost');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'Initialise IFC Sentinel project store');
  }
}

// Serialise git writes so concurrent saves never fight over the index.
let gitQueue = Promise.resolve();
function commit(files, message) {
  const job = gitQueue.then(async () => {
    await git('add', '--', ...files);
    const status = await git('status', '--porcelain', '--', ...files);
    if (status) await git('commit', '-q', '-m', message);
    return git('rev-parse', '--short', 'HEAD');
  });
  gitQueue = job.catch(() => {});
  return job;
}

const slugify = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

// ---------- http helpers ----------

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, {
    'content-type': isBuf || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'content-length': data.length,
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(data);
}
const json = (res, status, obj) => send(res, status, obj, { 'content-type': 'application/json; charset=utf-8' });

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(text || '{}'); }
  catch { throw Object.assign(new Error('invalid JSON'), { status: 400 }); }
}

// ---------- static ----------

const gzCache = new Map(); // path -> { mtimeMs, buf }

async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'forbidden');

  // Shared presets live in the store so they survive redeploys and are git-versioned.
  if (rel === '/data/value-presets.json') file = path.join(STORE, 'presets', 'value-presets.json');

  let st = await fs.stat(file).catch(() => null);
  if (!st || st.isDirectory()) {
    if (path.extname(rel)) return send(res, 404, 'not found');
    file = path.join(PUBLIC, 'index.html'); // SPA fallback
    st = await fs.stat(file);
  }
  const ext = path.extname(file);
  const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const headers = {
    'content-type': TYPES[ext] || 'application/octet-stream',
    etag,
    'cache-control': rel.startsWith('/vendor/') ? 'public, max-age=604800' : 'no-cache',
    'x-content-type-options': 'nosniff',
  };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }

  const wantsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (wantsGzip && COMPRESSIBLE.has(ext) && st.size > 1024) {
    let hit = gzCache.get(file);
    if (!hit || hit.mtimeMs !== st.mtimeMs) {
      hit = { mtimeMs: st.mtimeMs, buf: zlib.gzipSync(await fs.readFile(file), { level: 6 }) };
      gzCache.set(file, hit);
    }
    res.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': hit.buf.length, vary: 'accept-encoding' });
    return res.end(req.method === 'HEAD' ? undefined : hit.buf);
  }
  const buf = await fs.readFile(file);
  res.writeHead(200, { ...headers, 'content-length': buf.length });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

// ---------- api ----------

async function listProjects() {
  const dir = path.join(STORE, 'projects');
  const names = (await fs.readdir(dir)).filter(f => f.endsWith('.json'));
  const out = [];
  for (const f of names) {
    const slug = f.slice(0, -5);
    try {
      const p = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
      const st = await fs.stat(path.join(dir, f));
      out.push({ slug, name: p?.project?.name || slug, gateway: p?.project?.gateway, files: (p.files || []).map(x => x.name), savedAt: p.savedAt || st.mtime.toISOString() });
    } catch { /* skip unreadable */ }
  }
  return out.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"
  const [resource, id, sub] = parts;

  if (resource === 'health') {
    let head = null;
    try { head = await git('rev-parse', '--short', 'HEAD'); } catch {}
    return json(res, 200, { ok: true, app: 'ifc-sentinel', version: VERSION, host: HOST, port: PORT, hostname: os.hostname(), store: { head, branch: 'main' }, time: new Date().toISOString() });
  }

  if (resource === 'projects') {
    if (!id && req.method === 'GET') return json(res, 200, await listProjects());
    if (!id) return json(res, 405, { error: 'method not allowed' });
    if (!SLUG_RE.test(id)) return json(res, 400, { error: 'bad project id' });
    const file = path.join(STORE, 'projects', `${id}.json`);
    if (sub === 'history' && req.method === 'GET') {
      const log = await git('log', '--format=%h%x09%aI%x09%s', '-n', '30', '--', `projects/${id}.json`).catch(() => '');
      return json(res, 200, log ? log.split('\n').map(l => { const [hash, date, subject] = l.split('\t'); return { hash, date, subject }; }) : []);
    }
    if (req.method === 'GET') {
      const at = url.searchParams.get('rev');
      if (at) {
        if (!/^[0-9a-f]{4,40}$/.test(at)) return json(res, 400, { error: 'bad rev' });
        const text = await git('show', `${at}:projects/${id}.json`).catch(() => null);
        return text ? send(res, 200, text, { 'content-type': 'application/json; charset=utf-8' }) : json(res, 404, { error: 'not found' });
      }
      const text = await fs.readFile(file, 'utf8').catch(() => null);
      return text ? send(res, 200, text, { 'content-type': 'application/json; charset=utf-8' }) : json(res, 404, { error: 'not found' });
    }
    if (req.method === 'PUT') {
      const body = await readBody(req);
      if (body?.format !== 'ifc-sentinel-project') return json(res, 400, { error: 'not an ifc-sentinel-project' });
      body.savedAt = new Date().toISOString();
      await fs.writeFile(file, JSON.stringify(body, null, 2) + '\n');
      const hash = await commit([`projects/${id}.json`], `Save project ${id}${body?.project?.name ? ` (${body.project.name})` : ''}`);
      return json(res, 200, { ok: true, slug: id, commit: hash, savedAt: body.savedAt });
    }
    if (req.method === 'DELETE') {
      if (!existsSync(file)) return json(res, 404, { error: 'not found' });
      await git('rm', '-q', '--', `projects/${id}.json`);
      await git('commit', '-q', '-m', `Delete project ${id}`);
      return json(res, 200, { ok: true });
    }
    return json(res, 405, { error: 'method not allowed' });
  }

  if (resource === 'presets') {
    const file = path.join(STORE, 'presets', 'value-presets.json');
    if (req.method === 'GET') return send(res, 200, await fs.readFile(file, 'utf8'), { 'content-type': 'application/json; charset=utf-8' });
    if (req.method === 'PUT') {
      const body = await readBody(req);
      if (!body || typeof body !== 'object' || !body.presets) return json(res, 400, { error: 'expected { presets: {...} }' });
      await fs.writeFile(file, JSON.stringify(body, null, 2) + '\n');
      const hash = await commit(['presets/value-presets.json'], 'Update shared value presets');
      return json(res, 200, { ok: true, commit: hash });
    }
    return json(res, 405, { error: 'method not allowed' });
  }

  if (resource === 'share') {
    if (!id && req.method === 'POST') {
      const body = await readBody(req);
      const sid = crypto.randomBytes(6).toString('base64url');
      body.sharedAt = new Date().toISOString();
      await fs.writeFile(path.join(STORE, 'shares', `${sid}.json`), JSON.stringify(body) + '\n');
      const hash = await commit([`shares/${sid}.json`], `Share run ${sid}`);
      return json(res, 200, { ok: true, id: sid, commit: hash, url: `/?share=${sid}` });
    }
    if (id && req.method === 'GET') {
      if (!/^[A-Za-z0-9_-]{4,32}$/.test(id)) return json(res, 400, { error: 'bad id' });
      const text = await fs.readFile(path.join(STORE, 'shares', `${id}.json`), 'utf8').catch(() => null);
      return text ? send(res, 200, text, { 'content-type': 'application/json; charset=utf-8' }) : json(res, 404, { error: 'not found' });
    }
    return json(res, 405, { error: 'method not allowed' });
  }

  return json(res, 404, { error: 'unknown endpoint' });
}

// ---------- boot ----------

await initStore();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
    return await serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error(req.method, req.url, err);
    if (!res.headersSent) json(res, err.status || 500, { error: err.message || 'server error' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => console.log(`IFC Sentinel v${VERSION} on http://${HOST}:${PORT}  (store: ${STORE})`));
