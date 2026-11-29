const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../docs/js/writer_core.js');

const types = r => r.items.map(i => i.type).join(',');

test('exact match -> all correct, 100% accuracy', () => {
  const r = W.compare('The quick brown fox', 'The quick brown fox');
  assert.equal(types(r), 'correct,correct,correct,correct');
  const s = W.stats(r, 'The quick brown fox', 12000);
  assert.equal(s.accuracy, 100); assert.equal(s.correct, 4); assert.equal(s.wrong + s.missing + s.extra, 0);
});

test('substitution / missing / extra are told apart', () => {
  assert.equal(types(W.compare('a b c d', 'a x c d')), 'correct,wrong,correct,correct');
  assert.equal(types(W.compare('a b c d', 'a c d')), 'correct,missing,correct,correct');
  assert.equal(types(W.compare('a b c', 'a b zz c')), 'correct,correct,extra,correct');
});

test('skipping a word does NOT misalign everything after it', () => {
  const r = W.compare('one two three four five six', 'one three four five six');
  assert.equal(r.counts.correct, 5); assert.equal(r.counts.missing, 1); assert.equal(r.counts.wrong, 0);
});

test('wrong item carries what was typed vs expected + near-miss flag', () => {
  const r = W.compare('the world is round', 'the wrld is round');
  const w = r.items.find(i => i.type === 'wrong');
  assert.equal(w.src, 'world'); assert.equal(w.typed, 'wrld'); assert.equal(w.near, true);
  const far = W.compare('the world', 'the banana').items.find(i => i.type === 'wrong');
  assert.equal(far.near, false);
});

test('unfinished page: the un-typed TAIL is not counted as mistakes', () => {
  const src = 'w1 w2 w3 w4 w5 w6 w7 w8 w9 w10';
  const r = W.compare(src, 'w1 w2 w3 w4 w5');
  assert.equal(r.tailMissing, 5); assert.equal(r.counts.missing, 0);
  const s = W.stats(r, 'w1 w2 w3 w4 w5', 30000);
  assert.equal(s.accuracy, 100); assert.equal(s.coverage, 50);
});

test('but a word skipped in the MIDDLE is a real "missing"', () => {
  const r = W.compare('a b c d e', 'a b d e');
  assert.equal(r.counts.missing, 1); assert.equal(r.tailMissing, 0);
});

test('case and punctuation are ignored by default, strict when asked', () => {
  assert.equal(W.compare('Hello, World!', 'hello world').counts.correct, 2);
  assert.equal(W.compare('Hello, World!', 'hello world', { ignoreCase: false }).counts.correct, 0);
  assert.equal(W.compare('Hello, World!', 'Hello World', { ignorePunct: false }).counts.correct, 0);   // "Hello," vs "Hello"
  assert.equal(W.compare('Hello, World!', 'Hello, World!', { ignorePunct: false, ignoreCase: false }).counts.correct, 2);
});

test('OCR garbage tokens (lone punctuation) are ignored', () => {
  assert.equal(W.compare('alpha | beta — gamma', 'alpha beta gamma').counts.correct, 3);
});

test('Hindi: NFC / nukta variants and danda / Devanagari digits match', () => {
  // ड़ do tarah se: ड + nukta (U+0921 U+093C) aur precomposed (U+095C) - NFC dono ko ek kar deta hai
  assert.equal(W.compare('ब\u0921\u093Cा', 'ब\u095Cा').counts.correct, 1);
  assert.equal(W.compare('भारत महान है।', 'भारत महान है').counts.correct, 3);
  assert.equal(W.compare('साल १९४७ में', 'साल 1947 में').counts.correct, 3);
  const r = W.compare('भारत एक विशाल देश है', 'भारत एक विशाल राष्ट्र है');
  assert.equal(types(r), 'correct,correct,correct,wrong,correct');
});

test('zero-width characters do not create false mistakes', () => {
  assert.equal(W.compare('क्षत्रिय', 'क्\u200dषत्रिय').counts.wrong + W.compare('क्षत्रिय', 'क्षत्रिय\u200b').counts.wrong, 0);
});

test('cleanOcr joins line-end hyphenation, drops page numbers, tidies spaces', () => {
  const t = W.cleanOcr('The infor-\nmation age   is\n  \n42\nhere  now');
  assert.ok(t.includes('information age is'), t); assert.ok(!/\n42\n/.test('\n' + t + '\n'), t); assert.ok(t.includes('here now'));
  assert.equal(W.cleanOcr('Year\n1999\nended', { stripPageNumbers: false }).includes('1999'), true);
});

test('stats math: gross vs net WPM, accuracy', () => {
  // 10 words of 4 letters => each correct word = 5 chars incl. space. Typed in exactly 1 minute.
  const words = Array.from({ length: 10 }, (_, i) => 'abcd');
  const src = words.join(' '), typed = src;
  const s = W.stats(W.compare(src, typed), typed, 60000);
  assert.equal(s.grossWpm, 9.8); assert.equal(s.netWpm, 9.8);            // 49 typed chars (aakhiri space nahi) = 9.8 WPM, sab sahi => net = gross
  const typed2 = 'abcd abcd abcd abcd abcd abcd abcd abcd zzzz zzzz';
  const s2 = W.stats(W.compare(src, typed2), typed2, 60000);
  assert.equal(s2.accuracy, 80); assert.ok(s2.netWpm < s2.grossWpm);
  assert.equal(W.stats(W.compare(src, typed), typed, 0).netWpm > 0, true);   // activeMs=0 must not divide by zero
});

test('user override: a near-miss marked "OCR error" counts as correct', () => {
  const r = W.compare('the world is round', 'the wrld is round');
  const idx = r.items.findIndex(i => i.type === 'wrong');
  const before = W.stats(r, 'the wrld is round', 20000), after = W.stats(r, 'the wrld is round', 20000, [idx]);
  assert.equal(before.accuracy, 75); assert.equal(after.accuracy, 100); assert.ok(after.netWpm > before.netWpm);
  assert.equal(before.nearWrong, 1);
});

test('empty inputs never throw', () => {
  for (const [a, b] of [['', ''], ['abc', ''], ['', 'abc'], [null, undefined]]) {
    const r = W.compare(a, b); const s = W.stats(r, b || '', 1000);
    assert.ok(Number.isFinite(s.accuracy) && Number.isFinite(s.netWpm));
  }
  assert.equal(W.compare('abc def', '').tailMissing, 2);
});

test('long texts: 2000 words each align fast', () => {
  const words = Array.from({ length: 2000 }, (_, i) => 'w' + (i * 7919 % 1000));
  const typed = words.slice(); typed[100] = 'oops'; typed.splice(500, 1); typed.splice(900, 0, 'extra');
  const t0 = Date.now(); const r = W.compare(words.join(' '), typed.join(' ')); const ms = Date.now() - t0;
  assert.ok(ms < 2500, `took ${ms}ms`);
  assert.equal(r.counts.wrong, 1); assert.equal(r.counts.missing, 1); assert.equal(r.counts.extra, 1);
});

test('oversized input is truncated, flagged, not crashed', () => {
  const big = Array.from({ length: W.MAX_WORDS + 50 }, (_, i) => 'x' + i).join(' ');
  assert.equal(W.compare(big, big).truncated, true);
});

test('similarity / levenshtein basics (code-point safe)', () => {
  assert.equal(W.levenshtein('kitten', 'sitting'), 3); assert.equal(W.levenshtein('', 'abc'), 3);
  assert.equal(W.similarity('abc', 'abc'), 1); assert.equal(W.levenshtein('😀a', '😀b'), 1);
});

test('LiveMeter: speed grows with typing, caps idle gaps, pause/resume, no trailing idle', () => {
  let t = 1000; const m = new W.LiveMeter(() => t);
  assert.equal(m.liveWpm(), 0);
  m.key(1);                                          // first key starts the clock
  for (let i = 2; i <= 100; i++) { t += 200; m.key(i); }   // 100 chars in 19.8s
  const wpm = m.liveWpm(); assert.ok(wpm > 55 && wpm < 65, 'wpm=' + wpm);       // 100/5 / (19.8/60) = 60.6
  const before = m.finalMs(); t += 5 * 60000;                                      // 5 minute chai break
  assert.equal(m.finalMs(), before, 'trailing idle must not count in final time');
  assert.ok(m.liveMs() - before <= W.IDLE_CAP_MS, 'live clock stops growing after the idle cap');
  m.key(101);                                                                       // came back
  assert.ok(m.finalMs() - before <= W.IDLE_CAP_MS, 'a long gap counts at most the idle cap');
  m.pause(); const p = m.liveMs(); t += 60000; assert.equal(m.liveMs(), p); m.resume(); t += 1000; assert.ok(m.liveMs() >= p);
  m.reset(); assert.equal(m.liveMs(), 0);
});

test('enhanceRgba: grayscale, opaque, shadow removed, contrast stretched', () => {
  const w = 120, h = 80, d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {                  // light page with a strong left-to-right shadow + dark "ink" dots
    const shadow = 0.35 + 0.65 * (x / w), ink = ((x % 10) < 2 && (y % 10) < 2) ? 0.25 : 1, v = 200 * shadow * ink, p = (y * w + x) * 4;
    d[p] = v; d[p + 1] = v * 0.98; d[p + 2] = v * 0.9; d[p + 3] = 255;
  }
  const bgLeft = () => d[(5 * w + 5) * 4], bgRight = () => d[(5 * w + w - 6) * 4];
  const beforeGap = Math.abs(bgLeft() - bgRight());
  W.enhanceRgba(d, w, h);
  for (let i = 0; i < d.length; i += 4) { assert.equal(d[i], d[i + 1]); assert.equal(d[i + 1], d[i + 2]); assert.equal(d[i + 3], 255); }
  assert.ok(Math.abs(bgLeft() - bgRight()) < beforeGap / 3, `shadow gradient must flatten: ${beforeGap} -> ${Math.abs(bgLeft() - bgRight())}`);
  const vals = Array.from(d).filter((_, i) => i % 4 === 0); assert.ok(Math.min(...vals) <= 40 && Math.max(...vals) >= 215, 'contrast stretched to near full range');
  const ink = d[(0 * w + 60) * 4 + 0]; assert.ok(ink < 100, 'ink pixels end up dark: ' + ink);
});

test('enhanceRgba: flat grey image and tiny images do not crash / produce NaN', () => {
  for (const [w, h] of [[1, 1], [3, 3], [9, 9], [50, 50]]) {
    const d = new Uint8ClampedArray(w * h * 4).fill(128); W.enhanceRgba(d, w, h);
    assert.ok(Array.from(d).every((x) => Number.isFinite(x) && x >= 0 && x <= 255));
  }
});

test('enhanceRgba: a 2.7 megapixel phone photo is processed in well under 2 seconds', () => {
  const w = 1900, h = 1425, d = new Uint8ClampedArray(w * h * 4).fill(190); for (let i = 0; i < d.length; i += 4) d[i + 3] = 255;
  const t0 = Date.now(); W.enhanceRgba(d, w, h); const ms = Date.now() - t0;
  assert.ok(ms < 2000, `took ${ms}ms`);
});
