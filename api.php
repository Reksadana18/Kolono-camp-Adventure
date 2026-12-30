<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';

header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

$isHttps = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
session_name('kolono_admin');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => $isHttps,
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();

if (empty($_SESSION['csrf'])) {
    $_SESSION['csrf'] = bin2hex(random_bytes(32));
}

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$action = (string) ($_GET['action'] ?? '');

if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if ($method === 'POST') {
    $token = (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
    if ($token === '' || !hash_equals((string) $_SESSION['csrf'], $token)) {
        fail('Sesi keamanan kedaluwarsa. Silakan muat ulang halaman.', 403, ['csrf' => $_SESSION['csrf']]);
    }
}

function require_method(string $expected): void
{
    global $method;
    if ($method !== $expected) {
        fail('Metode HTTP tidak diizinkan.', 405);
    }
}

function require_admin(): array
{
    $admin = current_admin();
    if (!$admin) {
        fail('Silakan login sebagai admin terlebih dahulu.', 401);
    }
    return $admin;
}

function require_admin_username(): string
{
    $admin = require_admin();
    return $admin['username'];
}

const ALLOWED_ICONS = ['tent', 'backpack', 'stove', 'pot', 'chair', 'table', 'lamp', 'sleeping', 'flashlight', 'cooler', 'hammock', 'package', 'fire', 'compass'];
const ALLOWED_PAYMENT_METHODS = ['cash', 'transfer', 'qris'];
const ACTIVE_TRX_STATUSES = ['pending', 'confirmed'];

try {
    $pdo = db();

    switch ($action) {
        case 'me':
        case 'bootstrap': {
            require_method('GET');
            $admin = current_admin();
            $resp = [
                'ok' => true,
                'csrf' => $_SESSION['csrf'],
                'admin' => $admin,
                'settings' => public_settings(),
                'server_time' => now_sql(),
                'today' => date('Y-m-d'),
            ];
            if ($action === 'bootstrap' || !$admin) {
                $resp['products'] = fetch_products($admin ? false : true);
                if ($admin) {
                    $resp['public_products'] = fetch_products(true);
                }
            }
            json_response($resp);
            break;
        }

        case 'login': {
            require_method('POST');
            $lockedUntil = (int) ($_SESSION['login_locked_until'] ?? 0);
            if ($lockedUntil > time()) {
                $wait = $lockedUntil - time();
                fail("Terlalu banyak percobaan login. Coba lagi dalam $wait detik.", 429);
            }
            $body = read_json_body();
            $username = clean_str($body['username'] ?? '', 60);
            $password = is_string($body['password'] ?? null) ? $body['password'] : '';
            if ($username === '' || $password === '') {
                fail('Username dan password wajib diisi.', 400);
            }
            $stmt = $pdo->prepare('SELECT * FROM admins WHERE username = ? COLLATE NOCASE LIMIT 1');
            $stmt->execute([$username]);
            $row = $stmt->fetch();
            if (!$row || !password_verify($password, $row['password_hash'])) {
                $fails = (int) ($_SESSION['login_fail_count'] ?? 0) + 1;
                $_SESSION['login_fail_count'] = $fails;
                if ($fails >= 5) {
                    $_SESSION['login_locked_until'] = time() + 60;
                    $_SESSION['login_fail_count'] = 0;
                    fail('Terlalu banyak percobaan gagal. Akun dikunci sementara selama 60 detik.', 429);
                }
                usleep(300000);
                fail('Username atau password salah.', 401, ['remaining_attempts' => max(0, 5 - $fails)]);
            }
            session_regenerate_id(true);
            $_SESSION['admin_id'] = (int) $row['id'];
            $_SESSION['admin_username'] = $row['username'];
            $_SESSION['csrf'] = bin2hex(random_bytes(32));
            $_SESSION['login_fail_count'] = 0;
            unset($_SESSION['login_locked_until']);
            json_response([
                'ok' => true,
                'csrf' => $_SESSION['csrf'],
                'admin' => [
                    'id' => (int) $row['id'],
                    'username' => $row['username'],
                    'default_password' => password_verify('admin123', $row['password_hash']),
                ],
            ]);
            break;
        }

        case 'logout': {
            require_method('POST');
            $_SESSION = [];
            session_regenerate_id(true);
            $_SESSION['csrf'] = bin2hex(random_bytes(32));
            json_response(['ok' => true, 'csrf' => $_SESSION['csrf']]);
            break;
        }

        case 'track': {
            require_method('GET');
            $code = strtoupper(clean_str($_GET['code'] ?? '', 30));
            if ($code === '') {
                fail('Masukkan kode pesanan.', 400);
            }
            $stmt = $pdo->prepare('SELECT id FROM transactions WHERE code = ? LIMIT 1');
            $stmt->execute([$code]);
            $row = $stmt->fetch();
            if (!$row) {
                fail('Kode pesanan tidak ditemukan. Periksa kembali kode yang Anda masukkan.', 404);
            }
            $trx = get_transaction_full((int) $row['id']);
            unset($trx['created_by']);
            $settings = public_settings();
            $waUrl = 'https://wa.me/' . $settings['wa_number'] . '?text=' . rawurlencode(build_wa_message($trx, $settings));
            json_response(['ok' => true, 'transaction' => $trx, 'settings' => $settings, 'wa_url' => $waUrl]);
            break;
        }

        case 'checkout': {
            require_method('POST');
            $body = read_json_body();
            $settings = public_settings();
            $result = create_order($body, 'online', 'website', $settings);
            $trx = $result['transaction'];
            json_response([
                'ok' => true,
                'message' => 'Pesanan berhasil dibuat dan stok telah dicadangkan.',
                'transaction' => $trx,
                'wa_url' => 'https://wa.me/' . $settings['wa_number'] . '?text=' . rawurlencode($result['wa_message']),
            ]);
            break;
        }

        case 'admin_dashboard': {
            require_method('GET');
            require_admin();
            $settings = public_settings();
            $minAlert = (int) $settings['min_stock_alert'];
            $today = date('Y-m-d');
            $monthStart = date('Y-m-01');

            $sToday = $pdo->prepare("SELECT COALESCE(SUM(total),0), COUNT(*), COALESCE(SUM(amount_paid),0) FROM transactions WHERE status != 'cancelled' AND date(created_at) = ?");
            $sToday->execute([$today]);
            [$revenueToday, $countToday, $cashInToday] = array_values($sToday->fetch(PDO::FETCH_NUM));

            $sMonth = $pdo->prepare("SELECT COALESCE(SUM(total),0) FROM transactions WHERE status != 'cancelled' AND date(created_at) >= ?");
            $sMonth->execute([$monthStart]);
            $revenueMonth = (int) $sMonth->fetchColumn();

            $pendingCount = (int) $pdo->query("SELECT COUNT(*) FROM transactions WHERE status = 'pending'")->fetchColumn();
            $confirmedCount = (int) $pdo->query("SELECT COUNT(*) FROM transactions WHERE status = 'confirmed'")->fetchColumn();

            $outUnitsStmt = $pdo->query("SELECT COALESCE(SUM(ti.qty), 0) FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id WHERE t.status IN ('pending','confirmed') AND t.stock_released = 0");
            $unitsOut = (int) $outUnitsStmt->fetchColumn();

            $activeProdStmt = $pdo->prepare('SELECT COUNT(*), COALESCE(SUM(stock), 0) FROM products WHERE active = 1');
            $activeProdStmt->execute();
            [$totalProducts, $totalStock] = array_values($activeProdStmt->fetch(PDO::FETCH_NUM));

            $lowStmt = $pdo->prepare('SELECT * FROM products WHERE active = 1 AND stock <= ? ORDER BY stock ASC, name ASC LIMIT 8');
            $lowStmt->execute([$minAlert]);
            $lowStock = array_map('format_product', $lowStmt->fetchAll());

            $lowCountStmt = $pdo->prepare('SELECT COUNT(*) FROM products WHERE active = 1 AND stock <= ?');
            $lowCountStmt->execute([$minAlert]);
            $lowCount = (int) $lowCountStmt->fetchColumn();

            $daysId = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
            $chartStart = date('Y-m-d', strtotime('-6 days'));
            $chartStmt = $pdo->prepare("SELECT date(created_at) AS d, COALESCE(SUM(total), 0) AS omzet, COUNT(*) AS cnt FROM transactions WHERE status != 'cancelled' AND date(created_at) >= ? GROUP BY date(created_at)");
            $chartStmt->execute([$chartStart]);
            $chartMap = [];
            foreach ($chartStmt->fetchAll() as $r) {
                $chartMap[$r['d']] = ['omzet' => (int) $r['omzet'], 'count' => (int) $r['cnt']];
            }
            $chart = [];
            for ($i = 6; $i >= 0; $i--) {
                $d = date('Y-m-d', strtotime("-$i days"));
                $ts = strtotime($d);
                $chart[] = [
                    'date' => $d,
                    'label' => $daysId[(int) date('w', $ts)],
                    'date_label' => date('d/m', $ts),
                    'omzet' => $chartMap[$d]['omzet'] ?? 0,
                    'count' => $chartMap[$d]['count'] ?? 0,
                ];
            }

            $recentStmt = $pdo->query('SELECT id FROM transactions ORDER BY id DESC LIMIT 8');
            $recent = [];
            foreach ($recentStmt->fetchAll() as $r) {
                $recent[] = get_transaction_full((int) $r['id']);
            }

            json_response([
                'ok' => true,
                'stats' => [
                    'revenue_today' => (int) $revenueToday,
                    'cash_in_today' => (int) $cashInToday,
                    'count_today' => (int) $countToday,
                    'revenue_month' => $revenueMonth,
                    'pending_count' => $pendingCount,
                    'confirmed_count' => $confirmedCount,
                    'units_out' => $unitsOut,
                    'total_products' => (int) $totalProducts,
                    'total_stock' => (int) $totalStock,
                    'low_stock_count' => $lowCount,
                    'min_stock_alert' => $minAlert,
                ],
                'chart' => $chart,
                'low_stock' => $lowStock,
                'recent_transactions' => $recent,
            ]);
            break;
        }

        case 'admin_products': {
            require_method('GET');
            require_admin();
            json_response(['ok' => true, 'products' => fetch_products(false), 'settings' => public_settings()]);
            break;
        }

        case 'product_save': {
            require_method('POST');
            $adminUser = require_admin_username();
            $body = read_json_body();
            $id = isset($body['id']) && $body['id'] !== null && $body['id'] !== '' ? clean_int($body['id'], 1, 100000000) : null;

            $name = clean_str($body['name'] ?? '', 120);
            if ($name === '') {
                fail('Nama produk wajib diisi.', 400);
            }
            $category = clean_str($body['category'] ?? 'Perlengkapan', 60);
            if ($category === '') {
                $category = 'Perlengkapan';
            }
            $code = strtoupper(preg_replace('/[^A-Za-z0-9_-]/', '', (string) ($body['code'] ?? '')));
            $code = substr($code, 0, 30);

            $price = clean_int($body['price'] ?? 0, 0, 100000000);
            $stock = clean_int($body['stock'] ?? 0, 0, 1000000);
            $description = clean_str($body['description'] ?? '', 400);

            $featuresRaw = $body['features'] ?? [];
            if (is_string($featuresRaw)) {
                $featuresRaw = preg_split('/\r?\n/', $featuresRaw) ?: [];
            }
            if (!is_array($featuresRaw)) {
                $featuresRaw = [];
            }
            $features = [];
            foreach ($featuresRaw as $f) {
                $clean = clean_str($f, 100);
                if ($clean !== '') {
                    $features[] = $clean;
                }
                if (count($features) >= 20) {
                    break;
                }
            }

            $icon = clean_str($body['icon'] ?? 'tent', 30);
            if (!in_array($icon, ALLOWED_ICONS, true)) {
                $icon = 'tent';
            }
            $badge = clean_str($body['badge'] ?? '', 30);
            $featured = !empty($body['featured']) ? 1 : 0;
            $active = !array_key_exists('active', $body) || !empty($body['active']) ? 1 : 0;
            $sortOrder = isset($body['sort_order']) && is_numeric($body['sort_order']) ? (int) $body['sort_order'] : 99;

            $now = now_sql();

            if ($id !== null) {
                $existing = find_product_by_id($id);
                if (!$existing) {
                    fail('Produk tidak ditemukan.', 404);
                }
                if ($code === '') {
                    $code = $existing['code'];
                }
                $check = $pdo->prepare('SELECT id FROM products WHERE code = ? COLLATE NOCASE AND id != ?');
                $check->execute([$code, $id]);
                if ($check->fetch()) {
                    fail('Kode barang (SKU) "' . $code . '" sudah dipakai produk lain.', 409);
                }
                $stmt = $pdo->prepare('UPDATE products SET code = ?, name = ?, category = ?, price = ?, stock = ?, description = ?, features = ?, icon = ?, badge = ?, featured = ?, active = ?, sort_order = ?, updated_at = ? WHERE id = ?');
                $stmt->execute([$code, $name, $category, $price, $stock, $description, json_encode($features, JSON_UNESCAPED_UNICODE), $icon, $badge, $featured, $active, $sortOrder, $now, $id]);

                $beforeStock = (int) $existing['stock'];
                if ($beforeStock !== $stock) {
                    $delta = $stock - $beforeStock;
                    log_stock_movement($id, $name, $delta, $beforeStock, $stock, $delta > 0 ? 'in' : 'out', 'Perubahan stok lewat edit produk', $code, $adminUser);
                }
                $saved = format_product(find_product_by_id($id));
            } else {
                if ($code === '') {
                    $base = strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', $name) ?: 'PRD', 0, 6));
                    $code = $base . '-' . random_int(10, 99);
                    $check = $pdo->prepare('SELECT id FROM products WHERE code = ? COLLATE NOCASE');
                    $n = 1;
                    while (true) {
                        $check->execute([$code]);
                        if (!$check->fetch()) {
                            break;
                        }
                        $code = $base . '-' . random_int(10, 99) . $n++;
                    }
                } else {
                    $check = $pdo->prepare('SELECT id FROM products WHERE code = ? COLLATE NOCASE');
                    $check->execute([$code]);
                    if ($check->fetch()) {
                        fail('Kode barang (SKU) "' . $code . '" sudah dipakai produk lain.', 409);
                    }
                }

                $stmt = $pdo->prepare('INSERT INTO products (code, name, category, price, stock, description, features, icon, badge, featured, active, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
                $stmt->execute([$code, $name, $category, $price, $stock, $description, json_encode($features, JSON_UNESCAPED_UNICODE), $icon, $badge, $featured, $active, $sortOrder, $now, $now]);
                $newId = (int) $pdo->lastInsertId();
                if ($stock > 0) {
                    log_stock_movement($newId, $name, $stock, 0, $stock, 'in', 'Stok awal produk baru', $code, $adminUser);
                }
                $saved = format_product(find_product_by_id($newId));
            }

            json_response(['ok' => true, 'message' => 'Produk berhasil disimpan.', 'product' => $saved]);
            break;
        }

        case 'product_stock': {
            require_method('POST');
            $adminUser = require_admin_username();
            $body = read_json_body();
            $id = clean_int($body['id'] ?? 0, 1, 100000000);
            $mode = clean_str($body['mode'] ?? 'add', 20);
            if (!in_array($mode, ['add', 'subtract', 'set'], true)) {
                fail('Mode penyesuaian stok tidak valid.', 400);
            }
            $value = clean_int($body['value'] ?? 0, 0, 1000000);
            $reason = clean_str($body['reason'] ?? '', 150);
            if ($reason === '') {
                $reason = $mode === 'add' ? 'Penambahan stok barang' : ($mode === 'subtract' ? 'Pengurangan stok manual' : 'Koreksi stok opname');
            }

            $pdo->beginTransaction();
            try {
                $stmt = $pdo->prepare('SELECT * FROM products WHERE id = ?');
                $stmt->execute([$id]);
                $prod = $stmt->fetch();
                if (!$prod) {
                    throw new RuntimeException('Produk tidak ditemukan.');
                }
                $before = (int) $prod['stock'];
                if ($mode === 'add') {
                    $after = $before + $value;
                } elseif ($mode === 'subtract') {
                    $after = $before - $value;
                    if ($after < 0) {
                        throw new RuntimeException("Stok tidak cukup. Stok saat ini hanya $before unit.");
                    }
                } else {
                    $after = $value;
                }

                $up = $pdo->prepare('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?');
                $up->execute([$after, now_sql(), $id]);

                $type = $mode === 'add' ? 'in' : ($mode === 'subtract' ? 'out' : 'adjust');
                log_stock_movement($id, $prod['name'], $after - $before, $before, $after, $type, $reason, $prod['code'], $adminUser);
                $pdo->commit();
            } catch (RuntimeException $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                fail($e->getMessage(), 400);
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $e;
            }

            json_response(['ok' => true, 'message' => 'Stok berhasil diperbarui.', 'product' => format_product(find_product_by_id($id))]);
            break;
        }

        case 'product_toggle': {
            require_method('POST');
            require_admin_username();
            $body = read_json_body();
            $id = clean_int($body['id'] ?? 0, 1, 100000000);
            $prod = find_product_by_id($id);
            if (!$prod) {
                fail('Produk tidak ditemukan.', 404);
            }
            $active = array_key_exists('active', $body) ? (!empty($body['active']) ? 1 : 0) : ((int) $prod['active'] ? 0 : 1);
            $stmt = $pdo->prepare('UPDATE products SET active = ?, updated_at = ? WHERE id = ?');
            $stmt->execute([$active, now_sql(), $id]);
            json_response(['ok' => true, 'product' => format_product(find_product_by_id($id)), 'message' => $active ? 'Produk ditampilkan di katalog.' : 'Produk disembunyikan dari katalog.']);
            break;
        }

        case 'product_delete': {
            require_method('POST');
            require_admin_username();
            $body = read_json_body();
            $id = clean_int($body['id'] ?? 0, 1, 100000000);
            $prod = find_product_by_id($id);
            if (!$prod) {
                fail('Produk tidak ditemukan.', 404);
            }
            $chk = $pdo->prepare('SELECT COUNT(*) FROM transaction_items WHERE product_id = ?');
            $chk->execute([$id]);
            $usedCount = (int) $chk->fetchColumn();
            if ($usedCount > 0 || !empty($body['archive_only'])) {
                $pdo->prepare('UPDATE products SET active = 0, updated_at = ? WHERE id = ?')->execute([now_sql(), $id]);
                json_response(['ok' => true, 'archived' => true, 'message' => 'Produk memiliki riwayat transaksi, jadi diarsipkan (disembunyikan dari katalog & kasir) demi menjaga laporan.']);
            }
            $pdo->prepare('DELETE FROM products WHERE id = ?')->execute([$id]);
            json_response(['ok' => true, 'deleted' => true, 'message' => 'Produk berhasil dihapus permanen.']);
            break;
        }

        case 'stock_movements': {
            require_method('GET');
            require_admin();
            $limit = isset($_GET['limit']) ? max(1, min(300, (int) $_GET['limit'])) : 80;
            $productId = isset($_GET['product_id']) ? (int) $_GET['product_id'] : 0;
            if ($productId > 0) {
                $stmt = $pdo->prepare("SELECT * FROM stock_movements WHERE product_id = ? ORDER BY id DESC LIMIT $limit");
                $stmt->execute([$productId]);
            } else {
                $stmt = $pdo->query("SELECT * FROM stock_movements ORDER BY id DESC LIMIT $limit");
            }
            $rows = $stmt->fetchAll();
            $out = array_map(fn($r) => [
                'id' => (int) $r['id'],
                'product_id' => $r['product_id'] !== null ? (int) $r['product_id'] : null,
                'product_name' => $r['product_name'],
                'change_qty' => (int) $r['change_qty'],
                'stock_before' => (int) $r['stock_before'],
                'stock_after' => (int) $r['stock_after'],
                'type' => $r['type'],
                'reason' => $r['reason'],
                'reference' => $r['reference'],
                'admin_username' => $r['admin_username'],
                'created_at' => $r['created_at'],
                'created_at_label' => date('d/m/Y H:i', strtotime($r['created_at'])),
            ], $rows);
            json_response(['ok' => true, 'movements' => $out]);
            break;
        }

        case 'admin_transactions': {
            require_method('GET');
            require_admin();
            $limit = isset($_GET['limit']) ? max(1, min(1000, (int) $_GET['limit'])) : 500;
            json_response(['ok' => true, 'transactions' => list_transactions($limit)]);
            break;
        }

        case 'pos_checkout': {
            require_method('POST');
            $adminUser = require_admin_username();
            $body = read_json_body();
            $result = create_order($body, 'pos', $adminUser, public_settings());
            $trx = $result['transaction'];
            $waCustomerUrl = null;
            if ($trx['customer_wa'] !== '') {
                $waCustomerUrl = 'https://wa.me/' . $trx['customer_wa'] . '?text=' . rawurlencode($result['wa_message']);
            }
            json_response([
                'ok' => true,
                'message' => 'Transaksi berhasil disimpan.',
                'transaction' => $trx,
                'wa_customer_url' => $waCustomerUrl,
                'wa_store_url' => 'https://wa.me/' . public_settings()['wa_number'] . '?text=' . rawurlencode($result['wa_message']),
            ]);
            break;
        }

        case 'transaction_status': {
            require_method('POST');
            $adminUser = require_admin_username();
            $body = read_json_body();
            $id = clean_int($body['id'] ?? 0, 1, 100000000);
            $status = clean_str($body['status'] ?? '', 20);
            if (!in_array($status, ['pending', 'confirmed', 'completed', 'cancelled'], true)) {
                fail('Status transaksi tidak valid.', 400);
            }

            $pdo->beginTransaction();
            try {
                $stmt = $pdo->prepare('SELECT * FROM transactions WHERE id = ?');
                $stmt->execute([$id]);
                $trx = $stmt->fetch();
                if (!$trx) {
                    throw new RuntimeException('Transaksi tidak ditemukan.');
                }

                $itemsStmt = $pdo->prepare('SELECT * FROM transaction_items WHERE transaction_id = ?');
                $itemsStmt->execute([$id]);
                $items = $itemsStmt->fetchAll();

                $released = (int) $trx['stock_released'];
                $isActiveTarget = in_array($status, ACTIVE_TRX_STATUSES, true);

                if ($isActiveTarget && $released === 1) {
                    foreach ($items as $it) {
                        if ($it['product_id'] === null) {
                            continue;
                        }
                        $pStmt = $pdo->prepare('SELECT * FROM products WHERE id = ?');
                        $pStmt->execute([(int) $it['product_id']]);
                        $p = $pStmt->fetch();
                        if (!$p) {
                            continue;
                        }
                        $qty = (int) $it['qty'];
                        $before = (int) $p['stock'];
                        $up = $pdo->prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?');
                        $up->execute([$qty, now_sql(), (int) $it['product_id'], $qty]);
                        if ($up->rowCount() !== 1) {
                            throw new RuntimeException("Stok {$p['name']} tidak cukup untuk mengaktifkan kembali pesanan ini (tersisa $before unit, dibutuhkan $qty).");
                        }
                        log_stock_movement((int) $it['product_id'], $it['product_name'], -$qty, $before, $before - $qty, 'reopen', 'Pesanan diaktifkan kembali', $trx['code'], $adminUser);
                    }
                } elseif (!$isActiveTarget && $released === 0) {
                    foreach ($items as $it) {
                        if ($it['product_id'] === null) {
                            continue;
                        }
                        $pStmt = $pdo->prepare('SELECT stock FROM products WHERE id = ?');
                        $pStmt->execute([(int) $it['product_id']]);
                        $before = $pStmt->fetchColumn();
                        if ($before === false) {
                            continue;
                        }
                        $before = (int) $before;
                        $qty = (int) $it['qty'];
                        $pdo->prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?')->execute([$qty, now_sql(), (int) $it['product_id']]);
                        $type = $status === 'completed' ? 'return' : 'cancel';
                        $reason = $status === 'completed' ? 'Barang dikembalikan (sewa selesai)' : 'Pesanan dibatalkan';
                        log_stock_movement((int) $it['product_id'], $it['product_name'], $qty, $before, $before + $qty, $type, $reason, $trx['code'], $adminUser);
                    }
                }

                $releasedNew = $isActiveTarget ? 0 : 1;
                $upTrx = $pdo->prepare('UPDATE transactions SET status = ?, stock_released = ?, updated_at = ? WHERE id = ?');
                $upTrx->execute([$status, $releasedNew, now_sql(), $id]);
                $pdo->commit();
            } catch (RuntimeException $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                fail($e->getMessage(), 409);
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $e;
            }

            $full = get_transaction_full($id);
            json_response(['ok' => true, 'message' => 'Status pesanan diperbarui menjadi "' . $full['status_label'] . '".', 'transaction' => $full]);
            break;
        }

        case 'transaction_payment': {
            require_method('POST');
            require_admin_username();
            $body = read_json_body();
            $id = clean_int($body['id'] ?? 0, 1, 100000000);
            $existing = get_transaction_full($id);
            if (!$existing) {
                fail('Transaksi tidak ditemukan.', 404);
            }

            $methodPay = clean_str($body['payment_method'] ?? $existing['payment_method'], 20);
            if (!in_array($methodPay, ALLOWED_PAYMENT_METHODS, true)) {
                $methodPay = 'cash';
            }
            $discount = isset($body['discount']) ? clean_int($body['discount'], 0, 100000000) : $existing['discount'];
            if ($discount > $existing['subtotal']) {
                fail('Diskon tidak boleh melebihi subtotal.', 400);
            }
            $fee = isset($body['fee']) ? clean_int($body['fee'], 0, 100000000) : $existing['fee'];
            $deposit = isset($body['deposit']) ? clean_int($body['deposit'], 0, 100000000) : $existing['deposit'];
            $total = max(0, $existing['subtotal'] - $discount) + $fee + $deposit;
            $amountPaid = isset($body['amount_paid']) ? clean_int($body['amount_paid'], 0, 1000000000) : min($existing['amount_paid'], $total);
            $notes = array_key_exists('notes', $body) ? clean_str($body['notes'], 1000) : $existing['notes'];
            $payStatus = $amountPaid >= $total ? 'paid' : 'unpaid';

            $stmt = $pdo->prepare('UPDATE transactions SET discount = ?, fee = ?, deposit = ?, total = ?, payment_method = ?, payment_status = ?, amount_paid = ?, notes = ?, updated_at = ? WHERE id = ?');
            $stmt->execute([$discount, $fee, $deposit, $total, $methodPay, $payStatus, $amountPaid, $notes, now_sql(), $id]);

            json_response(['ok' => true, 'message' => 'Data pembayaran berhasil disimpan.', 'transaction' => get_transaction_full($id)]);
            break;
        }

        case 'settings_save': {
            require_method('POST');
            require_admin_username();
            $body = read_json_body();
            $current = public_settings();

            $storeName = array_key_exists('store_name', $body) ? clean_str($body['store_name'], 100) : $current['store_name'];
            if ($storeName === '') {
                fail('Nama toko wajib diisi.', 400);
            }
            $rawWa = array_key_exists('wa_number', $body) ? clean_str($body['wa_number'], 30) : $current['wa_number'];
            $waDigits = preg_replace('/\D+/', '', $rawWa) ?? '';
            if ($waDigits === '' || strlen($waDigits) < 9 || strlen($waDigits) > 16) {
                fail('Nomor WhatsApp toko tidak valid (contoh: 082260069725).', 400);
            }
            $normalizedWa = normalize_wa_phone($rawWa);
            if (strlen($normalizedWa) < 10 || !str_starts_with($normalizedWa, '62')) {
                fail('Nomor WhatsApp toko harus berupa nomor Indonesia yang valid (contoh: 082260069725).', 400);
            }
            $minStock = array_key_exists('min_stock_alert', $body) ? clean_int($body['min_stock_alert'], 0, 1000) : (int) $current['min_stock_alert'];

            set_setting('store_name', $storeName);
            set_setting('wa_number', $normalizedWa);
            if (array_key_exists('instagram', $body)) {
                set_setting('instagram', clean_str($body['instagram'], 100));
            }
            if (array_key_exists('store_address', $body)) {
                set_setting('store_address', clean_str($body['store_address'], 300));
            }
            if (array_key_exists('store_hours', $body)) {
                set_setting('store_hours', clean_str($body['store_hours'], 100));
            }
            if (array_key_exists('receipt_footer', $body)) {
                set_setting('receipt_footer', clean_str($body['receipt_footer'], 300));
            }
            set_setting('min_stock_alert', (string) $minStock);

            json_response(['ok' => true, 'message' => 'Pengaturan toko berhasil disimpan.', 'settings' => public_settings()]);
            break;
        }

        case 'change_credentials': {
            require_method('POST');
            $admin = require_admin();
            $body = read_json_body();
            $currentPassword = is_string($body['current_password'] ?? null) ? $body['current_password'] : '';
            $newPassword = is_string($body['new_password'] ?? null) ? $body['new_password'] : '';
            $newUsername = clean_str($body['new_username'] ?? $admin['username'], 40);

            $stmt = $pdo->prepare('SELECT * FROM admins WHERE id = ?');
            $stmt->execute([$admin['id']]);
            $row = $stmt->fetch();
            if (!$row || !password_verify($currentPassword, $row['password_hash'])) {
                fail('Password saat ini salah.', 400);
            }
            if (strlen($newPassword) < 8) {
                fail('Password baru minimal 8 karakter.', 400);
            }
            if ($newUsername === '' || !preg_match('/^[A-Za-z0-9_.-]{3,40}$/', $newUsername)) {
                fail('Username baru minimal 3 karakter dan hanya boleh huruf, angka, titik, strip, atau underscore.', 400);
            }
            $uStmt = $pdo->prepare('SELECT id FROM admins WHERE username = ? COLLATE NOCASE AND id != ?');
            $uStmt->execute([$newUsername, $admin['id']]);
            if ($uStmt->fetch()) {
                fail('Username tersebut sudah digunakan.', 409);
            }

            $up = $pdo->prepare('UPDATE admins SET username = ?, password_hash = ?, updated_at = ? WHERE id = ?');
            $up->execute([$newUsername, password_hash($newPassword, PASSWORD_DEFAULT), now_sql(), $admin['id']]);
            session_regenerate_id(true);
            $_SESSION['admin_id'] = (int) $admin['id'];
            $_SESSION['admin_username'] = $newUsername;

            json_response(['ok' => true, 'message' => 'Username dan password admin berhasil diperbarui.', 'admin' => current_admin()]);
            break;
        }

        default:
            fail('Endpoint tidak ditemukan.', 404);
    }
} catch (PDOException $e) {
    error_log('[Kolono PDO Error] ' . $e->getMessage());
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    fail('Terjadi gangguan database. Silakan coba lagi.', 500);
} catch (Throwable $e) {
    error_log('[Kolono Error] ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    fail('Terjadi kesalahan pada server: ' . $e->getMessage(), 500);
}

function create_order(array $body, string $source, string $createdBy, array $settings): array
{
    global $pdo;

    $customerName = clean_str($body['customer_name'] ?? '', 100);
    $customerPhone = clean_str($body['customer_phone'] ?? '', 30);

    if ($source === 'online') {
        if ($customerName === '' || strlen($customerName) < 2) {
            fail('Nama lengkap pemesan wajib diisi.', 400);
        }
        $phoneDigits = preg_replace('/\D+/', '', $customerPhone) ?? '';
        if (strlen($phoneDigits) < 9 || strlen($phoneDigits) > 16) {
            fail('Nomor WhatsApp/HP tidak valid. Contoh: 081234567890.', 400);
        }
    } else {
        if ($customerName === '') {
            $customerName = 'Pelanggan Umum';
        }
        if ($customerPhone !== '') {
            $phoneDigits = preg_replace('/\D+/', '', $customerPhone) ?? '';
            if (strlen($phoneDigits) < 9 || strlen($phoneDigits) > 16) {
                fail('Nomor HP pelanggan tidak valid (isi minimal 9 angka atau kosongkan).', 400);
            }
        }
    }

    $today = date('Y-m-d');
    $startDate = clean_str($body['start_date'] ?? $today, 10) ?: $today;
    $endDate = clean_str($body['end_date'] ?? $startDate, 10) ?: $startDate;
    $days = compute_days($startDate, $endDate);

    if ($source === 'online' && $startDate < $today) {
        fail('Tanggal mulai sewa tidak boleh sebelum hari ini.', 400);
    }
    if ($days > 365) {
        fail('Durasi sewa maksimal 365 hari.', 400);
    }

    $itemsRaw = $body['items'] ?? null;
    if (!is_array($itemsRaw) || count($itemsRaw) === 0) {
        fail('Pilih minimal satu perlengkapan terlebih dahulu.', 400);
    }

    $merged = [];
    foreach ($itemsRaw as $it) {
        if (!is_array($it)) {
            fail('Format daftar barang tidak valid.', 400);
        }
        $pid = clean_int($it['product_id'] ?? 0, 1, 100000000);
        $qty = clean_int($it['qty'] ?? 0, 1, 999);
        $merged[$pid] = ($merged[$pid] ?? 0) + $qty;
        if ($merged[$pid] > 999) {
            fail('Jumlah per produk maksimal 999 unit.', 400);
        }
    }

    $paymentMethod = clean_str($body['payment_method'] ?? ($source === 'pos' ? 'cash' : 'transfer'), 20);
    if (!in_array($paymentMethod, ALLOWED_PAYMENT_METHODS, true)) {
        $paymentMethod = $source === 'pos' ? 'cash' : 'transfer';
    }

    if ($source === 'pos') {
        $discount = isset($body['discount']) && $body['discount'] !== '' ? clean_int($body['discount'], 0, 100000000) : 0;
        $fee = isset($body['fee']) && $body['fee'] !== '' ? clean_int($body['fee'], 0, 100000000) : 0;
        $deposit = isset($body['deposit']) && $body['deposit'] !== '' ? clean_int($body['deposit'], 0, 100000000) : 0;
        $status = clean_str($body['status'] ?? 'confirmed', 20);
        if (!in_array($status, ['pending', 'confirmed'], true)) {
            $status = 'confirmed';
        }
    } else {
        $discount = 0;
        $fee = 0;
        $deposit = 0;
        $status = 'pending';
    }

    $notes = clean_str($body['notes'] ?? '', 1000);
    $now = now_sql();

    $pdo->beginTransaction();
    try {
        $code = generate_trx_code();
        $subtotal = 0;
        $preparedItems = [];

        foreach ($merged as $pid => $qty) {
            $stmt = $pdo->prepare('SELECT * FROM products WHERE id = ?');
            $stmt->execute([$pid]);
            $prod = $stmt->fetch();
            if (!$prod || !(int) $prod['active']) {
                throw new RuntimeException('Salah satu produk sudah tidak tersedia di katalog. Silakan muat ulang halaman.');
            }
            $stockBefore = (int) $prod['stock'];
            if ($stockBefore < $qty) {
                throw new RuntimeException("Stok {$prod['name']} tidak mencukupi. Stok tersedia: $stockBefore unit, diminta: $qty unit.");
            }

            $up = $pdo->prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?');
            $up->execute([$qty, $now, $pid, $qty]);
            if ($up->rowCount() !== 1) {
                throw new RuntimeException("Stok {$prod['name']} baru saja berubah. Silakan coba lagi.");
            }

            log_stock_movement($pid, $prod['name'], -$qty, $stockBefore, $stockBefore - $qty, 'order', $source === 'pos' ? 'Transaksi kasir' : 'Pesanan online pelanggan', $code, $createdBy);

            $price = (int) $prod['price'];
            $lineTotal = $price * $qty * $days;
            $subtotal += $lineTotal;
            $preparedItems[] = [
                'product_id' => $pid,
                'product_name' => $prod['name'],
                'code' => $prod['code'],
                'price' => $price,
                'qty' => $qty,
                'subtotal' => $lineTotal,
            ];
        }

        if ($discount > $subtotal) {
            throw new RuntimeException('Diskon tidak boleh melebihi subtotal belanja.');
        }

        $total = max(0, $subtotal - $discount) + $fee + $deposit;
        if ($source === 'pos') {
            if (isset($body['amount_paid']) && $body['amount_paid'] !== '' && $body['amount_paid'] !== null) {
                $amountPaid = clean_int($body['amount_paid'], 0, 1000000000);
            } else {
                $amountPaid = $paymentMethod === 'cash' ? $total : $total;
            }
        } else {
            $amountPaid = 0;
        }
        $payStatus = $amountPaid >= $total ? 'paid' : 'unpaid';
        $released = in_array($status, ACTIVE_TRX_STATUSES, true) ? 0 : 1;

        $ins = $pdo->prepare('INSERT INTO transactions (code, source, customer_name, customer_phone, start_date, end_date, days, status, subtotal, discount, fee, deposit, total, payment_method, payment_status, amount_paid, notes, stock_released, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $ins->execute([
            $code, $source, $customerName, $customerPhone, $startDate, $endDate, $days, $status,
            $subtotal, $discount, $fee, $deposit, $total, $paymentMethod, $payStatus, $amountPaid,
            $notes, $released, $createdBy, $now, $now
        ]);
        $trxId = (int) $pdo->lastInsertId();

        $insItem = $pdo->prepare('INSERT INTO transaction_items (transaction_id, product_id, product_name, code, price, qty, subtotal) VALUES (?, ?, ?, ?, ?, ?, ?)');
        foreach ($preparedItems as $pi) {
            $insItem->execute([$trxId, $pi['product_id'], $pi['product_name'], $pi['code'], $pi['price'], $pi['qty'], $pi['subtotal']]);
        }

        $pdo->commit();
    } catch (RuntimeException $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        fail($e->getMessage(), 409);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    $trx = get_transaction_full($trxId);
    return [
        'transaction' => $trx,
        'wa_message' => build_wa_message($trx, $settings),
    ];
}
