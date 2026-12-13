const express = require('express');
const multer = require('multer');
const { db, auth, bucket, admin } = require('../lib/firebase-admin');
const { notifyAdminCompletedOrder } = require('../lib/telegram');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

async function requireAdmin(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (!token) {
      return res.status(401).json({ error: 'Token autentikasi tidak ditemukan.' });
    }

    const decoded = await auth.verifyIdToken(token);
    const userDoc = await db.collection('users').doc(decoded.uid).get();
    if (!userDoc.exists || userDoc.data().role !== 'admin') {
      return res.status(403).json({ error: 'Akses khusus admin.' });
    }

    req.adminUser = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Sesi admin tidak valid.' });
  }
}

router.get('/summary', requireAdmin, async (_req, res) => {
  try {
    const [visitorsSnap, productsSnap, ordersSnap] = await Promise.all([
      db.collection('visitors').doc('global').get(),
      db.collection('products').get(),
      db.collection('orders').get(),
    ]);

    let pendingCount = 0;
    let completedCount = 0;
    let totalRevenue = 0;

    ordersSnap.forEach((doc) => {
      const o = doc.data();
      if (o.status === 'PENDING') pendingCount += 1;
      if (o.status === 'PAID' || o.status === 'COMPLETED') {
        completedCount += 1;
        totalRevenue += Number(o.amount || 0);
      }
    });

    res.json({
      ok: true,
      summary: {
        totalVisitors: visitorsSnap.exists ? Number(visitorsSnap.data().count || 0) : 0,
        totalProducts: productsSnap.size,
        totalTransactions: ordersSnap.size,
        pendingOrders: pendingCount,
        completedOrders: completedCount,
        totalRevenue,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/upload', requireAdmin, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File tidak ditemukan.' });
    }
    if (!bucket) {
      return res.status(500).json({ error: 'FIREBASE_STORAGE_BUCKET belum dikonfigurasi.' });
    }

    const safeName = `${Date.now()}-${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const fileRef = bucket.file(`products/${safeName}`);

    await fileRef.save(req.file.buffer, {
      metadata: { contentType: req.file.mimetype },
      public: true,
    });

    const publicUrl = `https://storage.googleapis.com/${bucket.name}/products/${safeName}`;
    res.json({ ok: true, url: publicUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/orders/:orderId/status', requireAdmin, async (req, res) => {
  try {
    const { orderId } = req.params;
    const { status, deliveryResult } = req.body;
    const allowed = ['PENDING', 'PAID', 'COMPLETED', 'CANCELLED'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Status tidak valid.' });
    }

    const ref = db.collection('orders').doc(orderId);
    const snap = await ref.get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'Order tidak ditemukan.' });
    }

    const order = snap.data();
    await ref.update({
      status,
      ...(deliveryResult !== undefined ? { deliveryResult } : {}),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    await db.collection('notifications').add({
      userId: order.userId || 'guest',
      orderId,
      title: `Status Pesanan: ${status}`,
      message: `Pesanan ${order.productName} (${orderId}) diperbarui menjadi ${status}.`,
      status,
      read: false,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    if (status === 'COMPLETED') {
      await notifyAdminCompletedOrder({ id: orderId, ...order }).catch(() => {});
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
