/* ═══════════════════════════════════════════════════════════════
   Home page ka gana (apni original dhun - assets/gyan-sagar-dhun.mp3).
   Browser bina tap ke awaaz nahi chalne dete, isliye pehle tap par chalu.
   User ⏸/⏹ dabaye to agli baar apne aap nahi bajta.
   Apna gana lagana ho: js/config.js mein HOME_SONG / HOME_SONG_TITLE.
═══════════════════════════════════════════════════════════════ */
const HomeSong = (() => {
  const KEY = 'vs_song_off';
  const $ = id => document.getElementById(id);
  let audio = null, onHome = true;
  const off = () => localStorage.getItem(KEY) === '1';
  const videoOpen = () => !$('pl-modal')?.classList.contains('hidden');

  function ensure() {
    if (audio) return audio;
    audio = new Audio((typeof VS_CONFIG !== 'undefined' && VS_CONFIG.HOME_SONG) || 'assets/gyan-sagar-dhun.mp3');
    audio.loop = true;
    audio.preload = 'none';
    audio.volume = 0.35;
    audio.addEventListener('playing', paint);
    audio.addEventListener('pause', paint);
    return audio;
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
    if ($('song-title') && typeof VS_CONFIG !== 'undefined' && VS_CONFIG.HOME_SONG_TITLE) $('song-title').textContent = VS_CONFIG.HOME_SONG_TITLE;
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
  return { onTab, pause, resume: () => { if (!off()) play(); } };
})();
window.HomeSong = HomeSong;
