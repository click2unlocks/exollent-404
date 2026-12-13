import { initFirebaseClient, ensureUserSession, formatRupiah } from './firebase-client.js';

const params = new URLSearchParams(window.location.search);
const productId = (params.get('productId') || '').trim();
const orderId = (params.get('orderId') || '').trim();

let pollTimer = null;
let countdownTimer = null;

function escapeText(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stopTimers() {
  clearInterval(pollTimer);
  clearInterval(countdownTimer);
  pollTimer = null;
  countdownTimer = null;
}

function formatRemainingTime(expiresAt) {
  const targetMs = expiresAt ? Date.parse(expiresAt) : 0;
  if (!targetMs) return '15:00';
  const diffMs = Math.max(0, targetMs - Date.now());
  const totalSec = Math.floor(diffMs / 1000);
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function formatDeadlineLabel(expiresAt) {
  const ms = expiresAt ? Date.parse(expiresAt) : 0;
  if (!ms) return '-';
  const d = new Date(ms);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const day = d.getDate();
  const mon = months[d.getMonth()] || '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${mon}, ${hh}.${mm}`;
}

function startActiveTimers(order) {
  stopTimers();
  const statusUpper = String(order.status || 'PENDING').toUpperCase();
  if (statusUpper !== 'PENDING') return;

  const targetMs = order.expiresAt ? Date.parse(order.expiresAt) : 0;

  countdownTimer = setInterval(() => {
    const el = document.getElementById('qrCountdown');
    if (el) {
      el.textContent = formatRemainingTime(order.expiresAt);
    }
    if (targetMs && Date.now() >= targetMs) {
      stopTimers();
      verifyPayment(order.id);
    }
  }, 1000);

  pollTimer = setInterval(() => {
    verifyPayment(order.id);
  }, 8000);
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
    stopTimers();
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
  const isExpired = statusUpper === 'EXPIRED';

  if (isDone || isCancelled || isExpired) {
    stopTimers();
  }

  const baseAmount = Number(order.amount || 0);
  const uniqueCode = Number(order.uniqueCode || 0);
  const payable = Number(order.payableAmount || baseAmount + uniqueCode || baseAmount);
  const invoiceCode = order.gatewayInvoiceId || order.id;
  const refCode = order.gatewayRef || order.id;

  const qrContent = order.qrisUrl
    ? `<img src="${escapeText(order.qrisUrl)}" alt="QRIS Pembayaran" style="max-width:228px;width:100%;border-radius:10px;display:block;" />`
    : order.qrisString
    ? `<img src="https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(order.qrisString)}" alt="QRIS Pembayaran" style="max-width:228px;width:100%;border-radius:10px;display:block;" />`
    : `<div style="padding:16px;border-radius:10px;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.4);color:var(--danger);font-size:0.86rem;max-width:240px;">
        QRIS dari PayQRIS belum tersedia${order.gatewayError ? `: ${escapeText(order.gatewayError)}` : '. Pastikan PAYQRIS_API_KEY sudah terpasang di Vercel.'}
      </div>`;

  let statusBannerHtml = '';
  if (isDone) {
    statusBannerHtml = `
      <div style="text-align:center;padding:14px;border-radius:12px;background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.45);margin-bottom:16px;">
        <div style="font-size:0.82rem;font-weight:700;color:#34d399;margin-bottom:4px;">✅ Pembayaran Diterima (${escapeText(statusUpper)})</div>
        <div style="font-size:1.45rem;font-weight:900;color:#f8fafc;">${formatRupiah(payable)}</div>
      </div>
      ${
        order.deliveryResult
          ? `<div style="background:var(--bg-main);padding:12px;border-radius:12px;border:1px solid var(--border-neon);word-break:break-all;margin-bottom:14px;">
              <strong style="display:block;font-size:0.78rem;color:var(--neon-blue);margin-bottom:4px;">DATA / AKSES PRODUK:</strong>
              <span>${escapeText(order.deliveryResult)}</span>
            </div>`
          : `<p style="font-size:0.85rem;color:var(--text-muted);text-align:center;margin-bottom:14px;">Pesanan terverifikasi. Detail produk akan dikirim ke kontak kamu.</p>`
      }
      <div style="text-align:center;">
        <a href="/" class="btn-outline">Kembali ke Beranda</a>
      </div>
    `;
  } else if (isCancelled) {
    statusBannerHtml = `
      <div style="text-align:center;padding:16px;border-radius:12px;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.45);margin-bottom:14px;">
        <h3 style="color:var(--danger);margin-bottom:6px;">Pesanan Dibatalkan</h3>
        <p style="font-size:0.86rem;color:var(--text-muted);margin-bottom:12px;">Invoice ini telah dibatalkan dan tidak akan diproses.</p>
        <a href="/" class="btn-outline">Kembali ke Beranda</a>
      </div>
    `;
  } else if (isExpired) {
    statusBannerHtml = `
      <div style="text-align:center;padding:16px;border-radius:12px;background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.45);margin-bottom:14px;">
        <h3 style="color:#fbbf24;margin-bottom:6px;">Invoice QRIS Kedaluwarsa</h3>
        <p style="font-size:0.86rem;color:var(--text-muted);margin-bottom:12px;">Batas waktu pembayaran telah habis. Silakan buat pesanan baru.</p>
        <a href="/" class="btn-outline">Kembali ke Beranda</a>
      </div>
    `;
  } else {
    statusBannerHtml = `
      <div style="text-align:center;padding:14px;border-radius:12px;background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.32);margin-bottom:16px;">
        <div style="font-size:0.8rem;font-weight:700;color:#7dd3fc;margin-bottom:4px;">🕒 Menunggu pembayaran</div>
        <div style="font-size:1.55rem;font-weight:900;color:#f8fafc;letter-spacing:0.01em;">${formatRupiah(payable)}</div>
        <div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">
          ${formatRupiah(baseAmount)}${uniqueCode > 0 ? ` + kode unik ${uniqueCode}` : ''}
        </div>
      </div>

      <div style="display:flex;justify-content:center;margin:14px 0 16px;">
        <div style="padding:10px;border-radius:14px;background:#ffffff;border:2px solid #38bdf8;box-shadow:0 8px 24px rgba(2,132,199,0.22);">
          ${qrContent}
        </div>
      </div>

      <div style="background:rgba(15,23,42,0.72);border:1px solid rgba(148,163,184,0.18);border-radius:12px;padding:10px 14px;margin-bottom:14px;font-size:0.83rem;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid rgba(148,163,184,0.12);">
          <span style="color:var(--text-muted);">ID Invoice</span>
          <span style="display:inline-flex;align-items:center;gap:8px;font-weight:700;color:#e2e8f0;text-align:right;word-break:break-all;">
            <span id="invoiceCodeText">${escapeText(invoiceCode)}</span>
            <button id="btnCopyInvoice" type="button" style="background:rgba(56,189,248,0.15);color:#7dd3fc;border:1px solid rgba(56,189,248,0.35);border-radius:6px;padding:2px 8px;font-size:0.72rem;font-weight:700;cursor:pointer;">Salin</button>
          </span>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid rgba(148,163,184,0.12);">
          <span style="color:var(--text-muted);">Referensi</span>
          <span style="font-weight:700;color:#e2e8f0;text-align:right;word-break:break-all;">${escapeText(refCode)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:6px 0;">
          <span style="color:var(--text-muted);">Batas waktu</span>
          <span style="font-weight:700;color:#38bdf8;text-align:right;">
            ${escapeText(formatDeadlineLabel(order.expiresAt))} (<span id="qrCountdown">${formatRemainingTime(order.expiresAt)}</span>)
          </span>
        </div>
      </div>

      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:8px;">
        <button id="btnCheckStatus" class="btn-neon" type="button">Cek Status Pembayaran</button>
        <button id="btnCancelOrder" class="btn-outline" style="border-color:var(--danger);color:var(--danger);" type="button">Batalkan Pesanan</button>
        <a href="/" class="btn-outline">Kembali ke Beranda</a>
      </div>
      <p id="statusFeedback" style="font-size:0.8rem;color:var(--text-muted);text-align:center;margin-top:10px;">Menunggu konfirmasi otomatis dari PayQris.id...</p>
    `;
  }

  container.innerHTML = `
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
        <div>
          <span style="font-size:0.74rem;font-weight:700;letter-spacing:0.06em;color:var(--neon-blue);">INVOICE QRIS</span>
          <h2 style="font-size:1.05rem;color:#f8fafc;">${escapeText(order.productName)}</h2>
        </div>
        <span class="status-pill status-${escapeText(statusUpper)}">${escapeText(statusUpper)}</span>
      </div>

      <p style="font-size:0.84rem;color:var(--text-muted);margin-bottom:14px;">
        <strong>Pembeli:</strong> ${escapeText(order.customerName)} (${escapeText(order.customerContact)})
      </p>

      ${statusBannerHtml}
    </div>
  `;

  document.getElementById('btnCheckStatus')?.addEventListener('click', () => verifyPayment(order.id));
  document.getElementById('btnCancelOrder')?.addEventListener('click', () => cancelOrder(order.id));
  document.getElementById('btnCopyInvoice')?.addEventListener('click', async () => {
    const btn = document.getElementById('btnCopyInvoice');
    try {
      await navigator.clipboard.writeText(String(invoiceCode));
      if (btn) {
        btn.textContent = 'Tersalin';
        setTimeout(() => {
          if (btn) btn.textContent = 'Salin';
        }, 1500);
      }
    } catch (_e) {}
  });
}

async function verifyPayment(id) {
  const feedback = document.getElementById('statusFeedback');
  if (feedback) feedback.textContent = 'Memeriksa status ke PayQris.id...';
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(id)}/verify`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (['PAID', 'COMPLETED', 'CANCELLED', 'EXPIRED'].includes(String(data.status || '').toUpperCase())) {
      stopTimers();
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
    startActiveTimers(data.order);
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
      startActiveTimers(data.order);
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
