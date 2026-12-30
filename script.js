(function () {
  const STORAGE_KEY = 'kolono_cart_v2';
  const LAST_CODE_KEY = 'kolono_last_order_code';
  const icons = window.KolonoIcons;

  const state = {
    products: [],
    settings: { wa_number: '6282260069725', store_name: 'Kolono Camp Adventure' },
    csrf: '',
    today: todayISO(),
    search: '',
    category: 'Semua',
    sort: 'default',
    cart: {},
    startDate: todayISO(),
    endDate: todayISO(),
    customer: { name: '', phone: '' },
    step: 1,
    lastOrder: null,
    trackedTrx: null,
    trackedWaUrl: ''
  };

  function $(id) { return document.getElementById(id); }

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function rupiah(n) {
    return 'Rp ' + Number(n || 0).toLocaleString('id-ID');
  }

  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function shiftDaysISO(iso, amount) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d + amount);
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }

  function calcDays(start, end) {
    const s = new Date(start + 'T00:00:00').getTime();
    const e = new Date(end + 'T00:00:00').getTime();
    if (isNaN(s) || isNaN(e) || e < s) return 0;
    return Math.max(1, Math.round((e - s) / 86400000));
  }

  function formatDateID(iso) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const [y, m, d] = String(iso).split('-').map(Number);
    if (!y || !m || !d) return iso;
    return `${d} ${months[m - 1]} ${y}`;
  }

  function formatPhoneDisplay(digits) {
    const d = String(digits || '').replace(/\D+/g, '');
    if (!d) return '';
    const local = d.startsWith('62') ? '0' + d.slice(2) : d;
    return local.replace(/(\d{4})(\d{4})(\d+)/, '$1-$2-$3');
  }

  function hydrateIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach((el) => {
      const name = el.getAttribute('data-icon');
      el.innerHTML = el.hasAttribute('data-brand') ? icons.brand(name) : icons.ui(name);
    });
  }

  async function api(action, options = {}) {
    const method = options.method || 'GET';
    const headers = {};
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers['X-CSRF-Token'] = state.csrf;
    }
    const qs = options.params ? '&' + new URLSearchParams(options.params).toString() : '';
    const res = await fetch('api.php?action=' + encodeURIComponent(action) + qs, {
      method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin'
    });
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      throw new Error('Server tidak merespons dengan benar. Pastikan website dibuka melalui server PHP/XAMPP.');
    }
    if (res.status === 403 && data && data.csrf) {
      state.csrf = data.csrf;
    }
    if (!res.ok || !data.ok) {
      const err = new Error((data && data.message) || 'Permintaan gagal diproses.');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function toast(message, type = 'success') {
    const wrap = $('toastContainer');
    while (wrap.children.length >= 3) wrap.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    const ico = type === 'success' ? 'checkCircle' : (type === 'error' ? 'alert' : 'info');
    el.innerHTML = icons.ui(ico) + `<span>${esc(message)}</span>`;
    wrap.appendChild(el);
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 260);
    }, 3000);
  }

  function loadLocalCart() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.cart && typeof parsed.cart === 'object') state.cart = parsed.cart;
        if (parsed.startDate && /^\d{4}-\d{2}-\d{2}$/.test(parsed.startDate) && parsed.startDate >= state.today) {
          state.startDate = parsed.startDate;
        }
        if (parsed.endDate && /^\d{4}-\d{2}-\d{2}$/.test(parsed.endDate)) {
          state.endDate = parsed.endDate;
        }
        if (state.endDate < state.startDate) state.endDate = state.startDate;
        if (parsed.customer) {
          state.customer.name = String(parsed.customer.name || '').slice(0, 100);
          state.customer.phone = String(parsed.customer.phone || '').slice(0, 30);
        }
      }
    } catch (e) { /* ignore corrupted local storage */ }
  }

  function saveLocalCart() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        cart: state.cart,
        startDate: state.startDate,
        endDate: state.endDate,
        customer: state.customer
      }));
    } catch (e) { /* storage full or disabled */ }
  }

  function sanitizeCart() {
    const next = {};
    Object.entries(state.cart).forEach(([id, qty]) => {
      const p = state.products.find((x) => x.id === Number(id));
      const q = Math.floor(Number(qty));
      if (p && p.active && p.stock > 0 && q > 0) {
        next[p.id] = Math.min(q, p.stock);
      }
    });
    state.cart = next;
  }

  function findProduct(id) {
    return state.products.find((p) => p.id === Number(id));
  }

  function cartItemsDetailed() {
    const list = [];
    Object.entries(state.cart).forEach(([id, qty]) => {
      const p = findProduct(Number(id));
      if (p && qty > 0) list.push({ product: p, qty });
    });
    return list;
  }

  function stockPillHTML(p) {
    if (p.stock <= 0 || p.stock_status === 'out') {
      return `<span class="stock-pill out">Stok habis</span>`;
    }
    if (p.stock_status === 'low') {
      return `<span class="stock-pill low">Sisa ${p.stock} unit</span>`;
    }
    return `<span class="stock-pill ok">Tersedia ${p.stock} unit</span>`;
  }

  function renderHeroStats() {
    const activeCount = state.products.length;
    const totalStock = state.products.reduce((s, p) => s + p.stock, 0);
    $('heroProductCount').textContent = activeCount + '+';
    $('heroStockTotal').textContent = totalStock.toLocaleString('id-ID') + ' unit siap sewa';
    const packages = state.products.filter((p) => p.category.toLowerCase() === 'paket');
    if (packages.length) {
      const minPkg = Math.min(...packages.map((p) => p.price));
      $('heroPackagePrice').textContent = rupiah(minPkg);
    }
    const units = state.products.filter((p) => p.category.toLowerCase() !== 'paket');
    if (units.length) {
      const minUnit = Math.min(...units.map((p) => p.price));
      $('heroMinPrice').textContent = 'Rp ' + (minUnit >= 1000 ? Math.round(minUnit / 1000) + 'rb' : minUnit);
    }
  }

  function renderSettingsUI() {
    const s = state.settings;
    const waDigits = String(s.wa_number || '6282260069725').replace(/\D/g, '');
    const waDisplay = formatPhoneDisplay(waDigits) || '0822-6006-9725';
    const waMsg = encodeURIComponent(`Halo ${s.store_name || 'Kolono Camp Adventure'}, saya ingin bertanya tentang sewa alat camping.`);
    const waLink = `https://wa.me/${waDigits}?text=${waMsg}`;
    $('contactWaLink').href = waLink;
    $('contactWaText').textContent = waDisplay;
    $('floatingWa').href = waLink;
    $('contactHoursText').textContent = s.store_hours || 'Hubungi kami untuk jadwal';
    const igHandle = (s.instagram || '@kolono_camping_01').trim();
    $('contactIgText').textContent = igHandle;
    const igClean = igHandle.replace(/^@/, '').replace(/\/+$/, '');
    if (/^[A-Za-z0-9._]+$/.test(igClean)) {
      $('contactIgLink').href = 'https://www.instagram.com/' + encodeURIComponent(igClean) + '/';
    }
    if (s.store_address) {
      $('contactAddressText').hidden = false;
      $('contactAddressText').textContent = 'Lokasi: ' + s.store_address;
    } else {
      $('contactAddressText').hidden = true;
    }
  }

  function renderPackages() {
    const grid = $('packageGrid');
    const packages = state.products.filter((p) => p.category.toLowerCase() === 'paket');
    if (!packages.length) {
      grid.innerHTML = `<div class="empty-state"><div class="empty-ico">${icons.ui('package')}</div><h3>Paket sedang disiapkan</h3><p>Silakan pilih perlengkapan satuan di katalog bawah atau hubungi WhatsApp kami.</p><a href="#katalog" class="btn btn-dark">Lihat Katalog Satuan</a></div>`;
      return;
    }
    grid.innerHTML = packages.map((p) => {
      const cap = p.features.length ? p.features[0] : 'Paket Lengkap';
      const disabled = p.stock <= 0;
      const isFeatured = p.featured;
      return `
        <article class="package-card ${isFeatured ? 'featured' : ''}">
          <div class="package-visual">
            <div class="package-visual-icon">${icons.product(p.icon)}</div>
            <div class="package-visual-tags">
              ${p.badge ? `<span class="pkg-badge">${esc(p.badge)}</span>` : ''}
              <span class="pkg-cap">${esc(cap)}</span>
            </div>
          </div>
          <div class="package-body">
            <div class="package-top-row">
              <h3>${esc(p.name)}</h3>
            </div>
            ${p.description ? `<p class="package-desc">${esc(p.description)}</p>` : ''}
            <div class="package-price">${rupiah(p.price)}<small>/ hari</small></div>
            <ul class="package-list">
              ${p.features.map((f) => `<li>${icons.ui('check')}<span>${esc(f)}</span></li>`).join('')}
            </ul>
            <div>${stockPillHTML(p)}</div>
            <div class="pkg-actions">
              <button type="button" class="btn ${isFeatured ? 'btn-primary' : 'btn-dark'}" data-add-pkg="${p.id}" ${disabled ? 'disabled' : ''}>
                ${icons.ui('plus')} ${disabled ? 'Stok Habis' : 'Tambah Paket'}
              </button>
              <button type="button" class="pkg-quick-btn" data-quick-pkg="${p.id}" title="Sewa cepat - langsung buka keranjang" aria-label="Sewa cepat ${esc(p.name)}" ${disabled ? 'disabled' : ''}>
                ${icons.ui('arrowRight')}
              </button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  function nonPackageProducts() {
    return state.products.filter((p) => p.category.toLowerCase() !== 'paket');
  }

  function renderCategories() {
    const items = nonPackageProducts();
    const cats = ['Semua'];
    items.forEach((p) => {
      if (!cats.includes(p.category)) cats.push(p.category);
    });
    if (!cats.includes(state.category)) state.category = 'Semua';
    $('categoryPills').innerHTML = cats.map((c) => {
      const count = c === 'Semua' ? items.length : items.filter((p) => p.category === c).length;
      return `<button type="button" class="cat-pill ${state.category === c ? 'active' : ''}" data-cat="${esc(c)}" role="tab" aria-selected="${state.category === c}">${esc(c)} (${count})</button>`;
    }).join('');
  }

  function cardActionHTML(p) {
    if (p.stock <= 0) {
      return `<button type="button" class="add-btn" disabled>Stok Habis</button>`;
    }
    const qty = state.cart[p.id] || 0;
    if (qty > 0) {
      return `
        <div class="mini-stepper">
          <button type="button" data-card-dec="${p.id}" aria-label="Kurangi ${esc(p.name)}">${icons.ui('minus')}</button>
          <span class="qty-val">${qty}</span>
          <button type="button" data-card-inc="${p.id}" ${qty >= p.stock ? 'disabled' : ''} aria-label="Tambah ${esc(p.name)}">${icons.ui('plus')}</button>
        </div>
      `;
    }
    return `<button type="button" class="add-btn" data-card-add="${p.id}">${icons.ui('plus')} Tambah</button>`;
  }

  function renderCatalog() {
    const grid = $('catalogGrid');
    const q = state.search.trim().toLowerCase();
    let list = nonPackageProducts().filter((p) => {
      if (state.category !== 'Semua' && p.category !== state.category) return false;
      if (q) {
        const hay = `${p.name} ${p.code} ${p.category} ${p.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (state.sort === 'price_asc') list.sort((a, b) => a.price - b.price || a.sort_order - b.sort_order);
    else if (state.sort === 'price_desc') list.sort((a, b) => b.price - a.price || a.sort_order - b.sort_order);
    else if (state.sort === 'stock_desc') list.sort((a, b) => b.stock - a.stock || a.price - b.price);

    $('catalogCount').textContent = `Menampilkan ${list.length} perlengkapan`;
    if (!list.length) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-ico">${icons.ui('search')}</div>
          <h3>Perlengkapan tidak ditemukan</h3>
          <p>Coba kata kunci lain atau reset filter kategori.</p>
          <button type="button" class="btn btn-outline" id="resetCatalogFilter">Reset Pencarian</button>
        </div>`;
      const resetBtn = $('resetCatalogFilter');
      if (resetBtn) resetBtn.addEventListener('click', () => {
        state.search = '';
        state.category = 'Semua';
        state.sort = 'default';
        $('catalogSearch').value = '';
        $('catalogSort').value = 'default';
        renderCategories();
        renderCatalog();
      });
      return;
    }

    grid.innerHTML = list.map((p) => `
      <article class="item-card ${p.stock <= 0 ? 'is-out' : ''}">
        <div class="item-card-top">
          <div class="item-icon-box">${icons.product(p.icon)}</div>
          ${stockPillHTML(p)}
        </div>
        <span class="item-cat-tag">${esc(p.category)}</span>
        <h3>${esc(p.name)}</h3>
        <p class="item-desc">${esc(p.description || 'Perlengkapan camping bersih & siap digunakan.')}</p>
        <div class="item-price-row">
          <strong class="item-price">${rupiah(p.price)}</strong>
          <span class="item-price-unit">/ unit / hari</span>
        </div>
        <div class="item-footer">
          <span style="font-size:.74rem;color:var(--muted);font-weight:600;">${p.stock > 0 ? 'Siap disewa' : 'Sedang disewa semua'}</span>
          <div class="item-action-slot" data-action-slot="${p.id}">${cardActionHTML(p)}</div>
        </div>
      </article>
    `).join('');
  }

  function refreshCardActions() {
    document.querySelectorAll('[data-action-slot]').forEach((slot) => {
      const p = findProduct(Number(slot.getAttribute('data-action-slot')));
      if (p) slot.innerHTML = cardActionHTML(p);
    });
  }

  function addToCart(id, openDrawer = false) {
    const p = findProduct(id);
    if (!p || p.stock <= 0) {
      toast('Stok produk ini sedang habis.', 'error');
      return;
    }
    const current = state.cart[p.id] || 0;
    if (current >= p.stock) {
      toast(`Stok maksimal ${esc(p.name)} adalah ${p.stock} unit.`, 'info');
    } else {
      state.cart[p.id] = current + 1;
      saveLocalCart();
      updateCartUI();
      toast(`${p.name} ditambahkan ke keranjang`, 'success');
    }
    if (openDrawer) openCart(true);
  }

  function changeCartQty(id, delta) {
    const p = findProduct(id);
    if (!p) return;
    const current = state.cart[p.id] || 0;
    const next = Math.max(0, Math.min(p.stock, current + delta));
    if (next === 0) delete state.cart[p.id];
    else state.cart[p.id] = next;
    saveLocalCart();
    updateCartUI();
  }

  function removeFromCart(id) {
    delete state.cart[id];
    saveLocalCart();
    updateCartUI();
  }

  function dateValidation() {
    if (!state.startDate || !state.endDate) {
      return { ok: false, message: 'Tanggal ambil dan kembali wajib diisi.', days: 0 };
    }
    if (state.startDate < state.today) {
      return { ok: false, message: 'Tanggal ambil tidak boleh sebelum hari ini.', days: 0 };
    }
    if (state.endDate < state.startDate) {
      return { ok: false, message: 'Tanggal kembali tidak boleh sebelum tanggal ambil.', days: 0 };
    }
    const days = calcDays(state.startDate, state.endDate);
    if (days > 365) {
      return { ok: false, message: 'Durasi sewa maksimal 365 hari.', days: 0 };
    }
    return { ok: true, message: '', days };
  }

  function renderCartItems() {
    const wrap = $('cartItemsList');
    const details = cartItemsDetailed();
    const daysInfo = dateValidation();
    const days = daysInfo.ok ? daysInfo.days : 1;

    if (!details.length) {
      wrap.innerHTML = `
        <div class="cart-empty">
          <div class="cart-empty-ico">${icons.ui('cart')}</div>
          <h4>Keranjang masih kosong</h4>
          <p>Yuk pilih paket hemat atau perlengkapan camping sesuai kebutuhanmu.</p>
          <button type="button" class="btn btn-primary" id="cartBrowseBtn">Pilih Perlengkapan</button>
        </div>`;
      $('cartBrowseBtn').addEventListener('click', () => {
        closeCart();
        document.getElementById('katalog').scrollIntoView({ behavior: 'smooth' });
      });
    } else {
      wrap.innerHTML = details.map(({ product: p, qty }) => `
        <div class="cart-item">
          <div class="cart-item-ico">${icons.product(p.icon)}</div>
          <div class="cart-item-info">
            <div class="cart-item-top">
              <h4>${esc(p.name)}</h4>
              <button type="button" class="cart-remove" data-cart-remove="${p.id}" aria-label="Hapus ${esc(p.name)} dari keranjang">${icons.ui('trash')}</button>
            </div>
            <div class="cart-item-unit">${rupiah(p.price)} / unit / hari • stok ${p.stock}</div>
            <div class="cart-item-bottom">
              <strong class="cart-item-sub">${rupiah(p.price * qty * days)}</strong>
              <div class="cart-stepper">
                <button type="button" data-cart-dec="${p.id}" aria-label="Kurangi jumlah">${icons.ui('minus')}</button>
                <span>${qty}</span>
                <button type="button" data-cart-inc="${p.id}" ${qty >= p.stock ? 'disabled' : ''} aria-label="Tambah jumlah">${icons.ui('plus')}</button>
              </div>
            </div>
          </div>
        </div>
      `).join('');
    }

    const suggestions = state.products
      .filter((p) => !state.cart[p.id] && p.stock > 0)
      .sort((a, b) => {
        const priority = (item) => (item.category === 'Alat Masak' || item.category === 'Furniture' || item.icon === 'lamp' ? 0 : 1);
        return priority(a) - priority(b) || a.price - b.price;
      })
      .slice(0, 3);

    $('cartSuggestionsWrap').hidden = !details.length || !suggestions.length;
    $('cartSuggestions').innerHTML = suggestions.map((p) => `
      <button type="button" class="sug-chip" data-sug-add="${p.id}">
        ${icons.ui('plus')} ${esc(p.name)} • ${rupiah(p.price)}
      </button>
    `).join('');
  }

  function updateCartTotals() {
    const details = cartItemsDetailed();
    const daysInfo = dateValidation();
    const days = daysInfo.ok ? daysInfo.days : 1;
    const unitCount = details.reduce((s, x) => s + x.qty, 0);
    const total = details.reduce((s, x) => s + x.product.price * x.qty * days, 0);

    $('cartCount').textContent = String(unitCount);
    $('cartDurationBadge').textContent = daysInfo.ok ? `${days} hari` : '— hari';
    $('cartUnitCount').textContent = `${unitCount} item • ${days} hari`;
    $('cartSubtotalLabel').textContent = details.length ? `Estimasi ${days} hari sewa` : 'Belum ada item dipilih';
    $('cartGrandTotal').textContent = rupiah(total);
    $('checkoutGrandTotal').textContent = rupiah(total);

    const errEl = $('cartDateError');
    errEl.hidden = daysInfo.ok;
    errEl.textContent = daysInfo.message;
    $('cartToStep2Btn').disabled = !details.length || !daysInfo.ok;
    return { details, days, total, valid: daysInfo.ok };
  }

  function renderCheckoutSummary() {
    const info = updateCartTotals();
    $('coSummary').innerHTML = `
      <div class="co-summary-title"><span>Ringkasan Pesanan</span><span>${esc(formatDateID(state.startDate))} – ${esc(formatDateID(state.endDate))} (${info.days} hari)</span></div>
      <div class="co-summary-lines">
        ${info.details.map(({ product: p, qty }) => `
          <div><span>${qty}× ${esc(p.name)}</span><span>${rupiah(p.price * qty * info.days)}</span></div>
        `).join('')}
      </div>
      <div class="co-summary-total"><span>Total Sewa</span><span>${rupiah(info.total)}</span></div>
    `;
  }

  function updateCartUI() {
    sanitizeCart();
    updateCartTotals();
    if (state.step === 1) renderCartItems();
    refreshCardActions();
  }

  function bumpBadge() {
    const badge = $('cartCount');
    badge.classList.remove('bump');
    void badge.offsetWidth;
    badge.classList.add('bump');
  }

  function setCartStep(step) {
    state.step = step;
    const isSuccess = step === 3;
    $('cartBodyStep1').hidden = step !== 1;
    $('cartFooterStep1').hidden = step !== 1;
    $('cartBodyStep2').hidden = step !== 2;
    $('cartFooterStep2').hidden = step !== 2;
    $('cartBodySuccess').hidden = !isSuccess;
    $('cartStepsBar').hidden = isSuccess;

    document.querySelectorAll('.cart-step-pill').forEach((el) => {
      el.classList.toggle('active', Number(el.getAttribute('data-step')) === step);
    });

    if (step === 1) {
      $('cartDrawerTitle').textContent = 'Keranjang Sewa';
      $('cartHeaderSubtitle').textContent = 'Pilih barang dan tanggal sewa';
      renderCartItems();
      updateCartTotals();
    } else if (step === 2) {
      $('cartDrawerTitle').textContent = 'Data Pemesan';
      $('cartHeaderSubtitle').textContent = 'Lengkapi data untuk membuat pesanan';
      $('coName').value = state.customer.name;
      $('coPhone').value = state.customer.phone;
      renderCheckoutSummary();
    } else {
      $('cartDrawerTitle').textContent = 'Pesanan Berhasil';
      $('cartHeaderSubtitle').textContent = 'Simpan kode pesananmu';
    }
    const body = $('cartDrawer').querySelector('.cart-body:not([hidden])');
    if (body) body.scrollTop = 0;
  }

  let closeDrawerTimer = null;
  function openCart(resetStep = false) {
    clearTimeout(closeDrawerTimer);
    $('cartBackdrop').hidden = false;
    const drawer = $('cartDrawer');
    drawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('no-scroll');
    requestAnimationFrame(() => {
      $('cartBackdrop').classList.add('show');
      drawer.classList.add('open');
    });
    setCartStep(resetStep || state.step === 3 ? 1 : state.step);
  }

  function closeCart() {
    const drawer = $('cartDrawer');
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    $('cartBackdrop').classList.remove('show');
    document.body.classList.remove('no-scroll');
    closeDrawerTimer = setTimeout(() => {
      if (!drawer.classList.contains('open')) $('cartBackdrop').hidden = true;
    }, 300);
  }

  function buildReceiptHTML(trx, settings) {
    const methodLabel = trx.payment_method_label || ({ cash: 'Tunai', transfer: 'Transfer', qris: 'QRIS' }[trx.payment_method] || trx.payment_method);
    const payLabel = trx.payment_status === 'paid'
      ? 'LUNAS'
      : (trx.amount_paid > 0 ? 'DP ' + rupiah(trx.amount_paid) : 'BELUM LUNAS');
    const waText = formatPhoneDisplay(settings.wa_number) || settings.wa_number || '';
    return `
      <div class="receipt-doc">
        <div class="receipt-doc-center">
          <img src="logo-kolono.png" alt="" class="receipt-logo" />
          <div class="receipt-store">${esc(settings.store_name || 'Kolono Camp Adventure')}</div>
          ${settings.store_address ? `<div class="receipt-muted">${esc(settings.store_address)}</div>` : ''}
          ${waText ? `<div class="receipt-muted">WA: ${esc(waText)}</div>` : ''}
        </div>
        <div class="receipt-div"></div>
        <div class="receipt-row"><span>Kode Pesanan</span><span><strong>${esc(trx.code)}</strong></span></div>
        <div class="receipt-row"><span>Dibuat</span><span>${esc(trx.created_at_label || '')}</span></div>
        <div class="receipt-row"><span>Pelanggan</span><span>${esc(trx.customer_name)}</span></div>
        ${trx.customer_phone ? `<div class="receipt-row"><span>No. HP</span><span>${esc(trx.customer_phone)}</span></div>` : ''}
        <div class="receipt-div"></div>
        <div class="receipt-row"><span>Tanggal Ambil</span><span>${esc(trx.start_date_label || formatDateID(trx.start_date))}</span></div>
        <div class="receipt-row"><span>Tanggal Kembali</span><span>${esc(trx.end_date_label || formatDateID(trx.end_date))}</span></div>
        <div class="receipt-row"><span>Durasi Sewa</span><span><strong>${esc(trx.days)} hari</strong></span></div>
        <div class="receipt-div"></div>
        ${trx.items.map((it) => `
          <div class="receipt-item">
            <div class="receipt-item-top"><span>${esc(it.product_name)}</span><span>${rupiah(it.subtotal)}</span></div>
            <div class="receipt-muted">${it.qty} unit x ${rupiah(it.price)} x ${trx.days} hari</div>
          </div>
        `).join('')}
        <div class="receipt-div"></div>
        <div class="receipt-row"><span>Subtotal</span><span>${rupiah(trx.subtotal)}</span></div>
        ${trx.discount > 0 ? `<div class="receipt-row"><span>Diskon</span><span>-${rupiah(trx.discount)}</span></div>` : ''}
        ${trx.fee > 0 ? `<div class="receipt-row"><span>Biaya Tambahan</span><span>${rupiah(trx.fee)}</span></div>` : ''}
        ${trx.deposit > 0 ? `<div class="receipt-row"><span>Uang Jaminan</span><span>${rupiah(trx.deposit)}</span></div>` : ''}
        <div class="receipt-div"></div>
        <div class="receipt-row receipt-total"><span>TOTAL SEWA</span><span>${rupiah(trx.total)}</span></div>
        <div class="receipt-row"><span>Pembayaran (${esc(methodLabel)})</span><span>${rupiah(trx.amount_paid)}</span></div>
        ${trx.payment_status === 'paid' && trx.change_amount > 0 ? `<div class="receipt-row"><span>Kembalian</span><span>${rupiah(trx.change_amount)}</span></div>` : ''}
        ${trx.balance > 0 ? `<div class="receipt-row"><span>Sisa Tagihan</span><span>${rupiah(trx.balance)}</span></div>` : ''}
        <div class="receipt-div"></div>
        <div class="receipt-doc-center">
          <div class="receipt-badge">Status: ${esc(trx.status_label)} • ${esc(payLabel)}</div>
          ${trx.notes ? `<p class="receipt-footer-text" style="text-align:left;margin-top:10px;">Catatan: ${esc(trx.notes)}</p>` : ''}
          <p class="receipt-footer-text">${esc(settings.receipt_footer || 'Terima kasih telah menyewa di Kolono Camp Adventure.')}</p>
        </div>
      </div>
    `;
  }

  function printReceiptHTML(html) {
    $('printArea').innerHTML = html;
    setTimeout(() => window.print(), 60);
  }

  function openReceiptModal(trx, waUrl) {
    state.receiptTrx = trx;
    state.receiptWaUrl = waUrl || '';
    $('receiptPreviewWrap').innerHTML = buildReceiptHTML(trx, state.settings);
    $('receiptModalBackdrop').hidden = false;
    document.body.classList.add('no-scroll');
    requestAnimationFrame(() => $('receiptModalBackdrop').classList.add('show'));
  }

  function closeReceiptModal() {
    $('receiptModalBackdrop').classList.remove('show');
    setTimeout(() => {
      if (!$('receiptModalBackdrop').classList.contains('show')) $('receiptModalBackdrop').hidden = true;
    }, 250);
    if (!$('cartDrawer').classList.contains('open')) document.body.classList.remove('no-scroll');
  }

  function renderTrackedResult(trx, waUrl) {
    state.trackedTrx = trx;
    state.trackedWaUrl = waUrl;
    const payText = trx.payment_status === 'paid' ? 'Lunas' : (trx.amount_paid > 0 ? 'DP ' + rupiah(trx.amount_paid) : 'Belum lunas');
    $('trackResult').innerHTML = `
      <div class="track-card-box">
        <div class="track-card-head">
          <div>
            <strong>${esc(trx.code)}</strong>
            <small>Atas nama ${esc(trx.customer_name)}</small>
          </div>
          <span class="status-badge status-${esc(trx.status)}">${esc(trx.status_label)}</span>
        </div>
        <div class="track-dates">
          <div><span>Ambil</span><strong>${esc(trx.start_date_label || formatDateID(trx.start_date))}</strong></div>
          <div><span>Kembali</span><strong>${esc(trx.end_date_label || formatDateID(trx.end_date))}</strong></div>
          <div><span>Durasi</span><strong>${trx.days} hari sewa</strong></div>
        </div>
        <div class="track-items-mini">
          ${trx.items.map((it) => `<div><span>${it.qty}× ${esc(it.product_name)}</span><span>${rupiah(it.subtotal)}</span></div>`).join('')}
        </div>
        <div class="track-total-row">
          <div>
            <small style="font-size:.72rem;color:var(--muted);display:block;">Total Tagihan • Pembayaran: ${esc(payText)}</small>
            <strong>${rupiah(trx.total)}</strong>
          </div>
        </div>
        <div class="track-actions">
          <button type="button" class="btn btn-outline" id="trackPrintBtn">${icons.ui('print')} Cetak Bukti</button>
          <a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn btn-wa">${icons.brand('whatsapp')} Hubungi Admin</a>
        </div>
      </div>
    `;
    $('trackPrintBtn').addEventListener('click', () => {
      printReceiptHTML(buildReceiptHTML(trx, state.settings));
    });
  }

  async function handleCheckout(e) {
    e.preventDefault();
    const name = $('coName').value.trim();
    const phone = $('coPhone').value.trim();
    const phoneDigits = phone.replace(/\D+/g, '');
    const info = updateCartTotals();

    $('coName').classList.toggle('invalid', name.length < 2);
    $('coPhone').classList.toggle('invalid', phoneDigits.length < 9 || phoneDigits.length > 16);

    if (name.length < 2) {
      toast('Mohon isi nama lengkap pemesan.', 'error');
      $('coName').focus();
      return;
    }
    if (phoneDigits.length < 9 || phoneDigits.length > 16) {
      toast('Nomor WhatsApp tidak valid. Contoh: 081234567890.', 'error');
      $('coPhone').focus();
      return;
    }
    if (!info.details.length || !info.valid) {
      toast('Periksa kembali barang dan tanggal sewa di keranjang.', 'error');
      setCartStep(1);
      return;
    }

    state.customer = { name, phone };
    saveLocalCart();

    const payment = document.querySelector('input[name="coPayment"]:checked');
    const btn = $('checkoutSubmitBtn');
    const originalHTML = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span>Memproses pesanan...</span>`;

    try {
      const data = await api('checkout', {
        method: 'POST',
        body: {
          customer_name: name,
          customer_phone: phone,
          start_date: state.startDate,
          end_date: state.endDate,
          payment_method: payment ? payment.value : 'transfer',
          notes: $('coNotes').value.trim(),
          items: info.details.map(({ product: p, qty }) => ({ product_id: p.id, qty }))
        }
      });

      state.lastOrder = data;
      state.cart = {};
      $('coNotes').value = '';
      saveLocalCart();
      updateCartUI();
      refreshProductsSilently();

      try { localStorage.setItem(LAST_CODE_KEY, data.transaction.code); } catch (err) { /* ignore */ }

      $('successOrderCode').textContent = data.transaction.code;
      $('successSummaryMini').innerHTML = `
        <div><span>Jadwal</span><strong>${esc(formatDateID(data.transaction.start_date))} – ${esc(formatDateID(data.transaction.end_date))}</strong></div>
        <div><span>Durasi</span><strong>${data.transaction.days} hari</strong></div>
        <div><span>Total Sewa</span><strong>${rupiah(data.transaction.total)}</strong></div>
      `;
      $('successWaBtn').href = data.wa_url;
      setCartStep(3);
      toast('Pesanan berhasil dibuat! Stok sudah dicadangkan.', 'success');
    } catch (err) {
      toast(err.message || 'Gagal membuat pesanan. Silakan coba lagi.', 'error');
      refreshProductsSilently();
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalHTML;
    }
  }

  async function refreshProductsSilently() {
    try {
      const data = await api('bootstrap');
      if (data.products || data.public_products) {
        state.products = (data.public_products || data.products).filter((p) => p.active !== false);
        state.settings = data.settings || state.settings;
        state.csrf = data.csrf || state.csrf;
        sanitizeCart();
        renderHeroStats();
        renderPackages();
        renderCategories();
        renderCatalog();
        renderSettingsUI();
        if (state.step === 1) renderCartItems();
        updateCartTotals();
      }
    } catch (e) { /* keep last known catalog */ }
  }

  function setupEvents() {
    $('menuToggle').addEventListener('click', (e) => {
      e.stopPropagation();
      const nav = $('nav');
      const open = nav.classList.toggle('open');
      $('menuToggle').setAttribute('aria-expanded', String(open));
      $('menuToggle').setAttribute('aria-label', open ? 'Tutup menu' : 'Buka menu');
    });
    document.addEventListener('click', (e) => {
      const nav = $('nav');
      if (nav.classList.contains('open') && !nav.contains(e.target) && e.target !== $('menuToggle')) {
        nav.classList.remove('open');
        $('menuToggle').setAttribute('aria-expanded', 'false');
      }
    });
    document.querySelectorAll('.nav-link').forEach((link) => {
      link.addEventListener('click', () => {
        $('nav').classList.remove('open');
        $('menuToggle').setAttribute('aria-expanded', 'false');
      });
    });

    window.addEventListener('scroll', () => {
      const y = window.scrollY;
      document.querySelector('.site-header').classList.toggle('scrolled', y > 12);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      $('scrollProgress').style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
      const sections = ['beranda', 'paket', 'katalog', 'cara', 'lacak'];
      let current = 'beranda';
      sections.forEach((id) => {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 150) current = id;
      });
      document.querySelectorAll('.nav-link').forEach((l) => {
        l.classList.toggle('active', l.getAttribute('href') === '#' + current);
      });
    }, { passive: true });

    $('packageGrid').addEventListener('click', (e) => {
      const addBtn = e.target.closest('[data-add-pkg]');
      if (addBtn) {
        addToCart(Number(addBtn.getAttribute('data-add-pkg')), false);
        bumpBadge();
        return;
      }
      const quickBtn = e.target.closest('[data-quick-pkg]');
      if (quickBtn) {
        addToCart(Number(quickBtn.getAttribute('data-quick-pkg')), true);
        bumpBadge();
      }
    });

    $('categoryPills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cat]');
      if (!btn) return;
      state.category = btn.getAttribute('data-cat');
      renderCategories();
      renderCatalog();
    });

    $('catalogSearch').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderCatalog();
    });
    $('catalogSort').addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderCatalog();
    });

    $('catalogGrid').addEventListener('click', (e) => {
      const add = e.target.closest('[data-card-add]');
      const inc = e.target.closest('[data-card-inc]');
      const dec = e.target.closest('[data-card-dec]');
      if (add) { addToCart(Number(add.getAttribute('data-card-add'))); bumpBadge(); }
      else if (inc) { changeCartQty(Number(inc.getAttribute('data-card-inc')), 1); bumpBadge(); }
      else if (dec) { changeCartQty(Number(dec.getAttribute('data-card-dec')), -1); }
    });

    $('cartItemsList').addEventListener('click', (e) => {
      const inc = e.target.closest('[data-cart-inc]');
      const dec = e.target.closest('[data-cart-dec]');
      const rem = e.target.closest('[data-cart-remove]');
      if (inc) changeCartQty(Number(inc.getAttribute('data-cart-inc')), 1);
      else if (dec) changeCartQty(Number(dec.getAttribute('data-cart-dec')), -1);
      else if (rem) removeFromCart(Number(rem.getAttribute('data-cart-remove')));
    });

    $('cartSuggestions').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sug-add]');
      if (!btn) return;
      addToCart(Number(btn.getAttribute('data-sug-add')), false);
      bumpBadge();
    });

    $('cartOpenBtn').addEventListener('click', () => openCart(false));
    $('cartCloseBtn').addEventListener('click', closeCart);
    $('cartBackdrop').addEventListener('click', closeCart);

    $('cartStartDate').addEventListener('change', (e) => {
      state.startDate = e.target.value;
      $('cartEndDate').min = state.startDate;
      if (state.endDate < state.startDate) {
        state.endDate = state.startDate;
        $('cartEndDate').value = state.endDate;
      }
      saveLocalCart();
      updateCartUI();
    });
    $('cartEndDate').addEventListener('change', (e) => {
      state.endDate = e.target.value;
      saveLocalCart();
      updateCartUI();
    });

    $('cartToStep2Btn').addEventListener('click', () => {
      const info = updateCartTotals();
      if (!info.details.length || !info.valid) return;
      setCartStep(2);
    });
    $('cartBackStep1').addEventListener('click', () => setCartStep(1));
    $('checkoutForm').addEventListener('submit', handleCheckout);

    $('coName').addEventListener('input', (e) => { e.target.classList.remove('invalid'); });
    $('coPhone').addEventListener('input', (e) => { e.target.classList.remove('invalid'); });

    $('copyOrderCodeBtn').addEventListener('click', async () => {
      const code = $('successOrderCode').textContent.trim();
      try {
        await navigator.clipboard.writeText(code);
        $('copyOrderCodeBtn').textContent = 'Tersalin!';
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = code;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        $('copyOrderCodeBtn').textContent = 'Tersalin!';
      }
      setTimeout(() => { $('copyOrderCodeBtn').textContent = 'Salin'; }, 1800);
    });

    $('successPrintBtn').addEventListener('click', () => {
      if (state.lastOrder) openReceiptModal(state.lastOrder.transaction, state.lastOrder.wa_url);
    });
    $('successDoneBtn').addEventListener('click', () => {
      closeCart();
      setTimeout(() => setCartStep(1), 320);
    });
    $('successTrackBtn').addEventListener('click', () => {
      const code = state.lastOrder ? state.lastOrder.transaction.code : '';
      closeCart();
      setTimeout(() => {
        setCartStep(1);
        if (code) {
          $('trackCodeInput').value = code;
          document.getElementById('lacak').scrollIntoView({ behavior: 'smooth' });
          runTrack(code);
        }
      }, 200);
    });

    $('receiptCloseBtn').addEventListener('click', closeReceiptModal);
    $('receiptModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('receiptModalBackdrop')) closeReceiptModal();
    });
    $('receiptPrintBtn').addEventListener('click', () => {
      if (state.receiptTrx) printReceiptHTML(buildReceiptHTML(state.receiptTrx, state.settings));
    });
    $('receiptWaBtn').addEventListener('click', () => {
      if (state.receiptWaUrl) window.open(state.receiptWaUrl, '_blank', 'noopener');
      else if (state.receiptTrx) {
        const msg = `Halo, saya ${state.receiptTrx.customer_name} ingin mengonfirmasi pesanan dengan kode ${state.receiptTrx.code}.`;
        window.open(`https://wa.me/${state.settings.wa_number}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
      }
    });

    $('trackForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = $('trackCodeInput').value.trim();
      if (code) runTrack(code);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if ($('receiptModalBackdrop').classList.contains('show')) closeReceiptModal();
        else if ($('cartDrawer').classList.contains('open')) closeCart();
      }
    });
  }

  async function runTrack(code) {
    const box = $('trackResult');
    const btn = $('trackSubmitBtn');
    btn.disabled = true;
    box.innerHTML = `<div class="track-msg" style="background:#fff;color:var(--muted);">Memeriksa kode pesanan...</div>`;
    try {
      const data = await api('track', { params: { code: code.toUpperCase() } });
      renderTrackedResult(data.transaction, data.wa_url);
    } catch (err) {
      state.trackedTrx = null;
      box.innerHTML = `<div class="track-msg error">${esc(err.message || 'Kode pesanan tidak ditemukan.')}</div>`;
    } finally {
      btn.disabled = false;
    }
  }

  function setupReveal() {
    const selectors = ['.package-card', '.item-card', '.step-card', '.track-card', '.contact-panel'];
    const els = [];
    selectors.forEach((s) => {
      document.querySelectorAll(s).forEach((el, i) => {
        el.classList.add('reveal');
        el.style.setProperty('--d', String(i % 3));
        els.push(el);
      });
    });
    if (!('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08 });
    els.forEach((el) => io.observe(el));
  }

  async function init() {
    hydrateIcons();
    $('year').textContent = String(new Date().getFullYear());
    loadLocalCart();

    const startInput = $('cartStartDate');
    const endInput = $('cartEndDate');
    startInput.min = state.today;
    startInput.value = state.startDate;
    endInput.min = state.startDate;
    endInput.value = state.endDate;

    setupEvents();

    try {
      const data = await api('bootstrap');
      state.csrf = data.csrf || '';
      state.products = (data.public_products || data.products || []).filter((p) => p.active !== false);
      state.settings = data.settings || state.settings;
      if (data.today) state.today = data.today;
      sanitizeCart();
      renderHeroStats();
      renderPackages();
      renderCategories();
      renderCatalog();
      renderSettingsUI();
      updateCartUI();
      setupReveal();

      try {
        const lastCode = localStorage.getItem(LAST_CODE_KEY);
        if (lastCode && !$('trackCodeInput').value) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'link-btn';
          chip.style.marginTop = '10px';
          chip.style.fontSize = '.8rem';
          chip.textContent = 'Cek pesanan terakhirmu: ' + lastCode;
          chip.addEventListener('click', () => {
            $('trackCodeInput').value = lastCode;
            runTrack(lastCode);
          });
          $('trackForm').insertAdjacentElement('afterend', chip);
        }
      } catch (e) { /* ignore */ }
    } catch (err) {
      $('packageGrid').innerHTML = `
        <div class="empty-state">
          <div class="empty-ico">${icons.ui('alert')}</div>
          <h3>Koneksi ke server belum tersambung</h3>
          <p>${esc(err.message)}<br/>Jalankan Apache di XAMPP lalu buka <strong>http://localhost/kolono-camp-adventure/</strong> atau gunakan server PHP.</p>
        </div>`;
      $('catalogGrid').innerHTML = '';
      $('catalogCount').textContent = 'Katalog belum dapat dimuat dari server.';
      $('heroStockTotal').textContent = 'Mode offline';
    }
  }

  init();
})();
