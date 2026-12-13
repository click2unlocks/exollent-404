require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const { db, admin } = require('./lib/firebase-admin');
const { router: ordersRouter } = require('./routes/orders');
const webhookRouter = require('./routes/webhook');
const telegramRouter = require('./routes/telegram');
const adminRouter = require('./routes/admin');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(express.urlencoded({ extended: true }));

app.get('/api/config/firebase', (_req, res) => {
  res.json({
    apiKey: process.env.FIREBASE_API_KEY || '',
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || '',
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || '',
    databaseURL: process.env.FIREBASE_DATABASE_URL || '',
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '',
    appId: process.env.FIREBASE_APP_ID || '',
  });
});

app.get('/api/stats', async (_req, res) => {
  try {
    const [visitorsSnap, ordersSnap] = await Promise.all([
      db.collection('visitors').doc('global').get(),
      db.collection('orders').get(),
    ]);

    let completed = 0;
    let pending = 0;
    ordersSnap.forEach((doc) => {
      const st = doc.data().status;
      if (st === 'COMPLETED' || st === 'PAID') completed += 1;
      if (st === 'PENDING') pending += 1;
    });

    res.json({
      ok: true,
      visitors: visitorsSnap.exists ? Number(visitorsSnap.data().count || 0) : 0,
      completed,
      pending,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/visitors/hit', async (_req, res) => {
  try {
    const ref = db.collection('visitors').doc('global');
    await ref.set(
      {
        count: admin.firestore.FieldValue.increment(1),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    const snap = await ref.get();
    res.json({ ok: true, count: snap.data().count || 1 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.use('/api/orders', ordersRouter);
app.use('/api/webhook', webhookRouter);
app.use('/api/telegram', telegramRouter);
app.use('/api/admin', adminRouter);

app.use(express.static(path.join(__dirname, '../public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'LENTZX WEB ORDER' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server LENTZX WEB ORDER berjalan di http://localhost:${PORT}`);
  });
}

module.exports = app;
