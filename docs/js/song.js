/* ═══════════════════════════════════════════════════════════════
   Home page ka gana (apni original dhun - assets/gyan-sagar-dhun.mp3).
   Browser bina tap ke awaaz nahi chalne dete, isliye pehle tap par chalu.
   User ⏸/⏹ dabaye to agli baar apne aap nahi bajta.
   Apna gana lagana ho: js/config.js mein HOME_SONGS list mein jodein.
   Ek se zyada gaane honge to har LOGIN/SIGNUP par agla gana apne aap
   bajega (rotateOnLogin() - app.js ke doLogin/doSignup se bulaya jaata).
═══════════════════════════════════════════════════════════════ */
const HomeSong = (() => {
  const KEY = 'vs_song_off', IDX_KEY = 'vs_song_idx';
  const $ = id => document.getElementById(id);
  let audio = null, onHome = true;
  const off = () => localStorage.getItem(KEY) === '1';
  const videoOpen = () => !$('pl-modal')?.classList.contains('hidden');

  function songList() {
    const cfg = (typeof VS_CONFIG !== 'undefined') ? VS_CONFIG : {};
    if (Array.isArray(cfg.HOME_SONGS) && cfg.HOME_SONGS.length) return cfg.HOME_SONGS;
    return [{ src: cfg.HOME_SONG || 'assets/gyan-sagar-dhun.mp3', title: cfg.HOME_SONG_TITLE || 'Gyan Sagar Dhun' }];
  }
  function idx() {
    const n = parseInt(localStorage.getItem(IDX_KEY), 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }
  function current() {
    const list = songList();
    return list[idx() % list.length] || list[0];
  }

  function ensure() {
    if (audio) return audio;
    const song = current();
    audio = new Audio(song.src || 'assets/gyan-sagar-dhun.mp3');
    audio.loop = true;
    audio.preload = 'none';
    audio.volume = 0.35;
    audio.addEventListener('playing', paint);
    audio.addEventListener('pause', paint);
    if ($('song-title')) $('song-title').textContent = song.title || 'Gyan Sagar Dhun';
    return audio;
  }

  /** Login/Signup safal hote hi app.js isse bulata hai - agar 2+ gaane
      hain to agla gana chuna jaata hai aur abhi baj raha ho to turant
      badal jaata hai. Ek hi gana ho to kuch nahi hota (badalne ko kuch nahi). */
  function rotateOnLogin() {
    const list = songList();
    if (list.length < 2) return;
    const next = (idx() + 1) % list.length;
    localStorage.setItem(IDX_KEY, String(next));
    if (audio) {
      const wasPlaying = !audio.paused;
      audio.pause();
      audio = null; // ensure() agli baar nayi src ke saath banayega
      if (wasPlaying) play(); else paint();
    } else {
      // audio kabhi bana hi nahi (ya pehle se null) - sirf title turant update kar do
      const song = current();
      if ($('song-title')) $('song-title').textContent = song.title || 'Gyan Sagar Dhun';
    }
  }
  function paint() {
    const on = !!audio && !audio.paused;
    $('song-bar')?.classList.toggle('playing', on);
    if ($('song-play')) $('song-play').textContent = on ? '⏸' : '▶';
    if ($('song-state')) $('song-state').textContent = on ? 'Baj raha hai 🎶' : off() ? 'Band hai — ▶ se chalayein' : 'Tap karte hi bajega';
  }
  function play() {
    if (!onHome || videoOpen() || document.hidden) return Promise.resolve();
    return ensure().play().catch(() => {}).then(paint);
  }
  function pause() { audio?.pause(); paint(); }

  function onTab(tab) {
    onHome = tab === 'home';
    $('song-bar')?.classList.toggle('hidden', !onHome);
    if (onHome && !off()) play(); else pause();
  }

  function init() {
    if ($('song-title')) $('song-title').textContent = current().title || 'Gyan Sagar Dhun';
    onHome = !!$('screen-home')?.classList.contains('active');
    $('song-bar')?.classList.toggle('hidden', !onHome);
    $('song-play')?.addEventListener('click', () => {
      if (audio && !audio.paused) { localStorage.setItem(KEY, '1'); pause(); }
      else { localStorage.removeItem(KEY); ensure(); play(); }
    });
    $('song-stop')?.addEventListener('click', () => {
      localStorage.setItem(KEY, '1');
      if (audio) { audio.pause(); audio.currentTime = 0; }
      paint();
    });
    // Autoplay ki koshish; block ho to pehle tap par
    const first = e => {
      if (e.target.closest?.('#song-bar')) return;
      if (!off() && (!audio || audio.paused)) play().then(() => { if (audio && !audio.paused) unhook(); });
    };
    const unhook = () => ['pointerup', 'keydown'].forEach(t => document.removeEventListener(t, first, true));
    ['pointerup', 'keydown'].forEach(t => document.addEventListener(t, first, true));
    if (!off()) play();
    paint();
    document.addEventListener('play', e => { if (e.target.tagName === 'VIDEO') pause(); }, true);
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); else if (!off()) play(); });
  }

  document.addEventListener('DOMContentLoaded', init);
  return { onTab, pause, rotateOnLogin, resume: () => { if (!off()) play(); } };
})();
window.HomeSong = HomeSong;
