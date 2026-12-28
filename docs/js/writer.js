/**
 * writer.js - "Writer" tab (Learn hub ka 3rd tab).
 *
 *   1) ✍️ LIKHO   : kitaab dekh kar kaagaz-jaisi saaf jagah mein type karo. LIVE speed (WPM), time, words, chars.
 *   2) 📷 PHOTO   : kitaab ke page ki photo do -> OCR (Tesseract.js, browser mein) se text -> chahe to khud theek karo.
 *   3) 📊 RESULT  : typed ka har WORD photo ke har word se match; net/gross WPM, accuracy, galat/chhoote/fazool words.
 *
 * Saara hisaab WriterCore (writer_core.js) karta hai; ye file sirf UI + OCR + save/history.
 */
const WriterModule = (() => {
  const $ = id => document.getElementById(id);
  const LS_DRAFT = 'vs_writer_draft_v1';
  const LS_HIST = 'vs_writer_hist_v1';
  const TESS_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  const OCR_MAX_SIDE = 1900;

  const S = {
    inited: false, step: 'write', lang: 'en', limitSec: 0,
    meter: null, tick: null, startWall: 0, paused: false, finished: false,
    typed: '', activeMs: 0,
    img: null, rotation: 0, imgName: '',
    src: '', result: null, overrides: new Set(), opts: { ignoreCase: true, ignorePunct: true },
    saved: false, ocrBusy: false,
    ref: '', photoFirst: false,   // ref = kitaab ka text (live jaanch)
  };
  let _liveT = null;
  let _tessPromise = null;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t) => { if (typeof showToast === 'function') showToast(m, t); };
  const fmt = ms => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const countWords = t => (t.trim().match(/\S+/g) || []).length;

  // ───────────────────────── init / steps ─────────────────────────
  function init() {
    if (S.inited) return;
    S.inited = true;
    S.meter = new WriterCore.LiveMeter();
    const area = $('wr-area');
    area.addEventListener('input', _onInput);
    ['paste', 'drop', 'cut'].forEach(ev => area.addEventListener(ev, e => { e.preventDefault(); toast('Copy-paste band hai - khud type karo ✍️', 'warn'); }));
    area.addEventListener('keydown', e => { if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); done(); } });
    document.querySelectorAll('#wr-lang button').forEach(b => b.addEventListener('click', () => setLang(b.dataset.lang)));
    $('wr-limit').addEventListener('change', e => { S.limitSec = parseInt(e.target.value, 10) * 60 || 0; _hint(); });
    $('wr-file').addEventListener('change', e => _pickFile(e.target.files && e.target.files[0]));
    $('wr-cam').addEventListener('change', e => _pickFile(e.target.files && e.target.files[0]));
    const drop = $('wr-drop');
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => _pickFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]));
    const spell = $('wr-spell');
    spell.checked = localStorage.getItem('vs_writer_spell') === '1';
    area.spellcheck = spell.checked;
    spell.addEventListener('change', () => {
      area.spellcheck = spell.checked;
      localStorage.setItem('vs_writer_spell', spell.checked ? '1' : '0');
      const v = area.value; area.value = ''; area.value = v; area.focus();   // browser ko dobara check karne par majboor
    });
    area.addEventListener('scroll', () => { $('wr-hl').scrollTop = area.scrollTop; });
    window.addEventListener('resize', () => _paintLive());
    $('wr-case').addEventListener('change', e => { S.opts.ignoreCase = !e.target.checked; _recompare(); });
    $('wr-punct').addEventListener('change', e => { S.opts.ignorePunct = !e.target.checked; _recompare(); });
    $('wr-diff').addEventListener('click', e => {
      const w = e.target.closest('[data-i]'); if (!w || !w.classList.contains('wrong')) return;
      const i = +w.dataset.i; S.overrides.has(i) ? S.overrides.delete(i) : S.overrides.add(i); _renderResult();
    });
    _restoreDraft();
    _renderHistory();
    _hint();
    S.tick = setInterval(_tick, 400);
  }

  function _setStep(step) {
    S.step = step;
    ['write', 'photo', 'result'].forEach(s => $('wr-step-' + s).classList.toggle('active', s === step));
    $('wr-match').hidden = S.photoFirst; $('wr-live-go').hidden = !S.photoFirst;
    document.querySelectorAll('#wr-steps [data-s]').forEach(d => {
      const order = ['write', 'photo', 'result'];
      d.classList.toggle('on', d.dataset.s === step);
      d.classList.toggle('past', order.indexOf(d.dataset.s) < order.indexOf(step));
    });
    const scr = $('screen-writer'); if (scr) scr.scrollTop = 0;
    $('wr-hist-wrap').hidden = step !== 'write';
  }

  function setLang(lang) {
    S.lang = lang === 'hi' ? 'hi' : 'en';
    document.querySelectorAll('#wr-lang button').forEach(b => b.classList.toggle('on', b.dataset.lang === S.lang));
    const area = $('wr-area'); area.lang = S.lang === 'hi' ? 'hi' : 'en'; area.classList.toggle('hindi', S.lang === 'hi');
    $('wr-ocr-lang').value = S.lang === 'hi' ? 'hin+eng' : 'eng';
  }

  function _hint() {
    $('wr-hint').textContent = S.limitSec
      ? `⏱ ${S.limitSec / 60} min ka timer pehli key se shuru hoga - khatam hote hi apne-aap aage badhega`
      : 'Kitaab dekh kar type karna shuru karo - clock pehli key se chalegi';
  }

  // ───────────────────────── step 1: likho (live speed) ─────────────────────────
  function _onInput() {
    const area = $('wr-area');
    if (S.finished) return;
    if (!S.startWall && area.value.length) S.startWall = Date.now();
    S.meter.key(area.value.length);
    _saveDraft();
    _tick();
    if (S.ref) { clearTimeout(_liveT); _liveT = setTimeout(_paintLive, 180); }
    $('wr-hl').scrollTop = area.scrollTop;
  }

  // ───────────────────────── live jaanch: hari/laal line ─────────────────────────
  function _paintLive() {
    const area = $('wr-area'), hl = $('wr-hl'), bar = $('wr-check');
    if (!area || !hl) return;
    bar.hidden = !S.ref;
    if (!S.ref) { hl.textContent = ''; return; }
    const cs = getComputedStyle(area);
    ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight', 'textAlign', 'wordSpacing']
      .forEach(k => { hl.style[k] = cs[k]; });
    hl.style.width = area.clientWidth + 'px';
    hl.style.height = area.clientHeight + 'px';
    const text = area.value;
    // sirf poore ho chuke words (aakhri word abhi likh rahe hain to baad mein)
    const done = /[\s.,;:!?।]$/.test(text) ? text : text.replace(/\S+$/, '');
    const res = WriterCore.compare(S.ref, done, S.opts);
    const words = [...done.matchAll(/\S+/g)].filter(m => WriterCore.tokenize(m[0], S.opts).length);
    const marks = [];
    let w = 0, skipped = false, ok = 0, bad = 0, lastBad = null, lastType = '';
    for (const it of res.items) {
      if (it.type === 'tail') continue;
      if (it.type === 'missing') { skipped = true; continue; }
      const m = words[w++];
      if (!m) break;
      const good = it.type === 'correct';
      good ? ok++ : bad++;
      if (!good) lastBad = it;
      lastType = it.type;
      marks.push({ at: m.index, len: m[0].length, cls: (good ? 'ok' : 'bad') + (skipped ? ' skip' : '') });
      skipped = false;
    }
    let html = '', pos = 0;
    for (const x of marks) {
      html += esc(text.slice(pos, x.at)) + `<span class="${x.cls}">${esc(text.slice(x.at, x.at + x.len))}</span>`;
      pos = x.at + x.len;
    }
    hl.innerHTML = html + esc(text.slice(pos)) + '\n ';
    hl.scrollTop = area.scrollTop;
    const total = WriterCore.tokenize(S.ref, S.opts).length;
    $('wr-check-count').innerHTML = `<b class="g">✓ ${ok} sahi</b> · <b class="r">✗ ${bad} galat</b> · ${ok + bad}/${total} words`;
    $('wr-check-last').innerHTML = lastBad && lastType !== 'correct'
      ? (lastBad.type === 'wrong' ? `<b class="r">${esc(lastBad.typed)}</b> → <b class="g">${esc(lastBad.src)}</b>` : `<b class="r">${esc(lastBad.typed)}</b> kitaab mein nahi`)
      : '';
  }

  function startPhotoFirst() {
    S.photoFirst = true;
    _setStep('photo');
    $('wr-done-sum').textContent = 'Pehle kitaab ke page ki photo do, phir likhte waqt har word par hari/laal line dikhegi.';
  }
  function startLive() {
    const src = $('wr-src').value;
    if (!src.trim()) { toast('Pehle photo se text padho (ya neeche paste karo)', 'warn'); return; }
    S.ref = src; S.photoFirst = false; S.finished = false;
    _setStep('write');
    _paintLive();
    toast('Live jaanch ON - likhna shuru karo', 'success');
    $('wr-area').focus();
  }
  function sendToPhone() {
    const text = (S.step === 'result' ? S.typed : $('wr-area').value).trim();
    if (!text) { toast('Pehle kuch likho ✍️', 'warn'); return; }
    if (typeof Handoff === 'undefined') { toast('Share load nahi hua, page refresh karein', 'error'); return; }
    Handoff.open({ title: 'Meri likhai', text });
  }

  function _tick() {
    if (!S.inited) return;
    const area = $('wr-area'); if (!area) return;
    const live = S.meter.liveMs(), wpm = S.meter.liveWpm();
    $('wr-wpm').textContent = Math.round(wpm);
    $('wr-words').textContent = countWords(area.value);
    $('wr-chars').textContent = area.value.length;
    $('wr-speedbar').style.width = Math.min(100, (wpm / 80) * 100) + '%';
    $('wr-speedbar').dataset.level = wpm >= 45 ? 'hi' : wpm >= 25 ? 'mid' : 'lo';
    if (S.limitSec && S.startWall && !S.paused && !S.finished) {
      const left = Math.max(0, S.limitSec * 1000 - (Date.now() - S.startWall));
      $('wr-time').textContent = fmt(left);
      $('wr-time').classList.toggle('urgent', left < 30000);
      if (left <= 0 && S.step === 'write') done(true);
    } else {
      $('wr-time').textContent = fmt(live);
      $('wr-time').classList.remove('urgent');
    }
  }

  function togglePause() {
    if (S.finished || !S.meter.started) { toast('Pehle type karna shuru karo', 'warn'); return; }
    S.paused = !S.paused;
    const area = $('wr-area');
    if (S.paused) { S.meter.pause(); area.readOnly = true; }
    else { S.meter.resume(); area.readOnly = false; area.focus(); if (S.limitSec) S.startWall = Date.now() - S.meter.liveMs(); }
    $('wr-pause').textContent = S.paused ? '▶ Resume' : '⏸ Pause';
    $('wr-paper').classList.toggle('paused', S.paused);
  }

  function reset(confirmFirst) {
    if (confirmFirst && $('wr-area').value.trim() && !confirm('Ab tak ka likha hua hat jayega. Naya shuru karein?')) return;
    S.meter.reset(); S.startWall = 0; S.paused = false; S.finished = false; S.typed = ''; S.activeMs = 0;
    S.result = null; S.overrides = new Set(); S.saved = false; S.src = ''; S.ref = ''; S.photoFirst = false;
    const area = $('wr-area'); area.value = ''; area.readOnly = false;
    $('wr-pause').textContent = '⏸ Pause'; $('wr-paper').classList.remove('paused');
    $('wr-src').value = ''; $('wr-ocr-conf').textContent = '';
    try { localStorage.removeItem(LS_DRAFT); } catch (_) {}
    _setStep('write'); _tick(); _paintLive();
  }

  function done(auto) {
    const area = $('wr-area'), typed = area.value;
    if (!typed.trim()) { toast('Pehle kuch type karo ✍️', 'warn'); return; }
    if (S.paused) { S.paused = false; $('wr-paper').classList.remove('paused'); area.readOnly = false; }
    S.finished = true; S.typed = typed; S.activeMs = S.meter.finalMs();
    $('wr-done-sum').textContent = `${countWords(typed)} words · ${Math.round(S.meter.chars / 5 / Math.max(S.activeMs / 60000, 1 / 600))} WPM (gross) · ${fmt(S.activeMs)}`;
    if (S.ref) { $('wr-src').value = S.ref; compare(); return; }   // photo pehle hi di thi
    if (auto) toast('⏱ Time poora! Ab photo do', 'info');
    _setStep('photo');
  }

  function backToWrite() {
    S.finished = false; S.photoFirst = false;
    _setStep('write'); $('wr-area').focus();
  }

  // ───────────────────────── draft / history ─────────────────────────
  let _draftT = null;
  function _saveDraft() {
    clearTimeout(_draftT);
    _draftT = setTimeout(() => { try { localStorage.setItem(LS_DRAFT, JSON.stringify({ t: $('wr-area').value, lang: S.lang, lim: S.limitSec })); } catch (_) {} }, 600);
  }
  function _restoreDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(LS_DRAFT) || 'null');
      if (d && d.t) { $('wr-area').value = d.t; setLang(d.lang); S.limitSec = d.lim || 0; $('wr-limit').value = String((d.lim || 0) / 60); toast('Pichhla draft wapas aaya 📄', 'info'); }
      else setLang('en');
    } catch (_) { setLang('en'); }
  }
  function _history() { try { return JSON.parse(localStorage.getItem(LS_HIST) || '[]'); } catch (_) { return []; } }
  function _pushHistory(st) {
    const h = _history(); h.unshift({ ts: Date.now(), net: st.netWpm, gross: st.grossWpm, acc: st.accuracy, words: st.typedWords, sec: st.activeSec, lang: S.lang });
    try { localStorage.setItem(LS_HIST, JSON.stringify(h.slice(0, 30))); } catch (_) {}
    _renderHistory();
  }
  function _renderHistory() {
    const h = _history(), box = $('wr-hist');
    if (!h.length) { box.innerHTML = '<div class="wr-empty">Abhi koi session nahi - pehla likhkar dekho ✍️</div>'; return; }
    const best = Math.max(...h.map(x => x.net), 1);
    box.innerHTML = h.slice(0, 8).map(x => `
      <div class="wr-hrow"><span class="wr-hd">${new Date(x.ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</span>
        <span class="wr-hbar"><i style="width:${Math.max(6, (x.net / best) * 100)}%"></i></span>
        <b>${x.net} <small>WPM</small></b><span class="wr-hacc">${x.acc}%</span></div>`).join('');
  }

  // ───────────────────────── step 2: photo + OCR ─────────────────────────
  // File input (Gallery/Camera) aur "Phone se lo" (QR se seedhi dataURL)
  // dono isi ek jagah se image set karte hain.
  function _setImageFromSrc(src, name) {
    const img = new Image();
    img.onload = () => { S.img = img; S.rotation = 0; S.imgName = name || 'photo'; _drawPreview(); $('wr-ocr-go').disabled = false; };
    img.onerror = () => toast('Ye photo khul nahi paayi - dusri try karo', 'error');
    img.src = src;
  }
  function _pickFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast('Sirf image (photo) chuno', 'warn'); return; }
    if (file.size > 15 * 1024 * 1024) { toast('Photo bahut badi hai (15MB se kam)', 'warn'); return; }
    _setImageFromSrc(URL.createObjectURL(file), file.name);
  }

  /* 📲 "Phone se lo": QR scan karke phone se photo ya text seedha yahan -
     photo aaye to normal gallery/camera jaisi hi preview + OCR chalega,
     text aaye to seedha "kitaab ka text" box mein bhar jaata hai. */
  function receiveFromPhone() {
    if (typeof Handoff === 'undefined' || !Handoff.receive) { toast('Share load nahi hua, page refresh karein', 'error'); return; }
    Handoff.receive({
      onImage: dataUrl => { _setImageFromSrc(dataUrl, 'phone-photo.jpg'); toast('📲 Phone se photo aa gayi', 'success'); },
      onText: text => {
        $('wr-src').value = text;
        toast(`📲 Phone se ${countWords(text)} words aaye`, 'success');
        $('wr-src').focus();
      },
    });
  }

  /** photo ko (rotation ke saath) canvas par, lambi taraf maxSide tak */
  function _renderCanvas(maxSide) {
    const img = S.img, rot = S.rotation % 360, swap = rot === 90 || rot === 270;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const scale = Math.min(1, maxSide / Math.max(iw, ih));
    const w = Math.round(iw * scale), h = Math.round(ih * scale);
    const c = document.createElement('canvas'); c.width = swap ? h : w; c.height = swap ? w : h;
    const g = c.getContext('2d'); g.translate(c.width / 2, c.height / 2); g.rotate(rot * Math.PI / 180); g.drawImage(img, -w / 2, -h / 2, w, h);
    return c;
  }
  function _drawPreview() {
    if (!S.img) return;
    const c = _renderCanvas(900), p = $('wr-preview');
    p.width = c.width; p.height = c.height; p.getContext('2d').drawImage(c, 0, 0);
    $('wr-drop').classList.add('has');
  }
  function rotate(dir) { if (!S.img) return; S.rotation = (S.rotation + (dir > 0 ? 90 : 270)) % 360; _drawPreview(); }

  function _loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (_tessPromise) return _tessPromise;
    _tessPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script'); s.src = TESS_URL; s.async = true;
      const t = setTimeout(() => { reject(new Error('timeout')); }, 30000);
      s.onload = () => { clearTimeout(t); window.Tesseract ? resolve(window.Tesseract) : reject(new Error('missing')); };
      s.onerror = () => { clearTimeout(t); reject(new Error('network')); };
      document.head.appendChild(s);
    }).catch(e => { _tessPromise = null; throw e; });
    return _tessPromise;
  }

  function _progress(p, text) {
    const box = $('wr-ocr-progress'); box.hidden = false;
    box.querySelector('i').style.width = Math.round(p * 100) + '%';
    box.querySelector('span').textContent = text;
  }

  async function _aiOcr() {
    const lang = $('wr-ocr-lang').value || 'eng';
    const image = _renderCanvas(1800).toDataURL('image/jpeg', 0.85);
    const r = await fetch(VS_CONFIG.API + '/api/ai/ocr', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ image, lang: lang === 'hin' ? 'hi' : lang === 'hin+eng' ? 'mix' : 'en' }),
    });
    const d = await r.json().catch(() => ({}));
    if (!d.success) throw new Error(d.message || 'AI available nahi');
    return WriterCore.cleanOcr(d.text || '');
  }

  function _ocrDone(text, note) {
    $('wr-src').value = text;
    $('wr-ocr-conf').textContent = text ? note : '';
    _progress(1, text ? 'Ho gaya ✅' : 'Text nahi mila');
    if (!text) toast('Photo se text nahi mila - seedha aur roshni mein photo lo', 'warn');
    else toast(`${countWords(text)} words mile`, 'success');
  }

  async function runOcr() {
    if (S.ocrBusy) return;
    if (!S.img) { toast('Pehle photo chuno', 'warn'); return; }
    S.ocrBusy = true; $('wr-ocr-go').disabled = true;
    $('wr-engine').textContent = '';
    try {
      if (typeof token !== 'undefined' && token) {
        try {
          _progress(0.4, '✨ AI photo padh raha hai…');
          _ocrDone(await _aiOcr(), '✨ AI ne padha - ek nazar daal lein');
          return;
        } catch (e) { $('wr-engine').textContent = `AI nahi chala (${e.message}) - phone wala OCR chala rahe hain.`; }
      } else $('wr-engine').textContent = '💡 Login karne par AI se kaafi zyada sahi text milta hai.';
      _progress(0.02, 'OCR engine load ho raha hai…');
      const T = await _loadTesseract();
      const c = _renderCanvas(OCR_MAX_SIDE), g = c.getContext('2d');
      const id = g.getImageData(0, 0, c.width, c.height);
      WriterCore.enhanceRgba(id.data, c.width, c.height);            // parchhai hatao + contrast badhao
      g.putImageData(id, 0, 0);
      const lang = $('wr-ocr-lang').value || 'eng';
      const res = await T.recognize(c, lang, {
        logger: m => {
          if (m && typeof m.progress === 'number') {
            const label = /load|init/.test(m.status || '') ? 'Language data load ho raha hai…' : 'Text padha ja raha hai…';
            _progress(0.05 + m.progress * 0.93, `${label} ${Math.round(m.progress * 100)}%`);
          }
        },
      });
      _ocrDone(WriterCore.cleanOcr(res.data.text || ''), `OCR bharosa ~${Math.round(res.data.confidence || 0)}% - galti dikhe to neeche theek kar lo`);
    } catch (e) {
      _progress(0, '');
      $('wr-ocr-progress').hidden = true;
      toast(e && /network|timeout|missing/.test(e.message) ? 'OCR load nahi hua (internet?) - kitaab ka text neeche khud paste kar do' : 'OCR fail hua - dobara try karo ya text khud paste karo', 'error');
    } finally { S.ocrBusy = false; $('wr-ocr-go').disabled = !S.img; }
  }

  // ───────────────────────── step 3: compare + result ─────────────────────────
  function compare() {
    const src = $('wr-src').value;
    if (!src.trim()) { toast('Kitaab ka text chahiye - photo se padho ya paste karo', 'warn'); return; }
    S.src = src; S.overrides = new Set(); S.saved = false;
    S.result = WriterCore.compare(S.src, S.typed, S.opts);
    _renderResult(); _setStep('result');
    const st = WriterCore.stats(S.result, S.typed, S.activeMs, S.overrides);
    // HubModule `const` hai (window property nahi) - isliye window.HubModule nahi, typeof se check
    if (!S.saved) { S.saved = true; _pushHistory(st); _saveToServer(st); if (typeof HubModule !== 'undefined') HubModule.noteActivity('writer', { net: st.netWpm, acc: st.accuracy }); }
  }
  function _recompare() { if (S.step !== 'result' || !S.typed) return; S.result = WriterCore.compare(S.src, S.typed, S.opts); S.overrides = new Set(); _renderResult(); }

  function _renderResult() {
    const r = S.result; if (!r) return;
    const st = WriterCore.stats(r, S.typed, S.activeMs, S.overrides), g = WriterCore.grade(st.accuracy, st.netWpm);
    $('wr-r-net').textContent = st.netWpm; $('wr-r-acc').textContent = st.accuracy + '%';
    $('wr-r-grade').textContent = `${g.emoji} ${g.label}`;
    $('wr-r-gross').textContent = st.grossWpm; $('wr-r-time').textContent = fmt(S.activeMs);
    $('wr-r-ok').textContent = st.correct; $('wr-r-bad').textContent = st.wrong; $('wr-r-miss').textContent = st.missing; $('wr-r-extra').textContent = st.extra;
    $('wr-r-cov').textContent = st.coverage + '%';
    $('wr-ring').style.setProperty('--p', Math.max(0, Math.min(100, st.accuracy)));
    const tips = [];
    if (st.nearWrong) tips.push(`💡 ${st.nearWrong} galat word bilkul milte-julte hain - OCR ki galti ho sakti hai. Laal word par tap karke "sahi" mark karo.`);
    if (r.tailMissing) tips.push(`ℹ️ Kitaab ke ${r.tailMissing} aakhri words aapne type hi nahi kiye - unhe galti nahi ginta.`);
    if (r.truncated) tips.push('⚠️ Text bahut lamba tha - pehle 2500 words hi match hue.');
    $('wr-r-tips').innerHTML = tips.map(t => `<p>${esc(t)}</p>`).join('');
    let html = '', tailShown = false;
    r.items.forEach((it, i) => {
      if (it.type === 'correct') html += `<span class="wr-w ok">${esc(it.typed)}</span> `;
      else if (it.type === 'wrong') {
        const ov = S.overrides.has(i);
        html += `<span class="wr-w wrong${it.near ? ' near' : ''}${ov ? ' ov' : ''}" data-i="${i}" title="Tap: sahi/galat badlo">${ov ? '✓ ' : ''}<s>${esc(it.typed)}</s><em>${esc(it.src)}</em></span> `;
      } else if (it.type === 'missing') html += `<span class="wr-w miss" title="Aapne ye word chhod diya">${esc(it.src)}</span> `;
      else if (it.type === 'extra') html += `<span class="wr-w extra" title="Kitaab mein nahi hai">${esc(it.typed)}</span> `;
      else if (it.type === 'tail' && !tailShown) { tailShown = true; html += `<span class="wr-w tail">… ${r.tailMissing} words type nahi hue</span>`; }
    });
    $('wr-diff').innerHTML = html || '<div class="wr-empty">Kuch match karne ko nahi mila</div>';
  }

  function summaryText() {
    const st = WriterCore.stats(S.result, S.typed, S.activeMs, S.overrides);
    return `✍️ VidyaSagar Writer\n⚡ ${st.netWpm} WPM (net) · 🎯 ${st.accuracy}% accuracy\n✅ ${st.correct} sahi · ❌ ${st.wrong} galat · ➖ ${st.missing} chhoote · ➕ ${st.extra} extra\n⏱ ${fmt(S.activeMs)}`;
  }
  async function share() {
    if (!S.result) return;
    const text = summaryText();
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text); toast('Result copy ho gaya 📋', 'success');
    } catch (_) { toast('Copy nahi ho paya', 'warn'); }
  }

  function _saveToServer(st) {
    if (typeof token === 'undefined' || !token || typeof apiFetch !== 'function') return;
    apiFetch('/api/typing/save', {
      method: 'POST',
      body: JSON.stringify({
        examId: 'writer-practice', examName: 'Writer Practice', language: S.lang === 'hi' ? 'hindi' : 'english',
        wpm: st.netWpm, netWpm: st.netWpm, accuracy: Math.round(st.accuracy), errors: st.wrong + st.missing + st.extra,
        keystrokes: st.typedChars, timeTaken: st.activeSec, passed: st.accuracy >= 90,
      }),
    }).then(() => { $('wr-save-msg').textContent = '✅ History mein save ho gaya'; })
      .catch(() => { $('wr-save-msg').textContent = 'Local history mein save hua (server save nahi hua)'; });
  }

  function toggleFocus() {
    const on = !document.getElementById('app').classList.contains('wr-focus');
    document.getElementById('app').classList.toggle('wr-focus', on);
    $('wr-focus-btn').textContent = on ? '↩ Bahar' : '🎯 Focus';
    if (on) $('wr-area').focus();
  }

  function pasteSource() { $('wr-src').focus(); $('wr-src').scrollIntoView({ block: 'center' }); }

  function onShow() { init(); _tick(); }
  function onHide() { if (document.getElementById('app').classList.contains('wr-focus')) toggleFocus(); }

  return {
    init, onShow, onHide, setLang, done, reset, togglePause, backToWrite, rotate, runOcr, compare, share, toggleFocus, pasteSource,
    startPhotoFirst, startLive, sendToPhone, receiveFromPhone,
    goPhoto: () => { if (S.typed) _setStep('photo'); else done(); },
    editSource: () => _setStep('photo'),
    _state: () => S,
  };
})();
