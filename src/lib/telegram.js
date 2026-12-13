const { db, admin } = require('./firebase-admin');

function getTelegramConfig() {
  return {
    token: process.env.TELEGRAM_BOT_TOKEN || '',
    adminId: String(process.env.TELEGRAM_ADMIN_ID || '').trim(),
  };
}

async function sendTelegramMessage(chatId, text) {
  const { token } = getTelegramConfig();
  if (!token || !chatId) return null;

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
    }),
  });
  return res.json().catch(() => null);
}

async function notifyAdminNewOrder(order) {
  const { adminId } = getTelegramConfig();
  const msg = [
    '📦 <b>ORDER BARU</b>',
    '',
    `ID Order: <code>${order.id}</code>`,
    `Nama Produk: ${order.productName}`,
    `Harga: Rp ${Number(order.amount).toLocaleString('id-ID')}`,
    `Nama Pembeli: ${order.customerName}`,
    `Status: <b>PENDING</b>`,
  ].join('\n');
  return sendTelegramMessage(adminId, msg);
}

async function notifyAdminPaidOrder(order) {
  const { adminId } = getTelegramConfig();
  const msg = [
    '✅ <b>PEMBAYARAN BERHASIL</b>',
    '',
    `ID Order: <code>${order.id}</code>`,
    `Produk: ${order.productName}`,
    `Nominal: Rp ${Number(order.payableAmount || order.amount).toLocaleString('id-ID')}`,
    `Status: <b>PAID</b>`,
  ].join('\n');
  return sendTelegramMessage(adminId, msg);
}

async function notifyAdminCompletedOrder(order) {
  const { adminId } = getTelegramConfig();
  const msg = [
    '🎉 <b>ORDER SELESAI</b>',
    '',
    `ID Order: <code>${order.id}</code>`,
    `Produk: ${order.productName}`,
    `Status: <b>COMPLETED</b>`,
  ].join('\n');
  return sendTelegramMessage(adminId, msg);
}

async function handleTelegramUpdate(update) {
  const message = update.message || update.edited_message;
  if (!message || !message.text) return;

  const chatId = String(message.chat.id);
  const senderId = String(message.from && message.from.id ? message.from.id : '');
  const { adminId } = getTelegramConfig();

  if (!adminId || senderId !== adminId) {
    await sendTelegramMessage(chatId, '⛔ Akses ditolak. Perintah ini hanya untuk admin terdaftar.');
    return;
  }

  const text = message.text.trim();

  if (text === '/start' || text === '/help') {
    await sendTelegramMessage(
      chatId,
      [
        '🤖 <b>PANEL ADMIN LENTZX WEB ORDER</b>',
        '',
        'Perintah tersedia:',
        '<code>/add Nama Produk | Harga | Deskripsi | Kategori</code>',
        '<code>/edit ID Produk | Nama Baru | Harga Baru</code>',
        '<code>/delete ID Produk</code>',
        '<code>/stok ID Produk | Jumlah</code>',
        '<code>/list</code>',
        '<code>/orders</code>',
      ].join('\n')
    );
    return;
  }

  if (text.startsWith('/add ')) {
    const raw = text.slice(5).trim();
    const parts = raw.split('|').map((s) => s.trim());
    if (parts.length < 4) {
      await sendTelegramMessage(chatId, '⚠️ Format salah. Gunakan:\n<code>/add Nama Produk | Harga | Deskripsi | Kategori</code>');
      return;
    }
    const [name, priceRaw, description, category] = parts;
    const price = Number(priceRaw.replace(/[^0-9]/g, ''));
    if (!name || Number.isNaN(price) || price <= 0) {
      await sendTelegramMessage(chatId, '⚠️ Nama produk atau harga tidak valid.');
      return;
    }

    const docRef = await db.collection('products').add({
      name,
      price,
      description,
      category,
      stock: 99,
      active: true,
      imageUrl: '',
      deliveryType: 'manual',
      deliveryContent: '',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    await sendTelegramMessage(
      chatId,
      `✅ Produk berhasil ditambahkan!\nID: <code>${docRef.id}</code>\nNama: ${name}\nHarga: Rp ${price.toLocaleString('id-ID')}`
    );
    return;
  }

  if (text.startsWith('/edit ')) {
    const raw = text.slice(6).trim();
    const parts = raw.split('|').map((s) => s.trim());
    if (parts.length < 3) {
      await sendTelegramMessage(chatId, '⚠️ Format salah. Gunakan:\n<code>/edit ID Produk | Nama Baru | Harga Baru</code>');
      return;
    }
    const [id, newName, newPriceRaw] = parts;
    const price = Number(newPriceRaw.replace(/[^0-9]/g, ''));
    const ref = db.collection('products').doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      await sendTelegramMessage(chatId, `❌ Produk dengan ID <code>${id}</code> tidak ditemukan.`);
      return;
    }

    await ref.update({
      name: newName,
      price,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    await sendTelegramMessage(chatId, `✅ Produk <code>${id}</code> diperbarui menjadi <b>${newName}</b> (Rp ${price.toLocaleString('id-ID')}).`);
    return;
  }

  if (text.startsWith('/delete ')) {
    const id = text.slice(8).trim();
    const ref = db.collection('products').doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      await sendTelegramMessage(chatId, `❌ Produk dengan ID <code>${id}</code> tidak ditemukan.`);
      return;
    }
    await ref.delete();
    await sendTelegramMessage(chatId, `🗑️ Produk <code>${id}</code> berhasil dihapus.`);
    return;
  }

  if (text.startsWith('/stok ')) {
    const raw = text.slice(6).trim();
    const parts = raw.split('|').map((s) => s.trim());
    if (parts.length < 2) {
      await sendTelegramMessage(chatId, '⚠️ Format salah. Gunakan:\n<code>/stok ID Produk | Jumlah</code>');
      return;
    }
    const [id, stockRaw] = parts;
    const stock = Number(stockRaw);
    if (Number.isNaN(stock) || stock < 0) {
      await sendTelegramMessage(chatId, '⚠️ Jumlah stok tidak valid.');
      return;
    }
    const ref = db.collection('products').doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      await sendTelegramMessage(chatId, `❌ Produk dengan ID <code>${id}</code> tidak ditemukan.`);
      return;
    }
    await ref.update({
      stock,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    await sendTelegramMessage(chatId, `✅ Stok produk <code>${id}</code> diubah menjadi <b>${stock}</b>.`);
    return;
  }

  if (text === '/list') {
    const snap = await db.collection('products').orderBy('createdAt', 'desc').limit(30).get();
    if (snap.empty) {
      await sendTelegramMessage(chatId, '📭 Belum ada produk di database.');
      return;
    }
    const lines = ['📋 <b>DAFTAR PRODUK</b>', ''];
    snap.forEach((doc) => {
      const p = doc.data();
      lines.push(`• <code>${doc.id}</code> — <b>${p.name}</b> | Rp ${Number(p.price).toLocaleString('id-ID')} | Stok: ${p.stock ?? 0}`);
    });
    await sendTelegramMessage(chatId, lines.join('\n'));
    return;
  }

  if (text === '/orders') {
    const snap = await db.collection('orders').orderBy('createdAt', 'desc').limit(10).get();
    if (snap.empty) {
      await sendTelegramMessage(chatId, '📭 Belum ada transaksi.');
      return;
    }
    const lines = ['🧾 <b>10 TRANSAKSI TERAKHIR</b>', ''];
    snap.forEach((doc) => {
      const o = doc.data();
      lines.push(`• <code>${doc.id}</code> | ${o.productName} | Rp ${Number(o.amount).toLocaleString('id-ID')} | <b>${o.status}</b>`);
    });
    await sendTelegramMessage(chatId, lines.join('\n'));
  }
}

module.exports = {
  sendTelegramMessage,
  notifyAdminNewOrder,
  notifyAdminPaidOrder,
  notifyAdminCompletedOrder,
  handleTelegramUpdate,
};
