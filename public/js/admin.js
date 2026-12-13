import { initFirebaseClient, formatRupiah } from './firebase-client.js';

const SESSION_KEY = 'lentzx_admin_token';

let ctx = null;
let idToken = sessionStorage.getItem(SESSION_KEY) || '';
let listenersBound = false;

function setLoginError(msg) {
  const errEl = document.getElementById('loginErr');
  if (errEl) errEl.textContent = msg || '';
}

function showLogin(errMsg = '') {
  const loginPanel = document.getElementById('loginPanel');
  const dashPanel = document.getElementById('dashboardPanel');
  if (loginPanel) loginPanel.style.display = 'block';
  if (dashPanel) dashPanel.style.display = 'none';
  setLoginError(errMsg);
}

function showDashboard() {
  const loginPanel = document.getElementById('loginPanel');
  const dashPanel = document.getElementById('dashboardPanel');
  if (loginPanel) loginPanel.style.display = 'none';
  if (dashPanel) dashPanel.style.display = 'block';
  setLoginError('');
}

async function fetchAdminSummary() {
  if (!idToken) return { ok: false, error: 'Sesi admin belum ada.' };
  try {
    const res = await fetch('/api/admin/summary', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Akses ditolak (${res.status})` };
    }

    const s = data.summary || {};
    document.getElementById('admVisitors').textContent = Number(s.totalVisitors || 0).toLocaleString('id-ID');
    document.getElementById('admProducts').textContent = Number(s.totalProducts || 0).toLocaleString('id-ID');
    document.getElementById('admTx').textContent = Number(s.totalTransactions || 0).toLocaleString('id-ID');
    document.getElementById('admPending').textContent = Number(s.pendingOrders || 0).toLocaleString('id-ID');
    document.getElementById('admCompleted').textContent = Number(s.completedOrders || 0).toLocaleString('id-ID');
    document.getElementById('admRevenue').textContent = formatRupiah(s.totalRevenue || 0);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || 'Gagal menghubungi server admin.' };
  }
}

function bindProductsListener() {
  if (!ctx?.db || !ctx?.fs) return;
  try {
    const q = ctx.fs.query(ctx.fs.collection(ctx.db, 'products'), ctx.fs.orderBy('createdAt', 'desc'));
    ctx.fs.onSnapshot(
      q,
      (snap) => {
        const tbody = document.getElementById('adminProductsBody');
        if (!tbody) return;
        const rows = [];
        snap.forEach((docSnap) => {
          const p = docSnap.data();
          rows.push(`
            <tr>
              <td><strong>${p.name}</strong><br><small style="color:var(--text-muted)">${docSnap.id}</small></td>
              <td>${p.category || '-'}</td>
              <td>${formatRupiah(p.price)}</td>
              <td>${p.stock ?? 0}</td>
              <td>${p.active === false ? 'Nonaktif' : 'Aktif'}</td>
              <td style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn-outline" style="padding:5px 10px;font-size:0.76rem;" data-toggle="${docSnap.id}" data-active="${p.active !== false}">
                  ${p.active === false ? 'Aktifkan' : 'Nonaktifkan'}
                </button>
                <button class="btn-outline" style="padding:5px 10px;font-size:0.76rem;border-color:var(--danger);color:var(--danger);" data-del="${docSnap.id}">
                  Hapus
                </button>
              </td>
            </tr>
          `);
        });
        tbody.innerHTML = rows.join('') || '<tr><td colspan="6">Belum ada produk.</td></tr>';

        tbody.querySelectorAll('[data-toggle]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            try {
              const isActive = btn.dataset.active === 'true';
              await ctx.fs.updateDoc(ctx.fs.doc(ctx.db, 'products', btn.dataset.toggle), {
                active: !isActive,
                updatedAt: ctx.fs.serverTimestamp(),
              });
            } catch (err) {
              alert('Gagal mengubah status produk: ' + err.message);
            }
          });
        });

        tbody.querySelectorAll('[data-del]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            if (!confirm('Hapus produk ini permanen?')) return;
            try {
              await ctx.fs.deleteDoc(ctx.fs.doc(ctx.db, 'products', btn.dataset.del));
              fetchAdminSummary();
            } catch (err) {
              alert('Gagal menghapus produk: ' + err.message);
            }
          });
        });
      },
      (err) => {
        console.warn('[Products Snapshot Warning]', err.message || err);
      }
    );
  } catch (err) {
    console.warn('[Bind Products Warning]', err.message || err);
  }
}

function bindOrdersListener() {
  if (!ctx?.db || !ctx?.fs) return;
  try {
    const q = ctx.fs.query(ctx.fs.collection(ctx.db, 'orders'), ctx.fs.orderBy('createdAt', 'desc'));
    ctx.fs.onSnapshot(
      q,
      (snap) => {
        const tbody = document.getElementById('adminOrdersBody');
        if (!tbody) return;
        const rows = [];
        snap.forEach((docSnap) => {
          const o = docSnap.data();
          rows.push(`
            <tr>
              <td><code>${docSnap.id}</code><br><small style="color:var(--text-muted)">${o.customerName || '-'} (${o.customerContact || '-'})</small></td>
              <td>${o.productName || '-'}</td>
              <td>${formatRupiah(o.amount || 0)}</td>
              <td><span class="status-pill status-${o.status}">${o.status || '-'}</span></td>
              <td>
                <button class="btn-outline" style="padding:5px 10px;font-size:0.76rem;" data-complete="${docSnap.id}">
                  Tandai Selesai
                </button>
              </td>
            </tr>
          `);
        });
        tbody.innerHTML = rows.join('') || '<tr><td colspan="5">Belum ada transaksi.</td></tr>';

        tbody.querySelectorAll('[data-complete]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const delivery = prompt('Masukkan data/link produk untuk pembeli (opsional):') || '';
            try {
              const res = await fetch(`/api/admin/orders/${encodeURIComponent(btn.dataset.complete)}/status`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${idToken}`,
                },
                body: JSON.stringify({ status: 'COMPLETED', deliveryResult: delivery }),
              });
              const data = await res.json();
              if (!res.ok || !data.ok) {
                alert(data.error || 'Gagal memperbarui status order.');
                return;
              }
              fetchAdminSummary();
            } catch (err) {
              alert('Error jaringan saat update order: ' + err.message);
            }
          });
        });
      },
      (err) => {
        console.warn('[Orders Snapshot Warning]', err.message || err);
      }
    );
  } catch (err) {
    console.warn('[Bind Orders Warning]', err.message || err);
  }
}

async function loadStoreSettings() {
  if (!ctx?.db || !ctx?.fs) return;
  try {
    const snap = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'settings', 'store'));
    if (!snap.exists()) return;
    const d = snap.data();
    document.getElementById('setStoreName').value = d.storeName || '';
    document.getElementById('setLogoUrl').value = d.logoUrl || '';
    document.getElementById('setTagline').value = d.storeTagline || '';
    document.getElementById('setAdminContact').value = d.adminContact || '';
  } catch (err) {
    console.warn('[Load Settings Warning]', err.message || err);
  }
}

async function enterDashboard() {
  const check = await fetchAdminSummary();
  if (!check.ok) {
    idToken = '';
    sessionStorage.removeItem(SESSION_KEY);
    showLogin(check.error);
    return false;
  }

  showDashboard();
  loadStoreSettings();
  if (!listenersBound) {
    listenersBound = true;
    bindProductsListener();
    bindOrdersListener();
  }
  return true;
}

async function init() {
  const loginForm = document.getElementById('adminLoginForm');
  const submitBtn = loginForm?.querySelector('button[type="submit"]');

  try {
    ctx = await initFirebaseClient();
  } catch (err) {
    console.warn('[Init Firebase Client Warning]', err.message || err);
  }

  if (idToken) {
    await enterDashboard();
  } else {
    showLogin('');
  }

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    setLoginError('');
    const email = document.getElementById('admEmail').value.trim();
    const password = document.getElementById('admPassword').value;

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Memeriksa akun...';
    }

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.token) {
        showLogin(data.error || 'Login admin gagal.');
        return;
      }

      idToken = data.token;
      sessionStorage.setItem(SESSION_KEY, idToken);
      await enterDashboard();
    } catch (err) {
      showLogin('Gagal menghubungi server: ' + (err.message || err));
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Masuk Dashboard';
      }
    }
  });

  document.getElementById('btnLogout')?.addEventListener('click', async () => {
    idToken = '';
    sessionStorage.removeItem(SESSION_KEY);
    if (ctx?.auth && ctx?.authFns?.signOut) {
      try {
        await ctx.authFns.signOut(ctx.auth);
      } catch (_e) {}
    }
    showLogin('');
  });

  document.getElementById('addProductForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const addBtn = e.target.querySelector('button[type="submit"]');
    if (addBtn) {
      addBtn.disabled = true;
      addBtn.textContent = 'Menyimpan...';
    }

    try {
      let imageUrl = document.getElementById('prodImageUrl').value.trim();
      const fileInput = document.getElementById('prodImageFile');

      if (fileInput?.files && fileInput.files[0]) {
        const fd = new FormData();
        fd.append('file', fileInput.files[0]);
        const upRes = await fetch('/api/admin/upload', {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
          body: fd,
        });
        const upData = await upRes.json();
        if (!upRes.ok || !upData.ok) {
          throw new Error(upData.error || 'Gagal upload gambar');
        }
        imageUrl = upData.url;
      }

      if (!ctx?.db || !ctx?.fs) {
        throw new Error('Koneksi Firestore client belum tersedia.');
      }

      await ctx.fs.addDoc(ctx.fs.collection(ctx.db, 'products'), {
        name: document.getElementById('prodName').value.trim(),
        price: Number(document.getElementById('prodPrice').value),
        category: document.getElementById('prodCategory').value.trim() || 'Digital',
        stock: Number(document.getElementById('prodStock').value || 0),
        description: document.getElementById('prodDesc').value.trim(),
        deliveryContent: document.getElementById('prodDelivery').value.trim(),
        imageUrl,
        active: true,
        createdAt: ctx.fs.serverTimestamp(),
        updatedAt: ctx.fs.serverTimestamp(),
      });

      e.target.reset();
      fetchAdminSummary();
      alert('Produk berhasil ditambahkan.');
    } catch (err) {
      alert('Gagal menyimpan produk: ' + (err.message || err));
    } finally {
      if (addBtn) {
        addBtn.disabled = false;
        addBtn.textContent = 'Simpan Produk';
      }
    }
  });

  document.getElementById('settingsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      if (!ctx?.db || !ctx?.fs) {
        throw new Error('Koneksi Firestore client belum tersedia.');
      }
      await ctx.fs.setDoc(
        ctx.fs.doc(ctx.db, 'settings', 'store'),
        {
          storeName: document.getElementById('setStoreName').value.trim(),
          logoUrl: document.getElementById('setLogoUrl').value.trim(),
          storeTagline: document.getElementById('setTagline').value.trim(),
          adminContact: document.getElementById('setAdminContact').value.trim(),
          updatedAt: ctx.fs.serverTimestamp(),
        },
        { merge: true }
      );
      alert('Pengaturan toko berhasil disimpan.');
    } catch (err) {
      alert('Gagal menyimpan pengaturan: ' + (err.message || err));
    }
  });
}

init();
