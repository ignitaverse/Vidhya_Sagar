// REAL Chromium: <video> + service worker vs throttled origin. 3 variants: no SW / old SW / new SW (accelerator).
const http = require("http"), fs = require("fs"), path = require("path");
const chromium = require("@sparticuz/chromium").default || require("@sparticuz/chromium");
const puppeteer = require("puppeteer-core");
const ROOT = path.resolve(__dirname, "../..");
const FILE = process.env.TEST_VIDEO || "/tmp/test.webm", SIZE = fs.statSync(FILE).size, DATA = fs.readFileSync(FILE);
const RATE = +process.env.RATE || 380 * 1024, LAT = +process.env.LAT || 120, PLAY_SECONDS = +process.env.SECS || 26;

function origin() {
  const st = { active: 0, maxActive: 0, hits: 0, bytes: 0, log: [], t0: Date.now() };
  const s = http.createServer((req, res) => {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Range", "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges", "Accept-Ranges": "bytes", "Content-Type": "video/webm" };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || ""); st.hits++; st.log.push(`${Date.now() - st.t0}ms ${req.headers.range || 'full'}`);
    let start = 0, end = SIZE - 1, status = 200; const h = Object.assign({}, cors);
    if (m) { start = +m[1]; end = m[2] ? Math.min(+m[2], SIZE - 1) : SIZE - 1; if (start >= SIZE) { res.writeHead(416, Object.assign(h, { "Content-Range": `bytes */${SIZE}` })); return res.end(); } status = 206; h["Content-Range"] = `bytes ${start}-${end}/${SIZE}`; }
    h["Content-Length"] = end - start + 1; st.active++; st.maxActive = Math.max(st.maxActive, st.active);
    let pos = start, timer = null, closed = false; const SL = 16 * 1024;
    const finish = () => { if (!closed) { closed = true; st.active--; clearInterval(timer); } };
    res.on("close", finish);
    setTimeout(() => {                                                   // latency, phir ek-connection ki speed limit
      if (closed) return; res.writeHead(status, h);
      timer = setInterval(() => { if (closed) return; const n = Math.min(SL, end + 1 - pos); res.write(DATA.subarray(pos, pos + n)); pos += n; st.bytes += n; if (pos > end) { res.end(); finish(); } }, (SL / RATE) * 1000);
    }, LAT);
  });
  return new Promise(r => s.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${s.address().port}/stream/tok`, st, close: () => { s.closeAllConnections && s.closeAllConnections(); s.close(); } })));
}
function site(swFile) {
  const html = `<!doctype html><meta charset=utf-8><video id=v crossorigin=anonymous muted playsinline preload=auto width=320></video><script>
  const post = m => { try { const c = navigator.serviceWorker.controller; c && c.postMessage(m); } catch (_) {} };
  let ahead = 8, conc = 3, lastBoost = 0;
  window.run = async (url, secs, turbo) => {
    const v = document.getElementById('v'); const M = { stalls: 0, stallMs: 0, ttff: null, t0: performance.now() }; let stallStart = 0;
    v.addEventListener('waiting', () => { if (!v.seeking && !stallStart) { stallStart = performance.now(); M.stalls++;
      if (turbo && performance.now() - lastBoost > 4000) { lastBoost = performance.now(); ahead = Math.min(ahead * 2, 32); conc = Math.min(conc + 1, 5); post({ type: 'vs-turbo', ahead, conc }); } } });
    v.addEventListener('playing', () => { if (M.ttff === null) M.ttff = Math.round(performance.now() - M.t0); if (stallStart) { M.stallMs += performance.now() - stallStart; stallStart = 0; } });
    if (turbo) { post({ type: 'vs-turbo', ahead, conc }); setTimeout(() => post({ type: 'vs-warm', url, total: ${SIZE}, head: 2, tail: 1 }), 350); }
    v.src = url; await v.play().catch(() => {});
    await new Promise(r => setTimeout(r, secs * 1000));
    if (stallStart) M.stallMs += performance.now() - stallStart;
    M.played = +v.currentTime.toFixed(1); M.stallMs = Math.round(M.stallMs); return M; };
  ${swFile ? `navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => { if (navigator.serviceWorker.controller) window.swReady = true; else navigator.serviceWorker.addEventListener('controllerchange', () => window.swReady = true); });` : "window.swReady = true;"}
  </script>`;
  const s = http.createServer((req, res) => {
    if (req.url.startsWith("/sw.js") && swFile) { res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" }); return res.end(fs.readFileSync(swFile)); }
    res.writeHead(200, { "Content-Type": "text/html" }); res.end(html);
  });
  return new Promise(r => s.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() })));
}
(async () => {
  const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), args: [...chromium.args, "--no-sandbox", "--autoplay-policy=no-user-gesture-required"], headless: "shell" });
  const variants = [["no service worker", null, false], ["OLD sw.js (v1)", path.join(__dirname, "sw_v1.js"), false], ["NEW sw.js (accelerator)", path.join(ROOT, "docs/sw.js"), true]];
  console.log(`file ${(SIZE / 1e6).toFixed(1)}MB, bitrate ~${Math.round(SIZE / 40 / 1024)}KB/s | origin: ${Math.round(RATE / 1024)}KB/s PER CONNECTION, ${LAT}ms latency | playing ${PLAY_SECONDS}s each\n`);
  const rows = [];
  for (const [name, sw, turbo] of variants) {
    const o = await origin(), s = await site(sw); const page = await browser.newPage();
    page.on("pageerror", e => console.log("   pageerror", e.message));
    await page.goto(s.url); await page.waitForFunction(() => window.swReady === true, { timeout: 15000 });
    const M = await page.evaluate((u, secs, t) => window.run(u, secs, t), o.url, PLAY_SECONDS, turbo);
    rows.push({ variant: name, "first frame ms": M.ttff, "stalls": M.stalls, "stalled sec": (M.stallMs / 1000).toFixed(1), "video played s": M.played, "max parallel conns": o.st.maxActive, "MB pulled": (o.st.bytes / 1e6).toFixed(1) });
    if (process.env.LOG) console.log(name, "origin log:\n  " + o.st.log.slice(0, 14).join("\n  "));
    await page.close(); o.close(); s.close();
  }
  console.table(rows); await browser.close();
  const [a, b, c] = rows; process.exit(0);
})().catch(e => { console.error("FAIL:", e.message); process.exit(1); });
