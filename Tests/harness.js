// jsdom harness: index.html + saari local scripts chalate hain, network/firebase/supabase stub hain.
const fs = require("fs"), path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const ROOT = process.env.VS_ROOT || path.resolve(__dirname, "../..");   // repo root

function sampleFor(url) {
  const u = url.replace(/\?.*$/, "");
  if (/\/api\/stats/.test(u)) return { users: 120, quizzes: 40, tests: 300, typingTests: 500 };
  if (/\/api\/quiz\/subjects/.test(u)) return [{ id: "gk", name: "GK", icon: "🌍", count: 20 }];
  if (/typing\/exams/.test(u)) return { exams: [{ examId: "ssc-cgl", name: "SSC CGL", category: "central", minWpm: 35, minAcc: 90, timeMins: 10, languages: ["english", "hindi"], emoji: "🏛️", color: "#3b82f6" }] };
  if (/typing\/passages/.test(u)) return { passages: [{ _id: "p1", title: "P1", text: "The quick brown fox jumps over the lazy dog again.", language: "english", wordCount: 10, difficulty: "easy" }] };
  if (/typing\/start-attempt/.test(u)) return { allowed: true };
  if (/typing\/save/.test(u)) return { ok: true };
  if (/typing\/history/.test(u)) return { history: [] };
  if (/\/quiz\/(math|gk)/.test(u)) return { data: [
    { id: "q1", q: "2+2=?", opts: ["3", "4", "5", "6"], ans: 1 }, { id: "q2", q: "3*3=?", opts: ["6", "9", "12", "8"], ans: 1 },
    { id: "q3", q: "10-7=?", opts: ["1", "2", "3", "4"], ans: 2 } ], remaining: 0, exhausted: false };
  if (/api\/catalog/.test(u)) return { success: true, items: [
    { token: "t1", title: "Show S01E01", file_name: "Show.S01E01.1080p.mkv", duration_seconds: 2700, thumb_id: "th1", file_size: 700e6, season: 1, episode: 1, quality: "1080p" },
    { token: "t2", title: "Movie 2024", file_name: "Movie.2024.720p.mp4", duration_seconds: 7200, file_size: 1.2e9 } ], total: 2 };
  return {};
}
function makeFetch(calls) {
  return async (url, opts = {}) => {
    calls.push({ url: String(url), method: (opts.method || "GET").toUpperCase() });
    if (!/\/api\//.test(String(url)) && !/^https?:/.test(String(url)) && fs.existsSync(path.join(ROOT, "docs", String(url).split("?")[0]))) {
      const txt = fs.readFileSync(path.join(ROOT, "docs", String(url).split("?")[0]), "utf8");
      return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => JSON.parse(txt), text: async () => txt };
    }
    const body = sampleFor(String(url));
    return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body, text: async () => JSON.stringify(body), blob: async () => ({}) };
  };
}
async function boot({ extraScripts = [], afterLoad } = {}) {
  let html = fs.readFileSync(path.join(ROOT, "docs/index.html"), "utf8");
  html = html.replace(/<script[^>]*src=["']https?:[^>]*><\/script>/g, "");           // CDN scripts hata do (stub dete hain)
  html = html.replace(/<script[^>]*src=["']js\/[^>]*><\/script>/g, "");                // local scripts hum khud chalayenge
  const errors = [], calls = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push("jsdomError: " + (e.detail?.stack || e.message).split("\n").slice(0, 3).join(" | ")));
  vc.on("error", (...a) => errors.push("console.error: " + a.map(x => (x && x.message) || String(x)).join(" ").slice(0, 300)));
  const dom = new JSDOM(html, { url: "https://example.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  // ---- browser API stubs
  w.fetch = makeFetch(calls); w.requestAnimationFrame = cb => setTimeout(() => cb(Date.now()), 16);
  w.matchMedia = w.matchMedia || (q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.scrollTo = () => {}; w.HTMLElement.prototype.scrollIntoView = () => {}; w.HTMLElement.prototype.scrollTo = () => {};
  w.HTMLCanvasElement.prototype.getContext = function () {
    const cv = this;
    return new Proxy({}, { get: (_, k) => {
      if (k === "canvas") return cv;
      if (k === "getImageData") return (x, y, ww, hh) => ({ data: new Uint8ClampedArray(ww * hh * 4).fill(180), width: ww, height: hh });
      if (k === "measureText") return () => ({ width: 0 });
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} });
      return () => {};
    }, set: () => true });
  };
  w.URL.createObjectURL = () => "blob:fake"; w.URL.revokeObjectURL = () => {};
  w.Image = class { set src(v) { this._s = v; setTimeout(() => { this.naturalWidth = this.width = 1200; this.naturalHeight = this.height = 800; this.onload && this.onload(); }, 5); } get src() { return this._s; } };
  w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.load = () => {};
  w.navigator.serviceWorker = { register: async () => ({}), ready: Promise.resolve({}), addEventListener() {}, getRegistrations: async () => [] };
  w.speechSynthesis = { speak() {}, cancel() {}, getVoices: () => [] }; w.SpeechSynthesisUtterance = function () {};
  w.AudioContext = w.webkitAudioContext = function () { return { createOscillator: () => ({ connect() {}, start() {}, stop() {}, frequency: {}, type: "" }), createGain: () => ({ connect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} } }), destination: {}, currentTime: 0, resume() {} }; };
  w.Notification = w.Notification || function () {}; w.Notification.permission = "denied";
  w.confirm = () => true; w.alert = () => {}; w.prompt = () => "";
  w.io = () => ({ on() {}, emit() {}, off() {}, connect() {}, disconnect() {}, id: "sock" });
  const chain = () => { const p = new Proxy(function () {}, { get: (_, k) => (k === "then" ? undefined : k === "data" ? [] : k === "error" ? null : p), apply: () => p }); return p; };
  w.firebase = { initializeApp: () => ({}), firestore: () => new Proxy({}, { get: () => chain() }) };
  w.supabase = { createClient: () => ({ from: () => chain(), storage: { from: () => chain() }, auth: chain(), channel: () => ({ on() { return this; }, subscribe() { return this; } }) }) };
  const run = (file) => { const code = fs.readFileSync(path.join(ROOT, file), "utf8"); const s = w.document.createElement("script"); s.textContent = code + `\n//# sourceURL=${file}`; w.document.body.appendChild(s); };
  w.addEventListener("error", e => errors.push(`window.onerror: ${e.message} @${(e.filename || "").split("/").pop()}:${e.lineno}`));
  w.addEventListener("unhandledrejection", e => errors.push(`unhandledrejection: ${(e.reason && e.reason.stack || e.reason || "").toString().split("\n").slice(0, 2).join(" | ")}`));
  for (const f of ["shared", "config", "app", "owner", "quiz", "typing", "chat", "profile", "social", "games", "player", "writer_core", "writer", "hub"]) run(`docs/js/${f}.js`);
  for (const f of extraScripts) run(f);
  // jsdom khud DOMContentLoaded/load fire karta hai (scripts ke baad) - manual dispatch karne se init() DO baar chalta tha
  if (w.document.readyState !== "complete") await new Promise(r => w.addEventListener("load", r));
  await new Promise(r => setTimeout(r, 300));
  if (afterLoad) await afterLoad(w, { errors, calls });
  return { w, dom, errors, calls };
}
module.exports = { boot, ROOT };
if (require.main === module) (async () => {
  const { w, errors, calls } = await boot();
  console.log("boot OK. top-level errors:", errors.length); errors.forEach(e => console.log("  -", e));
  console.log("api calls at boot:", calls.map(c => c.method + " " + c.url.replace(/^https?:\/\/[^/]+/, "")).slice(0, 12));
  process.exit(0);
})();
