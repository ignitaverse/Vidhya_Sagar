const { boot } = require("./harness");
let pass = 0, fail = 0; const failures = [];
const ok = (name, cond, extra) => { cond ? pass++ : (fail++, failures.push(name + (extra !== undefined ? " -> " + extra : ""))); console.log((cond ? "PASS" : "FAIL") + " - " + name + (!cond && extra !== undefined ? "  (" + extra + ")" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const { w, errors } = await boot();
  const D = w.document, PM = w.eval("PlayerModule"); const msgs = [];
  w.navigator.serviceWorker.controller = { postMessage: m => msgs.push(m) };
  w.switchTab("player"); await sleep(120);
  console.log("--- player tab ---");
  ok("catalog grid rendered from API (2 items)", D.querySelectorAll("#screen-player .pl-card, #screen-player .pl-tile, #screen-player [data-token]").length >= 1 || D.getElementById("screen-player").innerHTML.includes("Show S01E01"), D.getElementById("screen-player").textContent.slice(0, 80));
  console.log("--- TurboBuffer hints to the service worker ---");
  await PM.openDirectToken("abc123"); await sleep(450);                    // warm-up 350ms baad jaata hai (video ki apni request pehle)
  const turbo = msgs.find(m => m.type === "vs-turbo"), warm = msgs.find(m => m.type === "vs-warm");
  ok("play -> sends read-ahead settings (ahead 8, conc 3)", turbo && turbo.ahead === 8 && turbo.conc === 3, JSON.stringify(turbo));
  ok("play -> sends warm-up for THIS stream url (head+tail)", warm && /\/stream\/abc123$/.test(warm.url) && warm.head === 2 && warm.tail === 1, JSON.stringify(warm));
  const video = D.getElementById("pl-video"); const n0 = msgs.length;
  video.dispatchEvent(new w.Event("waiting")); await sleep(20);
  const boost = msgs.slice(n0).find(m => m.type === "vs-turbo");
  ok("video stalls ('waiting') -> read-ahead doubled (8 -> 16), +1 connection", boost && boost.ahead === 16 && boost.conc === 4, JSON.stringify(boost));
  const n1 = msgs.length; video.dispatchEvent(new w.Event("waiting")); await sleep(20);
  ok("stall spam within 4s does not re-boost", msgs.length === n1);
  const cap = []; for (let i = 0; i < 6; i++) { w.Date.now = (f => () => f() + 10_000 * (i + 1))(w.Date.now.bind(w.Date)); const n = msgs.length; video.dispatchEvent(new w.Event("waiting")); cap.push(...msgs.slice(n).filter(m => m.type === "vs-turbo")); }
  ok("repeated stalls: read-ahead grows but is capped (32 chunks / 5 conn)", cap.length >= 3 && Math.max(...cap.map(m => m.ahead)) === 32 && Math.max(...cap.map(m => m.conc)) === 5, JSON.stringify(cap.map(m => m.ahead + "/" + m.conc)));
  console.log("--- seeking is not a stall ---");
  Object.defineProperty(video, "seeking", { value: true, configurable: true }); const n2 = msgs.length; video.dispatchEvent(new w.Event("waiting")); await sleep(20);
  ok("'waiting' while seeking is ignored", msgs.length === n2);
  console.log("--- data saver ---");
  Object.defineProperty(w.navigator, "connection", { value: { saveData: true }, configurable: true }); msgs.length = 0;
  PM.closePlayer && PM.closePlayer(); await PM.openDirectToken("saver1"); await sleep(450);
  const t2 = msgs.find(m => m.type === "vs-turbo"), w2 = msgs.find(m => m.type === "vs-warm") || {};
  ok("data-saver: light read-ahead (2 chunks, 2 conn, head 1)", t2 && t2.ahead === 2 && t2.conc === 2 && w2.head === 1, JSON.stringify([t2, w2]));
  const n3 = msgs.length; D.getElementById("pl-video").dispatchEvent(new w.Event("waiting")); await sleep(20);
  ok("data-saver: no boost on stall", msgs.length === n3);
  console.log("--- no service worker controller (first visit) ---");
  w.navigator.serviceWorker.controller = null; Object.defineProperty(w.navigator, "connection", { value: { saveData: false }, configurable: true });
  let threw = false; try { await PM.openDirectToken("nosw"); D.getElementById("pl-video").dispatchEvent(new w.Event("waiting")); } catch (e) { threw = true; }
  ok("works silently without a SW controller", !threw);
  console.log("--- errors:", errors.length); errors.forEach(e => console.log("   -", e.slice(0, 220)));
  console.log(`\n${pass} passed, ${fail} failed`); failures.forEach(f => console.log("  ✗ " + f));
  process.exit(fail ? 1 : 0);
})();
