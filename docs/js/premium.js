/* ═══════════════════════════════════════════════════════════════
   VidyaSagar — js/premium.js
   Premium tab (plans, Amazon gift card, redeem code), roz ki limits,
   Premium tag (Wood/Diamond/Elite) aur unke themes.
   Asli limit-check SERVER par hota hai; yahan sirf dikhaya jaata hai.
═══════════════════════════════════════════════════════════════ */
const Premium = (() => {
  const TIER = { wood: { e: '🪵', n: 'Wood', r: 1 }, diamond: { e: '💎', n: 'Diamond', r: 2 }, elite: { e: '👑', n: 'Elite', r: 3 } };
  let plans = null, quota = null;
  const $ = id => document.getElementById(id);
  const esc = s => escapeHtml(s);
  const loggedIn = () => !!(typeof token !== 'undefined' && token && userData);
  const tier = () => (loggedIn() && userData.isPremium ? (userData.tier || 'diamond') : '');
  const fmtDate = d => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const badge = t => (TIER[t] ? `<span class="tier-badge tier-${t}" title="${TIER[t].n} Premium">${TIER[t].e} ${TIER[t].n}</span>` : '');

  // Player wala hi device-id (guest limit isi se ginti hai)
  function visitorId() {
    let id = localStorage.getItem('vs_player_visitor_id');
    if (!id) {
      id = window.crypto?.randomUUID ? crypto.randomUUID() : 'v-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('vs_player_visitor_id', id);
    }
    return id;
  }

  async function call(path, opts = {}) {
    const h = { 'Content-Type': 'application/json' };
    if (typeof token !== 'undefined' && token) h.Authorization = 'Bearer ' + token;
    try {
      const r = await fetch(VS_CONFIG.API + path, { ...opts, headers: h });
      const d = await r.json().catch(() => ({}));
      return { status: r.status, ...d };
    } catch (_) { return { status: 0, success: false, message: 'Server se connect nahi ho paaya' }; }
  }

  /* ── Themes (sirf apne tier tak) ── */
  function applySkin(choice) {
    if (choice !== undefined) localStorage.setItem('vs_skin', choice);
    const want = localStorage.getItem('vs_skin') || '';
    const mine = TIER[tier()]?.r || 0;
    if (TIER[want] && mine >= TIER[want].r) document.documentElement.dataset.skin = want;
    else delete document.documentElement.dataset.skin;
  }

  function onAuthChange() {
    applySkin();
    const t = tier();
    $('nav-me-ico')?.classList.toggle('prem', !!t);
    if ($('os-tier')) $('os-tier').innerHTML = badge(t);
    const ph = $('ph-premium-badge');
    if (ph) { ph.innerHTML = badge(t); ph.classList.toggle('hidden', !t); }
    refreshQuota();
    if (typeof PlayerModule !== 'undefined') PlayerModule.refreshLocks();
    if ($('screen-premium')?.classList.contains('active')) render();
  }

  async function refreshMe() {
    if (!(typeof token !== 'undefined' && token)) return;
    const d = await call('/api/auth/me');
    if (d.success && d.user) {
      userData = d.user;
      localStorage.setItem('vs_user', JSON.stringify(userData));
      if (typeof updateAuthUI === 'function') updateAuthUI();
    }
  }

  /* ── Roz ka kota ── */
  function meter(label, q) {
    if (q.limit === null) return `<div class="os-meter"><span>${label}</span><i><b style="width:100%"></b></i><span>∞</span></div>`;
    const left = Math.max(0, q.limit - q.used);
    return `<div class="os-meter${left ? '' : ' out'}"><span>${label}</span><i><b style="width:${(100 * left) / q.limit}%"></b></i><span>${left}/${q.limit} baaki</span></div>`;
  }
  function quotaHtml(cta) {
    if (!quota) return '';
    const head = quota.role === 'premium' ? `${badge(quota.tier)} sab kuch unlimited` : quota.role === 'guest' ? 'Aaj ka free kota (guest)' : 'Aaj ka free kota';
    const btn = !cta || quota.role === 'premium' ? '' : quota.role === 'guest'
      ? '<button class="os-btn3d alt" style="padding:6px 12px;font-size:.74rem" onclick="openAuth(\'signup\')">Sign up = 3x</button>'
      : '<button class="os-btn3d" style="padding:6px 12px;font-size:.74rem" onclick="switchTab(\'premium\')">Unlimited lo</button>';
    return `<div class="os-quota-top"><span>${head}</span>${btn}</div>${meter('📝 Quiz', quota.quiz)}${meter('🎬 Video', quota.movie)}`;
  }
  async function refreshQuota() {
    const d = await call('/api/limits/status?visitorId=' + encodeURIComponent(visitorId()));
    quota = d.success ? d : null;
    if ($('os-quota')) $('os-quota').innerHTML = quotaHtml(true);
    if ($('pm-usage')) $('pm-usage').innerHTML = quotaHtml(false);
    return quota;
  }

  /** Naya quiz set shuru karne se pehle. false = limit khatam. */
  async function consumeQuiz() {
    const d = await call('/api/limits/quiz', { method: 'POST', body: JSON.stringify({ visitorId: visitorId() }) });
    if (d.reason === 'limit') { showLimit('quiz'); return false; }
    refreshQuota();
    return true; // server na mile to quiz khud hi error dikha dega
  }

  function showLimit(kind) {
    document.querySelector('.lim-ov')?.remove();
    const guest = !loggedIn(), what = kind === 'movie' ? 'video' : 'quiz';
    const title = kind === 'download' ? 'Download Premium feature hai' : `Aaj ka free ${what} kota poora ho gaya`;
    const body = kind === 'download' ? 'Video download aur link copy sirf 👑 Premium members ke liye hai. Online dekhna aapke liye khula hai.'
      : guest ? `Free account banaiye — roz 3 guna ${what} milenge.` : 'Raat 12 baje (India time) kota phir bhar jaayega. Ya Premium lekar abhi unlimited chalayein.';
    const ov = document.createElement('div');
    ov.className = 'modal-ov lim-ov';
    ov.style.zIndex = 800;
    ov.innerHTML = `<div class="lim-box" role="dialog" aria-modal="true">
      <div class="big">${kind === 'download' ? '🔒' : kind === 'movie' ? '🎬' : '📝'}</div>
      <h3>${title}</h3>
      <p>${body}</p>
      <div class="row">${guest && kind !== 'download' ? '<button class="os-btn3d alt" data-a="signup">✨ Free Sign up</button>' : ''}<button class="os-btn3d" data-a="premium">👑 Premium dekhein</button></div>
      <button class="lim-close" data-a="close">Baad mein</button></div>`;
    ov.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a && e.target !== ov) return;
      ov.remove();
      if (a === 'signup') openAuth('signup');
      if (a === 'premium') { if (typeof PlayerModule !== 'undefined') PlayerModule.closePlayer(); switchTab('premium'); }
    });
    document.body.appendChild(ov);
  }

  /* ── Premium tab ── */
  const daysLabel = d => (d >= 365 ? '1 saal' : d >= 90 ? `${Math.round(d / 30)} mahine` : d >= 30 ? '1 mahina' : `${d} din`);
  function perks(t) {
    const ai = plans.aiOcrPerDay || {};
    return t === 'wood' ? ['Unlimited quiz aur video', 'Video download button', '🪵 Wood tag + Wood theme', `AI photo-scan ${ai.wood}/din`]
      : t === 'diamond' ? ['Wood ke saare fayde', '💎 Diamond tag + theme', `AI photo-scan ${ai.diamond}/din`]
      : ['Diamond ke saare fayde', '👑 Chamakta gold tag + Elite theme', `AI photo-scan ${ai.elite}/din`];
  }

  function html() {
    const t = tier();
    const status = t ? `${badge(t)} active ${userData.premiumUntil ? fmtDate(userData.premiumUntil) + ' tak' : ''}`
      : loggedIn() ? 'Abhi aap Free plan par hain' : 'Login karke Premium lein';
    const cards = plans.plans.map(p => {
      const blocked = t && TIER[p.tier].r < TIER[t].r;
      return `<div class="pm-card os-tilt tier-${p.tier}-bg">${p.popular ? '<span class="pop">Sabse pasand</span>' : ''}
        <span class="emo">${TIER[p.tier].e}</span><h4>${esc(p.label)}</h4>
        <div class="price">₹${p.price} <small>/ ${daysLabel(p.days)}</small></div>
        <ul>${perks(p.tier).map(x => `<li>${x}</li>`).join('')}</ul>
        <button class="os-btn3d" data-buy="${p.id}" ${blocked ? 'disabled' : ''}>${blocked ? 'Aapka plan bada hai' : t ? 'Aage badhayein' : 'Kharidein'}</button></div>`;
    }).join('');
    const form = loggedIn()
      ? `<label for="pm-plan">Plan</label><select id="pm-plan">${(() => {
           const allowed = plans.plans.filter(p => !t || TIER[p.tier].r >= TIER[t].r);
           const pick = (allowed.find(p => p.popular) || allowed[0] || {}).id;
           return plans.plans.map(p => `<option value="${p.id}" ${allowed.includes(p) ? '' : 'disabled'} ${p.id === pick ? 'selected' : ''}>${TIER[p.tier].e} ${esc(p.label)} — ₹${p.price} (${daysLabel(p.days)})</option>`).join('');
         })()}</select>
         <label for="pm-code">Gift card claim code</label><input id="pm-code" class="code" placeholder="XXXX-XXXXXX-XXXX" maxlength="24" autocomplete="off">
         <button class="os-btn3d" id="pm-send" style="width:100%;margin-top:12px">🎁 Gift card bhejein</button>`
      : '<button class="os-btn3d alt" onclick="openAuth(\'login\')">Pehle login / sign up karein</button>';
    const skins = [['', '🌊', 'Sagar'], ['wood', '🪵', 'Wood'], ['diamond', '💎', 'Diamond'], ['elite', '👑', 'Elite']].map(([id, e, n]) => {
      const locked = id && (TIER[t]?.r || 0) < TIER[id].r;
      const sel = (document.documentElement.dataset.skin || '') === id;
      return `<button class="pm-skin ${id ? `tier-${id}-bg` : ''}${sel ? ' sel' : ''}" style="${id ? '' : 'background:linear-gradient(160deg,#07304a,#10bba9)'}" data-skin-pick="${id}" aria-disabled="${!!locked}"><i>${locked ? '🔒' : e}</i>${n}</button>`;
    }).join('');
    return `
      <div class="pm-hero"><h2>👑 Premium Khazana</h2><p>${status}</p><p>Unlimited · Download · Khaas themes · Premium tag</p><span class="pm-chest">🏆</span></div>
      <div class="os-quota" id="pm-usage" style="margin:16px 0 0">${quotaHtml(false)}</div>
      <div class="pm-sec">Plan chunein</div><div class="pm-plans">${cards}</div>
      <div class="pm-sec" id="pm-how">🎁 Amazon gift card se kaise lein</div>
      <div class="pm-box">
        <ol class="pm-how">
          <li>Amazon par <a href="https://www.amazon.in/s?k=amazon+pay+egift+card" target="_blank" rel="noopener">Amazon Pay eGift Card</a> kharidein — <b>plan ke daam jitni amount</b>, apni hi email par mangwayein.</li>
          <li>Email mein aaya <b>claim code</b> neeche daalein (kahin aur use na karein).</li>
          <li>Owner code check karke confirm karega, tab Premium chalu hoga — aapko 🔔 notification aayegi.</li>
        </ol>
        ${form}
        <p class="pm-note">⚠️ Code sirf isi form mein daalein. Phone/WhatsApp par koi maange to mat dein.</p>
      </div>
      ${loggedIn() ? '<div class="pm-sec">📋 Meri requests</div><div class="pm-box" id="pm-reqs">Load ho raha hai…</div>' : ''}
      <div class="pm-sec">🎨 Themes</div><div class="pm-skins">${skins}</div>
      ${loggedIn() ? `<div class="pm-sec">🎟 Redeem code hai?</div><div class="pm-box"><input id="pm-redeem-code" class="code" placeholder="VS-XXXX-XXXX" maxlength="20" autocomplete="off">
        <button class="os-btn3d alt" id="pm-redeem" style="width:100%;margin-top:10px">Redeem karein</button></div>` : ''}
      <div style="text-align:center;margin-top:18px"><button class="os-btn3d alt" onclick="openOwnerChat()">💬 Owner se baat karein</button></div>`;
  }

  async function render() {
    const wrap = $('pm-wrap');
    if (!wrap) return;
    if (!plans) {
      wrap.innerHTML = '<div class="vs-loading-text">Plans load ho rahe hain…</div>';
      const d = await call('/api/premium/plans');
      if (!d.success) { wrap.innerHTML = `<div class="vs-empty"><span class="ve-icon">📡</span>Plans load nahi hue. ${esc(d.message || '')}<br><br><button class="os-btn3d" onclick="Premium.render()">Dobara try</button></div>`; return; }
      plans = d;
    }
    wrap.innerHTML = html();
    loadRequests();
    if (!quota) refreshQuota();
  }

  async function loadRequests() {
    const box = $('pm-reqs');
    if (!box) return;
    const d = await call('/api/premium/my-requests');
    if (!d.success) { box.textContent = d.message || 'Load nahi hua'; return; }
    const label = { pending: '⏳ Confirm baaki', approved: '✅ Approved', rejected: '❌ Rejected' };
    box.innerHTML = d.requests.length ? d.requests.map(r => `<div class="pm-req"><div><b>${TIER[r.tier]?.e || ''} ${r.days} din · ₹${r.price}</b><br><small>code ••••${esc(r.codeLast4)} · ${fmtDate(r.createdAt)}${r.reason ? ' · ' + esc(r.reason) : ''}</small></div><span class="pm-st ${r.status}">${label[r.status]}</span></div>`).join('')
      : '<small>Abhi koi request nahi.</small>';
  }

  async function submitCard(btn) {
    const planId = $('pm-plan').value, code = $('pm-code').value.trim();
    if (!code) { showToast('Gift card code daalein', 'warn'); $('pm-code').focus(); return; }
    btn.disabled = true;
    const d = await call('/api/premium/giftcard', { method: 'POST', body: JSON.stringify({ planId, code }) });
    btn.disabled = false;
    if (!d.success) { showToast(d.message || 'Nahi bheja ja saka', 'error'); return; }
    $('pm-code').value = '';
    showToast('Gift card bhej diya — Owner confirm karega', 'success');
    loadRequests();
  }

  async function redeem(btn) {
    const code = $('pm-redeem-code').value.trim();
    if (!code) return;
    btn.disabled = true;
    const d = await call('/api/premium/redeem', { method: 'POST', body: JSON.stringify({ code }) });
    btn.disabled = false;
    if (!d.success) { showToast(d.message || 'Code nahi chala', 'error'); return; }
    showToast('Premium chalu ho gaya! 🎉', 'success');
    await refreshMe();
    render();
  }

  async function open() { await render(); await refreshMe(); }

  // Telegram se approve hone ke baad app par wapas aate hi Premium dikhe
  let meAt = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - meAt > 60000) { meAt = Date.now(); refreshMe(); }
  });

  document.addEventListener('click', e => {
    const wrap = e.target.closest('#pm-wrap');
    if (!wrap) return;
    const buy = e.target.closest('[data-buy]'), skin = e.target.closest('[data-skin-pick]');
    if (buy) {
      if (!loggedIn()) { openAuth('login'); return; }
      $('pm-plan').value = buy.dataset.buy;
      $('pm-how').scrollIntoView({ behavior: 'smooth' });
    } else if (skin) {
      if (skin.getAttribute('aria-disabled') === 'true') { showToast('Ye theme is Premium plan mein milti hai', 'info'); return; }
      applySkin(skin.dataset.skinPick);
      render();
    } else if (e.target.closest('#pm-send')) submitCard(e.target.closest('#pm-send'));
    else if (e.target.closest('#pm-redeem')) redeem(e.target.closest('#pm-redeem'));
  });

  return { open, render, onAuthChange, refreshQuota, consumeQuiz, showLimit, badge, visitorId, tier,
    isPremium: () => !!tier(), applySkin };
})();
window.Premium = Premium;
