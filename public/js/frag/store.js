// Fragments bundles: the .frag geometry plus IFC Sentinel's own property index and
// per-element summary, so a converted model reopens without the IFC parser.
//
// File format (.ifcsfrag):  "IFCSFRG1" | uint32 LE metadata length | gzip(JSON metadata) | .frag bytes
//
// Cache: IndexedDB (OPFS needs a secure context; the private edition is plain HTTP on the
// tailnet). Least-recently-used entries are evicted above the size cap.

export const MAGIC = 'IFCSFRG1';
export const BUNDLE_VERSION = 1;
// Bump when the worker's index or the summary changes shape, so stale cache entries rebuild.
export const INDEX_VERSION = 2; // 2: .frag converted with double-sided materials

const enc = new TextEncoder();
const dec = new TextDecoder();

async function gzip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function gunzip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function encodeBundle(meta, frag) {
  const json = await gzip(enc.encode(JSON.stringify({ format: 'ifc-sentinel-frag', bundleVersion: BUNDLE_VERSION, indexVersion: INDEX_VERSION, ...meta })));
  const head = new Uint8Array(12);
  head.set(enc.encode(MAGIC), 0);
  new DataView(head.buffer).setUint32(8, json.length, true);
  return new Blob([head, json, frag], { type: 'application/octet-stream' });
}

export async function decodeBundle(buffer) {
  const u8 = new Uint8Array(buffer);
  if (u8.length < 12 || dec.decode(u8.subarray(0, 8)) !== MAGIC) throw new Error('not an IFC Sentinel Fragments bundle (.ifcsfrag)');
  const len = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(8, true);
  if (12 + len > u8.length) throw new Error('bundle is truncated');
  const meta = JSON.parse(dec.decode(await gunzip(u8.subarray(12, 12 + len))));
  if (meta.format !== 'ifc-sentinel-frag') throw new Error('unknown bundle format');
  if (meta.bundleVersion > BUNDLE_VERSION) throw new Error(`bundle written by a newer IFC Sentinel (v${meta.bundleVersion})`);
  return { meta, frag: u8.slice(12 + len) };
}

// Cache key: what identifies "the same file" cheaply — name, size, mtime and a hash of
// its first and last 64 KB — plus the index version.
export async function cacheKeyFor(file) {
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 65536)).arrayBuffer());
  let h = 0x811c9dc5;
  for (const part of [head, tail]) for (let i = 0; i < part.length; i++) { h ^= part[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  return `${file.name}|${file.size}|${file.lastModified}|${h.toString(16)}|i${INDEX_VERSION}`;
}

// ---------- IndexedDB ----------

const DB = 'ifc-sentinel-frag';
const STORE = 'bundles';
let dbp = null;

function db() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('IndexedDB unavailable'));
  dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let out;
    Promise.resolve(fn(store, (v) => { out = v; })).catch(reject);
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('transaction aborted'));
  }));
}


export async function cacheGet(key) {
  try {
    const rec = await tx('readonly', (s, set) => { const r = s.get(key); r.onsuccess = () => set(r.result || null); });
    if (!rec || rec.meta?.indexVersion !== INDEX_VERSION) return null;
    // touch for LRU — a separate transaction, nothing awaited inside one
    tx('readwrite', (s) => { s.put({ ...rec, lastUsed: Date.now() }); }).catch(() => {});
    return { meta: rec.meta, frag: new Uint8Array(await rec.frag.arrayBuffer()) };
  } catch { return null; }
}

export async function cachePut(key, meta, frag, capMB = 2048) {
  const stamped = { ...meta, indexVersion: INDEX_VERSION, bundleVersion: BUNDLE_VERSION };
  const bytes = frag.byteLength + JSON.stringify(stamped).length;
  await tx('readwrite', (s) => { s.put({ key, name: meta.source?.name, bytes, savedAt: Date.now(), lastUsed: Date.now(), meta: stamped, frag: new Blob([frag]) }); });
  await evict(capMB * 1048576);
}

export async function cacheList() {
  try {
    return await tx('readonly', (s, set) => {
      const r = s.getAll();
      r.onsuccess = () => set(r.result.map(({ key, name, bytes, savedAt, lastUsed, meta }) => ({ key, name, bytes, savedAt, lastUsed, elements: meta?.raw?.elements?.length, schema: meta?.raw?.schema })).sort((a, b) => b.lastUsed - a.lastUsed));
    });
  } catch { return []; }
}

export async function cacheDelete(key) { await tx('readwrite', (s) => { s.delete(key); }); }
export async function cacheClear() { await tx('readwrite', (s) => { s.clear(); }); }

async function evict(capBytes) {
  const list = await cacheList();
  let total = list.reduce((a, r) => a + r.bytes, 0);
  for (const r of list.slice().reverse()) {
    if (total <= capBytes) break;
    await cacheDelete(r.key);
    total -= r.bytes;
  }
}
