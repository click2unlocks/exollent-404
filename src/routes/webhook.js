const express = require('express');
const { verifyWebhookSignature } = require('../lib/payment');
const { fulfillOrderAtomically } = require('./orders');

const router = express.Router();

router.post('/payqris', async (req, res) => {
  try {
    const signature =
      req.headers['x-signature'] ||
      req.headers['x-callback-signature'] ||
      req.headers['x-payqris-signature'] ||
      '';

    if (!verifyWebhookSignature(req.rawBody || JSON.stringify(req.body), signature)) {
      return res.status(401).json({ error: 'Invalid webhook signature' });
    }

    const payload = req.body.data || req.body;
    const orderId = payload.reference_id || payload.order_id || payload.merchant_ref;
    const status = String(payload.status || '').toUpperCase();
    const paidAmount = Number(payload.amount || payload.total_amount || 0);

    if (!orderId) {
      return res.status(400).json({ error: 'reference_id tidak ditemukan pada payload' });
    }

    if (status === 'PAID' || status === 'SUCCESS' || status === 'SETTLED') {
      await fulfillOrderAtomically(orderId, paidAmount);
    }

    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
