/* ═══════════════════════════════════════════════════════════════
   Watch tab ka "Recent" 3D ghoomta ring: swipe karo to aage wale
   peeche ja kar chhup jaate hain aur ghoom kar phir saamne aate hain.
   Har video kahan tak dekhi, ye bhi yaad (resume).
═══════════════════════════════════════════════════════════════ */
const RecentRing = (() => {
  const KEY = 'vs_recent_watch', MAX = 20, STEP = 40;   // degree per card
  const $ = id => document.getElementById(id);
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let pos = 0, auto = 0, drag = null, moved = false, slots = [];
  const list = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (_) { return []; } };
  const save = l => { try { localStorage.setItem(KEY, JSON.stringify(l.slice(0, MAX))); } catch (_) {} };
  const get = title => list().find(x => x.t === title) || null;

  function add(title, thumbId) {
    if (!title) return;
    const l = list(), old = l.find(x => x.t === title);
    const item = { t: title, th: thumbId || old?.th || '', at: Date.now(), pos: old?.pos || 0, dur: old?.dur || 0 };
    save([item, ...l.filter(x => x.t !== title)]);
    pos = 0; render();
  }
  function progress(title, at, dur) {
    const l = list(), x = l.find(i => i.t === title);
    if (!x || !dur) return;
    x.pos = at > dur - 20 ? 0 : Math.floor(at); x.dur = Math.floor(dur);
    save(l);
  }

  const thumb = id => id ? `${String(VS_CONFIG.WATCH_API || '').replace(/\/$/, '')}/api/thumbnail?id=${encodeURIComponent(id)}` : '';
  function render() {
    const box = $('rc-box'), ring = $('rc-ring');
    if (!box || !ring) return;
    const l = list();
    box.classList.toggle('hidden', !l.length);
    if (!l.length) return;
    // 1 item: sthir. 2+: ring bharne ke liye dohrayein, taaki peeche se ghoom kar aaye
    let items = l.slice();
    if (l.length > 1) while (items.length < 9) items = items.concat(l);
    ring.innerHTML = items.map((x, i) => `<div class="rc-card" data-i="${i}" data-title="${escapeHtml(x.t)}" role="button" tabindex="0" aria-label="${escapeHtml(x.t)}">
      <div class="rc-thumb">🎬${x.th ? `<img src="${escapeHtml(thumb(x.th))}" alt="" loading="lazy" draggable="false" onerror="this.remove()">` : ''}${x.pos && x.dur ? `<i style="width:${Math.round((100 * x.pos) / x.dur)}%"></i>` : ''}</div>
      <div class="rc-name">${escapeHtml(x.t)}</div></div>`).join('');
    slots = [...ring.children];
    place();
    spin();
  }
  function offset(i) {
    const n = slots.length;
    let o = (((i - pos) % n) + n) % n;
    return o > n / 2 ? o - n : o;
  }
  function place() {
    const R = 210;
    slots.forEach((el, i) => {
      const a = offset(i) * STEP, c = Math.cos((a * Math.PI) / 180), show = Math.abs(a) < 130;
      el.style.transform = `translateZ(${-R}px) rotateY(${a}deg) translateZ(${R}px)`;
      el.style.opacity = show ? String(Math.max(0, 0.15 + 0.85 * c)) : '0';
      el.style.zIndex = String(Math.round(100 + c * 100));
      el.style.pointerEvents = Math.abs(a) <= 60 ? 'auto' : 'none';
      el.tabIndex = Math.abs(a) <= 60 ? 0 : -1;
    });
  }
  function go(d) { pos = Math.round(pos + d); place(); spin(); }
  function spin() {
    clearInterval(auto);
    if (calm.matches || slots.length < 2) return;
    auto = setInterval(() => {
      if (!drag && !document.hidden && $('screen-player')?.classList.contains('active') && $('pl-modal')?.classList.contains('hidden')) { pos = Math.round(pos) + 1; place(); }
    }, 3500);
  }
  async function open(title) {
    if (typeof PlayerModule === 'undefined') return;
    await PlayerModule.playRecent(title);
  }

  function init() {
    const stage = $('rc-stage');
    if (!stage) return;
    stage.addEventListener('pointerdown', e => {
      if (slots.length < 2) return;
      drag = { x: e.clientX, start: pos, last: e.clientX, v: 0, t: performance.now() }; moved = false;
    });
    stage.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, now = performance.now();
      if (!moved && Math.abs(dx) > 6) { moved = true; stage.classList.add('drag'); stage.setPointerCapture?.(e.pointerId); }
      if (!moved) return;
      drag.v = (e.clientX - drag.last) / Math.max(1, now - drag.t); drag.last = e.clientX; drag.t = now;
      pos = drag.start - dx / 90; place();
    });
    const end = () => {
      if (!drag) return;
      stage.classList.remove('drag');
      if (moved) pos = Math.round(pos - Math.max(-3, Math.min(3, drag.v * 2.2)));
      drag = null; place(); spin();
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('click', e => {
      if (moved) { moved = false; return; }
      const c = e.target.closest('.rc-card');
      if (!c) return;
      const o = offset(Number(c.dataset.i));
      if (Math.abs(o) < 0.5) open(c.dataset.title); else go(o);
    });
    stage.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Enter') { const c = e.target.closest('.rc-card'); if (c) open(c.dataset.title); }
    });
    stage.addEventListener('wheel', e => { if (Math.abs(e.deltaX) > 20) { e.preventDefault(); go(Math.sign(e.deltaX)); } }, { passive: false });
    document.querySelectorAll('[data-rc]').forEach(b => b.addEventListener('click', () => go(Number(b.dataset.rc))));
    render();
  }
  document.addEventListener('DOMContentLoaded', init);
  return { add, progress, get, render };
})();
window.RecentRing = RecentRing;
