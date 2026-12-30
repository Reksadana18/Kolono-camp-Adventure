<?php
declare(strict_types=1);

date_default_timezone_set('Asia/Makassar');

define('DATA_DIR', __DIR__ . '/data');
define('DB_FILE', DATA_DIR . '/kolono.sqlite');

function now_sql(): string
{
    return date('Y-m-d H:i:s');
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    if (!is_dir(DATA_DIR)) {
        mkdir(DATA_DIR, 0775, true);
    }

    $htaccess = DATA_DIR . '/.htaccess';
    if (!file_exists($htaccess)) {
        file_put_contents($htaccess, "<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
    }
    $indexHtml = DATA_DIR . '/index.html';
    if (!file_exists($indexHtml)) {
        file_put_contents($indexHtml, '');
    }

    $pdo = new PDO('sqlite:' . DB_FILE, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    $pdo->exec('PRAGMA journal_mode=WAL');
    $pdo->exec('PRAGMA synchronous=NORMAL');
    $pdo->exec('PRAGMA foreign_keys=ON');
    $pdo->exec('PRAGMA busy_timeout=5000');

    init_schema($pdo);
    return $pdo;
}

function init_schema(PDO $pdo): void
{
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admins (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE COLLATE NOCASE,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'Perlengkapan',
            price INTEGER NOT NULL DEFAULT 0,
            stock INTEGER NOT NULL DEFAULT 0,
            description TEXT NOT NULL DEFAULT '',
            features TEXT NOT NULL DEFAULT '[]',
            icon TEXT NOT NULL DEFAULT 'tent',
            badge TEXT NOT NULL DEFAULT '',
            featured INTEGER NOT NULL DEFAULT 0,
            active INTEGER NOT NULL DEFAULT 1,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS stock_movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id INTEGER,
            product_name TEXT NOT NULL,
            change_qty INTEGER NOT NULL,
            stock_before INTEGER NOT NULL,
            stock_after INTEGER NOT NULL,
            type TEXT NOT NULL,
            reason TEXT NOT NULL DEFAULT '',
            reference TEXT NOT NULL DEFAULT '',
            admin_username TEXT NOT NULL DEFAULT 'sistem',
            created_at TEXT NOT NULL,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            source TEXT NOT NULL DEFAULT 'online',
            customer_name TEXT NOT NULL,
            customer_phone TEXT NOT NULL DEFAULT '',
            start_date TEXT NOT NULL,
            end_date TEXT NOT NULL,
            days INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'pending',
            subtotal INTEGER NOT NULL DEFAULT 0,
            discount INTEGER NOT NULL DEFAULT 0,
            fee INTEGER NOT NULL DEFAULT 0,
            deposit INTEGER NOT NULL DEFAULT 0,
            total INTEGER NOT NULL DEFAULT 0,
            payment_method TEXT NOT NULL DEFAULT 'cash',
            payment_status TEXT NOT NULL DEFAULT 'unpaid',
            amount_paid INTEGER NOT NULL DEFAULT 0,
            notes TEXT NOT NULL DEFAULT '',
            stock_released INTEGER NOT NULL DEFAULT 0,
            created_by TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS transaction_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            transaction_id INTEGER NOT NULL,
            product_id INTEGER,
            product_name TEXT NOT NULL,
            code TEXT NOT NULL DEFAULT '',
            price INTEGER NOT NULL,
            qty INTEGER NOT NULL,
            subtotal INTEGER NOT NULL,
            FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_products_active ON products(active);
        CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
        CREATE INDEX IF NOT EXISTS idx_trx_status ON transactions(status);
        CREATE INDEX IF NOT EXISTS idx_trx_created ON transactions(created_at);
        CREATE INDEX IF NOT EXISTS idx_trx_source ON transactions(source);
        CREATE INDEX IF NOT EXISTS idx_items_trx ON transaction_items(transaction_id);
        CREATE INDEX IF NOT EXISTS idx_movements_created ON stock_movements(created_at);
    ");

    $defaults = [
        'store_name' => 'Kolono Camp Adventure',
        'wa_number' => '6282260069725',
        'instagram' => '@kolono_camping_01',
        'store_address' => '',
        'store_hours' => 'Setiap hari, 08.00 - 20.00 WITA',
        'receipt_footer' => 'Terima kasih telah menyewa di Kolono Camp Adventure. Mohon kembalikan alat sesuai jadwal dan dalam kondisi baik.',
        'min_stock_alert' => '3',
    ];
    $insertSetting = $pdo->prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    foreach ($defaults as $k => $v) {
        $insertSetting->execute([$k, $v]);
    }

    $adminCount = (int) $pdo->query('SELECT COUNT(*) FROM admins')->fetchColumn();
    if ($adminCount === 0) {
        $stmt = $pdo->prepare('INSERT INTO admins (username, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?)');
        $stmt->execute(['admin', password_hash('admin123', PASSWORD_DEFAULT), now_sql(), now_sql()]);
    }

    $productCount = (int) $pdo->query('SELECT COUNT(*) FROM products')->fetchColumn();
    if ($productCount === 0) {
        $seed = [
            ['PKT-MINI', 'Paket Camping Mini', 'Paket', 85000, 10, 'Paket lengkap hemat untuk 2-3 orang, siap berangkat.', ['Tenda 2-3 orang', 'Carry ukuran 40 L', 'Kompor portable', 'Meja lipat', 'Kursi lipat', 'Set alat masak'], 'tent', 'PAKET HEMAT', 0, 1],
            ['PKT-KEL', 'Paket Camping Keluarga', 'Paket', 100000, 8, 'Pilihan favorit untuk 3-4 orang bersama teman atau keluarga.', ['Tenda 3-4 orang', 'Carry ukuran 40 L', 'Kompor portable', 'Meja lipat', 'Kursi lipat', 'Set alat masak'], 'tent', 'PALING LARIS', 1, 2],
            ['PKT-ROM', 'Paket Camping Rombongan', 'Paket', 105000, 5, 'Kapasitas besar untuk rombongan 5-6 orang dengan harga irit.', ['Tenda besar 5-6 orang', 'Carry ukuran 40 L', 'Kompor portable', 'Meja lipat', 'Kursi lipat', 'Set alat masak'], 'tent', 'BEST VALUE', 0, 3],
            ['TND-23', 'Tenda 2-3 Orang', 'Tenda', 30000, 12, 'Tenda ringan, double layer, mudah dipasang.', [], 'tent', '', 0, 10],
            ['TND-34', 'Tenda 3-4 Orang', 'Tenda', 45000, 10, 'Ruang lebih lega untuk teman atau keluarga kecil.', [], 'tent', '', 0, 11],
            ['TND-45', 'Tenda 4-5 Orang', 'Tenda', 50000, 6, 'Kapasitas besar untuk rombongan, sirkulasi udara baik.', [], 'tent', '', 0, 12],
            ['CRY-40', 'Carry Ukuran 40 L', 'Carrier', 15000, 15, 'Carrier ringkas dan nyaman untuk trip singkat.', [], 'backpack', '', 0, 20],
            ['CRY-60', 'Carry Ukuran 60 L', 'Carrier', 25000, 10, 'Kapasitas besar untuk perjalanan jauh & perlengkapan ekstra.', [], 'backpack', '', 0, 21],
            ['KMP-01', 'Kompor Portable', 'Alat Masak', 10000, 20, 'Kompor gas portable praktis siap untuk masak di alam.', [], 'stove', '', 0, 30],
            ['AMK-01', 'Set Alat Masak', 'Alat Masak', 10000, 15, 'Perlengkapan masak camping lengkap dan bersih.', [], 'pot', '', 0, 31],
            ['KRS-01', 'Kursi Lipat Camping', 'Furniture', 10000, 24, 'Kursi lipat ringan, kuat, dan nyaman untuk santai.', [], 'chair', '', 0, 40],
            ['MJA-01', 'Meja Lipat Camping', 'Furniture', 10000, 12, 'Meja lipat praktis untuk makan dan menaruh perlengkapan.', [], 'table', '', 0, 41],
        ];
        $stmt = $pdo->prepare('INSERT INTO products (code, name, category, price, stock, description, features, icon, badge, featured, active, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)');
        $now = now_sql();
        foreach ($seed as $p) {
            $stmt->execute([
                $p[0], $p[1], $p[2], $p[3], $p[4], $p[5], json_encode($p[6], JSON_UNESCAPED_UNICODE),
                $p[7], $p[8], $p[9], $p[10], $now, $now
            ]);
        }
    }
}

function all_settings(bool $refresh = false): array
{
    static $cache = null;
    if ($cache !== null && !$refresh) {
        return $cache;
    }
    $rows = db()->query('SELECT key, value FROM settings')->fetchAll();
    $out = [];
    foreach ($rows as $r) {
        $out[$r['key']] = $r['value'];
    }
    $cache = $out;
    return $out;
}

function public_settings(): array
{
    $s = all_settings();
    return [
        'store_name' => $s['store_name'] ?? 'Kolono Camp Adventure',
        'wa_number' => $s['wa_number'] ?? '6282260069725',
        'instagram' => $s['instagram'] ?? '@kolono_camping_01',
        'store_address' => $s['store_address'] ?? '',
        'store_hours' => $s['store_hours'] ?? '',
        'receipt_footer' => $s['receipt_footer'] ?? '',
        'min_stock_alert' => (int) ($s['min_stock_alert'] ?? 3),
    ];
}

function set_setting(string $key, string $value): void
{
    $stmt = db()->prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    $stmt->execute([$key, $value]);
    all_settings(true);
}

function json_response($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(string $message, int $status = 400, array $extra = []): void
{
    json_response(array_merge(['ok' => false, 'message' => $message], $extra), $status);
}

function read_json_body(): array
{
    $raw = file_get_contents('php://input');
    if ($raw !== false && trim($raw) !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            return $decoded;
        }
        fail('Format permintaan tidak valid (JSON).', 400);
    }
    return $_POST;
}

function clean_str($value, int $max = 255): string
{
    $s = is_string($value) || is_numeric($value) ? trim((string) $value) : '';
    $s = str_replace(["\r\n", "\r"], "\n", $s);
    if (function_exists('mb_substr')) {
        return mb_substr($s, 0, $max);
    }
    return substr($s, 0, $max);
}

function clean_int($value, int $min = 0, int $max = 100000000): int
{
    if (is_string($value)) {
        $value = str_replace(['.', ',', ' ', 'Rp', 'rp'], ['', '.', '', '', ''], $value);
        if ($value !== '' && !is_numeric($value)) {
            fail('Format angka tidak valid.', 400);
        }
    }
    if (!is_numeric($value)) {
        fail('Nilai angka wajib diisi dengan benar.', 400);
    }
    $n = (int) round((float) $value);
    if ($n < $min || $n > $max) {
        fail("Nilai angka harus antara $min dan $max.", 400);
    }
    return $n;
}

function parse_iso_date(string $d, string $label): int
{
    $dt = DateTime::createFromFormat('!Y-m-d', $d);
    $errors = DateTime::getLastErrors();
    if (!$dt || ($errors !== false && ($errors['warning_count'] > 0 || $errors['error_count'] > 0)) || $dt->format('Y-m-d') !== $d) {
        fail("$label tidak valid.", 400);
    }
    return $dt->getTimestamp();
}

function compute_days(string $start, string $end): int
{
    $s = parse_iso_date($start, 'Tanggal mulai sewa');
    $e = parse_iso_date($end, 'Tanggal kembali');
    if ($e < $s) {
        fail('Tanggal kembali tidak boleh sebelum tanggal mulai sewa.', 400);
    }
    return max(1, (int) round(($e - $s) / 86400));
}

function normalize_wa_phone(string $phone): string
{
    $d = preg_replace('/\D+/', '', $phone) ?? '';
    if ($d === '') {
        return '';
    }
    if (str_starts_with($d, '0')) {
        $d = '62' . substr($d, 1);
    } elseif (str_starts_with($d, '8')) {
        $d = '62' . $d;
    }
    return $d;
}

function rupiah_text(int $n): string
{
    return 'Rp ' . number_format($n, 0, ',', '.');
}

function format_date_id(string $iso): string
{
    $ts = strtotime($iso . ' 00:00:00');
    $months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return date('j', $ts) . ' ' . $months[(int) date('n', $ts) - 1] . ' ' . date('Y', $ts);
}

function format_product(array $row): array
{
    $features = json_decode($row['features'] ?? '[]', true);
    if (!is_array($features)) {
        $features = [];
    }
    $minAlert = (int) (all_settings()['min_stock_alert'] ?? 3);
    $stock = (int) $row['stock'];
    return [
        'id' => (int) $row['id'],
        'code' => $row['code'],
        'name' => $row['name'],
        'category' => $row['category'],
        'price' => (int) $row['price'],
        'stock' => $stock,
        'description' => $row['description'],
        'features' => $features,
        'icon' => $row['icon'],
        'badge' => $row['badge'],
        'featured' => (bool) $row['featured'],
        'active' => (bool) $row['active'],
        'sort_order' => (int) $row['sort_order'],
        'stock_status' => $stock <= 0 ? 'out' : ($stock <= $minAlert ? 'low' : 'ok'),
        'updated_at' => $row['updated_at'],
    ];
}

function fetch_products(bool $onlyActive): array
{
    $sql = 'SELECT * FROM products' . ($onlyActive ? ' WHERE active = 1' : '') . ' ORDER BY sort_order ASC, id ASC';
    $rows = db()->query($sql)->fetchAll();
    return array_map('format_product', $rows);
}

function find_product_by_id(int $id): ?array
{
    $stmt = db()->prepare('SELECT * FROM products WHERE id = ?');
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    return $row ?: null;
}

function log_stock_movement(?int $productId, string $productName, int $change, int $before, int $after, string $type, string $reason, string $reference, string $adminUser): void
{
    $stmt = db()->prepare('INSERT INTO stock_movements (product_id, product_name, change_qty, stock_before, stock_after, type, reason, reference, admin_username, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $stmt->execute([$productId, $productName, $change, $before, $after, $type, $reason, $reference, $adminUser, now_sql()]);
}

function generate_trx_code(): string
{
    $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $prefix = 'KLN-' . date('ymd') . '-';
    $check = db()->prepare('SELECT COUNT(*) FROM transactions WHERE code = ?');
    for ($i = 0; $i < 20; $i++) {
        $suffix = '';
        for ($j = 0; $j < 4; $j++) {
            $suffix .= $chars[random_int(0, strlen($chars) - 1)];
        }
        $code = $prefix . $suffix;
        $check->execute([$code]);
        if ((int) $check->fetchColumn() === 0) {
            return $code;
        }
    }
    return $prefix . strtoupper(bin2hex(random_bytes(2)));
}

function get_transaction_full(int $id): ?array
{
    $stmt = db()->prepare('SELECT * FROM transactions WHERE id = ?');
    $stmt->execute([$id]);
    $t = $stmt->fetch();
    if (!$t) {
        return null;
    }
    $itemsStmt = db()->prepare('SELECT * FROM transaction_items WHERE transaction_id = ? ORDER BY id ASC');
    $itemsStmt->execute([$id]);
    $items = [];
    foreach ($itemsStmt->fetchAll() as $it) {
        $items[] = [
            'id' => (int) $it['id'],
            'product_id' => $it['product_id'] !== null ? (int) $it['product_id'] : null,
            'product_name' => $it['product_name'],
            'code' => $it['code'],
            'price' => (int) $it['price'],
            'qty' => (int) $it['qty'],
            'subtotal' => (int) $it['subtotal'],
        ];
    }
    $methodLabels = ['cash' => 'Tunai', 'transfer' => 'Transfer', 'qris' => 'QRIS'];
    $statusLabels = ['pending' => 'Menunggu Konfirmasi', 'confirmed' => 'Sedang Disewa', 'completed' => 'Selesai', 'cancelled' => 'Dibatalkan'];
    $paymentStatus = ((int) $t['amount_paid'] >= (int) $t['total'] && (int) $t['total'] >= 0) ? 'paid' : 'unpaid';
    return [
        'id' => (int) $t['id'],
        'code' => $t['code'],
        'source' => $t['source'],
        'customer_name' => $t['customer_name'],
        'customer_phone' => $t['customer_phone'],
        'customer_wa' => normalize_wa_phone($t['customer_phone']),
        'start_date' => $t['start_date'],
        'end_date' => $t['end_date'],
        'start_date_label' => format_date_id($t['start_date']),
        'end_date_label' => format_date_id($t['end_date']),
        'days' => (int) $t['days'],
        'status' => $t['status'],
        'status_label' => $statusLabels[$t['status']] ?? $t['status'],
        'subtotal' => (int) $t['subtotal'],
        'discount' => (int) $t['discount'],
        'fee' => (int) $t['fee'],
        'deposit' => (int) $t['deposit'],
        'total' => (int) $t['total'],
        'payment_method' => $t['payment_method'],
        'payment_method_label' => $methodLabels[$t['payment_method']] ?? $t['payment_method'],
        'payment_status' => $paymentStatus,
        'amount_paid' => (int) $t['amount_paid'],
        'balance' => max(0, (int) $t['total'] - (int) $t['amount_paid']),
        'change_amount' => max(0, (int) $t['amount_paid'] - (int) $t['total']),
        'notes' => $t['notes'],
        'stock_released' => (bool) $t['stock_released'],
        'created_by' => $t['created_by'],
        'created_at' => $t['created_at'],
        'created_at_label' => date('d/m/Y H:i', strtotime($t['created_at'])),
        'items' => $items,
        'item_count' => array_sum(array_map(fn($it) => $it['qty'], $items)),
    ];
}

function list_transactions(int $limit = 500): array
{
    $limit = max(1, min(1000, $limit));
    $rows = db()->query("SELECT id FROM transactions ORDER BY id DESC LIMIT $limit")->fetchAll();
    $out = [];
    foreach ($rows as $r) {
        $full = get_transaction_full((int) $r['id']);
        if ($full) {
            $out[] = $full;
        }
    }
    return $out;
}

function build_wa_message(array $trx, array $settings): string
{
    $store = $settings['store_name'] ?? 'Kolono Camp Adventure';
    $lines = [];
    $lines[] = '*DETAIL PESANAN SEWA*';
    $lines[] = strtoupper($store);
    $lines[] = '--------------------------------';
    $lines[] = 'Kode Pesanan: *' . $trx['code'] . '*';
    $lines[] = 'Nama: ' . $trx['customer_name'];
    if ($trx['customer_phone'] !== '') {
        $lines[] = 'No. HP: ' . $trx['customer_phone'];
    }
    $lines[] = 'Jadwal: ' . $trx['start_date_label'] . ' s/d ' . $trx['end_date_label'] . ' (' . $trx['days'] . ' hari)';
    $lines[] = '--------------------------------';
    $lines[] = '*Rincian Perlengkapan:*';
    foreach ($trx['items'] as $i => $it) {
        $lines[] = ($i + 1) . '. ' . $it['product_name'];
        $lines[] = '   ' . $it['qty'] . ' unit x ' . rupiah_text($it['price']) . ' x ' . $trx['days'] . ' hari';
        $lines[] = '   Subtotal: ' . rupiah_text($it['subtotal']);
    }
    $lines[] = '--------------------------------';
    $lines[] = 'Subtotal: ' . rupiah_text($trx['subtotal']);
    if ($trx['discount'] > 0) {
        $lines[] = 'Diskon: -' . rupiah_text($trx['discount']);
    }
    if ($trx['fee'] > 0) {
        $lines[] = 'Biaya tambahan: ' . rupiah_text($trx['fee']);
    }
    if ($trx['deposit'] > 0) {
        $lines[] = 'Uang jaminan (deposit): ' . rupiah_text($trx['deposit']);
    }
    $lines[] = '*Total Tagihan: ' . rupiah_text($trx['total']) . '*';
    $lines[] = 'Status Pembayaran: ' . ($trx['payment_status'] === 'paid' ? 'LUNAS' : ($trx['amount_paid'] > 0 ? 'DP ' . rupiah_text($trx['amount_paid']) : 'Belum Lunas'));
    if ($trx['notes'] !== '') {
        $lines[] = 'Catatan: ' . $trx['notes'];
    }
    $lines[] = '--------------------------------';
    $lines[] = 'Mohon konfirmasi pesanan ini. Terima kasih!';
    return implode("\n", $lines);
}

function current_admin(): ?array
{
    if (empty($_SESSION['admin_id'])) {
        return null;
    }
    $stmt = db()->prepare('SELECT * FROM admins WHERE id = ?');
    $stmt->execute([(int) $_SESSION['admin_id']]);
    $row = $stmt->fetch();
    if (!$row) {
        unset($_SESSION['admin_id'], $_SESSION['admin_username']);
        return null;
    }
    return [
        'id' => (int) $row['id'],
        'username' => $row['username'],
        'default_password' => password_verify('admin123', $row['password_hash']),
    ];
}
