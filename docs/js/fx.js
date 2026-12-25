/* ═══════════════════════════════════════════════════════════════
   Ocean effects: 3D lehrein (canvas), 3D card tilt, scroll par kinaron
   ki chamak, aur home par "gehrai" meter.
═══════════════════════════════════════════════════════════════ */
const OceanFx = (() => {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const $ = id => document.getElementById(id);

  /* ── 3D samundar ── */
  let cv, ctx, W = 0, H = 0, raf = 0, last = 0;
  function size() {
    const r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 1.5);
    if (!r.width) return false;
    W = r.width; H = r.height;
    cv.width = Math.round(W * d); cv.height = Math.round(H * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
    return true;
  }
  function draw(t) {
    const hz = H * 0.64, sx = W * 0.76;
    const sky = ctx.createLinearGradient(0, 0, 0, hz);
    sky.addColorStop(0, '#0d2147'); sky.addColorStop(0.45, '#33396f'); sky.addColorStop(0.78, '#b5566e'); sky.addColorStop(1, '#ffa45e');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, hz);
    const glow = ctx.createRadialGradient(sx, hz - 12, 4, sx, hz - 12, 120);
    glow.addColorStop(0, 'rgba(255,224,150,.95)'); glow.addColorStop(0.25, 'rgba(255,170,90,.5)'); glow.addColorStop(1, 'rgba(255,140,90,0)');
    ctx.fillStyle = glow; ctx.fillRect(sx - 120, hz - 130, 240, 130);
    ctx.fillStyle = '#ffe3a6'; ctx.beginPath(); ctx.arc(sx, hz, 30, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = 'rgba(255,240,220,.7)'; ctx.lineWidth = 1.4;
    [[0.42, 0.34], [0.5, 0.29], [0.56, 0.37]].forEach(([bx, by], i) => {
      const x = ((bx * W + t * 6) % (W + 40)) - 20, y = by * hz + Math.sin(t * 2 + i) * 3, f = 3 + Math.sin(t * 6 + i) * 1.5;
      ctx.beginPath(); ctx.moveTo(x - 6, y - f); ctx.quadraticCurveTo(x - 3, y - f - 2, x, y); ctx.quadraticCurveTo(x + 3, y - f - 2, x + 6, y - f); ctx.stroke();
    });
    const sea = ctx.createLinearGradient(0, hz, 0, H);
    sea.addColorStop(0, '#1b6a86'); sea.addColorStop(1, '#07304a');
    ctx.fillStyle = sea; ctx.fillRect(0, hz, W, H - hz);
    // dhoop ki parchhai
    for (let i = 0; i < 12; i++) {
      const y = hz + 4 + i * i * 0.9, w = 46 - i * 2 + Math.sin(t * 3 + i * 2) * 10;
      ctx.fillStyle = `rgba(255,196,120,${0.45 - i * 0.033})`; ctx.fillRect(sx - w / 2 + Math.sin(t * 2 + i) * 4, y, w, 2);
    }
    // perspective lehrein: door patli, paas badi
    const N = 14, boatRow = 5;
    for (let i = 1; i <= N; i++) {
      const d = i / N, y = hz + (H - hz) * Math.pow(d, 1.55), amp = 0.8 + 8 * d, wl = 18 + 70 * d, sp = 0.5 + d * 1.3;
      ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W + 8; x += 8) ctx.lineTo(x, y + Math.sin(x / wl + t * sp + i * 1.9) * amp + Math.sin(x / (wl * 0.53) - t * sp * 0.7) * amp * 0.35);
      ctx.lineTo(W, H); ctx.closePath();
      ctx.fillStyle = `rgba(${7 + (1 - d) * 20},${48 + (1 - d) * 60},${74 + (1 - d) * 60},${0.35 + d * 0.35})`; ctx.fill();
      ctx.strokeStyle = `rgba(150,232,240,${0.1 + d * 0.28})`; ctx.lineWidth = 0.6 + d * 1.2; ctx.stroke();
      if (i === boatRow) boat(t, W * 0.3 + Math.sin(t * 0.21) * W * 0.07, y - 4 + Math.sin(t * sp + W * 0.3 / wl) * amp * 0.6);
    }
  }
  function boat(t, x, y) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(t * 1.3) * 0.07); ctx.scale(1.15, 1.15);
    ctx.fillStyle = '#f4f7fb'; ctx.beginPath(); ctx.moveTo(-30, -6); ctx.lineTo(30, -6); ctx.lineTo(18, 7); ctx.lineTo(-18, 7); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#d5deea'; ctx.beginPath(); ctx.moveTo(-2, -6); ctx.lineTo(-2, -32); ctx.lineTo(-22, -6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(2, -6); ctx.lineTo(2, -30); ctx.lineTo(20, -6); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#9fb0c4'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(0, -36); ctx.stroke();
    ctx.fillStyle = '#ffb547'; ctx.beginPath(); ctx.moveTo(0, -36); ctx.lineTo(9, -33); ctx.lineTo(0, -30); ctx.fill();
    ctx.restore();
  }
  function seaVisible() {
    const home = $('screen-home');
    return !document.hidden && home?.classList.contains('active') && home.scrollTop < H + 40;
  }
  function loop(now) {
    raf = 0;
    if (!seaVisible()) return;
    if (now - last > 40) { last = now; if (W || size()) draw(now / 1000); }
    raf = requestAnimationFrame(loop);
  }
  function startSea() {
    if (!cv) return;
    if (calm.matches) { if (size()) draw(1); return; }
    if (!raf && seaVisible()) raf = requestAnimationFrame(loop);
  }

  /* ── 3D tilt ── */
  let tilted = null;
  function reset() { if (tilted) { tilted.style.removeProperty('--rx'); tilted.style.removeProperty('--ry'); tilted = null; } }
  function tilt(e) {
    const el = e.target.closest?.('.os-tilt');
    if (el !== tilted) reset();
    if (!el || calm.matches) return;
    tilted = el;
    const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty('--ry', `${(x * 14).toFixed(1)}deg`);
    el.style.setProperty('--rx', `${(-y * 14).toFixed(1)}deg`);
  }

  /* ── Kinaron ki chamak ── */
  let edges, glow = 0, fading = 0;
  const lastHit = {}, lastPos = new WeakMap();
  function flash(side) {
    const now = performance.now();
    if (now - (lastHit[side] || 0) < 800) return;
    lastHit[side] = now;
    edges.classList.remove('hit-' + side); void edges.offsetWidth; edges.classList.add('hit-' + side);
  }
  function fade() {
    glow *= 0.9;
    edges.style.setProperty('--eg', glow < 0.02 ? 0 : glow.toFixed(2));
    fading = glow < 0.02 ? 0 : requestAnimationFrame(fade);
  }
  function onScroll(e) {
    const el = e.target === document ? document.scrollingElement : e.target;
    if (!el || el.tagName === 'TEXTAREA') return;
    const p = lastPos.get(el) || { x: el.scrollLeft, y: el.scrollTop };
    const dy = el.scrollTop - p.y, dx = el.scrollLeft - p.x;
    lastPos.set(el, { x: el.scrollLeft, y: el.scrollTop });
    glow = Math.min(1, glow + Math.min(0.35, (Math.abs(dy) + Math.abs(dx)) / 160));
    if (!fading && glow > 0.02) fading = requestAnimationFrame(fade);
    if (dy < 0 && el.scrollTop <= 0) flash('t');
    if (dy > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2) flash('b');
    if (el.scrollWidth > el.clientWidth + 4) {
      if (dx < 0 && el.scrollLeft <= 0) flash('l');
      if (dx > 0 && el.scrollLeft + el.clientWidth >= el.scrollWidth - 2) flash('r');
    }
    if (el.id === 'screen-home') { depth(el); if (!raf) startSea(); }
  }
  // Kinare par pahunch kar bhi khinchne par (overscroll)
  let ty = 0;
  function overscroll(e) {
    const dy = e.touches[0].clientY - ty;
    if (Math.abs(dy) < 40) return;
    let el = e.target;
    while (el && el !== document.body && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    if (!el || el === document.body) return;
    if (dy > 0 && el.scrollTop <= 0) flash('t');
    if (dy < 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2) flash('b');
  }

  /* ── Gehrai meter ── */
  let dm, dmTimer;
  function depth(el) {
    if (!dm) return;
    const max = el.scrollHeight - el.clientHeight, k = max > 0 ? Math.min(1, el.scrollTop / max) : 0;
    dm.firstElementChild.style.height = `${k * 100}%`;
    dm.lastElementChild.style.top = `${k * 100}%`;
    dm.lastElementChild.textContent = `${Math.round(k * 100)} m`;
    dm.classList.add('on');
    clearTimeout(dmTimer);
    dmTimer = setTimeout(() => dm.classList.remove('on'), 1400);
  }

  function onTab(tab) {
    if (tab === 'home') requestAnimationFrame(startSea);
    else dm?.classList.remove('on');
  }

  function init() {
    edges = document.createElement('div');
    edges.id = 'vs-edges';
    edges.setAttribute('aria-hidden', 'true');
    edges.innerHTML = '<i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i><i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i>';
    document.body.appendChild(edges);
    dm = document.createElement('div');
    dm.className = 'os-depth';
    dm.setAttribute('aria-hidden', 'true');
    dm.innerHTML = '<i></i><span>0 m</span>';
    document.body.appendChild(dm);
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.addEventListener('touchstart', e => { ty = e.touches[0].clientY; }, { passive: true });
    document.addEventListener('touchmove', overscroll, { passive: true });
    document.addEventListener('pointermove', tilt, { passive: true });
    document.addEventListener('pointerdown', tilt, { passive: true });
    ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, e => { if (e.pointerType === 'touch') setTimeout(reset, 180); }, { passive: true }));
    cv = $('os-sea');
    if (cv) {
      ctx = cv.getContext('2d');
      window.addEventListener('resize', () => { W = 0; startSea(); });
      document.addEventListener('visibilitychange', startSea);
      new MutationObserver(() => startSea()).observe($('app'), { attributes: true, attributeFilter: ['class'] });
      startSea();
    }
  }
  document.addEventListener('DOMContentLoaded', init);
  return { onTab };
})();
window.OceanFx = OceanFx;
