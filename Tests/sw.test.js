const test = require('node:test');
const assert = require('node:assert/strict');
const { startOrigin, loadSw, sleep } = require('./sw_harness');
const G = 1024 * 1024;
const bytes = async (r) => Buffer.from(await r.response.arrayBuffer());

test('every Range shape returns the exact bytes + a correct Content-Range', async () => {
  const o = await startOrigin({ latency: 5, bps: 400 * 1024 * 1024 }); const sw = loadSw(); const size = o.st.size;
  const shapes = [`bytes=0-`, `bytes=0-0`, `bytes=0-1`, `bytes=100-199`, `bytes=${G - 5}-${G + 5}`, `bytes=${G}-${G * 3 - 1}`, `bytes=${G * 2 + 17}-`, `bytes=${size - 100}-`, `bytes=${size - 1}-${size - 1}`, `bytes=${size - 10}-${size + 5000}`, `bytes=5-${G * 5}`];
  for (const rg of shapes) {
    const r = await sw.request(o.url, rg); assert.ok(r.handled, rg); assert.equal(r.response.status, 206, rg);
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.response.headers.get('Content-Range')); assert.ok(m, rg + ' ' + r.response.headers.get('Content-Range'));
    const [, s, e, t] = m.map(Number); assert.equal(t, size, rg);
    const want = /^bytes=(\d+)-(\d*)$/.exec(rg); const ws = +want[1]; assert.equal(s, ws, rg);
    if (want[2]) assert.ok(e <= Math.min(+want[2], size - 1), rg);
    const body = await bytes(r); assert.equal(body.length, e - s + 1, rg + ' length'); assert.ok(body.equals(o.st.data.subarray(s, e + 1)), rg + ' content');
    assert.equal(r.response.headers.get('Content-Length'), String(body.length));
    await r.settle();
  }
  await o.close();
});

test('open-ended Range is no longer bypassed: browser walks the file with bytes=N- and gets every byte once', async () => {
  const o = await startOrigin({ latency: 5, bps: 400 * 1024 * 1024 }); const sw = loadSw(); let pos = 0; const out = [];
  while (pos < o.st.size) {
    const r = await sw.request(o.url, `bytes=${pos}-`); assert.equal(r.response.status, 206);
    const [, s, e] = /^bytes (\d+)-(\d+)/.exec(r.response.headers.get('Content-Range')).map(Number); assert.equal(s, pos);
    out.push(await bytes(r)); pos = e + 1; await r.settle();
  }
  assert.ok(Buffer.concat(out).equals(o.st.data), 'reassembled file must match');
  await o.close();
});

test('range beyond EOF -> 416 with Content-Range */size', async () => {
  const o = await startOrigin({ latency: 2, bps: 400 * 1024 * 1024 }); const sw = loadSw();
  const r = await sw.request(o.url, `bytes=${o.st.size + 10}-`); assert.equal(r.response.status, 416);
  assert.equal(r.response.headers.get('Content-Range'), `bytes */${o.st.size}`);
  await r.settle(); await o.close();
});

test('SPEED: sequential playback download is much faster than one single stream', async () => {
  const o = await startOrigin({ size: 14 * 1024 * 1024, latency: 40, bps: 5 * 1024 * 1024 }); const sw = loadSw();
  const t0 = Date.now(); const base = await fetch(o.url, { headers: { Range: 'bytes=0-' } }); const baseBuf = Buffer.from(await base.arrayBuffer()); const tBase = Date.now() - t0;
  o.st.hits.length = 0;
  const t1 = Date.now(); let pos = 0; const parts = [];
  while (pos < o.st.size) { const r = await sw.request(o.url, `bytes=${pos}-`); const [, , e] = /^bytes (\d+)-(\d+)/.exec(r.response.headers.get('Content-Range')).map(Number); parts.push(await bytes(r)); pos = e + 1; }
  const tSw = Date.now() - t1;
  console.log(`      single stream ${tBase}ms  vs  accelerated ${tSw}ms  (${(tBase / tSw).toFixed(1)}x)`);
  assert.ok(Buffer.concat(parts).equals(baseBuf), 'identical bytes');
  assert.ok(tSw < tBase * 0.6, `accelerated ${tSw}ms should beat single stream ${tBase}ms by a wide margin`);
  await o.close();
});

test('read-ahead: after the first request, the next chunks are fetched in the background and then served from cache', async () => {
  const o = await startOrigin({ latency: 15, bps: 100 * 1024 * 1024 }); const sw = loadSw();
  const r0 = await sw.request(o.url, 'bytes=0-'); await bytes(r0); await sleep(600);
  const ahead = sw.get('AHEAD'); assert.ok(sw.caches._stores.get('vs-video-cache-v2').size >= ahead, 'AHEAD chunks cached: ' + sw.caches._stores.get('vs-video-cache-v2').size);
  o.st.hits.length = 0;
  const r1 = await sw.request(o.url, `bytes=${2 * G}-${3 * G - 1}`); const b1 = await bytes(r1);
  assert.ok(b1.equals(o.st.data.subarray(2 * G, 3 * G)));
  assert.equal(o.st.hits.length, 0, 'next range must come from cache, no origin hit: ' + o.st.hits);
  await o.close();
});

test('read-ahead never runs more than CONC parallel connections (plus the demand one)', async () => {
  const o = await startOrigin({ latency: 40, bps: 50 * 1024 * 1024 }); const sw = loadSw();
  const r = await sw.request(o.url, 'bytes=0-'); await bytes(r); await sleep(700);
  assert.ok(o.st.maxActive <= sw.get('CONC') + 2, 'maxActive=' + o.st.maxActive);
  assert.ok(o.st.maxActive >= 2, 'should actually parallelise');
  await o.close();
});

test('dedupe: browser + read-ahead asking for the same chunk share ONE origin call', async () => {
  const o = await startOrigin({ latency: 60, bps: 100 * 1024 * 1024 }); const sw = loadSw();
  const [a, b] = await Promise.all([sw.request(o.url, `bytes=${G}-${G + 99}`), sw.request(o.url, `bytes=${G + 50}-${G + 149}`)]);
  await bytes(a); await bytes(b);
  const gridFetchesOfChunk1 = o.st.hits.filter((h) => h === `${G}-${2 * G - 1}`).length;   // grid chunk ek hi baar (direct chhote ranges alag)
  assert.equal(gridFetchesOfChunk1, 1, o.st.hits.join(' '));
  await o.close();
});

test('seek: plan resets (no wasted prefetch of the old region) and new region is served', async () => {
  const o = await startOrigin({ latency: 20, bps: 50 * 1024 * 1024 }); const sw = loadSw();
  await bytes(await sw.request(o.url, 'bytes=0-')); await sleep(30);
  o.st.hits.length = 0;
  const far = 5 * G + 123; const r = await sw.request(o.url, `bytes=${far}-`); const b = await bytes(r);
  assert.ok(b.equals(o.st.data.subarray(far, far + b.length))); await sleep(500);
  const starts = o.st.hits.map((h) => parseInt(h)).filter((n) => n < 4 * G);
  assert.ok(starts.length <= 1, 'old-region chunks must not keep being fetched after a seek: ' + o.st.hits.join(' '));
  await o.close();
});

test('vs-warm message prefetches the first chunks AND the tail (MP4 moov at end)', async () => {
  const o = await startOrigin({ latency: 10, bps: 100 * 1024 * 1024 }); const sw = loadSw();
  await sw.message({ type: 'vs-warm', url: o.url, total: o.st.size, head: 2, tail: 1 }); await sleep(300);
  const lastStart = Math.floor((o.st.size - 1) / G) * G;
  assert.ok(o.st.hits.includes(`0-${G - 1}`) && o.st.hits.includes(`${G}-${2 * G - 1}`), 'head chunks: ' + o.st.hits);
  assert.ok(o.st.hits.some((h) => h.startsWith(`${lastStart}-`)), 'tail chunk: ' + o.st.hits);
  o.st.hits.length = 0; const r = await sw.request(o.url, `bytes=${o.st.size - 1000}-`); const b = await bytes(r);
  assert.ok(b.equals(o.st.data.subarray(o.st.size - 1000))); assert.equal(o.st.hits.length, 0, 'tail served from warm cache');
  await o.close();
});

test('vs-turbo message tunes read-ahead and is clamped to sane limits', async () => {
  const sw = loadSw();
  await sw.message({ type: 'vs-turbo', ahead: 12, conc: 4 }); assert.equal(sw.get('AHEAD'), 12); assert.equal(sw.get('CONC'), 4);
  await sw.message({ type: 'vs-turbo', ahead: 9999, conc: -5 }); assert.equal(sw.get('AHEAD'), 48); assert.equal(sw.get('CONC'), 1);
  await sw.message({ type: 'vs-turbo', ahead: 'abc' }); assert.ok(sw.get('AHEAD') >= 1);
  await sw.message({ type: 'vs-warm', url: 'https://evil.example/not-a-stream', total: 5 });   // non-stream url ignored
});

test('safety: non-stream URLs and non-GET are untouched', async () => {
  const sw = loadSw();
  assert.equal((await sw.request('https://example.test/app.js', 'bytes=0-10')).handled, false);
  assert.equal((await sw.request('https://example.test/stream/x', 'bytes=0-10', 'HEAD')).handled, false);
});

test('safety: origin error / network failure falls back to a plain fetch (never breaks playback)', async () => {
  const o = await startOrigin({ latency: 3, bps: 400 * 1024 * 1024 }); const sw = loadSw();
  o.st.failOn = (start, req) => !!req.headers.range && start % G === 0 && start >= G;      // chunk-aligned range requests fail
  const r = await sw.request(o.url, `bytes=${G + 10}-${G + 20}`); assert.ok(r.handled);
  assert.ok(r.response.status === 500 || r.response.status === 206, 'plain fetch result propagated, status ' + r.response.status);
  await o.close();
  // origin poora band: plain fetch bhi fail -> browser ko wahi network error milta hai (SW use chhupata/atkata nahi)
  const sw2 = loadSw(); await assert.rejects(() => sw2.request('http://127.0.0.1:9/stream/x', 'bytes=0-9'));
});

test('TTL: chunks older than 2h are refetched, and the cache is capped', async () => {
  const o = await startOrigin({ latency: 3, bps: 400 * 1024 * 1024 }); const sw = loadSw();
  await bytes(await sw.request(o.url, 'bytes=0-99')); await sleep(250); o.st.hits.length = 0;
  await bytes(await sw.request(o.url, 'bytes=0-99')); assert.equal(o.st.hits.filter((h) => h.startsWith('0-')).length, 0, 'fresh -> cache hit');
  const realNow = Date.now; Date.now = () => realNow() + 3 * 3600 * 1000;
  try { o.st.hits.length = 0; await bytes(await sw.request(o.url, 'bytes=0-99')); assert.ok(o.st.hits.some((h) => h.startsWith('0-')), 'stale -> refetched'); } finally { Date.now = realNow; }
  await o.close();
});

test('old v1 cache is deleted on activate', async () => {
  const sw = loadSw(); await sw.caches.open('vs-video-cache-v1'); assert.ok(sw.caches._stores.has('vs-video-cache-v1'));
  const ev = { _p: null, waitUntil(p) { this._p = p; } }; sw.listeners.activate.forEach((fn) => fn(ev)); await ev._p;
  assert.equal(sw.caches._stores.has('vs-video-cache-v1'), false);
});

test('FAST-START: when the chunk is not cached the first bytes are STREAMED straight from origin (small piece, no waiting for the 1MB chunk)', async () => {
  const o = await startOrigin({ latency: 20, bps: 400 * 1024 }); const sw = loadSw();       // slow origin: 1MB takes ~2.6s - par response STREAM hota hai
  const t0 = Date.now(); const r = await sw.request(o.url, 'bytes=0-'); const b = await bytes(r); const ms = Date.now() - t0;
  assert.equal(r.response.status, 206); assert.equal(b.length, G, 'only the fast piece (1MB) is returned for an open-ended request');
  assert.ok(b.equals(o.st.data.subarray(0, G)));
  assert.ok(ms < 4500, `answer took ${ms}ms`);
  // asli check: pehle bytes jaldi aate hain (streaming) - bina poore chunk ka intezaar kiye
  const t1 = Date.now(); const r2 = await sw.request(o.url, `bytes=${6 * G}-`); const reader = r2.response.body.getReader(); const first = await reader.read(); const ttfb = Date.now() - t1; reader.cancel();
  assert.ok(first.value && first.value.length > 0 && ttfb < 1200, `first byte of a not-ready region must stream within ~1.2s, got ${ttfb}ms`);
  assert.equal(r.response.headers.get('Content-Range'), `bytes 0-${G - 1}/${o.st.size}`);
  await o.close();
});

test('FAST-START then CACHE: once the chunk has landed, the same region is served from cache with NO origin hit and bigger responses', async () => {
  const o = await startOrigin({ latency: 10, bps: 100 * 1024 * 1024 }); const sw = loadSw();
  await bytes(await sw.request(o.url, 'bytes=0-')); await sleep(500); o.st.hits.length = 0;
  const r = await sw.request(o.url, `bytes=${G / 2}-`); const b = await bytes(r);
  assert.ok(b.length > G / 2, 'cache-hit answers are bigger than the fast piece remainder: ' + b.length);
  assert.ok(b.equals(o.st.data.subarray(G / 2, G / 2 + b.length)));
  assert.ok(!o.st.hits.includes(`0-${G - 1}`), 'chunk 0 must not be fetched again: ' + o.st.hits);
  await o.close();
});

test('FAST-START never returns a shorter-than-asked answer for a BOUNDED range (<=1MB are exact)', async () => {
  const o = await startOrigin({ latency: 5, bps: 400 * 1024 * 1024 }); const sw = loadSw();
  for (const [s0, e0] of [[0, 4999], [G - 10, G + 10], [3 * G + 5, 3 * G + 600000]]) {
    const r = await sw.request(o.url, `bytes=${s0}-${e0}`); const b = await bytes(r);
    assert.equal(b.length, e0 - s0 + 1, `${s0}-${e0}`); assert.ok(b.equals(o.st.data.subarray(s0, e0 + 1)));
  }
  await o.close();
});
