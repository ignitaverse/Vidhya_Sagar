// Service-worker test harness: fake Cache API + Range-capable origin server with latency / per-connection speed limit.
const http = require('http'), vm = require('vm'), fs = require('fs'), path = require('path');

function makeCaches() {
  const stores = new Map();
  const keyOf = (k) => (typeof k === 'string' ? k : k.url);
  const mk = (name) => {
    const m = stores.get(name) || new Map(); stores.set(name, m);
    return {
      async match(k) { const e = m.get(keyOf(k)); return e ? new Response(e.buf.slice(0), { status: e.status, headers: e.headers }) : undefined; },
      async put(k, resp) { m.set(keyOf(k), { buf: await resp.arrayBuffer(), status: resp.status, headers: [...resp.headers.entries()] }); },
      async delete(k) { return m.delete(keyOf(k)); },
      async keys() { return [...m.keys()].map((u) => new Request(u)); },
      _size: () => m.size,
    };
  };
  return { open: async (n) => mk(n), delete: async (n) => stores.delete(n), _stores: stores };
}

async function startOrigin(opts = {}) {
  const o = Object.assign({ size: 12 * 1024 * 1024 + 4321, latency: 30, bps: 6 * 1024 * 1024 }, opts);
  const data = Buffer.alloc(o.size); for (let i = 0; i + 4 <= o.size; i += 4) data.writeUInt32LE((i * 2654435761) >>> 0, i); for (let i = o.size - (o.size % 4); i < o.size; i++) data[i] = i & 255;
  const st = { hits: [], active: 0, maxActive: 0, failOn: null, data, size: o.size };
  const server = http.createServer((req, res) => {
    st.active++; st.maxActive = Math.max(st.maxActive, st.active);
    const done = () => { st.active--; };
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    st.hits.push(range ? `${range[1]}-${range[2]}` : 'full');
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length', 'Accept-Ranges': 'bytes', 'Content-Type': 'video/mp4' };
    if (st.failOn && st.failOn(range ? +range[1] : 0, req)) { res.writeHead(500, cors); res.end('boom'); return done(); }
    let start = 0, end = o.size - 1, status = 200, headers = Object.assign({}, cors);
    if (range) {
      start = +range[1]; end = range[2] ? Math.min(+range[2], o.size - 1) : o.size - 1;
      if (start >= o.size) { res.writeHead(416, Object.assign(headers, { 'Content-Range': `bytes */${o.size}` })); res.end(); return done(); }
      status = 206; headers['Content-Range'] = `bytes ${start}-${end}/${o.size}`;
    }
    const body = data.subarray(start, end + 1); headers['Content-Length'] = body.length;
    // ek connection ki speed limit: latency ke baad body slices mein STREAM hoti hai (asli server jaisa)
    const SL = Math.max(16 * 1024, Math.floor(o.bps / 100)); let pos = 0, closed = false, timer = null;
    const fin = () => { if (!closed) { closed = true; clearInterval(timer); done(); } };
    res.on('close', fin);
    setTimeout(() => {
      if (closed) return; res.writeHead(status, headers);
      timer = setInterval(() => { if (closed) return; res.write(body.subarray(pos, pos + SL)); pos += SL; if (pos >= body.length) { res.end(); fin(); } }, (SL / o.bps) * 1000);
    }, o.latency);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/stream/tok`, st, close: () => new Promise((r) => { server.closeAllConnections && server.closeAllConnections(); server.close(r); }) };
}

function loadSw() {
  const listeners = {}, caches = makeCaches();
  const self = { addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); }, skipWaiting() {}, clients: { claim: async () => {} } };
  const ctx = vm.createContext({ self, caches, fetch: (...a) => globalThis.fetch(...a), Request, Response, Headers, URL, console, Date, Promise, setTimeout, clearTimeout, Math, Number, Uint8Array, ArrayBuffer, Map, Set, parseInt });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/sw.js'), 'utf8'), ctx, { filename: 'sw.js' });
  async function request(url, range, method = 'GET') {
    const req = new Request(url, { method, headers: range ? { Range: range } : {} });
    const ev = { request: req, _p: null, _wu: [], respondWith(p) { this._p = p; }, waitUntil(p) { this._wu.push(p); } };
    (listeners.fetch || []).forEach((fn) => fn(ev));
    if (!ev._p) return { handled: false };
    const response = await ev._p;
    return { handled: true, response, settle: () => Promise.all(ev._wu), ev };
  }
  async function message(data) { const ev = { data, _wu: [], waitUntil(p) { this._wu.push(p); } }; (listeners.message || []).forEach((fn) => fn(ev)); await Promise.all(ev._wu); }
  const get = (name) => vm.runInContext(name, ctx);
  const set = (code) => vm.runInContext(code, ctx);
  return { listeners, caches, request, message, get, set, ctx };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = { startOrigin, loadSw, sleep, makeCaches };
