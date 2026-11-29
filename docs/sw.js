/*
sw.js v2 - "Turbo" video accelerator (pehle sirf cache tha).

PROBLEM (asli wajah "video atak-atak ke chalti hai"):
  <video> aksar `Range: bytes=N-` (open-ended) maangta hai. Purana SW ise bina chhue network ko de deta tha, yaani
  poori video EK HI HTTP stream mein aati thi. Ek TCP stream ki speed (server <-> phone ke beech latency/loss)
  video ke bitrate se kam ho to buffer khaali -> atakna. Cache bhi sirf bounded ranges par kaam karta tha.

AB (download-accelerator ki tarah):
  1. Har /stream/ Range request (open-ended bhi) ko 1MB GRID chunks mein tod kar, ZAROORAT ke chunks PARALLEL maangte hain.
  2. Playhead ke AAGE ke chunks (AHEAD, default 8 = 8MB) background mein CONC (default 3) parallel connections se
     pehle se utha kar cache mein rakhte hain - jab browser agla range maangta hai wo turant cache se milta hai.
  2b. FAST-START: jo chunk abhi cache mein nahi, uske liye browser ko seedha range (1MB, streaming) turant
     milta hai (pehla frame jaldi, grid-chunk ka intezaar nahi); chunk peeche parallel bhar jaate hain.
  3. Ek hi chunk ke do request (browser + read-ahead) ek hi network call mein merge (in-flight dedupe).
  4. Player se message: {type:'vs-turbo', ahead, conc} (stall par badhao) aur {type:'vs-warm', url, total, head, tail}
     (play dabate hi shuru ke chunks + MP4 ka aakhiri hissa (moov atom) pehle se).
  5. 2 ghante TTL + max size (MAX_CACHED_CHUNKS) - purane chunks khud hat jaate hain.

SAFETY (pehle jaisi): sirf `/stream/` GET; kisi bhi galti par seedha plain fetch(request). Video kabhi is SW ki wajah se nahi tootni chahiye.
*/

const SW_CACHE_NAME = 'vs-video-cache-v2';
const SW_OLD_CACHES = ['vs-video-cache-v1'];
const SW_GRID_BYTES = 1024 * 1024;            // 1MB grid (= Telegram ka chunk size - server par koi extra fetch nahi)
const SW_TTL_MS = 2 * 60 * 60 * 1000;         // 2 ghante
const SW_MAX_LOOKUP_CHUNKS = 64;              // ek request mein itne se zyada chunks ho to seedha network
const SW_OPEN_END_CHUNKS = 4;                 // chunks CACHE mein ready ho to `bytes=N-` ko itne chunks (4MB) ka jawab
const SW_FAST_BYTES = 1024 * 1024;            // chunk ready NAHI ho to pehle itna seedha (STREAMING - bytes aate hi player ko) do: pehla frame baseline jitna jaldi
const SW_DIRECT_MAX = 1024 * 1024;            // bounded range itni ya chhoti ho to bhi seedha (chunk ka intezaar nahi)
const SW_MAX_CACHED_CHUNKS = 320;             // ~320MB se zyada nahi (phone storage)
let AHEAD = 8;                                // playhead ke aage kitne chunks (8MB) pehle se
let CONC = 3;                                 // read-ahead ke parallel connections

const inflight = new Map();                   // chunkKey -> Promise (dedupe)
// IN-MEMORY INDEX (chunkKey -> cachedAt): "chunk ready hai?" ka jawab bina Cache Storage padhe, turant.
// Pehle har check cache.match() tha - thande Cache Storage mein ye serialize hokar ~100ms+ lagata tha aur
// pehle frame ko dheema karta tha. Index cache mein bhi save hota hai (SW restart ke baad ek baar load).
let _idx = null, _idxPromise = null, _idxSaveT = null;
const SW_IDX_KEY = '/__vs_sw_index__';
const meta = new Map();                       // baseUrl -> {total, type}
const plans = new Map();                      // baseUrl -> {queue, next, lastReq, running}
let _lastTrim = 0;

_loadIndex();                                   // SW shuru hote hi index load (pehle request se pehle taiyar)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  try { for (const n of SW_OLD_CACHES) await caches.delete(n); } catch (e) {}
  await self.clients.claim();
})()));

function _isStreamUrl(url) {
  try { return new URL(url).pathname.includes('/stream/'); } catch (e) { return false; }
}
function _parseRange(header) {
  if (!header) return null;
  const m = /^bytes=(\d+)-(\d*)$/.exec(String(header).trim());
  if (!m) return null;
  return { start: parseInt(m[1], 10), end: m[2] ? parseInt(m[2], 10) : null };
}
function _chunkKey(baseUrl, idx) {
  return baseUrl + (baseUrl.indexOf('?') === -1 ? '?' : '&') + '__swchunk=' + idx;
}
function _clamp(n, lo, hi) { n = Number(n); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : lo; }
function _parseTotal(contentRange) {
  const m = /\/(\d+)\s*$/.exec(contentRange || '');
  return m ? parseInt(m[1], 10) : null;
}
function _maxIdx(baseUrl) {
  const m = meta.get(baseUrl);
  return m && m.total ? Math.floor((m.total - 1) / SW_GRID_BYTES) : Infinity;
}

function _loadIndex() {
  if (!_idxPromise) {
    _idxPromise = (async () => {
      const m = new Map();
      try {
        const cache = await caches.open(SW_CACHE_NAME);
        const r = await cache.match(SW_IDX_KEY);
        if (r) { const obj = await r.json(); for (const k of Object.keys(obj)) m.set(k, obj[k]); }
      } catch (e) {}
      _idx = m;
      return m;
    })();
  }
  return _idxPromise;
}
function _saveIndexSoon(wu) {
  if (_idxSaveT) return;
  _idxSaveT = setTimeout(() => {
    _idxSaveT = null;
    const obj = {};
    for (const [k, v] of _idx) obj[k] = v;
    const job = caches.open(SW_CACHE_NAME).then((c) => c.put(SW_IDX_KEY, new Response(JSON.stringify(obj)))).catch(() => {});
    if (wu) wu(job);
  }, 1500);
}
function _fresh(at) { return !!at && Date.now() - at <= SW_TTL_MS; }

/** chunk cache mein FRESH maujood hai? (memory index se - Cache Storage nahi padhte) */
async function _isCached(baseUrl, idx) {
  if (!_idx) return false;                             // index abhi load ho raha hai - intezaar nahi, seedha fast-start path (pehla frame jaldi)
  return _fresh(_idx.get(_chunkKey(baseUrl, idx)));
}

// ───────────────────────── ek grid-chunk: cache -> nahi to network (dedupe ke saath) ─────────────────────────
/** returns {buf, total, type} | {eof:true, total} | {cached:true,...} (sirf warmOnly mein, cache-hit par) */
async function getChunk(baseUrl, idx, wu, warmOnly) {
  const key = _chunkKey(baseUrl, idx);
  await _loadIndex();
  const at = _idx.get(key);
  if (_fresh(at)) {                                    // index kehta hai cache mein hai
    if (warmOnly) {
      const m = meta.get(baseUrl);
      return { cached: true, total: m && m.total, type: m && m.type };
    }
    const cache = await caches.open(SW_CACHE_NAME);
    const cached = await cache.match(key);
    if (cached) {
      const total = parseInt(cached.headers.get('X-SW-Total-Size') || '', 10) || null;
      const type = cached.headers.get('X-SW-Content-Type') || 'application/octet-stream';
      if (total) meta.set(baseUrl, { total, type });
      return { buf: await cached.arrayBuffer(), total, type };
    }
    _idx.delete(key);                                  // browser ne storage khaali kar diya - network se wapas
  } else if (at) {
    _idx.delete(key);                                  // purana (2h+)
    caches.open(SW_CACHE_NAME).then((c) => c.delete(key)).catch(() => {});
  }
  let p = inflight.get(key);                           // ek hi chunk ka network call EK hi baar (browser + read-ahead merge)
  if (!p) {
    p = _fetchChunk(baseUrl, idx, key, wu);
    inflight.set(key, p);
    const clear = () => inflight.delete(key);
    p.then(clear, clear);
  }
  return p;
}

async function _fetchChunk(baseUrl, idx, key, wu) {
  const start = idx * SW_GRID_BYTES;
  const resp = await fetch(new Request(baseUrl, {
    headers: { Range: `bytes=${start}-${start + SW_GRID_BYTES - 1}` }, mode: 'cors', credentials: 'omit',
  }));
  if (resp.status === 416) {                           // file isse chhoti hai
    const total = _parseTotal(resp.headers.get('Content-Range'));
    if (total) meta.set(baseUrl, { total, type: (meta.get(baseUrl) || {}).type });
    return { eof: true, total };
  }
  if (resp.status !== 206) throw new Error('unexpected status ' + resp.status);   // server ne Range nahi maana - caller plain fetch par girega
  const type = resp.headers.get('Content-Type') || 'application/octet-stream';
  const total = _parseTotal(resp.headers.get('Content-Range'));
  const buf = await resp.arrayBuffer();
  if (total) meta.set(baseUrl, { total, type });
  const put = caches.open(SW_CACHE_NAME).then((cache) => cache.put(key, new Response(buf, {
    headers: { 'X-SW-Cached-At': String(Date.now()), 'X-SW-Content-Type': type, 'X-SW-Total-Size': total ? String(total) : '' },
  }))).then(() => { _idx.set(key, Date.now()); _saveIndexSoon(wu); }).catch(() => {});
  if (wu) wu(put);
  await put;                                           // index tabhi jab storage mein put ho chuka (warna match fail hota)
  _trimSoon(wu);
  return { buf, total, type };
}

// ───────────────────────── cache size/TTL safai (throttled) ─────────────────────────
function _trimSoon(wu) {
  const now = Date.now();
  if (now - _lastTrim < 15000) return;
  _lastTrim = now;
  const job = (async () => {
    await _loadIndex();
    const cache = await caches.open(SW_CACHE_NAME);
    const rows = [..._idx.entries()].map(([k, at]) => ({ k, at }));
    for (const r of rows) if (!_fresh(r.at)) { _idx.delete(r.k); await cache.delete(r.k).catch(() => {}); }
    const live = rows.filter((r) => _fresh(r.at)).sort((a, b) => a.at - b.at);
    for (const r of live.slice(0, Math.max(0, live.length - SW_MAX_CACHED_CHUNKS))) { _idx.delete(r.k); await cache.delete(r.k).catch(() => {}); }
    _saveIndexSoon(wu);
  })().catch(() => {});
  if (wu) wu(job);
}

// ───────────────────────── read-ahead engine ─────────────────────────
function _plan(baseUrl) {
  let p = plans.get(baseUrl);
  if (!p) { p = { queue: [], next: 0, lastReq: -99, running: 0 }; plans.set(baseUrl, p); }
  return p;
}
function _pump(baseUrl, wu) {
  const plan = _plan(baseUrl);
  while (plan.running < CONC && plan.queue.length) {
    const idx = plan.queue.shift();
    if (idx > _maxIdx(baseUrl)) continue;
    plan.running++;
    const job = getChunk(baseUrl, idx, wu, true).catch(() => {}).then(() => { plan.running--; _pump(baseUrl, wu); });
    if (wu) wu(job);
  }
}
/** idx = abhi ka demand chunk. [idx (agar include) .. idx+AHEAD] queue karo (seek ho to purana queue hata do). */
function _scheduleAhead(baseUrl, idx, wu, includeSelf) {
  const plan = _plan(baseUrl);
  const forward = idx >= plan.lastReq - 1 && idx <= plan.lastReq + 3 * AHEAD;
  if (!forward) { plan.queue = []; plan.next = idx + (includeSelf ? 0 : 1); }
  plan.lastReq = idx;
  const limit = Math.min(idx + AHEAD, _maxIdx(baseUrl));
  const from = includeSelf ? idx : idx + 1;
  for (let i = Math.max(plan.next, from); i <= limit; i++) plan.queue.push(i);
  // jo chunk abhi (seedha-path ke baad) zaroori hai wo queue mein aage rakho
  if (includeSelf && !plan.queue.includes(idx) && !inflight.has(_chunkKey(baseUrl, idx))) plan.queue.unshift(idx);
  plan.next = Math.max(plan.next, limit + 1);
  _pump(baseUrl, wu);
}

/** Seedha chhota Range (streaming): chunk ka intezaar nahi, network ka response seedha browser ko. */
async function _direct(req, baseUrl, start, end) {
  const resp = await fetch(new Request(baseUrl, { headers: { Range: `bytes=${start}-${end}` }, mode: 'cors', credentials: 'omit' }));
  if (resp.status === 206) {
    const total = _parseTotal(resp.headers.get('Content-Range'));
    if (total) meta.set(baseUrl, { total, type: resp.headers.get('Content-Type') || (meta.get(baseUrl) || {}).type });
  }
  return resp;                                          // 206/416/... jo bhi - browser ko wahi (streaming, koi buffering nahi)
}

// ───────────────────────── demand request ─────────────────────────
function _resp416(total) {
  return new Response(null, { status: 416, statusText: 'Range Not Satisfiable', headers: { 'Content-Range': `bytes */${total || '*'}`, 'Accept-Ranges': 'bytes' } });
}

async function _handleStreamRequest(event) {
  const req = event.request;
  const wu = (p) => event.waitUntil(p);
  try {
    const range = _parseRange(req.headers.get('Range'));
    if (!range) return fetch(req);                       // Range hi nahi - normal

    const baseUrl = req.url.split('#')[0];
    const known = meta.get(baseUrl);
    const firstChunk = Math.floor(range.start / SW_GRID_BYTES);
    let end = range.end;
    if (end == null) end = (firstChunk + SW_OPEN_END_CHUNKS) * SW_GRID_BYTES - 1;   // open-ended: agle 4MB do, browser baaki baad mein maangega
    if (known && known.total) end = Math.min(end, known.total - 1);
    if (known && known.total && range.start >= known.total) return _resp416(known.total);
    let lastChunk = Math.floor(end / SW_GRID_BYTES);
    if (lastChunk - firstChunk + 1 > SW_MAX_LOOKUP_CHUNKS) return fetch(req);

    // FAST-START: zaroori chunks abhi cache mein nahi -> browser ko seedha (streaming) Range turant (pehla frame jaldi),
    // aur chunks (+ AHEAD) peeche parallel bhar do. Ready hon to neeche cache se bade jawab.
    const needIdx = [];
    for (let i = firstChunk; i <= lastChunk; i++) needIdx.push(i);
    const ready = await Promise.all(needIdx.map((i) => _isCached(baseUrl, i)));
    if (ready.some((r) => !r)) {
      const asked = range.end == null ? SW_FAST_BYTES : range.end - range.start + 1;
      if (range.end == null || asked <= SW_DIRECT_MAX) {
        let dEnd = range.end == null ? range.start + SW_FAST_BYTES - 1 : range.end;
        if (known && known.total) dEnd = Math.min(dEnd, known.total - 1);
        const direct = _direct(req, baseUrl, range.start, dEnd);   // PEHLE browser ka request network ko do (fetch() yahin shuru ho jaata hai) ...
        _scheduleAhead(baseUrl, firstChunk, wu, true);              // ... phir read-ahead chunks - taaki wo pehle frame ke aage queue na lagayein
        return direct;
      }
    }

    // saare zaroori chunks PARALLEL (cache-hit turant, miss network se)
    const idxs = [];
    for (let i = firstChunk; i <= lastChunk; i++) idxs.push(i);
    const parts = await Promise.all(idxs.map((i) => getChunk(baseUrl, i, wu, false)));

    // assemble (pehle eof/chhote chunk par ruk jao)
    const bufs = [];
    let total = null, type = null, reachedEof = false;
    for (const part of parts) {
      if (part.total) total = part.total;
      if (part.type) type = part.type;
      if (part.eof) { reachedEof = true; break; }
      bufs.push(part.buf);
      if (part.buf.byteLength < SW_GRID_BYTES) { reachedEof = true; break; }
    }
    let size = 0;
    for (const b of bufs) size += b.byteLength;
    const full = new Uint8Array(size);
    let off = 0;
    for (const b of bufs) { full.set(new Uint8Array(b), off); off += b.byteLength; }
    const localStart = range.start - firstChunk * SW_GRID_BYTES;
    const want = end - range.start + 1;
    const take = Math.min(want, full.length - localStart);
    if (take <= 0) return _resp416(total);
    const slice = full.slice(localStart, localStart + take);

    _scheduleAhead(baseUrl, Math.floor((range.start + take - 1) / SW_GRID_BYTES), wu, false);   // aage ka kaam background mein

    return new Response(slice, {
      status: 206, statusText: 'Partial Content',
      headers: {
        'Content-Type': type || (known && known.type) || 'application/octet-stream',
        'Content-Range': `bytes ${range.start}-${range.start + take - 1}/${total || '*'}`,
        'Content-Length': String(take),
        'Accept-Ranges': 'bytes',
      },
    });
  } catch (err) {
    return fetch(req);                                   // kuch bhi anumaanit - seedha plain network
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !_isStreamUrl(req.url)) return;     // baaki sab untouched
  event.respondWith(_handleStreamRequest(event));
});

// ───────────────────────── player se messages ─────────────────────────
self.addEventListener('message', (event) => {
  const d = event.data || {};
  if (d.type === 'vs-turbo') {
    if (d.ahead != null) AHEAD = _clamp(d.ahead, 1, 48);
    if (d.conc != null) CONC = _clamp(d.conc, 1, 6);
  } else if (d.type === 'vs-warm' && typeof d.url === 'string' && _isStreamUrl(d.url)) {
    const baseUrl = d.url.split('#')[0];
    if (d.total > 0) meta.set(baseUrl, { total: d.total, type: (meta.get(baseUrl) || {}).type });
    const plan = _plan(baseUrl);
    const q = [];
    for (let i = 0; i < _clamp(d.head == null ? 2 : d.head, 0, 8); i++) q.push(i);
    if (d.total > 0 && d.tail !== 0) { const last = Math.floor((d.total - 1) / SW_GRID_BYTES); if (!q.includes(last)) q.push(last); }   // MP4 moov (aakhir mein) pehle se
    plan.queue = q.concat(plan.queue);
    plan.next = Math.max(plan.next, q.length ? Math.max(...q.filter((i) => i < 8)) + 1 : plan.next);
    _pump(baseUrl, (p) => event.waitUntil(p));
  }
});
