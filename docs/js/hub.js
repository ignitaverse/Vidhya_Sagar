/**
 * hub.js - Navigation + Explore layer (v4 UI).
 *
 * Pehle: 5 alag bottom-tabs (Home/Quiz/Typing/Games/Player) + top bar mein bikhre buttons.
 * Ab:   Home · Learn (Quiz | Typing | Writer ek hub mein) · Watch · Play · Me
 *   - NAV_GROUP: purane switchTab('quiz'/'typing'/'writer') calls waise hi chalte hain, bas nav mein "Learn" highlight hota hai.
 *   - Learn seg-bar: Quiz / Typing / Writer ke beech ek tap mein.
 *   - Universal Search (Ctrl+K ya 🔍): features, quiz subjects, typing exams, videos - sab ek jagah.
 *   - Home dashboard: "Wahin se shuru karo" rail, streak aur daily goal (localStorage).
 */
window.NAV_GROUP = { home: 'home', quiz: 'learn', typing: 'learn', writer: 'learn', player: 'player', games: 'games', premium: 'premium' };

const HubModule = (() => {
  const LEARN = [
    { id: 'quiz', icon: '📝', label: 'Quiz' },
    { id: 'typing', icon: '⌨️', label: 'Typing' },
    { id: 'writer', icon: '✍️', label: 'Writer', badge: 'NEW' },
  ];
  const LS_LAST = 'vs_last_learn', LS_ACT = 'vs_activity_v1', LS_STREAK = 'vs_streak_v1', LS_DAILY = 'vs_daily_v1';
  const DAILY_GOAL = 3;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const today = () => new Date().toISOString().slice(0, 10);

  // ───────────────────────── Learn hub (seg bar) ─────────────────────────
  function renderSegs() {
    document.querySelectorAll('.v4-seg-slot').forEach(slot => {
      const active = slot.dataset.active;
      slot.innerHTML = `<div class="v4-seg" role="tablist" aria-label="Learn">${LEARN.map(t =>
        `<button role="tab" aria-selected="${t.id === active}" class="${t.id === active ? 'on' : ''}" onclick="HubModule.goLearn('${t.id}')"><i>${t.icon}</i>${t.label}${t.badge ? `<u>${t.badge}</u>` : ''}</button>`).join('')}</div>`;
    });
  }
  function goLearn(tab) { if (LEARN.some(t => t.id === tab)) switchTab(tab); }
  function openLearn() {
    const last = lsGet(LS_LAST, 'quiz');
    switchTab(LEARN.some(t => t.id === last) ? last : 'quiz');
  }
  function openMe() { const a = $('top-avatar'); if (a) a.click(); }

  /** app.js ka switchTab har tab-badlav par ise bulata hai */
  function onTab(tab) {
    if (LEARN.some(t => t.id === tab)) lsSet(LS_LAST, tab);
    if (typeof WriterModule !== 'undefined') { tab === 'writer' ? WriterModule.onShow() : WriterModule.onHide(); }
    if (tab === 'home') renderHome();
  }

  // ───────────────────────── activity / streak / daily goal ─────────────────────────
  function noteActivity(kind, data) {
    const act = lsGet(LS_ACT, {});
    act[kind] = Object.assign({ ts: Date.now() }, data || {});
    lsSet(LS_ACT, act);
    const t = today(), st = lsGet(LS_STREAK, { last: '', n: 0 });
    if (st.last !== t) {
      const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
      st.n = st.last === y ? st.n + 1 : 1; st.last = t; lsSet(LS_STREAK, st);
    }
    const d = lsGet(LS_DAILY, { date: t, n: 0 });
    if (d.date !== t) { d.date = t; d.n = 0; }
    d.n++; lsSet(LS_DAILY, d);
    renderHome();
  }

  function _greeting() {
    const h = new Date().getHours(), part = h < 5 ? 'Shubh raatri' : h < 12 ? 'Suprabhat' : h < 17 ? 'Namaste' : 'Shubh sandhya';
    let name = '';
    try { name = (typeof userData !== 'undefined' && userData && (userData.name || userData.username)) || ''; } catch (_) {}   // app.js ka logged-in user `userData` hai
    return `${part}${name ? ', ' + esc(String(name).split(' ')[0]) : ''} 👋`;
  }

  function renderHome() {
    const hello = $('v4-hello'); if (!hello) return;
    hello.innerHTML = _greeting();
    const st = lsGet(LS_STREAK, { last: '', n: 0 }), t = today(), y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    const live = st.last === t || st.last === y ? st.n : 0;
    $('v4-streak-n').textContent = live;
    $('v4-streak').classList.toggle('on', live > 0);
    const d = lsGet(LS_DAILY, { date: t, n: 0 }), done = d.date === t ? d.n : 0;
    $('v4-goal').innerHTML = `🎯 Aaj <b>${Math.min(done, DAILY_GOAL)}/${DAILY_GOAL}</b>${done >= DAILY_GOAL ? ' ✅' : ''}`;

    const act = lsGet(LS_ACT, {}), cards = [];
    const ago = ts => { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'abhi' : m < 60 ? `${m} min pehle` : m < 1440 ? `${Math.round(m / 60)} ghante pehle` : `${Math.round(m / 1440)} din pehle`; };
    if (act.writer) cards.push({ c: 't-write', i: '✍️', b: 'Writer', s: `${act.writer.net} WPM · ${act.writer.acc}% · ${ago(act.writer.ts)}`, go: "HubModule.goLearn('writer')" });
    if (act.typing) cards.push({ c: 't-type', i: '⌨️', b: act.typing.exam ? esc(act.typing.exam) : 'Typing', s: `${act.typing.wpm} WPM · ${act.typing.acc}% · ${ago(act.typing.ts)}`, go: "HubModule.goLearn('typing')" });
    if (act.quiz) cards.push({ c: 't-quiz', i: '📝', b: act.quiz.subject ? esc(act.quiz.subject) : 'Quiz', s: `${act.quiz.score}/${act.quiz.total} sahi · ${ago(act.quiz.ts)}`, go: "HubModule.goLearn('quiz')" });
    if (act.watch) cards.push({ c: 't-watch', i: '🎬', b: esc(act.watch.title || 'Video'), s: `Dekhna jaari rakho · ${ago(act.watch.ts)}`, go: `HubModule.resumeWatch()` });
    if (!cards.length) cards.push(
      { c: 't-write', i: '✍️', b: 'Writer try karo', s: 'Kitaab dekh kar likho, photo se match', go: "HubModule.goLearn('writer')" },
      { c: 't-type', i: '⌨️', b: 'Typing test', s: 'WPM naapo, exam ki taiyari', go: "HubModule.goLearn('typing')" },
      { c: 't-quiz', i: '📝', b: 'Quiz khelo', s: 'Subject chuno, practice karo', go: "HubModule.goLearn('quiz')" });
    $('v4-continue').innerHTML = cards.map(x => `<button class="v4-card ${x.c}" onclick="${x.go}"><i>${x.i}</i><b>${x.b}</b><span>${x.s}</span></button>`).join('');
    renderExtras();
  }

  // ── Home ke naye hisse: vishay, suvichar, aaj ka kota ──
  const QUOTES = [
    'Roz ka ek panna, saal bhar mein ek poori kitaab.',
    'Jo sawaal aaj mushkil lagta hai, wahi kal aapki taakat banta hai.',
    'Samundar boond-boond se bharta hai, safalta bhi.',
    'Dheere chalo, par roz chalo.',
    'Galti is baat ka saboot hai ki aap koshish kar rahe ho.',
    'Kitaab band karne ke baad jo yaad rahe, wahi asli padhai hai.',
    'Tez hona zaroori nahi, tikna zaroori hai.',
    'Jigyasa hi sabse pehla guru hai.',
    'Aaj ka thoda abhyas, result wale din ka bada sukoon.',
    'Mobile haath mein hai to use seekhne ka auzaar banao.',
  ];
  let _quotaAt = 0, _homeSubj = null;
  async function renderExtras() {
    const q = $('os-quote-text');
    if (q) q.textContent = QUOTES[Math.floor((Date.now() + 19800000) / 864e5) % QUOTES.length];
    if (typeof Premium !== 'undefined' && Date.now() - _quotaAt > 15000) { _quotaAt = Date.now(); Premium.refreshQuota(); }
    const box = $('os-subjects');
    if (!box || box.childElementCount) return;
    try {
      _homeSubj = _homeSubj || (await (await fetch('data/subjects.json')).json()).subjects;
      if (box.childElementCount) return;
      box.innerHTML = _homeSubj.map(s => `<button class="os-subj os-tilt" data-subj="${esc(s.id)}"><i>${s.emoji}</i><b>${esc(s.name)}</b></button>`).join('');
      box.addEventListener('click', e => {
        const b = e.target.closest('[data-subj]'); if (!b) return;
        const sub = _homeSubj.find(x => x.id === b.dataset.subj);
        if (sub && typeof QuizModule !== 'undefined') { switchTab('quiz'); QuizModule.openCategory(sub); }
      });
    } catch (_) {}
  }
  function askAI(text) {
    if (typeof openAIChat === 'function') openAIChat();
    setTimeout(() => { const i = $('ai-inp'); if (i) { i.value = text; i.dispatchEvent(new Event('input')); i.focus(); } }, 320);
  }

  async function resumeWatch() {
    const a = lsGet(LS_ACT, {}).watch;
    switchTab('player');
    if (a && a.title && typeof PlayerModule !== 'undefined') { try { await PlayerModule.loadCatalog(a.title); await PlayerModule.playTitle(a.title); } catch (_) {} }
  }

  // ───────────────────────── Universal Search ─────────────────────────
  const FEATURES = [
    { icon: '📝', t: 'Quiz Practice', h: 'Subjects · states', kw: 'quiz mcq practice test question gk', run: () => goLearn('quiz') },
    { icon: '⌨️', t: 'Typing Exams', h: 'SSC · Railway · Court…', kw: 'typing wpm speed exam hindi english', run: () => goLearn('typing') },
    { icon: '✍️', t: 'Writer (kitaab se likho)', h: 'Photo se match + live speed', kw: 'writer likho book kitab ocr photo practice copy', run: () => goLearn('writer') },
    { icon: '👑', t: 'Premium', h: 'Wood · Diamond · Elite', kw: 'premium plan gift card buy unlimited download theme', run: () => switchTab('premium') },
    { icon: '🎬', t: 'Watch', h: 'Fast web player', kw: 'watch video player movie series', run: () => switchTab('player') },
    { icon: '🎮', t: 'Games', h: 'Solo · Online · Ranks', kw: 'game play ludo number word', run: () => switchTab('games') },
    { icon: '🤖', t: 'AI Study Buddy', h: 'Kuch bhi poochho', kw: 'ai chat buddy help doubt', run: () => { if (typeof openChatList === 'function') openChatList(); } },
    { icon: '👤', t: 'Mera Profile', h: 'Settings · friends', kw: 'profile me account settings theme', run: openMe },
    { icon: '🔔', t: 'Notifications', h: '', kw: 'notification alert bell', run: () => { const b = $('btn-notif'); if (b) b.click(); } },
  ];
  let _subjects = null, _exams = null, _sel = 0, _items = [], _vidT = null, _vidSeq = 0;

  async function _ensureIndex() {
    if (_subjects === null) {
      _subjects = [];
      try { const r = await fetch('data/subjects.json'); const d = await r.json(); _subjects = d.subjects || []; } catch (_) {}
    }
    if (_exams === null) {
      _exams = [];
      try { const d = await apiFetch('/api/typing/exams'); _exams = d.exams || []; } catch (_) {}
    }
  }

  const _match = (q, ...fields) => { const hay = fields.join(' ').toLowerCase(); return q.split(/\s+/).every(w => hay.includes(w)); };

  // FEATURE (ask): "Owner Panel" ka settings-row ab hamesha chhupa rehta hai
  // (kisi ko bhi nahi dikhta) - sirf yahi EXACT shabd Search (🔍) mein likhne
  // se wo option dikhta hai. Click karne par OwnerModule.openPanel() khud
  // apna "Secret Enter Karein" prompt dikhata hai - ye sirf us darwaze ko
  // dhundne ka tareeka hai, asli taala wahi (backend-verified) secret hai.
  // Badalna ho to bas yahi line edit karein.
  const SECRET_TRIGGER = 'sagarowner';

  function _build(q) {
    q = q.trim().toLowerCase();
    const out = [];
    if (q && q === SECRET_TRIGGER) return [{ g: '🔑 Hidden', icon: '🔑', t: 'Owner Panel', h: 'Tap karke secret code daalein', run: () => OwnerModule.openPanel() }];
    FEATURES.forEach(f => { if (!q || _match(q, f.t, f.kw)) out.push({ g: 'Features', icon: f.icon, t: f.t, h: f.h, run: f.run }); });
    if (q) {
      (_subjects || []).forEach(s => { if (_match(q, s.name, s.id, s.emoji)) out.push({ g: 'Quiz subjects', icon: s.emoji || '📘', t: s.name, h: `${s.count || ''} questions`, run: () => { goLearn('quiz'); setTimeout(() => QuizModule.openCategory(s), 60); } }); });
      (_exams || []).forEach(e => { if (_match(q, e.name, e.examId, e.category || '')) out.push({ g: 'Typing exams', icon: e.emoji || '⌨️', t: e.name, h: `${e.minWpm || ''} WPM · ${e.timeMins || ''} min`, run: () => { goLearn('typing'); setTimeout(() => TypingModule.openExamDetail(e.examId), 60); } }); });
    }
    return out.slice(0, 40);
  }

  function _render() {
    const list = $('v4-pal-list'); if (!list) return;
    if (!_items.length) { list.innerHTML = '<div class="v4-pal-empty">Kuch nahi mila 🤔 - dusra shabd try karo</div>'; return; }
    _sel = Math.min(_sel, _items.length - 1);
    let last = '', html = '';
    _items.forEach((it, i) => {
      if (it.g !== last) { last = it.g; html += `<div class="v4-pal-g">${esc(it.g)}</div>`; }
      html += `<button class="v4-pal-it${i === _sel ? ' sel' : ''}" data-i="${i}"><i>${esc(it.icon)}</i><span><b>${esc(it.t)}</b>${it.h ? `<em>${esc(it.h)}</em>` : ''}</span></button>`;
    });
    list.innerHTML = html;
    const s = list.querySelector('.sel'); if (s && s.scrollIntoView) s.scrollIntoView({ block: 'nearest' });
  }

  async function _onType() {
    const q = $('v4-pal-inp').value;
    _items = _build(q); _sel = 0; _render();
    clearTimeout(_vidT);
    if (q.trim().length >= 2 && typeof VS_CONFIG !== 'undefined' && VS_CONFIG.WATCH_API) {
      const seq = ++_vidSeq;
      _vidT = setTimeout(async () => {
        try {
          const r = await fetch(`${VS_CONFIG.WATCH_API}/api/catalog?q=${encodeURIComponent(q.trim())}&limit=6`);
          const d = await r.json();
          if (seq !== _vidSeq || !d.success) return;
          const vids = (d.items || []).map(v => ({ g: 'Videos', icon: '🎬', t: v.name, h: v.duration_seconds ? `${Math.round(v.duration_seconds / 60)} min` : '', run: async () => { switchTab('player'); try { await PlayerModule.loadCatalog(v.name); await PlayerModule.playTitle(v.name); } catch (_) {} } }));
          _items = _items.filter(i => i.g !== 'Videos').concat(vids); _render();
        } catch (_) {}
      }, 280);
    }
  }

  function openSearch() {
    const pal = $('v4-palette'); if (!pal) return;
    pal.classList.remove('hidden'); document.body.classList.add('v4-pal-open');
    const inp = $('v4-pal-inp'); inp.value = ''; _items = _build(''); _sel = 0; _render();
    setTimeout(() => inp.focus(), 30);
    _ensureIndex().then(() => { if (!pal.classList.contains('hidden')) _onType(); });
  }
  function closeSearch() { const p = $('v4-palette'); if (p) p.classList.add('hidden'); document.body.classList.remove('v4-pal-open'); }
  function _choose(i) { const it = _items[i]; if (!it) return; closeSearch(); try { it.run(); } catch (e) { console.error(e); } }

  function _bind() {
    const inp = $('v4-pal-inp'); if (!inp) return;
    inp.addEventListener('input', _onType);
    $('v4-pal-list').addEventListener('click', e => { const b = e.target.closest('.v4-pal-it'); if (b) _choose(+b.dataset.i); });
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); _sel = Math.min(_items.length - 1, _sel + 1); _render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); _sel = Math.max(0, _sel - 1); _render(); }
      else if (e.key === 'Enter') { e.preventDefault(); _choose(_sel); }
    });
    document.addEventListener('keydown', e => {
      const open = !$('v4-palette').classList.contains('hidden');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open ? closeSearch() : openSearch(); }
      else if (e.key === 'Escape' && open) closeSearch();
      else if (e.key === '/' && !open && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) { e.preventDefault(); openSearch(); }
    });
  }

  // top-bar avatar ka emoji/photo nav ke "Me" mein bhi dikhe
  function _mirrorAvatar() {
    const src = $('top-avatar'), dst = $('nav-me-ico'); if (!src || !dst || typeof MutationObserver === 'undefined') return;
    const sync = () => { const html = src.innerHTML.trim(); if (html) dst.innerHTML = html; };
    new MutationObserver(sync).observe(src, { childList: true, characterData: true, subtree: true, attributes: true }); sync();
  }

  let _inited = false;
  function init() { if (_inited) return; _inited = true; renderSegs(); _bind(); _mirrorAvatar(); renderHome(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  return { openLearn, goLearn, openMe, onTab, askAI, renderSegs, renderHome, noteActivity, openSearch, closeSearch, resumeWatch, _build, _ensureIndex };
})();
