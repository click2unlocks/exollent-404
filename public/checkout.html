import { initFirebaseClient, ensureUserSession, formatRupiah } from './firebase-client.js';

const params = new URLSearchParams(window.location.search);
const productId = (params.get('productId') || '').trim();
const orderId = (params.get('orderId') || '').trim();

let pollTimer = null;

function escapeText(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function syncCheckoutStoreSettings() {
  try {
    const res = await fetch('/api/store-settings');
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.settings) return;
    const s = data.settings;
    if (s.storeName) {
      document.querySelectorAll('[data-store-name]').forEach((el) => {
        el.textContent = s.storeName;
      });
    }
    if (s.logoUrl) {
      const logoBox = document.getElementById('storeLogoBox');
      if (logoBox) {
        logoBox.innerHTML = `<img src="${escapeText(s.logoUrl)}" alt="Logo" />`;
      }
    }
  } catch (_e) {}
}

async function cancelOrder(id) {
  const feedback = document.getElementById('statusFeedback');
  const btnCancel = document.getElementById('btnCancelOrder');
  if (!confirm('Yakin ingin membatalkan pesanan ini?')) return;

  if (btnCancel) {
    btnCancel.disabled = true;
    btnCancel.textContent = 'Membatalkan...';
  }
  if (feedback) {
    feedback.textContent = 'Memproses pembatalan pesanan...';
  }

  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Gagal membatalkan pesanan');
    }
    clearInterval(pollTimer);
    await loadExistingOrder(id);
  } catch (err) {
    if (feedback) {
      feedback.textContent = err.message || 'Gagal membatalkan pesanan.';
    }
    if (btnCancel) {
      btnCancel.disabled = false;
      btnCancel.textContent = 'Batalkan Pesanan';
    }
  }
}

function renderOrderInvoice(order) {
  const container = document.getElementById('checkoutContainer');
  if (!container) return;

  const statusUpper = String(order.status || 'PENDING').toUpperCase();
  const isDone = statusUpper === 'PAID' || statusUpper === 'COMPLETED';
  const isCancelled = statusUpper === 'CANCELLED';

  if (isDone || isCancelled) {
    clearInterval(pollTimer);
  }

  const fallbackQrPayload = JSON.stringify({
    invoice: order.id,
    product: order.productName,
    amount: order.payableAmount || order.amount,
  });

  const qrContent = order.qrisUrl
    ? `<img src="${escapeText(order.qrisUrl)}" alt="QRIS Pembayaran" />`
    : order.qrisString
    ? `<img src="https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(order.qrisString)}" alt="QRIS Pembayaran" />`
    : `<img src="https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(fallbackQrPayload)}" alt="QRIS Pembayaran" />`;

  let actionSectionHtml = '';
  if (isDone) {
    actionSectionHtml = `
      <div class="panel" style="background:rgba(16,185,129,0.12);border-color:rgba(16,185,129,0.4);">
        <h3 style="color:var(--success);margin-bottom:8px;">✅ Pembayaran Diterima (${escapeText(statusUpper)})</h3>
        <p style="font-size:0.9rem;margin-bottom:10px;">Terima kasih! Pesanan kamu telah terverifikasi secara otomatis.</p>
        ${
          order.deliveryResult
            ? `<div style="background:var(--bg-main);padding:12px;border-radius:12px;border:1px solid var(--border-neon);word-break:break-all;">
                <strong style="display:block;font-size:0.8rem;color:var(--neon-blue);margin-bottom:4px;">DATA / AKSES PRODUK:</strong>
                <span>${escapeText(order.deliveryResult)}</span>
              </div>`
            : `<p style="font-size:0.85rem;color:var(--text-muted);">Admin sedang menyiapkan pengiriman detail pesanan ke kontak kamu.</p>`
        }
      </div>
    `;
  } else if (isCancelled) {
    actionSectionHtml = `
      <div class="panel" style="background:rgba(239,68,68,0.12);border-color:rgba(239,68,68,0.4);">
        <h3 style="color:var(--danger);margin-bottom:8px;">Pesanan Dibatalkan</h3>
        <p style="font-size:0.88rem;color:var(--text-muted);margin-bottom:12px;">Invoice ini telah dibatalkan dan tidak akan diproses.</p>
        <a href="/" class="btn-outline">Kembali ke Beranda</a>
      </div>
    `;
  } else {
    actionSectionHtml = `
      <div style="text-align:center;margin:18px 0;">
        <p style="font-size:0.88rem;color:var(--text-muted);">Scan QRIS di bawah ini untuk menyelesaikan pembayaran otomatis:</p>
        <div class="qris-box">${qrContent}</div>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:10px;">
          <button id="btnCheckStatus" class="btn-neon" type="button">Cek Status Pembayaran</button>
          <button id="btnCancelOrder" class="btn-outline" style="border-color:var(--danger);color:var(--danger);" type="button">Batalkan Pesanan</button>
          <a href="/" class="btn-outline">Kembali ke Beranda</a>
        </div>
        <p id="statusFeedback" style="font-size:0.82rem;color:var(--text-muted);margin-top:10px;">Menunggu konfirmasi otomatis dari PayQris.id...</p>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
        <div>
          <span style="font-size:0.78rem;color:var(--text-muted);">KODE INVOICE</span>
          <h2 style="font-size:1.15rem;color:var(--neon-blue);">${escapeText(order.id)}</h2>
        </div>
        <span class="status-pill status-${escapeText(statusUpper)}">${escapeText(statusUpper)}</span>
      </div>

      <p style="margin-bottom:6px;"><strong>Produk:</strong> ${escapeText(order.productName)}</p>
      <p style="margin-bottom:6px;"><strong>Pembeli:</strong> ${escapeText(order.customerName)} (${escapeText(order.customerContact)})</p>
      <p style="margin-bottom:14px;"><strong>Nominal Pembayaran:</strong> <span style="color:var(--neon-blue);font-weight:800;">${formatRupiah(order.payableAmount || order.amount)}</span></p>

      ${actionSectionHtml}
    </div>
  `;

  document.getElementById('btnCheckStatus')?.addEventListener('click', () => verifyPayment(order.id));
  document.getElementById('btnCancelOrder')?.addEventListener('click', () => cancelOrder(order.id));
}

async function verifyPayment(id) {
  const feedback = document.getElementById('statusFeedback');
  if (feedback) feedback.textContent = 'Memeriksa status ke PayQris.id...';
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(id)}/verify`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (data.status === 'PAID' || data.status === 'COMPLETED' || data.status === 'CANCELLED') {
      clearInterval(pollTimer);
      await loadExistingOrder(id);
    } else if (feedback) {
      feedback.textContent = `Status saat ini: ${data.status || 'PENDING'}. Pemeriksaan otomatis tetap aktif.`;
    }
  } catch (_e) {
    if (feedback) feedback.textContent = 'Gagal memeriksa status, mencoba lagi...';
  }
}

async function loadExistingOrder(id) {
  const container = document.getElementById('checkoutContainer');
  if (!container) return;

  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(id)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.order) {
      container.innerHTML = `<div class="empty-state">${escapeText(data.error || 'Invoice tidak ditemukan.')}</div>`;
      return;
    }
    renderOrderInvoice(data.order);

    if (String(data.order.status || '').toUpperCase() === 'PENDING') {
      clearInterval(pollTimer);
      pollTimer = setInterval(() => verifyPayment(id), 8000);
    }
  } catch (err) {
    container.innerHTML = `<div class="empty-state">${escapeText(err.message || 'Gagal memuat invoice.')}</div>`;
  }
}

async function loadProductCheckout(_ctx, user, prodId) {
  const container = document.getElementById('checkoutContainer');
  if (!container) return;

  let product = null;
  try {
    const res = await fetch(`/api/products/${encodeURIComponent(prodId)}`);
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok && data.product) {
      product = data.product;
    }
  } catch (_e) {}

  if (!product) {
    container.innerHTML = `<div class="empty-state">Produk tidak ditemukan.</div>`;
    return;
  }

  container.innerHTML = `
    <div class="panel">
      <span class="product-cat" style="position:static;display:inline-block;margin-bottom:10px;">${escapeText(product.category || 'Digital')}</span>
      <h2 style="font-size:1.35rem;margin-bottom:8px;">${escapeText(product.name)}</h2>
      <p style="color:var(--text-muted);font-size:0.92rem;line-height:1.55;margin-bottom:14px;">${escapeText(product.description || '')}</p>
      <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 14px;border-radius:12px;background:var(--bg-navy);border:1px solid var(--border-neon);">
        <span>Harga Produk</span>
        <strong style="color:var(--neon-blue);font-size:1.2rem;">${formatRupiah(product.price)}</strong>
      </div>
    </div>

    <form id="orderForm" class="panel">
      <h3 style="margin-bottom:14px;">Data Pembelian</h3>
      <div class="form-group">
        <label for="customerName">Nama Pembeli *</label>
        <input id="customerName" class="input" type="text" required placeholder="Masukkan nama kamu" />
      </div>
      <div class="form-group">
        <label for="customerContact">Email / Nomor WhatsApp *</label>
        <input id="customerContact" class="input" type="text" required placeholder="Contoh: 0812xxxx atau email@domain.com" />
      </div>
      <div class="form-group">
        <label for="customerNote">Catatan / Data Akun Tujuan (Opsional)</label>
        <textarea id="customerNote" class="textarea" rows="3" placeholder="Isi username/ID tujuan jika diperlukan produk"></textarea>
      </div>
      <button id="btnSubmitOrder" class="btn-neon" type="submit" style="width:100%;">Lanjutkan Pembayaran QRIS</button>
      <p id="formError" style="color:var(--danger);font-size:0.85rem;margin-top:10px;"></p>
    </form>
  `;

  document.getElementById('orderForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnSubmitOrder');
    const errEl = document.getElementById('formError');
    errEl.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Membuat Invoice QRIS...';

    try {
      const res = await fetch('/api/orders/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: product.id,
          userId: user ? user.uid : 'guest',
          customerName: document.getElementById('customerName').value,
          customerContact: document.getElementById('customerContact').value,
          customerNote: document.getElementById('customerNote').value,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.order) {
        throw new Error(data.error || 'Gagal memproses pesanan.');
      }

      const nextUrl = `/checkout.html?orderId=${encodeURIComponent(data.order.id)}`;
      window.history.replaceState({}, '', nextUrl);
      renderOrderInvoice(data.order);
      if (String(data.order.status || '').toUpperCase() === 'PENDING') {
        clearInterval(pollTimer);
        pollTimer = setInterval(() => verifyPayment(data.order.id), 8000);
      }
    } catch (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = 'Lanjutkan Pembayaran QRIS';
    }
  });
}

async function init() {
  await syncCheckoutStoreSettings();
  let ctx = null;
  let user = null;
  try {
    ctx = await initFirebaseClient();
    user = await ensureUserSession();
  } catch (_e) {}

  if (orderId) {
    await loadExistingOrder(orderId);
  } else if (productId) {
    await loadProductCheckout(ctx, user, productId);
  } else {
    const container = document.getElementById('checkoutContainer');
    if (container) {
      container.innerHTML = `
        <div class="empty-state">
          <p style="margin-bottom:14px;">Belum ada produk atau invoice yang dipilih.</p>
          <a href="/#produk" class="btn-neon">Pilih Produk Sekarang</a>
        </div>
      `;
    }
  }
}

init();
