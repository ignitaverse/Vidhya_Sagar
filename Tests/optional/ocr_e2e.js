// End-to-end: "book page" image -> REAL Tesseract OCR -> WriterCore.cleanOcr -> compare with what a user typed
const path = require("path"), fs = require("fs");
const { createCanvas, GlobalFonts } = require("@napi-rs/canvas");
const Tesseract = require("tesseract.js");
const W = require("../../docs/js/writer_core.js");
const BOOK = [
  "The Indian Space Research Organisation is the national space agency of India,",
  "headquartered in Bengaluru. It operates under the Department of Space which",
  "is directly overseen by the Prime Minister of the country. The organisation",
  "has launched many satellites for communication, weather and earth observation.",
];
function render(lines, { noise = false, rotate = 0 } = {}) {
  const c = createCanvas(1300, 80 + lines.length * 60); const g = c.getContext("2d");
  g.fillStyle = "#f4efe3"; g.fillRect(0, 0, c.width, c.height);            // old-paper colour
  g.fillStyle = "#1b1b1b"; g.font = "30px 'DejaVu Serif'";
  lines.forEach((l, i) => g.fillText(l, 40, 70 + i * 60));
  if (noise) for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.15})`; g.fillRect(Math.random() * c.width, Math.random() * c.height, 2, 2); }
  return c.toBuffer("image/png");
}
(async () => {
  const worker = await Tesseract.createWorker("eng", 1, { langPath: path.dirname(require.resolve("@tesseract.js-data/eng/4.0.0/eng.traineddata.gz")), gzip: true, cachePath: "/tmp/tess-cache" });
  for (const [name, buf] of [["clean page", render(BOOK)], ["noisy page", render(BOOK, { noise: true })]]) {
    const t0 = Date.now(); const { data } = await worker.recognize(buf); const ocr = W.cleanOcr(data.text);
    // user typed the page with 2 mistakes: one wrong word, one skipped word
    const typed = BOOK.join(" ").replace("Bengaluru", "Bangalore").replace("directly ", "");
    const r = W.compare(ocr, typed); const s = W.stats(r, typed, 45000);
    const bookWords = W.tokenize(BOOK.join(" ")).length;
    console.log(`[${name}] OCR ${Date.now() - t0}ms, conf ${Math.round(data.confidence)}%  source words ${bookWords} -> OCR words ${W.tokenize(ocr).length}`);
    console.log(`   OCR vs original book text: ${W.stats(W.compare(BOOK.join(" "), ocr), ocr, 1000).accuracy}% word match`);
    console.log(`   typed-vs-OCR: correct ${s.correct} wrong ${s.wrong} missing ${s.missing} extra ${s.extra}  accuracy ${s.accuracy}%  net ${s.netWpm} WPM  | wrong: ${r.items.filter(i => i.type === "wrong").map(i => `${i.typed}->${i.src}`).join(", ")} | missing: ${r.items.filter(i => i.type === "missing").map(i => i.src).join(", ")}`);
  }
  await worker.terminate();
})().catch(e => { console.error("OCR TEST FAILED:", e.message); process.exit(1); });
