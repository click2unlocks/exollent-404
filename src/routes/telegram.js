const express = require('express');
const { handleTelegramUpdate } = require('../lib/telegram');

const router = express.Router();

router.post('/webhook', async (req, res) => {
  try {
    await handleTelegramUpdate(req.body);
    return res.json({ ok: true });
  } catch (err) {
    console.error('Telegram webhook error:', err);
    return res.status(200).json({ ok: true });
  }
});

module.exports = router;
