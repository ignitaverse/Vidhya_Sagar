/* VidyaSagar v5 — app.js FUTURISTIC UPGRADE */
'use strict';

// FIX: Telegram ke "Watch Online" se ?watch=<token> ke saath aane wala deep
// link - isse SABSE PEHLE, script load hote hi capture karte hain (init()
// ke end tak WAIT nahi karte). Pehle ye init() ke bilkul end mein padha
// jaata tha, jab tak wahan pahunchte-pahunchte (QuizModule.init(),
// ChatModule.init(), history.replaceState(), waghera) beech mein URL ka
// query-string kho jaata tha - isliye Player tab tak kabhi pahunchta hi
// nahi tha, seedha Home reh jaata tha. Ab is line ke chalte, baad mein
// URL ke saath kuch bhi ho, humare paas token pehle se surakshit hai.
const _deepLinkWatchToken = new URLSearchParams(window.location.search).get('watch');

// FEATURE (naya, maanga gaya): "video ek baar khulne ke baad history mein
// chad jaati hai, wapas 'back' karne par dubara khul jaati hai - ye nahi
// hona chahiye". Ye asal mein browser ka "bfcache" (back-forward cache)
// hai: jab user site chhod kar (kisi doosri app/site par ja kar) PHIR
// "back" se laut ta hai, kai mobile browsers POORA JAVASCRIPT dobara
// chalane ki bajaye EXACT PURANI state (player khula, video ka src set,
// waghera) seedha memory se wapas dikha dete hain - koi naya page-load
// hota hi nahi, isliye normal band/cleanup wala code kabhi chalta hi
// nahi. Isse video "dubara access" ho jaati hai jabki user ja chuka tha.
window.addEventListener('pagehide', () => {
  if (typeof PlayerModule !== 'undefined') PlayerModule.closePlayer();
});
window.addEventListener('pageshow', (e) => {
  // e.persisted === true matlab ye ASLI naya load nahi, bfcache se
  // wapas dikhaya gaya page hai - player kahin bhi khula reh gaya ho
  // to use zabardasti band kar dete hain (dubara access nahi hone dete).
  if (e.persisted && typeof PlayerModule !== 'undefined') PlayerModule.closePlayer();
});

let token    = localStorage.getItem('vs_token') || null;
let userData = JSON.parse(localStorage.getItem('vs_user') || 'null');

/* ── Auto-logout: 10 din inactivity ── */
const INACTIVE_LIMIT = 10 * 24 * 60 * 60 * 1000;
(function () {
  const last = parseInt(localStorage.getItem('vs_last_active') || '0');
  if (last && token && Date.now() - last > INACTIVE_LIMIT) {
    token = null; userData = null;
    localStorage.removeItem('vs_token');
    localStorage.removeItem('vs_user');
    localStorage.setItem('vs_session_expired', '1');
  }
})();
/* ── FEATURE (naya, maanga gaya): video ke bytes browser mein 2 ghante
   tak cache karta hai (dekho sw.js) - taaki poori video dekh chuke ke
   baad beech mein seek karne par phir se buffering na ho. Jaldi register
   karte hain (yahan, app load hote hi) taaki pehli video khulne tak
   Service Worker active ho chuka ho. */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {
      // Best-effort - register fail ho (bahut purana browser, private-
      // mode restriction, waghera) to bas cache feature nahi milega,
      // video normal hi chalti rahegi (player.js mein hamesha-kaam-
      // karne-wala fallback already hai).
    });
  });
}

/* ── FIX (real bug - maanga gaya, round 2): "Chat mein keyboard aane par
   message box nahi dikhta, WhatsApp jaisa keyboard ke upar chipka hona
   chahiye". iOS Safari par keyboard khulne par page ka LAYOUT size nahi
   badalta (sirf upar se overlay hota hai) - isliye neeche fixed
   message-bar keyboard ke PEECHE chhup jaati thi.
   Round 1 mein sirf visualViewport resize/scroll events par bharosa kiya
   tha - lekin kayi embedded/in-app browsers (jaise Telegram ka apna
   WebView) mein ya to visualViewport hai hi nahi, ya uske events keyboard
   ki animation ke saath theek se fire nahi hote. Isliye ab DO independent
   tareeke ek saath: (1) visualViewport se "kitna keyboard ne screen
   khaaya" nikaal ke input-bar ko utna upar khisकाना (jahan ye API kaam
   kare), AUR (2) jis textarea par TAP ho wahi turant khud apne aap ko
   scrollIntoView se upar la de - ye dusra tareeka visualViewport ke
   bina bhi, lagbhag har browser mein kaam karta hai. Keyboard ki
   animation ka time device-se-device alag hota hai, isliye focus hote
   hi kuch dafa (0/120/300/600ms par) dobara check karte hain, taaki
   chahe keyboard jaldi khule ya der se, aakhir mein sahi jagah par aa
   jaaye. */
(function () {
  const vv = window.visualViewport;

  function syncKeyboardInset() {
    if (!vv) { document.documentElement.style.setProperty('--kb-inset', '0px'); return; }
    const gap = window.innerHeight - vv.height - vv.offsetTop;
    // Chhote gaps (address-bar show/hide, rounding) ko keyboard nahi
    // maante - sirf asli keyboard jaisa bada gap (>60px) par hi hilte hain.
    document.documentElement.style.setProperty('--kb-inset', (gap > 60 ? gap : 0) + 'px');
  }
  if (vv) {
    vv.addEventListener('resize', syncKeyboardInset);
    vv.addEventListener('scroll', syncKeyboardInset);
  }
  // FIX (naya): visualViewport na ho/uske events na chalein, tab bhi
  // window ka apna resize event kaafi baar keyboard khulne par fire
  // hota hai - ek aur safety-net.
  window.addEventListener('resize', syncKeyboardInset);
  syncKeyboardInset();

  // FIX (naya): chat/AI textarea par focus hote hi, visualViewport ke
  // bharose baithne ki bajaye seedha khud ko upar scroll kar lete hain -
  // isse Telegram jaise in-app browsers mein bhi (jahan visualViewport
  // kaam na kare) box dikhta hi rehta hai, WhatsApp jaisa.
  function wireKeyboardAwareInput(inputId) {
    const el = document.getElementById(inputId);
    if (!el) return;
    const bar = el.closest('.chat-inp-bar, .ai-inp-bar') || el;
    function nudge() {
      syncKeyboardInset();
      bar.scrollIntoView({ block: 'end', behavior: 'smooth' });
    }
    el.addEventListener('focus', function () {
      // Keyboard animation ka time har device/browser par alag hota hai -
      // isliye ek single check ki bajaye chaar alag-alag waqt par check
      // karte hain, taaki jab bhi keyboard poori khule, usi ke turant
      // baad sahi jagah set ho jaaye.
      nudge();
      [120, 300, 600].forEach((ms) => setTimeout(nudge, ms));
    });
    el.addEventListener('blur', function () {
      setTimeout(syncKeyboardInset, 50);
    });
  }
  ['dm-inp', 'group-inp', 'ai-inp'].forEach(wireKeyboardAwareInput);
})();

function touchActivity() {
  if (token) localStorage.setItem('vs_last_active', String(Date.now()));
}
touchActivity();
document.addEventListener('click', touchActivity, { passive: true });
document.addEventListener('keydown', touchActivity, { passive: true });

/* ── API Fetch ── */
async function apiFetch(path, opts = {}) {
  const h = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) h['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${VS_CONFIG.API}${path}`, { ...opts, headers: h });
  const d = await res.json();
  if (!res.ok) { const err = new Error(d.message || 'Error'); err.status = res.status; throw err; }
  return d;
}

/* ── Toast — futuristic with icons ── */
function showToast(msg, type = 'info') {
  const t = document.getElementById('toast');
  if (!t) return;
  const icons = { success: '✅', error: '❌', info: '💡', warn: '⚠️' };
  const icon = icons[type] || icons.info;
  // FIX (real bug): showToast() poore app mein har jagah se call hota hai,
  // kai jagah user-controlled text ke saath (jaise games.js: kisi opponent
  // ke naam ke saath "X join ho gaya!" - naam profile se aata hai, free-text
  // hai). Pehle msg seedha innerHTML mein jaata tha - ab escape karte hain.
  t.innerHTML = `<span>${icon}</span> ${escapeHtml(msg)}`;
  t.className = `toast ${type}`;
  t.classList.remove('hidden');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.add('hidden'), 3400);
}

/* ── Global error safety-net: koi bhi UNEXPECTED JS error ya unhandled
   promise rejection, kahin bhi (kisi bhi module mein), ab silent nahi
   rehta - turant ek toast dikh jaata hai. Har alag error apni ek baar
   dikhta hai (2 second ke andar wahi repeat na ho, spam se bachne ke
   liye), console mein poora detail hamesha rehta hai. ── */
let _lastGlobalErrorAt = 0;
function _reportGlobalError(msg) {
  const now = Date.now();
  if (now - _lastGlobalErrorAt < 2000) return;
  _lastGlobalErrorAt = now;
  showToast('Kuch galat hua: ' + msg, 'error');
}
window.addEventListener('error', (e) => {
  console.error('[Global Error]', e.error || e.message, e);
  _reportGlobalError(e.message || 'Unknown script error');
});
window.addEventListener('unhandledrejection', (e) => {
  const reason = e.reason;
  const msg = (reason && reason.message) ? reason.message : String(reason);
  console.error('[Unhandled Promise Rejection]', reason);
  _reportGlobalError(msg);
});

/* ── Loader ── */
function hideLoader() {
  document.getElementById('vs-loading').classList.add('out');
  document.getElementById('app').classList.add('ready');
}

/* ══════════════════════════════════════
   NAVIGATION
══════════════════════════════════════ */
let _subStack = [];
// FEATURE (bug-fix ke liye zaroori): saare .sub-screen elements CSS mein
// EK hi fixed z-index:150 share karte hain (dekho style_futuristic.css /
// style_additions.css). Isliye jab do sub-screens EK saath ".open" ho
// jaate (jaise "chat box" khula ho aur upar se Notification/Profile bhi
// khol diya), sirf ye tay hota tha ki DOM mein kaun BAAD mein likha hai -
// user ne ABHI kisko khola, uska koi asar nahi padta tha. Chat-list/
// group-chat DOM mein Profile/Notifications ke BAAD aate hain, isliye
// Chat hamesha upar rehta, aur Notification/Profile bilkul chhup jaate
// the (taps bhi wahan tak nahi pahunchte, kyunki upar wala screen poori
// jagah cover kar leta hai) - user ko lagta "tap karne se kuchh khulta hi
// nahi". Back dabane par sirf STACK ka TOP band hota, jo chhupa hua wala
// hi ho sakta tha - isliye screen "atki" jaisi dikhti thi. Fix: har naye
// open par ek badhta hua z-index dete hain, taaki jo SABSE AAKHIR mein
// khula ho wahi HAMESHA sabse upar dikhe - DOM order se ab koi farak
// nahi padta. (Nested navigation jaisa Profile->Account Info->Theme
// bilkul waisे hi kaam karta rahega - stack/back-logic bilkul nahi badla,
// sirf PAINT order sahi kiya hai.)
let _subZCounter = 150;

function switchTab(tab) {
  // FIX (real bug - Player me video atakne/buffer hone ki sabse badi
  // wajah): pehle yahan sirf DOM class hataayi jaati thi
  // (`s.classList.remove('open')`), closeSubScreen() kabhi call hi nahi
  // hota tha. Isse DM-thread ka 4-second poll (social.js) aur online-game
  // ka 800-millisecond poll (games.js) - dono ONLY closeSubScreen() ke
  // andar stop hote hain - agar user in-mein-se kisi screen se seedha
  // bottom-nav se "Player" tab par aa jaaye (back-button dabaye bina), to
  // wo polling background mein HAMESHA chalti reh jaati thi, chahe user
  // ab video dekh raha ho. Har 800ms ek naya network request - mobile
  // data par video ke liye bandwidth/CPU chheenta reh jaata, jisse video
  // baar-baar buffer/atakti thi. Ab har open sub-screen ko closeSubScreen()
  // se hi band karte hain, taaki uski polling bhi sahi se ruke.
  document.querySelectorAll('.sub-screen.open').forEach(s => closeSubScreen(s.id));
  _subStack = [];
  ChatModule.stopPolling();
  document.querySelectorAll('.tab-screen').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach(b => b.classList.remove('active'));
  const scr = document.getElementById(`screen-${tab}`);
  // Nav ab GROUPS mein hai (quiz/typing/writer -> "Learn") - dekho hub.js NAV_GROUP
  const navKey = (window.NAV_GROUP && window.NAV_GROUP[tab]) || tab;
  const btn = document.querySelector(`.nav-tab[data-tab="${navKey}"]`);
  if (scr) scr.classList.add('active');
  if (btn) btn.classList.add('active');
  if (tab === 'quiz' && !window._qLoaded) { window._qLoaded = true; QuizModule.loadSubjects(); }
  if (tab === 'typing' && !window._tLoaded) { window._tLoaded = true; TypingModule.loadExams(); }
  if (tab === 'player' && !window._plLoaded) { window._plLoaded = true; PlayerModule.loadCatalog(); }
  if (tab === 'player' && typeof RecentRing !== 'undefined') RecentRing.render();
  if (tab === 'premium' && typeof Premium !== 'undefined') Premium.open();
  if (typeof HomeSong !== 'undefined') HomeSong.onTab(tab);
  if (typeof OceanFx !== 'undefined') OceanFx.onTab(tab);
  history.pushState({ tab, type: 'tab' }, '', `#${tab}`);
  if (typeof HubModule !== 'undefined') HubModule.onTab(tab);   // Learn seg-bar, Writer on/off, Home dashboard
  // Futuristic nav ripple
  if (btn) {
    btn.style.transform = 'scale(.92)';
    setTimeout(() => btn.style.transform = '', 150);
  }
}

function openSubScreen(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('open');
  el.style.zIndex = String(++_subZCounter); // dekho _subZCounter ka comment upar
  _subStack.push(id);
  history.pushState({ id, type: 'sub' }, '', '#s');
  setTimeout(() => { el.scrollTop = 0; }, 30);
}

function closeSubScreen(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('open');
  el.style.zIndex = ''; // CSS ke default (150) par wapas - agli baar khulne par naya, sahi z-index milega
  const i = _subStack.lastIndexOf(id);
  if (i !== -1) _subStack.splice(i, 1);
  // Some screens run background polling that must stop no matter how the screen closes
  // (explicit back arrow, hardware/ESC back, or switching tabs) — not just their own button.
  // FIX: SocialModule bhi top-level `const` hai (window.SocialModule
  // nahi banta) - PlayerModule waali hi wajah se, isliye typeof check.
  if (id === 'screen-dm-thread' && typeof SocialModule !== 'undefined') SocialModule.stopDmPolling?.();
  if (id === 'screen-online-game') window.OnlineGames?.stopPolling?.();
}

function _closeTopSub() {
  if (_subStack.length > 0) {
    closeSubScreen(_subStack[_subStack.length - 1]);
    return true;
  }
  return false;
}

window.addEventListener('popstate', () => {
  if (_closeTopSub()) return;
  const activeTab = document.querySelector('.nav-tab.active')?.dataset.tab;
  if (activeTab && activeTab !== 'home') { switchTab('home'); return; }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') _closeTopSub();
});

function openChatList() { openSubScreen('screen-chat-list'); }

// FEATURE (naya): owner ke saath DM thread kholta hai - premium code
// maangne ya koi bhi sawaal poochne ke liye. `/api/messages/owner-info`
// batata hai ki owner ne apna OWNER_USER_ID set kiya hai ya nahi; agar
// nahi kiya, to saaf message dikhta hai (broken link ki jagah).
async function openOwnerChat() {
  if (!token || !userData) { openAuth('login'); return; }
  try {
    const d = await apiFetch('/api/messages/owner-info');
    if (!d.configured) {
      showToast('Owner chat abhi set up nahi hui hai', 'info');
      return;
    }
    if (typeof SocialModule !== 'undefined') SocialModule.openDMThread(d.owner.id, d.owner);
  } catch (e) {
    showToast(e.message || 'Kuch gadbad hui', 'error');
  }
}

/* ══════════════════════════════════════
   AUTH UI
══════════════════════════════════════ */
function updateAuthUI() {
  const av = document.getElementById('top-avatar');
  if (token && userData) {
    if (av) {
      if (userData.photo) {
        av.innerHTML = `<img src="${userData.photo}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`;
      } else {
        av.textContent = userData.avatar || (userData.name?.[0]?.toUpperCase() || 'U');
      }
      av.style.background = 'linear-gradient(135deg,var(--blue),var(--purple))';
    }
  } else {
    if (av) av.textContent = '👤';
  }
  if (typeof Premium !== 'undefined') Premium.onAuthChange();
}

function openAuth(tab = 'login') {
  document.getElementById('auth-modal').classList.remove('hidden');
  switchAuthTab(tab);
  if (tab === 'signup') setTimeout(initGhibliScene, 100);
}
function closeAuth() {
  document.getElementById('auth-modal').classList.add('hidden');
  // Agla baar "Open Briefcase" taaza shuru ho - beech mein chhoda gaya
  // contact-step wapas details-form ke peeche chhup jaaye.
  backToSignupDetails();
  _pendingSignup = null;
}

/* ── Generic confirm modal (naya) ──────────────────────────────────────
   showConfirm({icon, title, body, okText, cancelText, danger}) -> Promise<boolean>
   true = user ne OK/Continue dabaya, false = Cancel ya backdrop-click ya
   koi doosra showConfirm() call aa gaya (purana apne aap cancel ho jaata
   hai). Ek baar mein sirf EK confirm modal khula rehta hai. */
let _confirmModalResolve = null;
function showConfirm({ icon = '❓', title = '', body = '', okText = 'Continue', cancelText = 'Cancel', danger = false } = {}) {
  if (_confirmModalResolve) _confirmModalResolve(false); // purana pending call cancel
  const modal = document.getElementById('confirm-modal');
  if (!modal) return Promise.resolve(false);
  _el2('confirm-modal-icon', icon);
  _el2('confirm-modal-title', title);
  _el2('confirm-modal-body', body);
  const okBtn = document.getElementById('confirm-modal-ok-btn');
  const cancelBtn = document.getElementById('confirm-modal-cancel-btn');
  if (okBtn) {
    okBtn.textContent = okText;
    okBtn.style.background = danger ? '#ef4444' : '#1a56db';
    okBtn.style.boxShadow = danger ? '0 3px 12px rgba(239,68,68,.4)' : '0 3px 12px rgba(26,86,219,.4)';
  }
  if (cancelBtn) cancelBtn.textContent = cancelText;
  modal.classList.remove('hidden');
  return new Promise(resolve => { _confirmModalResolve = resolve; });
}
function _el2(id, html) { const e = document.getElementById(id); if (e) e.innerHTML = html; }
function _confirmModalOk() {
  document.getElementById('confirm-modal')?.classList.add('hidden');
  if (_confirmModalResolve) { _confirmModalResolve(true); _confirmModalResolve = null; }
}
function _confirmModalCancel() {
  document.getElementById('confirm-modal')?.classList.add('hidden');
  if (_confirmModalResolve) { _confirmModalResolve(false); _confirmModalResolve = null; }
}
window.showConfirm = showConfirm;
window._confirmModalOk = _confirmModalOk;
window._confirmModalCancel = _confirmModalCancel;
function switchAuthTab(tab) {
  document.getElementById('login-panel').classList.toggle('hidden', tab !== 'login');
  document.getElementById('signup-panel').classList.toggle('hidden', tab !== 'signup');
  document.getElementById('tab-login').classList.toggle('active', tab === 'login');
  document.getElementById('tab-signup').classList.toggle('active', tab === 'signup');
  if (tab === 'signup') initGhibliScene();
}

/* ── Ghibli Scene ── */
let gReady = false, gOpen = false;
function initGhibliScene() {
  if (gReady) return; gReady = true;
  const stars = document.getElementById('g-stars');
  if (!stars) return;
  for (let i = 0; i < 42; i++) {
    const s = document.createElement('div'); s.className = 'g-star';
    const sz = Math.random() * 2.8 + .4;
    s.style.cssText = `width:${sz}px;height:${sz}px;left:${Math.random() * 100}%;top:${Math.random() * 65}%;animation-delay:${Math.random() * 4}s;animation-duration:${Math.random() * 2 + 2}s`;
    stars.appendChild(s);
  }
}
function openBriefcase() {
  if (gOpen) return; gOpen = true;
  const openBtn = document.getElementById('g-open-btn');
  const form = document.getElementById('signup-form-inner');
  const stage = document.getElementById('ghibli-stage');
  const hint = document.getElementById('g-scene-hint');
  if (hint) hint.style.opacity = '0';
  if (openBtn) { openBtn.style.opacity = '0'; openBtn.style.pointerEvents = 'none'; }
  setTimeout(() => {
    if (stage) { stage.style.height = '90px'; stage.style.transition = 'height .4s ease'; }
    setTimeout(() => {
      if (form) form.classList.add('show');
      document.getElementById('s-name')?.focus();
    }, 420);
  }, 600);
}

/* ── Login / Signup / Logout ── */
async function doLogin(email, password) {
  const btn = document.getElementById('l-btn'), err = document.getElementById('l-err');
  btn.textContent = '⏳ Logging in…'; btn.disabled = true; err.classList.add('hidden');
  try {
    const d = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    token = d.token; userData = d.user;
    localStorage.setItem('vs_token', token);
    localStorage.setItem('vs_user', JSON.stringify(userData));
    if (typeof AccountSwitcher !== 'undefined') AccountSwitcher.remember(userData, token);
    touchActivity();
    updateAuthUI(); closeAuth();
    if (typeof HomeSong !== 'undefined') HomeSong.rotateOnLogin();
    showToast(`Welcome back, ${userData.name}! 👋`, 'success');
    loadStats();
    ProfileModule.render();
    refreshNotifBadge();
  } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); }
  finally { btn.textContent = 'Log In'; btn.disabled = false; }
}

/* ── Signup, step 2: phone/WhatsApp (dono optional, Skip ka option) ──
   signup-form (naam/email/password) submit hote hi account turant nahi
   banta - goToContactStep() pehle contact details maangta hai, phir
   finishSignup() hi asli /api/auth/signup call karta hai. */
let _pendingSignup = null;
function goToContactStep(name, email, password) {
  _pendingSignup = { name, email, password };
  document.getElementById('signup-form-inner')?.classList.add('hidden');
  const step = document.getElementById('signup-contact-step');
  if (step) step.hidden = false;
  setTimeout(() => document.getElementById('s-phone')?.focus(), 60);
}
function backToSignupDetails() {
  const step = document.getElementById('signup-contact-step');
  if (step) step.hidden = true;
  document.getElementById('signup-form-inner')?.classList.remove('hidden');
}
const PHONE_RE = /^[0-9+\-\s()]{7,15}$/;
async function finishSignup(skip) {
  if (!_pendingSignup) return;
  const err = document.getElementById('s-contact-err');
  if (err) err.classList.add('hidden');
  let phone = '', whatsapp = '';
  if (!skip) {
    phone = document.getElementById('s-phone').value.trim();
    whatsapp = document.getElementById('s-whatsapp').value.trim();
    if ((phone && !PHONE_RE.test(phone)) || (whatsapp && !PHONE_RE.test(whatsapp))) {
      if (err) { err.textContent = 'Number sahi format mein likhein, ya Skip dabayein'; err.classList.remove('hidden'); }
      return;
    }
  }
  const skipBtn = document.getElementById('s-skip-btn'), goBtn = document.getElementById('s-contact-btn');
  if (skipBtn) skipBtn.disabled = true;
  if (goBtn) { goBtn.disabled = true; goBtn.textContent = '⏳ Creating…'; }
  const { name, email, password } = _pendingSignup;
  try { await doSignup(name, email, password, phone, whatsapp); }
  finally {
    if (skipBtn) skipBtn.disabled = false;
    if (goBtn) { goBtn.disabled = false; goBtn.textContent = '🚀 Create Account'; }
  }
}

async function doSignup(name, email, password, phone = '', whatsapp = '') {
  try {
    const d = await apiFetch('/api/auth/signup', { method: 'POST', body: JSON.stringify({ name, email, password, phone, whatsapp }) });
    token = d.token; userData = d.user;
    localStorage.setItem('vs_token', token);
    localStorage.setItem('vs_user', JSON.stringify(userData));
    if (typeof AccountSwitcher !== 'undefined') AccountSwitcher.remember(userData, token);
    touchActivity();
    updateAuthUI(); closeAuth(); showCelebration();
    if (typeof HomeSong !== 'undefined') HomeSong.rotateOnLogin();
    showToast(`Welcome, ${name}! 🚀`, 'success');
    _pendingSignup = null;
  } catch (e) {
    // Email pehle se registered jaisi galtiyon ko theek karne ke liye naam/email/password
    // wapas dikhao, taaki phone/WhatsApp dobara na bharna pade jab wapas aaye.
    backToSignupDetails();
    const errEl = document.getElementById('s-err');
    if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
  }
}

function doLogout() {
  document.getElementById('logout-overlay').classList.add('show');
  token = null; userData = null;
  localStorage.removeItem('vs_token');
  localStorage.removeItem('vs_user');
  localStorage.removeItem('vs_last_active');
  ChatModule.stopPolling();
  setTimeout(() => window.location.reload(), 2600);
}

/* ── Celebration ── */
function showCelebration() {
  const ov = document.getElementById('celebrate-ov'), wrap = document.getElementById('fp-wrap');
  ov.classList.remove('hidden'); wrap.innerHTML = '';
  const colors = ['#3b82f6', '#a855f7', '#10b981', '#f59e0b', '#f43f5e', '#22d3ee', '#f97316', '#ec4899'];
  for (let i = 0; i < 50; i++) {
    const p = document.createElement('div'); p.className = 'fp';
    const sz = Math.random() * 12 + 4;
    p.style.cssText = `width:${sz}px;height:${sz}px;left:${Math.random() * 100}%;background:${colors[~~(Math.random() * colors.length)]};animation-duration:${Math.random() * 3 + 2}s;animation-delay:${Math.random() * 1.8}s;border-radius:${Math.random() > 0.5 ? '50%' : '3px'}`;
    wrap.appendChild(p);
  }
  setTimeout(() => { ov.classList.add('out'); setTimeout(() => ov.classList.add('hidden'), 500); }, 3000);
}

/* ── Theme / Font / Zoom ── */
function applyTheme(theme, el) {
  document.querySelectorAll('.theme-card').forEach(c => c.classList.remove('active'));
  if (el) el.classList.add('active');
  const root = document.documentElement; root.removeAttribute('data-theme');
  if (theme === 'light') root.setAttribute('data-theme', 'light');
  else if (theme === 'system' && !window.matchMedia('(prefers-color-scheme: dark)').matches)
    root.setAttribute('data-theme', 'light');
  localStorage.setItem('vs_theme', theme);
  const lbl = theme === 'dark' ? '🌙 Dark' : theme === 'light' ? '☀️ Light' : '📱 System';
  const sr = document.getElementById('sr-theme-val'); if (sr) sr.textContent = lbl;
  showToast(`Theme: ${lbl} ✅`, 'success');
}
const FMAP = {
  default: "'Mukta','Noto Sans Devanagari',sans-serif",
  syne: "'Syne',sans-serif", noto: "'Noto Sans Devanagari',sans-serif",
  arial: 'Arial,sans-serif', georgia: 'Georgia,serif',
  manga: "'Comic Sans MS',cursive", cursive: 'cursive', mono: 'monospace'
};
function applyFont(type, font, el) {
  const list = el?.parentElement;
  if (list) list.querySelectorAll('.font-opt').forEach(o => o.classList.remove('sel'));
  if (el) el.classList.add('sel');
  const ff = FMAP[font] || FMAP.default;
  if (type === 'website') {
    document.body.style.fontFamily = ff;
    localStorage.setItem('vs_font_web', font);
    showToast('Font changed ✅', 'success');
  } else {
    document.querySelectorAll('.chat-ta,.ai-inp,.chat-bub,.ai-bub').forEach(e => e.style.fontFamily = ff);
    localStorage.setItem('vs_font_chat', font);
    showToast('Chat font changed ✅', 'success');
  }
}
function applyZoom(type, val) {
  const pct = parseInt(val);
  if (type === 'website') {
    document.documentElement.style.fontSize = (pct / 100 * 15) + 'px';
    localStorage.setItem('vs_zoom_web', val);
    const el = document.getElementById('zoom-website-label'); if (el) el.textContent = `${pct}%`;
    const sr = document.getElementById('sr-zoom-val'); if (sr) sr.textContent = pct + '%';
  } else {
    document.querySelectorAll('.chat-ta,.chat-bub,.ai-bub').forEach(e => e.style.fontSize = (pct / 100 * 14) + 'px');
    localStorage.setItem('vs_zoom_chat', val);
    const el = document.getElementById('zoom-chat-label'); if (el) el.textContent = `${pct}%`;
  }
}
function setChatBg(bg, el) {
  document.querySelectorAll('.cbg-card').forEach(c => c.classList.remove('sel'));
  if (el) el.classList.add('sel');
  const msgs = document.getElementById('group-msgs');
  if (!msgs) return;
  const bgMap = {
    default: '', nature: 'linear-gradient(135deg,#1a4a1a,#0d4a2a)',
    space: 'linear-gradient(135deg,#060d1f,#1a0a3a)',
    sunset: 'linear-gradient(135deg,#4a1a0d,#2a0a1a)',
    ocean: 'linear-gradient(135deg,#0a2a4a,#0a1a3a)'
  };
  msgs.style.background = bgMap[bg] || el?.style.background || '';
  localStorage.setItem('vs_chat_bg', bg);
  showToast('Background updated ✅', 'success');
}
function uploadChatBg(inp) {
  const file = inp.files[0]; if (!file) return;
  if (file.size > 3 * 1024 * 1024) { showToast('Image too large (max 3MB)', 'error'); return; }
  const r = new FileReader();
  r.onload = e => {
    const url = e.target.result;
    localStorage.setItem('vs_chat_bg_custom', url);
    const msgs = document.getElementById('group-msgs');
    if (msgs) msgs.style.backgroundImage = `url(${url})`;
    showToast('Background set ✅', 'success');
  };
  r.readAsDataURL(file);
}
function applyStoredPrefs() {
  const theme = localStorage.getItem('vs_theme');
  if (theme) { const c = document.querySelector(`.theme-card[data-theme="${theme}"]`); applyTheme(theme, c); }
  const fw = localStorage.getItem('vs_font_web'); if (fw) applyFont('website', fw, null);
  const fc = localStorage.getItem('vs_font_chat'); if (fc) applyFont('chat', fc, null);
  const zw = localStorage.getItem('vs_zoom_web'); if (zw) { const s = document.getElementById('zoom-website'); if (s) s.value = zw; applyZoom('website', zw); }
  const zc = localStorage.getItem('vs_zoom_chat'); if (zc) { const s = document.getElementById('zoom-chat'); if (s) s.value = zc; applyZoom('chat', zc); }
}

/* ── Stats with animated counter ── */
function animateNum(el, target) {
  if (!el) return;
  const dur = 1200, st = performance.now();
  const run = now => {
    const p = Math.min((now - st) / dur, 1);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.floor(e * target).toLocaleString('en-IN');
    if (p < 1) requestAnimationFrame(run);
  };
  requestAnimationFrame(run);
}
async function loadStats() {
  try {
    const d = await apiFetch('/api/stats');
    animateNum(document.getElementById('stat-users'),   d.totalUsers   || 0);
    animateNum(document.getElementById('stat-quizzes'), d.totalQuizzes || 0);
    animateNum(document.getElementById('stat-live'),   (d.liveGuests  || 0) + 1);
    animateNum(document.getElementById('stat-users2'),  d.totalUsers   || 0);
    animateNum(document.getElementById('stat-live2'),  (d.liveGuests  || 0) + 1);
    animateNum(document.getElementById('stat-q2'),      d.totalQuizzes || 0);
  } catch (e) {
    // Silently fail — stats are non-critical; set visible defaults
    ['stat-users','stat-users2'].forEach(id => { const el = document.getElementById(id); if(el && el.textContent==='0') el.textContent = '—'; });
  }
}
function startGuestPing() {
  if (token) return;
  let sid = sessionStorage.getItem('vs_sid');
  if (!sid) { sid = 'g_' + Math.random().toString(36).slice(2); sessionStorage.setItem('vs_sid', sid); }
  const ping = () => fetch(`${VS_CONFIG.API}/api/stats/ping`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: sid }) }).catch(() => { });
  ping(); setInterval(ping, 30000);
}

/* ── Notifications ── */
/* ═══════════════════════════════════════════════════════════════
   FEATURE (naya): "jab bhi koi message aaye notification jaani chahiye" -
   DM aur group chat dono ke liye ek unified badge (🔔 wale number mein
   jud jaata hai) + toast, jab tak app/tab khuli hai (background push
   nahi - uske liye alag Web Push system chahiye hoga, abhi ke polling
   architecture mein yahi sabse turant/testable raasta hai).
═══════════════════════════════════════════════════════════════ */
let _announceUnread = 0, _msgBadgeExtra = 0;
let _prevDMUnread = 0, _latestGroupMsgId = null, _seenGroupMsgId = localStorage.getItem('vs_group_seen_id') || null, _groupToasted = false;
let _msgPollTimer = null;

function _paintUnifiedBadge() {
  const b = document.getElementById('notif-badge');
  const total = _announceUnread + _msgBadgeExtra;
  if (b) { b.textContent = total > 9 ? '9+' : String(total); b.classList.toggle('hidden', !total); }
}

/** Group chat khulte hi (chat.js ke openGroupChat se) bulaya jaata hai -
    "naya group message" flag saaf ho jaata hai. */
function markGroupChatSeen() {
  if (_latestGroupMsgId) { _seenGroupMsgId = _latestGroupMsgId; localStorage.setItem('vs_group_seen_id', _seenGroupMsgId); }
  _groupToasted = false;
  _msgBadgeExtra = _prevDMUnread; // group ka contribution hata do - agla poll poora taaza gin lega
  _paintUnifiedBadge();
}

async function pollNewMessages(toastIfNew) {
  if (!token) { _msgBadgeExtra = 0; _paintUnifiedBadge(); return; }
  let unreadDMs = 0;
  try {
    const d = await apiFetch('/api/messages/conversations');
    unreadDMs = (d.conversations || []).reduce((a, c) => a + (c.unread || 0), 0);
  } catch (_) { /* logged out ya server down - chup chaap skip */ }
  if (toastIfNew && unreadDMs > _prevDMUnread) showToast('💬 Naya message aaya', 'info');
  _prevDMUnread = unreadDMs;

  let groupNew = false;
  try {
    const g = await apiFetch('/api/chat/latest');
    if (g.lastId) {
      _latestGroupMsgId = g.lastId;
      if (_seenGroupMsgId === null) { _seenGroupMsgId = g.lastId; localStorage.setItem('vs_group_seen_id', g.lastId); } // pehli baar - sab "already seen" maano
      groupNew = g.lastId !== _seenGroupMsgId;
    }
  } catch (_) {}
  const onGroupScreen = !!document.getElementById('screen-group-chat')?.classList.contains('active');
  if (onGroupScreen) { groupNew = false; if (_latestGroupMsgId) { _seenGroupMsgId = _latestGroupMsgId; localStorage.setItem('vs_group_seen_id', _seenGroupMsgId); } }
  if (toastIfNew && groupNew && !_groupToasted) { showToast('💬 Group mein naya message aaya', 'info'); _groupToasted = true; }
  if (!groupNew) _groupToasted = false;

  _msgBadgeExtra = unreadDMs + (groupNew ? 1 : 0);
  _paintUnifiedBadge();
}

async function refreshNotifBadge() {
  try {
    const d = await apiFetch('/api/notifications');
    const readIds = JSON.parse(localStorage.getItem('vs_read_notifs') || '[]');
    _announceUnread = (d.notifications || []).filter(n => !readIds.includes(String(n._id))).length;
  } catch (e) { console.warn('[Notification badge update failed]', e); }
  _paintUnifiedBadge();
  pollNewMessages(false); // baseline set karo (pehli baar toast nahi, sirf gin lo)
}

async function loadNotifications() {
  openSubScreen('screen-notifications');
  const list = document.getElementById('notif-list');
  list.innerHTML = '<div class="vs-loading-text">🔔 Loading notifications…</div>';
  try {
    const d = await apiFetch('/api/notifications');
    const items = d.notifications || [];
    const readIds = JSON.parse(localStorage.getItem('vs_read_notifs') || '[]');
    const unread = items.filter(n => !readIds.includes(String(n._id))).length;
    const badge = document.getElementById('notif-badge');
    if (badge) { badge.textContent = unread; badge.classList.toggle('hidden', unread === 0); }
    list.innerHTML = '';
    // FEATURE (naya): naye DM/group messages ka turant raasta, isi list ke
    // sabse upar - announcements se alag isliye ki wo yahan store nahi hote.
    if (_msgBadgeExtra > 0) {
      const mc = document.createElement('div');
      mc.className = 'notif-card unread';
      mc.style.cursor = 'pointer';
      mc.innerHTML = `<div class="notif-title">💬 ${_msgBadgeExtra} naye message${_msgBadgeExtra > 1 ? 's' : ''}</div><div class="notif-body">Dekhne ke liye tap karein</div>`;
      mc.addEventListener('click', () => { closeSubScreen('screen-notifications'); openChatList(); });
      list.appendChild(mc);
    }
    if (!items.length) {
      if (!_msgBadgeExtra) list.innerHTML = '<div class="vs-empty"><span class="ve-icon">🔔</span>No notifications yet</div>';
      return;
    }
    items.forEach(n => {
      const d2 = new Date(n.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      const isRead = readIds.includes(String(n._id));
      const card = document.createElement('div');
      card.className = `notif-card${isRead ? '' : ' unread'}${n.pinned ? ' pinned' : ''}`;
      // FIX (real bug - stored XSS): n.title/n.body aate hain backend
      // /api/notifications se (Owner/Admin panel se likhe jaate hain) -
      // pehle seedha innerHTML mein jaate the. Agar kabhi admin account
      // compromise ho ya galti se koi HTML/script waala text type ho
      // jaaye, to wo HAR user ke browser mein chal jaata (stored XSS,
      // sabse khatarnaak type - ek jagah inject karo, sab affected).
      // Ab escapeHtml() se guzarte hain, jaisa baaki poore app mein
      // user-controlled text ke saath hota hai.
      card.innerHTML = `<div class="notif-title">${n.pinned ? '📌 ' : ''}${_escH(n.title)}</div><div class="notif-body">${_escH(n.body)}</div><div class="notif-date">${d2}</div>`;
      list.appendChild(card);
    });
    const allIds = items.map(n => String(n._id));
    localStorage.setItem('vs_read_notifs', JSON.stringify(allIds));
    if (badge) badge.classList.add('hidden');
    apiFetch('/api/notifications/read', { method: 'PUT' }).catch(() => { });
  } catch (e) { list.innerHTML = `<div class="vs-empty">${_escH(e.message)}</div>`; }
}


/* ── Game Tab Switcher ── */
function switchGameTab(panel, btn) {
  document.querySelectorAll('.gtab').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.game-panel').forEach(p => p.classList.remove('active'));
  if (btn) btn.classList.add('active');
  const el = document.getElementById(`gpanel-${panel}`);
  if (el) el.classList.add('active');
  if (panel === 'ranks') loadInlineLeaderboard();
}

async function loadInlineLeaderboard() {
  const list = document.getElementById('inline-leaderboard-list');
  if (!list) return;
  list.innerHTML = '<div class="vs-loading-text">Loading…</div>';
  try {
    const d = await apiFetch('/api/game/leaderboard/top');
    const lb = d.leaderboard || [];
    const medals = ['🥇','🥈','🥉'];
    if (!lb.length) {
      list.innerHTML = '<div class="vs-empty" style="padding:30px 0"><span class="ve-icon">🏆</span>कोई ranking नहीं।<br>Online games खेलें!</div>';
      return;
    }
    list.innerHTML = lb.map((p, i) => `
      <div class="lb-row ${i < 3 ? 'top3' : ''}">
        <div class="lb-rank">${medals[i] || '#'+(i+1)}</div>
        <div class="lb-av">${_escH(p.avatar || '🎓')}</div>
        <div class="lb-info"><div class="lb-name">${_escH(p.name)}</div><div class="lb-sub">${p.wins}W · ${p.losses}L · ${p.draws}D</div></div>
        <div class="lb-pts"><span>${p.points}</span><small>pts</small></div>
      </div>`).join('');
  } catch(e) {
    list.innerHTML = '<div class="vs-empty" style="padding:30px 0"><span class="ve-icon">🏆</span>कोई ranking नहीं।<br>Online games खेलें!</div>';
  }
}

/* ── Search History ── */
const SEARCH_HIST_KEY = 'vs_search_hist';
function saveSearchQuery(q) {
  if (!q || q.length < 2) return;
  let h = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || '[]');
  h = [q, ...h.filter(x => x !== q)].slice(0, 20);
  localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(h));
}
window.clearSearchHistory = function() {
  localStorage.removeItem(SEARCH_HIST_KEY);
  renderSearchHistory();
  showToast('Search history cleared', 'info');
};
function renderSearchHistory() {
  const list = document.getElementById('search-hist-list');
  if (!list) return;
  const h = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || '[]');
  if (!h.length) {
    list.innerHTML = '<div class="vs-empty">कोई recent search नहीं</div>';
    return;
  }
  // FIX (real bug): pehle query seedha `onclick="applySearchFromHistory('${q}')"`
  // mein string-concat hoti thi - sirf single-quote (') escape hoti thi.
  // Agar kisi purani search mein " ya </script> jaisa kuch ho (jaise
  // "iPhone 15" ya HTML jaisa dikhne wala text), to wo attribute/tag se
  // BAAHAR nikal ke arbitrary HTML/JS inject kar sakta tha (self-XSS -
  // apni hi search history se). Ab data-attribute + event delegation
  // (poore app mein jo pattern already use hota hai, jaise player.js) -
  // koi string-concat-into-HTML nahi, isliye koi bhi character safe hai.
  list.innerHTML = h.map(q => `
    <div class="sh-row" data-query="${_escH(q)}">
      <span class="sh-icon">🔍</span>
      <span class="sh-text">${_escH(q)}</span>
      <span class="sh-arrow">→</span>
    </div>`).join('');
}
document.addEventListener('click', (e) => {
  const row = e.target.closest('.sh-row');
  if (row) applySearchFromHistory(row.dataset.query);
});
window.applySearchFromHistory = function(q) {
  const inp = document.getElementById('user-search-inp');
  if (inp) { inp.value = q; inp.dispatchEvent(new Event('input')); }
  closeSubScreen('screen-search-history');
};
window.openSearchHistory = function() {
  openSubScreen('screen-search-history');
  renderSearchHistory();
};
window.switchGameTab = switchGameTab;

/* ── User Search ── */
let _searchTimer = null;
function initUserSearch() {
  const inp = document.getElementById('user-search-inp');
  const drop = document.getElementById('search-results-dropdown');
  const clearBtn = document.getElementById('search-clear-btn');
  if (!inp || !drop) return;
  inp.addEventListener('input', () => {
    const q = inp.value.trim();
    if (clearBtn) clearBtn.style.display = q ? 'block' : 'none';
    clearTimeout(_searchTimer);
    if (!q || q.length < 2) { drop.style.display = 'none'; return; }
    _searchTimer = setTimeout(() => doUserSearch(q), 320);
  });
  inp.addEventListener('blur', () => { setTimeout(() => { drop.style.display = 'none'; }, 200); });
}
window.clearSearch = function () {
  const inp = document.getElementById('user-search-inp');
  const drop = document.getElementById('search-results-dropdown');
  const cb = document.getElementById('search-clear-btn');
  if (inp) inp.value = '';
  if (drop) drop.style.display = 'none';
  if (cb) cb.style.display = 'none';
};
async function doUserSearch(q) {
  const drop = document.getElementById('search-results-dropdown');
  if (!drop) return;
  drop.innerHTML = '<div style="padding:14px;text-align:center;color:var(--text3);font-size:.82rem">🔍 Searching…</div>';
  drop.style.display = 'block';
  try {
    saveSearchQuery(q);
    const d = await apiFetch(`/api/users/search?q=${encodeURIComponent(q)}`);
    const users = d.users || [];
    if (!users.length) { drop.innerHTML = '<div style="padding:14px;text-align:center;color:var(--text3);font-size:.82rem">No students found</div>'; return; }
    // FIX (real bug): u.photo pehle seedha `src="${u.photo}"` mein jaata
    // tha (agar photo URL mein " ho to attribute se bahar nikal sakta
    // tha), aur u.id ek inline onclick mein string-concat hota tha. Ab
    // dono attribute-safe escapeHtml() se guzarte hain, aur click ek
    // data-attribute + delegated listener (neeche) se hota hai - koi bhi
    // ID/URL value safe hai, chahe usme kuch bhi character ho.
    drop.innerHTML = users.map(u => `
      <div class="vs-search-result-row" data-user-id="${_escH(u.id)}" style="display:flex;align-items:center;gap:11px;padding:12px 14px;cursor:pointer;border-bottom:1px solid var(--border);transition:background .15s" onmouseover="this.style.background='rgba(59,130,246,.08)'" onmouseout="this.style.background=''">
        <div style="width:38px;height:38px;border-radius:12px;background:linear-gradient(135deg,var(--blue),var(--purple));display:flex;align-items:center;justify-content:center;font-size:1.2rem;flex-shrink:0;overflow:hidden">${u.photo ? `<img src="${_escH(u.photo)}" style="width:100%;height:100%;object-fit:cover">` : (u.avatar || '🎓')}</div>
        <div>
          <div style="font-weight:700;font-size:.88rem">${_escH(u.name)}${premiumBadgeHtml(u.isPremium, u.tier)}</div>
          <div style="font-size:.72rem;color:var(--text3)">${u.username ? '@'+_escH(u.username) : _escH(u.examPrep || 'Student')}</div>
        </div>
      </div>`).join('');
  } catch (e) { drop.innerHTML = `<div style="padding:14px;text-align:center;color:var(--rose);font-size:.82rem">${_escH(e.message)}</div>`; }
}
document.addEventListener('click', (e) => {
  const row = e.target.closest('.vs-search-result-row');
  if (row && row.dataset.userId) openUserProfile(row.dataset.userId);
});
// FIX: pehle sirf &, <, > escape karta tha (" nahi) - dekho js/shared.js
// ke comment. Ab canonical, attribute-safe escapeHtml() par delegate.
function _escH(s) { return escapeHtml(s); }

/* ── Password Toggle ── */
window.togglePw = function (id, btn) {
  const inp = document.getElementById(id); if (!inp) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  btn.textContent = show ? '🙈' : '👁️';
};

/* ── Bind Events ── */
function bindEvents() {
  document.getElementById('login-form').addEventListener('submit', e => {
    e.preventDefault();
    doLogin(document.getElementById('l-email').value.trim(), document.getElementById('l-pass').value);
  });
  document.getElementById('signup-form').addEventListener('submit', e => {
    e.preventDefault();
    const name = document.getElementById('s-name').value.trim();
    const email = document.getElementById('s-email').value.trim();
    const password = document.getElementById('s-pass').value;
    if (!name || !email || !password) return;
    goToContactStep(name, email, password);
  });
  document.getElementById('s-skip-btn')?.addEventListener('click', () => finishSignup(true));
  document.getElementById('s-contact-btn')?.addEventListener('click', () => finishSignup(false));
  document.getElementById('g-open-btn')?.addEventListener('click', openBriefcase);
  document.getElementById('ghibli-stage')?.addEventListener('click', openBriefcase);
  document.getElementById('auth-modal').addEventListener('click', e => { if (e.target.id === 'auth-modal') closeAuth(); });
  document.getElementById('btn-notif').addEventListener('click', loadNotifications);
  document.getElementById('btn-chat-top').addEventListener('click', openChatList);
  document.getElementById('top-avatar').addEventListener('click', () => {
    if (token) { ProfileModule.render(); openSubScreen('screen-profile-panel'); }
    else openAuth('login');
  });
  document.getElementById('btn-confirm-delete')?.addEventListener('click', async () => {
    if (document.getElementById('delete-confirm-inp').value !== 'DELETE') { showToast('Type "DELETE" to confirm', 'error'); return; }
    try { await apiFetch('/api/auth/account', { method: 'DELETE' }); showToast('Account deleted', 'info'); doLogout(); }
    catch (e) { showToast('Error: ' + e.message, 'error'); }
  });
  ['tog-public', 'tog-online', 'tog-lastseen'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', async () => {
      if (!token) return;
      try {
        await apiFetch('/api/auth/privacy', {
          method: 'PUT',
          body: JSON.stringify({
            isPublic: document.getElementById('tog-public')?.checked,
            showOnline: document.getElementById('tog-online')?.checked,
            showLastSeen: document.getElementById('tog-lastseen')?.checked
          })
        });
      } catch (e) { console.warn('[Privacy toggle save failed]', e); }
    });
  });
}

/* ── Loading Particles ── */
function spawnParticles() {
  const pw = document.getElementById('ld-particles-wrap');
  if (!pw) return;
  const colors = ['#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#06b6d4'];
  for (let i = 0; i < 16; i++) {
    const p = document.createElement('div'); p.className = 'ld-p';
    const sz = Math.random() * 8 + 3;
    p.style.cssText = `width:${sz}px;height:${sz}px;left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-duration:${Math.random() * 4 + 3}s;animation-delay:${Math.random() * 3}s;border-radius:${Math.random() > 0.5 ? '50%' : '3px'}`;
    pw.appendChild(p);
  }
}

/* ── INIT ── */
async function init() {
  spawnParticles();
  applyStoredPrefs();
  bindEvents();

  if (localStorage.getItem('vs_session_expired')) {
    localStorage.removeItem('vs_session_expired');
    setTimeout(() => showToast('Session expired. Please log in again.', 'info'), 1800);
  }

  if (token) {
    try {
      const me = await apiFetch('/api/auth/me');
      userData = me.user;
      localStorage.setItem('vs_user', JSON.stringify(userData));
      // FEATURE (naya): har load par current account switcher-list mein
      // taaza ho jaata hai - purane (feature se pehle wale) logged-in users
      // bhi apne aap list mein aa jaate hain, kuch alag se karna nahi padta.
      if (typeof AccountSwitcher !== 'undefined') AccountSwitcher.remember(userData, token);
    } catch (e) {
      // sirf sach mein galat/expire token par logout; server so raha ho ya DB band ho to login bana rahe
      if (e.status === 401) {
        token = null; userData = null;
        localStorage.removeItem('vs_token');
        localStorage.removeItem('vs_user');
      }
    }
  }

  updateAuthUI();
  initUserSearch();

  QuizModule.init();
  TypingModule.init();
  ChatModule.init();
  ProfileModule.init();
  GamesModule.init();
  SocialModule.init();

  // FIX: bind typing submit button (aur `window.TypingModule` bug fix -
  // TypingModule bhi top-level const hai, window ka property nahi banta)
  document.getElementById('btn-typing-submit-main')?.addEventListener('click', () => {
    if (typeof TypingModule !== 'undefined' && typeof TypingModule.submitEarly === 'function') {
      TypingModule.submitEarly();
    }
  });

  loadStats();
  startGuestPing();
  setInterval(loadStats, 60000);

  refreshNotifBadge();   // broadcast guest ko bhi dikhe
  // FEATURE (naya): message-badge/toast - pehla call sirf baseline set
  // karta hai (refreshNotifBadge ke andar, toast nahi), uske baad har
  // 25s mein check hota hai aur tab wapas foreground mein aane par bhi.
  if (_msgPollTimer) clearInterval(_msgPollTimer);
  _msgPollTimer = setInterval(() => pollNewMessages(true), 25000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && token) pollNewMessages(true); });

  history.replaceState({ tab: 'home', type: 'tab' }, '', '#home');
  await new Promise(r => setTimeout(r, 1100));
  hideLoader();

  if (_deepLinkWatchToken) {
    // FIX (asli root cause #3): player.js mein `const PlayerModule = (() =>
    // {...})()` top-level const hai - VS_CONFIG waali hi wajah se ye
    // KABHI `window.PlayerModule` nahi banta, chahe player.js load ho
    // chuka ho. Isliye `if (window.PlayerModule)` hamesha false aata
    // tha aur deep-link redirect silently skip ho jaata tha - token
    // sahi hone, files deploy hone, env var sahi hone ke baad bhi sirf
    // Home page dikhti thi. Ab `typeof` se bare identifier check karte
    // hain (jo same-page global scope se available hota hai), jaisa
    // `_api()` mein VS_CONFIG ke liye pehle se kiya hua hai.
    console.log('[Player] deep-link watch token mila:', _deepLinkWatchToken, '| PlayerModule ready:', typeof PlayerModule !== 'undefined');
    if (typeof PlayerModule !== 'undefined') {
      switchTab('player');
      PlayerModule.openDirectToken(_deepLinkWatchToken);
    }
  }
}

document.addEventListener('DOMContentLoaded', init);
