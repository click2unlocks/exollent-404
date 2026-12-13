const express = require('express');
const crypto = require('crypto');
const { db, admin } = require('../lib/firebase-admin');
const { createQrisPayment, checkQrisStatus } = require('../lib/payment');
const { notifyAdminNewOrder, notifyAdminPaidOrder, notifyAdminCompletedOrder } = require('../lib/telegram');

const router = express.Router();

function generateOrderId() {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `LZX-${Date.now()}-${rand}`;
}

async function fulfillOrderAtomically(orderId, paidAmount) {
  const orderRef = db.collection('orders').doc(orderId);
  let fulfilledOrder = null;

  await db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new Error('ORDER_NOT_FOUND');
    }

    const order = orderSnap.data();
    // Idempotensi: mencegah transaksi diproses dua kali
    if (order.processed === true || order.status === 'PAID' || order.status === 'COMPLETED') {
      return;
    }

    if (paidAmount && Number(paidAmount) < Number(order.amount)) {
      throw new Error('AMOUNT_MISMATCH');
    }

    const productRef = db.collection('products').doc(order.productId);
    const productSnap = await tx.get(productRef);
    let deliveryPayload = '';
    let nextStatus = 'PAID';

    if (productSnap.exists) {
      const product = productSnap.data();
      const currentStock = Number(product.stock || 0);
      if (currentStock > 0) {
        tx.update(productRef, {
          stock: currentStock - 1,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }

      if (product.deliveryContent) {
        deliveryPayload = product.deliveryContent;
        nextStatus = 'COMPLETED';
      }
    }

    tx.update(orderRef, {
      status: nextStatus,
      processed: true,
      paidAt: admin.firestore.FieldValue.serverTimestamp(),
      completedAt: nextStatus === 'COMPLETED' ? admin.firestore.FieldValue.serverTimestamp() : null,
      deliveryResult: deliveryPayload,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    const notifRef = db.collection('notifications').doc();
    tx.set(notifRef, {
      userId: order.userId || 'guest',
      orderId,
      title: nextStatus === 'COMPLETED' ? 'Pesanan Selesai' : 'Pembayaran Berhasil',
      message:
        nextStatus === 'COMPLETED'
          ? `Pembayaran untuk ${order.productName} berhasil dan pesanan telah selesai diproses.`
          : `Pembayaran untuk ${order.productName} berhasil diterima dan sedang diproses.`,
      status: nextStatus,
      read: false,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    fulfilledOrder = {
      id: orderId,
      ...order,
      status: nextStatus,
      deliveryResult: deliveryPayload,
    };
  });

  if (fulfilledOrder) {
    await notifyAdminPaidOrder(fulfilledOrder).catch(() => {});
    if (fulfilledOrder.status === 'COMPLETED') {
      await notifyAdminCompletedOrder(fulfilledOrder).catch(() => {});
    }
  }

  return fulfilledOrder;
}

router.post('/create', async (req, res) => {
  try {
    const { productId, customerName, customerContact, customerNote, userId } = req.body;
    if (!productId || !customerName || !customerContact) {
      return res.status(400).json({ error: 'Data produk, nama pembeli, dan kontak wajib diisi.' });
    }

    const productSnap = await db.collection('products').doc(productId).get();
    if (!productSnap.exists) {
      return res.status(404).json({ error: 'Produk tidak ditemukan.' });
    }

    const product = productSnap.data();
    if (product.active === false) {
      return res.status(400).json({ error: 'Produk sedang tidak aktif.' });
    }
    if (Number(product.stock || 0) <= 0) {
      return res.status(400).json({ error: 'Stok produk habis.' });
    }

    const orderId = generateOrderId();
    const baseUrl = (process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

    const payment = await createQrisPayment({
      orderId,
      amount: Number(product.price),
      customerName: String(customerName).trim(),
      customerContact: String(customerContact).trim(),
      productName: product.name,
      callbackUrl: `${baseUrl}/api/webhook/payqris`,
      returnUrl: `${baseUrl}/checkout.html?orderId=${encodeURIComponent(orderId)}`,
    });

    const orderDoc = {
      id: orderId,
      userId: userId || 'guest',
      productId,
      productName: product.name,
      category: product.category || 'Digital',
      amount: Number(product.price),
      payableAmount: Number(payment.payableAmount || product.price),
      customerName: String(customerName).trim(),
      customerContact: String(customerContact).trim(),
      customerNote: String(customerNote || '').trim(),
      status: 'PENDING',
      processed: false,
      gatewayReference: payment.gatewayReference,
      qrisUrl: payment.qrisUrl,
      qrisString: payment.qrisString,
      expiredAt: payment.expiredAt,
      deliveryResult: '',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    await db.collection('orders').doc(orderId).set(orderDoc);
    await db.collection('notifications').add({
      userId: userId || 'guest',
      orderId,
      title: 'Menunggu Pembayaran',
      message: `Invoice ${orderId} untuk ${product.name} berhasil dibuat. Silakan selesaikan pembayaran QRIS.`,
      status: 'PENDING',
      read: false,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    await notifyAdminNewOrder(orderDoc).catch(() => {});

    return res.status(201).json({
      ok: true,
      order: orderDoc,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Gagal membuat pesanan.' });
  }
});

router.get('/:orderId', async (req, res) => {
  try {
    const { orderId } = req.params;
    const snap = await db.collection('orders').doc(orderId).get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    }

    const order = snap.data();
    // Jangan kirim hasil produk digital sebelum PAID/COMPLETED
    const safeOrder = {
      ...order,
      deliveryResult:
        order.status === 'PAID' || order.status === 'COMPLETED' ? order.deliveryResult : '',
    };
    return res.json({ ok: true, order: safeOrder });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/:orderId/verify', async (req, res) => {
  try {
    const { orderId } = req.params;
    const snap = await db.collection('orders').doc(orderId).get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    }

    const order = snap.data();
    if (order.status === 'PAID' || order.status === 'COMPLETED') {
      return res.json({ ok: true, status: order.status });
    }

    const statusInfo = await checkQrisStatus(order.gatewayReference || orderId);
    if (statusInfo.status === 'PAID' || statusInfo.status === 'SUCCESS' || statusInfo.status === 'SETTLED') {
      await fulfillOrderAtomically(orderId, statusInfo.amount);
    }

    const updatedSnap = await db.collection('orders').doc(orderId).get();
    const updatedOrder = updatedSnap.data();
    return res.json({
      ok: true,
      status: updatedOrder.status,
      deliveryResult:
        updatedOrder.status === 'PAID' || updatedOrder.status === 'COMPLETED'
          ? updatedOrder.deliveryResult
          : '',
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = {
  router,
  fulfillOrderAtomically,
};
