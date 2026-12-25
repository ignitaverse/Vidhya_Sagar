/* Writer: photo se text - AI (Gemini/Groq) se. Login zaroori (free quota bachane ke liye). */
const express = require('express');
const DailyUsage = require('../models/DailyUsage');
const { protect } = require('../middleware/authMiddleware');
const limits = require('../services/limits');
const ai = require('../services/ai');
const router = express.Router();

const PROMPT = lang => `You are a precise OCR engine. Transcribe ALL the printed or handwritten text of the main page in this photo, exactly as written.
Rules: keep the original language and script (${lang === 'hi' ? 'mostly Hindi in Devanagari, keep English words in Latin' : lang === 'mix' ? 'Hindi (Devanagari) and English' : 'mostly English'}), spelling, punctuation and paragraph breaks. Join words that are split with a hyphen at line ends, and join lines of the same paragraph. Skip page numbers, running headers and text from the facing page. Do NOT translate, correct, explain or add anything. Output only the text. If there is no readable text, output exactly NO_TEXT.`;

router.post('/ocr', protect, async (req, res) => {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.image || ''));
  if (!m) return res.status(400).json({ success: false, message: 'Photo galat format mein hai' });
  if (m[2].length > 5.5e6) return res.status(413).json({ success: false, message: 'Photo bahut badi hai' });
  if (!ai.configured()) return res.status(503).json({ success: false, reason: 'not_configured', message: 'AI set nahi hai' });
  const id = limits.identity(req.user);
  try {
    const q = await limits.consumeOcr(id);
    if (!q.ok) return res.status(429).json({ success: false, reason: 'limit', message: `Aaj ke ${q.limit} AI photo-scan ho gaye` });
    try {
      const r = await ai.ocr({ mime: m[1], data: m[2] }, PROMPT(req.body.lang));
      let text = r.text.replace(/^```[a-z]*\n?|\n?```$/g, '').trim();
      if (/^NO_TEXT\.?$/i.test(text)) text = '';
      res.json({ success: true, text, model: r.model, used: q.used, limit: q.limit });
    } catch (e) {
      console.warn('[ocr]', e.message);
      await DailyUsage.updateOne({ key: id.key, date: limits.istDay() }, { $inc: { ocr: -1 } });
      res.status(502).json({ success: false, message: 'AI abhi busy hai' });
    }
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

module.exports = router;
