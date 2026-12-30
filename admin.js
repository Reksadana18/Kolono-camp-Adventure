(function () {
  'use strict';

  const icons = window.KolonoIcons;
  const $ = (id) => document.getElementById(id);
  const ui = (name) => icons.ui(name);
  const prodIcon = (name) => icons.product(name);
  const brand = (name) => icons.brand(name);

  const STATUS_LABELS = {
    pending: 'Menunggu Konfirmasi',
    confirmed: 'Sedang Disewa',
    completed: 'Selesai',
    cancelled: 'Dibatalkan'
  };

  const METHOD_LABELS = { cash: 'Tunai', transfer: 'Transfer', qris: 'QRIS' };

  const MOVE_TYPE_LABELS = {
    in: 'Masuk',
    out: 'Keluar',
    adjust: 'Opname',
    order: 'Order/POS',
    return: 'Kembali',
    cancel: 'Batal',
    reopen: 'Buka Lagi'
  };

  const TAB_META = {
    pos: { title: 'Kasir (POS)', sub: 'Transaksi langsung pelanggan di tempat' },
    dashboard: { title: 'Dashboard', sub: 'Ringkasan omzet, aktivitas sewa & peringatan stok' },
    products: { title: 'Stok & Produk', sub: 'Kelola katalog, harga, stok masuk/keluar & riwayat' },
    transactions: { title: 'Transaksi & Pesanan', sub: 'Proses pesanan website dan transaksi kasir' },
    settings: { title: 'Pengaturan', sub: 'Info toko, tampilan website & keamanan akun admin' }
  };

  const state = {
    csrf: '',
    admin: null,
    loggedIn: false,
    settings: { store_name: 'Kolono Camp Adventure', wa_number: '6282260069725', min_stock_alert: 3 },
    settingsDirty: false,
    today: todayLocalISO(),
    serverTimeText: '',
    clockBaseMs: NaN,
    clockPerf: 0,
    tab: 'pos',
    products: [],
    productsPromise: null,
    trx: [],
    trxLoaded: false,
    trxMap: new Map(),
    dash: null,
    posCart: {},
    posCategory: 'all',
    posSearch: '',
    posDiscount: 0,
    posFee: 0,
    posDeposit: 0,
    posMethod: 'cash',
    posAmountPaid: 0,
    posPaidAuto: true,
    posStartDate: todayLocalISO(),
    posEndDate: todayLocalISO(),
    posDatesTouched: false,
    submittingPos: false,
    prodView: 'table',
    prodSearch: '',
    prodCatFilter: 'all',
    prodStockFilter: 'all',
    trxSearch: '',
    trxStatusFilter: 'all',
    trxSourceFilter: 'all',
    trxDateFilter: '',
    stockTargetId: null,
    paymentTargetId: null,
    receiptTrx: null,
    receiptMode: 'view',
    receiptWaText: ''
  };

  const modalStack = [];
  const modalCloseHandlers = {};
  let stockQueue = Promise.resolve();
  let confirmSeq = 0;

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('id-ID');
  }

  function rupiah(n) {
    return 'Rp ' + fmtNum(n);
  }

  function compactRp(n) {
    const val = Number(n || 0);
    if (Math.abs(val) >= 1000000) return 'Rp ' + (val / 1000000).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' jt';
    if (Math.abs(val) >= 1000) return 'Rp ' + Math.round(val / 1000).toLocaleString('id-ID') + ' rb';
    return rupiah(val);
  }

  function parseMoney(str) {
    const digits = String(str === null || str === undefined ? '' : str).replace(/\D/g, '');
    return digits ? Number(digits) : 0;
  }

  function todayLocalISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function shiftISO(iso, amount) {
    const parts = String(iso || '').split('-').map(Number);
    if (parts.length !== 3 || !parts[0]) return iso;
    const dt = new Date(parts[0], parts[1] - 1, parts[2] + amount);
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }

  function calcDays(start, end) {
    if (!start || !end) return 0;
    const s = new Date(start + 'T00:00:00').getTime();
    const e = new Date(end + 'T00:00:00').getTime();
    if (isNaN(s) || isNaN(e) || e < s) return 0;
    return Math.max(1, Math.round((e - s) / 86400000));
  }

  function formatDateShort(iso) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const parts = String(iso || '').split('-').map(Number);
    if (parts.length !== 3 || !parts[0] || !parts[1]) return iso || '-';
    return parts[2] + ' ' + (months[parts[1] - 1] || '') + ' ' + parts[0];
  }

  function normalizePhoneLocal(phone) {
    const d = String(phone || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('0')) return '62' + d.slice(1);
    if (d.startsWith('8')) return '62' + d;
    return d;
  }

  function formatPhoneDisplay(phone) {
    const d = String(phone || '').replace(/\D/g, '');
    if (!d) return '';
    const local = d.startsWith('62') ? '0' + d.slice(2) : d;
    return local.replace(/(\d{4})(\d{4})(\d+)/, '$1-$2-$3');
  }

  function hydrateIcons(root) {
    (root || document).querySelectorAll('[data-icon]').forEach((el) => {
      const name = el.getAttribute('data-icon');
      el.innerHTML = el.hasAttribute('data-brand') ? brand(name) : ui(name);
    });
  }

  function toast(message, type) {
    const kind = type || 'success';
    const wrap = $('toastContainer');
    while (wrap.children.length >= 4) wrap.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    const ico = kind === 'success' ? 'checkCircle' : (kind === 'error' ? 'alert' : 'info');
    el.innerHTML = ui(ico) + '<span>' + esc(message) + '</span>';
    wrap.appendChild(el);
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 260);
    }, 3600);
  }

  async function api(action, options, _isRetry) {
    const opts = options || {};
    const method = opts.method || 'GET';
    const headers = {};
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers['X-CSRF-Token'] = state.csrf;
    }
    const params = opts.params ? '&' + new URLSearchParams(opts.params).toString() : '';
    let res;
    try {
      res = await fetch('api.php?action=' + encodeURIComponent(action) + params, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        credentials: 'same-origin'
      });
    } catch (netErr) {
      throw new Error('Tidak dapat terhubung ke server. Pastikan server PHP/XAMPP berjalan.');
    }

    let data = null;
    try {
      data = await res.json();
    } catch (parseErr) {
      throw new Error('Respons server tidak valid. Pastikan aplikasi dibuka lewat server PHP (bukan file HTML langsung).');
    }

    if (res.status === 403 && data && data.csrf) {
      state.csrf = data.csrf;
      if (!_isRetry && method !== 'GET') {
        return api(action, options, true);
      }
    }

    if (res.status === 401 && action !== 'login') {
      if (state.loggedIn) {
        enterLoggedOut('Sesi login berakhir. Silakan masuk kembali.', true);
      }
      const err401 = new Error((data && data.message) || 'Silakan login terlebih dahulu.');
      err401.status = res.status;
      err401.data = data;
      throw err401;
    }

    if (!res.ok || !data || data.ok === false) {
      const err = new Error((data && data.message) || 'Permintaan gagal diproses.');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function syncModalBodyLock() {
    if (modalStack.length > 0) document.body.classList.add('no-scroll');
    else document.body.classList.remove('no-scroll');
  }

  function openModal(id, onClose) {
    const el = $(id);
    if (!el) return;
    const existingIdx = modalStack.indexOf(id);
    if (existingIdx >= 0) modalStack.splice(existingIdx, 1);
    modalStack.push(id);
    modalCloseHandlers[id] = typeof onClose === 'function' ? onClose : null;
    el.style.zIndex = String(120 + modalStack.length * 10);
    el.hidden = false;
    requestAnimationFrame(() => {
      if (modalStack.indexOf(id) >= 0) el.classList.add('show');
    });
    syncModalBodyLock();
  }

  function closeModal(id, reason) {
    const idx = modalStack.indexOf(id);
    if (idx >= 0) modalStack.splice(idx, 1);
    const el = $(id);
    if (el) {
      el.classList.remove('show');
      setTimeout(() => {
        if (modalStack.indexOf(id) < 0 && !el.classList.contains('show')) {
          el.hidden = true;
          el.style.zIndex = '';
        }
      }, 230);
    }
    const handler = modalCloseHandlers[id];
    delete modalCloseHandlers[id];
    syncModalBodyLock();
    if (handler) {
      try { handler(reason || 'close'); } catch (e) { }
    }
  }

  function closeAllModals() {
    modalStack.slice().reverse().forEach((id) => closeModal(id, 'force'));
  }

  function showConfirm(config) {
    const cfg = config || {};
    const id = 'confirmModalDynamic';
    let holder = $(id);
    if (!holder) {
      holder = document.createElement('div');
      holder.className = 'modal-backdrop';
      holder.id = id;
      holder.innerHTML = `
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="cfTitle">
          <div class="modal-head">
            <h3 id="cfTitle">Konfirmasi</h3>
            <button type="button" class="icon-btn" data-cf-cancel aria-label="Tutup">${ui('x')}</button>
          </div>
          <div class="modal-body" style="background:#fff;">
            <p id="cfMessage" style="font-size:.9rem;line-height:1.65;color:var(--ink);"></p>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn btn-outline" id="cfCancelBtn">Batal</button>
            <button type="button" class="btn btn-primary" id="cfOkBtn">Ya, Lanjutkan</button>
          </div>
        </div>`;
      document.body.appendChild(holder);
      holder.addEventListener('click', (e) => {
        if (e.target === holder || e.target.closest('[data-cf-cancel]')) {
          holder._finish && holder._finish(false);
        }
      });
      $('cfCancelBtn').addEventListener('click', () => holder._finish && holder._finish(false));
      $('cfOkBtn').addEventListener('click', () => holder._finish && holder._finish(true));
    }

    confirmSeq += 1;
    $('cfTitle').textContent = cfg.title || 'Konfirmasi';
    $('cfMessage').textContent = cfg.message || 'Lanjutkan tindakan ini?';
    const okBtn = $('cfOkBtn');
    okBtn.textContent = cfg.okText || 'Ya, Lanjutkan';
    okBtn.className = cfg.danger ? 'btn btn-danger-soft' : 'btn btn-primary';

    return new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        closeModal(id, 'confirm');
        resolve(val);
      };
      holder._finish = finish;
      openModal(id, () => {
        if (!done) {
          done = true;
          resolve(false);
        }
      });
      setTimeout(() => okBtn.focus(), 60);
    });
  }

  function bindMoneyInput(el, onValue) {
    if (!el) return;
    el.addEventListener('focus', () => {
      setTimeout(() => {
        try { el.select(); } catch (e) { }
      }, 0);
    });
    el.addEventListener('input', () => {
      const val = parseMoney(el.value);
      el.value = fmtNum(val);
      try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) { }
      if (onValue) onValue(val);
    });
    el.addEventListener('blur', () => {
      const val = parseMoney(el.value);
      el.value = fmtNum(val);
      if (onValue) onValue(val);
    });
  }


  function syncClock(serverTimeStr) {
    if (!serverTimeStr) return;
    state.serverTimeText = serverTimeStr;
    const ms = Date.parse(String(serverTimeStr).trim().replace(' ', 'T') + '+08:00');
    if (!isNaN(ms)) {
      state.clockBaseMs = ms;
      state.clockPerf = performance.now();
    }
  }

  function tickClock() {
    const daysId = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    let ms = state.clockBaseMs + (performance.now() - state.clockPerf);
    if (isNaN(ms)) ms = Date.now();
    const wita = new Date(ms + 8 * 3600000);
    const pad = (n) => String(n).padStart(2, '0');
    const hms = pad(wita.getUTCHours()) + ':' + pad(wita.getUTCMinutes()) + ':' + pad(wita.getUTCSeconds());
    if ($('liveClock')) $('liveClock').textContent = hms + ' WITA';
    if ($('sysServerTime')) {
      const label = daysId[wita.getUTCDay()] + ', ' + wita.getUTCDate() + ' ' + monthsShort[wita.getUTCMonth()] + ' ' + wita.getUTCFullYear() + ' • ' + hms + ' WITA';
      $('sysServerTime').textContent = label;
    }
  }

  function minStockAlert() {
    const v = Number(state.settings && state.settings.min_stock_alert);
    return isNaN(v) ? 3 : v;
  }

  function renderNavBadges() {
    const pendingCount = state.trxLoaded
      ? state.trx.filter((t) => t.status === 'pending').length
      : (state.dash && state.dash.stats ? state.dash.stats.pending_count : 0);
    const lowCount = state.products.length
      ? state.products.filter((p) => p.active && p.stock <= minStockAlert()).length
      : (state.dash && state.dash.stats ? state.dash.stats.low_stock_count : 0);

    const pb = $('pendingNavBadge');
    pb.textContent = String(pendingCount);
    pb.hidden = pendingCount <= 0;

    const lb = $('lowStockNavBadge');
    lb.textContent = String(lowCount);
    lb.hidden = lowCount <= 0;
  }

  function openSidebar() {
    $('sidebar').classList.add('open');
    $('sidebarOverlay').classList.add('show');
  }

  function closeSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebarOverlay').classList.remove('show');
  }

  function switchTab(tab) {
    const key = TAB_META[tab] ? tab : 'pos';
    state.tab = key;
    document.querySelectorAll('#sideNav .side-item[data-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === key);
    });
    Object.keys(TAB_META).forEach((k) => {
      const panel = $('tab-' + k);
      if (panel) panel.hidden = k !== key;
    });
    $('pageTitle').textContent = TAB_META[key].title;
    $('pageSubtitle').textContent = TAB_META[key].sub;
    closeSidebar();

    if (!state.loggedIn) return;
    if (key === 'dashboard') loadDashboard(false);
    if (key === 'transactions') {
      if (!state.trxLoaded) loadTransactions(false);
      else renderTrxTable();
    }
    if (key === 'products') {
      renderProdTable();
      if (state.prodView === 'history') loadStockHistory();
    }
  }

  function showLoginError(message) {
    const box = $('loginError');
    if (!message) {
      box.hidden = true;
      box.textContent = '';
    } else {
      box.textContent = message;
      box.hidden = false;
    }
  }

  function enterLoggedIn(admin) {
    state.loggedIn = true;
    state.admin = admin;
    state.settingsDirty = false;
    $('loginScreen').hidden = true;
    $('appShell').hidden = false;
    showLoginError('');
    $('loginPassword').value = '';

    const uname = admin && admin.username ? admin.username : 'admin';
    $('adminNameLabel').textContent = uname;
    $('adminAvatar').textContent = uname.charAt(0).toUpperCase();
    $('credCurrentUsernameLabel').textContent = uname;
    $('credNewUsername').value = uname;

    let dismissed = false;
    try { dismissed = sessionStorage.getItem('kolono_pw_banner_dismissed') === '1'; } catch (e) { }
    $('defaultPwBanner').hidden = !(admin && admin.default_password) || dismissed;

    if (!state.posStartDate) {
      state.posStartDate = state.today;
      state.posEndDate = state.today;
      $('posStartDate').value = state.posStartDate;
      $('posEndDate').value = state.posEndDate;
      $('posStartDate').min = '';
      $('posEndDate').min = state.posStartDate;
    }

    const initialTab = TAB_META[state.tab] ? state.tab : 'pos';
    switchTab(initialTab);
    renderPosCategories();
    renderPosGrid();
    renderPosCart();
    loadProducts(true);
    loadTransactions(true);
    loadDashboard(true);
  }

  function enterLoggedOut(message, refreshCsrf) {
    closeAllModals();
    closeSidebar();
    state.loggedIn = false;
    state.admin = null;
    state.posCart = {};
    state.posDiscount = 0;
    state.posFee = 0;
    state.posDeposit = 0;
    state.posAmountPaid = 0;
    state.posPaidAuto = true;
    state.posMethod = 'cash';
    state.trxLoaded = false;
    state.settingsDirty = false;

    $('appShell').hidden = true;
    $('loginScreen').hidden = false;
    $('loginPassword').value = '';
    $('posDiscount').value = '0';
    $('posFee').value = '0';
    $('posDeposit').value = '0';
    $('posAmountPaid').value = '0';
    showLoginError('');
    if (message) toast(message, 'info');

    if (refreshCsrf !== false) {
      api('me').then((d) => { state.csrf = d.csrf || state.csrf; }).catch(() => { });
    }
    setTimeout(() => { try { $('loginUsername').focus(); } catch (e) { } }, 80);
  }

  async function handleLogin(e) {
    e.preventDefault();
    const username = $('loginUsername').value.trim();
    const password = $('loginPassword').value;
    if (!username || !password) {
      showLoginError('Username dan password wajib diisi.');
      return;
    }
    showLoginError('');
    const btn = $('loginSubmitBtn');
    const original = btn._origHTML || btn.innerHTML;
    btn._origHTML = original;
    btn.disabled = true;
    btn.textContent = 'Memeriksa akun...';
    try {
      const data = await api('login', { method: 'POST', body: { username, password } });
      state.csrf = data.csrf || state.csrf;
      enterLoggedIn(data.admin);
      toast('Selamat datang kembali, ' + (data.admin.username || username) + '!');
    } catch (err) {
      showLoginError(err.message || 'Login gagal. Periksa username dan password.');
    } finally {
      btn.disabled = false;
      btn.innerHTML = original;
    }
  }

  async function handleLogout() {
    const hasCart = Object.keys(state.posCart).length > 0;
    const ok = await showConfirm({
      title: 'Keluar dari Panel Admin?',
      message: hasCart
        ? 'Masih ada barang di keranjang kasir yang belum dibayar. Jika keluar, keranjang kasir akan dikosongkan.'
        : 'Anda akan kembali ke halaman login dan perlu memasukkan password lagi untuk mengakses kasir.',
      okText: 'Ya, Keluar',
      danger: hasCart
    });
    if (!ok) return;
    try {
      const data = await api('logout', { method: 'POST', body: {} });
      state.csrf = (data && data.csrf) || state.csrf;
    } catch (err) { }
    enterLoggedOut('', false);
    toast('Anda telah keluar dari panel admin.', 'info');
  }

  function findProduct(id) {
    return state.products.find((p) => p.id === Number(id)) || null;
  }

  function posAvailableQty(p) {
    return Math.max(0, p.stock - (state.posCart[p.id] || 0));
  }

  function sanitizePosCart() {
    Object.keys(state.posCart).forEach((key) => {
      const id = Number(key);
      const p = findProduct(id);
      if (!p || !p.active || p.stock <= 0) {
        delete state.posCart[key];
      } else if (state.posCart[key] > p.stock) {
        state.posCart[key] = p.stock;
      }
      if (state.posCart[key] <= 0) delete state.posCart[key];
    });
  }

  async function loadProducts(quiet) {
    if (state.productsPromise) return state.productsPromise;
    state.productsPromise = (async () => {
      try {
        const data = await api('admin_products');
        state.products = data.products || [];
        if (data.settings) state.settings = data.settings;
        sanitizePosCart();
        renderPosCategories();
        renderPosGrid();
        renderPosCart();
        updateProdFilterOptions();
        renderProdTable();
        fillSettingsForm(false);
        renderNavBadges();
      } catch (err) {
        if (!quiet) toast(err.message || 'Gagal memuat daftar produk.', 'error');
        throw err;
      } finally {
        state.productsPromise = null;
      }
    })();
    return state.productsPromise.catch(() => null);
  }

  function activePosProducts() {
    return state.products.filter((p) => p.active);
  }

  function renderPosCategories() {
    const items = activePosProducts();
    const cats = [];
    items.forEach((p) => { if (!cats.includes(p.category)) cats.push(p.category); });
    if (state.posCategory !== 'all' && !cats.includes(state.posCategory)) state.posCategory = 'all';
    const allPill = '<button type="button" class="cat-pill ' + (state.posCategory === 'all' ? 'active' : '') + '" data-pos-cat="all">Semua (' + items.length + ')</button>';
    const rest = cats.map((c) => {
      const count = items.filter((p) => p.category === c).length;
      return '<button type="button" class="cat-pill ' + (state.posCategory === c ? 'active' : '') + '" data-pos-cat="' + esc(c) + '">' + esc(c) + ' (' + count + ')</button>';
    }).join('');
    $('posCategories').innerHTML = allPill + rest;
  }

  function posCardHTML(p) {
    const inCart = state.posCart[p.id] || 0;
    const remaining = p.stock - inCart;
    const minAlert = minStockAlert();
    const disabled = remaining <= 0;
    const stockCls = p.stock <= 0 ? 'out' : (remaining <= minAlert ? 'low' : '');
    const stockText = p.stock <= 0 ? 'Stok habis' : ('Sisa ' + remaining + ' unit');
    const badgeOrCat = inCart > 0
      ? '<span class="in-cart-qty">' + inCart + '</span>'
      : '<span class="pos-card-cat">' + esc(p.category) + '</span>';
    return `
      <button type="button" class="pos-card ${inCart > 0 ? 'in-cart' : ''} ${disabled ? 'disabled' : ''}" data-pos-add="${p.id}" ${disabled ? 'disabled' : ''} title="${esc(p.name)} (${esc(p.code)})">
        <div class="pos-card-top">
          <div class="pos-card-ico">${prodIcon(p.icon)}</div>
          ${badgeOrCat}
        </div>
        <div class="pos-card-name">${esc(p.name)}</div>
        <div class="pos-card-price">${rupiah(p.price)} <small>/ hari</small></div>
        <div class="pos-card-foot">
          <span class="pos-stock-txt ${stockCls}">${stockText}</span>
          <span class="pos-card-cat">${inCart > 0 ? 'Di kasir' : esc(p.code)}</span>
        </div>
      </button>`;
  }

  function renderPosGrid() {
    const q = state.posSearch.trim().toLowerCase();
    let list = activePosProducts().filter((p) => {
      if (state.posCategory !== 'all' && p.category !== state.posCategory) return false;
      if (q && !(p.name + ' ' + p.code + ' ' + p.category).toLowerCase().includes(q)) return false;
      return true;
    });
    if (!list.length) {
      $('posGrid').innerHTML = '<div class="empty-mini" style="grid-column:1/-1;background:#fff;border-radius:14px;">Produk tidak ditemukan atau tidak aktif. Coba kata kunci lain.</div>';
      return;
    }
    $('posGrid').innerHTML = list.map(posCardHTML).join('');
  }

  function posCartDetails() {
    const list = [];
    Object.keys(state.posCart).forEach((key) => {
      const p = findProduct(Number(key));
      const qty = state.posCart[key];
      if (p && p.active && qty > 0) list.push({ product: p, qty });
    });
    return list;
  }

  function computePosTotals() {
    const details = posCartDetails();
    const dateOk = calcDays(state.posStartDate, state.posEndDate);
    let dateError = '';
    if (!state.posStartDate || !state.posEndDate) dateError = 'Tanggal ambil dan kembali wajib diisi.';
    else if (dateOk <= 0) dateError = 'Tanggal kembali tidak boleh sebelum tanggal ambil.';
    else if (dateOk > 365) dateError = 'Durasi sewa maksimal 365 hari.';
    const daysOk = dateError === '';

    const daysForCalc = daysOk ? dateOk : 1;
    const subtotal = details.reduce((sum, d) => sum + d.product.price * d.qty * daysForCalc, 0);
    const discountExceeds = state.posDiscount > subtotal;
    const total = Math.max(0, subtotal - state.posDiscount) + state.posFee + state.posDeposit;
    const unitCount = details.reduce((sum, d) => sum + d.qty, 0);
    return { details, days: daysOk ? dateOk : 0, daysOk, dateError, subtotal, discountExceeds, total, unitCount };
  }

  function renderPosCart() {
    const details = posCartDetails();
    const wrap = $('posCartItems');
    if (!details.length) {
      wrap.innerHTML = `<div class="pos-empty">${ui('cart')}<br/>Keranjang kasir kosong<br/><small>Klik kartu produk di samping untuk menambahkan.</small></div>`;
    } else {
      const infoDays = Math.max(1, computePosTotals().days || 1);
      wrap.innerHTML = details.map(({ product: p, qty }) => `
        <div class="pci">
          <div>
            <div class="pci-name">${esc(p.name)}</div>
            <div class="pci-meta">${rupiah(p.price)}/hari × ${infoDays} hari</div>
            <div class="pci-sub">${rupiah(p.price * qty * infoDays)}</div>
          </div>
          <div class="pci-right">
            <div class="mini-stepper">
              <button type="button" data-pos-dec="${p.id}" aria-label="Kurangi ${esc(p.name)}">${ui('minus')}</button>
              <span>${qty}</span>
              <button type="button" data-pos-inc="${p.id}" ${qty >= p.stock ? 'disabled' : ''} aria-label="Tambah ${esc(p.name)}">${ui('plus')}</button>
            </div>
            <button type="button" class="link-btn" style="font-size:.68rem;" data-pos-remove="${p.id}">Hapus</button>
          </div>
        </div>`).join('');
    }
    renderPosTotals();
  }

  function renderPosTotals() {
    const info = computePosTotals();
    if (state.posPaidAuto) state.posAmountPaid = info.total;

    $('posItemCountBadge').textContent = String(info.unitCount);
    $('posDaysLabel').textContent = info.daysOk ? info.days + ' hari' : '— hari';
    const dateErrEl = $('posDateError');
    dateErrEl.hidden = info.daysOk;
    dateErrEl.textContent = info.dateError;

    $('posSubtotalText').textContent = rupiah(info.subtotal);
    $('posDiscountRow').hidden = !(state.posDiscount > 0);
    $('posDiscountText').textContent = '-' + rupiah(state.posDiscount);
    $('posFeeRow').hidden = !(state.posFee > 0);
    $('posFeeText').textContent = rupiah(state.posFee);
    $('posDepositRow').hidden = !(state.posDeposit > 0);
    $('posDepositText').textContent = rupiah(state.posDeposit);
    $('posTotalText').textContent = info.discountExceeds ? 'Diskon tidak valid' : rupiah(info.total);

    if (document.activeElement !== $('posAmountPaid')) {
      $('posAmountPaid').value = fmtNum(state.posAmountPaid);
    }

    const paidInput = $('posAmountPaid');
    paidInput.disabled = info.discountExceeds;
    const payLine = $('posPayStatusLine');
    const diff = state.posAmountPaid - info.total;
    if (info.discountExceeds) {
      payLine.className = 'pay-status-line warn';
      payLine.innerHTML = '<span>Diskon melebihi subtotal</span><strong>Perbaiki diskon</strong>';
    } else if (diff < 0) {
      payLine.className = 'pay-status-line warn';
      payLine.innerHTML = '<span>Sisa belum dibayar (DP)</span><strong>' + rupiah(Math.abs(diff)) + '</strong>';
    } else {
      payLine.className = 'pay-status-line ok';
      payLine.innerHTML = '<span>Kembalian</span><strong>' + rupiah(diff) + '</strong>';
    }

    document.querySelectorAll('#posPayMethods .pay-m').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-pay-method') === state.posMethod);
    });

    const btn = $('posSubmitBtn');
    btn.disabled = state.submittingPos || !info.details.length || !info.daysOk || info.discountExceeds;
    if (!state.submittingPos && !btn._submitOriginal) btn._submitOriginal = btn.innerHTML;
    if (!state.submittingPos && btn._submitOriginal && btn.getAttribute('data-busy') === '1') {
      btn.innerHTML = btn._submitOriginal;
      btn.setAttribute('data-busy', '0');
    }
  }

  function addPosItem(id) {
    const p = findProduct(id);
    if (!p || !p.active) return;
    const current = state.posCart[p.id] || 0;
    if (p.stock <= 0) {
      toast('Stok ' + p.name + ' sedang habis.', 'error');
      return;
    }
    if (current >= p.stock) {
      toast('Maksimal ' + p.stock + ' unit untuk ' + p.name + ' (sesuai stok tersedia).', 'info');
      return;
    }
    state.posCart[p.id] = current + 1;
    renderPosGrid();
    renderPosCart();
  }

  function changePosQty(id, delta) {
    const p = findProduct(id);
    if (!p) return;
    const current = state.posCart[id] || 0;
    const next = Math.max(0, Math.min(p.stock, current + delta));
    if (next <= 0) delete state.posCart[id];
    else state.posCart[id] = next;
    renderPosGrid();
    renderPosCart();
  }

  function resetPosAfterCheckout() {
    state.posCart = {};
    state.posDiscount = 0;
    state.posFee = 0;
    state.posDeposit = 0;
    state.posAmountPaid = 0;
    state.posPaidAuto = true;
    $('posDiscount').value = '0';
    $('posFee').value = '0';
    $('posDeposit').value = '0';
    $('posAmountPaid').value = '0';
    $('posCustomerName').value = '';
    $('posCustomerPhone').value = '';
    $('posNotes').value = '';
  }

  async function submitPos() {
    if (!state.loggedIn || state.submittingPos) return;
    const info = computePosTotals();
    if (!info.details.length) {
      toast('Pilih minimal satu produk untuk transaksi kasir.', 'info');
      $('posSearch').focus();
      return;
    }
    if (!info.daysOk) {
      toast(info.dateError || 'Periksa kembali tanggal sewa.', 'error');
      $('posStartDate').focus();
      return;
    }
    if (info.discountExceeds) {
      toast('Diskon tidak boleh melebihi subtotal belanja.', 'error');
      $('posDiscount').focus();
      return;
    }

    const phone = $('posCustomerPhone').value.trim();
    const digits = phone.replace(/\D/g, '');
    if (phone && (digits.length < 9 || digits.length > 16)) {
      toast('Nomor HP pelanggan tidak valid (isi minimal 9 angka atau kosongkan).', 'error');
      $('posCustomerPhone').focus();
      return;
    }

    const statusRadio = document.querySelector('input[name="posStatus"]:checked');
    const status = statusRadio ? statusRadio.value : 'confirmed';
    const name = $('posCustomerName').value.trim() || 'Pelanggan Umum';

    const btn = $('posSubmitBtn');
    btn._submitOriginal = btn.innerHTML;
    state.submittingPos = true;
    btn.setAttribute('data-busy', '1');
    btn.disabled = true;
    btn.innerHTML = 'Menyimpan transaksi...';

    try {
      const data = await api('pos_checkout', {
        method: 'POST',
        body: {
          customer_name: name,
          customer_phone: phone,
          start_date: state.posStartDate,
          end_date: state.posEndDate,
          payment_method: state.posMethod,
          amount_paid: state.posAmountPaid,
          discount: state.posDiscount,
          fee: state.posFee,
          deposit: state.posDeposit,
          status: status,
          notes: $('posNotes').value.trim(),
          items: info.details.map(({ product: p, qty }) => ({ product_id: p.id, qty: qty }))
        }
      });

      upsertTrxInList(data.transaction);
      resetPosAfterCheckout();
      renderPosCart();
      loadProducts(true);
      loadTransactions(true);
      toast('Transaksi berhasil disimpan (' + data.transaction.code + ').');

      openReceiptModal(data.transaction, 'pos', {
        customerUrl: data.wa_customer_url || null,
        storeUrl: data.wa_store_url || null
      });

      if ($('autoPrintCheck').checked) {
        setTimeout(() => printCurrentReceipt(), 500);
      }
    } catch (err) {
      toast(err.message || 'Transaksi gagal disimpan.', 'error');
      loadProducts(true);
    } finally {
      state.submittingPos = false;
      btn.removeAttribute('data-busy');
      btn.innerHTML = btn._submitOriginal || btn.innerHTML;
      renderPosTotals();
    }
  }


  function statusBadgeHTML(status) {
    const cls = status === 'completed' ? 'ok' : (status === 'cancelled' ? 'out' : 'low');
    return `<span class="stock-pill ${cls}">${esc(STATUS_LABELS[status] || status)}</span>`;
  }

  async function loadDashboard(quiet) {
    try {
      const data = await api('admin_dashboard');
      state.dash = data;
      if (data.stats && typeof data.stats.min_stock_alert !== 'undefined') {
        state.settings.min_stock_alert = Number(data.stats.min_stock_alert);
      }
      renderDashboard();
      renderNavBadges();
    } catch (err) {
      if (!quiet && state.tab === 'dashboard') toast(err.message || 'Gagal memuat dashboard.', 'error');
    }
  }

  function renderDashboard() {
    if (!state.dash) return;
    const s = state.dash.stats || {};
    $('dashStatsGrid').innerHTML = [
      { ico: 'cash', cls: 'orange', label: 'Omzet Hari Ini', val: rupiah(s.revenue_today), sub: fmtNum(s.count_today) + ' transaksi hari ini' },
      { ico: 'wallet', cls: '', label: 'Kas Masuk Hari Ini', val: rupiah(s.cash_in_today), sub: 'Total uang diterima hari ini' },
      { ico: 'chart', cls: 'blue', label: 'Omzet Bulan Ini', val: rupiah(s.revenue_month), sub: 'Bulan berjalan (non-batal)' },
      { ico: 'clock', cls: 'orange', label: 'Perlu Tindakan', val: fmtNum(s.pending_count), sub: fmtNum(s.confirmed_count) + ' pesanan sedang disewa' },
      { ico: 'box', cls: '', label: 'Unit Sedang Keluar', val: fmtNum(s.units_out) + ' unit', sub: 'Dari ' + fmtNum(s.total_stock) + ' total stok aktif' },
      { ico: 'alert', cls: 'red', label: 'Stok Menipis / Habis', val: fmtNum(s.low_stock_count) + ' produk', sub: 'Batas peringatan ≤ ' + minStockAlert() + ' unit' }
    ].map((c) => `
      <div class="stat-card">
        <div class="stat-ico ${c.cls}">${ui(c.ico)}</div>
        <div><small>${esc(c.label)}</small><strong>${esc(c.val)}</strong><em>${esc(c.sub)}</em></div>
      </div>`).join('');

    const chart = state.dash.chart || [];
    const maxVal = chart.reduce((m, row) => Math.max(m, Number(row.omzet || 0)), 0);
    $('dashChart').innerHTML = chart.length ? chart.map((row) => {
      const omzet = Number(row.omzet || 0);
      const pct = maxVal > 0 && omzet > 0 ? Math.max(6, Math.round((omzet / maxVal) * 100)) : 0;
      const lbl = String(row.label || formatDateShort(row.date)).split(' ');
      return `
        <div class="bar-col" title="${esc((row.date_label || row.label) + ': ' + rupiah(omzet) + ' (' + (row.count || 0) + ' transaksi)')}">
          <div class="bar-val">${omzet > 0 ? esc(compactRp(omzet).replace('Rp ', '')) : '-'}</div>
          <div class="bar-track"><div class="bar-fill ${pct === 0 ? 'zero' : ''}" style="height:${pct}%"></div></div>
          <div class="bar-lbl">${esc(lbl[0])}<small>${esc(lbl.slice(1).join(' ') || '')}</small></div>
        </div>`;
    }).join('') : '<div class="empty-mini" style="width:100%;">Belum ada data grafik.</div>';

    const lows = state.dash.low_stock || [];
    $('dashLowStock').innerHTML = lows.length ? lows.slice(0, 8).map((p) => `
      <div class="low-item">
        <div class="low-ico">${prodIcon(p.icon)}</div>
        <div><strong>${esc(p.name)}</strong><small>Sisa ${p.stock} unit • ${esc(p.code)}</small></div>
        <button type="button" class="btn btn-outline btn-sm" data-low-add="${p.id}">+ Stok</button>
      </div>`).join('') : '<div class="empty-mini">Semua stok produk aman. Tidak ada yang menyentuh batas minimum.</div>';

    const recent = (state.dash.recent_transactions || []).map((t) => {
      const full = state.trxMap.get(t.id) || t;
      return `
        <tr>
          <td class="trx-main"><strong>${esc(full.code)}</strong><small>${esc(full.created_at_label || full.created_at || '')}</small></td>
          <td class="trx-main"><strong>${esc(full.customer_name)}</strong><small>${full.source === 'pos' ? 'Kasir (POS)' : 'Website'}</small></td>
          <td><strong>${rupiah(full.total)}</strong></td>
          <td>${full.payment_status === 'paid' ? '<span class="pay-badge paid">Lunas</span>' : '<span class="pay-badge unpaid">' + rupiah(full.balance) + '</span>'}</td>
          <td>${statusBadgeHTML(full.status)}</td>
          <td>${quickActionsHTML(full, true)}</td>
        </tr>`;
    }).join('');
    $('dashRecentTrx').innerHTML = recent || '<tr><td colspan="6"><div class="empty-mini">Belum ada transaksi. Pesanan dari website dan kasir akan tampil di sini.</div></td></tr>';
  }

  function filteredProducts() {
    const q = state.prodSearch.trim().toLowerCase();
    const minA = minStockAlert();
    return state.products.filter((p) => {
      if (state.prodCatFilter !== 'all' && p.category !== state.prodCatFilter) return false;
      if (state.prodStockFilter === 'low' && !(p.active && p.stock > 0 && p.stock <= minA)) return false;
      if (state.prodStockFilter === 'out' && !(p.active && p.stock <= 0)) return false;
      if (state.prodStockFilter === 'inactive' && p.active) return false;
      if (q && !(p.name + ' ' + p.code + ' ' + p.category).toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function updateProdFilterOptions() {
    const cats = [];
    state.products.forEach((p) => { if (!cats.includes(p.category)) cats.push(p.category); });
    cats.sort((a, b) => a.localeCompare(b, 'id'));

    const prevCat = state.prodCatFilter;
    $('prodCatFilter').innerHTML = '<option value="all">Semua Kategori</option>' +
      cats.map((c) => '<option value="' + esc(c) + '">' + esc(c) + '</option>').join('');
    if (prevCat === 'all' || cats.includes(prevCat)) $('prodCatFilter').value = prevCat;
    else { state.prodCatFilter = 'all'; $('prodCatFilter').value = 'all'; }

    const prevHist = $('histProdFilter').value;
    $('histProdFilter').innerHTML = '<option value="">Semua Produk</option>' +
      state.products.map((p) => '<option value="' + p.id + '">' + esc(p.name + ' (' + p.code + ')') + '</option>').join('');
    if (state.products.some((p) => String(p.id) === prevHist)) $('histProdFilter').value = prevHist;

    $('categoryDatalist').innerHTML = cats.map((c) => '<option value="' + esc(c) + '"></option>').join('');
  }

  function stockPillFor(p) {
    if (!p.active) return '<span class="stock-pill out">Nonaktif</span>';
    if (p.stock <= 0) return '<span class="stock-pill out">Habis</span>';
    if (p.stock <= minStockAlert()) return `<span class="stock-pill low">Menipis</span>`;
    return '<span class="stock-pill ok">Aman</span>';
  }

  function stockCellInner(p) {
    return `
      <div class="stock-inline">
        <button type="button" data-stock-step="-1" data-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''} title="Kurangi 1 unit">${ui('minus')}</button>
        <input type="number" min="0" max="1000000" value="${p.stock}" data-stock-input="${p.id}" aria-label="Stok ${esc(p.name)}" />
        <button type="button" data-stock-step="1" data-id="${p.id}" title="Tambah 1 unit">${ui('plus')}</button>
      </div>
      <div style="margin-top:5px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
        ${stockPillFor(p)}
      </div>
      <button type="button" class="stock-adjust-link" data-stock-open="${p.id}">Stok masuk / opname</button>`;
  }

  function prodRowHTML(p) {
    return `
      <tr data-prod-row="${p.id}" class="${p.active ? '' : 'inactive-text'}">
        <td>
          <div class="p-cell">
            <div class="p-cell-ico">${prodIcon(p.icon)}</div>
            <div>
              <strong>${esc(p.name)}</strong>
              <small>${esc(p.code)}</small>
              <div>${p.badge ? `<span class="pkg-badge-mini">${esc(p.badge)}</span>` : ''}${p.featured ? ' <span class="pkg-badge-mini">Unggulan</span>' : ''}</div>
            </div>
          </div>
        </td>
        <td>${esc(p.category)}</td>
        <td><strong>${rupiah(p.price)}</strong></td>
        <td class="stock-col" data-stock-cell="${p.id}">${stockCellInner(p)}</td>
        <td>
          <label class="switch-label mini-only" title="${p.active ? 'Tampil di website & kasir (klik untuk nonaktifkan)' : 'Nonaktif (klik untuk tampilkan)'}">
            <input type="checkbox" data-prod-toggle="${p.id}" ${p.active ? 'checked' : ''} /><span class="switch-ui"></span><span>Aktif</span>
          </label>
        </td>
        <td>
          <div class="row-actions">
            <button type="button" class="icon-btn" data-prod-edit="${p.id}" title="Edit produk" aria-label="Edit produk">${ui('edit')}</button>
            <button type="button" class="icon-btn danger" data-prod-del="${p.id}" title="Hapus / arsipkan produk" aria-label="Hapus produk">${ui('trash')}</button>
          </div>
        </td>
      </tr>`;
  }

  function renderProdTable() {
    if (!$('prodTableBody')) return;
    const list = filteredProducts();
    if (!list.length) {
      $('prodTableBody').innerHTML = '<tr><td colspan="6"><div class="empty-mini">Tidak ada produk yang cocok dengan filter ini.</div></td></tr>';
    } else {
      $('prodTableBody').innerHTML = list.map(prodRowHTML).join('');
    }
    $('prodTableCount').textContent = list.length + ' dari ' + state.products.length + ' produk ditampilkan';
  }

  function refreshStockCell(id) {
    const p = findProduct(id);
    if (!p) return;
    const cell = document.querySelector('[data-stock-cell="' + id + '"]');
    if (!cell) return;
    const input = cell.querySelector('[data-stock-input]');
    if (input && document.activeElement !== input) {
      cell.innerHTML = stockCellInner(p);
    } else {
      const minusBtn = cell.querySelector('[data-stock-step="-1"]');
      if (minusBtn) minusBtn.disabled = p.stock <= 0;
      const pillWrap = cell.querySelector('div[style]');
      if (pillWrap) {
        const pill = pillWrap.querySelector('.stock-pill');
        if (pill) pill.outerHTML = stockPillFor(p);
      }
    }
  }

  function queueInlineStock(id, mode, value) {
    const p = findProduct(id);
    if (!p) return;
    const before = p.stock;
    let optimistic = before;
    if (mode === 'add') optimistic = before + value;
    else if (mode === 'subtract') optimistic = before - value;
    else optimistic = value;
    if (optimistic < 0) {
      toast('Stok tidak boleh minus. Stok tersedia saat ini: ' + before + ' unit.', 'error');
      refreshStockCell(id);
      return;
    }
    p.stock = optimistic;
    p.stock_status = optimistic <= 0 ? 'out' : (optimistic <= minStockAlert() ? 'low' : 'ok');
    refreshStockCell(id);
    renderPosGrid();
    renderPosCart();
    renderNavBadges();

    stockQueue = stockQueue.then(async () => {
      try {
        const data = await api('product_stock', { method: 'POST', body: { id: id, mode: mode, value: value, reason: 'Penyesuaian cepat tabel' } });
        if (data.product) applyProductUpdate(data.product);
        if (state.prodView === 'history') loadStockHistory();
        if (state.dash) loadDashboard(true);
      } catch (err) {
        toast('Gagal mengubah stok: ' + (err.message || 'kesalahan server'), 'error');
        await loadProducts(true);
      }
      refreshStockCell(id);
      renderPosGrid();
      renderNavBadges();
    });
  }

  function applyProductUpdate(updated) {
    if (!updated || !updated.id) return;
    const idx = state.products.findIndex((p) => p.id === updated.id);
    if (idx >= 0) state.products[idx] = updated;
    else state.products.push(updated);
    renderProdTable();
    renderPosCategories();
    renderPosGrid();
    renderPosCart();
    updateProdFilterOptions();
    renderNavBadges();
  }

  function setProdView(view) {
    state.prodView = view === 'history' ? 'history' : 'table';
    $('prodViewTableBtn').classList.toggle('active', state.prodView === 'table');
    $('prodViewHistoryBtn').classList.toggle('active', state.prodView === 'history');
    $('prodTableView').hidden = state.prodView !== 'table';
    $('prodHistoryView').hidden = state.prodView !== 'history';
    if (state.prodView === 'table') renderProdTable();
    else loadStockHistory();
  }

  function openStockModal(id, presetMode, presetValue) {
    const p = findProduct(id);
    if (!p) return;
    state.stockTargetId = p.id;
    $('smProductName').textContent = p.name;
    $('smProductCode').textContent = p.code + ' • ' + p.category;
    $('smCurrentStock').textContent = String(p.stock);
    const mode = presetMode || 'add';
    const radio = document.querySelector('input[name="smMode"][value="' + mode + '"]');
    if (radio) radio.checked = true;
    $('smValue').value = String(presetValue !== undefined ? presetValue : 1);
    $('smReason').value = '';
    updateStockPreview();
    openModal('stockModal');
    setTimeout(() => $('smValue').focus(), 60);
  }

  function updateStockPreview() {
    const p = findProduct(state.stockTargetId);
    if (!p) return;
    const mode = (document.querySelector('input[name="smMode"]:checked') || {}).value || 'add';
    const val = Math.max(0, parseInt($('smValue').value, 10) || 0);
    let after = p.stock;
    if (mode === 'add') after = p.stock + val;
    else if (mode === 'subtract') after = p.stock - val;
    else after = val;
    const delta = after - p.stock;
    const invalid = after < 0 || (mode !== 'set' && val <= 0);

    $('smPreview').className = 'sm-preview' + (invalid ? ' error' : '');
    $('smPreview').innerHTML = `
      <div><span>Stok saat ini</span><strong>${p.stock} unit</strong></div>
      <div><span>Perubahan</span><strong class="${delta < 0 ? 'delta-neg' : 'delta-pos'}">${delta > 0 ? '+' : ''}${delta} unit</strong></div>
      <div><span>Stok akhir</span><strong>${after} unit</strong></div>
      ${invalid ? '<div style="font-weight:600;">' + (after < 0 ? 'Stok akhir tidak boleh minus.' : 'Isi jumlah unit minimal 1.') + '</div>' : ''}`;
    $('smSubmitBtn').disabled = invalid;

    const placeholders = {
      add: 'Contoh: Restock barang baru datang',
      subtract: 'Contoh: Tenda sobek / kompor rusak',
      set: 'Contoh: Hasil stok opname fisik toko'
    };
    $('smReason').placeholder = placeholders[mode] || 'Alasan penyesuaian stok';
  }

  async function handleStockSubmit(e) {
    e.preventDefault();
    const p = findProduct(state.stockTargetId);
    if (!p) return;
    const mode = (document.querySelector('input[name="smMode"]:checked') || {}).value || 'add';
    const value = Math.max(0, parseInt($('smValue').value, 10) || 0);
    const reason = $('smReason').value.trim();
    const btn = $('smSubmitBtn');
    btn.disabled = true;
    try {
      const data = await api('product_stock', { method: 'POST', body: { id: p.id, mode: mode, value: value, reason: reason } });
      if (data.product) applyProductUpdate(data.product);
      else await loadProducts(true);
      closeModal('stockModal', 'saved');
      toast(data.message || 'Stok berhasil diperbarui.');
      if (state.prodView === 'history') loadStockHistory();
      loadDashboard(true);
    } catch (err) {
      toast(err.message || 'Gagal menyimpan stok.', 'error');
    } finally {
      btn.disabled = false;
      updateStockPreview();
    }
  }

  function renderIconPicker(selected) {
    $('pfIconValue').value = selected || 'tent';
    $('pfIconGrid').innerHTML = icons.productList.map((item) => `
      <button type="button" class="icon-opt ${item.key === (selected || 'tent') ? 'active' : ''}" data-pick-icon="${esc(item.key)}">
        ${prodIcon(item.key)}<span>${esc(item.label)}</span>
      </button>`).join('');
  }

  function openProductModal(id) {
    const p = id ? findProduct(id) : null;
    $('pfModalTitle').textContent = p ? 'Edit Produk: ' + p.name : 'Tambah Produk Baru';
    $('pfId').value = p ? String(p.id) : '';
    $('pfName').value = p ? p.name : '';
    $('pfCode').value = p ? p.code : '';
    $('pfCategory').value = p ? p.category : 'Tenda';
    $('pfPrice').value = fmtNum(p ? p.price : 25000);
    $('pfStock').value = String(p ? p.stock : 5);
    $('pfBadge').value = p ? (p.badge || '') : '';
    $('pfSortOrder').value = String(p ? p.sort_order : ((state.products.reduce((m, x) => Math.max(m, x.sort_order), 0) || 0) + 10));
    $('pfDescription').value = p ? (p.description || '') : '';
    $('pfFeatures').value = p && Array.isArray(p.features) ? p.features.join('\n') : '';
    $('pfFeatured').checked = p ? !!p.featured : false;
    $('pfActive').checked = p ? !!p.active : true;
    renderIconPicker(p ? p.icon : 'tent');
    openModal('productModal');
    setTimeout(() => $('pfName').focus(), 60);
  }

  async function handleProductSubmit(e) {
    e.preventDefault();
    const idVal = $('pfId').value;
    const name = $('pfName').value.trim();
    const category = $('pfCategory').value.trim();
    const price = parseMoney($('pfPrice').value);
    const stock = Math.max(0, parseInt($('pfStock').value, 10) || 0);

    if (!name) { toast('Nama produk wajib diisi.', 'error'); $('pfName').focus(); return; }
    if (!category) { toast('Kategori produk wajib diisi.', 'error'); $('pfCategory').focus(); return; }
    if (price <= 0) { toast('Harga sewa per hari harus lebih dari Rp 0.', 'error'); $('pfPrice').focus(); return; }

    const features = $('pfFeatures').value.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 20);
    const body = {
      name: name,
      code: $('pfCode').value.trim().toUpperCase(),
      category: category,
      price: price,
      stock: stock,
      icon: $('pfIconValue').value || 'tent',
      badge: $('pfBadge').value.trim(),
      featured: $('pfFeatured').checked,
      active: $('pfActive').checked,
      sort_order: Math.max(0, parseInt($('pfSortOrder').value, 10) || 0),
      description: $('pfDescription').value.trim(),
      features: features
    };
    if (idVal) body.id = Number(idVal);

    const btn = $('pfSubmitBtn');
    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
    try {
      const data = await api('product_save', { method: 'POST', body: body });
      closeModal('productModal', 'saved');
      await loadProducts(true);
      loadDashboard(true);
      toast(data.message || (idVal ? 'Produk diperbarui.' : 'Produk baru berhasil ditambahkan.'));
    } catch (err) {
      toast(err.message || 'Gagal menyimpan produk.', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  }

  async function toggleProductActive(id, active, checkboxEl) {
    try {
      const data = await api('product_toggle', { method: 'POST', body: { id: id, active: active } });
      if (data.product) applyProductUpdate(data.product);
      else await loadProducts(true);
      toast(data.message || (active ? 'Produk ditampilkan.' : 'Produk dinonaktifkan.'));
    } catch (err) {
      if (checkboxEl) checkboxEl.checked = !active;
      toast(err.message || 'Gagal mengubah status produk.', 'error');
    }
  }

  async function deleteProductPrompt(id) {
    const p = findProduct(id);
    if (!p) return;
    const ok = await showConfirm({
      title: 'Hapus / Arsipkan Produk?',
      message: 'Apakah Anda yakin ingin menghapus "' + p.name + '"? Jika produk sudah pernah tercatat di transaksi, sistem akan mengarsipkannya (menghilangkannya dari katalog & kasir) agar riwayat transaksi tetap aman.',
      okText: 'Ya, Hapus',
      danger: true
    });
    if (!ok) return;
    try {
      const data = await api('product_delete', { method: 'POST', body: { id: id } });
      if (data.archived) {
        const local = findProduct(id);
        if (local) local.active = false;
      } else {
        state.products = state.products.filter((x) => x.id !== id);
      }
      delete state.posCart[id];
      renderProdTable();
      renderPosGrid();
      renderPosCart();
      updateProdFilterOptions();
      renderNavBadges();
      loadDashboard(true);
      toast(data.message || 'Produk dihapus.');
    } catch (err) {
      toast(err.message || 'Gagal menghapus produk.', 'error');
    }
  }

  async function loadStockHistory() {
    const body = $('prodHistoryBody');
    body.innerHTML = '<tr><td colspan="6"><div class="empty-mini">Memuat riwayat stok...</div></td></tr>';
    try {
      const pid = $('histProdFilter').value;
      const params = { limit: 200 };
      if (pid) params.product_id = Number(pid);
      const data = await api('stock_movements', { method: 'GET', params: params });
      const rows = data.movements || [];
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="6"><div class="empty-mini">Belum ada riwayat perubahan stok untuk pilihan ini.</div></td></tr>';
        return;
      }
      body.innerHTML = rows.map((m) => {
        const qty = Number(m.change_qty || 0);
        return `
          <tr>
            <td style="white-space:nowrap;font-size:.78rem;">${esc(m.created_at_label || m.created_at || '')}</td>
            <td><strong>${esc(m.product_name)}</strong></td>
            <td><span class="${qty < 0 ? 'delta-neg' : 'delta-pos'}">${qty > 0 ? '+' : ''}${qty}</span></td>
            <td style="font-size:.8rem;white-space:nowrap;">${m.stock_before} &rarr; <strong>${m.stock_after}</strong></td>
            <td style="font-size:.8rem;"><span class="movement-pill">${esc(MOVE_TYPE_LABELS[m.type] || m.type)}</span>${esc(m.reason || '-')}${m.reference ? `<small style="display:block;color:var(--muted);margin-top:2px;">Ref: ${esc(m.reference)}</small>` : ''}</td>
            <td style="font-size:.8rem;">${esc(m.admin_username || 'Sistem')}</td>
          </tr>`;
      }).join('');
    } catch (err) {
      body.innerHTML = '<tr><td colspan="6"><div class="empty-mini">' + esc(err.message || 'Gagal memuat riwayat stok.') + '</div></td></tr>';
    }
  }

  function downloadCsv(filename, headers, rows) {
    const escapeCell = (v) => {
      const s = String(v === null || v === undefined ? '' : v);
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const lines = [headers.map(escapeCell).join(',')].concat(
      rows.map((r) => r.map(escapeCell).join(','))
    );
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 500);
  }

  function exportProductsCsv() {
    const list = filteredProducts();
    if (!list.length) { toast('Tidak ada data produk untuk diexport sesuai filter.', 'info'); return; }
    const rows = list.map((p) => [
      p.code, p.name, p.category, p.price, p.stock, p.active ? 'Aktif' : 'Nonaktif',
      p.badge || '', p.featured ? 'Ya' : 'Tidak',
      Array.isArray(p.features) ? p.features.join(' | ') : '', p.description || ''
    ]);
    downloadCsv('stok-produk-kolono-' + todayLocalISO() + '.csv',
      ['Kode SKU', 'Nama Produk', 'Kategori', 'Harga per Hari (Rp)', 'Stok Tersedia', 'Status Tampil', 'Badge', 'Unggulan', 'Isi Paket / Fitur', 'Deskripsi'], rows);
    toast(list.length + ' baris data produk diexport ke CSV.');
  }


  function upsertTrxInList(trx) {
    if (!trx || !trx.id) return;
    const full = Object.assign({}, trx);
    state.trxMap.set(full.id, full);
    const idx = state.trx.findIndex((t) => t.id === full.id);
    if (idx >= 0) state.trx.splice(idx, 1, full);
    else state.trx.unshift(full);
    state.trx.sort((a, b) => Number(b.id) - Number(a.id));
  }

  function trxById(id) {
    const key = Number(id);
    if (state.trxMap.has(key)) return state.trxMap.get(key);
    return state.trx.find((t) => t.id === key) || null;
  }

  async function loadTransactions(quiet) {
    try {
      const data = await api('admin_transactions');
      state.trx = data.transactions || [];
      state.trxLoaded = true;
      state.trxMap = new Map(state.trx.map((t) => [t.id, t]));
      renderTrxTable();
      renderNavBadges();
      if (state.tab === 'dashboard' && state.dash) renderDashboard();
    } catch (err) {
      if (!quiet) toast(err.message || 'Gagal memuat daftar transaksi.', 'error');
    }
  }

  function filteredTransactions() {
    const q = state.trxSearch.trim().toLowerCase();
    return state.trx.filter((t) => {
      if (state.trxStatusFilter !== 'all' && t.status !== state.trxStatusFilter) return false;
      if (state.trxSourceFilter !== 'all' && t.source !== state.trxSourceFilter) return false;
      if (state.trxDateFilter) {
        const createdDate = String(t.created_at || '').slice(0, 10);
        if (createdDate !== state.trxDateFilter) return false;
      }
      if (q) {
        const itemNames = (t.items || []).map((it) => it.product_name).join(' ');
        const hay = (t.code + ' ' + t.customer_name + ' ' + (t.customer_phone || '') + ' ' + itemNames).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function statusSelectHTML(t) {
    const opts = [
      ['pending', 'Menunggu Konfirmasi'],
      ['confirmed', 'Sedang Disewa'],
      ['completed', 'Selesai'],
      ['cancelled', 'Dibatalkan']
    ].map(([val, lbl]) => `<option value="${val}" ${t.status === val ? 'selected' : ''}>${lbl}</option>`).join('');
    return `<select class="status-select st-${esc(t.status)}" data-trx-status-select="${t.id}" aria-label="Status pesanan ${esc(t.code)}">${opts}</select>`;
  }

  function quickActionsHTML(t, compact) {
    const buttons = [`<button type="button" class="icon-btn" data-trx-receipt="${t.id}" title="Lihat & Cetak Struk" aria-label="Struk">${ui('receipt')}</button>`];
    if (t.status === 'pending') {
      buttons.push(`<button type="button" class="btn btn-primary btn-sm" data-trx-confirm="${t.id}" title="Konfirmasi pesanan">${compact ? 'Konfirmasi' : 'Konfirmasi'}</button>`);
    }
    if (t.status === 'confirmed') {
      buttons.push(`<button type="button" class="btn btn-dark btn-sm" data-trx-finish="${t.id}" title="Selesaikan penyewaan & kembalikan stok">Selesai</button>`);
    }
    if (t.status !== 'cancelled' && t.amount_paid < t.total) {
      buttons.push(`<button type="button" class="icon-btn" style="color:var(--green-700);background:var(--green-100);" data-trx-pay="${t.id}" title="Catat pembayaran / pelunasan" aria-label="Pembayaran">${ui('cash')}</button>`);
    }
    return '<div class="row-actions">' + buttons.join('') + '</div>';
  }

  function renderTrxTable() {
    const body = $('trxTableBody');
    if (!body) return;
    const list = filteredTransactions();
    if (!state.trxLoaded) {
      body.innerHTML = '<tr><td colspan="5"><div class="empty-mini">Memuat transaksi...</div></td></tr>';
      return;
    }
    if (!list.length) {
      body.innerHTML = '<tr><td colspan="5"><div class="empty-mini">Tidak ada transaksi yang cocok dengan filter.</div></td></tr>';
    } else {
      body.innerHTML = list.map((t) => {
        const itemSummary = (t.items || []).map((it) => it.qty + '× ' + it.product_name).join(', ');
        const payBadge = t.payment_status === 'paid'
          ? '<span class="pay-badge paid">Lunas</span>'
          : (t.status === 'cancelled' ? '<span class="pay-badge unpaid">Batal</span>' : `<span class="pay-badge unpaid">Sisa ${rupiah(t.balance)}</span>`);
        return `
          <tr>
            <td class="trx-main">
              <strong>${esc(t.code)}</strong>
              <div style="margin:4px 0;"><span class="src-badge ${t.source === 'pos' ? 'pos' : 'online'}">${t.source === 'pos' ? 'Kasir POS' : 'Website'}</span></div>
              <small>${esc(t.created_at_label || t.created_at || '')}</small>
            </td>
            <td class="trx-main">
              <strong>${esc(t.customer_name)}</strong>
              <small>${t.customer_phone ? esc(t.customer_phone) : 'Tanpa No. HP'} • ${esc(t.payment_method_label || METHOD_LABELS[t.payment_method] || '')}</small>
              <small style="color:var(--green-700);font-weight:600;">${esc(t.start_date_label || formatDateShort(t.start_date))} &rarr; ${esc(t.end_date_label || formatDateShort(t.end_date))} (${esc(t.days)} hari)</small>
              <small title="${esc(itemSummary)}">${esc(itemSummary.length > 60 ? itemSummary.slice(0, 57) + '...' : itemSummary)}</small>
            </td>
            <td class="trx-main">
              <strong>${rupiah(t.total)}</strong>
              ${payBadge}
              <small>Dibayar: ${rupiah(t.amount_paid)}</small>
            </td>
            <td>
              ${statusSelectHTML(t)}
              <small style="display:block;margin-top:4px;font-size:.68rem;color:var(--muted);">${t.stock_released ? 'Stok sudah dikembalikan' : 'Stok sedang ditahan'}</small>
            </td>
            <td>${quickActionsHTML(t, false)}</td>
          </tr>`;
      }).join('');
    }

    const totalValue = list.filter((t) => t.status !== 'cancelled').reduce((s, t) => s + t.total, 0);
    const paidValue = list.filter((t) => t.status !== 'cancelled').reduce((s, t) => s + t.amount_paid, 0);
    $('trxFilterSummary').textContent = list.length + ' transaksi ditampilkan • Nilai sewa: ' + rupiah(totalValue) + ' • Dibayar: ' + rupiah(paidValue);
  }

  function handleUpdatedTrx(trx, message, alsoReloadProducts) {
    upsertTrxInList(trx);
    renderTrxTable();
    renderNavBadges();
    if (state.dash) loadDashboard(true);
    else if (message) { }
    if (alsoReloadProducts !== false) loadProducts(true);
    if (message) toast(message);
  }

  async function changeTrxStatus(id, newStatus, selectEl) {
    const t = trxById(id);
    if (!t || t.status === newStatus) return;
    const oldStatus = t.status;

    const needsConfirm = newStatus === 'cancelled'
      || newStatus === 'completed'
      || t.stock_released
      || (oldStatus === 'completed' && newStatus === 'pending');

    if (needsConfirm) {
      let msg = 'Ubah status pesanan ' + t.code + ' dari "' + (STATUS_LABELS[oldStatus] || oldStatus) + '" menjadi "' + (STATUS_LABELS[newStatus] || newStatus) + '"?';
      if (newStatus === 'cancelled') msg += ' Stok barang akan dikembalikan ke gudang.';
      else if (newStatus === 'completed') msg += ' Barang dianggap sudah kembali dan stok akan dikembalikan ke gudang.';
      else if (t.stock_released) msg += ' Status ini aktif kembali, sehingga stok akan dipotong lagi. Pastikan stok mencukupi.';

      const ok = await showConfirm({
        title: 'Ubah Status Pesanan?',
        message: msg,
        okText: 'Ya, Ubah Status',
        danger: newStatus === 'cancelled'
      });
      if (!ok) {
        if (selectEl) { selectEl.value = oldStatus; selectEl.className = 'status-select st-' + oldStatus; }
        renderTrxTable();
        return;
      }
    }

    try {
      const data = await api('transaction_status', { method: 'POST', body: { id: t.id, status: newStatus } });
      handleUpdatedTrx(data.transaction, data.message || 'Status pesanan diperbarui.', true);
    } catch (err) {
      toast(err.message || 'Gagal mengubah status pesanan.', 'error');
      renderTrxTable();
      if (selectEl) { selectEl.value = oldStatus; selectEl.className = 'status-select st-' + oldStatus; }
    }
  }

  async function finishTrxQuick(id) {
    const t = trxById(id);
    if (!t) return;
    const needPay = t.amount_paid < t.total;
    const ok = await showConfirm({
      title: 'Tandai Pesanan Selesai?',
      message: 'Pesanan ' + t.code + ' akan ditandai selesai dan stok dikembalikan ke gudang.'
        + (needPay ? ' Sisa tagihan ' + rupiah(t.total - t.amount_paid) + ' akan dicatat lunas dibayar dengan metode ' + (METHOD_LABELS[t.payment_method] || t.payment_method) + '.' : ''),
      okText: needPay ? 'Lunasi & Selesaikan' : 'Selesaikan Pesanan'
    });
    if (!ok) return;

    try {
      if (needPay) {
        await api('transaction_payment', {
          method: 'POST',
          body: {
            id: t.id,
            payment_method: t.payment_method || 'cash',
            amount_paid: t.total,
            discount: t.discount,
            fee: t.fee,
            deposit: t.deposit,
            notes: t.notes || ''
          }
        });
      }
      const data = await api('transaction_status', { method: 'POST', body: { id: t.id, status: 'completed' } });
      handleUpdatedTrx(data.transaction, data.message || 'Pesanan selesai & stok dikembalikan.', true);
    } catch (err) {
      toast(err.message || 'Gagal menyelesaikan pesanan.', 'error');
      loadTransactions(true);
      loadProducts(true);
    }
  }

  function paymentCalc() {
    const t = trxById(state.paymentTargetId);
    if (!t) return null;
    const discount = parseMoney($('pmDiscount').value);
    const fee = parseMoney($('pmFee').value);
    const deposit = parseMoney($('pmDeposit').value);
    const paid = parseMoney($('pmAmountPaid').value);
    const discountExceeds = discount > t.subtotal;
    const total = Math.max(0, t.subtotal - discount) + fee + deposit;
    const diff = paid - total;
    return { t, discount, fee, deposit, paid, discountExceeds, total, diff };
  }

  function renderPaymentPreview() {
    const info = paymentCalc();
    if (!info) return;
    const { t } = info;
    $('payModalSummary').innerHTML = `
      <div class="p-title">${esc(t.code)} • ${esc(t.customer_name)}</div>
      <div class="row"><span>Jadwal sewa</span><span>${esc(t.start_date_label || formatDateShort(t.start_date))} – ${esc(t.end_date_label || formatDateShort(t.end_date))} (${esc(t.days)} hari)</span></div>
      <div class="row"><span>Subtotal barang</span><span>${rupiah(t.subtotal)}</span></div>
      <div class="row"><span>Dibayar sebelumnya</span><span>${rupiah(t.amount_paid)}</span></div>
      <div class="row"><span>Status pesanan</span><span>${esc(STATUS_LABELS[t.status] || t.status)}</span></div>`;

    const payState = info.paid >= info.total ? 'LUNAS' : (info.paid > 0 ? 'DP / Belum Lunas' : 'Belum Dibayar');
    $('pmPreview').className = 'sm-preview' + (info.discountExceeds ? ' error' : '');
    $('pmPreview').innerHTML = `
      <div><span>Total tagihan baru</span><strong>${rupiah(info.total)}</strong></div>
      <div><span>Uang diterima</span><strong>${rupiah(info.paid)}</strong></div>
      ${info.diff >= 0
        ? '<div><span>Kembalian</span><strong class="delta-pos">' + rupiah(info.diff) + '</strong></div>'
        : '<div><span>Sisa tagihan (DP)</span><strong class="delta-neg">' + rupiah(Math.abs(info.diff)) + '</strong></div>'}
      <div><span>Status pembayaran</span><strong>${payState}</strong></div>
      ${info.discountExceeds ? '<div style="font-weight:600;">Diskon melebihi subtotal barang!</div>' : ''}`;
    $('pmSubmitBtn').disabled = info.discountExceeds;
  }

  function openPaymentModal(id) {
    const t = trxById(id);
    if (!t) { toast('Data transaksi belum tersedia. Muat ulang terlebih dahulu.', 'error'); return; }
    state.paymentTargetId = t.id;
    $('pmTitle').textContent = 'Pembayaran • ' + t.code;
    $('pmMethod').value = t.payment_method || 'cash';
    $('pmAmountPaid').value = fmtNum(t.amount_paid);
    $('pmDiscount').value = fmtNum(t.discount || 0);
    $('pmFee').value = fmtNum(t.fee || 0);
    $('pmDeposit').value = fmtNum(t.deposit || 0);
    $('pmNotes').value = t.notes || '';
    renderPaymentPreview();
    openModal('paymentModal');
    setTimeout(() => { try { $('pmAmountPaid').focus(); $('pmAmountPaid').select(); } catch (e) { } }, 60);
  }

  async function handlePaymentSubmit(e) {
    e.preventDefault();
    const info = paymentCalc();
    if (!info) return;
    if (info.discountExceeds) { toast('Diskon tidak boleh melebihi subtotal.', 'error'); return; }

    const btn = $('pmSubmitBtn');
    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
    try {
      const data = await api('transaction_payment', {
        method: 'POST',
        body: {
          id: info.t.id,
          payment_method: $('pmMethod').value,
          amount_paid: info.paid,
          discount: info.discount,
          fee: info.fee,
          deposit: info.deposit,
          notes: $('pmNotes').value.trim()
        }
      });
      closeModal('paymentModal', 'saved');
      handleUpdatedTrx(data.transaction, data.message || 'Pembayaran disimpan.', false);
    } catch (err) {
      toast(err.message || 'Gagal menyimpan pembayaran.', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
      renderPaymentPreview();
    }
  }

  function lineDivider() {
    return '--------------------------------';
  }

  function buildWaText(trx) {
    const storeName = state.settings.store_name || 'Kolono Camp Adventure';
    const lines = [];
    lines.push('*' + storeName + '*');
    lines.push(lineDivider());
    lines.push('Kode Pesanan: *' + trx.code + '*');
    lines.push('Status: ' + (STATUS_LABELS[trx.status] || trx.status || trx.status_label));
    lines.push('Sumber: ' + (trx.source === 'pos' ? 'Kasir / Datang Langsung' : 'Booking Website'));
    lines.push(lineDivider());
    lines.push('Nama: ' + (trx.customer_name || '-'));
    if (trx.customer_phone) lines.push('No. HP: ' + trx.customer_phone);
    lines.push('Tanggal Ambil: ' + (trx.start_date_label || formatDateShort(trx.start_date)));
    lines.push('Tanggal Kembali: ' + (trx.end_date_label || formatDateShort(trx.end_date)));
    lines.push('Durasi: ' + trx.days + ' hari');
    lines.push(lineDivider());
    lines.push('*RINCIAN SEWA:*');
    (trx.items || []).forEach((it, idx) => {
      lines.push((idx + 1) + '. ' + it.product_name);
      lines.push('   ' + it.qty + ' unit x ' + rupiah(it.price) + '/hari x ' + trx.days + ' hari = ' + rupiah(it.subtotal));
    });
    lines.push(lineDivider());
    lines.push('Subtotal: ' + rupiah(trx.subtotal));
    if (trx.discount > 0) lines.push('Diskon: -' + rupiah(trx.discount));
    if (trx.fee > 0) lines.push('Biaya Tambahan: ' + rupiah(trx.fee));
    if (trx.deposit > 0) lines.push('Uang Jaminan (Deposit): ' + rupiah(trx.deposit));
    lines.push('*TOTAL SEWA: ' + rupiah(trx.total) + '*');
    lines.push('Metode Bayar: ' + (trx.payment_method_label || METHOD_LABELS[trx.payment_method] || trx.payment_method));
    lines.push('Sudah Dibayar: ' + rupiah(trx.amount_paid));
    if (trx.balance > 0) lines.push('Sisa Tagihan: *' + rupiah(trx.balance) + '*');
    if (trx.payment_status === 'paid' && trx.change_amount > 0) lines.push('Kembalian: ' + rupiah(trx.change_amount));
    lines.push('Status Bayar: ' + (trx.payment_status === 'paid' ? '*LUNAS*' : 'BELUM LUNAS'));
    if (trx.notes) {
      lines.push(lineDivider());
      lines.push('Catatan: ' + trx.notes);
    }
    lines.push(lineDivider());
    lines.push(state.settings.receipt_footer || 'Terima kasih telah mempercayai layanan kami.');
    return lines.join('\n');
  }

  function waUrlFor(phone, text) {
    const clean = normalizePhoneLocal(phone);
    return 'https://wa.me/' + clean + '?text=' + encodeURIComponent(text);
  }

  function buildReceiptHTML(trx) {
    const methodLabel = trx.payment_method_label || METHOD_LABELS[trx.payment_method] || trx.payment_method;
    const payLabel = trx.payment_status === 'paid'
      ? 'LUNAS'
      : (trx.amount_paid > 0 ? 'DP ' + rupiah(trx.amount_paid) : 'BELUM LUNAS');
    const waText = formatPhoneDisplay(state.settings.wa_number) || state.settings.wa_number || '';
    const dateLbl = (iso, label) => esc(label || formatDateShort(iso));
    return `
      <div class="receipt-doc">
        <div class="receipt-doc-center">
          <img src="logo-kolono.png" alt="" class="receipt-logo" />
          <div class="receipt-store">${esc(state.settings.store_name || 'Kolono Camp Adventure')}</div>
          ${state.settings.store_address ? `<div class="receipt-muted">${esc(state.settings.store_address)}</div>` : ''}
          ${waText ? `<div class="receipt-muted">WA: ${esc(waText)}</div>` : ''}
          ${state.settings.store_hours ? `<div class="receipt-muted">${esc(state.settings.store_hours)}</div>` : ''}
        </div>
        <div class="receipt-div"></div>
        <div class="receipt-row"><span>Kode Pesanan</span><span><strong>${esc(trx.code)}</strong></span></div>
        <div class="receipt-row"><span>Dibuat</span><span>${esc(trx.created_at_label || String(trx.created_at || '').slice(0, 16))}</span></div>
        <div class="receipt-row"><span>Sumber</span><span>${trx.source === 'pos' ? 'Kasir (POS)' : 'Booking Online'}</span></div>
        <div class="receipt-row"><span>Pelanggan</span><span>${esc(trx.customer_name)}</span></div>
        ${trx.customer_phone ? `<div class="receipt-row"><span>No. HP</span><span>${esc(trx.customer_phone)}</span></div>` : ''}
        <div class="receipt-div"></div>
        <div class="receipt-row"><span>Tanggal Ambil</span><span>${dateLbl(trx.start_date, trx.start_date_label)}</span></div>
        <div class="receipt-row"><span>Tanggal Kembali</span><span>${dateLbl(trx.end_date, trx.end_date_label)}</span></div>
        <div class="receipt-row"><span>Durasi Sewa</span><span><strong>${esc(trx.days)} hari</strong></span></div>
        <div class="receipt-div"></div>
        ${(trx.items || []).map((it) => `
          <div class="receipt-item">
            <div class="receipt-item-top"><span>${esc(it.product_name)}</span><span>${rupiah(it.subtotal)}</span></div>
            <div class="receipt-muted">${it.qty} unit x ${rupiah(it.price)} x ${trx.days} hari</div>
          </div>`).join('')}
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
          <div class="receipt-badge">Status: ${esc(STATUS_LABELS[trx.status] || trx.status_label || '')} | ${esc(payLabel)}</div>
          ${trx.notes ? `<p class="receipt-footer-text" style="text-align:left;margin-top:10px;">Catatan: ${esc(trx.notes)}</p>` : ''}
          <p class="receipt-footer-text">${esc(state.settings.receipt_footer || 'Terima kasih telah menyewa di Kolono Camp Adventure.')}</p>
        </div>
      </div>`;
  }

  function openReceiptModal(trx, mode, urls) {
    state.receiptTrx = trx;
    state.receiptMode = mode === 'pos' ? 'pos' : 'view';
    upsertTrxInList(trx);

    const text = buildWaText(trx);
    state.receiptWaText = text;
    const storePhone = state.settings.wa_number || '6282260069725';
    const storeUrl = (urls && urls.storeUrl) || waUrlFor(storePhone, text);
    const customerUrl = trx.customer_phone
      ? ((urls && urls.customerUrl) || waUrlFor(trx.customer_phone, text))
      : null;

    $('receiptModalTitle').textContent = (state.receiptMode === 'pos' ? 'Transaksi Berhasil • ' : 'Struk Pesanan • ') + trx.code;
    const banner = state.receiptMode === 'pos' ? `
      <div class="pos-success-banner">
        <div class="ss-ico">${ui('checkCircle')}</div>
        <div><h4>Pembayaran Berhasil Dicatat</h4><p>${esc(STATUS_LABELS[trx.status] || '')} • Kode ${esc(trx.code)}</p></div>
        <div class="ss-amount"><small>Total Tagihan</small><strong>${rupiah(trx.total)}</strong></div>
      </div>` : '';

    $('receiptModalBody').innerHTML = banner + buildReceiptHTML(trx);
    $('receiptNormalFoot').hidden = state.receiptMode !== 'view';
    $('receiptPosFoot').hidden = state.receiptMode !== 'pos';

    if (customerUrl) {
      $('receiptWaCustomerBtn').href = customerUrl;
      $('receiptWaCustomerBtn').hidden = false;
      $('posReceiptWaBtn').href = customerUrl;
    } else {
      $('receiptWaCustomerBtn').hidden = true;
      $('posReceiptWaBtn').href = storeUrl;
    }
    $('receiptWaStoreBtn').href = storeUrl;

    openModal('receiptModal', () => {
      if (state.receiptMode === 'pos') {
        setTimeout(() => { try { $('posSearch').focus(); } catch (e) { } }, 100);
      }
    });
  }

  function printCurrentReceipt() {
    if (!state.receiptTrx) return;
    $('printArea').innerHTML = buildReceiptHTML(state.receiptTrx);
    setTimeout(() => { window.print(); }, 80);
  }

  function exportTransactionsCsv() {
    const list = filteredTransactions();
    if (!list.length) { toast('Tidak ada transaksi untuk diexport sesuai filter.', 'info'); return; }
    const rows = list.map((t) => [
      t.code, t.source === 'pos' ? 'POS' : 'Online',
      String(t.created_at || ''), t.customer_name, t.customer_phone || '',
      t.start_date, t.end_date, t.days,
      (t.items || []).map((it) => it.qty + 'x ' + it.product_name).join(' | '),
      t.subtotal, t.discount, t.fee, t.deposit, t.total, t.amount_paid, t.balance,
      t.payment_method_label || t.payment_method, t.payment_status === 'paid' ? 'Lunas' : 'Belum Lunas',
      STATUS_LABELS[t.status] || t.status, t.notes || ''
    ]);
    downloadCsv('transaksi-kolono-' + todayLocalISO() + '.csv',
      ['Kode', 'Sumber', 'Waktu Dibuat', 'Pelanggan', 'No HP', 'Tgl Ambil', 'Tgl Kembali', 'Durasi (Hari)', 'Item', 'Subtotal', 'Diskon', 'Biaya Tambahan', 'Deposit', 'Total', 'Dibayar', 'Sisa Tagihan', 'Metode Bayar', 'Status Bayar', 'Status Pesanan', 'Catatan'], rows);
    toast(list.length + ' baris transaksi diexport ke CSV.');
  }


  function fillSettingsForm(force) {
    if (state.settingsDirty && !force) return;
    const s = state.settings || {};
    $('setStoreName').value = s.store_name || '';
    $('setWaNumber').value = s.wa_number || '';
    $('setInstagram').value = s.instagram || '';
    $('setStoreHours').value = s.store_hours || '';
    $('setStoreAddress').value = s.store_address || '';
    $('setReceiptFooter').value = s.receipt_footer || '';
    $('setMinStockAlert').value = String(s.min_stock_alert !== undefined ? s.min_stock_alert : 3);
  }

  async function handleSettingsSave(e) {
    e.preventDefault();
    const storeName = $('setStoreName').value.trim();
    const waRaw = $('setWaNumber').value.trim();
    const waDigits = waRaw.replace(/\D/g, '');
    if (!storeName) { toast('Nama toko wajib diisi.', 'error'); $('setStoreName').focus(); return; }
    if (waDigits.length < 9 || waDigits.length > 16) { toast('Nomor WhatsApp toko tidak valid.', 'error'); $('setWaNumber').focus(); return; }

    const btn = $('settingsSaveBtn');
    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
    try {
      const data = await api('settings_save', {
        method: 'POST',
        body: {
          store_name: storeName,
          wa_number: waRaw,
          instagram: $('setInstagram').value.trim(),
          store_hours: $('setStoreHours').value.trim(),
          store_address: $('setStoreAddress').value.trim(),
          receipt_footer: $('setReceiptFooter').value.trim(),
          min_stock_alert: Math.max(0, parseInt($('setMinStockAlert').value, 10) || 0)
        }
      });
      state.settings = data.settings || state.settings;
      state.settingsDirty = false;
      fillSettingsForm(true);
      await loadProducts(true);
      toast(data.message || 'Pengaturan toko berhasil disimpan.');
    } catch (err) {
      toast(err.message || 'Gagal menyimpan pengaturan.', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  }

  async function handleCredentialsSave(e) {
    e.preventDefault();
    const newUsername = $('credNewUsername').value.trim();
    const newPassword = $('credNewPw').value;
    const confirmPassword = $('credConfirmPw').value;
    const currentPassword = $('credCurrentPw').value;

    if (!/^[A-Za-z0-9_.-]{3,40}$/.test(newUsername)) {
      toast('Username minimal 3 karakter, hanya huruf, angka, titik, strip, atau underscore.', 'error');
      $('credNewUsername').focus();
      return;
    }
    if (newPassword.length < 8) {
      toast('Password baru minimal 8 karakter.', 'error');
      $('credNewPw').focus();
      return;
    }
    if (newPassword !== confirmPassword) {
      toast('Konfirmasi password baru tidak cocok.', 'error');
      $('credConfirmPw').focus();
      return;
    }
    if (!currentPassword) {
      toast('Masukkan password saat ini untuk verifikasi.', 'error');
      $('credCurrentPw').focus();
      return;
    }

    const btn = $('credSaveBtn');
    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Memperbarui akun...';
    try {
      const data = await api('change_credentials', {
        method: 'POST',
        body: { current_password: currentPassword, new_password: newPassword, new_username: newUsername }
      });
      state.admin = data.admin || Object.assign({}, state.admin, { username: newUsername, default_password: false });
      $('adminNameLabel').textContent = state.admin.username;
      $('adminAvatar').textContent = state.admin.username.charAt(0).toUpperCase();
      $('credCurrentUsernameLabel').textContent = state.admin.username;
      $('defaultPwBanner').hidden = true;
      $('credNewPw').value = '';
      $('credConfirmPw').value = '';
      $('credCurrentPw').value = '';
      toast(data.message || 'Username & password berhasil diperbarui.');
    } catch (err) {
      toast(err.message || 'Gagal mengganti akun.', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        toast('Teks pesanan berhasil disalin ke clipboard.');
        return;
      }
    } catch (e) { }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    toast(ok ? 'Teks pesanan berhasil disalin.' : 'Gagal menyalin otomatis. Silakan blok & salin manual dari struk.', ok ? 'success' : 'error');
  }

  function isTypingContext(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
  }

  function setupEvents() {
    $('loginForm').addEventListener('submit', handleLogin);
    $('logoutBtn').addEventListener('click', handleLogout);

    $('toggleLoginPw').addEventListener('click', () => {
      const inp = $('loginPassword');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      const ico = $('toggleLoginPw').querySelector('[data-icon]') || $('toggleLoginPw');
      ico.innerHTML = ui(show ? 'eyeOff' : 'eye');
      ico.setAttribute('data-icon', show ? 'eyeOff' : 'eye');
    });

    $('dismissPwBanner').addEventListener('click', () => {
      $('defaultPwBanner').hidden = true;
      try { sessionStorage.setItem('kolono_pw_banner_dismissed', '1'); } catch (e) { }
    });

    $('sidebarToggleBtn').addEventListener('click', openSidebar);
    $('sidebarCloseBtn').addEventListener('click', closeSidebar);
    $('sidebarOverlay').addEventListener('click', closeSidebar);

    $('quickRefreshBtn').addEventListener('click', async () => {
      if (!state.loggedIn) return;
      if (state.tab === 'dashboard') loadDashboard(false);
      else if (state.tab === 'products') { await loadProducts(false); if (state.prodView === 'history') loadStockHistory(); }
      else if (state.tab === 'transactions') loadTransactions(false);
      else if (state.tab === 'settings') { await loadProducts(false); fillSettingsForm(true); }
      else { await loadProducts(false); loadTransactions(true); }
      toast('Data telah disegarkan.', 'info');
    });

    $('posSearch').addEventListener('input', (e) => { state.posSearch = e.target.value; renderPosGrid(); });
    $('posRefreshBtn').addEventListener('click', async () => {
      await loadProducts(false);
      loadTransactions(true);
      toast('Katalog & stok kasir disegarkan.', 'info');
    });
    $('posClearCartBtn').addEventListener('click', () => {
      state.posCart = {};
      state.posDiscount = 0;
      state.posFee = 0;
      state.posDeposit = 0;
      $('posDiscount').value = '0';
      $('posFee').value = '0';
      $('posDeposit').value = '0';
      state.posPaidAuto = true;
      renderPosGrid();
      renderPosCart();
    });

    $('posStartDate').addEventListener('change', (e) => {
      state.posDatesTouched = true;
      state.posStartDate = e.target.value;
      $('posEndDate').min = state.posStartDate || '';
      if (state.posEndDate && state.posStartDate && state.posEndDate < state.posStartDate) {
        state.posEndDate = state.posStartDate;
        $('posEndDate').value = state.posEndDate;
      }
      renderPosCart();
    });
    $('posEndDate').addEventListener('change', (e) => {
      state.posDatesTouched = true;
      state.posEndDate = e.target.value;
      renderPosCart();
    });

    bindMoneyInput($('posDiscount'), (val) => { state.posDiscount = val; renderPosTotals(); });
    bindMoneyInput($('posFee'), (val) => { state.posFee = val; renderPosTotals(); });
    bindMoneyInput($('posDeposit'), (val) => { state.posDeposit = val; renderPosTotals(); });
    bindMoneyInput($('posAmountPaid'), (val) => {
      state.posAmountPaid = val;
      state.posPaidAuto = false;
      renderPosTotals();
    });
    $('posPaidAutoReset').addEventListener('click', () => {
      state.posPaidAuto = true;
      renderPosTotals();
      toast('Nominal pembayaran otomatis mengikuti total tagihan.', 'info');
    });

    $('posPayMethods').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pay-method]');
      if (!btn) return;
      state.posMethod = btn.getAttribute('data-pay-method');
      renderPosTotals();
    });

    $('posCashShortcuts').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cash]');
      if (!btn) return;
      const kind = btn.getAttribute('data-cash');
      state.posMethod = 'cash';
      if (kind === 'pas') {
        state.posPaidAuto = true;
      } else {
        state.posAmountPaid = Number(kind) || 0;
        state.posPaidAuto = false;
      }
      renderPosTotals();
      if (kind !== 'pas') { try { $('posAmountPaid').focus(); $('posAmountPaid').select(); } catch (err) { } }
    });

    $('posSubmitBtn').addEventListener('click', submitPos);

    try {
      const savedAutoPrint = localStorage.getItem('kolono_auto_print');
      if (savedAutoPrint !== null) $('autoPrintCheck').checked = savedAutoPrint === '1';
    } catch (e) { }
    $('autoPrintCheck').addEventListener('change', () => {
      try { localStorage.setItem('kolono_auto_print', $('autoPrintCheck').checked ? '1' : '0'); } catch (e) { }
    });

    $('dashRefreshBtn').addEventListener('click', async () => {
      await loadDashboard(false);
      loadProducts(true);
      loadTransactions(true);
    });

    $('prodSearch').addEventListener('input', (e) => { state.prodSearch = e.target.value; renderProdTable(); });
    $('prodCatFilter').addEventListener('change', (e) => { state.prodCatFilter = e.target.value; renderProdTable(); });
    $('prodStockFilter').addEventListener('change', (e) => { state.prodStockFilter = e.target.value; renderProdTable(); });
    $('openAddProdBtn').addEventListener('click', () => openProductModal(null));
    $('exportProdCsvBtn').addEventListener('click', exportProductsCsv);
    $('prodViewTableBtn').addEventListener('click', () => setProdView('table'));
    $('prodViewHistoryBtn').addEventListener('click', () => setProdView('history'));
    $('histProdFilter').addEventListener('change', loadStockHistory);
    $('histRefreshBtn').addEventListener('click', loadStockHistory);

    $('prodTableBody').addEventListener('click', (e) => {
      const stepBtn = e.target.closest('[data-stock-step]');
      if (stepBtn) {
        const id = Number(stepBtn.getAttribute('data-id'));
        const delta = Number(stepBtn.getAttribute('data-stock-step'));
        queueInlineStock(id, delta > 0 ? 'add' : 'subtract', Math.abs(delta));
      }
    });
    $('prodTableBody').addEventListener('change', (e) => {
      const inp = e.target.closest('[data-stock-input]');
      if (!inp) return;
      const id = Number(inp.getAttribute('data-stock-input'));
      const p = findProduct(id);
      if (!p) return;
      let val = parseInt(String(inp.value).replace(/\D/g, ''), 10);
      if (isNaN(val) || val < 0) {
        toast('Jumlah stok tidak valid.', 'error');
        inp.value = p.stock;
        return;
      }
      val = Math.min(1000000, val);
      inp.value = val;
      if (val !== p.stock) queueInlineStock(id, 'set', val);
    });
    $('prodTableBody').addEventListener('keydown', (e) => {
      const inp = e.target.closest('[data-stock-input]');
      if (inp && e.key === 'Enter') {
        e.preventDefault();
        inp.blur();
      }
    });

    $('prodForm').addEventListener('submit', handleProductSubmit);
    bindMoneyInput($('pfPrice'), null);
    $('pfCode').addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      e.target.value = e.target.value.toUpperCase();
      try { e.target.setSelectionRange(pos, pos); } catch (err) { }
    });

    $('stockForm').addEventListener('submit', handleStockSubmit);
    $('smModeGroup').addEventListener('change', updateStockPreview);
    $('smValue').addEventListener('input', updateStockPreview);

    $('trxSearch').addEventListener('input', (e) => { state.trxSearch = e.target.value; renderTrxTable(); });
    $('trxStatusFilter').addEventListener('change', (e) => { state.trxStatusFilter = e.target.value; renderTrxTable(); });
    $('trxSourceFilter').addEventListener('change', (e) => { state.trxSourceFilter = e.target.value; renderTrxTable(); });
    $('trxDateFilter').addEventListener('change', (e) => { state.trxDateFilter = e.target.value; renderTrxTable(); });
    $('trxDateClear').addEventListener('click', () => {
      state.trxDateFilter = '';
      $('trxDateFilter').value = '';
      renderTrxTable();
    });
    $('trxRefreshBtn').addEventListener('click', () => loadTransactions(false));
    $('exportTrxCsvBtn').addEventListener('click', exportTransactionsCsv);

    document.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-trx-status-select]');
      if (sel) {
        const id = Number(sel.getAttribute('data-trx-status-select'));
        changeTrxStatus(id, sel.value, sel);
        return;
      }
      const tog = e.target.closest('[data-prod-toggle]');
      if (tog) {
        toggleProductActive(Number(tog.getAttribute('data-prod-toggle')), tog.checked, tog);
      }
    });

    $('paymentForm').addEventListener('submit', handlePaymentSubmit);
    bindMoneyInput($('pmAmountPaid'), renderPaymentPreview);
    bindMoneyInput($('pmDiscount'), renderPaymentPreview);
    bindMoneyInput($('pmFee'), renderPaymentPreview);
    bindMoneyInput($('pmDeposit'), renderPaymentPreview);

    $('settingsForm').addEventListener('input', () => { state.settingsDirty = true; });
    $('settingsForm').addEventListener('submit', handleSettingsSave);
    $('credentialsForm').addEventListener('submit', handleCredentialsSave);

    $('receiptPrintBtn').addEventListener('click', printCurrentReceipt);
    $('posReceiptPrintBtn').addEventListener('click', printCurrentReceipt);
    $('receiptCopyBtn').addEventListener('click', () => { if (state.receiptWaText) copyText(state.receiptWaText); });
    $('posReceiptNewBtn').addEventListener('click', () => {
      closeModal('receiptModal', 'new');
      if (state.tab !== 'pos') switchTab('pos');
      setTimeout(() => { try { $('posSearch').focus(); } catch (e) { } }, 120);
    });

    document.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.getAttribute('data-close-modal'));
        return;
      }
      if (e.target.classList && e.target.classList.contains('modal-backdrop') && modalStack.indexOf(e.target.id) >= 0) {
        if (e.target.id !== 'confirmModalDynamic') closeModal(e.target.id);
        return;
      }

      const tabBtn = e.target.closest('#sideNav .side-item[data-tab]');
      if (tabBtn) { switchTab(tabBtn.getAttribute('data-tab')); return; }

      const goTab = e.target.closest('[data-go-tab]');
      if (goTab) { switchTab(goTab.getAttribute('data-go-tab')); return; }

      const posCat = e.target.closest('[data-pos-cat]');
      if (posCat) { state.posCategory = posCat.getAttribute('data-pos-cat'); renderPosCategories(); renderPosGrid(); return; }

      const posInc = e.target.closest('[data-pos-inc]');
      if (posInc) { changePosQty(Number(posInc.getAttribute('data-pos-inc')), 1); return; }
      const posDec = e.target.closest('[data-pos-dec]');
      if (posDec) { changePosQty(Number(posDec.getAttribute('data-pos-dec')), -1); return; }
      const posRem = e.target.closest('[data-pos-remove]');
      if (posRem) {
        const id = Number(posRem.getAttribute('data-pos-remove'));
        delete state.posCart[id];
        renderPosGrid();
        renderPosCart();
        return;
      }
      const posAdd = e.target.closest('[data-pos-add]');
      if (posAdd) { addPosItem(Number(posAdd.getAttribute('data-pos-add'))); return; }

      const lowAdd = e.target.closest('[data-low-add]');
      if (lowAdd) { openStockModal(Number(lowAdd.getAttribute('data-low-add')), 'add', 5); return; }

      const stockOpen = e.target.closest('[data-stock-open]');
      if (stockOpen) { openStockModal(Number(stockOpen.getAttribute('data-stock-open'))); return; }
      const prodEdit = e.target.closest('[data-prod-edit]');
      if (prodEdit) { openProductModal(Number(prodEdit.getAttribute('data-prod-edit'))); return; }
      const prodDel = e.target.closest('[data-prod-del]');
      if (prodDel) { deleteProductPrompt(Number(prodDel.getAttribute('data-prod-del'))); return; }

      const iconOpt = e.target.closest('[data-pick-icon]');
      if (iconOpt) {
        const key = iconOpt.getAttribute('data-pick-icon');
        $('pfIconValue').value = key;
        document.querySelectorAll('#pfIconGrid .icon-opt').forEach((el) => el.classList.toggle('active', el === iconOpt));
        return;
      }

      const smChip = e.target.closest('[data-sm-chip]');
      if (smChip) {
        $('smValue').value = smChip.getAttribute('data-sm-chip');
        updateStockPreview();
        return;
      }

      const pmQuick = e.target.closest('[data-pm-quick]');
      if (pmQuick) {
        const info = paymentCalc();
        if (!info) return;
        const kind = pmQuick.getAttribute('data-pm-quick');
        let val = info.paid;
        if (kind === 'pas') val = info.total;
        else if (kind === 'half') val = Math.round(info.total / 2);
        else if (kind === 'zero') val = 0;
        $('pmAmountPaid').value = fmtNum(val);
        renderPaymentPreview();
        return;
      }

      const trReceipt = e.target.closest('[data-trx-receipt]');
      if (trReceipt) {
        const t = trxById(trReceipt.getAttribute('data-trx-receipt'));
        if (t) openReceiptModal(t, 'view');
        return;
      }
      const trConfirm = e.target.closest('[data-trx-confirm]');
      if (trConfirm) { changeTrxStatus(Number(trConfirm.getAttribute('data-trx-confirm')), 'confirmed'); return; }
      const trFinish = e.target.closest('[data-trx-finish]');
      if (trFinish) { finishTrxQuick(Number(trFinish.getAttribute('data-trx-finish'))); return; }
      const trPay = e.target.closest('[data-trx-pay]');
      if (trPay) { openPaymentModal(Number(trPay.getAttribute('data-trx-pay'))); return; }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (modalStack.length) {
          e.preventDefault();
          closeModal(modalStack[modalStack.length - 1], 'escape');
        } else if ($('sidebar').classList.contains('open')) {
          closeSidebar();
        }
        return;
      }

      if (!state.loggedIn) return;

      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        if (state.tab === 'pos' && modalStack.length === 0) {
          e.preventDefault();
          submitPos();
        }
        return;
      }

      if (e.key === 'F2') {
        e.preventDefault();
        switchTab('pos');
        return;
      }

      if (e.key === '/' && !isTypingContext(e.target) && modalStack.length === 0) {
        e.preventDefault();
        if (state.tab !== 'pos') switchTab('pos');
        setTimeout(() => $('posSearch').focus(), 60);
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 980) closeSidebar();
    });
  }

  async function init() {
    hydrateIcons();
    tickClock();
    setInterval(tickClock, 1000);

    state.posStartDate = state.today;
    state.posEndDate = state.today;
    $('posStartDate').value = state.posStartDate;
    $('posEndDate').value = state.posEndDate;
    $('posEndDate').min = state.posStartDate;

    setupEvents();

    try {
      const data = await api('me');
      state.csrf = data.csrf || '';
      if (data.settings) state.settings = data.settings;
      if (data.today) {
        state.today = data.today;
        if (!state.posDatesTouched) {
          state.posStartDate = state.today;
          state.posEndDate = state.today;
          $('posStartDate').value = state.posStartDate;
          $('posEndDate').value = state.posEndDate;
          $('posEndDate').min = state.posStartDate;
        }
      }
      syncClock(data.server_time);
      if (data.admin) {
        enterLoggedIn(data.admin);
      } else {
        $('loginScreen').hidden = false;
        $('appShell').hidden = true;
        setTimeout(() => { try { $('loginUsername').focus(); } catch (e) { } }, 80);
      }
    } catch (err) {
      $('loginScreen').hidden = false;
      $('appShell').hidden = true;
      showLoginError(err.message || 'Tidak dapat terhubung ke server PHP. Pastikan aplikasi diakses melalui localhost/XAMPP atau server PHP.');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
