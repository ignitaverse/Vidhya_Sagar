// Kya preprocessing sach mein OCR behtar karta hai? Mushkil photo: kam contrast + gehri parchhai (gradient) + noise
const path = require("path");
const { createCanvas } = require("@napi-rs/canvas");
const Tesseract = require("tesseract.js");
const W = require("../../docs/js/writer_core.js");
const BOOK = ["The Indian Space Research Organisation is the national space agency of India,",
  "headquartered in Bengaluru. It operates under the Department of Space which",
  "is directly overseen by the Prime Minister of the country. The organisation",
  "has launched many satellites for communication, weather and earth observation."];
function hardPhoto(seed) {
  const c = createCanvas(1300, 340), g = c.getContext("2d");
  g.fillStyle = "#d8d2c0"; g.fillRect(0, 0, 1300, 340);
  g.fillStyle = "#6d675a"; g.font = "30px 'DejaVu Serif'"; BOOK.forEach((l, i) => g.fillText(l, 40, 70 + i * 60));   // low-contrast ink
  const grad = g.createLinearGradient(0, 0, 1300, 0); grad.addColorStop(0, "rgba(0,0,0,0.78)"); grad.addColorStop(0.5, "rgba(0,0,0,0.12)"); grad.addColorStop(1, "rgba(0,0,0,0.0)");
  g.fillStyle = grad; g.fillRect(0, 0, 1300, 340);                                                                   // heavy shadow on the left
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(0,0,0,${rnd() * 0.12})`; g.fillRect(rnd() * 1300, rnd() * 340, 2, 2); }
  return c;
}
(async () => {
  const worker = await Tesseract.createWorker("eng", 1, { langPath: path.dirname(require.resolve("@tesseract.js-data/eng/4.0.0/eng.traineddata.gz")), gzip: true, cachePath: "/tmp/tess-cache" });
  const ref = BOOK.join(" "); let rawSum = 0, enhSum = 0;
  for (const seed of [11, 22, 33]) {
    const c = hardPhoto(seed); const raw = c.toBuffer("image/png");
    const g = c.getContext("2d"); const img = g.getImageData(0, 0, c.width, c.height); W.enhanceRgba(img.data, c.width, c.height); g.putImageData(img, 0, 0);
    const enh = c.toBuffer("image/png");
    const acc = async buf => { const { data } = await worker.recognize(buf); return W.stats(W.compare(ref, W.cleanOcr(data.text)), W.cleanOcr(data.text), 1000).accuracy; };
    const a = await acc(raw), b = await acc(enh); rawSum += a; enhSum += b;
    console.log(`photo seed ${seed}: OCR word-accuracy raw ${a}%  ->  after enhanceRgba ${b}%`);
  }
  console.log(`AVERAGE raw ${(rawSum / 3).toFixed(1)}%  enhanced ${(enhSum / 3).toFixed(1)}%`);
  await worker.terminate();
})();
