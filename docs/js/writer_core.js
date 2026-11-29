/**
 * writer_core.js - "Writer" typing tab ka PURA logic (UI se alag, taaki Node mein test ho sake).
 *
 * Flow: user kitaab dekh kar type karta hai -> baad mein kitaab ke page ki photo deta hai -> OCR se text
 * nikalta hai -> yahan typed text ka har WORD kitaab ke har word se match hota hai -> accuracy + speed.
 *
 *   WriterCore.compare(source, typed, opts)  -> word-by-word alignment (correct / wrong / missing / extra)
 *   WriterCore.stats(result, typed, activeMs, overrides) -> WPM / accuracy / counts
 *   WriterCore.cleanOcr(text)                -> OCR text ki aam safai (line-end hyphen, page numbers...)
 *   WriterCore.LiveMeter                     -> typing ke dauran LIVE speed (idle-gap capped)
 *
 * Alignment = word-level edit-distance (Needleman-Wunsch): sahi word match, galat word "wrong", chhoota
 * hua "missing", fazool "extra". Jo hissa user ne type hi nahi kiya (kitaab ka aakhiri tail) wo galti
 * nahi ginte (tail) - sirf poora kiya gaya hissa judge hota hai.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WriterCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const IDLE_CAP_MS = 10000;      // do keystrokes ke beech itne se zyada gap ko itna hi ginte hain (padhne/break ka time)
  const NEAR_RATIO = 0.75;        // itni milti-julti word = "shayad OCR ki galti" (user ek tap mein sahi mark kar sakta hai)
  const MAX_WORDS = 2500;         // DP matrix bada na ho (2500x2500 Uint16 = 12MB)

  // ───────────────────────── text normalisation ─────────────────────────
  const DEVA_DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

  /** Dono taraf (OCR aur typed) ek jaisa roop: NFC (Hindi nukta etc. same), smart quotes, zero-width hatao. */
  function normalizeText(text) {
    return String(text == null ? '' : text)
      .normalize('NFC')
      .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')           // zero-width (ZWSP/ZWNJ/ZWJ/BOM)
      .replace(/[‘’‚′`´]/g, "'")
      .replace(/[“”„″]/g, '"')
      .replace(/[–—−]/g, '-')
      .replace(/\u00a0/g, ' ')
      .replace(/[०-९]/g, d => DEVA_DIGITS[d]);
  }

  /** OCR output ki halki safai: line-end hyphen jodo, akeli-number lines (page no.) hatao, spaces theek. */
  function cleanOcr(text, opts) {
    const o = Object.assign({ stripPageNumbers: true }, opts);
    let t = normalizeText(text).replace(/\r/g, '');
    t = t.replace(/(\p{L})-\n\s*(\p{L})/gu, '$1$2');             // "infor-\nmation" -> "information"
    if (o.stripPageNumbers) t = t.split('\n').filter(l => !/^\s*[-–—\s]*\d{1,4}[-–—\s]*$/.test(l)).join('\n');
    return t.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  const EDGE_PUNCT = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;

  /** text -> [{raw, key}] ; key = compare ke liye roop. Sirf-punctuation tokens (OCR ke kachre) hata dete hain. */
  function tokenize(text, opts) {
    const o = Object.assign({ ignoreCase: true, ignorePunct: true }, opts);
    const out = [];
    for (const raw of normalizeText(text).split(/\s+/)) {
      if (!raw) continue;
      let key = raw;
      if (o.ignorePunct) key = key.replace(EDGE_PUNCT, '');
      if (o.ignoreCase) key = key.toLowerCase();
      if (!key) continue;                                       // sirf punctuation tha
      out.push({ raw, key });
    }
    return out;
  }

  // ───────────────────────── similarity ─────────────────────────
  function levenshtein(a, b) {
    if (a === b) return 0;
    const A = Array.from(a), B = Array.from(b);                 // code-point wise (Devanagari/emoji safe)
    if (!A.length) return B.length;
    if (!B.length) return A.length;
    let prev = new Array(B.length + 1), cur = new Array(B.length + 1);
    for (let j = 0; j <= B.length; j++) prev[j] = j;
    for (let i = 1; i <= A.length; i++) {
      cur[0] = i;
      for (let j = 1; j <= B.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
      [prev, cur] = [cur, prev];
    }
    return prev[B.length];
  }
  function similarity(a, b) {
    const m = Math.max(Array.from(a).length, Array.from(b).length);
    return m ? 1 - levenshtein(a, b) / m : 1;
  }

  // ───────────────────────── alignment ─────────────────────────
  /**
   * compare(source, typed, opts) ->
   *   { items:[{type,src,typed,key,near}], tailMissing, truncated, counts:{...} }
   * type: 'correct' | 'wrong' | 'missing' | 'extra' | 'tail' (kitaab ka wo hissa jo type hi nahi hua)
   */
  function compare(source, typed, opts) {
    let S = tokenize(source, opts), T = tokenize(typed, opts), truncated = false;
    if (S.length > MAX_WORDS) { S = S.slice(0, MAX_WORDS); truncated = true; }
    if (T.length > MAX_WORDS) { T = T.slice(0, MAX_WORDS); truncated = true; }
    const n = S.length, m = T.length, W = m + 1;
    // D[i][j] = S[0..i) aur T[0..j) align karne ka min cost
    const D = new Uint16Array((n + 1) * W);
    for (let i = 0; i <= n; i++) D[i * W] = i;
    for (let j = 0; j <= m; j++) D[j] = j;
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        const sub = D[(i - 1) * W + (j - 1)] + (S[i - 1].key === T[j - 1].key ? 0 : 1);
        const del = D[(i - 1) * W + j] + 1;      // kitaab ka word type nahi hua (missing)
        const ins = D[i * W + (j - 1)] + 1;      // type kiya par kitaab mein nahi (extra)
        D[i * W + j] = Math.min(sub, del, ins);
      }
    }
    // backtrace (end se shuru) - tie mein: match > missing/extra > substitution
    const rev = [];
    let i = n, j = m;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && S[i - 1].key === T[j - 1].key && D[i * W + j] === D[(i - 1) * W + (j - 1)]) {
        rev.push({ type: 'correct', src: S[i - 1].raw, typed: T[j - 1].raw, key: S[i - 1].key }); i--; j--;
      } else if (i > 0 && D[i * W + j] === D[(i - 1) * W + j] + 1) {
        rev.push({ type: 'missing', src: S[i - 1].raw, typed: null, key: S[i - 1].key }); i--;
      } else if (j > 0 && D[i * W + j] === D[i * W + (j - 1)] + 1) {
        rev.push({ type: 'extra', src: null, typed: T[j - 1].raw, key: T[j - 1].key }); j--;
      } else {
        const sim = similarity(S[i - 1].key, T[j - 1].key);
        rev.push({ type: 'wrong', src: S[i - 1].raw, typed: T[j - 1].raw, key: S[i - 1].key, near: sim >= NEAR_RATIO, sim }); i--; j--;
      }
    }
    const items = rev.reverse();
    // tail: aakhir ke 'missing' jinke baad koi typed (correct/wrong/extra) item nahi -> user wahan tak pahuncha hi nahi
    let tailMissing = 0;
    for (let k = items.length - 1; k >= 0 && items[k].type === 'missing'; k--) { items[k].type = 'tail'; tailMissing++; }
    const counts = { correct: 0, wrong: 0, missing: 0, extra: 0, tail: tailMissing, sourceWords: n, typedWords: m };
    for (const it of items) if (it.type !== 'tail') counts[it.type]++;
    return { items, counts, tailMissing, truncated };
  }

  // ───────────────────────── stats ─────────────────────────
  const r1 = x => Math.round(x * 10) / 10;

  /**
   * stats(result, typedText, activeMs, overrides)
   *  overrides = Set/array of item indexes jo user ne "ye sahi hai (OCR ki galti)" mark kiye -> correct ginte hain.
   *  Speed: gross = typed chars/5 per min ; net = SAHI chars/5 per min ; accuracy = sahi / (sahi+galat+missing+extra).
   */
  function stats(result, typedText, activeMs, overrides) {
    const ov = new Set(overrides ? Array.from(overrides) : []);
    let correct = 0, wrong = 0, missing = 0, extra = 0, correctChars = 0, nearWrong = 0;
    result.items.forEach((it, idx) => {
      if (it.type === 'tail') return;
      if (it.type === 'correct' || (it.type === 'wrong' && ov.has(idx))) { correct++; correctChars += Array.from(it.typed || it.src || '').length + 1; }
      else if (it.type === 'wrong') { wrong++; if (it.near) nearWrong++; }
      else if (it.type === 'missing') missing++;
      else if (it.type === 'extra') extra++;
    });
    const typed = normalizeText(typedText).trim();
    const typedChars = Array.from(typed).length;
    const minutes = Math.max(activeMs / 60000, 1 / 600);                // >= 0.1 sec (0 se divide na ho)
    const judged = correct + wrong + missing + extra;
    const accuracy = judged ? (correct / judged) * 100 : 0;
    const gross = typedChars / 5 / minutes;
    const net = Math.min(gross, Math.max(0, correctChars - 1) / 5 / minutes);   // aakhiri space ginna nahi
    return {
      grossWpm: r1(gross), netWpm: r1(net), wordsPerMin: r1(correct / minutes), accuracy: r1(accuracy),
      correct, wrong, missing, extra, nearWrong, tail: result.tailMissing,
      typedWords: result.counts.typedWords, sourceWords: result.counts.sourceWords,
      typedChars, activeSec: Math.round(activeMs / 1000),
      coverage: result.counts.sourceWords ? r1(((result.counts.sourceWords - result.tailMissing) / result.counts.sourceWords) * 100) : 0,
    };
  }

  function grade(accuracy, netWpm) {
    if (accuracy >= 97 && netWpm >= 30) return { emoji: '🏆', label: 'Zabardast!' };
    if (accuracy >= 92) return { emoji: '🔥', label: 'Bahut badhiya' };
    if (accuracy >= 80) return { emoji: '👍', label: 'Achha - aur practice' };
    if (accuracy >= 60) return { emoji: '💪', label: 'Dhyan se likho' };
    return { emoji: '📚', label: 'Dheere aur dhyan se' };
  }


  // ───────────────────────── photo preprocessing (OCR se pehle) ─────────────────────────
  /**
   * enhanceRgba(data, w, h): phone se kheechi kitaab-photo ko OCR ke layak banata hai (in-place, RGBA).
   *   1) grayscale  2) background flatten (parchhai/gradient hatao: pixel / local-mean)  3) contrast stretch (1%-99%)
   * Browser (canvas ImageData) aur Node (tests) dono mein wahi function.
   */
  function enhanceRgba(data, w, h, opts) {
    const o = Object.assign({ flatten: true }, opts);
    const n = w * h, gray = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    let work = gray;
    if (o.flatten && w > 8 && h > 8) {
      // integral image -> har pixel ka local mean (window ~ page ka 1/12) ; pixel/mean = parchhai se azaad
      const I = new Float64Array((w + 1) * (h + 1));
      for (let y = 1; y <= h; y++) { let row = 0; for (let x = 1; x <= w; x++) { row += gray[(y - 1) * w + (x - 1)]; I[y * (w + 1) + x] = I[(y - 1) * (w + 1) + x] + row; } }
      const r = Math.max(12, Math.round(Math.min(w, h) / 12));
      work = new Float32Array(n);
      for (let y = 0; y < h; y++) {
        const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
        for (let x = 0; x < w; x++) {
          const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
          const sum = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
          const mean = sum / ((x1 - x0) * (y1 - y0)) || 1;
          work[y * w + x] = Math.min(255, (gray[y * w + x] / mean) * 235);
        }
      }
    }
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) hist[Math.max(0, Math.min(255, work[i] | 0))]++;
    const pct = f => { let c = 0; const t = n * f; for (let v = 0; v < 256; v++) { c += hist[v]; if (c >= t) return v; } return 255; };
    const lo = pct(0.01), hi = Math.max(lo + 1, pct(0.995)), scale = 255 / (hi - lo);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const v = Math.max(0, Math.min(255, (work[i] - lo) * scale)) | 0;
      data[p] = data[p + 1] = data[p + 2] = v; data[p + 3] = 255;
    }
    return { lo, hi };
  }

  // ───────────────────────── live speed ─────────────────────────
  /**
   * LiveMeter: typing ke dauran LIVE speed. Time = keystrokes ke beech ke gaps ka jod, har gap IDLE_CAP_MS par
   * capped (kitaab dekhne ka chhota pause chalta hai, lambi chai-break nahi). Pehla keystroke clock start karta hai;
   * aakhiri keystroke ke baad ka idle final speed mein nahi judta.
   */
  class LiveMeter {
    constructor(now) { this._now = now || (() => Date.now()); this.reset(); }
    reset() { this.activeMs = 0; this.lastAt = 0; this.started = false; this.chars = 0; this.paused = false; }
    key(chars) {                                   // chars = abhi textarea mein kitne characters hain
      const t = this._now();
      if (this.paused) return;
      if (this.started) this.activeMs += Math.min(t - this.lastAt, IDLE_CAP_MS); else this.started = true;
      this.lastAt = t; this.chars = chars;
    }
    pause() { if (this.started && !this.paused) { this.activeMs += Math.min(this._now() - this.lastAt, IDLE_CAP_MS); this.paused = true; } }
    resume() { if (this.paused) { this.paused = false; this.lastAt = this._now(); } }
    /** live active ms (abhi tak) - lagatar badhta hai par idle par IDLE_CAP_MS pe ruk jaata hai */
    liveMs() {
      if (!this.started) return 0;
      if (this.paused) return this.activeMs;
      return this.activeMs + Math.min(this._now() - this.lastAt, IDLE_CAP_MS);
    }
    liveWpm() { const ms = this.liveMs(); return ms < 1500 ? 0 : r1(this.chars / 5 / (ms / 60000)); }
    finalMs() { return this.activeMs; }   // aakhiri keystroke ke baad ka idle shamil nahi
  }

  return { normalizeText, cleanOcr, tokenize, levenshtein, similarity, compare, stats, grade, enhanceRgba, LiveMeter, IDLE_CAP_MS, NEAR_RATIO, MAX_WORDS };
});
