import { initFirebaseClient, ensureUserSession, formatRupiah } from './firebase-client.js';

let allProducts = [];
let activeCategory = 'Semua';

async function loadSettings(ctx) {
  try {
    const snap = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'settings', 'store'));
    if (snap.exists()) {
      const data = snap.data();
      if (data.storeName) {
        document.querySelectorAll('[data-store-name]').forEach((el) => {
          el.textContent = data.storeName;
        });
      }
      if (data.storeTagline) {
        const tagEl = document.getElementById('heroTagline');
        if (tagEl) tagEl.textContent = data.storeTagline;
      }
      if (data.logoUrl) {
        const logoBox = document.getElementById('storeLogoBox');
        if (logoBox) logoBox.innerHTML = `<img src="${data.logoUrl}" alt="Logo" />`;
      }
    }
  } catch (_e) {}
}

async function trackAndLoadStats() {
  try {
    if (!sessionStorage.getItem('lzx_visited')) {
      await fetch('/api/visitors/hit', { method: 'POST' });
      sessionStorage.setItem('lzx_visited', '1');
    }
    const res = await fetch('/api/stats');
    const data = await res.json();
    if (data.ok) {
      document.getElementById('statVisitors').textContent = Number(data.visitors || 0).toLocaleString('id-ID');
      document.getElementById('statCompleted').textContent = Number(data.completed || 0).toLocaleString('id-ID');
      document.getElementById('statPending').textContent = Number(data.pending || 0).toLocaleString('id-ID');
    }
  } catch (_e) {}
}

function renderCategories() {
  const bar = document.getElementById('categoryBar');
  if (!bar) return;
  const cats = ['Semua', ...new Set(allProducts.map((p) => p.category || 'Digital'))];
  bar.innerHTML = cats
    .map(
      (cat) =>
        `<button class="chip ${cat === activeCategory ? 'active' : ''}" data-cat="${cat}">${cat}</button>`
    )
    .join('');

  bar.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeCategory = btn.dataset.cat;
      renderCategories();
      renderProducts();
    });
  });
}

function renderProducts() {
  const grid = document.getElementById('productsGrid');
  if (!grid) return;

  const filtered =
    activeCategory === 'Semua'
      ? allProducts
      : allProducts.filter((p) => (p.category || 'Digital') === activeCategory);

  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Belum ada produk tersedia pada kategori ini.</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((p) => {
      const stock = Number(p.stock || 0);
      const outOfStock = stock <= 0;
      const thumbHtml = p.imageUrl
        ? `<img src="${p.imageUrl}" alt="${p.name}" />`
        : `<span style="font-size:2rem;color:var(--neon-blue)">⚡</span>`;

      return `
        <article class="product-card">
          <div class="product-thumb">
            <span class="product-cat">${p.category || 'Digital'}</span>
            ${thumbHtml}
          </div>
          <div class="product-body">
            <h3 class="product-title">${p.name}</h3>
            <p class="product-desc">${p.description || 'Produk digital otomatis siap pakai.'}</p>
            <div class="product-meta">
              <span class="product-price">${formatRupiah(p.price)}</span>
              <span class="product-stock">Stok: ${stock}</span>
            </div>
            <a class="btn-neon" style="width:100%;${outOfStock ? 'opacity:0.5;pointer-events:none;' : ''}" href="/checkout.html?productId=${encodeURIComponent(p.id)}">
              ${outOfStock ? 'Stok Habis' : 'Beli Sekarang'}
            </a>
          </div>
        </article>
      `;
    })
    .join('');
}

async function init() {
  const ctx = await initFirebaseClient();
  await ensureUserSession();
  await Promise.all([loadSettings(ctx), trackAndLoadStats()]);

  const q = ctx.fs.query(ctx.fs.collection(ctx.db, 'products'), ctx.fs.orderBy('createdAt', 'desc'));
  ctx.fs.onSnapshot(q, (snapshot) => {
    allProducts = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      if (data.active !== false) {
        allProducts.push({ id: docSnap.id, ...data });
      }
    });
    renderCategories();
    renderProducts();
  });
}

init();
