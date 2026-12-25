/* Gift card code ko database mein band (AES-256-GCM) rakhne ke liye. */
const crypto = require('crypto');
const key = () => crypto.createHash('sha256').update(`vs-gc|${process.env.ADMIN_SECRET || ''}|${process.env.JWT_SECRET || ''}`).digest();
function seal(text) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map(b => b.toString('base64')).join('.');
}
function open(box) {
  try {
    const [iv, tag, data] = String(box).split('.').map(s => Buffer.from(s, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key(), iv); d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch (_) { return ''; }
}
const codeHash = code => crypto.createHash('sha256').update('vs-code|' + code).digest('hex');
module.exports = { seal, open, codeHash };
