const express = require('express');
const crypto = require('crypto');
const { optionalAuth } = require('../middleware/authMiddleware');
const limits = require('../services/limits');
const router = express.Router();

const WATCH_API_BASE = process.env.WATCH_API_BASE || 'https://clevra-bot.onrender.com';

/* Website ab movie-limit ki maalik hai (guest 1, login 3, Premium unlimited - roz).
   Bot mein koi badlaav NAHI: bot ka apna member-cooldown har request par naye member_id se
   lagta hi nahi (WATCH_API_KEY sirf is server ke paas hai, browser kabhi nahi dekhta).
   Ek hi video dobara (reload / language badalna) dobara nahi ginta. */
router.post('/watch', optionalAuth, async (req, res) => {
  let usage = null, titleKey = '';
  try {
    const { title, language, visitorId } = req.body || {};
    if (!title || typeof title !== 'string' || title.length > 500)
      return res.status(400).json({ success: false, message: 'title zaroori hai' });
    const key = process.env.WATCH_API_KEY || '';
    if (!key) return res.status(503).json({ success: false, reason: 'not_configured', message: 'Watch API configure nahi hai (WATCH_API_KEY missing)' });
    // token bheja par ab valid nahi (session expire) - guest ki limit lagane ke bajaye dobara login karwayein
    if (!req.user && /^Bearer\s+\S+/.test(req.headers.authorization || ''))
      return res.status(401).json({ success: false, reason: 'login_required', message: 'Session khatam ho gaya - dobara login karein' });
    const id = limits.identity(req.user, visitorId);
    if (!id) return res.status(400).json({ success: false, message: 'visitorId zaroori' });

    titleKey = crypto.createHash('sha1').update(title.trim().toLowerCase()).digest('hex').slice(0, 20);
    usage = await limits.consumeMovie(id, titleKey);
    if (!usage.ok) return res.status(403).json({ success: false, reason: 'limit', kind: 'movie', role: id.role, limit: usage.limit,
      message: `Aaj ${usage.limit} video free thi, wo ho gayi.` });

    const upstream = await fetch(`${WATCH_API_BASE}/api/web-watch-member`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': key },
      body: JSON.stringify({ title, member_id: crypto.randomBytes(12).toString('hex'), language: language || null }),
      signal: AbortSignal.timeout(90000),   // bot bhi so kar jaagne mein time le sakta hai
    });
    const data = await upstream.json();
    if (!data.success) await limits.refundMovie(usage, titleKey);
    res.status(upstream.status).json(data.success ? { ...data, usage: { used: usage.used, limit: usage.limit } } : data);
  } catch (e) {
    console.error(e);
    await limits.refundMovie(usage, titleKey).catch(() => {});
    res.status(502).json({ success: false, message: 'Video server se jawab nahi mila, dobara try karein' });
  }
});

module.exports = router;
