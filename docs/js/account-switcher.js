/* VidyaSagar v6 — account-switcher.js
   FEATURE (naya): "Ek se aadhik account hone par switch ka option" - Instagram
   ke "add account" jaisa hi: is browser/device se jitni baar bhi login/signup
   hua hai, har account ka token yahin (localStorage, device-only - kahin
   bheja nahi jaata) saved rehta hai, taaki dobara password daale bina ek tap
   mein switch ho sake. doLogin()/doSignup() safal hote hi remember() bulate
   hain (dekho app.js). */
const AccountSwitcher = (() => {
  const KEY = 'vs_accounts';

  function _list() {
    try { const l = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(l) ? l : []; }
    catch (_) { return []; }
  }
  function _save(list) { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 6))); }

  function remember(user, tok) {
    if (!user?.id || !tok) return;
    const list = _list().filter(a => String(a.id) !== String(user.id));
    list.unshift({
      id: user.id, name: user.name, username: user.username || '',
      avatar: user.avatar || '🎓', photo: user.photo || '', token: tok,
    });
    _save(list);
  }
  function forget(id) { _save(_list().filter(a => String(a.id) !== String(id))); }

  function _avatarHtml(a) {
    if (a.photo) return `<img src="${escapeHtml(a.photo)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`;
    return escapeHtml(a.avatar || '🎓');
  }

  function openPicker() {
    document.querySelector('.acs-ov')?.remove();
    const list = _list();
    const rows = list.map(a => {
      const isCurrent = userData && String(a.id) === String(userData.id);
      return `<div class="acs-row${isCurrent ? ' acs-current' : ''}" data-id="${a.id}">
        <div class="acs-av">${_avatarHtml(a)}</div>
        <div class="acs-mid"><div class="acs-name">${escapeHtml(a.name)}</div><div class="acs-sub">${a.username ? '@' + escapeHtml(a.username) : ''}${isCurrent ? ' · Abhi active' : ''}</div></div>
        ${isCurrent ? '<span class="acs-tick">✓</span>' : `<button class="acs-remove" data-remove="${a.id}" title="List se hatao">✕</button>`}
      </div>`;
    }).join('') || '<p style="text-align:center;color:var(--text3);padding:10px 0">Koi doosra saved account nahi</p>';

    const ov = document.createElement('div');
    ov.className = 'modal-ov acs-ov';
    ov.style.zIndex = 900;
    ov.innerHTML = `<div class="hf-box" role="dialog" aria-modal="true" aria-label="Switch Account">
      <h3>🔄 Switch Account</h3>
      <p>Ek tap mein doosre account par jaayein — password dobara nahi daalna padega.</p>
      <div class="acs-list">${rows}</div>
      <button class="btn-ghost w100" data-a="add" style="margin-top:12px">➕ Naya account add karein</button>
      <div style="text-align:center"><button class="lim-close" data-a="close">Band karein</button></div>
    </div>`;
    document.body.appendChild(ov);
    ov.addEventListener('click', e => {
      if (e.target === ov) { ov.remove(); return; }
      const act = e.target.closest('[data-a]')?.dataset.a;
      if (act === 'close') { ov.remove(); return; }
      if (act === 'add') { ov.remove(); closeSubScreen('screen-profile-panel'); openAuth('login'); return; }
      const removeId = e.target.closest('[data-remove]')?.dataset.remove;
      if (removeId) { e.stopPropagation(); forget(removeId); openPicker(); return; }
      const row = e.target.closest('.acs-row:not(.acs-current)');
      if (row) switchTo(row.dataset.id);
    });
  }

  async function switchTo(id) {
    const acc = _list().find(a => String(a.id) === String(id));
    if (!acc) return;
    document.querySelector('.acs-ov')?.remove();
    const prevToken = token; // galti se stale nikla to isi par wapas aana hai
    showToast('Switch ho raha hai…', 'info');
    token = acc.token;
    try {
      const d = await apiFetch('/api/auth/me');
      userData = d.user;
      localStorage.setItem('vs_token', token);
      localStorage.setItem('vs_user', JSON.stringify(userData));
      remember(userData, token); // naam/avatar badla ho to taaza ho jaaye
      touchActivity();
      updateAuthUI();
      closeSubScreen('screen-profile-panel');
      ProfileModule.render();
      loadStats();
      refreshNotifBadge();
      if (typeof HomeSong !== 'undefined') HomeSong.rotateOnLogin();
      showToast(`${userData.name} par switch ho gaya ✅`, 'success');
    } catch (e) {
      token = prevToken; // current session ko bilkul chhua nahi (localStorage change hi nahi hui thi)
      forget(id);
      showToast('Ye account ab login nahi hai - dubara login karna hoga', 'error');
    }
  }

  return { remember, forget, openPicker, switchTo };
})();
window.AccountSwitcher = AccountSwitcher;
