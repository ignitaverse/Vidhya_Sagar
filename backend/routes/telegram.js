const express = require('express');
const tg = require('../services/telegram');
const router = express.Router();

router.post('/webhook', (req, res) => {
  if (!process.env.TELEGRAM_BOT_TOKEN || req.get('x-telegram-bot-api-secret-token') !== tg.secretToken()) return res.sendStatus(403);
  res.sendStatus(200);                                   // Telegram ko turant jawab, kaam peeche
  tg.handleUpdate(req.body || {}).catch(e => console.error('[telegram]', e));
});

module.exports = router;
