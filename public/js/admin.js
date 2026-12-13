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

function authHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${idToken}`,
    ...extra,
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function fileToBase64Payload(file) {
  if (!file) {
    throw new Error('File tidak ditemukan');
  }

  if (typeof file.arrayBuffer === 'function') {
    try {
      const buf = await file.arrayBuffer();
      return {
        fileName: file.name || 'upload.bin',
        mimeType: file.type || 'application/octet-stream',
        base64: arrayBufferToBase64(buf),
      };
    } catch (_err) {
      // Lanjut coba FileReader sebagai fallback
    }
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      if (!result) {
        reject(new Error('Isi file kosong atau tidak dapat diakses oleh browser'));
        return;
      }
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve({
        fileName: file.name || 'upload.bin',
        mimeType: file.type || 'application/octet-stream',
        base64,
      });
    };
    reader.onerror = () => {
      reject(
        new Error(
          `Browser gagal membaca "${file.name || 'file'}". Coba pilih file dari penyimpanan internal/Download atau gunakan link URL.`
        )
      );
    };
    reader.readAsDataURL(file);
  });
}

async function uploadFileToServer(file, { folder, kind }) {
  const filePayload = await fileToBase64Payload(file);
  const res = await fetch('/api/admin/upload', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      ...filePayload,
      folder,
      kind,
    }),
  });
  const rawText = await res.text();
  let data = {};
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(`Respon upload tidak valid (${res.status})`);
  }
  if (!res.ok || !data.ok || !data.url) {
    throw new Error(data.error || 'Gagal mengupload file');
  }
  return data.url;
}

async function fetchAdminSummary() {
  if (!idToken) return { ok: false, error: 'Sesi admin belum ada.' };
  try {
    const res = await fetch('/api/admin/summary', {
      headers: authHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Akses ditolak (${res.status})` };
    }

    const s = data.summary || {};
    const elVisitors = document.getElementById('admVisitors');
    const elProducts = document.getElementById('admProducts');
    const elTx = document.getElementById('admTx');
    const elPending = document.getElementById('admPending');
    const elCompleted = document.getElementById('admCompleted');
    const elRevenue = document.getElementById('admRevenue');

    if (elVisitors) elVisitors.textContent = Number(s.totalVisitors || 0).toLocaleString('id-ID');
    if (elProducts) elProducts.textContent = Number(s.totalProducts || 0).toLocaleString('id-ID');
    if (elTx) elTx.textContent = Number(s.totalTransactions || 0).toLocaleString('id-ID');
    if (elPending) elPending.textContent = Number(s.pendingOrders || 0).toLocaleString('id-ID');
    if (elCompleted) elCompleted.textContent = Number(s.completedOrders || 0).toLocaleString('id-ID');
    if (elRevenue) elRevenue.textContent = formatRupiah(s.totalRevenue || 0);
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
                headers: authHeaders({ 'Content-Type': 'application/json' }),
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
  if (!idToken) return;
  try {
    const res = await fetch('/api/admin/settings', {
      headers: authHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return;

    const d = data.settings || {};
    const setStoreName = document.getElementById('setStoreName');
    const setLogoUrl = document.getElementById('setLogoUrl');
    const setTagline = document.getElementById('setTagline');
    const setAdminContact = document.getElementById('setAdminContact');

    if (setStoreName) setStoreName.value = d.storeName || '';
    if (setLogoUrl) setLogoUrl.value = d.logoUrl || '';
    if (setTagline) setTagline.value = d.storeTagline || '';
    if (setAdminContact) setAdminContact.value = d.adminContact || '';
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
      let imageUrl = document.getElementById('prodImageUrl')?.value.trim() || '';
      const imageFileInput = document.getElementById('prodImageFile');

      if (imageFileInput?.files && imageFileInput.files[0]) {
        const imgFile = imageFileInput.files[0];
        if (imgFile.size > 4 * 1024 * 1024) {
          throw new Error('Ukuran gambar thumbnail maksimal 4MB');
        }
        imageUrl = await uploadFileToServer(imgFile, {
          folder: 'products',
          kind: 'thumbnail',
        });
      }

      const deliveryInput = document.getElementById('prodDelivery');
      let deliveryContent = deliveryInput?.value.trim() || '';
      const deliveryFileInput = document.getElementById('prodDeliveryFile');

      if (deliveryFileInput?.files && deliveryFileInput.files[0]) {
        const delFile = deliveryFileInput.files[0];
        if (delFile.size > 4 * 1024 * 1024) {
          throw new Error('Ukuran file konten otomatis maksimal 4MB');
        }
        const uploadedUrl = await uploadFileToServer(delFile, {
          folder: 'deliveries',
          kind: 'delivery',
        });
        deliveryContent = uploadedUrl;
        if (deliveryInput) {
          deliveryInput.value = uploadedUrl;
        }
      }

      const payload = {
        name: document.getElementById('prodName').value.trim(),
        price: Number(document.getElementById('prodPrice').value),
        category: document.getElementById('prodCategory').value.trim() || 'Digital',
        stock: Number(document.getElementById('prodStock').value || 0),
        description: document.getElementById('prodDesc').value.trim(),
        deliveryContent,
        imageUrl,
      };

      const saveRes = await fetch('/api/admin/products', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const saveText = await saveRes.text();
      let saveData = {};
      try {
        saveData = JSON.parse(saveText);
      } catch {
        throw new Error(`Respon simpan produk tidak valid (${saveRes.status})`);
      }
      if (!saveRes.ok || !saveData.ok) {
        throw new Error(saveData.error || 'Gagal menyimpan produk');
      }

      e.target.reset();
      await fetchAdminSummary();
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
    const saveBtn = e.target.querySelector('button[type="submit"]');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Menyimpan...';
    }

    try {
      const payload = {
        storeName: document.getElementById('setStoreName').value.trim(),
        logoUrl: document.getElementById('setLogoUrl').value.trim(),
        storeTagline: document.getElementById('setTagline').value.trim(),
        adminContact: document.getElementById('setAdminContact').value.trim(),
      };

      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Gagal menyimpan pengaturan');
      }

      alert('Pengaturan toko berhasil disimpan.');
    } catch (err) {
      alert('Gagal menyimpan pengaturan: ' + (err.message || err));
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Simpan Pengaturan';
      }
    }
  });
}

init();
