const express = require('express');
const { optionalAuth } = require('../middleware/authMiddleware');
const limits = require('../services/limits');
const router = express.Router();

router.get('/status', optionalAuth, async (req, res) => {
  try {
    const id = limits.identity(req.user, req.query.visitorId);
    if (!id) return res.status(400).json({ success: false, message: 'visitorId zaroori' });
    res.json({ success: true, ...(await limits.status(id)) });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

router.post('/quiz', optionalAuth, async (req, res) => {
  try {
    const id = limits.identity(req.user, req.body?.visitorId);
    if (!id) return res.status(400).json({ success: false, message: 'visitorId zaroori' });
    const r = await limits.consumeQuiz(id);
    if (!r.ok) return res.status(403).json({ success: false, reason: 'limit', kind: 'quiz', role: id.role, limit: r.limit,
      message: `Aaj ke ${r.limit} free quiz ho gaye.` });
    res.json({ success: true, role: id.role, used: r.used, limit: r.limit });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

module.exports = router;
