/* "Phone se lo": share.js ka ULTA - computer ek khaali session banata hai, QR dikhata hai,
   phone (koi login/app ke bina) wahan photo ya text bhej deta hai, computer poll karke le leta hai.
   Writer tab mein photo/text dono wahan se seedha aa jaate hain. 20 minute mein expire. */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const TTL = 20 * 60 * 1000, GRACE = 5 * 60 * 1000, MAX_ITEMS = 150, MAX_BYTES = 40 * 1024 * 1024;
const store = new Map(), hits = new Map();
let bytes = 0;
const drop = id => { const x = store.get(id); if (x) { bytes -= x.size || 0; store.delete(id); } };
function sweep() {
  const now = Date.now();
  for (const [id, x] of store) if (x.exp <= now) drop(id);
  while (store.size > MAX_ITEMS || bytes > MAX_BYTES) drop(store.keys().next().value);
  for (const [ip, h] of hits) if (h.reset <= now) hits.delete(ip);
}
function limited(req, res, max = 30) {
  const now = Date.now(), h = hits.get(req.ip) || { n: 0, reset: now + 10 * 60000 };
  if (++h.n > max) { res.status(429).json({ success: false, message: 'Thodi der baad try karein' }); return true; }
  hits.set(req.ip, h);
  return false;
}

/* Computer: naya khaali session - QR isi id se banega (receive.html?id=...) */
router.post('/', (req, res) => {
  sweep();
  if (limited(req, res)) return;
  const id = crypto.randomBytes(12).toString('base64url');
  store.set(id, { status: 'waiting', size: 0, exp: Date.now() + TTL });
  res.status(201).json({ success: true, id, expiresIn: TTL / 1000 });
});

/* Computer: poll - kuch aaya ki nahi */
router.get('/:id', (req, res) => {
  sweep();
  const x = store.get(req.params.id);
  if (!x) return res.status(404).json({ success: false, message: 'Session khatam ho gaya. Computer par naya QR banayein.' });
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, status: x.status, type: x.type || null, text: x.text || '', image: x.image || null });
});

/* Phone: photo ya text bhejo (ek session sirf ek hi baar istemal hoti hai) */
router.post('/:id', (req, res) => {
  sweep();
  if (limited(req, res)) return;
  const x = store.get(req.params.id);
  if (!x) return res.status(404).json({ success: false, message: 'Link expire ho gaya. Computer par naya QR banwayein.' });
  if (x.status === 'done') return res.status(409).json({ success: false, message: 'Ye pehle hi bheja ja chuka hai.' });
  const type = req.body?.type === 'image' ? 'image' : 'text';
  if (type === 'image') {
    const image = String(req.body?.image || '');
    if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(image))
      return res.status(400).json({ success: false, message: 'Image galat hai' });
    if (image.length > 8 * 1024 * 1024) return res.status(413).json({ success: false, message: 'Photo bahut badi hai' });
    bytes += image.length - (x.size || 0); x.size = image.length;
    x.type = 'image'; x.image = image; x.text = '';
  } else {
    const text = String(req.body?.text || '').slice(0, 20000);
    if (!text.trim()) return res.status(400).json({ success: false, message: 'Pehle kuch likhein' });
    bytes += text.length - (x.size || 0); x.size = text.length;
    x.type = 'text'; x.text = text; x.image = null;
  }
  x.status = 'done';
  x.exp = Date.now() + GRACE; // computer ko lene ke liye thodi aur der
  sweep();
  res.json({ success: true });
});

module.exports = router;
