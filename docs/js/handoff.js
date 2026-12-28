/* ═══════════════════════════════════════════════════════════════
   "Phone par bhejo": kisi aur ke computer par likha text/photo, bina
   login kiye apne phone par - QR scan karo, wahan se Instagram par daalo.
   Server par sirf 30 minute rehta hai.
═══════════════════════════════════════════════════════════════ */
const Handoff = (() => {
  const W = 1080, H = 1350;                    // Instagram 4:5
  const FONT = '"Mukta", "Noto Sans Devanagari", sans-serif';
  const graphemes = s => (window.Intl && Intl.Segmenter ? Array.from(new Intl.Segmenter().segment(s), x => x.segment) : Array.from(s));

  function wrap(g, text, maxW) {
    const lines = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const test = line ? line + ' ' + word : word;
        if (g.measureText(test).width <= maxW) { line = test; continue; }
        if (line) lines.push(line);
        line = '';
        for (const ch of graphemes(word)) {
          if (g.measureText(line + ch).width > maxW) { lines.push(line); line = ''; }
          line += ch;
        }
      }
      lines.push(line);
    }
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    return lines;
  }

  /** text -> 1-4 "copy page" jaisi JPEG images */
  async function pages(title, text) {
    try { await document.fonts.load('40px Mukta', text.slice(0, 200) || 'क'); } catch (_) {}
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = `42px ${FONT}`;
    const lines = wrap(probe, text, W - 210);
    const per = 16, count = Math.min(4, Math.max(1, Math.ceil(lines.length / per)));
    const out = [];
    for (let p = 0; p < count; p++) {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const g = c.getContext('2d');
      g.fillStyle = '#fffdf6'; g.fillRect(0, 0, W, H);
      const band = g.createLinearGradient(0, 0, W, 170);
      band.addColorStop(0, '#07304a'); band.addColorStop(1, '#0f8f9a');
      g.fillStyle = band; g.fillRect(0, 0, W, 170);
      g.fillStyle = '#fff'; g.font = `700 54px "Baloo 2", ${FONT}`; g.fillText('✍️ ' + title, 70, 108);
      g.strokeStyle = 'rgba(70,110,170,.25)'; g.lineWidth = 2;
      for (let i = 0; i <= per; i++) { const y = 262 + i * 62; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      g.strokeStyle = 'rgba(220,60,60,.45)'; g.beginPath(); g.moveTo(130, 170); g.lineTo(130, H - 90); g.stroke();
      g.fillStyle = '#1d1a14'; g.font = `42px ${FONT}`;
      lines.slice(p * per, (p + 1) * per).forEach((l, i) => g.fillText(i === per - 1 && p === count - 1 && lines.length > (p + 1) * per ? l + ' …' : l, 150, 246 + i * 62));
      g.fillStyle = '#5b7585'; g.font = `30px ${FONT}`;
      g.fillText(`VidyaSagar · ${new Date().toLocaleDateString('en-IN')}${count > 1 ? ` · ${p + 1}/${count}` : ''}`, 70, H - 40);
      out.push(c.toDataURL('image/jpeg', 0.86));
    }
    return out;
  }

  const toFile = async (url, i) => new File([await (await fetch(url)).blob()], `vidyasagar-${i + 1}.jpg`, { type: 'image/jpeg' });
  function download(url, i) {
    const a = document.createElement('a');
    a.href = url; a.download = `vidyasagar-${i + 1}.jpg`;
    document.body.appendChild(a); a.click(); a.remove();
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); showToast('Text copy ho gaya 📋', 'success'); }
    catch (_) { showToast('Copy nahi ho paya', 'warn'); }
  }

  async function open({ title, text }) {
    document.querySelector('.hf-ov')?.remove();
    const ov = document.createElement('div');
    ov.className = 'modal-ov hf-ov';
    ov.style.zIndex = 800;
    ov.innerHTML = `<div class="hf-box" role="dialog" aria-modal="true" aria-label="Phone par bhejo">
      <h3>📱 Phone par bhejo</h3>
      <p>Apne phone ke camera se QR scan karein — wahan se Instagram, WhatsApp par share karein. <b>Is computer par login karne ki zaroorat nahi.</b></p>
      <div class="hf-pages"></div>
      <div class="hf-qr">⏳ QR ban raha hai…</div>
      <p class="hf-link" style="text-align:center;word-break:break-all"></p>
      <div class="hf-row">
        <button class="os-btn3d alt" data-a="save">⬇️ Photo save</button>
        <button class="os-btn3d alt" data-a="share" hidden>📤 Isi device se share</button>
        <button class="os-btn3d" data-a="copy">📋 Text copy</button>
      </div>
      <div style="text-align:center"><button class="lim-close" data-a="close">Band karein</button></div></div>`;
    document.body.appendChild(ov);
    let images = [], files = [];
    ov.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (e.target === ov || a === 'close') ov.remove();
      else if (a === 'save') images.forEach(download);
      else if (a === 'copy') copy(text);
      else if (a === 'share') navigator.share({ files, text: text.slice(0, 2000) }).catch(() => {});
    });
    images = await pages(title, text);
    ov.querySelector('.hf-pages').innerHTML = images.map(u => `<img src="${u}" alt="Page preview">`).join('');
    files = await Promise.all(images.map(toFile));
    if (navigator.canShare && navigator.canShare({ files })) ov.querySelector('[data-a="share"]').hidden = false;
    const qr = ov.querySelector('.hf-qr');
    try {
      const r = await fetch(VS_CONFIG.API + '/api/share', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, text, images }),
      });
      const d = await r.json();
      if (!d.success) throw new Error(d.message);
      const link = new URL('share.html?id=' + encodeURIComponent(d.id), location.href).href;
      const code = qrcode(0, 'M');
      code.addData(link);
      code.make();
      qr.innerHTML = code.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      ov.querySelector('.hf-link').textContent = `Ya phone mein ye link kholein (30 minute tak): ${link}`;
    } catch (e) {
      qr.textContent = 'QR nahi ban paya (server band ya internet). Neeche se photo save karein.';
    }
  }

  /* ═══════════════════════════════════════════════════════════════
     "Phone se lo": upar wale "Phone par bhejo" ka ULTA - computer ek
     khaali QR dikhata hai, phone (bina login) us QR se photo ya text
     seedha wapas computer ko bhej deta hai. 20 minute tak valid.
     onImage(dataUrl) / onText(text) - jo bhi phone se aaye wahi call hota hai.
  ═══════════════════════════════════════════════════════════════ */
  async function receive({ onImage, onText } = {}) {
    document.querySelector('.hf-ov')?.remove();
    const ov = document.createElement('div');
    ov.className = 'modal-ov hf-ov';
    ov.style.zIndex = 800;
    ov.innerHTML = `<div class="hf-box" role="dialog" aria-modal="true" aria-label="Phone se lo">
      <h3>📲 Phone se lo</h3>
      <p>Apne phone ke camera se QR scan karein, phir photo bhejein ya text paste karein — seedha yahan aa jaayega. <b>Is computer par login karne ki zaroorat nahi.</b></p>
      <div class="hf-qr">⏳ QR ban raha hai…</div>
      <p class="hf-link" style="text-align:center;word-break:break-all"></p>
      <p class="hf-status" style="text-align:center;min-height:1.2em"></p>
      <div style="text-align:center"><button class="lim-close" data-a="close">Band karein</button></div></div>`;
    document.body.appendChild(ov);
    let poll = null;
    const stop = () => { if (poll) { clearInterval(poll); poll = null; } };
    ov.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (e.target === ov || a === 'close') { stop(); ov.remove(); }
    });
    const qr = ov.querySelector('.hf-qr');
    try {
      const r = await fetch(VS_CONFIG.API + '/api/receive', { method: 'POST' });
      const d = await r.json();
      if (!d.success) throw new Error(d.message);
      const link = new URL('receive.html?id=' + encodeURIComponent(d.id), location.href).href;
      const code = qrcode(0, 'M');
      code.addData(link);
      code.make();
      qr.innerHTML = code.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      ov.querySelector('.hf-link').textContent = `Ya phone mein ye link kholein (20 minute tak): ${link}`;
      poll = setInterval(async () => {
        try {
          const rr = await fetch(VS_CONFIG.API + '/api/receive/' + encodeURIComponent(d.id));
          const dd = await rr.json();
          if (!dd.success) { stop(); ov.querySelector('.hf-status').textContent = 'Session khatam ho gaya - "Phone se lo" dobara dabayein.'; return; }
          if (dd.status === 'done') {
            stop();
            ov.querySelector('.hf-status').textContent = '✅ Mil gaya!';
            if (dd.type === 'image' && onImage) onImage(dd.image);
            else if (dd.type === 'text' && onText) onText(dd.text);
            setTimeout(() => ov.remove(), 700);
          }
        } catch (_) {}
      }, 2500);
    } catch (e) {
      qr.textContent = 'QR nahi ban paya (server band ya internet). Thodi der baad try karein.';
    }
  }

  return { open, pages, receive };
})();
window.Handoff = Handoff;
