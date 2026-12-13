import { initFirebaseClient, ensureUserSession } from './firebase-client.js';

async function init() {
  const ctx = await initFirebaseClient();
  const user = await ensureUserSession();
  const listEl = document.getElementById('notifList');

  if (!user) {
    listEl.innerHTML = `<div class="empty-state">Gagal memuat sesi pengguna.</div>`;
    return;
  }

  const q = ctx.fs.query(
    ctx.fs.collection(ctx.db, 'notifications'),
    ctx.fs.where('userId', '==', user.uid),
    ctx.fs.orderBy('createdAt', 'desc')
  );

  ctx.fs.onSnapshot(q, (snap) => {
    if (snap.empty) {
      listEl.innerHTML = `
        <div class="empty-state">
          <p style="margin-bottom:12px;">Belum ada notifikasi transaksi untuk perangkat ini.</p>
          <a href="/#produk" class="btn-neon">Mulai Belanja</a>
        </div>
      `;
      return;
    }

    const items = [];
    snap.forEach((docSnap) => {
      const n = docSnap.data();
      items.push(`
        <div class="panel" style="margin-bottom:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
            <strong>${n.title || 'Update Transaksi'}</strong>
            <span class="status-pill status-${n.status || 'PENDING'}">${n.status || 'INFO'}</span>
          </div>
          <p style="font-size:0.88rem;color:var(--text-muted);margin-bottom:8px;">${n.message || ''}</p>
          ${
            n.orderId
              ? `<a href="/checkout.html?orderId=${encodeURIComponent(n.orderId)}" style="font-size:0.82rem;color:var(--neon-blue);font-weight:700;">Lihat Invoice ${n.orderId} →</a>`
              : ''
          }
        </div>
      `);
    });
    listEl.innerHTML = items.join('');
  });
}

init();
