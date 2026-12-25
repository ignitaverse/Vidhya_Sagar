/* "Phone par bhejo": computer par likha text/image 30 minute ke liye yahan, phone QR scan karke le leta hai. */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const TTL = 30 * 60 * 1000, MAX_ITEMS = 150, MAX_BYTES = 60 * 1024 * 1024;
const store = new Map(), hits = new Map();
let bytes = 0;
const drop = id => { const x = store.get(id); if (x) { bytes -= x.size; store.delete(id); } };
function sweep() {
  const now = Date.now();
  for (const [id, x] of store) if (x.exp <= now) drop(id);
  while (store.size > MAX_ITEMS || bytes > MAX_BYTES) drop(store.keys().next().value);
  for (const [ip, h] of hits) if (h.reset <= now) hits.delete(ip);
}

router.post('/', (req, res) => {
  sweep();
  const now = Date.now(), h = hits.get(req.ip) || { n: 0, reset: now + 10 * 60000 };
  if (++h.n > 15) return res.status(429).json({ success: false, message: 'Thodi der baad try karein' });
  hits.set(req.ip, h);
  const text = String(req.body?.text || '').slice(0, 20000);
  const images = Array.isArray(req.body?.images) ? req.body.images.slice(0, 5) : [];
  if (images.some(s => !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(String(s))))
    return res.status(400).json({ success: false, message: 'Image galat hai' });
  const size = text.length + images.reduce((a, s) => a + s.length, 0);
  if (!size) return res.status(400).json({ success: false, message: 'Bhejne ko kuch nahi' });
  if (size > 5 * 1024 * 1024) return res.status(413).json({ success: false, message: 'Bahut bada hai' });
  const id = crypto.randomBytes(12).toString('base64url');
  store.set(id, { title: String(req.body?.title || 'VidyaSagar').slice(0, 80), text, images, size, exp: now + TTL });
  bytes += size; sweep();
  res.status(201).json({ success: true, id, expiresIn: TTL / 1000 });
});

router.get('/:id', (req, res) => {
  sweep();
  const x = store.get(req.params.id);
  if (!x) return res.status(404).json({ success: false, message: 'Link expire ho gaya. Computer par dobara QR banayein.' });
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, title: x.title, text: x.text, images: x.images, expiresAt: x.exp });
});

module.exports = router;
