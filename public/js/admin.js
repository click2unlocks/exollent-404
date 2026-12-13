import { initFirebaseClient, formatRupiah } from './firebase-client.js';

let ctx = null;
let idToken = '';

async function fetchAdminSummary() {
  const res = await fetch('/api/admin/summary', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = await res.json();
  if (!data.ok) return;

  const s = data.summary;
  document.getElementById('admVisitors').textContent = s.totalVisitors.toLocaleString('id-ID');
  document.getElementById('admProducts').textContent = s.totalProducts.toLocaleString('id-ID');
  document.getElementById('admTx').textContent = s.totalTransactions.toLocaleString('id-ID');
  document.getElementById('admPending').textContent = s.pendingOrders.toLocaleString('id-ID');
  document.getElementById('admCompleted').textContent = s.completedOrders.toLocaleString('id-ID');
  document.getElementById('admRevenue').textContent = formatRupiah(s.totalRevenue);
}

function bindProductsListener() {
  const q = ctx.fs.query(ctx.fs.collection(ctx.db, 'products'), ctx.fs.orderBy('createdAt', 'desc'));
  ctx.fs.onSnapshot(q, (snap) => {
    const tbody = document.getElementById('adminProductsBody');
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
        const isActive = btn.dataset.active === 'true';
        await ctx.fs.updateDoc(ctx.fs.doc(ctx.db, 'products', btn.dataset.toggle), {
          active: !isActive,
          updatedAt: ctx.fs.serverTimestamp(),
        });
      });
    });

    tbody.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Hapus produk ini permanen?')) return;
        await ctx.fs.deleteDoc(ctx.fs.doc(ctx.db, 'products', btn.dataset.del));
        fetchAdminSummary();
      });
    });
  });
}

function bindOrdersListener() {
  const q = ctx.fs.query(ctx.fs.collection(ctx.db, 'orders'), ctx.fs.orderBy('createdAt', 'desc'));
  ctx.fs.onSnapshot(q, (snap) => {
    const tbody = document.getElementById('adminOrdersBody');
    const rows = [];
    snap.forEach((docSnap) => {
      const o = docSnap.data();
      rows.push(`
        <tr>
          <td><code>${docSnap.id}</code><br><small style="color:var(--text-muted)">${o.customerName} (${o.customerContact})</small></td>
          <td>${o.productName}</td>
          <td>${formatRupiah(o.amount)}</td>
          <td><span class="status-pill status-${o.status}">${o.status}</span></td>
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
        await fetch(`/api/admin/orders/${encodeURIComponent(btn.dataset.complete)}/status`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ status: 'COMPLETED', deliveryResult: delivery }),
        });
        fetchAdminSummary();
      });
    });
  });
}

async function loadStoreSettings() {
  const snap = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'settings', 'store'));
  if (!snap.exists()) return;
  const d = snap.data();
  document.getElementById('setStoreName').value = d.storeName || '';
  document.getElementById('setLogoUrl').value = d.logoUrl || '';
  document.getElementById('setTagline').value = d.storeTagline || '';
  document.getElementById('setAdminContact').value = d.adminContact || '';
}

async function init() {
  ctx = await initFirebaseClient();

  const loginPanel = document.getElementById('loginPanel');
  const dashPanel = document.getElementById('dashboardPanel');

  ctx.authFns.onAuthStateChanged(ctx.auth, async (user) => {
    if (!user || user.isAnonymous) {
      loginPanel.style.display = 'block';
      dashPanel.style.display = 'none';
      return;
    }

    const userSnap = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'users', user.uid));
    if (!userSnap.exists() || userSnap.data().role !== 'admin') {
      document.getElementById('loginErr').textContent = 'Akun ini tidak memiliki hak akses admin.';
      await ctx.authFns.signOut(ctx.auth);
      return;
    }

    idToken = await user.getIdToken();
    loginPanel.style.display = 'none';
    dashPanel.style.display = 'block';

    await Promise.all([fetchAdminSummary(), loadStoreSettings()]);
    bindProductsListener();
    bindOrdersListener();
  });

  document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('loginErr');
    errEl.textContent = '';
    try {
      await ctx.authFns.signInWithEmailAndPassword(
        ctx.auth,
        document.getElementById('admEmail').value,
        document.getElementById('admPassword').value
      );
    } catch (err) {
      errEl.textContent = 'Login gagal: ' + err.message;
    }
  });

  document.getElementById('btnLogout').addEventListener('click', () => {
    ctx.authFns.signOut(ctx.auth);
  });

  document.getElementById('addProductForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    let imageUrl = document.getElementById('prodImageUrl').value.trim();
    const fileInput = document.getElementById('prodImageFile');

    if (fileInput.files && fileInput.files[0]) {
      const fd = new FormData();
      fd.append('file', fileInput.files[0]);
      const upRes = await fetch('/api/admin/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
        body: fd,
      });
      const upData = await upRes.json();
      if (upData.ok) imageUrl = upData.url;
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
  });

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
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
  });
}

init();
