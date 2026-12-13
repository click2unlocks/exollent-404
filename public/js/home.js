import { formatRupiah } from './firebase-client.js';

let allProducts = [];
let activeCategory = 'Semua';

function escapeText(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadSettings() {
  try {
    const res = await fetch('/api/store-settings');
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.settings) return;

    const s = data.settings;
    if (s.storeName) {
      document.title = s.storeName;
      document.querySelectorAll('[data-store-name]').forEach((el) => {
        el.textContent = s.storeName;
      });
    }
    if (s.storeTagline) {
      const tagEl = document.getElementById('heroTagline');
      if (tagEl) tagEl.textContent = s.storeTagline;
      document.querySelectorAll('[data-store-tagline]').forEach((el) => {
        el.textContent = s.storeTagline;
      });
    }
    if (s.logoUrl) {
      const logoBox = document.getElementById('storeLogoBox');
      if (logoBox) {
        logoBox.innerHTML = `<img src="${escapeText(s.logoUrl)}" alt="Logo" />`;
      }
    }
    if (s.adminContact) {
      document.querySelectorAll('[data-admin-contact]').forEach((el) => {
        if (el.tagName === 'A') {
          el.href = s.adminContact.startsWith('http')
            ? s.adminContact
            : `https://t.me/${s.adminContact.replace(/^@/, '')}`;
        } else {
          el.textContent = s.adminContact;
        }
      });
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
      const elVisitors = document.getElementById('statVisitors');
      const elCompleted = document.getElementById('statCompleted');
      const elPending = document.getElementById('statPending');
      if (elVisitors) elVisitors.textContent = Number(data.visitors || 0).toLocaleString('id-ID');
      if (elCompleted) elCompleted.textContent = Number(data.completed || 0).toLocaleString('id-ID');
      if (elPending) elPending.textContent = Number(data.pending || 0).toLocaleString('id-ID');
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
        `<button class="chip ${cat === activeCategory ? 'active' : ''}" data-cat="${escapeText(cat)}">${escapeText(cat)}</button>`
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
        ? `<img src="${escapeText(p.imageUrl)}" alt="${escapeText(p.name)}" />`
        : `<span style="font-size:2rem;color:var(--neon-blue)">⚡</span>`;

      return `
        <article class="product-card">
          <div class="product-thumb">
            <span class="product-cat">${escapeText(p.category || 'Digital')}</span>
            ${thumbHtml}
          </div>
          <div class="product-body">
            <h3 class="product-title">${escapeText(p.name)}</h3>
            <p class="product-desc">${escapeText(p.description || 'Produk digital otomatis siap pakai.')}</p>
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

async function loadProducts() {
  try {
    const res = await fetch('/api/products');
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return;

    const list = Array.isArray(data.products) ? data.products : [];
    allProducts = list.filter((p) => p && p.active !== false);
    renderCategories();
    renderProducts();
  } catch (_e) {}
}

async function init() {
  await Promise.all([loadSettings(), trackAndLoadStats(), loadProducts()]);
  setInterval(loadProducts, 15000);
}

init();
