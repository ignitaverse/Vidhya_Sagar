// Real Chromium + local static server for docs/ ; external network is stubbed so the app runs fully offline.
const http = require("http"), fs = require("fs"), path = require("path");
const chromium = require("@sparticuz/chromium").default || require("@sparticuz/chromium");
const puppeteer = require("puppeteer-core");
const ROOT = process.env.VS_ROOT || path.resolve(__dirname, "../..");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".webm": "video/webm", ".mp4": "video/mp4" };

function staticServer(dir) {
  return new Promise(res => {
    const s = http.createServer((req, rsp) => {
      const p = decodeURIComponent(req.url.split("?")[0]); const f = path.join(dir, p === "/" ? "index.html" : p);
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end("nf"); }
      rsp.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-store" }); rsp.end(fs.readFileSync(f));
    }).listen(0, "127.0.0.1", () => res({ url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() }));
  });
}
function apiStub(url) {
  const u = url.replace(/\?.*$/, "");
  if (/\/api\/stats$/.test(u)) return { users: 1284, quizzes: 96, tests: 5400, live: 37 };
  if (/typing\/exams/.test(u)) return { exams: [
    { examId: "ssc-cgl", name: "SSC CGL", category: "central", minWpm: 35, minAcc: 90, timeMins: 10, languages: ["english", "hindi"], emoji: "🏛️", color: "#3b82f6" },
    { examId: "rrb-ntpc", name: "Railway NTPC", category: "central", minWpm: 30, minAcc: 90, timeMins: 10, languages: ["english", "hindi"], emoji: "🚆", color: "#f59e0b" },
    { examId: "up-police", name: "UP Police", category: "state", minWpm: 25, minAcc: 85, timeMins: 10, languages: ["hindi"], emoji: "👮", color: "#10b981" }] };
  if (/typing\/passages/.test(u)) return { passages: [{ _id: "p1", title: "Passage 1", text: "The quick brown fox jumps over the lazy dog near the river bank today.", language: "english", wordCount: 13, difficulty: "easy" }] };
  if (/typing\/start-attempt|typing\/save/.test(u)) return { allowed: true, ok: true };
  if (/api\/catalog/.test(u)) return { success: true, total: 4, items: [
    { token: "t1", name: "Money Heist S01E01", title: "Money Heist S01E01", file_name: "Money.Heist.S01E01.1080p.mkv", duration_seconds: 2700, file_size: 900e6, quality: "1080p" },
    { token: "t2", name: "Dune Part Two (2024)", title: "Dune Part Two", file_name: "Dune.2024.720p.mp4", duration_seconds: 9960, file_size: 2.1e9, quality: "720p" },
    { token: "t3", name: "Breaking Bad S02E05", title: "Breaking Bad", file_name: "BB.S02E05.mkv", duration_seconds: 2880, file_size: 700e6, quality: "720p" },
    { token: "t4", name: "Interstellar (2014)", title: "Interstellar", file_name: "Interstellar.mkv", duration_seconds: 10140, file_size: 3e9, quality: "1080p" }] };
  return {};
}
async function launch({ width = 390, height = 844, dsf = 2, mobile = true, extraStub } = {}) {
  const srv = await staticServer(path.join(ROOT, "docs"));
  const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), args: [...chromium.args, "--no-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"], headless: "shell" });
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: dsf, isMobile: mobile, hasTouch: mobile });
  const errors = [], logs = [];
  page.on("pageerror", e => errors.push("pageerror: " + e.message)); page.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text().slice(0, 200)); else logs.push(m.text()); });
  await page.setRequestInterception(true);
  page.on("request", req => {
    const url = req.url();
    if (url.startsWith(srv.url)) return req.continue();
    if (extraStub) { const r = extraStub(url, req); if (r) return req.respond(r); }
    if (/\/api\//.test(url)) return req.respond({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(apiStub(url)) });
    if (/fonts\.(googleapis|gstatic)/.test(url)) return req.respond({ status: 200, contentType: "text/css", body: "" });
    return req.abort();
  });
  return { page, browser, srv, errors, logs, url: srv.url, close: async () => { await browser.close(); srv.close(); } };
}
module.exports = { launch, apiStub, ROOT };
