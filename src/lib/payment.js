const crypto = require('crypto');

function getPayQrisConfig() {
  return {
    apiKey: process.env.PAYQRIS_API_KEY || '',
    secretKey: process.env.PAYQRIS_SECRET_KEY || '',
    baseUrl: (process.env.PAYQRIS_BASE_URL || '').replace(/\/$/, ''),
    createPath: process.env.PAYQRIS_CREATE_PATH || '/api/v1/payment/create',
    statusPath: process.env.PAYQRIS_STATUS_PATH || '/api/v1/payment/status',
    webhookSecret: process.env.PAYQRIS_WEBHOOK_SECRET || '',
  };
}

function generateSignature(payloadString, secretKey) {
  return crypto
    .createHmac('sha256', secretKey)
    .update(payloadString)
    .digest('hex');
}

async function createQrisPayment({ orderId, amount, customerName, customerContact, productName, callbackUrl, returnUrl }) {
  const cfg = getPayQrisConfig();
  if (!cfg.baseUrl || !cfg.apiKey) {
    throw new Error('Konfigurasi PAYQRIS_BASE_URL atau PAYQRIS_API_KEY belum diatur di environment variables.');
  }

  const bodyObj = {
    reference_id: orderId,
    amount: Number(amount),
    customer_name: customerName,
    customer_contact: customerContact,
    description: productName,
    callback_url: callbackUrl,
    return_url: returnUrl,
  };

  const payloadString = JSON.stringify(bodyObj);
  const signature = cfg.secretKey ? generateSignature(payloadString, cfg.secretKey) : '';

  const response = await fetch(`${cfg.baseUrl}${cfg.createPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${cfg.apiKey}`,
      'X-Api-Key': cfg.apiKey,
      ...(signature ? { 'X-Signature': signature } : {}),
    },
    body: payloadString,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || `Gagal membuat pembayaran PayQris.id (HTTP ${response.status})`);
  }

  const result = data.data || data;
  return {
    gatewayReference: result.transaction_id || result.id || result.reference || orderId,
    qrisUrl: result.qris_url || result.qr_url || result.payment_url || '',
    qrisString: result.qris_string || result.qr_string || result.qr_content || '',
    payableAmount: Number(result.total_amount || result.amount || amount),
    expiredAt: result.expired_at || new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    raw: result,
  };
}

async function checkQrisStatus(gatewayReference) {
  const cfg = getPayQrisConfig();
  if (!cfg.baseUrl || !cfg.apiKey) {
    throw new Error('Konfigurasi PayQris.id belum lengkap.');
  }

  const response = await fetch(`${cfg.baseUrl}${cfg.statusPath}/${encodeURIComponent(gatewayReference)}`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${cfg.apiKey}`,
      'X-Api-Key': cfg.apiKey,
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || `Gagal mengecek status PayQris.id (HTTP ${response.status})`);
  }

  const result = data.data || data;
  return {
    status: String(result.status || '').toUpperCase(),
    amount: Number(result.amount || result.total_amount || 0),
    raw: result,
  };
}

function verifyWebhookSignature(rawBody, incomingSignature) {
  const cfg = getPayQrisConfig();
  if (!cfg.webhookSecret) return false;
  if (!incomingSignature) return false;

  const expectedHex = crypto
    .createHmac('sha256', cfg.webhookSecret)
    .update(rawBody)
    .digest('hex');

  const cleanIncoming = String(incomingSignature).replace(/^sha256=/i, '').trim();
  const a = Buffer.from(expectedHex, 'utf8');
  const b = Buffer.from(cleanIncoming, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  createQrisPayment,
  checkQrisStatus,
  verifyWebhookSignature,
};
