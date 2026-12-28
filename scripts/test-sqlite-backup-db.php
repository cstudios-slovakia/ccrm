<?php
/**
 * Integration test suite for the Koperniq backup engine:
 *  - public/api/backups_schema.php (CREATE + heal + ensure)
 *  - scripts/backup/sqlite_backup_lib.php (SQLite + pure-PHP SQL snapshots, redaction, PRAGMA quick_check, verified restore)
 *  - scripts/backup/backup_crypto_lib.php (KPRNQSEAL1, KPRNQENC1\0, 0-byte edge case, tamper/wrong-key/truncation failures)
 *  - scripts/backup/backup_decryptor_html.php (cross-language Node WebCrypto decryption!)
 *
 * Uses CCRM_TEST_DSN & CCRM_TEST_DST_DSN (with CCRM_TEST_USER / CCRM_TEST_PASS) or creates/drops
 * scratch DBs `tmp_bkp_src` and `tmp_bkp_dst` on 127.0.0.1:3308. Refuses non-empty databases.
 */

if (php_sapi_name() !== 'cli') {
    exit("CLI only\n");
}

$root = dirname(__DIR__);
require_once $root . '/public/api/schema.php';
require_once $root . '/public/api/backups_schema.php';
require_once $root . '/scripts/backup/sqlite_backup_lib.php';
require_once $root . '/scripts/backup/backup_crypto_lib.php';
require_once $root . '/scripts/backup/backup_decryptor_html.php';

$passed = 0;
$failed = 0;

function t_assert(bool $cond, string $label, string $detail = ''): void
{
    global $passed, $failed;
    if ($cond) {
        $passed++;
        echo "  PASS  {$label}\n";
    } else {
        $failed++;
        fwrite(STDERR, "  FAIL  {$label}" . ($detail !== '' ? " — {$detail}" : '') . "\n");
    }
}

function t_expect_throws(callable $fn, string $label): void
{
    try {
        $fn();
        t_assert(false, $label, 'expected exception, none thrown');
    } catch (\Throwable $e) {
        t_assert(true, $label . ' (' . $e->getMessage() . ')');
    }
}

function t_parse_dsn(string $dsn): array
{
    $out = ['host' => '127.0.0.1', 'port' => 3306, 'dbname' => ''];
    if (preg_match('/host=([^;]+)/', $dsn, $m)) $out['host'] = $m[1];
    if (preg_match('/port=([^;]+)/', $dsn, $m)) $out['port'] = (int)$m[1];
    if (preg_match('/dbname=([^;]+)/', $dsn, $m)) $out['dbname'] = $m[1];
    return $out;
}

$user = getenv('CCRM_TEST_USER') ?: 'root';
$pass = getenv('CCRM_TEST_PASS') !== false ? getenv('CCRM_TEST_PASS') : 'ccrm_root_password';
$envSrcDsn = getenv('CCRM_TEST_DSN') ?: '';
$envDstDsn = getenv('CCRM_TEST_DST_DSN') ?: '';

$createdSrc = false;
$createdDst = false;

if ($envSrcDsn !== '' && $envDstDsn !== '') {
    $srcInfo = t_parse_dsn($envSrcDsn);
    $dstInfo = t_parse_dsn($envDstDsn);
    $srcDb = $srcInfo['dbname'];
    $dstDb = $dstInfo['dbname'];
    $srcPdo = new PDO($envSrcDsn, $user, $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $dstPdo = new PDO($envDstDsn, $user, $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
} else {
    $host = '127.0.0.1';
    $port = 3308;
    $srcDb = 'tmp_bkp_src_' . bin2hex(random_bytes(3));
    $dstDb = 'tmp_bkp_dst_' . bin2hex(random_bytes(3));
    $adminPdo = new PDO("mysql:host={$host};port={$port};charset=utf8mb4", $user, $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $adminPdo->exec("CREATE DATABASE `{$srcDb}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    $createdSrc = true;
    $adminPdo->exec("CREATE DATABASE `{$dstDb}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    $createdDst = true;
    $srcInfo = ['host' => $host, 'port' => $port, 'dbname' => $srcDb];
    $dstInfo = ['host' => $host, 'port' => $port, 'dbname' => $dstDb];
    $srcPdo = new PDO("mysql:host={$host};port={$port};dbname={$srcDb};charset=utf8mb4", $user, $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $dstPdo = new PDO("mysql:host={$host};port={$port};dbname={$dstDb};charset=utf8mb4", $user, $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
}

$tmpDir = sys_get_temp_dir() . '/kprnq_bkp_test_' . bin2hex(random_bytes(5));
mkdir($tmpDir, 0700, true);

try {
    // Refuse non-empty databases!
    $srcTables = $srcPdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
    $dstTables = $dstPdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
    if ($srcTables || $dstTables) {
        throw new RuntimeException('Refusing to run against non-empty test database(s).');
    }

    echo "=== 1. Schema creation & healing ===\n";
    ccrm_backups_ensure_tables($srcPdo);
    foreach (['backup_destinations', 'backup_runs', 'backup_synced_files', 'backup_alert_settings'] as $tbl) {
        t_assert(ccrm_table_exists($srcPdo, $tbl), "table {$tbl} exists");
    }
    t_assert(ccrm_index_exists($srcPdo, 'backup_runs', 'idx_bkr_dest_started'), 'backup_runs index idx_bkr_dest_started exists');

    // Seed rich test fixtures
    $srcPdo->exec("CREATE TABLE `test_items` (
        `id` INT PRIMARY KEY,
        `title` VARCHAR(255) NULL,
        `empty_vs_null` VARCHAR(64) NULL,
        `amount` DECIMAL(12,3) NOT NULL,
        `meta_json` JSON NULL,
        `secret_note` TEXT NULL,
        `bin_blob` BLOB NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");

    $srcPdo->exec("CREATE TABLE `proj_data_test` (
        `id` VARCHAR(32) PRIMARY KEY,
        `label` VARCHAR(120) NOT NULL,
        `price` DECIMAL(12,3) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");

    $srcPdo->exec("CREATE TABLE `user_remember_tokens` (
        `id` INT PRIMARY KEY,
        `user_id` VARCHAR(32) NOT NULL,
        `token_hash` VARCHAR(128) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");

    $srcPdo->exec("CREATE TABLE `password_resets` (
        `id` INT PRIMARY KEY,
        `email` VARCHAR(128) NOT NULL,
        `token` VARCHAR(128) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");

    $skHu = 'Príliš žltý kôň — Árvíztűrő tükörfúrógép € 100%';
    $jsonVal = json_encode(['lang' => 'sk/hu', 'secret' => 'enc:v1:QWJjRGVmMTIz+/=', 'nested' => ['a' => 1, 'b' => 'úóőüű']], JSON_UNESCAPED_UNICODE);
    $rawBin = "\x00\x01\x02\xff\xfeBIN";

    $ins = $srcPdo->prepare('INSERT INTO `test_items` (`id`, `title`, `empty_vs_null`, `amount`, `meta_json`, `secret_note`, `bin_blob`) VALUES (?, ?, ?, ?, ?, ?, ?)');
    $ins->execute([1, $skHu, null, '2.345', $jsonVal, 'token=enc:v1:YWJjZGVm+/== done', $rawBin]);
    $ins->execute([2, 'Empty string row', '', '123456.789', json_encode(['k' => 'v']), 'clean', '']);

    $srcPdo->prepare('INSERT INTO `proj_data_test` (`id`, `label`, `price`) VALUES (?, ?, ?)')->execute(['pdt-1', 'Dynamická tabuľka űő', '99.950']);
    $srcPdo->prepare('INSERT INTO `user_remember_tokens` (`id`, `user_id`, `token_hash`) VALUES (?, ?, ?)')->execute([1, 'u1', 'should_be_empty']);
    $srcPdo->prepare('INSERT INTO `password_resets` (`id`, `email`, `token`) VALUES (?, ?, ?)')->execute([1, 'a@b.sk', 'should_be_empty']);

    // Also test transient table skipping + backup_destinations.config_json secret redaction
    $srcPdo->prepare('INSERT INTO `backup_destinations` (`id`, `name`, `driver`, `config_json`, `created_at`, `updated_at`) VALUES (?, ?, ?, ?, NOW(), NOW())')
        ->execute(['dst-1', 'S3 Target', 's3', '{"secretKey":"enc:v1:U2VjcmV0S2V5+/="}']);
    $srcPdo->prepare('INSERT INTO `backup_runs` (`destination_id`, `trigger_source`, `status`, `started_at`) VALUES (?, ?, ?, NOW())')
        ->execute(['dst-1', 'manual', 'ok']);
    $srcPdo->prepare('INSERT INTO `backup_synced_files` (`destination_id`, `rel_path`, `size_bytes`, `mtime`, `sha256`, `synced_at`) VALUES (?, ?, ?, ?, ?, NOW())')
        ->execute(['dst-1', 'a/b.png', 12, 1700000000, str_repeat('a', 64)]);

    $dbCfg = ['host' => $srcInfo['host'], 'port' => $srcInfo['port'], 'name' => $srcDb, 'user' => $user, 'pass' => $pass];

    echo "=== 2. SQLite snapshot creation, redaction, PRAGMA quick_check ===\n";
    $snapGz = "{$tmpDir}/snap.sqlite.gz";
    $snapRes = ccrm_sqlite_snapshot_create($dbCfg, $snapGz, [
        'format' => 'sqlite',
        'redactSecrets' => true,
        'appVersion' => '1.15.test',
        'sourceHost' => 'test-box',
        'dataVersion' => 'dv-42',
    ]);
    t_assert($snapRes['ok'] === true, 'sqlite snapshot ok');
    t_assert(is_file($snapGz) && $snapRes['gzBytes'] > 0, 'sqlite.gz file created');
    t_assert($snapRes['sha256'] === hash_file('sha256', $snapGz), 'snapshot sha256 matches file');

    $unzSqlite = "{$tmpDir}/check.sqlite";
    ccrm_sqlite_gunzip_file($snapGz, $unzSqlite);
    $sq = new PDO('sqlite:' . $unzSqlite, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    t_assert($sq->query('PRAGMA quick_check')->fetchColumn() === 'ok', 'PRAGMA quick_check === ok');

    $sqTables = $sq->query("SELECT name FROM sqlite_master WHERE type='table'")->fetchAll(PDO::FETCH_COLUMN);
    t_assert(!in_array('backup_runs', $sqTables, true), 'transient backup_runs skipped');
    t_assert(!in_array('backup_synced_files', $sqTables, true), 'transient backup_synced_files skipped');
    t_assert(in_array('proj_data_test', $sqTables, true), 'dynamic proj_data_test captured');
    t_assert((int)$sq->query('SELECT COUNT(*) FROM user_remember_tokens')->fetchColumn() === 0, 'user_remember_tokens redacted to 0 rows');
    t_assert((int)$sq->query('SELECT COUNT(*) FROM password_resets')->fetchColumn() === 0, 'password_resets redacted to 0 rows');

    $r1 = $sq->query('SELECT title, empty_vs_null, amount, meta_json, secret_note FROM test_items WHERE id = 1')->fetch(PDO::FETCH_ASSOC);
    $r2 = $sq->query('SELECT empty_vs_null, amount FROM test_items WHERE id = 2')->fetch(PDO::FETCH_ASSOC);
    t_assert($r1['title'] === $skHu, 'SQLite preserves UTF-8 SK/HU text');
    t_assert($r1['empty_vs_null'] === null, 'SQLite preserves NULL');
    t_assert($r2['empty_vs_null'] === '', 'SQLite preserves empty string distinct from NULL');
    t_assert($r1['amount'] === '2.345', 'SQLite preserves exact DECIMAL(12,3) 2.345');
    t_assert(str_contains($r1['secret_note'], '[REDACTED_IN_BACKUP]') && !str_contains($r1['secret_note'], 'enc:v1:'), 'enc:v1: redacted in text column');
    t_assert(str_contains($r1['meta_json'], '[REDACTED_IN_BACKUP]') && !str_contains($r1['meta_json'], 'enc:v1:'), 'enc:v1: redacted in JSON column');

    $dstCfgJson = (string)$sq->query("SELECT config_json FROM backup_destinations WHERE id = 'dst-1'")->fetchColumn();
    t_assert(str_contains($dstCfgJson, '[REDACTED_IN_BACKUP]') && !str_contains($dstCfgJson, 'enc:v1:'), 'enc:v1: redacted in backup_destinations.config_json');
    $sq = null;

    echo "=== 3. Pure-PHP SQL snapshot ===\n";
    $sqlGz = "{$tmpDir}/snap.sql.gz";
    $sqlRes = ccrm_sqlite_snapshot_create($dbCfg, $sqlGz, ['format' => 'sql', 'redactSecrets' => true]);
    t_assert($sqlRes['ok'] === true && $sqlRes['format'] === 'sql', 'sql snapshot ok');
    $sqlText = gzdecode((string)file_get_contents($sqlGz));
    t_assert(is_string($sqlText) && str_contains($sqlText, 'DROP TABLE IF EXISTS `proj_data_test`'), 'sql dump includes proj_data_test');
    t_assert(str_contains($sqlText, '2.345') && str_contains($sqlText, $skHu), 'sql dump preserves DECIMAL and SK/HU UTF-8');
    t_assert(!str_contains($sqlText, 'enc:v1:') && !str_contains($sqlText, 'should_be_empty'), 'sql dump redacts secrets and auth tokens');

    echo "=== 4. Crypto round-trips, tamper/wrong-key/truncation & 0-byte edge case ===\n";
    $kp = ccrm_backup_keygen_p256();
    $kpWrong = ccrm_backup_keygen_p256();
    t_assert($kp['publicKeySpkiB64'] !== '' && str_contains($kp['privateKeyPem'], 'BEGIN PRIVATE KEY'), 'keygen produces SPKI b64 and PKCS#8 PEM');
    t_assert(strlen($kp['fingerprint']) === 64, 'keygen fingerprint is SHA-256 hex');

    $sealFile = "{$tmpDir}/snap.sqlite.gz.seal";
    $encFile = "{$tmpDir}/snap.sqlite.gz.enc";
    $passphrase = 'SúperTajnéHeslo!2026';

    $sealInfo = ccrm_backup_encrypt_file($snapGz, $sealFile, 'public_key', ['publicKeySpkiB64' => $kp['publicKeySpkiB64']]);
    t_assert($sealInfo['ext'] === '.seal' && substr((string)file_get_contents($sealFile), 0, 10) === 'KPRNQSEAL1', 'KPRNQSEAL1 header correct');

    $encInfo = ccrm_backup_encrypt_file($snapGz, $encFile, 'passphrase', ['passphrase' => $passphrase]);
    t_assert($encInfo['ext'] === '.enc' && substr((string)file_get_contents($encFile), 0, 10) === "KPRNQENC1\x00", 'KPRNQENC1 header correct');

    $decSeal = "{$tmpDir}/dec_seal.gz";
    $decEnc = "{$tmpDir}/dec_enc.gz";
    ccrm_backup_decrypt_file($sealFile, $decSeal, ['privateKeyPem' => $kp['privateKeyPem']]);
    ccrm_backup_decrypt_file($encFile, $decEnc, ['passphrase' => $passphrase]);
    t_assert(hash_file('sha256', $decSeal) === hash_file('sha256', $snapGz), 'KPRNQSEAL1 PHP round-trip lossless');
    t_assert(hash_file('sha256', $decEnc) === hash_file('sha256', $snapGz), 'KPRNQENC1 PHP round-trip lossless');

    // Wrong key / wrong passphrase
    t_expect_throws(fn() => ccrm_backup_decrypt_file($sealFile, "{$tmpDir}/bad1", ['privateKeyPem' => $kpWrong['privateKeyPem']]), 'KPRNQSEAL1 rejects wrong private key');
    t_expect_throws(fn() => ccrm_backup_decrypt_file($encFile, "{$tmpDir}/bad2", ['passphrase' => 'wrong-pass']), 'KPRNQENC1 rejects wrong passphrase');

    // Tampered byte
    $tampered = "{$tmpDir}/tampered.seal";
    $rawSeal = (string)file_get_contents($sealFile);
    $rawSeal[strlen($rawSeal) - 5] = chr(ord($rawSeal[strlen($rawSeal) - 5]) ^ 0xff);
    file_put_contents($tampered, $rawSeal);
    t_expect_throws(fn() => ccrm_backup_decrypt_file($tampered, "{$tmpDir}/bad3", ['privateKeyPem' => $kp['privateKeyPem']]), 'KPRNQSEAL1 rejects tampered byte');

    // Truncated file
    $truncated = "{$tmpDir}/trunc.enc";
    file_put_contents($truncated, substr((string)file_get_contents($encFile), 0, 80));
    t_expect_throws(fn() => ccrm_backup_decrypt_file($truncated, "{$tmpDir}/bad4", ['passphrase' => $passphrase]), 'KPRNQENC1 rejects truncated file');

    // Trailing garbage
    $trailing = "{$tmpDir}/trail.seal";
    file_put_contents($trailing, (string)file_get_contents($sealFile) . 'X');
    t_expect_throws(fn() => ccrm_backup_decrypt_file($trailing, "{$tmpDir}/bad5", ['privateKeyPem' => $kp['privateKeyPem']]), 'KPRNQSEAL1 rejects trailing garbage');

    // 0-byte edge case (both modes)
    $zeroIn = "{$tmpDir}/zero.bin";
    file_put_contents($zeroIn, '');
    $zeroSeal = "{$tmpDir}/zero.seal";
    $zeroEnc = "{$tmpDir}/zero.enc";
    ccrm_backup_encrypt_file($zeroIn, $zeroSeal, 'public_key', ['publicKeySpkiB64' => $kp['publicKeySpkiB64']]);
    ccrm_backup_encrypt_file($zeroIn, $zeroEnc, 'passphrase', ['passphrase' => $passphrase]);
    $zeroOutS = "{$tmpDir}/zero_out_s.bin";
    $zeroOutE = "{$tmpDir}/zero_out_e.bin";
    ccrm_backup_decrypt_file($zeroSeal, $zeroOutS, ['privateKeyPem' => $kp['privateKeyPem']]);
    ccrm_backup_decrypt_file($zeroEnc, $zeroOutE, ['passphrase' => $passphrase]);
    t_assert(filesize($zeroOutS) === 0, '0-byte KPRNQSEAL1 round-trip');
    t_assert(filesize($zeroOutE) === 0, '0-byte KPRNQENC1 round-trip');

    // Multi-chunk edge case (small chunkSize=64)
    $multiIn = "{$tmpDir}/multi.bin";
    $multiData = random_bytes(200);
    file_put_contents($multiIn, $multiData);
    $multiSeal = "{$tmpDir}/multi.seal";
    ccrm_backup_encrypt_file($multiIn, $multiSeal, 'public_key', ['publicKeySpkiB64' => $kp['publicKeySpkiB64'], 'chunkSize' => 64]);
    $multiOut = "{$tmpDir}/multi_out.bin";
    ccrm_backup_decrypt_file($multiSeal, $multiOut, ['privateKeyPem' => $kp['privateKeyPem']]);
    t_assert(file_get_contents($multiOut) === $multiData, 'multi-chunk KPRNQSEAL1 round-trip');

    echo "=== 5. Cross-language Node WebCrypto decryption from backup_decryptor_html.php ===\n";
    $html = ccrm_backup_render_decryptor_html();
    t_assert(str_contains($html, "default-src 'none'"), 'HTML decryptor includes strict CSP');
    $okExtract = preg_match('/\/\* BEGIN_KPRNQ_CRYPTO \*\/(.*?)\/\* END_KPRNQ_CRYPTO \*\//s', $html, $jsMatch);
    t_assert($okExtract === 1, 'extracted JS crypto block from backup_decryptor_html.php');

    $pemFile = "{$tmpDir}/priv.pem";
    file_put_contents($pemFile, $kp['privateKeyPem']);
    $nodeTestJs = $tmpDir . '/verify_webcrypto.mjs';
    $jsCode = "import fs from 'node:fs';\n"
        . "import crypto from 'node:crypto';\n"
        . $jsMatch[1] . "\n"
        . "const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');\n"
        . "const orig = fs.readFileSync(process.argv[2]);\n"
        . "const seal = fs.readFileSync(process.argv[3]);\n"
        . "const enc = fs.readFileSync(process.argv[4]);\n"
        . "const pem = fs.readFileSync(process.argv[5], 'utf8');\n"
        . "const pass = process.argv[6];\n"
        . "const zeroSeal = fs.readFileSync(process.argv[7]);\n"
        . "const zeroEnc = fs.readFileSync(process.argv[8]);\n"
        . "const multiSeal = fs.readFileSync(process.argv[9]);\n"
        . "const multiOrig = fs.readFileSync(process.argv[10]);\n"
        . "const rSeal = await decryptBackupBytes(seal, { privateKeyPem: pem });\n"
        . "if (rSeal.mode !== 'public_key' || sha(rSeal.bytes) !== sha(orig)) throw new Error('seal mismatch');\n"
        . "const rEnc = await decryptBackupBytes(enc, { passphrase: pass });\n"
        . "if (rEnc.mode !== 'passphrase' || sha(rEnc.bytes) !== sha(orig)) throw new Error('enc mismatch');\n"
        . "const rZS = await decryptBackupBytes(zeroSeal, { privateKeyPem: pem });\n"
        . "if (rZS.bytes.byteLength !== 0) throw new Error('zero seal mismatch');\n"
        . "const rZE = await decryptBackupBytes(zeroEnc, { passphrase: pass });\n"
        . "if (rZE.bytes.byteLength !== 0) throw new Error('zero enc mismatch');\n"
        . "const rM = await decryptBackupBytes(multiSeal, { privateKeyPem: pem });\n"
        . "if (sha(rM.bytes) !== sha(multiOrig)) throw new Error('multi seal mismatch');\n"
        . "console.log('NODE_WEBCRYPTO_OK');\n";
    file_put_contents($nodeTestJs, $jsCode);

    $cmd = 'node ' . escapeshellarg($nodeTestJs)
        . ' ' . escapeshellarg($snapGz)
        . ' ' . escapeshellarg($sealFile)
        . ' ' . escapeshellarg($encFile)
        . ' ' . escapeshellarg($pemFile)
        . ' ' . escapeshellarg($passphrase)
        . ' ' . escapeshellarg($zeroSeal)
        . ' ' . escapeshellarg($zeroEnc)
        . ' ' . escapeshellarg($multiSeal)
        . ' ' . escapeshellarg($multiIn)
        . ' 2>&1';
    exec($cmd, $nodeOut, $nodeRc);
    t_assert($nodeRc === 0 && str_contains(implode("\n", $nodeOut), 'NODE_WEBCRYPTO_OK'), 'Node WebCrypto decrypts PHP KPRNQSEAL1, KPRNQENC1, 0-byte, and multi-chunk', implode("\n", $nodeOut));

    echo "=== 6. Verified restore to MySQL (from encrypted .seal!) ===\n";
    $restoreRes = ccrm_sqlite_restore_to_mysql($dstPdo, $sealFile, ['privateKeyPem' => $kp['privateKeyPem']]);
    t_assert($restoreRes['ok'] === true && $restoreRes['tableCount'] >= 6, 'restore from .seal ok');

    $d1 = $dstPdo->query('SELECT title, empty_vs_null, amount, meta_json, secret_note, bin_blob FROM test_items WHERE id = 1')->fetch(PDO::FETCH_ASSOC);
    $d2 = $dstPdo->query('SELECT empty_vs_null, amount, bin_blob FROM test_items WHERE id = 2')->fetch(PDO::FETCH_ASSOC);
    t_assert($d1['title'] === $skHu, 'restored SK/HU UTF-8 matches');
    t_assert($d1['empty_vs_null'] === null, 'restored NULL matches');
    t_assert($d2['empty_vs_null'] === '', 'restored empty string matches');
    t_assert($d1['amount'] === '2.345', 'restored DECIMAL(12,3) 2.345 matches exactly');
    t_assert($d2['amount'] === '123456.789', 'restored DECIMAL(12,3) 123456.789 matches');
    t_assert($d1['bin_blob'] === $rawBin, 'restored BLOB matches byte-for-byte');
    t_assert($d2['bin_blob'] === '', 'restored empty BLOB matches');
    $decodedMeta = json_decode((string)$d1['meta_json'], true);
    t_assert(is_array($decodedMeta) && ($decodedMeta['secret'] ?? '') === '[REDACTED_IN_BACKUP]', 'restored JSON preserved and redacted');
    $pdt = $dstPdo->query("SELECT label, price FROM proj_data_test WHERE id = 'pdt-1'")->fetch(PDO::FETCH_ASSOC);
    t_assert($pdt['label'] === 'Dynamická tabuľka űő' && $pdt['price'] === '99.950', 'restored dynamic proj_data_test matches');
    t_assert((int)$dstPdo->query('SELECT COUNT(*) FROM user_remember_tokens')->fetchColumn() === 0, 'restored user_remember_tokens is empty');

    // Verify tamper detection BEFORE MySQL write (corrupt a row in SQLite snapshot)
    $badSqlite = "{$tmpDir}/bad_sha.sqlite";
    copy($unzSqlite, $badSqlite);
    $bs = new PDO('sqlite:' . $badSqlite, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $bs->exec("UPDATE test_items SET title = 'TAMPERED' WHERE id = 1");
    $bs = null;
    t_expect_throws(fn() => ccrm_sqlite_restore_to_mysql($dstPdo, $badSqlite), 'restore aborts on SHA-256 mismatch before writing');
    $stillGood = (string)$dstPdo->query('SELECT title FROM test_items WHERE id = 1')->fetchColumn();
    t_assert($stillGood === $skHu, 'target DB untouched after rejected restore');

    echo "\nRESULT: {$passed} passed, {$failed} failed\n";
    if ($failed > 0) {
        exit(1);
    }
} finally {
    // Clean up temp files
    if (is_dir($tmpDir)) {
        $it = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($tmpDir, FilesystemIterator::SKIP_DOTS),
            RecursiveIteratorIterator::CHILD_FIRST
        );
        foreach ($it as $f) {
            $f->isDir() ? @rmdir($f->getPathname()) : @unlink($f->getPathname());
        }
        @rmdir($tmpDir);
    }
    // Always drop scratch DBs if we created them
    $srcPdo = null;
    $dstPdo = null;
    if (isset($adminPdo)) {
        if ($createdSrc) $adminPdo->exec("DROP DATABASE IF EXISTS `{$srcDb}`");
        if ($createdDst) $adminPdo->exec("DROP DATABASE IF EXISTS `{$dstDb}`");
    }
}
