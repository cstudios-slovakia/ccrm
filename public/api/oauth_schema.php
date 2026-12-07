<?php
/**
 * Tables behind the OAuth 2.1 sign-in for the MCP gateway (see oauth_lib.php).
 *
 * One definition, used twice: ccrm_schema_statements() in schema.php merges these into the
 * schema it applies (this file is listed in ccrm_schema_fingerprint()), and the OAuth endpoints
 * call ccrm_oauth_ensure_tables() because they never load schema.php, the same way
 * user_remember_tokens is handled in auth.php.
 *
 * Every secret (client secret, authorization code, access and refresh token) is stored only as
 * its SHA-256, so a database leak hands out nothing usable.
 */

if (!function_exists('ccrm_oauth_schema_statements')) {

    function ccrm_oauth_schema_statements(): array {
        return [
            // An app that registered itself (RFC 7591, Dynamic Client Registration), or one that
            // identifies with a Client ID Metadata Document: then client_id is that https URL and
            // the row is a cache of the fetched document (metadata_fetched_at).
            "CREATE TABLE IF NOT EXISTS `oauth_clients` (
              `client_id` VARCHAR(500) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
              `client_secret_hash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'SHA-256; NULL for a public client',
              `client_name` VARCHAR(255) NOT NULL DEFAULT '',
              `client_uri` VARCHAR(500) NULL,
              `redirect_uris` TEXT NOT NULL COMMENT 'JSON array',
              `token_endpoint_auth_method` VARCHAR(40) NOT NULL DEFAULT 'none',
              `kind` VARCHAR(10) NOT NULL DEFAULT 'dcr' COMMENT 'dcr | cimd',
              `registered_ip` VARCHAR(45) NULL,
              `metadata_fetched_at` DATETIME NULL,
              `created_at` DATETIME NOT NULL,
              `last_used_at` DATETIME NULL,
              PRIMARY KEY (`client_id`),
              INDEX `idx_oauth_clients_ip` (`registered_ip`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",

            // A one-time authorization code: lives a few minutes, used once.
            "CREATE TABLE IF NOT EXISTS `oauth_codes` (
              `code_hash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
              `client_id` VARCHAR(500) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
              `user_id` VARCHAR(50) NOT NULL,
              `redirect_uri` TEXT NOT NULL,
              `code_challenge` VARCHAR(128) NOT NULL,
              `scope` VARCHAR(255) NOT NULL DEFAULT 'mcp',
              `resource` VARCHAR(500) NULL,
              `grant_id` VARCHAR(50) NULL COMMENT 'Set once redeemed, so a replay can revoke what it produced',
              `created_at` DATETIME NOT NULL,
              `expires_at` DATETIME NOT NULL,
              `used_at` DATETIME NULL,
              PRIMARY KEY (`code_hash`),
              INDEX `idx_oauth_codes_expires` (`expires_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",

            // A connected app: one approval by one user. Revoking it ends all of its tokens.
            "CREATE TABLE IF NOT EXISTS `oauth_grants` (
              `id` VARCHAR(50) NOT NULL,
              `user_id` VARCHAR(50) NOT NULL,
              `client_id` VARCHAR(500) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
              `client_name` VARCHAR(255) NOT NULL DEFAULT '',
              `scope` VARCHAR(255) NOT NULL DEFAULT 'mcp',
              `resource` VARCHAR(500) NULL,
              `created_at` DATETIME NOT NULL,
              `last_used_at` DATETIME NULL,
              `revoked_at` DATETIME NULL,
              PRIMARY KEY (`id`),
              INDEX `idx_oauth_grants_user` (`user_id`, `revoked_at`),
              FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",

            // Access tokens (short) and refresh tokens (long, rotated on every use) of a grant.
            "CREATE TABLE IF NOT EXISTS `oauth_tokens` (
              `token_hash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
              `grant_id` VARCHAR(50) NOT NULL,
              `kind` VARCHAR(10) NOT NULL COMMENT 'access | refresh',
              `created_at` DATETIME NOT NULL,
              `expires_at` DATETIME NOT NULL,
              `rotated_at` DATETIME NULL COMMENT 'Refresh token already exchanged; reuse after the grace window revokes the grant',
              PRIMARY KEY (`token_hash`),
              INDEX `idx_oauth_tokens_grant` (`grant_id`),
              INDEX `idx_oauth_tokens_expires` (`expires_at`),
              FOREIGN KEY (`grant_id`) REFERENCES `oauth_grants` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
        ];
    }

    /** Create the tables when missing. A no-op inside a transaction: DDL commits implicitly in MySQL. */
    function ccrm_oauth_ensure_tables(\PDO $pdo): void {
        static $done = false;
        if ($done || $pdo->inTransaction()) {
            return;
        }
        try {
            $pdo->query("SELECT 1 FROM `oauth_tokens` LIMIT 0");
        } catch (\Throwable $e) {
            foreach (ccrm_oauth_schema_statements() as $sql) {
                $pdo->exec($sql);
            }
        }
        $done = true;
    }
}
