/* ═══════════════════════════════════════════════════════════════
   VidyaSagar — js/player.js (FRONTEND)
   "Player" tab - Watch Online, clevra_bot (Telegram bot) ke
   /api/catalog aur /api/web-watch se baat karta hai.

   Login zaroori NAHI hai - har visitor ek localStorage UUID
   (vs_player_visitor_id) se track hota hai. Non-premium Telegram
   users jaisi hi policy: "1 video / N din" - bot ke apne
   POST_TRIAL_COOLDOWN_DAYS jitna hi (dekho backend config.py).
═══════════════════════════════════════════════════════════════ */
const PlayerModule = (() => {
  'use strict';

  let _items = [];
  let _currentQuery = '';
  let _searchTimer = null;
  let _loading = false;
  let _session = null;       // VSMedia: file ke andar ke audio/subtitle tracks
  let _localFile = null;     // local video (tracks padhne ke liye File chahiye)
  let _recentTitle = null;   // Recent ring + resume ke liye
  let _resumeAt = 0, _savedAt = 0;

  /* ── Visitor ID (login nahi hai, isliye browser me persist karte hain) ── */
  function _getVisitorId() {
    let id = localStorage.getItem('vs_player_visitor_id');
    if (!id) {
      id = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : 'v-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      localStorage.setItem('vs_player_visitor_id', id);
    }
    return id;
  }

  // FIX: pehle DOM-based tha (div.textContent -> div.innerHTML), jo TEXT
  // NODE serialization use karta hai - wo " character ko escape NAHI
  // karta. Isi function ka result yahin file mein attribute ke andar bhi
  // likha jaata hai (jaise data-title="${_esc(it.name)}") - agar kisi
  // catalog item ke naam mein " ho, to wo attribute se bahar nikal ke
  // arbitrary HTML inject kar sakta tha. Ab canonical, attribute-safe
  // escapeHtml() par delegate (dekho js/shared.js).
  function _esc(s) { return escapeHtml(s); }

  function _api(path) {
    // FIX (asli root cause): config.js mein `const VS_CONFIG` hai - top-level
    // const/let KABHI window ka property nahi banta, isliye `window.VS_CONFIG`
    // hamesha undefined tha, chahe VS_CONFIG khud available ho. Isse har API
    // call ka base HAMESHA '' ban jaata tha - matlab fetch VidyaSagar ke apne
    // domain (ignitaverse.github.io) par jaati thi, clevra-bot par nahi, aur
    // wahan se GitHub Pages ka apna 404 HTML page wapas aata tha (isiliye
    // "Unexpected token '<', <!DOCTYPE" wali JSON-parse error). Ab `typeof`
    // se check karte hain, jo bare identifier ko sahi dhoondh leta hai.
    const base = (typeof VS_CONFIG !== 'undefined' && VS_CONFIG.WATCH_API) ? VS_CONFIG.WATCH_API : '';
    return base.replace(/\/$/, '') + path;
  }

  /* ── Catalog load / search ── */
  async function loadCatalog(query) {
    if (_loading) return;
    _loading = true;
    _currentQuery = (query || '').trim();
    const grid = document.getElementById('pl-grid');
    if (grid) grid.innerHTML = '<div class="vs-loading-text">Load हो रहा है…</div>';

    try {
      const url = _api('/api/catalog?q=' + encodeURIComponent(_currentQuery) + '&limit=60');
      const res = await fetch(url);
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Load fail');
      _items = data.items || [];
      _renderGrid();
    } catch (e) {
      const detail = (e && e.message) ? e.message : String(e);
      console.error('[Player] catalog load failed - actual error:', e);
      if (grid) {
        grid.innerHTML =
          '<div class="pl-empty">⚠️ Catalog load nahi ho paya।<br>' +
          '<small style="opacity:.65;word-break:break-all">Technical: ' + _esc(detail) + '</small></div>';
      }
    } finally {
      _loading = false;
    }
  }

  function _formatDuration(totalSeconds) {
    const s = Number(totalSeconds);
    if (!s || s <= 0) return null;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function _renderGrid() {
    const grid = document.getElementById('pl-grid');
    if (!grid) return;
    if (!_items.length) {
      const msg = _currentQuery
        ? `😕 "${_esc(_currentQuery)}" ke liye kuch nahi mila`
        : '😕 Abhi catalog khaali hai';
      grid.innerHTML = `<div class="pl-empty">${msg}</div>`;
      return;
    }
    grid.innerHTML = _items.map(it => {
      const dur = _formatDuration(it.duration_seconds);
      const thumbSrc = it.thumb_id ? _api('/api/thumbnail?id=' + encodeURIComponent(it.thumb_id)) : null;
      return `
      <div class="pl-card" data-title="${_esc(it.name)}">
        <div class="pl-card-thumb">
          ${thumbSrc
            ? `<img src="${_esc(thumbSrc)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'pl-card-icon',textContent:'🎬'}))">`
            : `<div class="pl-card-icon">🎬</div>`}
          ${dur ? `<span class="pl-card-duration">${_esc(dur)}</span>` : ''}
        </div>
        <div class="pl-card-title">${_esc(it.name)}</div>
        <div class="pl-card-meta">
          ${it.year ? `<span class="pl-tag pl-tag-year">${_esc(it.year)}</span>` : ''}
          ${(it.qualities || []).slice(0, 2).map(q => `<span class="pl-tag pl-tag-q">${_esc(q)}</span>`).join('')}
        </div>
        ${it.channel_title ? `<div class="pl-card-channel">📡 ${_esc(it.channel_title)}</div>` : ''}
      </div>
    `;
    }).join('');
  }

  /* ── Play: roz ki limit server ginta hai (guest 1, login 3, Premium unlimited) ── */
  let _currentItem = null; // abhi khula hua catalog item (language/up-next ke liye)
  // FEATURE (naya, language-switch fix ke liye zaroori): is session mein
  // abhi jo video khula hai wo 'anon' (free-watch) ya 'member' (login+
  // cooldown) raaste se aaya - dekho _switchLanguage() neeche, isse pata
  // chalta hai ki language badalte waqt WAHI raasta dobara istemaal karna
  // hai, poora gate (free-watch-flag / cooldown-check) dobara nahi.
  let _lastWatchMode = null;

  async function _requestDirect(title, language) {
    const res = await fetch(_api('/api/web-watch'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: title, visitor_id: _getVisitorId(), language: language }),
    });
    return { data: await res.json(), mode: 'anon' };
  }
  async function _requestStream(title, language) {
    const tok = (typeof token !== 'undefined' && token) ? token : '';
    const headers = { 'Content-Type': 'application/json' };
    if (tok) headers.Authorization = 'Bearer ' + tok;
    // Render ka free server so raha ho to pehli request 30-60s le sakti hai
    const slow = setTimeout(() => _toast('Server jaag raha hai, thoda rukein…', 'info'), 5000);
    try {
      const res = await fetch((VS_CONFIG.API || '').replace(/\/$/, '') + '/api/player/watch', {
        method: 'POST', headers,
        body: JSON.stringify({ title: title, language: language, visitorId: _getVisitorId() }),
        // guest: 8s mein jawab na aaye to seedha bot se; member: koi time-limit nahi (pehle jaisa)
        signal: !tok && window.AbortSignal && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (data.success) return { data, mode: tok ? 'member' : 'anon' };
      if (data.reason === 'limit') return { limit: true, data };
      // backend purana/so raha ho to guest ke liye video phir bhi chale (bot seedha)
      if (!tok && (res.status === 401 || res.status >= 500)) return _requestDirect(title, language);
      return { data };
    } catch (e) {
      if (!tok) return _requestDirect(title, language);
      throw e;
    } finally { clearTimeout(slow); }
  }

  async function playTitle(title, opts) {
    if (!title) return;
    opts = opts || {};
    const language = opts.language || null;
    const banner = document.getElementById('pl-cooldown-banner');
    if (banner) banner.classList.add('hidden');
    _currentItem = _items.find(it => it.name === title) || null;
    try {
      const r = await _requestStream(title, language);
      if (r.limit) { window.Premium?.showLimit('movie'); return; }
      const data = r.data;
      if (data.success) {
        _lastWatchMode = r.mode;
        const thumb = _currentItem?.thumb_id || window.RecentRing?.get(title)?.th;
        _openPlayer(_api(data.stream_url), title, data.file_size);
        _recentTitle = title;
        window.RecentRing?.add(title, thumb);
        window.Premium?.refreshQuota();
        return;
      }
      if (data.reason === 'login_required') {
        _toast('Aage dekhne ke liye free login/signup karein 🎉', 'info');
        if (typeof openAuth === 'function') openAuth('login');
      } else if (data.reason === 'cooldown') _showCooldown(data.next_allowed_at);
      else _toast(data.message || 'Ye video abhi available nahi hai।', 'error');
    } catch (e) {
      console.warn('[Player] watch failed:', e.message);
      _toast('Kuch gadbad hui, dobara try karein।', 'error');
    }
  }

  async function playRecent(title) {
    if (!_items.length) { try { await loadCatalog(''); } catch (_) {} }
    return playTitle(title);
  }

  function _showCooldown(nextAllowedAt) {
    const banner = document.getElementById('pl-cooldown-banner');
    if (!banner) return;
    const msLeft = (Number(nextAllowedAt) * 1000) - Date.now();
    if (msLeft <= 0) {
      banner.textContent = '✅ Ab aap ek naya video dekh sakte hain - koi bhi card dabao।';
    } else {
      const totalHrs = Math.ceil(msLeft / 3600000);
      const days = Math.floor(totalHrs / 24);
      const hrs = totalHrs % 24;
      const when = days > 0 ? `${days} din ${hrs} ghante` : `${totalHrs} ghante`;
      banner.textContent =
        `⏳ Free limit khatam - agla video ${when} baad dekh sakte hain। ` +
        `Telegram Bot par Premium lekar ye limit hata sakte hain।`;
    }
    banner.classList.remove('hidden');
    banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // Language badalna: wahi video dobara nahi ginti (server title se pehchanta hai)
  async function _switchLanguage(lang) {
    if (!_currentItem) return;
    const title = _currentItem.name, item = _currentItem;
    try {
      const r = await _requestStream(title, lang);   // wahi title - limit dobara nahi ginti
      if (r.limit) { window.Premium?.showLimit('movie'); return; }
      const data = r.data;
      if (data.success) {
        _lastWatchMode = r.mode;
        _currentItem = item;
        _openPlayer(_api(data.stream_url), title, data.file_size);
        _recentTitle = title;
        return;
      }
      if (data.reason === 'cooldown') _showCooldown(data.next_allowed_at);
      else _toast(data.message || 'Is language mein video load nahi ho paayi।', 'error');
    } catch (e) {
      console.warn('[Player] language switch failed:', e.message);
      _toast('Language switch nahi ho paaya, dobara try karein।', 'error');
    }
  }

  /* ── Deep-link se aaya token (Telegram ke Watch Online button se) -
     ye token bot ki taraf se already force-sub/rate-limit check karke
     bana hai, isliye yahan koi anonymous/login cooldown check nahi -
     seedha player khol dete hain. ── */
  function openDirectToken(token) {
    if (!token) return;
    _currentItem = null; // deep-link ke paas catalog item info nahi hota (sirf token)
    _openPlayer(_api('/stream/' + token), '🎬 Video');
  }

  /* ── Video modal ── */
  const _MEDIA_ERROR_TEXT = {
    1: 'MEDIA_ERR_ABORTED - load beech mein rok diya gaya',
    2: 'MEDIA_ERR_NETWORK - network/stream fail hui (URL, CORS, ya server error ho sakta hai)',
    3: 'MEDIA_ERR_DECODE - video decode nahi ho paya (corrupt/unsupported encoding)',
    4: 'MEDIA_ERR_SRC_NOT_SUPPORTED - is URL/format ko browser support nahi karta (galat URL ho sakta hai)',
  };

  function _toast(msg, type) {
    // FIX (real bug - "smooth playback" complaint): ye helper pehle se
    // maujood tha lekin poore file mein kabhi istemal hi nahi hota tha -
    // har error path seedha `alert()` call karta tha. `alert()` JS thread
    // ko BLOCK karta hai, aur agar user fullscreen mein video dekh raha
    // ho to zyaadatar browsers alert dikhte hi fullscreen se AUTOMATICALLY
    // bahar nikaal dete hain - matlab ek chhota transient error (jaise
    // "language switch fail hui") bhi poora immersive playback experience
    // tod deta tha. Ab har jagah isi non-blocking toast se guzarta hai.
    if (typeof showToast === 'function') showToast(msg, type || 'info');
    else alert(msg);
  }

  function _formatTime(sec) {
    sec = isFinite(sec) && sec > 0 ? sec : 0;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  // Local (device se select ki gayi) file ka blob URL yahan track karte
  // hain - closePlayer() par revoke karna zaroori hai warna memory leak
  // hoti rehti hai (har naye file select par purana blob RAM mein reh
  // jaata, tab band hone tak).
  let _activeBlobUrl = null;
  let _diagTimer = null;

  // FEATURE: kabhi-kabhi video.onerror kabhi fire hi nahi hota - file
  // "successfully" load ho jaati hai par ek track (video ya audio) us
  // device/browser ke codec se decode hi nahi ho paata (jaise HEVC video
  // jo purane Android WebView support nahi karte, par AAC audio chal
  // jaata hai) - result: sirf awaaz, tasveer nahi (ya ulta). Ye koi
  // MEDIA_ERROR nahi hai, isliye alag se detect karna padta hai.
  function _hasAudioTrack(video) {
    if (typeof video.mozHasAudio === 'boolean') return video.mozHasAudio;
    if (typeof video.webkitAudioDecodedByteCount === 'number') return video.webkitAudioDecodedByteCount > 0;
    if (video.audioTracks && typeof video.audioTracks.length === 'number') return video.audioTracks.length > 0;
    return null; // is browser mein pata karne ka koi tareeka nahi hai
  }

  function _runDiagnostics(video, warnEl) {
    clearTimeout(_diagTimer);
    if (!warnEl) return;
    warnEl.classList.add('hidden');
    _diagTimer = setTimeout(() => {
      if (video.paused || video.ended || video.readyState < 2) return;
      const hasVideo = video.videoWidth > 0 && video.videoHeight > 0;
      const hasAudio = _hasAudioTrack(video);
      let msg = null;
      if (!hasVideo) {
        msg = '⚠️ Sirf awaaz chal rahi hai, tasveer nahi dikh rahi - is file ka video is device/browser ke codec se decode nahi ho pa raha. Koi doosra browser (Chrome) ya device try karo.';
      } else if (hasAudio === false) {
        msg = '⚠️ Sirf tasveer dikh rahi hai, awaaz nahi aa rahi - is file ka audio is device/browser ke codec se decode nahi ho pa raha.';
      }
      if (msg) { warnEl.textContent = msg; warnEl.classList.remove('hidden'); }
    }, 2500);
  }

  let _currentStreamUrl = null; // FEATURE (naya): favorite-player grid / download / copy-link ke liye

  function _formatFileSize(bytes) {
    if (!bytes || bytes <= 0) return null;
    const gb = bytes / (1024 * 1024 * 1024);
    if (gb >= 1) return gb.toFixed(2) + ' GB';
    const mb = bytes / (1024 * 1024);
    return mb.toFixed(0) + ' MB';
  }

  let _loadTimeoutTimer = null;

  function _clearLoadTimeout() {
    if (_loadTimeoutTimer) { clearTimeout(_loadTimeoutTimer); _loadTimeoutTimer = null; }
  }

  // FEATURE (naya): "% wala animation" - initial load AUR beech-mein-
  // stall (dekho _setupSmartBuffering) dono jagah reuse hota hai, taaki
  // user ko hamesha pata rahe ki ye genuinely data la raha hai, atka
  // hua/toota hua nahi.
  function _updateLoadingPercent(video) {
    const pctEl = document.getElementById('pl-video-loading-pct');
    if (!pctEl) return;
    if (!video.duration || !isFinite(video.duration) || !video.buffered || video.buffered.length === 0) {
      pctEl.textContent = ''; // duration abhi pata nahi - sirf spinner dikhta rahega
      return;
    }
    const bufferedEnd = video.buffered.end(video.buffered.length - 1);
    const percent = Math.min(100, Math.round((bufferedEnd / video.duration) * 100));
    pctEl.textContent = percent + '%';
  }

  /* ══════════════════════════════════════════════════════════════
     FEATURE (naya): YouTube-jaisa smooth playback ke liye helpers
     1) Seek-bar par "buffered" hissa dikhana (kitna aage ka data aa chuka)
     2) Stall watchdog - agar connection chup-chaap atak jaaye (na error,
        na data), to wahi se (currentTime se) stream dobara kholna
     3) Double-tap / arrow-key se +-10s skip, jo seek ko debounce karta
        hai (1 hi Range request, har tap par nahi)
  ══════════════════════════════════════════════════════════════ */
  const SKIP_SECONDS = 10;
  const STALL_RECOVER_MS = 12000;  // itni der na time badhe na buffer -> reconnect
  const MAX_AUTO_RECOVER = 3;      // ek video mein max itni baar auto-reconnect

  let _pendingSeekTarget = null;   // skip-taps ka jama hua target (abhi apply nahi hua)
  let _seekCommitTimer = null;
  let _seekAccum = 0;              // indicator ke liye: jama hue seconds (+/-)
  let _watchdogTimer = null;
  let _recoverCount = 0;
  let _lastRecoverPos = 0;
  let _corsFallbackTried = false; // FEATURE (naya) - dekho _startPlayback() mein crossOrigin comment

  function _resetSeekState() {
    clearTimeout(_seekCommitTimer);
    _seekCommitTimer = null;
    _pendingSeekTarget = null;
    _seekAccum = 0;
    document.getElementById('pl-seek-left')?.classList.remove('show');
    document.getElementById('pl-seek-right')?.classList.remove('show');
  }

  function _bufferedEndAt(video, t) {
    const b = video.buffered;
    for (let i = 0; i < b.length; i++) {
      if (t >= b.start(i) - 0.1 && t <= b.end(i)) return b.end(i);
    }
    return 0;
  }

  function _paintSeekBar() {
    const video = document.getElementById('pl-video');
    const seek = document.getElementById('pl-ctrl-seek');
    if (!video || !seek) return;
    const dur = video.duration;
    if (!isFinite(dur) || dur <= 0) return;
    const t = _pendingSeekTarget != null ? _pendingSeekTarget : video.currentTime;
    const played = Math.max(0, Math.min(100, (t / dur) * 100));
    const buffered = Math.max(played, Math.min(100, (_bufferedEndAt(video, video.currentTime) / dur) * 100));
    seek.style.background =
      `linear-gradient(to right, var(--blue2) 0%, var(--blue2) ${played}%, ` +
      `rgba(255,255,255,.55) ${played}%, rgba(255,255,255,.55) ${buffered}%, ` +
      `rgba(255,255,255,.22) ${buffered}%, rgba(255,255,255,.22) 100%)`;
  }

  function _stopStallWatchdog() {
    if (_watchdogTimer) { clearInterval(_watchdogTimer); _watchdogTimer = null; }
  }

  // Stream ko usi jagah se dobara kholta hai jahan atka tha (fresh Range
  // request). Kab kaam aata hai: Render/Telegram ka idle connection chup-
  // chaap drop ho jaye to browser bina error diye hamesha ke liye ruka
  // rehta hai.
  function _recoverStream() {
    const video = document.getElementById('pl-video');
    const loadingEl = document.getElementById('pl-video-loading');
    if (!video || !_currentStreamUrl || _recoverCount >= MAX_AUTO_RECOVER) return false;
    _recoverCount++;
    const resumeAt = _pendingSeekTarget != null ? _pendingSeekTarget : video.currentTime;
    const rate = video.playbackRate; // load() playbackRate reset kar deta hai
    _lastRecoverPos = resumeAt;
    _resetSeekState();
    if (loadingEl) { loadingEl.classList.add('pl-loading-inline'); loadingEl.classList.remove('hidden'); }
    _toast('Connection atak gaya tha - wahin se dobara jod raha hoon…', 'info');
    const onMeta = () => {
      video.removeEventListener('loadedmetadata', onMeta);
      try { video.currentTime = resumeAt; } catch (e) { /* ignore */ }
      video.playbackRate = rate;
      video.play().catch(() => {});
    };
    video.addEventListener('loadedmetadata', onMeta);
    video.src = _currentStreamUrl;
    video.load();
    return true;
  }

  function _startStallWatchdog(video) {
    _stopStallWatchdog();
    const TICK = 3000;
    let lastTime = video.currentTime, lastBufEnd = -1, stuckMs = 0;
    _watchdogTimer = setInterval(() => {
      if (!_currentStreamUrl || video.paused || video.ended || video.seeking) {
        stuckMs = 0; lastTime = video.currentTime; return;
      }
      const bufEnd = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
      // Pehla frame abhi aaya hi nahi (cold-start) - uske liye 20s wala
      // alag warning hai, yahan reload karna ulta nuksaan karega.
      if (video.currentTime < 0.5 && bufEnd === 0) { stuckMs = 0; return; }
      const progressed = video.currentTime > lastTime + 0.05 || bufEnd > lastBufEnd + 0.05;
      lastTime = video.currentTime; lastBufEnd = bufEnd;
      if (progressed || video.readyState >= 3) { stuckMs = 0; return; }
      stuckMs += TICK;
      if (stuckMs >= STALL_RECOVER_MS) {
        stuckMs = 0;
        if (!_recoverStream()) {
          _stopStallWatchdog();
          const warnEl = document.getElementById('pl-video-warning');
          if (warnEl) {
            warnEl.textContent = '⚠️ Connection baar-baar atak raha hai. Android par VLC/MX Player button se ya Download karke dekhein.';
            warnEl.classList.remove('hidden');
          }
        }
      }
    }, TICK);
  }

  /* ── TURBO BUFFER (client side): sw.js ke read-ahead engine ko hint deta hai ──
     * play dabate hi: shuru ke chunks + file ka aakhiri hissa (MP4 ka moov atom) pehle se maangwa lo.
     * video atke (waiting) to read-ahead aur parallel connections badha do (max 32 chunks / 5 conn).
     * Data-saver ON ho to halka (2 chunks). SW controller na ho (pehli visit) to chup-chaap kuch nahi. */
  const TurboBuffer = (() => {
    let ahead = 8, conc = 3, lastBoost = 0;
    const saver = () => { try { return !!(navigator.connection && navigator.connection.saveData); } catch (_) { return false; } };
    const post = (msg) => { try { const c = navigator.serviceWorker && navigator.serviceWorker.controller; if (c) c.postMessage(msg); } catch (_) {} };
    return {
      start(url, size) {
        ahead = saver() ? 2 : 8; conc = saver() ? 2 : 3; lastBoost = 0;
        post({ type: 'vs-turbo', ahead, conc });
        // warm-up thoda ruk kar: video ki APNI pehli request pehle network tak pahunche (warm-up requests uske aage queue na banayein)
        setTimeout(() => post({ type: 'vs-warm', url, total: size || 0, head: saver() ? 1 : 2, tail: 1 }), 350);
      },
      onStall() {
        const now = Date.now();
        if (saver() || now - lastBoost < 4000) return;      // data-saver mein boost nahi; boost ek baar mein 4s se zyada nahi
        lastBoost = now; ahead = Math.min(ahead * 2, 32); conc = Math.min(conc + 1, 5);
        post({ type: 'vs-turbo', ahead, conc });
      },
      _state: () => ({ ahead, conc }),
    };
  })();

  function _openPlayer(streamUrl, title, fileSizeBytes) {
    TurboBuffer.start(streamUrl, fileSizeBytes);
    if (typeof HubModule !== 'undefined') HubModule.noteActivity('watch', { title: (_currentItem && _currentItem.name) || title });
    const modal = document.getElementById('pl-modal');
    const video = document.getElementById('pl-video');
    const wrap = document.getElementById('pl-video-wrap');
    const titleEl = document.getElementById('pl-video-title');
    const sizeEl = document.getElementById('pl-video-size');
    const errEl = document.getElementById('pl-video-error');
    const warnEl = document.getElementById('pl-video-warning');
    const loadingEl = document.getElementById('pl-video-loading');
    const pctEl = document.getElementById('pl-video-loading-pct');
    if (!modal || !video) return;
    _saveProgress();
    _currentStreamUrl = streamUrl;
    _recentTitle = null;
    _session?.destroy();
    _session = window.VSMedia ? new VSMedia.Session(video, streamUrl.startsWith('blob:') && _localFile ? _localFile : streamUrl,
      document.getElementById('pl-subs')) : null;
    const seen = window.RecentRing?.get(title);
    _resumeAt = seen && seen.pos > 30 ? seen.pos : 0;
    _paintDownloadLock();
    if (titleEl) titleEl.textContent = title;
    if (sizeEl) {
      const label = _formatFileSize(fileSizeBytes);
      sizeEl.textContent = label ? ('💾 ' + label) : '';
      sizeEl.classList.toggle('hidden', !label);
    }
    _renderFavoritePlayerGrid();
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    if (warnEl) { warnEl.classList.add('hidden'); warnEl.textContent = ''; }
    if (loadingEl) loadingEl.classList.add('hidden'); // FIX: pehle video khulte hi turant spinner dikhta tha - ab tap se pehle kuch load hi nahi hota
    if (pctEl) pctEl.textContent = '';
    if (wrap) wrap.classList.remove('pl-rotated', 'pl-buffering');
    document.getElementById('pl-lang-panel')?.classList.add('hidden');
    document.getElementById('pl-cc-panel')?.classList.add('hidden');
    document.getElementById('pl-settings-panel')?.classList.add('hidden');
    document.getElementById('pl-ctrl-cc')?.classList.remove('pl-cc-active');
    _resetPlayerVisualSettings(); // FEATURE (naya): speed/aspect/flip/subtitle-offset sab 1 video se dusre video mein carry NAHI hone chahiye
    _resetSmartBuffering(); // FEATURE (naya) - dekho comment neeche
    _clearLoadTimeout();
    _stopStallWatchdog();
    _resetSeekState();
    _recoverCount = 0; _lastRecoverPos = 0;
    document.getElementById('pl-ctrl-seek')?.style.removeProperty('background');

    // FIX (real bug): pehle video khulte hi turant `video.src` set karke
    // `.play()` call ho jaata tha - koi thumbnail/poster ka mauka hi
    // nahi milta tha, seedha (kabhi kaale screen ke saath) play/buffer
    // shuru ho jaata. Ab pehle sirf ek THUMBNAIL (agar catalog se mila
    // ho) aur ek bada play-button dikhate hain - src tabhi set hota hai
    // jab user khud tap kare (dekho _startPlayback neeche, aur playBtn/
    // centerBtn ke click handler mein).
    video.removeAttribute('src');
    video.load();
    const thumbId = _currentItem && _currentItem.thumb_id;
    video.poster = thumbId ? _api('/api/thumbnail?id=' + encodeURIComponent(thumbId)) : '';
    if (wrap) wrap.classList.add('pl-not-started');

    modal.classList.remove('hidden');
    _updateLangButton(_currentItem);
    _populateUpNext(title);
  }

  function _startPlayback() {
    const video = document.getElementById('pl-video');
    const wrap = document.getElementById('pl-video-wrap');
    const errEl = document.getElementById('pl-video-error');
    const warnEl = document.getElementById('pl-video-warning');
    const loadingEl = document.getElementById('pl-video-loading');
    if (!video || !_currentStreamUrl) return;
    if (wrap) wrap.classList.remove('pl-not-started');
    if (loadingEl) loadingEl.classList.remove('hidden');

    video.onerror = () => {
      _clearLoadTimeout();
      const err = video.error;
      // FIX (safety-net): naya `crossOrigin="anonymous"` (neeche) - 2-ghante
      // client-side cache feature ke liye chahiye (dekho sw.js) - agar
      // kisi wajah se CORS reject ho jaaye (server-config badal jaaye,
      // deployment-origin match na khaaye, waghera), to browser load
      // SHURU hi nahi karta, turant (bina kisi data ke) error aa jaata
      // hai. Aisi situation (readyState/currentTime dono abhi 0 hain,
      // matlab kabhi kuch load hi nahi hua) mein EK hi baar seedhe
      // (bina crossOrigin) wale, HAMESHA-se-kaam-karne-wale tareeke par
      // fall back karte hain - taaki is naye feature ki wajah se video
      // playback KABHI na toote (feature bas silently off ho jaata hai,
      // cache nahi milega par video chalegi).
      if (!_corsFallbackTried && video.crossOrigin && video.currentTime === 0 && video.readyState === 0) {
        _corsFallbackTried = true;
        video.crossOrigin = null;
        video.src = _currentStreamUrl;
        video.load();
        video.play().catch(() => {});
        return;
      }
      // Beech-playback network error (code 2) - seedha error dikhane ki
      // jagah pehle wahin se auto-reconnect try karo.
      if (err && err.code === 2 && video.currentTime > 1 && _recoverStream()) return;
      const detail = err ? (_MEDIA_ERROR_TEXT[err.code] || `Unknown error code ${err.code}`) : 'Unknown error';
      console.error('[Player] video playback error:', err, '| src:', _currentStreamUrl);
      if (loadingEl) loadingEl.classList.add('hidden');
      if (errEl) {
        errEl.textContent = '⚠️ Video load nahi ho paya - ' + detail;
        errEl.classList.remove('hidden');
      }
    };
    // Pehla frame ready hote hi spinner hata dete hain - 'loadeddata' se
    // pehle video area khaali/black dikhta tha, ab spinner user ko batata
    // hai ki load ho raha hai.
    video.onloadeddata = () => { _clearLoadTimeout(); if (loadingEl) loadingEl.classList.add('hidden'); };
    video.onplaying = () => _runDiagnostics(video, warnEl);
    video.onprogress = () => { _updateLoadingPercent(video); _paintSeekBar(); };

    // FEATURE (naya): agar pehla frame hi kaafi der (20 second) mein na
    // aaye - na error, na data - to user ko andhere mein mat rakho,
    // saaf warning do (complaint: "warna wait na karna pade").
    _clearLoadTimeout();
    _loadTimeoutTimer = setTimeout(() => {
      if (video.readyState < 2 && warnEl) {
        warnEl.textContent = '⚠️ Video load hone mein arsa lag raha hai - connection dheemi ho sakti hai. Thoda aur intezaar karein, ya upar diye VLC/MX Player button se try karein.';
        warnEl.classList.remove('hidden');
      }
    }, 20000);

    _recoverCount = 0; _lastRecoverPos = 0;
    _corsFallbackTried = false;
    // FEATURE (naya): Service Worker (sw.js) ko response ke bytes PADHNE
    // (slice/cache karne) ke liye CORS-mode request chahiye - warna
    // response "opaque" hoti hai aur SW uska data access hi nahi kar
    // sakta. Fallback upar video.onerror mein hai agar ye kabhi CORS
    // fail kare.
    video.crossOrigin = 'anonymous';
    video.src = _currentStreamUrl;
    video.load();
    if (_resumeAt) {
      const at = _resumeAt; _resumeAt = 0;
      video.addEventListener('loadedmetadata', () => {
        if (at < video.duration - 30) { video.currentTime = at; _toast('▶ ' + _formatTime(at) + ' se aage chala rahe hain', 'info'); }
      }, { once: true });
    }
    video.play().catch(() => { /* autoplay block ho sakta hai - controls se chala sakte hain */ });
    _startStallWatchdog(video);
  }

  /* ── Language variants (agar isi title ki alag-alag language mein
     multiple files upload hui hain to catalog API `languages: [...]`
     bhejta hai) ── */
  /* ══════════════════════════════════════════════════════════════
     FEATURE (naya): "Watch on Your Favorite Player" - VLC/MX Player
     jaise NATIVE apps mein khud stream URL khol dete hain. Ye web
     player se KAHIN zyada smooth chalte hain (hardware decoding,
     apna adaptive buffering, MKV/HEVC jaisi cheezein bhi bina dikkat)
     - is site ke apne player ki kisi bhi buffering-limitation se
     bilkul bahar. Sirf Android par kaam karta hai (Android ka
     `intent:` URI scheme use karte hain) - iOS/desktop par ye grid
     hi nahi dikhta (dekho _isAndroid).

     Package names verify kiye hain (official docs/APK listings se,
     andaza nahi lagaya): VLC = org.videolan.vlc, MX Player (free) =
     com.mxtech.videoplayer.ad, KM Player = com.kmplayer, PLAYit =
     com.playit.videoplayer, XPlayer = video.player.videoplayer.
     "nPlayer" iOS-first app hai, Android par bharosemand nahi -
     iski jagah generic "More Players" (koi bhi installed app chuनने
     ke liye Android ka apna chooser) diya hai.
  ══════════════════════════════════════════════════════════════ */
  const EXTERNAL_PLAYERS = [
    { name: 'VLC Player', icon: '🟠', pkg: 'org.videolan.vlc' },
    { name: 'MX Player', icon: '🔵', pkg: 'com.mxtech.videoplayer.ad' },
    { name: 'KM Player', icon: '🟣', pkg: 'com.kmplayer' },
    { name: 'PLAYit', icon: '🔴', pkg: 'com.playit.videoplayer' },
    { name: 'XPlayer', icon: '🟢', pkg: 'video.player.videoplayer' },
  ];

  function _isAndroid() {
    return /Android/i.test(navigator.userAgent || '');
  }

  function _openInExternalPlayer(pkg) {
    if (!_currentStreamUrl) return;
    // Deep-link (file:// blob wale local playback ya deep-link token
    // mein) relative ho sakta hai - poora absolute URL chahiye external
    // app ko dene ke liye.
    const absUrl = new URL(_currentStreamUrl, window.location.href).href;
    const title = encodeURIComponent((_currentItem && _currentItem.name) || document.title || 'Video');
    const fallback = encodeURIComponent(`https://play.google.com/store/apps/details?id=${pkg}`);
    window.location.href = `intent:${absUrl}#Intent;package=${pkg};S.title=${title};S.browser_fallback_url=${fallback};end`;
  }

  function _openInAnyPlayer() {
    if (!_currentStreamUrl) return;
    const absUrl = new URL(_currentStreamUrl, window.location.href).href;
    // Koi specific package nahi - Android khud "kis app se kholna hai"
    // wala chooser dikhata hai, jitne bhi video players installed hon.
    window.location.href = `intent:${absUrl}#Intent;type=video/*;end`;
  }

  function _premiumOnly() {
    if (window.Premium?.isPremium()) return true;
    if (window.Premium) Premium.showLimit('download');
    else _toast('⬇️ Download sirf Premium members ke liye hai', 'info');
    return false;
  }
  function _paintDownloadLock() {
    const free = !window.Premium?.isPremium();
    document.querySelectorAll('#pl-ctrl-download, [data-action="download"], [data-action="copy"]').forEach(el => el.classList.toggle('pl-lock', free));
    const video = document.getElementById('pl-video');
    if (video) video.setAttribute('controlsList', free ? 'nodownload' : '');
    document.getElementById('pl-ctrl-download')?.classList.toggle('hidden', (_currentStreamUrl || '').startsWith('blob:'));
  }

  function _downloadCurrentVideo() {
    if (!_currentStreamUrl || !_premiumOnly()) return;
    // FIX: cross-origin video URL par `<a download>` attribute browsers
    // ignore kar dete hain (sirf same-origin par kaam karta hai) - isliye
    // seedha stream URL par ?download=1 laga kar navigate karte hain;
    // server (web.py) ab Content-Disposition: attachment header bhejta
    // hai, jo cross-origin hone ke bawajood browser ka native "Save
    // File" download shuru karta hai.
    const sep = _currentStreamUrl.includes('?') ? '&' : '?';
    window.location.href = _currentStreamUrl + sep + 'download=1';
  }

  async function _copyStreamLink() {
    if (!_currentStreamUrl || !_premiumOnly()) return;
    const absUrl = new URL(_currentStreamUrl, window.location.href).href;
    try {
      await navigator.clipboard.writeText(absUrl);
      if (typeof showToast === 'function') showToast('Link copy ho gaya ✅', 'success');
    } catch (e) {
      if (typeof showToast === 'function') showToast('Copy nahi ho paya, dobara try karein', 'error');
    }
  }

  function _renderFavoritePlayerGrid() {
    const grid = document.getElementById('pl-fav-grid');
    const section = document.getElementById('pl-fav-section');
    if (!grid || !section) return;
    // FIX: local device file (📂 button se) ka URL ek blob: URL hota hai -
    // ye sirf ISI browser tab ki memory mein valid hai, koi bhi ALAG app
    // (VLC/MX Player) ise access nahi kar sakta. Aisi video ke liye grid
    // dikhana hi galat hoga (har button fail hota).
    const isBlob = (_currentStreamUrl || '').startsWith('blob:');
    if (!_isAndroid() || isBlob) { section.classList.add('hidden'); return; }
    section.classList.remove('hidden');

    const tiles = EXTERNAL_PLAYERS.map(p =>
      `<button type="button" class="pl-fav-tile" data-pkg="${_esc(p.pkg)}"><span class="pl-fav-icon">${p.icon}</span>${_esc(p.name)}</button>`
    );
    tiles.push('<button type="button" class="pl-fav-tile" data-action="more"><span class="pl-fav-icon">📲</span>More Players</button>');
    tiles.push('<button type="button" class="pl-fav-tile" data-action="download"><span class="pl-fav-icon">⬇️</span>Download</button>');
    tiles.push('<button type="button" class="pl-fav-tile" data-action="copy"><span class="pl-fav-icon">🔗</span>Copy Link</button>');
    grid.innerHTML = tiles.join('');
    _paintDownloadLock();
  }

  const _pick = (attrs, label, on) => `<div class="pl-pick-item${on ? ' active' : ''}" ${attrs}>${label}</div>`;
  const _note = t => `<div class="pl-pick-note">${t}</div>`;
  function _updateLangButton() {
    const panel = document.getElementById('pl-lang-panel');
    if (panel) { panel.classList.add('hidden'); panel.innerHTML = ''; }
    document.getElementById('pl-ctrl-lang')?.classList.remove('hidden');
  }

  async function _populateLangPanel(panel) {
    const s = _session, langs = ((_currentItem && _currentItem.languages) || []).filter(Boolean);
    const files = langs.length > 1 ? '<div class="pl-pick-head">Doosri language ki file</div>' + langs.map(l => _pick(`data-lang="${_esc(l)}"`, _esc(l))).join('') : '';
    const head = '<div class="pl-pick-head">Audio (is file ke andar)</div>';
    panel.innerHTML = head + _note('Dhundh rahe hain…') + files;
    let body = '';
    try {
      const native = s?.nativeAudio();
      if (native) body = native.map((t, i) => _pick(`data-audio="${i}"`, _esc(t.label || t.language || `Audio ${i + 1}`), t.enabled)).join('');
      else if (s) {
        const p = await s.probe();
        body = p.audio.map(a => a.ok
          ? _pick(`data-audio="${a.id}"`, `${_esc(a.label)} <small>${_esc(a.hint)}</small>`, s.audioId === a.id)
          : _pick('data-audio-bad="1"', `${_esc(a.label)} <small>${_esc(a.hint)} · VLC mein</small>`)).join('');
        if (!p.audio.length) body = _note(p.type ? 'Audio track ki jaankari nahi mili.' : 'Is format ke tracks padhe nahi ja sakte.');
        else if (p.audio.length === 1) body += _note('Is file mein ek hi audio hai.');
      }
    } catch (e) { console.warn('[tracks]', e); body = _note('File ke andar ke tracks nahi padh paaye.'); }
    if (_session === s) panel.innerHTML = head + body + files;
  }

  /* ── FEATURE (naya): Settings gear - Play Speed / Aspect Ratio /
     Video Flip / Subtitle Offset, sab EK hi drill-down panel mein
     (jaise reference image mein: gear -> list -> tap se sub-list) ── */
  let _currentSpeed = 1;
  const ASPECT_RATIOS = [
    { key: 'default', label: 'Default', fit: 'contain' },
    { key: 'fill', label: 'Fill (Stretch)', fit: 'fill' },
    { key: 'cover', label: 'Cover (Zoom)', fit: 'cover' },
  ];
  const VIDEO_FLIPS = [
    { key: 'normal', label: 'Normal', css: 'none' },
    { key: 'h', label: 'Horizontal', css: 'scaleX(-1)' },
    { key: 'v', label: 'Vertical', css: 'scaleY(-1)' },
  ];
  let _currentAspect = ASPECT_RATIOS[0];
  let _currentFlip = VIDEO_FLIPS[0];
  let _settingsView = 'root'; // 'root' | 'speed' | 'aspect' | 'flip'
  let _subtitleOffsetSec = 0;
  // Cue timings sirf EK baar shift karne se compounding-error hoti hai
  // (offset dobara badlo to purane shift par NAYA shift jud jaata) -
  // isliye HAR track ke ORIGINAL (bina-shift) cue times yahan yaad
  // rakhte hain, aur har baar offset badalne par UNHI se dobara calculate
  // karte hain.
  let _subtitleOriginalCues = null; // WeakMap<TextTrack, [{cue, start, end}]>

  function _applySpeed(rate) {
    _currentSpeed = rate;
    const video = document.getElementById('pl-video');
    if (video) video.playbackRate = rate;
    if (_settingsView === 'root') _renderSettingsPanel();
  }

  function _applyAspect(ratio) {
    if (!ratio) return;
    _currentAspect = ratio;
    const video = document.getElementById('pl-video');
    if (video) video.style.objectFit = ratio.fit;
  }

  function _applyFlip(flip) {
    if (!flip) return;
    _currentFlip = flip;
    const video = document.getElementById('pl-video');
    if (video) video.style.transform = flip.css === 'none' ? '' : flip.css;
  }

  function _resetPlayerVisualSettings() {
    _applySpeed(1);
    _applyAspect(ASPECT_RATIOS[0]);
    _applyFlip(VIDEO_FLIPS[0]);
    _subtitleOffsetSec = 0;
    _subtitleOriginalCues = new WeakMap();
    _settingsView = 'root';
    document.getElementById('pl-settings-panel')?.classList.add('hidden');
  }

  function _applySubtitleOffset(deltaSec) {
    _subtitleOffsetSec = deltaSec;
    if (_session) { _session.offset = deltaSec; _session.paint(); }
    const video = document.getElementById('pl-video');
    if (!video || !_subtitleOriginalCues) return;
    const tracks = video.textTracks;
    for (let i = 0; i < (tracks ? tracks.length : 0); i++) {
      const track = tracks[i];
      if (track.mode !== 'showing' || !track.cues) continue;
      // Pehli baar is track ke liye original timings yaad rakho.
      if (!_subtitleOriginalCues.has(track)) {
        const originals = [];
        for (let c = 0; c < track.cues.length; c++) {
          originals.push({ cue: track.cues[c], start: track.cues[c].startTime, end: track.cues[c].endTime });
        }
        _subtitleOriginalCues.set(track, originals);
      }
      for (const { cue, start, end } of _subtitleOriginalCues.get(track)) {
        cue.startTime = start + deltaSec;
        cue.endTime = end + deltaSec;
      }
    }
  }

  function _renderSettingsPanel() {
    const panel = document.getElementById('pl-settings-panel');
    if (!panel) return;
    const speedLabel = _currentSpeed === 1 ? 'Normal' : (_currentSpeed + 'x');

    if (_settingsView === 'root') {
      panel.innerHTML = `
        <div class="pl-settings-row" data-nav="speed">
          <span class="pl-settings-row-icon">▶</span>
          <span class="pl-settings-row-label">Play Speed</span>
          <span class="pl-settings-row-value">${_esc(speedLabel)} ›</span>
        </div>
        <div class="pl-settings-row" data-nav="aspect">
          <span class="pl-settings-row-icon">◀▶</span>
          <span class="pl-settings-row-label">Aspect Ratio</span>
          <span class="pl-settings-row-value">${_esc(_currentAspect.label)} ›</span>
        </div>
        <div class="pl-settings-row" data-nav="flip">
          <span class="pl-settings-row-icon">⫩</span>
          <span class="pl-settings-row-label">Video Flip</span>
          <span class="pl-settings-row-value">${_esc(_currentFlip.label)} ›</span>
        </div>
        <div class="pl-settings-row pl-settings-offset-row">
          <span class="pl-settings-row-icon">☰</span>
          <span class="pl-settings-row-label">Subtitle Offset</span>
          <span class="pl-settings-row-value" id="pl-offset-value">${_subtitleOffsetSec}s</span>
        </div>
        <input type="range" id="pl-offset-slider" class="pl-offset-slider" min="-10" max="10" step="0.5" value="${_subtitleOffsetSec}">`;
      const slider = document.getElementById('pl-offset-slider');
      slider?.addEventListener('input', () => {
        const val = Number(slider.value);
        _applySubtitleOffset(val);
        const valueEl = document.getElementById('pl-offset-value');
        if (valueEl) valueEl.textContent = val + 's';
      });
    } else if (_settingsView === 'speed') {
      panel.innerHTML = '<div class="pl-settings-back">‹ Back</div>' +
        [1, 1.5, 2, 2.5, 3].map(s =>
          `<div class="pl-pick-item ${s === _currentSpeed ? 'active' : ''}" data-speed="${s}">${s === 1 ? 'Normal' : s + 'x'}</div>`
        ).join('');
    } else if (_settingsView === 'aspect') {
      panel.innerHTML = '<div class="pl-settings-back">‹ Back</div>' +
        ASPECT_RATIOS.map(r =>
          `<div class="pl-pick-item ${r.key === _currentAspect.key ? 'active' : ''}" data-aspect="${r.key}">${_esc(r.label)}</div>`
        ).join('');
    } else if (_settingsView === 'flip') {
      panel.innerHTML = '<div class="pl-settings-back">‹ Back</div>' +
        VIDEO_FLIPS.map(f =>
          `<div class="pl-pick-item ${f.key === _currentFlip.key ? 'active' : ''}" data-flip="${f.key}">${_esc(f.label)}</div>`
        ).join('');
    }
  }

  /* ══════════════════════════════════════════════════════════════
     FIX (real bug - complaint: "video pause ho jaati hai, dubara chalu
     nahi ho rahi"): Pichhle round mein yahan ek "smart buffering" tha -
     buffer khatam hone par video ko KHUD `.pause()` kar deta, aur ek
     healthy margin (buffer aage) jama hone ka intezaar karta, phir
     resume karta - taaki baar-baar ki chhoti atkan ki jagah kam, saaf
     pause milein.

     ASLI PROBLEM: zyadatar browsers (khaaskar mobile par) VIDEO PAUSE
     hote hi background download bhi DHEEMA/BAND kar dete hain (data-
     saving optimization) - matlab jis buffer ka hum intezaar kar rahe
     the, wo `.pause()` karne ki wajah se hi badhna ROOK jaata! Isse
     video "pause ho jaati hai lekin dubara chalu nahi hoti" jaisi
     permanent-atki-hui state mein phas jaati thi - bilkul ulta jo
     chahiye tha.

     FIX: ab hum video ko KABHI khud pause NAHI karte. Browser jo bhi
     apna default "waiting -> jaise hi data mile turant resume" wala
     kaam kare, use hone dete hain (isi se download bhi chalta rehta
     hai) - hum sirf ek SAAF "buffering..." indicator (spinner + %)
     dikhate hain jab tak wo state chale, taaki user ko pata rahe ye
     genuinely data la raha hai, atka/toota hua nahi.
  ════════════════════════════════════════════════════════════════ */
  function _resetSmartBuffering() {
    const loadingEl = document.getElementById('pl-video-loading');
    loadingEl?.classList.add('hidden');
    loadingEl?.classList.remove('pl-loading-inline');
  }

  function _setupSmartBuffering(video) {
    const loadingEl = document.getElementById('pl-video-loading');
    const wrap = document.getElementById('pl-video-wrap');

    video.addEventListener('waiting', () => {
      if (video.seeking) return; // seek karte waqt 'waiting' normal hai, usmein dakhal nahi
      TurboBuffer.onStall();     // atka to read-ahead badhao (sw.js)
      if (loadingEl) {
        // FIX (complaint: "video ki display bhi fade ho jaati hai"): shuru
        // mein (poster ke upar) poori tarah dim karna theek hai - kuch
        // dikhane layak hai hi nahi abhi. Lekin BEECH mein (currentTime>0)
        // video ka CURRENT FRAME already dikh raha hota hai - use poori
        // tarah kaale overlay se dhakna hi "fade ho jaana" wala bug tha.
        // Isliye beech-mein-stall par sirf ek chhota corner-badge
        // dikhate hain (dekho .pl-loading-inline CSS), poora screen dim
        // nahi karte.
        loadingEl.classList.toggle('pl-loading-inline', video.currentTime > 0.5);
        loadingEl.classList.remove('hidden');
      }
      wrap?.classList.add('pl-buffering'); // FIX (complaint: pause-icon galat dikhta tha) - dekho CSS comment
    });
    video.addEventListener('playing', () => {
      if (loadingEl) loadingEl.classList.add('hidden');
      wrap?.classList.remove('pl-buffering');
    });
    // FEATURE (naya): seek/skip aisi jagah par jahan data abhi buffer nahi
    // hua - pehle koi indicator nahi dikhta tha (waiting event seeking me
    // ignore hota hai), user ko lagta tha video atak gayi.
    video.addEventListener('seeking', () => {
      if (!loadingEl || !video.currentTime || _bufferedEndAt(video, video.currentTime)) return;
      loadingEl.classList.add('pl-loading-inline');
      loadingEl.classList.remove('hidden');
    });
    video.addEventListener('seeked', () => {
      if (loadingEl && video.readyState >= 3) loadingEl.classList.add('hidden');
      _paintSeekBar();
    });
    video.addEventListener('canplay', () => {
      if (loadingEl && !video.seeking) loadingEl.classList.add('hidden');
    });
    // Video khud pause/ended ho (user ne button dabaya, ya khatam hui) to
    // bhi buffering-indicator hata do - warna paused video par bhi
    // "buffering" dikhta reh sakta hai.
    video.addEventListener('pause', () => {
      if (loadingEl) loadingEl.classList.add('hidden');
      wrap?.classList.remove('pl-buffering');
    });
  }

  /* ── Subtitles: file ke andar (MKV/MP4) + apni .srt/.vtt file + browser ke native tracks.
     File ke andar wale js/media.js padhta hai. ── */
  const _textTracks = video => Array.from(video.textTracks || []).filter(t => t.kind === 'subtitles' || t.kind === 'captions');

  async function _populateCcPanel(video, panel) {
    if (!panel) return;
    const s = _session, native = _textTracks(video);
    const draw = embedded => {
      let html = '<div class="pl-pick-head">Subtitle</div>' + _pick('data-cc="off"', 'Band', !s?.subId && s?.subId !== 0 && !native.some(t => t.mode === 'showing'));
      html += native.map((t, i) => _pick(`data-cc="n${i}"`, _esc(t.label || t.language || `Track ${i + 1}`), t.mode === 'showing')).join('');
      html += embedded;
      if (s?.subId === 'file') html += _pick('data-cc="file"', '📄 Aapki file', true);
      html += _pick('data-cc="upload"', '📂 Subtitle file lagao (.srt/.vtt/.ass)');
      panel.innerHTML = html;
    };
    draw(s ? _note('File ke andar dhundh rahe hain…') : '');
    if (!s) return;
    try {
      const p = await s.probe();
      if (_session !== s) return;
      draw(p.subs.map(x => x.ok
        ? _pick(`data-cc="e${x.id}"`, _esc(x.label), s.subId === x.id)
        : _pick('data-cc-bad="1"', `${_esc(x.label)} <small>(photo wala - nahi chalega)</small>`)).join('')
        || _note(p.type ? 'Is file ke andar koi subtitle nahi hai - apni file lagayein.' : 'Is format ke andar ke subtitle padhe nahi ja sakte.'));
    } catch (e) { console.warn('[subs]', e); draw(_note('File ke andar ke subtitle nahi padh paaye.')); }
  }

  /* ── "Aur videos" - already loaded catalog se strip banata hai, taaki
     playing video band kiye bina koi doosra video choose kiya ja sake ── */
  function _populateUpNext(excludeTitle, _isRetry) {
    const box = document.getElementById('pl-upnext');
    const row = document.getElementById('pl-upnext-row');
    if (!box || !row) return;
    if (!_items.length) {
      // FIX (real bug - unbounded network loop): pehle yahan agar catalog
      // load hone ke BAAD bhi khaali hi rehta (naya deployment jisme abhi
      // tak kuch index nahi hua, ya backend/DB ka koi transient issue jo
      // baar-baar khaali[] hi return kare), to `_populateUpNext` khud ko
      // FIR se call karta - jo phir se khaali paata, phir se
      // `loadCatalog()` chalata, phir se khud ko call karta... hamesha ke
      // liye, jab tak tab khula rahe. Har cycle mein ek real network
      // request jaata - data/battery drain, aur server par bhi be-wajah
      // load. Ab background-retry sirf EK BAAR hota hai; dusri baar bhi
      // khaali mile to chup-chaap "up next" section hide reh jaata hai
      // (kabhi crash/error nahi, bas dubara try nahi karta).
      box.classList.add('hidden');
      if (!_isRetry && !_loading) loadCatalog('').then(() => _populateUpNext(excludeTitle, true));
      return;
    }
    const pick = _items.filter(it => it.name !== excludeTitle).slice(0, 20);
    if (!pick.length) { box.classList.add('hidden'); row.innerHTML = ''; return; }
    row.innerHTML = pick.map(it => {
      const thumbSrc = it.thumb_id ? _api('/api/thumbnail?id=' + encodeURIComponent(it.thumb_id)) : null;
      return `
      <div class="pl-upnext-card" data-title="${_esc(it.name)}">
        <div class="pl-upnext-thumb">
          ${thumbSrc
            ? `<img src="${_esc(thumbSrc)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('div'),{textContent:'🎬'}))">`
            : '🎬'}
        </div>
        <div class="pl-upnext-title">${_esc(it.name)}</div>
      </div>`;
    }).join('');
    box.classList.remove('hidden');
  }

  /* ── Apne device se file select karke chalana (koi bot/API involved nahi -
     bilkul local, browser hi file ko seedha read karke play karta hai) ── */
  function _playLocalFile(file) {
    if (!file) return;
    if (!(file.type && file.type.startsWith('video/')) && !/\.(mkv|mp4|webm|mov|m4v|avi|ts)$/i.test(file.name)) {
      _toast('Sirf video files chalayi ja sakti hain।', 'warn');
      return;
    }
    const banner = document.getElementById('pl-cooldown-banner');
    if (banner) banner.classList.add('hidden');

    // Purana blob (agar koi tha) revoke karke naya banate hain.
    if (_activeBlobUrl) {
      URL.revokeObjectURL(_activeBlobUrl);
      _activeBlobUrl = null;
    }
    _activeBlobUrl = URL.createObjectURL(file);
    _localFile = file;
    _currentItem = null; // local file ke liye koi language/up-next data nahi hai
    _openPlayer(_activeBlobUrl, '📂 ' + file.name, file.size);
    document.getElementById('pl-upnext')?.classList.add('hidden');
  }

  function _saveProgress() {
    const video = document.getElementById('pl-video');
    if (_recentTitle && video && video.duration) window.RecentRing?.progress(_recentTitle, video.currentTime, video.duration);
  }

  function closePlayer() {
    _saveProgress();
    _session?.destroy(); _session = null; _localFile = null; _recentTitle = null;
    const modal = document.getElementById('pl-modal');
    const video = document.getElementById('pl-video');
    const wrap = document.getElementById('pl-video-wrap');
    const loadingEl = document.getElementById('pl-video-loading');
    clearTimeout(_diagTimer);
    _clearLoadTimeout(); // FEATURE (naya) - stale timer agli baar modal khulne se pehle na chal jaaye
    _stopStallWatchdog();
    _resetSeekState();
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    if (wrap) wrap.classList.remove('pl-rotated', 'pl-ctrls-visible', 'pl-not-started', 'pl-buffering');
    if (modal) modal.classList.add('hidden');
    if (loadingEl) loadingEl.classList.add('hidden');
    if (document.fullscreenElement) document.exitFullscreen?.();
    if (_activeBlobUrl) {
      URL.revokeObjectURL(_activeBlobUrl);
      _activeBlobUrl = null;
    }
    // FIX (hygiene/robustness): pehle _currentStreamUrl aur _currentItem
    // player band hone ke baad bhi PURANI video ki value hi rakhte the -
    // koi visible bug nahi tha (favorite-player grid modal ke andar hai,
    // jo hidden hone par bilkul click-unreachable hai), lekin agli baar
    // koi is code ko badle (jaise favorite-player grid ko modal se BAHAR
    // move karna) to ye stale state chup-chaap galat video download/
    // copy-link/external-player kara sakti thi. Ab explicitly saaf karte
    // hain, taaki "player band hai" ka matlab hamesha "koi stream state
    // bacha hi nahi" ho.
    _currentStreamUrl = null;
    _currentItem = null;
    _lastWatchMode = null;
    window.HomeSong?.resume();
    window.RecentRing?.render();
  }

  /* ── Custom (YouTube-style) control bar - native `controls` jaan-bujh
     kar use nahi kiya, kyunki kai devices (jaise MIUI/Xiaomi WebView) apna
     khud ka floating system player thop dete hain jo rotate/language/CC
     jaisa kuch support nahi karta. Ye ek hi baar (module load par) wire
     hota hai - DOM elements poori session mein wahi rehte hain. ── */
  function _wireControls() {
    const wrap = document.getElementById('pl-video-wrap');
    const video = document.getElementById('pl-video');
    if (!wrap || !video) return;

    _setupSmartBuffering(video); // FEATURE (naya) - dekho definition ka comment upar

    // FEATURE (naya): "Watch on Your Favorite Player" grid - EK BAAR wire
    // hota hai (event delegation), kyunki tiles har _openPlayer() par
    // dobara render hote hain (_renderFavoritePlayerGrid).
    document.getElementById('pl-fav-grid')?.addEventListener('click', (e) => {
      const tile = e.target.closest('.pl-fav-tile');
      if (!tile) return;
      const action = tile.dataset.action;
      if (action === 'download') _downloadCurrentVideo();
      else if (action === 'copy') _copyStreamLink();
      else if (action === 'more') _openInAnyPlayer();
      else if (tile.dataset.pkg) _openInExternalPlayer(tile.dataset.pkg);
    });

    const seek = document.getElementById('pl-ctrl-seek');
    const timeEl = document.getElementById('pl-ctrl-time');
    const playBtn = document.getElementById('pl-ctrl-playpause');
    const centerBtn = document.getElementById('pl-ctrl-center');
    const volBtn = document.getElementById('pl-ctrl-vol');
    const rotateBtn = document.getElementById('pl-ctrl-rotate');
    const fsBtn = document.getElementById('pl-ctrl-fullscreen');
    const ccBtn = document.getElementById('pl-ctrl-cc');
    const langBtn = document.getElementById('pl-ctrl-lang');
    const settingsBtn = document.getElementById('pl-ctrl-settings');
    const langPanel = document.getElementById('pl-lang-panel');
    const ccPanel = document.getElementById('pl-cc-panel');
    const settingsPanel = document.getElementById('pl-settings-panel');

    function _closeOtherPanels(except) {
      [langPanel, ccPanel, settingsPanel].forEach(p => { if (p && p !== except) p.classList.add('hidden'); });
    }

    let _hideTimer = null;
    let _scrubbing = false;

    const panelOpen = () => [langPanel, ccPanel, settingsPanel].some(p => p && !p.classList.contains('hidden'));
    function hideControls() {
      clearTimeout(_hideTimer);
      _closeOtherPanels(null);
      wrap.classList.remove('pl-ctrls-visible');
    }
    function showControls(ms) {
      wrap.classList.add('pl-ctrls-visible');
      clearTimeout(_hideTimer);
      if (!video.paused) _hideTimer = setTimeout(() => { if (panelOpen() || _scrubbing) showControls(); else hideControls(); }, typeof ms === 'number' ? ms : 3000);
    }
    wrap.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !wrap.classList.contains('pl-not-started')) showControls(); });
    wrap.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !video.paused && !panelOpen()) showControls(500); });
    function updatePlayIcon() {
      const icon = video.paused ? '▶' : '⏸';
      if (playBtn) playBtn.textContent = icon;
      if (centerBtn) centerBtn.textContent = icon;
    }

    // FIX (real bug - complaint: "kabhi tap karne pe play/stop dono ho
    // jaate hain, sirf button se hona chahiye"): pehle yahan tap karne
    // par bhi play/pause TOGGLE ho jaata tha - poore video area mein
    // kahin bhi tap karo. Isse do dikkatein: (1) galti se tap hote hi
    // playback toggle ho jaata, aur (2) smart-buffering (dekho
    // _setupSmartBuffering) jab buffer jama karne ke liye khud video
    // ko pause karke rakhta, tab user ka ek "sirf controls dekhne wala"
    // tap bhi turant .play() force kar deta - jisse buffer poora hone
    // se PEHLE hi resume ho jaata, aur turant dobara ruk jaata (yahi
    // "play aur stop dono" wala flicker tha). Ab tap sirf controls
    // dikhata/chhupata hai - play/pause SIRF dedicated button se.
    /* FEATURE (naya): YouTube-style DOUBLE-TAP skip.
       - Left 35% double-tap  -> 10 sec peeche
       - Right 35% double-tap -> 10 sec aage
       - Skip-mode mein (aakhri skip ke 0.8s tak) har agla single tap bhi
         skip karta hai, aur seconds jama hote jaate hain (10 -> 20 -> 30 sec).
       - Beech ka hissa double-tap par kuch NAHI karta (purani complaint:
         tap se galti se play/pause nahi hona chahiye) - single tap sirf
         controls dikhata/chhupata hai.
       - Rotate mode mein video 90deg ghoomi hoti hai, isliye wahan
         screen ka UPAR = peeche, NEECHE = aage. */
    const DOUBLE_TAP_MS = 280;
    const SKIP_MODE_MS = 800;
    const indLeft = document.getElementById('pl-seek-left');
    const indRight = document.getElementById('pl-seek-right');
    let _tapTimer = null, _lastTapAt = 0, _lastZone = null, _skipModeUntil = 0, _indTimer = null;

    function _tapZone(e) {
      const r = wrap.getBoundingClientRect();
      const rotated = wrap.classList.contains('pl-rotated');
      const frac = rotated ? (e.clientY - r.top) / (r.height || 1) : (e.clientX - r.left) / (r.width || 1);
      return frac < 0.35 ? 'back' : (frac > 0.65 ? 'fwd' : 'center');
    }

    function _flashSkipIndicator(zone) {
      const on = zone === 'fwd' ? indRight : indLeft;
      const off = zone === 'fwd' ? indLeft : indRight;
      off?.classList.remove('show');
      if (!on) return;
      const txt = on.querySelector('.pl-seek-txt');
      if (txt) txt.textContent = Math.abs(_seekAccum) + ' sec';
      on.classList.add('show');
      clearTimeout(_indTimer);
      _indTimer = setTimeout(() => on.classList.remove('show'), 650);
    }

    function skipBy(delta) {
      const dur = video.duration;
      if (!isFinite(dur) || dur <= 0 || !video.src) return; // metadata abhi aayi hi nahi
      const base = _pendingSeekTarget != null ? _pendingSeekTarget : video.currentTime;
      _pendingSeekTarget = Math.max(0, Math.min(dur - 0.25, base + delta));
      // Direction badle to indicator ka count fir se shuru
      if ((_seekAccum > 0) !== (delta > 0)) _seekAccum = 0;
      _seekAccum += delta;
      _flashSkipIndicator(delta > 0 ? 'fwd' : 'back');
      // UI turant naye target par dikhao...
      if (seek) seek.value = String((_pendingSeekTarget / dur) * 1000);
      if (timeEl) timeEl.textContent = _formatTime(_pendingSeekTarget) + ' / ' + _formatTime(dur);
      _paintSeekBar();
      // ...lekin asli seek sirf EK baar, taps ruk jaane ke baad - taaki har
      // tap par naya Range request na jaaye (yahi buffering badhata hai).
      clearTimeout(_seekCommitTimer);
      _seekCommitTimer = setTimeout(() => {
        const target = _pendingSeekTarget;
        _pendingSeekTarget = null;
        _seekAccum = 0;
        if (target != null) video.currentTime = target;
      }, 350);
      showControls();
    }

    wrap.addEventListener('click', (e) => {
      if (e.target.closest('.pl-controls, .pl-ctrl-center, .pl-pick-panel, .pl-modal-close, .pl-video-error, .pl-video-warning')) return;
      if (wrap.classList.contains('pl-not-started')) return; // poster state mein tap sirf play-button se hi kaam kare
      const zone = _tapZone(e);
      const now = Date.now();
      const isDouble = _lastZone === zone && (now - _lastTapAt) < DOUBLE_TAP_MS;
      const inSkipMode = now < _skipModeUntil;
      _lastTapAt = now; _lastZone = zone;
      clearTimeout(_tapTimer);

      if (zone !== 'center' && (isDouble || inSkipMode)) {
        _skipModeUntil = now + SKIP_MODE_MS;
        skipBy(zone === 'fwd' ? SKIP_SECONDS : -SKIP_SECONDS);
        return;
      }
      // Single tap: controls toggle (thoda ruk ke, taaki double-tap ka
      // pehla tap controls ko flicker na kare)
      _tapTimer = setTimeout(() => {
        if (wrap.classList.contains('pl-ctrls-visible')) hideControls();
        else showControls();
      }, DOUBLE_TAP_MS);
    });

    // Desktop keyboard: <- / -> = 10s skip, J / L bhi, Space/K = play-pause,
    // F = fullscreen, M = mute. Modal band ho ya koi input focus mein ho
    // to kuch nahi karta.
    document.addEventListener('keydown', (e) => {
      const modal = document.getElementById('pl-modal');
      if (!modal || modal.classList.contains('hidden') || wrap.classList.contains('pl-not-started')) return;
      const tag = (e.target && e.target.tagName) || '';
      const isRange = tag === 'INPUT' && e.target.type === 'range';
      if ((tag === 'INPUT' && !isRange) || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'j' || k === 'J') { e.preventDefault(); skipBy(-SKIP_SECONDS); }
      else if (k === 'ArrowRight' || k === 'l' || k === 'L') { e.preventDefault(); skipBy(SKIP_SECONDS); }
      else if ((k === ' ' && tag !== 'BUTTON') || k === 'k' || k === 'K') {
        e.preventDefault();
        if (video.paused) video.play().catch(() => {}); else video.pause();
        showControls();
      }
      else if (k === 'f' || k === 'F') { fsBtn?.click(); }
      else if (k === 'm' || k === 'M') { volBtn?.click(); }
    });

    // FIX (real bug - complaint: "video ke neeche player ke buttons nahi
    // aa rahe"): pehle 'play' event par hi showControls() (3-second
    // auto-hide timer) chal jaata tha - lekin 'play' event .play() CALL
    // hote hi turant fire hota hai, video ke ASLI frame render hone se
    // BAHUT PEHLE (jab tak buffering/loading chal rahi ho). Matlab
    // 3-second ka timer video dikhne se pehle hi shuru ho jaata, aur
    // video ACTUALLY chalne tak controls pehle hi gayab ho chuke hote -
    // user ko kabhi dikhte hi nahi the. Ab timer 'playing' (jab video
    // GENUINELY frame render kar raha ho) se shuru hota hai, aur duration
    // bhi thoda badhaya hai.
    video.addEventListener('play', () => { updatePlayIcon(); });
    // Video shuru hote hi sab buttons fade ho kar gayab; baad mein tap se aayenge
    let firstFrame = true;
    video.addEventListener('emptied', () => { firstFrame = true; });
    video.addEventListener('playing', () => {
      updatePlayIcon();
      if (firstFrame) { firstFrame = false; showControls(700); }
      else if (wrap.classList.contains('pl-ctrls-visible')) showControls();
    });
    video.addEventListener('pause', () => { updatePlayIcon(); showControls(); clearTimeout(_hideTimer); });
    video.addEventListener('ended', () => { updatePlayIcon(); wrap.classList.add('pl-ctrls-visible'); });

    [playBtn, centerBtn].forEach(btn => btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      // FEATURE (naya): pehla tap (abhi tak src set hi nahi hua - poster
      // state) -> load+play shuru karo. Uske baad har tap normal
      // play/pause toggle hai.
      if (!video.src) { _startPlayback(); return; }
      if (video.paused) video.play().catch(() => {}); else video.pause();
      showControls();
    }));

    video.addEventListener('loadedmetadata', () => {
      if (timeEl) timeEl.textContent = _formatTime(0) + ' / ' + _formatTime(video.duration || 0);
      _paintSeekBar();
    });
    video.addEventListener('timeupdate', () => {
      if (_recoverCount > 0 && video.currentTime - _lastRecoverPos > 30) _recoverCount = 0; // stable chal raha hai - retry-budget wapas
      if (_recentTitle && Date.now() - _savedAt > 5000) { _savedAt = Date.now(); _saveProgress(); }
      if (_scrubbing || _pendingSeekTarget != null) return;
      _paintSeekBar();
      const dur = video.duration || 0;
      if (seek) seek.value = dur ? String((video.currentTime / dur) * 1000) : '0';
      if (timeEl) timeEl.textContent = _formatTime(video.currentTime) + ' / ' + _formatTime(dur);
    });

    seek?.addEventListener('input', () => {
      _scrubbing = true;
      const dur = video.duration || 0;
      if (dur && timeEl) timeEl.textContent = _formatTime((seek.value / 1000) * dur) + ' / ' + _formatTime(dur);
      showControls();
    });
    seek?.addEventListener('change', () => {
      const dur = video.duration || 0;
      if (dur) video.currentTime = (seek.value / 1000) * dur;
      _scrubbing = false;
    });

    volBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (_session) _session.toggleMute(); else video.muted = !video.muted;
      volBtn.textContent = (_session ? _session.muted : video.muted) ? '🔇' : '🔊';
      showControls();
    });

    rotateBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      wrap.classList.toggle('pl-rotated');
      showControls();
    });

    fsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (document.fullscreenElement) {
        document.exitFullscreen?.();
      } else {
        (wrap.requestFullscreen || wrap.webkitRequestFullscreen)?.call(wrap);
        // Fullscreen ke andar hi landscape lock kaam karta hai (browser
        // policy) - is baaki jagah try karne se sirf console error aata hai.
        screen.orientation?.lock?.('landscape').catch(() => {});
      }
      showControls();
    });
    document.addEventListener('fullscreenchange', () => {
      if (fsBtn) fsBtn.textContent = document.fullscreenElement ? '⤢' : '⛶';
      if (!document.fullscreenElement) screen.orientation?.unlock?.();
    });

    // FEATURE (rebuilt): CC button ab ek panel kholta hai (jaise Language)
    // jisme video ke ANDAR jitne bhi text-tracks embedded hon un sabki
    // list dikhti hai (pehle sirf tracks[0] ko blindly on/off karta tha,
    // koi choice ya label nahi tha). Dekho _populateCcPanel() ka comment
    // upar - kab ye kaam karega uski limitation bhi wahin likhi hai.
    ccBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      _closeOtherPanels(ccPanel);
      if (!ccPanel) return;
      if (ccPanel.classList.contains('hidden')) _populateCcPanel(video, ccPanel);
      ccPanel.classList.toggle('hidden');
      showControls();
    });
    ccPanel?.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = e.target.closest('.pl-pick-item');
      if (!item) return;
      if (item.dataset.ccBad) { _toast('Ye subtitle photo (PGS/VobSub) format mein hai, browser nahi dikha sakta. VLC se kholein.', 'warn'); return; }
      const val = item.dataset.cc;
      if (!val || val === 'file') return;
      ccPanel.classList.add('hidden');
      if (val === 'upload') { document.getElementById('pl-sub-file')?.click(); return; }
      const native = _textTracks(video);
      native.forEach(t => { t.mode = 'disabled'; });
      if (val[0] === 'n') { native[Number(val.slice(1))].mode = 'showing'; _session?.setSubtitle(null); }
      else if (val[0] === 'e') {
        _session?.setSubtitle(Number(val.slice(1))).catch(err => { console.warn('[subs]', err); _toast('Subtitle nahi padh paaye', 'error'); });
        _toast('Subtitle chalu', 'success');
      } else _session?.setSubtitle(null);
      ccBtn?.classList.toggle('pl-cc-active', val !== 'off');
    });

    document.getElementById('pl-sub-file')?.addEventListener('change', async e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file || !_session) return;
      const cues = await VSMedia.readSubtitleFile(file).catch(() => []);
      if (!cues.length) { _toast('Is file mein subtitle nahi mile (.srt / .vtt / .ass chahiye)', 'warn'); return; }
      _textTracks(video).forEach(t => { t.mode = 'disabled'; });
      await _session.setSubtitle({ cues });
      ccBtn?.classList.add('pl-cc-active');
      _toast(`Subtitle lag gaye (${cues.length} lines)`, 'success');
    });

    langBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      _closeOtherPanels(langPanel);
      if (!langPanel) return;
      if (langPanel.classList.contains('hidden')) _populateLangPanel(langPanel);
      langPanel.classList.toggle('hidden');
      showControls();
    });
    langPanel?.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = e.target.closest('.pl-pick-item');
      if (!item) return;
      if (item.dataset.audioBad) { _toast('Ye Dolby/DTS audio browser nahi chala sakta - neeche VLC / MX Player se kholein, wahan badal sakte hain.', 'warn'); return; }
      langPanel.classList.add('hidden');
      if (item.dataset.audio !== undefined) {
        const id = Number(item.dataset.audio);
        _session?.setAudio(id, () => _toast('Ye audio nahi chal paaya, pehla wala wapas', 'error'))
          .then(() => _toast(id ? 'Audio badal gaya' : 'Original audio', 'success'))
          .catch(err => { console.warn('[audio]', err); _toast('Audio nahi badal paaye', 'error'); });
      } else if (item.dataset.lang && _currentItem) _switchLanguage(item.dataset.lang);
    });

    document.getElementById('pl-ctrl-download')?.addEventListener('click', e => { e.stopPropagation(); _downloadCurrentVideo(); showControls(); });

    // FEATURE (naya): Settings gear - Play Speed / Aspect Ratio / Video
    // Flip / Subtitle Offset, ek hi panel mein "drill-down" list ke
    // roop mein (jaise reference image mein) - dekho _renderSettingsPanel().
    settingsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      _closeOtherPanels(settingsPanel);
      if (!settingsPanel) return;
      const wasHidden = settingsPanel.classList.contains('hidden');
      if (wasHidden) { _settingsView = 'root'; _renderSettingsPanel(); }
      settingsPanel.classList.toggle('hidden');
      showControls();
    });
    settingsPanel?.addEventListener('click', (e) => {
      e.stopPropagation();
      const back = e.target.closest('.pl-settings-back');
      if (back) { _settingsView = 'root'; _renderSettingsPanel(); return; }

      const row = e.target.closest('.pl-settings-row[data-nav]');
      if (row) { _settingsView = row.dataset.nav; _renderSettingsPanel(); return; }

      const speedItem = e.target.closest('[data-speed]');
      if (speedItem) { _applySpeed(Number(speedItem.dataset.speed)); _settingsView = 'root'; _renderSettingsPanel(); return; }

      const aspectItem = e.target.closest('[data-aspect]');
      if (aspectItem) {
        _applyAspect(ASPECT_RATIOS.find(r => r.key === aspectItem.dataset.aspect));
        _settingsView = 'root'; _renderSettingsPanel();
        return;
      }

      const flipItem = e.target.closest('[data-flip]');
      if (flipItem) {
        _applyFlip(VIDEO_FLIPS.find(f => f.key === flipItem.dataset.flip));
        _settingsView = 'root'; _renderSettingsPanel();
        return;
      }
    });
    // Slider apna 'input' event chahiye (drag karte waqt live update) -
    // ye click listener se catch nahi hota, isliye alag se, aur panel ke
    // dobara render hone par bhi kaam kare isliye event-delegation nahi,
    // seedha render ke baad (dekho _renderSettingsPanel) wire karte hain.
  }

  /* ── Event delegation (grid + search box dono dynamically render hote hain) ── */
  document.addEventListener('click', (e) => {
    const card = e.target.closest('.pl-card');
    if (card) playTitle(card.dataset.title);
    const upnextCard = e.target.closest('.pl-upnext-card');
    if (upnextCard) playTitle(upnextCard.dataset.title);
  });

  document.addEventListener('input', (e) => {
    if (e.target.id !== 'pl-search-input') return;
    clearTimeout(_searchTimer);
    const val = e.target.value;
    _searchTimer = setTimeout(() => loadCatalog(val), 350);
  });

  document.addEventListener('click', (e) => {
    if (e.target.id !== 'pl-local-file-btn') return;
    document.getElementById('pl-local-file-input')?.click();
  });

  document.addEventListener('change', (e) => {
    if (e.target.id !== 'pl-local-file-input') return;
    const file = e.target.files && e.target.files[0];
    _playLocalFile(file);
    e.target.value = ''; // reset - taaki wahi file dobara select karne par bhi 'change' fire ho
  });

  _wireControls();

  return { loadCatalog, playTitle, playRecent, closePlayer, openDirectToken, playLocalFile: _playLocalFile, refreshLocks: _paintDownloadLock, _turbo: TurboBuffer };
})();
