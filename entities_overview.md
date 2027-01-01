# CCRM Entities Overview

This file serves as a comprehensive reference of the CCRM database schema. When adding or modifying database tables, columns, or types (e.g., in `api/schema.php` or `sync.php`), update this document accordingly.

## 0. Identity and labels

Rule: [`.agents/rules/identify-by-id.md`](.agents/rules/identify-by-id.md). A reference to another record is its
**id** (identity); a name stored beside it is a **label** (last known name, shown when the record is gone) and
never decides anything. Columns that still hold a name with no id are listed with their class from
[`scripts/agent/name-reference-baseline.json`](scripts/agent/name-reference-baseline.json): **A** a reference by
name that must become an id, **B** an audit snapshot (the name of who did it), **D** free text, **ID** already an
id. Full inventory and plan: [`docs/ID-REFERENCES-AUDIT.md`](docs/ID-REFERENCES-AUDIT.md). Generated from
`public/api/schema.php` by the guard's scanner; settings-held lists (roles, lead states, task states) are covered
in the audit.

| Table | Identity | References by id | Names: label of an id, or class |
|---|---|---|---|
| `agency_payments` | `id` | `worker_id`, `placement_id`, `company_client_id`, `financial_record_id` | — |
| `agency_placements` | `id` | `worker_id`, `company_client_id`, `workplace_id`, `contact_lead_id` | — |
| `agency_shifts` | `id` | `worker_id`, `placement_id`, `company_client_id`, `workplace_id`, `shift_template_id` | `created_by` (B) |
| `agency_timeline_events` | `id` | `worker_id` | `created_by` (B) |
| `agency_worker_checklists` | `id` | `worker_id`, `file_id` | — |
| `agency_worker_files` | `id` | `worker_id`, `checklist_item_id` | `uploaded_by` (B) |
| `agency_workers` | `id` | `stage_id` | `created_by` (B) |
| `agency_workplaces` | `id` | `company_client_id`, `contact_lead_id` | — |
| `ai_custom_templates` | `id` | — | — |
| `ai_usage` | `id` | — | — |
| `audit_log` | `id` | `actor_id` | — |
| `backup_canary_runs` | `id` | — | — |
| `chat_history` | `id` | `user_id`, `agent_id` | — |
| `client_adjustment_migration` | (composite) | `client_id` | — |
| `client_categories` | `id` | `parent_id` | — |
| `client_contacts` | `id` | `company_client_id` | — |
| `company_mailboxes` | `id` | `owner_user_id` | — |
| `custom_calendar_events` | `id` | `calendar_id`, `related_lead_id`, `related_project_id` | `owner` (A), `created_by` (B) |
| `custom_calendars` | `id` | — | `created_by` (B) |
| `custom_dashboards` | `id` | — | — |
| `deleted_records` | `id` | `entity_id`, `deleted_by_id`, `restored_by_id` | `deleted_by` (B) |
| `demo_mail_messages` | `id` | `message_id` | — |
| `document_index` | (composite) | — | `uploaded_by` (B) |
| `document_views` | `id` | `owner_user_id` | — |
| `email_summaries` | (composite) | — | — |
| `employee_salaries` | `id` | `employee_id`, `financial_record_id` | `closed_by` (B) |
| `employee_vacations` | `id` | `employee_id`, `vacation_type_id` | `approved_by` (B) |
| `employees` | `id` | `company_id`, `tax_id`, `vat_id`, `user_id`, `time_tracking_user_id`, `expense_category_id` | — |
| `error_logs` | `id` | — | — |
| `export_events` | `id` | `user_id` | — |
| `file_integrity_baseline` | (composite) | — | — |
| `filed_mail_bodies` | (composite) | `event_id` | — |
| `financial_categories` | `id` | `parent_id` | — |
| `financial_records` | `id` | `category_id`, `recurring_source_id`, `project_id`, `client_id` | `created_by` (B) |
| `integration_clients` | `id` | — | — |
| `integration_rate` | (composite) | — | — |
| `integration_refs` | `id` | `client_id`, `external_id`, `local_id` | — |
| `integration_tokens` | `id` | `client_id` | — |
| `invoice_offer_items` | `id` | `invoice_offer_id`, `warehouse_item_id` | — |
| `invoices_offers` | `id` | `external_id`, `lead_id`, `client_id`, `custom_template_id`, `category_id` | `created_by` (B) |
| `lead_categories` | (composite) | `lead_id` | — |
| `leads` | `id` | `company_id`, `tax_id`, `vat_id`, `referral_lead_id`, `client_id`, `recurring_source_id`, `client_category_id`, `company_client_id`, `price_level_id` | `assigned_employees` (A), `owner` (A) |
| `license_attempts` | `id` | `user_id` | — |
| `licenses` | `id` | `instance_id` | `activated_by` (ID) |
| `login_attempts` | `id` | — | — |
| `mail_envelopes` | (composite) | `event_id`, `message_id` | — |
| `mail_sync_state` | (composite) | — | — |
| `mcp_keys` | `id` | `user_id` | — |
| `meeting_notes` | `id` | `lead_id` | — |
| `meeting_room_partners` | (composite) | `room_id`, `partner_id` | — |
| `meeting_tasks` | `id` | `meeting_id` | `assigned_user` (A) |
| `newsletter_campaigns` | `id` | — | `created_by` (B), `updated_by` (B) |
| `newsletter_recipients` | `id` | `campaign_id`, `lead_id`, `employee_id` | — |
| `newsletter_suppressions` | (composite) | `campaign_id` | `created_by` (B) |
| `notes` | `id` | `entity_id` | `author` (B) |
| `notification_email_queue` | `id` | `user_id`, `entity_id`, `notification_id` | — |
| `notification_event_log` | (composite) | — | — |
| `notification_prefs` | (composite) | `user_id` | — |
| `notifications` | `id` | `user_id`, `entity_id` | — |
| `oauth_clients` | (composite) | `client_id` | — |
| `oauth_codes` | (composite) | `client_id`, `user_id`, `grant_id` | — |
| `oauth_grants` | `id` | `user_id`, `client_id` | — |
| `oauth_tokens` | (composite) | `grant_id` | — |
| `offer_categories` | `id` | `parent_id` | — |
| `order_items` | `id` | `order_id`, `item_id` | — |
| `orders` | `id` | `client_id`, `supplier_id`, `project_id`, `shipping_pickup_point_id`, `invoice_id`, `warehouse_id` | `created_by` (B) |
| `password_reset_attempts` | `id` | — | — |
| `password_resets` | (composite) | `user_id` | — |
| `permissions` | `id` | — | — |
| `plugins` | `id` | — | — |
| `project_employees` | (composite) | `project_id`, `user_id` | — |
| `project_labour_exclusions` | (composite) | `project_id`, `user_id` | — |
| `project_managers` | (composite) | `project_id`, `user_id` | — |
| `project_pushes` | (composite) | `delivery_id`, `project_id` | — |
| `project_types` | `id` | — | — |
| `projects` | `id` | `project_type_id`, `lead_id`, `client_id`, `referral_lead_id` | `scope_approved_by` (B) |
| `public_holidays` | (composite) | — | — |
| `push_subscriptions` | `id` | `user_id` | `user_name` (label of `user_id`) |
| `rag_agents` | `id` | — | — |
| `rag_chunks` | `id` | — | — |
| `rag_decisions` | `id` | `user_id` | `owner` (D) |
| `rag_emails` | (composite) | — | — |
| `rag_index_queue` | (composite) | `source_id` | — |
| `rag_index_state` | (composite) | — | — |
| `rate_limits` | `id` | — | — |
| `role_permissions` | (composite) | — | `role` (A) |
| `room_remote_cache` | (composite) | `room_id` | — |
| `room_reservation_attendees` | (composite) | `reservation_id`, `user_id` | — |
| `room_reservations` | `id` | `room_id`, `user_id`, `meeting_id`, `series_id`, `partner_id`, `remote_id` | `external_user_name` (D) |
| `rooms` | `id` | — | `created_by` (ID) |
| `security_policies` | `id` | — | — |
| `suppliers` | `id` | `company_id`, `tax_id`, `vat_id` | — |
| `support_contracts` | `id` | `client_id`, `project_id` | — |
| `system_settings` | (composite) | — | — |
| `tags` | `id` | — | — |
| `task_activities` | `id` | `task_id` | `author_name` (A) |
| `task_assignees` | (composite) | `task_id`, `user_id` | `user_name` (label of `user_id`) |
| `task_files` | `id` | `task_id` | `uploaded_by` (B) |
| `task_followers` | (composite) | `task_id`, `user_id` | — |
| `task_reminder_log` | (composite) | `task_id`, `user_id` | `user_name` (label of `user_id`) |
| `task_tags` | (composite) | `task_id` | `tag_name` (A) |
| `tasks` | `id` | `parent_task_id`, `owner_id`, `created_by_id`, `related_lead_id`, `related_project_id`, `related_agency_worker_id`, `workflow_id`, `completed_by_id`, `recurring_source_id`, `related_ticket_id` | `owner` (label of `owner_id`), `created_by` (label of `created_by_id`), `completed_by` (label of `completed_by_id`) |
| `ticket_messages` | `id` | `ticket_id`, `author_user_id`, `email_message_id` | `author_name` (D) |
| `ticket_task_links` | (composite) | `ticket_id`, `task_id` | — |
| `ticket_time_entries` | `id` | `ticket_id`, `user_id` | `user_name` (label of `user_id`) |
| `tickets` | `id` | `project_id`, `client_id`, `agency_worker_id`, `assignee_id`, `watcher_ids_json`, `email_message_id` | `assignee_name` (label of `assignee_id`), `watchers_json` (label of `watcher_ids_json`), `reporter_name` (D), `tags_json` (A) |
| `time_activity` | `id` | `user_id`, `device_id`, `suggested_project_id`, `entry_id` | — |
| `time_entries` | `id` | `user_id`, `recorded_by_user_id`, `employee_id`, `project_id`, `task_id`, `ticket_id`, `continues_id`, `origin_id`, `device_id`, `external_id` | — |
| `time_presence` | (composite) | `user_id` | — |
| `time_rate_months` | (composite) | `employee_id` | — |
| `time_tracker_devices` | `id` | `user_id` | — |
| `time_tracker_pairing_codes` | (composite) | `user_id` | — |
| `timeline_events` | `id` | `lead_id`, `task_id` | `author` (B) |
| `unified_entries` | `id` | — | — |
| `user_passkeys` | `id` | `user_id`, `credential_id` | — |
| `user_recovery_codes` | `id` | `user_id` | — |
| `user_remember_tokens` | `id` | `user_id` | — |
| `user_sessions` | `id` | `user_id` | — |
| `user_totp` | `user_id` | `user_id` | — |
| `users` | `id` | `recurring_source_id` | `role` (A) |
| `warehouse_batches` | `id` | `item_id`, `warehouse_id` | — |
| `warehouse_item_prices` | (composite) | `item_id`, `price_level_id` | — |
| `warehouse_items` | `id` | — | — |
| `warehouse_movement_items` | `id` | `movement_id`, `item_id`, `batch_id` | — |
| `warehouse_movements` | `id` | `warehouse_id`, `target_warehouse_id`, `supplier_id`, `lead_id` | `created_by` (B) |
| `warehouse_stock` | (composite) | `warehouse_id`, `item_id` | — |
| `warehouses` | `id` | `manager_user_id` | — |
| `webhook_events` | (composite) | `lead_id` | — |
| `weekly_plan_cards` | `id` | — | `created_by` (ID) |
| `weekly_plan_day_notes` | (composite) | — | `updated_by` (ID) |
| `whatsapp_links` | `id` | `client_id`, `entity_id`, `owner_user_id` | — |
| `whatsapp_numbers` | (composite) | — | — |
| `workflow_logs` | `id` | `workflow_id`, `queue_id` | — |
| `workflow_queue` | `id` | `workflow_id` | — |
| `workflows` | `id` | — | — |

---

## 1. System & Authentication

### `users`
Stores user profile information and credentials.
* `id` VARCHAR(50) [PK]
* `email` VARCHAR(255) [UNIQUE]
* `password_hash` VARCHAR(255)
* `name` VARCHAR(100)
* `role` VARCHAR(50) (e.g., administrator, project manager, viewer)
* `color` VARCHAR(20)
* `avatar` VARCHAR(255)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

Fresh and demo installations seed SYSTEM_LANGUAGE, LEAD_STATES, LEAD_STATE_COLORS, and LEAD_STAGE_GROUPS together. Pipeline-stage labels use the language selected in the installer (en, sk, or hu).
* `metadata_json` LONGTEXT (e.g., user preferences, email connection status)

### `permissions`
Registry of available system action permissions.
* `id` VARCHAR(50) [PK]
* `name` VARCHAR(100)
* `description` TEXT
* `category` VARCHAR(50)
* `created_at` TIMESTAMP

### `role_permissions`
Maps permission levels to user roles.
* `role` VARCHAR(50)
* `permission_id` VARCHAR(50)
* `level` VARCHAR(20) (e.g., edit, view, none)
* Primary Key: (`role`, `permission_id`)

### `password_resets`
* `email` VARCHAR(255) [PK]
* `token` VARCHAR(255)
* `created_at` TIMESTAMP

### `password_reset_attempts`
* `ip` VARCHAR(45)
* `created_at` TIMESTAMP

### `user_remember_tokens`
One row per browser that ticked "Remember me" on the login screen. The `CCRM_REMEMBER` cookie holds `<selector>:<validator>`; the PHP session itself is an ordinary browser-session cookie and this token rebuilds it after the browser was closed. Created by `ccrm_apply_schema()` and, for endpoints that do not load it, lazily by `ccrm_remember_ensure_table()` in `api/auth.php`. All dates are database-clock values.
* `id` BIGINT UNSIGNED [PK, AUTO_INCREMENT]
* `user_id` VARCHAR(50) (the `users.id` it signs in; no foreign key. Rows are removed by `ccrm_remember_revoke_user()` on password change and user deletion, and a row whose user is gone is rejected on use)
* `selector` CHAR(24) [UNIQUE] (random lookup key, hex)
* `validator_hash` CHAR(64) (SHA-256 of the validator in the cookie; the validator itself is never stored)
* `prev_validator_hash` CHAR(64) [NULLable] (validator before the last rotation; still accepted for 60 s so parallel requests carrying the old cookie are not treated as theft)
* `rotated_at` DATETIME [NULLable] (last rotation; every restore rotates the validator)
* `created_at` DATETIME (a token older than `users.sessions_valid_from` is rejected)
* `expires_at` DATETIME (30 days, pushed forward on each rotation)
* `last_used_at` DATETIME [NULLable]
* `user_agent` VARCHAR(255) [NULLable] (display / audit only)
* Indexes: `selector` (unique), `user_id`, `expires_at`

### Security Hardening Module (`user_totp`, `user_recovery_codes`, `user_sessions`, `security_policies`, `file_integrity_baseline`, `export_events`, `backup_canary_runs`)
Defined in `public/api/security_schema.php`, merged into `ccrm_schema_statements()`, listed in `ccrm_schema_fingerprint()`, and healed outside transactions by `ccrm_security_heal_columns()`. Never written through `sync.php` and never bump `DATA_VERSION`.

* `user_totp`: per-user RFC 6238 TOTP secret (`user_id` [PK], `secret_enc` TEXT encrypted `enc:v1:`, `is_enabled` TINYINT(1), `last_used_step` BIGINT [NULLable] replay guard, `enabled_at` DATETIME [NULLable], `updated_at` DATETIME).
* `user_recovery_codes`: single-use recovery codes (`id` BIGINT UNSIGNED [PK, AUTO_INCREMENT], `user_id` VARCHAR(50), `code_hash` CHAR(64) SHA-256, `used_at` DATETIME [NULLable], `created_at` DATETIME). Index: `idx_urc_user` (`user_id`, `used_at`).
* `user_sessions`: active server-tracked login sessions (`id` VARCHAR(64) [PK], `user_id` VARCHAR(50), `session_hash` CHAR(64) [UNIQUE], `ip` VARCHAR(45) [NULLable], `ua_hash` CHAR(64) [NULLable], `device_label` VARCHAR(120) [NULLable], `user_agent` VARCHAR(255) [NULLable], `auth_method` VARCHAR(32), `created_at` DATETIME, `last_seen_at` DATETIME, `revoked_at` DATETIME [NULLable], `revoked_by` VARCHAR(50) [NULLable]). Indexes: `uniq_us_hash`, `idx_us_user`, `idx_us_user_fp`.
* `security_policies`: singleton policy/state row (`id` TINYINT [PK, always `1`], `require_admin_mfa` TINYINT(1), `lockdown_active` TINYINT(1), `lockdown_reason` VARCHAR(500) [NULLable], `lockdown_by_email` VARCHAR(191) [NULLable], `lockdown_at` DATETIME [NULLable], `ssrf_block_private` TINYINT(1), `export_alarm_enabled` TINYINT(1), `export_alarm_threshold` INT, `file_watchdog_enabled` TINYINT(1), `last_file_scan_at` DATETIME [NULLable], `last_file_scan_status` VARCHAR(24) [NULLable], `last_file_scan_detail` MEDIUMTEXT [NULLable], `last_audit_verify_at` DATETIME [NULLable], `last_audit_verify_status` VARCHAR(24) [NULLable], `updated_at` DATETIME [NULLable]).
* `file_integrity_baseline`: sealed SHA-256 hashes of executable app files (`rel_path` VARCHAR(512) [PK], `sha256` CHAR(64), `size_bytes` BIGINT, `sealed_at` DATETIME).
* `export_events`: recent data export ledger for exfiltration detection (`id` BIGINT UNSIGNED [PK, AUTO_INCREMENT], `user_id` VARCHAR(50) [NULLable], `user_email` VARCHAR(191) [NULLable], `surface` VARCHAR(64), `item_count` INT, `ip` VARCHAR(45) [NULLable], `created_at` DATETIME). Indexes: `idx_ee_user_time`, `idx_ee_time`.
* `backup_canary_runs`: automated backup restore/integrity canary history (`id` BIGINT UNSIGNED [PK, AUTO_INCREMENT], `status` VARCHAR(24), `snapshot_path` VARCHAR(512) [NULLable], `table_count` INT, `row_count` BIGINT, `critical_counts_json` MEDIUMTEXT [NULLable], `detail` TEXT [NULLable], `duration_ms` INT, `checked_at` DATETIME). Index: `idx_bcr_checked`.
* `login_attempts` gains index `idx_email_time` (`email`, `created_at`) for per-email brute-force throttling.

### OAuth sign-in for the MCP gateway (`oauth_clients`, `oauth_codes`, `oauth_grants`, `oauth_tokens`)
An AI app given only the MCP URL signs the user in with OAuth 2.1 instead of a personal key (`mcp_keys` keeps working beside it). Defined once in `api/oauth_schema.php`: merged into `ccrm_schema_statements()` (and listed in `ccrm_schema_fingerprint()`), and created lazily by `ccrm_oauth_ensure_tables()` for the OAuth endpoints, which do not load `schema.php`. Logic: `api/oauth_lib.php`. Every secret is stored only as its SHA-256. All dates are database-clock values. `sync.php` never writes these tables.

`oauth_clients`: an app that registered itself (Dynamic Client Registration) or a cached Client ID Metadata Document.
* `client_id` VARCHAR(500) ascii [PK] (`kpc_<32 hex>`, or the metadata document's https URL)
* `client_secret_hash` CHAR(64) [NULLable] (NULL for a public client)
* `client_name` VARCHAR(255), `client_uri` VARCHAR(500) [NULLable]
* `redirect_uris` TEXT (JSON array)
* `token_endpoint_auth_method` VARCHAR(40) (`none`, `client_secret_basic`, `client_secret_post`)
* `kind` VARCHAR(10) (`dcr` | `cimd`)
* `registered_ip` VARCHAR(45) [NULLable] (registration rate limit), `metadata_fetched_at` DATETIME [NULLable] (CIMD cache, one day)
* `created_at` DATETIME, `last_used_at` DATETIME [NULLable] (a registration never used is deleted after 30 days)

`oauth_codes`: one-time authorization codes, 5 minutes.
* `code_hash` CHAR(64) [PK], `client_id`, `user_id` VARCHAR(50), `redirect_uri` TEXT, `code_challenge` VARCHAR(128) (PKCE S256), `scope`, `resource` VARCHAR(500) [NULLable]
* `grant_id` VARCHAR(50) [NULLable] (set when redeemed; a replayed code revokes that grant)
* `created_at`, `expires_at`, `used_at` [NULLable] DATETIME

`oauth_grants`: a connected app, one approval by one user; shown and revoked in Settings → AI assistant (`api/oauth_grants.php`).
* `id` VARCHAR(50) [PK] (`oag_<16 hex>`), `user_id` VARCHAR(50) [FK → `users.id` ON DELETE CASCADE], `client_id`, `client_name` (snapshot), `scope`, `resource` [NULLable]
* `created_at` DATETIME (a grant older than `users.sessions_valid_from` is dead), `last_used_at` DATETIME [NULLable], `revoked_at` DATETIME [NULLable]

`oauth_tokens`: access tokens (`kpat_…`, 1 hour) and refresh tokens (`kprt_…`, 60 days, rotated on every use).
* `token_hash` CHAR(64) [PK], `grant_id` VARCHAR(50) [FK → `oauth_grants.id` ON DELETE CASCADE], `kind` (`access` | `refresh`)
* `created_at`, `expires_at` DATETIME, `rotated_at` DATETIME [NULLable] (a rotated refresh token presented again after 30 s revokes its grant)

---

## 2. Customer Relations Management (CRM)

### `leads`
Main table representing potential deals, customers, and client accounts.
* `id` VARCHAR(50) [PK]
* `name` VARCHAR(255) (e.g. client name, company name)
* `phone` VARCHAR(50)
* `email` VARCHAR(255)
* `description` TEXT [NULLable] (separate free-text lead description shown below phone/email, on list hover, and in the optional 2-line column)
* `city` VARCHAR(100)
* `status` VARCHAR(50) (e.g. new, contacted, offer sent, accepted, rejected)
* `source` VARCHAR(50) (e.g. showroom, website, referral)
* `owner` VARCHAR(100) (assigned project manager)
* `assigned_employees` TEXT [NULLable] (JSON array of user names working on the lead or client besides its project manager; the 1.14.21 one-time migration `ASSIGNED_EMPLOYEES_MIGRATION` that moved owners here no longer runs; restore its moves with `docs/ops/restore-pm-assignments.md`)
* `division` VARCHAR(100) (assigned business division, e.g. Cstudios, Cstudios Budapest)
* `stale_snooze_until` DATE [NULLable] (leads without movement: the reminder is snoozed until this day, shared by everyone; set only by `api/lead_quiet.php`, never written by `sync.php`, never a timeline entry because that would count as movement. Healed by `ccrm_lead_quiet_heal()`)
* `stale_notified_sig` VARCHAR(64) [NULLable] (leads without movement: what the last bell was sent for, "newest movement|snooze end", so the bell fires once per quiet period; written only by the cron in `api/lead_quiet_lib.php` without moving `updated_at`. The reminder threshold itself is the `system_settings` key `LEAD_QUIET_DAYS`, days, 0 = off)
* `rating` INT (1-5 star score)
* `value` DECIMAL(15, 2) (financial deal value)
* `notes` TEXT
* `client_type` VARCHAR(50) (e.g. person, business, partner)
* `created_at` TIMESTAMP
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)
* `updated_at` TIMESTAMP
* `street` VARCHAR(255)
* `zip` VARCHAR(20)
* `ico` VARCHAR(50)
* `dic` VARCHAR(50)
* `ic_dph` VARCHAR(50)
* `archived` TINYINT
* `country` VARCHAR(100)
* `company_id` VARCHAR(50)
* `legal_form` VARCHAR(255)
* `sk_nace` VARCHAR(255)
* `organization_size` VARCHAR(100)
* `establishment_date` DATE
* `dissolution_date` DATE
* `region` VARCHAR(100)
* `district` VARCHAR(100)
* `data_source` VARCHAR(100)
* `ownership_type` VARCHAR(50)
* `ticket_allowed_emails` TEXT [NULLable] (JSON array of whitelisted sender emails/domains for support tickets)
* `custom_fields_json` LONGTEXT [NULLable] (JSON object mapping configured Lead custom attribute IDs from `LEAD_ATTRIBUTES` to values; absent `data` on sync leaves column unchanged)
* `referral_lead_id` VARCHAR(50) [NULLable] (the lead or client who referred this one, a `leads.id`; deliberately not a foreign key)
* `client_id` VARCHAR(50) [NULLable, indexed] (the client record - a `client-*` row of this table - the lead belongs to; not a foreign key. NULL = not linked, the app then falls back to matching by name)
* `client_unlinked` TINYINT(1) [NULLable] (1 = the client link was removed on purpose from the lead page; the app then never matches the lead to a client by name and the rename/backfill rules never link it again. NULL/0 = normal. Written by `sync.php` through `ccrm_apply_client_unlink()` in `api/lead_save_guards.php`, cleared by a new link)
* `price_level_id` VARCHAR(50) [NULLable] (the price level - an `id` of the `PRICE_LEVELS` setting - this client buys on; NULL = the items' default sell prices)
* `company_client_id` VARCHAR(50) [NULLable, indexed] (for person clients: optional parent Business/Partner company `leads.id` where they act as a client-side contact; rented agency employees never live in `leads`)
* `contact_role` VARCHAR(120) [NULLable] (role/title of an attached person contact at their company, e.g. HR Manager)
* `contact_tags` TEXT [NULLable] (JSON array of function tags for an attached person contact, e.g. ["CEO","Billing"])
* `contact_person` VARCHAR(100)
* `contact_first_name` VARCHAR(100) [NULLable] (the contact person's first name as typed; synced as `contactFirstName`. `{{first_name}}` of the newsletter reads this, never `contact_person`. Rule shared by `composeContactName()` and `ccrm_compose_contact_name()`: when either part is filled, `contact_person` = first + ' ' + last; both empty keeps `contact_person`. Rows that predate the column were split once by `ccrm_backfill_contact_names()`, flag `CONTACT_NAME_BACKFILL` in `system_settings`)
* `contact_last_name` VARCHAR(100) [NULLable] (the contact person's last name as typed; synced as `contactLastName`)
  * **For `client_type = 'person'` both columns are the person's OWN first and last name** ("Name for greetings", `{{first_name}}`); `name` is not recomposed and `contact_person` is not composed from them (normally empty). Existing person records with an empty `contact_person` were split from `name` once by `ccrm_backfill_person_names()`, flag `PERSON_NAME_BACKFILL` in `system_settings`

### `client_adjustment_migration`
Written only by `php kprnq adjustment-clients --apply` (created on first use, not by the schema). One row per client row that command created from an adjustment-only client; `--undo` reads it to put the adjustment back.
* `client_id` VARCHAR(50) [PK] (the `client-adj-*` row created in `leads`)
* `name` VARCHAR(150)
* `adjustment` DECIMAL(14,2) (the amount that was moved onto the client row)
* `moved_from` TEXT (JSON: lead ids the adjustment was taken from)
* `linked_ids` TEXT (JSON: lead ids given this `client_id`)
* `migrated_at` DATETIME

### `client_contacts`
Separate table for company contact persons and standalone personal contacts (kept out of `leads` so contacts never pollute the Clients list or client pickers; ready for Newsletter datamining by `contact_tags`).
* `id` VARCHAR(64) [PK]
* `company_client_id` VARCHAR(50) [NULLable, indexed] (`leads.id` of parent company client; NULL = standalone personal contact)
* `name` VARCHAR(150)
* `first_name` VARCHAR(100) [NULLable]
* `last_name` VARCHAR(100) [NULLable]
* `email` VARCHAR(255) [NULLable, indexed]
* `phone` VARCHAR(64) [NULLable]
* `contact_role` VARCHAR(120) [NULLable] (summary function string, e.g. CEO, Billing)
* `contact_tags` TEXT [NULLable] (JSON array of contact function tags)
* `notes` TEXT [NULLable]
* `archived` TINYINT(1) [DEFAULT 0]
* `created_at` DATE
* `updated_at` TIMESTAMP

### `lead_categories`
Junction table mapping leads to business categories.
* `lead_id` VARCHAR(50)
* `category` VARCHAR(100) (e.g., Kitchen Countertops, Flooring Tiles)
* Primary Key: (`lead_id`, `category`)

### `timeline_events`
Interaction history logged against leads (emails, call logs, meetings).
* `id` VARCHAR(50) [PK]
* `lead_id` VARCHAR(50)
* `type` ENUM (e.g., note, phone, email, offer, appointment, status_change, whatsapp, note_activity, attachment, attachment_deleted). `attachment_deleted` is the read-only trace a deleted file leaves (title "Attachment deleted", content = the file name, `author` = who deleted it): written by the browser when a file is removed in the documents registry or a client's Files tab, and by `ccrm_log_attachment_deleted()` when the MCP deletes one; project timelines (`proj_timeline_<typeId>`) get the same entry without an author. An `attachment` entry left with no file is drawn struck through. Hand-written lead notes are no longer entries of this table: they live in `notes`, and each one left a `note_activity` entry behind (title "Note added / edited / deleted", content = a one-line snippet; written by the browser through the lead's normal save, read-only on the timeline). `note` is still used by system entries (public-form inquiries, WhatsApp, MCP). The business-document types (`order`, `proforma_invoice`, `advance_receipt`, `invoice`, `delivery_note`) belong to the Business documents tab. `attachment` ("Príloha") is a general-purpose entry whose point is the files it carries (any number, ZIP included; the text is optional); it stays on the history timeline and out of the Business documents tab. Added to the ENUM by `ccrm_migrate_timeline_event_types()`, which `sync.php` also runs as pre-transaction healing before it writes a lead's timeline.
* `file_name`, `file_size`, `file_type` [NULLable] (the first attached file, mirrored for old readers; `attachments_json` is the full list)
* `attachments_json` TEXT [NULLable] (JSON list `[{ name, size, path }]` of every file on the entry; any entry type may carry files)
* `timestamp` DATETIME
* `title` VARCHAR(255)
* `content` TEXT
* `author` VARCHAR(100) (CRM user whose action produced the entry; NULL for entries nobody triggered here — incoming mail, public-form inquiries, imports — and for rows written before the column existed)
* `external_url` VARCHAR(255) [NULLable] (deep link path into the external system, e.g. /c/<id>?m=<id>)
* `task_id` VARCHAR(50) [NULLable, indexed `idx_event_task`] (the task a "Comment on task: <title>" note belongs to; written by the MCP `add_task_comment` tool before it moved to the task chat (`task_activities`), so only older notes carry it; NULL for every other entry. No foreign key: the note stays on the client timeline when the task goes. The app never sends it, so `sync.php` carries it over by event id when it rewrites a lead's timeline. Older comments are linked by title in `ccrm_migrate_timeline_task_link()`, only where one task of that client has the title.)
* `written_at` TIMESTAMP(3) [NULLable, DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)] (when the row was last inserted or updated. `sync.php` rewrites a saved lead's timeline by deleting its rows and inserting the payload; it only deletes rows written at or before the browser's snapshot (`baseSyncedAt`), so an entry another writer added in the meantime (MCP `log_communication`, WhatsApp, a voice note) survives a save from an older copy, a rename for example. Rows that predate the column are NULL and count as seen. Added by `ccrm_ensure_timeline_written_at()` in `api/lead_save_guards.php`, from the schema migration and from `sync.php`'s pre-transaction healing.)
* `created_at` TIMESTAMP

### `notes`
Free-text notes attached to one record of any module. Generic by design: a new module (orders, ...) only needs a line in `ccrm_notes_module()` in `api/notes.php`. Read and written by `api/notes.php` only (never by `sync.php`, so no column healing; the endpoint creates the table when it is missing). No foreign key: a deleted record's notes stay behind, and a restore brings them back.
* `id` VARCHAR(64) [PK] (`note-<random>`; a migrated note is `note-<id of the timeline entry it came from>`)
* `entity_type` VARCHAR(32) (`lead` or `project`; a client is a `lead` row)
* `entity_id` VARCHAR(100)
* `content` TEXT (plain text, line breaks kept; always filled, also for a rich note)
* `blocks` MEDIUMTEXT [NULLable] (the same note as rich editor blocks, JSON `EditorBlock[]`, when it was written in the rich editor of a timeline log form; NULL for a plain note. An update that does not send blocks sets it to NULL, so it never disagrees with `content`. Healed by `ccrm_notes_ensure_table()`, which `api/notes.php` and the schema migration both call)
* `author` VARCHAR(100) [NULLable] (the session user; NULL for a migrated note nobody signed)
* `audio_file` VARCHAR(255) [NULLable] (voice recording of a note written in a timeline log form: an `/uploads/...` path from `api/upload_audio.php`)
* `created_at`, `updated_at` DATETIME (the browser's local wall-clock time, like timeline timestamps)
* Index `idx_note_entity` (`entity_type`, `entity_id`, `created_at`)

The lead, client and project timelines show the record's notes as full entries next to its stored events: a note is written (the "Note" event type on leads and clients, "Add note" on a project), opened, edited and deleted there through `api/notes.php`, and is the same record the Notes tab shows. The "Note added" and "Note edited" traces are left out of the display while the notes are shown this way (the note carries its own "edited" mark); they are still stored. A client's note belongs to the client's own row (`client-*`); the client timeline also shows the notes of the client's deals.

Every note create, edit and delete leaves a `note_activity` entry on the record's timeline (lead: `timeline_events`, project: `proj_timeline_<typeId>` with `type = 'note_activity'`), added by the browser through the record's normal save. Migration (`api/notes_migration.php`, idempotent): lead entries of type `note` whose title is the log form's ("Internal Note Added" and translations, no `task_id`) and every project timeline entry of type `note` without a custom event type are copied into `notes` and converted to `note_activity` entries.

---

## 3. Tasks & Team Management

Mail the background job filed (api/mail_filing.php) and the live read share these columns on `type = 'email'` rows:
* `mail_account` VARCHAR(150) [NULLable] (label of the mailbox the message was read from, e.g. `Info`)
* `mail_owner` VARCHAR(255) [NULLable] (login e-mail of the user whose personal mailbox it is; NULL for a company mailbox)
* `mail_has_body` TINYINT(1) (a readable body is stored in `filed_mail_bodies`)
* `mail_message_id` VARCHAR(255) [NULLable] (RFC 5322 Message-ID, so one mail in two mailboxes is filed once; indexed with `lead_id` as `idx_te_mail_msgid`)

### `tasks`
General system and operational tasks.
* `id` VARCHAR(50) [PK]
* `title` VARCHAR(255)
* `description` TEXT
* `status` VARCHAR(50) (e.g., todo, in_progress, blocked, done)
* `priority` VARCHAR(20) (low, medium, high)
* `start_date` DATE
* `deadline` DATE
* `deadline_time` VARCHAR(5) (HH:MM)
* `original_deadline` DATE [NULLable] (the deadline the task was first given; set on creation, or pinned to the previous date at the first postponement of an older row; written only by the sync upsert, never by a client)
* `deadline_moves` INT NOT NULL DEFAULT 0 (how many times the deadline was pushed to a later date; incremented by the sync upsert)
* `first_started_at` DATETIME [NULLable] (first time the task moved out of its initial unstarted status or was completed; server-maintained)
* `reopened_count` INT NOT NULL DEFAULT 0 (how many times the task was moved out of a done state back to an open status; server-maintained)
* `category` VARCHAR(32) [NULLable] (task category slug: `NULL` = none, `'bug'` = Bug; a string so more categories need no migration. Written by the sync upsert for tasks and recurring templates (a client that omits the key leaves the stored value alone) and copied from a template to each occurrence; read by the dashboard's "Utilizácia · čas na bugoch" widget)
* `conclusion_source` VARCHAR(20) [NULLable] (who stored the current `conclusion`: `'ai'` = through an AI assistant (the MCP tools `complete_task` / `update_task`), `NULL` = a person in the app, or no conclusion. The mark belongs to the text: the MCP sets it when it stores a new conclusion, the sync upsert clears it whenever the saved text differs from the stored one and never takes it from the client, and the machine API clears it when it stores a new conclusion. Rules in `api/task_conclusion.php`; sent to the app as `conclusionSource`, shown as "via AI assistant" next to the conclusion. A `conclusion` event in `task_activities` written by the MCP carries `"via": "ai"` in `meta_json`)
* `reopens_json` TEXT [NULLable] (every reopening of a finished task as JSON `[{"at": "<UTC ISO 8601 with Z>", "by": "<user name or null>", "byId": "<users.id or null>"}]`; `by` is a label, `byId` the identity (older entries have no `byId` and are matched by name), oldest first; `NULL` = never reopened. Written only by the server through `ccrm_task_record_reopen()` in `api/task_done.php`, called from the sync upsert and MCP `update_task` when a finished task is saved with an open status; a client-sent value is ignored. Returned by the sync GET as `reopens`; series templates never carry one. Reopenings made before the column existed are not recorded)
* `owner` VARCHAR(100) (**label**: the primary assignee's name when it was written; empty when unassigned. Never used to identify the person; see `owner_id`)
* `owner_id` VARCHAR(50) [NULLable] (**identity**: `users.id` of the primary assignee; indexed as `idx_task_owner_id`. NULL on rows written before the id columns existed until `php kprnq user-refs --apply`, and for a name no single user carries)
* `created_by` VARCHAR(100) (**label**: immutable creator name; nullable for legacy rows)
* `created_by_id` VARCHAR(50) [NULLable] (**identity**: `users.id` of the creator; indexed as `idx_task_created_by_id`)
* `completed_by` VARCHAR(100) [NULLable] (**label**: who moved the task to a done state) / `completed_by_id` VARCHAR(50) [NULLable] (**identity**: their `users.id`)
* `email_reminders_json` TEXT [NULLable] (per-user e-mail reminders, keyed by `users.id`; legacy keys are user names and are still understood. The app receives the map keyed by current names; `api/task_people.php`)
* People on a task are written and read only through `api/task_people.php` (`api/user_refs.php` resolves a name: exact, then unique case/accent-insensitive, never a guess). The sync GET sends the current names plus `ownerId`, `createdById`, `completedById`, `assigneeIds`. Rules: `.agents/rules/identify-by-id.md`
* `related_lead_id` VARCHAR(50)
* `related_agency_worker_id` VARCHAR(64) [NULLable] (References `agency_workers.id`)
* `is_locking` TINYINT(1)
* `archived` TINYINT(1)
* `external_source` VARCHAR(20) [NULLable] (integration client code that pushed or synced the task, e.g. `waai` or `clickup`; server-only, never written by a client save)
* `external_url` VARCHAR(255) [NULLable] (path/URL of the task in the external system, e.g. `/c/<id>` or ClickUp task URL)
* `external_meta_json` TEXT [NULLable] (external metadata: WAAI chat title / `due_inferred`, or ClickUp `clickupId`, `listId`, `listName`, `statusName`, `statusColor`, `due_inferred`)
* `parent_task_id` VARCHAR(50) [NULLable] (parent `tasks.id` for recursive subtasks up to depth 4, and synced external subtasks; indexed as `idx_task_parent`)
* `acceptance_criteria_json` TEXT [NULLable] (task acceptance criteria checklist JSON `[{id, title, done}]`; omitted on save leaves stored value untouched)
* `task_kind` VARCHAR(20) [NULLable] (`NULL` = normal task, `'recurring'` = series template; indexed as `idx_task_kind`)
* `recurrence_json` TEXT [NULLable] (Template only: `{mode, frequency, interval, config, weekendRule, leadDays, startsOn, endsOn, paused, lastOccurrence, lastOccurrenceId}`)
* `recurring_source_id` VARCHAR(50) [NULLable] (Occurrence only: template id; indexed as `idx_task_recurring_source`)
* `recurring_occurrence_date` DATE [NULLable] (Occurrence only: the unshifted scheduled date; `(recurring_source_id, recurring_occurrence_date)` unique)
* `comment_count` INT UNSIGNED NOT NULL DEFAULT 0 (denormalized active comment count maintained by `api/task_activity.php` so list/board queries need no JOIN; does not bump `updated_at`)
* `file_count` INT UNSIGNED NOT NULL DEFAULT 0 (denormalized active file count maintained by `api/task_files.php` so list/board queries need no JOIN; does not bump `updated_at`)
* `reactions_json` VARCHAR(1000) [NULLable] (map `{ "<emoji>": ["<users.id>", ...] }` for task-level reactions maintained by `api/task_activity.php` (legacy entries hold user names and are still understood; the app receives current names); does not bump `updated_at`)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP(3) (indexed as `idx_task_updated`; the machine API's feed pages by it)

### `task_files`
Private task attachments (images, documents, archives, and source-code/development files) stored outside public web paths (`uploads/_task_files/tf_<hex>.bin`) and served through authenticated `api/task_files.php` with task visibility checks. Excluded from `sync.php` GET to keep 5-second sync zero-bloat.
* `id` VARCHAR(64) [PK]
* `task_id` VARCHAR(50) (references `tasks.id`; indexed with `(task_id, deleted_at, created_at)`)
* `file_name` VARCHAR(255)
* `mime_type` VARCHAR(120)
* `size_bytes` INT UNSIGNED NOT NULL DEFAULT 0
* `storage_name` VARCHAR(160)
* `is_image` TINYINT(1) NOT NULL DEFAULT 0
* `image_width` INT UNSIGNED [NULLable]
* `image_height` INT UNSIGNED [NULLable]
* `uploaded_by` VARCHAR(100)
* `deleted_at` DATETIME [NULLable]
* `created_at` DATETIME(3)

### `document_index`
Documents registry index (`api/documents.php`, `api/documents_lib.php`): what sync data lacks about a stored file. One row per file, written by `upload.php` on every upload and backfilled by the `reindex` action. Not written by `sync.php` and not part of sync data, so it needs no sync column healing; `api/documents.php` also creates it lazily with `CREATE TABLE IF NOT EXISTS`. All times are UTC.
* `doc_key` VARCHAR(255) utf8mb4_bin [PK, case- and accent-sensitive; an idempotent migration in `ccrm_documents_migrate_collation()` converts older tables] (an upload: its basename under `uploads/`; a task file `task:<id>`; an agency file `agency:<id>`; an employee file `employee:<employeeId>:<fileId>`)
* `sha256` CHAR(64) [NULLable, indexed `idx_di_sha`]
* `size_bytes` BIGINT [NULLable]
* `mime` VARCHAR(120) [NULLable]
* `page_count` INT [NULLable] (PDF only)
* `extracted_text` MEDIUMTEXT [NULLable] (full extracted text, cap 1 MB; the timeline entry keeps a 20 kB copy; searched with an accent- and case-insensitive `LIKE`)
* `doc_kind` VARCHAR(40) [NULLable] (document type override)
* `valid_until` DATE [NULLable, indexed `idx_di_valid`]
* `remind_days` INT [NULLable]
* `uploaded_by` VARCHAR(190) [NULLable]
* `uploaded_at` DATETIME [NULLable] (upload time; for backfilled files the file's mtime)
* `updated_at` DATETIME [NULLable]

### `document_views`
Saved filter views of the Documents registry (written by a later package; the table exists from the data layer on).
* `id` VARCHAR(64) [PK]
* `owner_user_id` VARCHAR(64) (indexed `idx_dv_owner`)
* `name` VARCHAR(190)
* `filters_json` TEXT
* `shared` TINYINT(1) NOT NULL DEFAULT 0
* `created_at` DATETIME
* `updated_at` DATETIME [NULLable]

### `task_activities`
ClickUp-style chronological stream of chat messages (with optional WebP/image attachments) and structured field/state-change audit entries per task (`api/task_activity.php`). Excluded from `sync.php` GET and `CHECKSUM TABLE` to keep 5-second sync zero-bloat.
* `id` BIGINT UNSIGNED [PK, AUTO_INCREMENT]
* `task_id` VARCHAR(50) (references `tasks.id`; indexed with `(task_id, id)` and `(task_id, updated_at)`)
* `kind` ENUM('comment', 'state_change')
* `event_type` VARCHAR(32) [NULLable] (`created`, `status`, `priority`, `deadline`, `assignees`, `archived`, `conclusion`, or `NULL` for chat comments)
* `author_name` VARCHAR(100)
* `body` TEXT [NULLable] (plain/mention text for comments)
* `meta_json` TEXT [NULLable] (compact structured diff for state changes, or `{ "images": [{ "url", "name", "w", "h", "size" }], "editedAt"? }` for comments)
* `reactions_json` VARCHAR(1000) [NULLable] (per-message emoji reactions map `{ "<emoji>": ["User A", ...] }`)
* `deleted_at` DATETIME [NULLable] (soft delete tombstone for delta polling removal)
* `created_at` DATETIME(3)
* `updated_at` DATETIME(3)

### `task_assignees`
Junction table mapping users to tasks.
* `task_id` VARCHAR(50)
* `user_name` VARCHAR(100) (**label**: the person's name when written; shown only when the account no longer exists)
* `user_id` VARCHAR(50) [NULLable] (**identity**: `users.id`; indexed as `idx_task_assignees_user`. NULL for a legacy row not yet backfilled or a name no single user carries; such rows are matched by name)
* Primary Key: (`task_id`, `user_name`) (kept for compatibility; the collation is case- and accent-insensitive, so two different users named "David" and "Dávid" cannot both be on one task, see docs/ID-REFERENCES-AUDIT.md)
* `task_id` references `tasks.id` with cascading deletion.

### `task_reminder_log`
E-mail reminders already sent: one row per task, recipient and due moment (`api/task_reminders.php`).
* `task_id` VARCHAR(50) (references `tasks.id`, cascading deletion)
* `user_name` VARCHAR(100) (**label**: the recipient's name)
* `user_id` VARCHAR(50) [NULLable] (**identity**: the recipient's `users.id`)
* `scheduled_for` VARCHAR(16) (`YYYY-MM-DD HH:MM` local time the reminder was due)
* `status` VARCHAR(10) (`sent` | `failed`), `error` VARCHAR(500) [NULLable], `created_at` TIMESTAMP
* Primary Key: (`task_id`, `user_name`, `scheduled_for`)

---

## 4. Meetings & Notes

### `meeting_notes`
Agendas, records, and AI-summaries of voice calls or in-person meetings.
* `id` VARCHAR(50) [PK]
* `title` VARCHAR(255)
* `date` DATE
* `lead_id` VARCHAR(50)
* `lead_name` VARCHAR(255)
* `duration` INT (in minutes)
* `notes` TEXT
* `attached_leads_json` TEXT
* `attached_clients_json` TEXT
* `attached_users_json` TEXT
* `archived` TINYINT
* `created_at` TIMESTAMP
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)
* `updated_at` TIMESTAMP(3) (also moves when the meeting's action items (`meeting_tasks`) really change, see `api/sync_child_bumps.php`)

### `meeting_tasks`
Action items generated from meetings.
* `id` VARCHAR(50) [PK]
* `meeting_id` VARCHAR(50)
* `title` VARCHAR(255)
* `description` TEXT
* `due_date` DATE
* `status` VARCHAR(50)
* `priority` VARCHAR(20)
* `assigned_user` VARCHAR(255)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

Link to the real task: assigning a suggestion creates a `tasks` row with id `task-mt-<meeting_tasks.id>`
(`src/utils/meetingSuggestions.ts`). The "Created" badge checks that this task exists; `assigned_user` alone
does not mean a task was created. Suggestions converted before this convention (`task-ai-<timestamp>` ids) are
matched on title and assignee.

---

## 5. Communications & Email Cache

### `rag_emails`
Cached copies of synchronised email threads.
* `user_email` VARCHAR(255)
* `folder` VARCHAR(50) (e.g. INBOX, SENT)
* `email_uid` INT
* `subject` VARCHAR(255)
* `sender` VARCHAR(255)
* `recipient` VARCHAR(255)
* `body` LONGTEXT
* `received_at` DATETIME
* Primary Key: (`user_email`, `folder`, `email_uid`)

### `email_summaries`
AI-generated summaries of email threads.
* `user_email` VARCHAR(255)
* `folder` VARCHAR(50)
* `email_uid` INT
* `summary` TEXT
* `created_at` TIMESTAMP
* Primary Key: (`user_email`, `folder`, `email_uid`)

---

### `company_mailboxes`
Shared IMAP / SMTP mailboxes an admin defines (Settings → E-mail → Company mailboxes), read by the background job.
* `id` VARCHAR(50) [PK] (`cmb-…`)
* `name` VARCHAR(150), `address` VARCHAR(255) [UNIQUE]
* `settings_json` MEDIUMTEXT (the IMAP / SMTP profile in the shape of a user's `emailSettings`; `imapPassword` / `smtpPassword` encrypted `enc:v1:`; never sent to the browser)
  * A Microsoft 365 mailbox (`provider` = `microsoft365`, read through Microsoft Graph) has no host or password: `graphAccount` (the address that signed in) and the secrets `graphRefreshToken` / `graphAccessToken`, encrypted the same way. An empty `graphRefreshToken` means the sign-in ran out and has to be renewed. A user's `emailSettings` holds the same fields.
* `is_active` TINYINT(1), `owner_user_id` VARCHAR(50) [NULLable] (optional person it belongs to)
* `backfill_since` DATE [NULLable] (mail older than this is not filed; NULL = everything)
* `last_run_at`, `last_success_at` DATETIME [NULLable], `last_error` TEXT [NULLable] (what an admin sees when a mailbox cannot be read)
* `created_at`, `updated_at` TIMESTAMP

### `mail_sync_state`
Where the filing job stopped, per mailbox and folder, so a run is incremental.
* `mailbox_key` VARCHAR(100) + `folder` VARCHAR(190) [PK] (`c:<company mailbox id>` or `u:<user id>`)
* `uid_validity` BIGINT [NULLable] (a changed value means the server renumbered the folder: the state is reset)
* `last_uid` BIGINT (high-water mark: everything above it is new)
* `backfill_upper_uid` BIGINT [NULLable], `backfill_done` TINYINT(1) (the newest-first catch-up of mail that was already there; the next chunk is everything below the first)
* `filed_count` INT, `last_run_at` DATETIME, `last_error` TEXT [NULLable]
* `delta_link` TEXT [NULLable] (Microsoft 365 mailboxes only: the Graph delta / next link of the new-mail track. Such a row has `uid_validity` = -1, `last_uid` = the unix time the track started at and `backfill_upper_uid` = the unix time of the oldest message caught up so far)

### `filed_mail_bodies`
The readable plain-text body of a filed message, apart from `timeline_events` because the sync reads that whole table on every load. Read on demand through `mail_broker.php?action=get_filed_mail` by anyone who may see e-mail on a timeline.
* `event_id` VARCHAR(50) [PK] (= `timeline_events.id`)
* `body` MEDIUMTEXT, `attachments_json` TEXT (JSON list `[{ name, size, part, key? }]`; `key` is the random storage name of the file kept under `uploads/private/mail/` (behind a deny-all guard, streamed by `mail_broker.php?action=get_filed_mail_attachment` after the e-mail permission check). An entry without `key` was not kept: too big, a blocked type, an embedded image. The client never receives `key`)
* `created_at` TIMESTAMP

### `mail_envelopes`
Cached email headers and previews per mailbox and folder, allowing `#email` to display already-received correspondences immediately from the database while live IMAP checks run in the background.
* `mailbox_key` VARCHAR(100) + `folder` VARCHAR(120) + `uid` BIGINT [PK] (`c:<company mailbox id>` or `u:<user email>`)
* `event_id` VARCHAR(64)
* `subject` VARCHAR(500), `from_name` VARCHAR(255), `from_address` VARCHAR(255), `to_name` VARCHAR(255), `to_address` VARCHAR(255)
* `email_date` DATETIME [NULLable]
* `is_outgoing` TINYINT(1), `seen` TINYINT(1), `size` INT
* `message_id` VARCHAR(255), `in_reply_to` VARCHAR(255), `references_hdr` TEXT [NULLable]
* `preview` VARCHAR(500), `attachment_count` INT, `timeline_hidden` TINYINT(1)
* `updated_at` TIMESTAMP
* Index: `idx_mail_envelopes_lookup` (`mailbox_key`, `folder`, `email_date` DESC, `uid` DESC)

## 6. Projects & Lifecycles

### `project_types`
Common blueprints / templates defining dynamic attributes and configurations.
* `id` VARCHAR(50) [PK]
* `name` VARCHAR(100)
* `description` TEXT
* `icon` VARCHAR(50)
* `color` VARCHAR(20)
* `attributes_json` LONGTEXT (metadata for custom project fields)
* `has_timeline` TINYINT
* `has_gantt` TINYINT
* `has_tickets` TINYINT(1) (Enables Tickets & Support Widget for projects of this type)
* `timeline_event_types_json` LONGTEXT
* `timeline_attributes_json` LONGTEXT
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

### `projects`
Individual instances of active project lifecycles.
* `id` VARCHAR(50) [PK]
* `project_type_id` VARCHAR(50) (FK to `project_types.id`, **ON DELETE RESTRICT**: a type that still has projects, archived ones included, cannot be deleted. `sync.php` refuses such a delete and reports it in `deleteBlocked.project_types`; installs created with the old CASCADE rule are converted by `ccrm_migrate_project_type_fk_restrict()`)
* `lead_id` VARCHAR(50)
* `client_id` VARCHAR(50)
* `division` VARCHAR(100) (assigned business division)
* `referral_lead_id` VARCHAR(50) [NULLable] (the lead or client who referred this project, a `leads.id`; no FK, like `leads.referral_lead_id`. Copied from the lead on conversion and filled from it on pairing when empty)
* `status` VARCHAR(50) (active, completed, archived)
* `ticket_widget_enabled` TINYINT(1)
* `ticket_allowed_domains` TEXT [NULLable] (JSON array of whitelisted hostnames)
* `ticket_allowed_emails` TEXT [NULLable] (JSON array of whitelisted sender emails/domains)
* `ticket_public_hash` VARCHAR(64) [UNIQUE] (Random token for public `#public-tickets/<hash>` status page)
* `ticket_widget_config_json` TEXT [NULLable] (JSON config for floating widget color, position, greeting, language)
* `contact_phone` VARCHAR(50) [NULLable] (phone of the project contact as typed; WAAI pairs WhatsApp chats to the project by it; written by the app's save only when the payload carries `contactPhone`)
* `contact_email` VARCHAR(190) [NULLable] (e-mail of the project contact as typed; copied from the lead when the lead is converted to a project; written by the app's save only when the payload carries `contactEmail`, `""` clears it; returned by the sync GET as `contactEmail`)
* `acceptance_criteria_json` TEXT [NULLable] (the project's acceptance criteria as JSON `[{"id","title","done","createdAt","createdBy","removedAt","removedBy"}]`, `createdAt` / `removedAt` UTC ISO 8601 with `Z`; a removed criterion stays in the array with `removedAt` set (soft removal); `NULL` = none. Written by the app's save only when the payload carries `acceptanceCriteria` (a client that omits the key leaves the stored list alone) and merged into the stored list by the server (`ccrm_scope_merge_criteria()` in `api/project_scope.php`): a new id gets the server's time and the session user as `createdAt` / `createdBy`, a stored criterion keeps its stamps, a removal is stamped by the server and cannot be undone, and a stored criterion missing from the client's list is kept. Returned by the sync GET as `acceptanceCriteria`. Criteria created after `scope_approved_at` are scope creep, read by the dashboard's "Scope creep" widget)
* `scope_approved_at` DATETIME [NULLable] (when the scope was approved, stored in UTC; `NULL` = not approved. Never written by the sync upsert: a `scopeApprovedAt` / `scopeApprovedBy` in a project payload is ignored (a stale tab would clear or restore it). Written only by the one-shot action `POST /api/project_scope_action.php { projectId, action: "approve" | "withdraw" }` through `ccrm_scope_apply_action()` in `api/project_scope.php`: approve (only when not approved) stamps the server's time and the session user, withdraw clears both and is a reset (a later approval stamps a new instant, so criteria added in between become original scope); returned by the sync GET as `scopeApprovedAt`, a UTC ISO string with `Z`)
* `scope_approved_by` VARCHAR(100) [NULLable] (name of the user who approved the scope, taken from the session by the approval action; written together with `scope_approved_at`, returned as `scopeApprovedBy`)
* `github_repo` VARCHAR(200) [NULLable] (the paired GitHub repository as `owner/name`, case kept as typed; the server strips a pasted `https://github.com/` prefix, a trailing slash and `.git` and stores NULL for anything that is not `owner/name`; written by the app's save only when the payload carries `githubRepo`, `""` clears it; pushes to it arrive at `api/github_webhook.php`)
* `github_branch` VARCHAR(200) [NULLable] (the server branch whose pushes count; NULL = the repository's default branch; at most 200 characters, no whitespace or control characters; written only when the payload carries `githubBranch`)
* `clickup_lists_json` TEXT [NULLable] (JSON array of linked ClickUp lists `[{"id","name","folderName","spaceName"}]`; read-only mirror of tasks/subtasks from those lists runs via `api/clickup.php`, `api/clickup_webhook.php`, and cron fallback; written only when the payload carries `clickupLists`, clearing deletes synced `external_source = 'clickup'` tasks on that project)
* `created_at` TIMESTAMP
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)
* `updated_at` TIMESTAMP [INDEX `idx_project_updated`, for the machine API's directory paging] (also moves when the project's managers (`project_managers`) or Gantt rows (`proj_gantt_*`) really change, and when the MCP creates a milestone for it: `sync.php` snapshots the set before its delete + insert and bumps only when the stored set differs, `api/sync_child_bumps.php`. An unchanged re-save leaves it alone. Timeline entries do not move it)

### `project_managers`
Junction table mapping project managers to projects.
* `project_id` VARCHAR(50)
* `user_id` VARCHAR(50)
* Primary Key: (`project_id`, `user_id`)

### `project_employees`
Junction table mapping the employees assigned to a project (besides its managers; one PM, many employees). Same shape as `project_managers`; `user_id` is the same id kind as there. Rewritten per project by the app's save only when the payload carries `employees` (an omitted key means unchanged); a real change moves `projects.updated_at` (`api/sync_child_bumps.php`, kind `employees`). Healed in `sync.php` before the transaction. Returned by the sync GET as `employees`.
* `project_id` VARCHAR(50) [FK `projects.id`, ON DELETE CASCADE]
* `user_id` VARCHAR(50)
* Primary Key: (`project_id`, `user_id`)

### `project_pushes`
GitHub pushes delivered to `api/github_webhook.php` (Settings → Integrations → GitHub): one row per (request body, paired project). Counts pushes to the project's server branch, not pull requests. No foreign key: readers (`api/project_pushes.php`) join to `projects`, so a push of a deleted project is not reported.
* `body_hash` CHAR(64) (SHA-256 hex of the raw request body; part of the primary key, so a redelivery and a replay of a signed body under a new delivery id are both ignored by `INSERT IGNORE`)
* `delivery_id` VARCHAR(64) [NULLable] (GitHub's `X-GitHub-Delivery`, for reference only: the signature does not cover it)
* `project_id` VARCHAR(50)
* `repo` VARCHAR(200) (full name as GitHub sent it)
* `branch` VARCHAR(200)
* `pushed_at` DATETIME (UTC; when this server received the push, never the commit's own date)
* `pusher` VARCHAR(100) [NULLable]
* `commit_count` INT (clamped to 0 to 100000)
* `head_sha` VARCHAR(40) [NULLable]
* `head_message` VARCHAR(300) [NULLable] (first line of the head commit message)
* `compare_url` VARCHAR(500) [NULLable] (stored only when it is an `https://github.com/<owner>/<repo>/compare|commit/...` link, else NULL)
* `created_at` TIMESTAMP
* Primary Key: (`body_hash`, `project_id`); indexes (`project_id`, `pushed_at`) and (`pushed_at`)

### Dynamic Tables (Per Project Type)
Each custom project type with ID `{safeId}` generates three tables:
1. `proj_data_{safeId}`: Stores values for custom attributes (`attr_{attributeId}`). Columns are only ever added: removing an attribute or file slot from the type keeps its column and the values in it (they are just no longer shown), the same for timeline attribute columns in `proj_timeline_{safeId}`. The three tables are dropped only when their type is deleted, which requires the type to have no projects.
2. `proj_timeline_{safeId}`: Chronological notes/events relating to the project.
3. `proj_gantt_{safeId}`: Tasks and dates for Gantt rendering (`id`, `project_id`, `title`, `contact_id`, `start_date`, `end_date`, `progress`).

---

## 7. Storage, Integrations, and Diagnostics

### `unified_entries`
Metadata registry for custom file/folder structures.
* `id` VARCHAR(50) [PK]
* `name` VARCHAR(100)
* `entry_name` VARCHAR(100)
* `folder_name` VARCHAR(100)
* `icon` VARCHAR(50)
* `color` VARCHAR(20)
* `created_at` TIMESTAMP

### `custom_dashboards`
Saved AI-generated dashboard configurations.
* `id` VARCHAR(50) [PK]
* `name` VARCHAR(100)
* `icon` VARCHAR(50)
* `color` VARCHAR(20)
* `prompt` TEXT
* `layout_json` LONGTEXT
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

### `system_settings`
Global system configurations.
* `key` VARCHAR(100) [PK] (e.g. INTEGRATIONS_CONFIG, SYSTEM_NAME, SYSTEM_LANGUAGE, NEWSLETTER_CONFIG, `LEAD_ATTRIBUTES`: see section 12, GITHUB_WEBHOOK_SECRET: the key GitHub signs webhook deliveries with, AES-256-GCM encrypted at rest (`enc:v1:`), written only by `api/github_integration.php` and never part of a `sync.php` payload)
* `value` LONGTEXT
* `updated_at` TIMESTAMP

The `LIST_ICONS` setting is a JSON object of icon ids (Twemoji names from `public/list-icons.svg`) per list: `{"leadSources": {"web .sk - cp": "flag-slovakia"}, "offerCategories": {"oc-1": "hammer"}}`. Kinds: `leadSources`, `divisions`, `leadCategories` (keyed by the lower-cased name; a rename moves the entry) and `offerCategories`, `financialCategories` (keyed by category id). Written only by `api/list_icons.php`, one change per request under a row lock, and never by `sync.php`; read by the client through the same endpoint (`src/utils/listIconStore.ts`). The `icon` columns of `offer_categories` / `financial_categories` are unrelated: they hold the automatic level marker (`Layers` / `Folder` / `Tag`).

The mass-deletion alarm (`api/delete_alarm.php`, docs/SYNC-SAFETY.md phase 3) keeps four `system_settings` keys, written only by `api/delete_alarm_settings.php` (administrators, Settings → Audit log) and the alarm itself, never by `sync.php`: `DELETE_ALARM_ENABLED` (`0` = off, absent = on), `DELETE_ALARM_THRESHOLD` (records deleted by one request above which the e-mail goes out, default 20, minimum 5), `DELETE_ALARM_EMAILS` (extra addresses, comma separated) and `DELETE_ALARM_LAST_SENT` (epoch seconds of the last e-mail, the 10-minute rate limit; claimed by compare-and-swap).

### `plugins`
Installed feature extensions.
* `id` VARCHAR(50) [PK]
* `name` VARCHAR(100)
* `version` VARCHAR(20)
* `enabled` TINYINT
* `config_json` TEXT
* `created_at` TIMESTAMP

### `error_logs`
System-wide error and diagnostic logging.
* `id` BIGINT AUTO_INCREMENT [PK]
* `message` TEXT
* `file` VARCHAR(255)
* `line` INT
* `trace` LONGTEXT
* `request_uri` VARCHAR(255)
* `request_method` VARCHAR(10)
* `payload` LONGTEXT
* `created_at` TIMESTAMP

### `audit_log`
Security and privilege tracking log.
* `id` BIGINT AUTO_INCREMENT [PK]
* `actor_id` VARCHAR(50)
* `actor_email` VARCHAR(255)
* `action` VARCHAR(100)
* `detail` TEXT
* `ip` VARCHAR(45) [NULLable]
* `prev_hash` VARCHAR(64) [NULLable] (previous chained row's HMAC, or `GENESIS`; healed by `ccrm_security_heal_columns()`)
* `entry_hash` VARCHAR(64) [NULLable] (HMAC-SHA256 of `prev_hash` and row fields using `ccrm_secret_key()`; healed by `ccrm_security_heal_columns()`)
* `created_at` TIMESTAMP

### `deleted_records`
Deletion tombstones: one row per business record `sync.php` really deleted, so "which records were deleted since X?" has an answer (MCP tool `list_deleted_records`). Written by `ccrm_delete_omitted()` (the generic delete) and the project delete in `sync.php` through `ccrm_record_deleted()` (`api/deleted_records.php`), only after the DELETE affected a row: a delete the mass-delete circuit breaker refused leaves nothing, and neither does a child rewrite (timeline entries, action items, line items, Gantt rows, managers). The write is fail-soft (a missing table or any error is logged, never a 500). Recorded from the version that added the table on; earlier deletions are not known. Recorded entities: `leads`, `tasks`, `meeting_notes`, `projects`, `invoices_offers`, `financial_records`, `employees`, `employee_salaries`, `employee_vacations`, `warehouse_items`, `warehouse_batches`, `warehouse_movements`, `suppliers`, `warehouses`.
* `id` BIGINT AUTO_INCREMENT [PK]
* `entity` VARCHAR(64) NOT NULL (table of the deleted record)
* `entity_id` VARCHAR(191) NOT NULL
* `deleted_at` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
* `deleted_by` VARCHAR(255) [NULLable] (name of the acting user)
* `label` VARCHAR(255) [NULLable] (name or title the record had)
* `extra` TEXT [NULLable] (JSON; for a `leads` row `{"client":true|false}`: a client record is a `client-*` id or adjustment > 0, so the leads/clients module split applies on read)
* `snapshot` LONGTEXT [NULLable] (recycle bin: JSON `{"v":1,"summary":{...},"data":{"table","row","children","nulled","dropped"}}`: the whole row, the rows its delete took with it (database cascades read from the FOREIGN KEYs plus the explicit child deletes), the ids of references the delete set NULL, and counts of rows deliberately not kept (remembered logins, API keys, OAuth grants, task and agency files whose bytes are gone). Children are streamed with a byte budget of min(4 MB, `max_allowed_packet` - 64 KB); rows beyond it are left out and `summary.children_omitted` is set. Cascades are followed down several levels (children of children). A users row keeps its password hash: it is needed to restore the account; no API returns snapshot contents. Set to NULL after 30 days by the cron (`ccrm_prune_deleted_records()`); the tombstone stays)
* `batch_id` VARCHAR(40) [NULLable] (one value per HTTP request or CLI run: what one action deleted; Settings restores a batch together)
* `deleted_by_id` VARCHAR(191) [NULLable] (`users.id` of the acting user; `deleted_by` stays as the label)
* `restored_at` TIMESTAMP(3) [NULLable] (set when the record was put back; the tombstone is never deleted)
* `restored_by_id` VARCHAR(191) [NULLable] (`users.id` of the person who restored it)
* `summary` TEXT [NULLable] (small JSON `{"children":{table:n},"nulled":n,"dropped":{table:n},"children_omitted":bool}`: the counts of the snapshot, so the Settings list never reads the snapshot itself; `children_omitted` is true when the snapshot left rows out (over the size budget). Older rows without it fall back to the front of `snapshot`)
* Indexes: `(deleted_at, id)`, `(entity, entity_id)`, `(batch_id)`
* Written by `ccrm_record_deleted()` (`api/deleted_records.php`, snapshot built by `api/deleted_records_snapshot.php`), restored by `ccrm_restore_deleted()` / `ccrm_restore_deleted_batch()` (`api/deleted_records_restore.php`), listed and restored in Settings -> Deleted records through `api/deleted_records_admin.php` (permission `pm_managers` at edit; deleted accounts need an Admin). Entities also include `users` (not shown by the MCP tool). Healing: `ccrm_heal_deleted_records()` before `beginTransaction()` in `sync.php`.

### `integration_clients`
One external system allowed to use the machine API (`/api/v1`, today only `waai`). JSON-valued columns are TEXT holding JSON.
* `id` VARCHAR(50) [PK]
* `code` VARCHAR(50) [UNIQUE] (e.g. waai)
* `name` VARCHAR(100)
* `is_active` TINYINT(1)
* `scopes` TEXT (JSON list: users:read, directory:read, tasks:push, tasks:pull, whatsapp:links, timeline:push)
* `allowed_ips` TEXT (JSON list of addresses / CIDR blocks; empty = any)
* `require_direct` TINYINT(1) (refuse requests that went through a proxy)
* `owner_user_ids` TEXT (JSON list of user ids: who `owner_id` may name, and whose tasks the feed returns)
* `feed_scope` ENUM('owners','all')
* `embed_url` VARCHAR(255) [NULLable] (origin of the embedded WhatsApp view)
* `sso_secret` VARCHAR(255) [NULLable] (encrypted)
* `default_deadline_days` INT (deadline given to a pushed task whose chat stated none)
* `settings_json` TEXT [NULLable]
* `created_at`, `updated_at` TIMESTAMP

### `integration_tokens`
API tokens; only the sha256 is stored, the plaintext is shown once. Several per client so a rotation can overlap.
* `id` VARCHAR(50) [PK]
* `client_id` VARCHAR(50) (references `integration_clients.id`, cascading deletion)
* `prefix` VARCHAR(12) [UNIQUE]
* `token_hash` CHAR(64)
* `expires_at`, `revoked_at`, `last_used_at` DATETIME [NULLable]
* `last_used_ip` VARCHAR(45) [NULLable]
* `created_at` TIMESTAMP

### `integration_refs`
External id ↔ local row, plus the values last applied from the external system (three-way merge).
* `id` BIGINT AUTO_INCREMENT [PK]
* `client_id` VARCHAR(50) (references `integration_clients.id`, cascading deletion)
* `kind` ENUM('task','timeline')
* `external_id` VARCHAR(64)
* `local_id` VARCHAR(50) [NULLable] (the `tasks.id`; no foreign key: a ref whose row is gone means "deleted in CCRM")
* `revision` BIGINT (the sender's revision; an older one is ignored)
* `applied_snapshot` TEXT [NULLable] (JSON)
* `created_at`, `updated_at` TIMESTAMP
* Unique: (`client_id`, `kind`, `external_id`)

### `integration_rate`
Per-token request counter, one row per minute.
* `token_prefix` VARCHAR(12), `window_start` INT [PK together]
* `hits` INT

### `whatsapp_links`
Chats WAAI has paired with a client/lead or a project. Written only by `PUT/DELETE /api/v1/whatsapp/links/{ref}`, never by `sync.php`; returned by the sync GET to users with the `whatsapp` permission.
* `id` BIGINT AUTO_INCREMENT [PK]
* `client_id` VARCHAR(50) (references `integration_clients.id`, cascading deletion)
* `conversation_ref` VARCHAR(64) (WAAI's conversation id)
* `entity_type` ENUM('lead','project'), `entity_id` VARCHAR(50) (no foreign key: a deleted record must not be blocked by a link)
* `link_source` ENUM('auto','manual')
* `title` VARCHAR(255), `is_group` TINYINT(1), `phone_digits` VARCHAR(20) [NULLable], `owner_user_id` VARCHAR(50) [NULLable] (the CCRM user who owns the WhatsApp account)
* `path` VARCHAR(255) (`/c/<id>`), `last_message_at` DATETIME [NULLable], `updated_at` TIMESTAMP(3)
* Unique: (`conversation_ref`, `entity_type`, `entity_id`); index (`entity_type`, `entity_id`)

### `whatsapp_numbers`
WAAI's answers to "is this number on WhatsApp?" (checked on click only).
* `phone_digits` VARCHAR(20) [PK]
* `status` ENUM('registered','not_registered'), `checked_at` DATETIME, `updated_at` TIMESTAMP(3)

---

## 8. Warehouse & Inventory Management

### `warehouses`
Multi-warehouse storage locations and branches.
* `id` VARCHAR(50) [PK]
* `name` VARCHAR(150) (e.g. Hlavný sklad Bratislava)
* `code` VARCHAR(50) [UNIQUE] (e.g. WH-BA-01)
* `address` VARCHAR(255)
* `manager_user_id` VARCHAR(50)
* `is_default` TINYINT(1)
* `created_at` TIMESTAMP

### `suppliers`
B2B material and goods suppliers with invoicing data.
* `id` VARCHAR(50) [PK]
* `name` VARCHAR(255)
* `company_id` VARCHAR(50) (IČO)
* `tax_id` VARCHAR(50) (DIČ)
* `vat_id` VARCHAR(50) (IČ DPH)
* `street` VARCHAR(255)
* `city` VARCHAR(100)
* `postal_code` VARCHAR(20)
* `country` VARCHAR(100)
* `email` VARCHAR(150)
* `phone` VARCHAR(50)
* `website` VARCHAR(255)
* `iban` VARCHAR(50)
* `swift` VARCHAR(20)
* `payment_due_days` INT
* `notes` TEXT
* `contacts_json` TEXT (Array of contact persons: name, phone, email, position)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP(3) NOT NULL (`ON UPDATE CURRENT_TIMESTAMP(3)`: moves on a real change of the row's own columns, not of its child rows; read by the MCP lists as `updated_at` / `updated_from`. Stamped with the migration time on rows that existed before it)

### `warehouse_items`
Master catalog of goods, products, raw materials, and supplies.
* `id` VARCHAR(50) [PK]
* `sku` VARCHAR(100) [UNIQUE]
* `barcode` VARCHAR(100) (EAN/QR)
* `name` VARCHAR(255)
* `description` TEXT
* `category` VARCHAR(100)
* `unit` VARCHAR(20) (ks, m², bm, m³, kg, l, balenie)
* `min_stock` DECIMAL(12,2)
* `optimal_stock` DECIMAL(12,2)
* `default_location` VARCHAR(100) (Rack/Shelf/Position)
* `has_expiration` TINYINT(1) (Enables batch & lot tracking)
* `image_url` VARCHAR(500)
* `default_sell_price` DECIMAL(12,2)
* `avg_purchase_price` DECIMAL(12,4) (Weighted average purchase price - WAP)
* `last_purchase_price` DECIMAL(12,2)
* `vat_rate` DECIMAL(5,2) [NULLable] (VAT of this item in percent; NULL = use the company default from the billing settings. Prefilled on offer, order and invoice lines, still editable per line)
* `pack_quantity` DECIMAL(15,4) [NULLable] (Units of `unit` in one package, e.g. 1.44 m²) and `pack_unit` VARCHAR(30) [NULLable] (package label, e.g. `bal`)
* `external_source` VARCHAR(50) + `external_id` VARCHAR(100) [NULLable] (The record in an outside system, e.g. `mrp` / `39`. UNIQUE together as `uq_item_external`, so a lookup is one index probe and two items never claim one external record; several items may have neither. Read-only in the UI: what an ERP / MRP sync or an import upserts by)
* `alt_codes_json` TEXT [NULLable] (JSON list of codes beside the SKU: supplier code, manufacturer code. Searched wherever items are searched: warehouse list, item pickers, universal search, MCP)
* `weight_kg` DECIMAL(12,3) [NULLable]
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP(3) NOT NULL (`ON UPDATE CURRENT_TIMESTAMP(3)`: moves on a real change of the row's own columns, not of its child rows; read by the MCP lists as `updated_at` / `updated_from`. Stamped with the migration time on rows that existed before it)

### `warehouse_item_prices`
One price per item and price level; `warehouse_items.default_sell_price` stays the base / fallback. A zero or missing price means "not set".
* `item_id` VARCHAR(50) [PK part, FK to `warehouse_items.id`, ON DELETE CASCADE]
* `price_level_id` VARCHAR(50) [PK part] (An `id` of the `PRICE_LEVELS` setting)
* `price` DECIMAL(15,4)

The `PRICE_LEVELS` setting (in `system_settings`, edited in Settings → Invoicing → Price levels) is a JSON list of `{id, name}` in display order, normalized by `ccrm_normalize_price_levels()` (PHP) and `normalizePriceLevels()` (`src/utils/priceLevels.ts`). `leads.price_level_id` VARCHAR(50) [NULLable] is the level a client buys on; picking an item for that client uses the level's price and falls back to `default_sell_price` (`resolveSellPrice()`, `ccrm_resolve_sell_price()`).

### `warehouse_stock`
Current inventory balances partitioned per warehouse location.
* `warehouse_id` VARCHAR(50)
* `item_id` VARCHAR(50)
* `quantity` DECIMAL(12,2) (Physical stock on hand)
* `reserved_quantity` DECIMAL(12,2) (Reserved for active client deals)
* `location` VARCHAR(100)
* Primary Key: (`warehouse_id`, `item_id`)

### `warehouse_batches`
Lot and expiration date tracking for perishable or batch-controlled goods.
* `id` VARCHAR(50) [PK]
* `item_id` VARCHAR(50)
* `warehouse_id` VARCHAR(50)
* `batch_number` VARCHAR(100)
* `expiration_date` DATE
* `initial_quantity` DECIMAL(12,2)
* `current_quantity` DECIMAL(12,2)
* `purchase_price` DECIMAL(12,2)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP(3) NOT NULL (`ON UPDATE CURRENT_TIMESTAMP(3)`: moves on a real change of the row's own columns, not of its child rows; read by the MCP lists as `updated_at` / `updated_from`. Stamped with the migration time on rows that existed before it)

### `warehouse_movements`
Stock transaction documents (Receipts, Issues, Transfers, Adjustments).
* `id` VARCHAR(50) [PK]
* `document_number` VARCHAR(100) [UNIQUE] (e.g. PRI-2026-0001, VYD-2026-0001)
* `type` ENUM('inward', 'outward', 'transfer', 'adjustment')
* `status` ENUM('draft', 'confirmed', 'cancelled')
* `warehouse_id` VARCHAR(50)
* `target_warehouse_id` VARCHAR(50) (Used for transfers)
* `supplier_id` VARCHAR(50) (Used for inward receipts)
* `lead_id` VARCHAR(50) (Used for outward client issues)
* `total_cost_value` DECIMAL(15,2)
* `total_sell_value` DECIMAL(15,2)
* `total_profit_value` DECIMAL(15,2)
* `created_by` VARCHAR(100) (Author CRM user)
* `note` TEXT
* `file_name` VARCHAR(255)
* `file_path` VARCHAR(500)
* `issued_at` DATETIME
* `created_at` TIMESTAMP
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)
* `updated_at` TIMESTAMP(3) NOT NULL (`ON UPDATE CURRENT_TIMESTAMP(3)`: moves on a real change of the row's own columns or of its movement lines (`warehouse_movement_items`, bumped by `sync.php` only when the stored set really changed: `api/sync_child_bumps.php`); read by the MCP lists as `updated_at` / `updated_from`. Stamped with the migration time on rows that existed before it)

### `warehouse_movement_items`
Individual line items attached to a movement document.
* `id` VARCHAR(50) [PK]
* `movement_id` VARCHAR(50)
* `item_id` VARCHAR(50)
* `batch_id` VARCHAR(50)
* `quantity` DECIMAL(12,2)
* `unit_purchase_price` DECIMAL(12,2)
* `unit_sell_price` DECIMAL(12,2)
* `total_price` DECIMAL(15,2)
* `expiration_date` DATE
* `note` VARCHAR(255)

---

## 9. Financial Management & Invoicing

### `financial_categories`
3-level hierarchical category tree tracking income and expense classifications separately.
* `id` VARCHAR(50) [PK] (e.g. `fc-inc-sales`, `fc-exp-cogs`)
* `type` ENUM('income', 'expense')
* `name` VARCHAR(150) (e.g. Laminam Ceramic Slabs, Marketing, Online Ads)
* `parent_id` VARCHAR(50) [NULLable FK to `financial_categories.id`]
* `level` INT (1 = Root/Main category, 2 = Subcategory, 3 = Sub-subcategory)
* `color` VARCHAR(30) (Hex code for UI badges)
* `icon` VARCHAR(50) (Lucide icon name)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

### `offer_categories`
3-level price-offer category tree: the same shape as the customer category tree (`client_categories`) without a type split, kept as its own list so offers are filed independently of the finance and customer trees. Synced as `offerCategories`, gated by the `invoices` permission. Edited in Settings → Offers & invoicing → Offer categories; an offer carries one in `invoices_offers.category_id`.
* `id` VARCHAR(50) [PK] (e.g. `oc-1731000000000-ab3de`)
* `name` VARCHAR(150)
* `parent_id` VARCHAR(50) [NULLable, `offer_categories.id` of the parent; NULL = main category. Not a foreign key]
* `level` INT (1 = Root/Main category, 2 = Subcategory, 3 = Sub-subcategory)
* `sort_order` INT (Position among the siblings under the same parent, lowest first; set by drag & drop)
* `color` VARCHAR(30) [NULLable] (Hex code; a subcategory without one inherits its parent's)
* `icon` VARCHAR(50) [NULLable] (Lucide icon name)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

### `financial_records`
Core financial movement records representing current and planned/future incomes, invoices, and expenses (single and recurring).
* `id` VARCHAR(50) [PK] (e.g. `fr-2026-0001`)
* `type` ENUM('income', 'expense')
* `subtype` VARCHAR(50) (e.g. `invoice`, `expense`, `tax`, `salary`, `material`, `overhead`)
* `title` VARCHAR(255)
* `description` TEXT
* `category_id` VARCHAR(50) (References `financial_categories.id`)
* `category_path` VARCHAR(255) (Pre-calculated breadcrumb path for quick filtering)
* `amount_planned` DECIMAL(15,2) (Planned / budgeted amount)
* `amount_real` DECIMAL(15,2) (Actual / realized transaction amount)
* `currency` VARCHAR(10) (Default `EUR`)
* `status` ENUM('planned', 'pending', 'paid', 'partially_paid', 'overdue', 'cancelled')
* `issue_date` DATE (Date invoice issued or expense scheduled)
* `due_date` DATE (Settlement due date)
* `paid_date` DATE (Date funds cleared)
* `payment_method` VARCHAR(50) (e.g. bank_transfer, card, cash, credit)
* `is_recurring` TINYINT(1) (1 = Recurring rule active, 0 = Single transaction)
* `recurring_frequency` ENUM('weekly', 'monthly', 'yearly')
* `recurring_config_json` TEXT (Recurrence rule configuration: `dayOfWeek`, `dayOfMonth`, `weekOfMonth`, `month`, optional `interval` — every N weeks/months/years, counted from `recurring_start_date`)
* `recurring_start_date` DATE
* `recurring_end_date` DATE
* `recurring_planned_end_date` DATE [NULLable] (The end date a paused rule really has, restored on resume; a pause stamps `recurring_end_date` with today)
* `recurring_amount_history_json` TEXT [NULLable] (Superseded amounts of a recurring rule: `[{until, amountPlanned, amountReal}]`)
* `recurring_skipped_dates_json` TEXT [NULLable] (Scheduled days a stored movement stands in for, as a JSON list of `YYYY-MM-DD` days)
* `recurring_source_id` VARCHAR(50) [NULLable] (On a one-off movement: the recurring rule whose charge it replaces or stores; materialized charges have the id `fr-rec-<rule>-<day>`)
* `recurring_occurrence_date` DATE [NULLable] (On a one-off movement: the scheduled day it stands in for)
* `recurring_materialized_through` DATE [NULLable] (On a recurring rule: every charge on or before this day is a stored movement or deliberately absent (deleted, or a paused day). Advanced to today by the client materializer (`src/utils/recurringRuleDeletion.ts`) on every run; schedule readers (`recurringCharges`, `mcp_rec_charges`) draw only after it, so a schedule edit or a resume changes only the future. Never moves back: `sync.php` keeps the greater of the stored and incoming value. NULL until the first run.)
* `project_id` VARCHAR(50) [NULLable, links to `projects.id`; NULL means Global company-wide record]
* `client_id` VARCHAR(50) [NULLable, links to `leads.id` / client; NULL means Global company-wide record]
* `invoice_number` VARCHAR(100) (e.g. `FA-2026-0001`)
* `tax_rate` DECIMAL(5,2) (VAT rate, default 20.00)
* `attachments_json` TEXT (JSON list of receipt/invoice file attachments)
* `created_by` VARCHAR(100) (Author user)
* `created_at` TIMESTAMP
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)
* `updated_at` TIMESTAMP

### `invoices_offers`
Price offers, proformas and invoices in one table (`type`), with their line items in `invoice_offer_items`. Only the columns that carry rules are listed here; see `api/schema.php` for the rest.
* `id` VARCHAR(50) [PK]
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)
* `updated_at` TIMESTAMP (moves on a real change of the document's own columns or of its line items (`invoice_offer_items`, bumped by `sync.php` only when the stored set really changed: `api/sync_child_bumps.php`). A payment (the `fr-inv-<id>` ledger movement) does not move it; the MCP reads that as `last_activity_at`)
* `document_number` VARCHAR(100) (e.g. `CP-2026-001` for an offer, `FA-2026-001` for an invoice)
* `type` ENUM('price_offer', 'proforma', 'invoice')
* `status` VARCHAR(50) (was an ENUM until 1.12.70). For a **price offer** it is a key of the configurable `OFFER_STATUSES` setting (Price offers → Settings → Offer statuses); code reasons about the status's *group* (`draft`, `open`, `won`, `lost`, `cancelled`), never the key. Proformas and invoices keep the fixed built-ins `draft`, `sent`, `approved`, `rejected`, `invoiced`, `cancelled`. An unknown key must still render (raw, neutral badge).
* `status_changed_at` DATE [NULLable] (Day the status last changed, client-stamped)
* `category_id` VARCHAR(50) [NULLable] (References `offer_categories.id`; the category a price offer is filed under, NULL = none. Not a foreign key: deleting a category (with its subtree) makes the app set `category_id` to NULL on its offers and push them alongside. A client that sends no `categoryId` leaves the stored value untouched)

The `OFFER_STATUSES` setting (in `system_settings`) is a JSON list of `{key, label?, color, group, legacy?}`, normalized by `ccrm_normalize_offer_statuses()` (PHP) and `normalizeOfferStatusDefs()` (`src/utils/offerStatuses.ts`). Unset means the six built-ins; `invoiced` is built in as a `legacy` status (won, kept for offers that carry it, not offered in a picker).

### `orders`
Sales and purchase orders, with their lines in `order_items`. Only the columns that carry rules are listed here; see `api/schema.php` for the rest.
* `id` VARCHAR(50) [PK]
* `client_id` VARCHAR(50) [NULLable] (References `leads.id`; a client or a lead)
* `supplier_id` VARCHAR(50) [NULLable] (References `suppliers.id` for purchase orders)
* `project_id` VARCHAR(50) [NULLable, indexed `idx_orders_project`] (References `projects.id`: the project the order belongs to, NULL = none. Not a foreign key: a project's Orders tab lists every order with its id, newest `order_date` first, and no order is marked as current. Deleting a project leaves the id behind; the app treats an id with no project as unlinked)
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)

---

## 10. Human Resources & Employees

### `employees`
Staff profiles, compensation baseline, Toggl Track integration mapping, and employment contracts/documents.
* `id` VARCHAR(50) [PK] (e.g. `emp-1727650000000-abcd`)
* `name` VARCHAR(150) (Display name every other module reads: `first_name` + `last_name` for a person, the single company / item name for a contractor or ledger item. Derived on save by `ccrm_compose_employee_name()`)
* `first_name` VARCHAR(100) [NULLable] (Person's first name; titles such as `Ing.` may stay with it. NULL on a legacy record still named by a nickname. On a `contractor` it is the optional contact person, a sole trader's own name)
* `last_name` VARCHAR(100) [NULLable] (Person's surname; the contact person's on a `contractor`)
* `kind` VARCHAR(20) (Default `employee`: `employee` = a person on the payroll, `contractor` = an external supplier, `ledger` = a payroll-only accounting line such as commission. A `ledger` row has no first / last name)
* `contractor_type` VARCHAR(20) [NULLable] (Subtype when `kind = 'contractor'`: `person` = Osoba (freelancer, uses first + last name without company name or IČO/DIČ/IČ DPH), `sole_trader` = Živnostník, `company` = Firma; NULL for other kinds)
* `company_id` VARCHAR(32) [NULLable] (IČO of a business `contractor` (`sole_trader` or `company`), filled from the Slovak / Czech business register; NULL for `person` freelancers and other kinds)
* `tax_id` VARCHAR(32) [NULLable] (DIČ of a `contractor`)
* `vat_id` VARCHAR(32) [NULLable] (IČ DPH of a `contractor`)
* `position` VARCHAR(100) [NULLable] (Job title, free text with suggestions: programmer, designer, PPC specialist... Not the app permission role, which lives on the linked `users.role`)
* `department` VARCHAR(100) [NULLable] (Department / team, free text with suggestions: Development, Marketing, Management, Sales)
* `pin` VARCHAR(50) [NULLable] (Personal identification number / Rodné číslo / Tax ID)
* `email` VARCHAR(150) [NULLable]
* `phone` VARCHAR(50) [NULLable]
* `address_street` VARCHAR(255) [NULLable]
* `address_city` VARCHAR(100) [NULLable]
* `address_zip` VARCHAR(20) [NULLable]
* `address_country` VARCHAR(100) (Default `Slovakia`)
* `salary_type` ENUM('monthly', 'daily', 'hourly') (Default `monthly`)
* `salary_amount` DECIMAL(12, 2) (Base compensation rate)
* `salary_due_day` INT [NULLable] (Individual payout day of month 1-31 or week 1-7; defaults to global setting if NULL)
* `hours_per_day` DECIMAL(4,2) [NULLable] (Contracted hours per day, 0-24; NULL = company `hoursPerDay` time tracking setting)
* `vacation_allowances_json` TEXT [NULLable] (JSON map of allowance days per vacation type, e.g. `{"annual":25,"sick":10,"doctor":7}`)
* `time_tracking_provider` VARCHAR(50) (Default `toggl`)
* `time_tracking_user_id` VARCHAR(100) [NULLable] (Toggl user ID)
* `time_tracking_user_name` VARCHAR(150) [NULLable] (Toggl user name / email for display)
* `auto_expense` TINYINT(1) (1 = Automatically create/link record in `financial_records`, 0 = Disabled)
* `expense_category_id` VARCHAR(50) [NULLable] (Target expense category in `financial_categories`)
* `files_json` LONGTEXT [NULLable] (JSON array of employee attachments/contracts `[{ id, name, url, size, uploadedAt }]` stored under `/uploads/employees/`)
* `is_active` TINYINT(1) (1 = Active staff, 0 = Inactive / Archived)
* `notes` TEXT [NULLable]
* `created_at` TIMESTAMP
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)
* `updated_at` TIMESTAMP

### `employee_salaries`
Periodic payroll statements (monthly or weekly) tracking multi-category salary breakdowns, payments, and financial expense linkage.
* `id` VARCHAR(50) [PK] (e.g. `sal-1727650000000-efgh`)
* `employee_id` VARCHAR(50) (References `employees.id`)
* `period_type` ENUM('monthly', 'weekly') (Default `monthly`)
* `period_key` VARCHAR(20) (Period key, always built from `year` and `period_number`: `2026-09` or `2026-W39`. `UNIQUE (employee_id, period_key)`. Keys without a year (`M05`, written by the profile drawer before 1.13) are rekeyed by `ccrm_migrate_salary_period_keys()` and normalised by `sync.php` on write; when two records hold one month the one with more paid out (then the newer edit) is kept and the other is written to `audit_log` in full. Helpers: `api/payroll_lib.php`, `src/utils/salaryPeriod.ts`)
* `year` INT
* `period_number` INT (Month 1-12 or Week 1-53)
* `items_json` TEXT (JSON array of category line items `[{ categoryId, categoryName, salary, paid }]`)
* `total_salary` DECIMAL(12, 2) (Total gross compensation for the period; on an employee's record this is Hrubá mzda = Základná mzda (the `base` item) + Iné (every other item))
* `total_paid` DECIMAL(12, 2) (Total amount paid out so far. Status and the auto-expense measure it against `labor_cost` when filled in, otherwise against `total_salary`; on an employee's record it is one amount for the month, the item rows carry no paid value)
* `labor_cost` DECIMAL(12, 2) [NULLable] (Cena práce from the month's payslip, typed in by hand; employees only, NULL for contractors and ledger lines. When set, it is the auto-expense's planned amount instead of `total_salary`)
* `net_pay` DECIMAL(12, 2) [NULLable] (Na výplatu from the payslip, typed in by hand; employees only. Not stored, computed in the UI: Odvody zamestnávateľa = `labor_cost − total_salary`, Odvody a daň zamestnanca = `total_salary − net_pay`)
* `status` ENUM('pending', 'partially_paid', 'paid') (Mapped to `financial_records.status`: pending = planned, paid = paid, partially_paid = partially_paid. Re-derived on every save from `total_paid` vs `ccrm_salary_due()`, so it is the live state, not the close; the time-entry lock reads `closed_at`)
* `due_date` DATE [NULLable] (Calculated salary due date based on period and salaryDueDay)
* `payment_date` DATE [NULLable] (Date of actual payment settlement)
* `payment_method` VARCHAR(50) (Default `bank_transfer`)
* `financial_record_id` VARCHAR(50) [NULLable] (Linked `financial_records.id` for automatic expense tracking. The `fr-sal-*` expense takes its amounts, status and dates from this row on every save; its title, description and category are set when it is created only)
* `note` TEXT [NULLable]
* `closed_at` DATETIME [NULLable] (The month was closed: stamped server-side (`sync.php`, MCP `record_salary_payout`) the first time the status becomes `paid`; kept when a later edit makes it partially paid again. Locks the month's time entries (`time_entries.php` `ccrm_te_paid_keys`, `src/utils/timeLock.ts`). Cleared only by an admin's reopen: the client sends `reopenClosedAt` = the stamp being reopened, and the server clears it only while it still matches, with an `audit_log` row `salary.reopen`. Backfilled from `payment_date` for months already paid)
* `closed_by` VARCHAR(255) [NULLable] (Email of the session whose save closed the month)
* `created_at` TIMESTAMP
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)
* `updated_at` TIMESTAMP

### `employee_vacations`
Employee leave and absence logs (holidays, doctor visits, sick leave, unpaid time off) with day count tracking and approval workflow.
* `id` VARCHAR(50) [PK] (e.g. `vac-1727650000000-ijkl`)
* `employee_id` VARCHAR(50) (References `employees.id`)
* `vacation_type_id` VARCHAR(50) (References vacation type from system/employee settings, e.g. `annual`, `sick`, `doctor`, `unpaid`)
* `start_date` DATE (Leave start date)
* `end_date` DATE (Leave end date)
* `days_count` DECIMAL(5, 1) (Calculated working days excluding weekends)
* `status` ENUM('requested', 'approved', 'rejected', 'taken') (Approval status)
* `note` TEXT [NULLable]
* `approved_by` VARCHAR(100) [NULLable] (Email of the session that approved or rejected it, stamped by `sync.php` on the transition. Kept when approved leave moves to `taken`; NULL for any other status)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

---

## 11. Support & Ticket Management

### `support_contracts`
SLA tiers and monthly support hour allocations per client/project.
* `id` VARCHAR(50) [PK]
* `client_id` VARCHAR(50) [NULLable] (References `leads.id`)
* `project_id` VARCHAR(50) [NULLable] (References `projects.id`)
* `tier` ENUM('basic', 'pro', 'enterprise', 'project_only')
* `monthly_hours` DECIMAL(6,2)
* `hourly_rate` DECIMAL(10,2)
* `sla_response_critical_hours` DECIMAL(5,2)
* `sla_response_high_hours` DECIMAL(5,2)
* `sla_response_normal_hours` DECIMAL(5,2)
* `sla_response_low_hours` DECIMAL(5,2)
* `sla_resolve_critical_hours` DECIMAL(6,2)
* `sla_resolve_high_hours` DECIMAL(6,2)
* `sla_resolve_normal_hours` DECIMAL(6,2)
* `sla_resolve_low_hours` DECIMAL(6,2)
* `valid_from` DATE [NULLable]
* `valid_until` DATE [NULLable]
* `notes` TEXT [NULLable]
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

### `tickets`
Support tickets, bug reports, and client inquiries attached to projects and clients.
* `id` VARCHAR(50) [PK]
* `ticket_number` VARCHAR(30) [UNIQUE] (e.g. `TCK-000001`)
* `title` VARCHAR(500)
* `description` LONGTEXT [NULLable]
* `status` VARCHAR(50) (Customizable status key from `TICKET_STATUSES` setting)
* `priority` ENUM('critical', 'high', 'normal', 'low')
* `type` ENUM('bug', 'question', 'request', 'incident', 'billing')
* `source` ENUM('email', 'widget', 'manual', 'phone')
* `project_id` VARCHAR(50) [NULLable] (References `projects.id`)
* `client_id` VARCHAR(50) [NULLable] (References `leads.id`)
* `agency_worker_id` VARCHAR(64) [NULLable] (References `agency_workers.id`)
* `reporter_name` VARCHAR(200) [NULLable]
* `reporter_email` VARCHAR(255) [NULLable]
* `reporter_phone` VARCHAR(50) [NULLable]
* `assignee_id` VARCHAR(50) [NULLable] — **identity**: `users.id` of the assignee (rows written before 2026-12 may hold a name; it is resolved by name then)
* `assignee_name` VARCHAR(100) [NULLable] — **label**: last known name; the app shows the user's current name
* `watchers_json` TEXT [NULLable] — **label**: JSON list of watcher names (older rows may hold user ids); kept for older backends and exports
* `watcher_ids_json` TEXT [NULLable] — **identity**: JSON list aligned with `watchers_json`, a `users.id` or null where no single user had the name. Decides who sees the ticket when `tickets.view_all` is off (`api/ticket_people.php`)
* `tags_json` TEXT [NULLable]
* `metadata_json` LONGTEXT [NULLable] (Widget runtime errors, console logs, URL, userAgent, viewport, AI triage info)
* `attachments_json` LONGTEXT [NULLable]
* `email_message_id` VARCHAR(255) [NULLable]
* `first_response_due_at` DATETIME [NULLable]
* `first_responded_at` DATETIME [NULLable]
* `resolve_due_at` DATETIME [NULLable]
* `sla_paused_at` DATETIME [NULLable]
* `sla_paused_seconds` INT
* `resolved_at` DATETIME [NULLable]
* `closed_at` DATETIME [NULLable]
* `reopened_count` INT NOT NULL DEFAULT 0 (how many times the ticket was reopened from resolved/closed; server-maintained)
* `satisfaction_score` TINYINT [NULLable]
* `satisfaction_comment` TEXT [NULLable]
* `archived` TINYINT(1)
* `created_at` DATETIME
* `version` INT UNSIGNED NOT NULL DEFAULT 0 (record version: every write of the record counts one, in `sync.php` and in every other writer through `ccrm_bump_version()`; a save based on an older version is refused. `api/record_versions.php`, docs/SYNC-SAFETY.md phase 6)
* `updated_at` TIMESTAMP

### `ticket_messages`
Public replies, internal team notes, and system events on a ticket.
* `id` VARCHAR(50) [PK]
* `ticket_id` VARCHAR(50) (References `tickets.id` ON DELETE CASCADE)
* `author_type` ENUM('client', 'agent', 'system')
* `author_user_id` VARCHAR(50) [NULLable]
* `author_name` VARCHAR(200) [NULLable]
* `author_email` VARCHAR(255) [NULLable]
* `is_internal` TINYINT(1) (1 = private team note, 0 = public reply)
* `body` LONGTEXT
* `attachments_json` LONGTEXT [NULLable]
* `email_message_id` VARCHAR(255) [NULLable]
* `created_at` DATETIME

### `ticket_task_links`
Bidirectional links between tickets and operational tasks.
* `ticket_id` VARCHAR(50)
* `task_id` VARCHAR(50)
* `sync_mode` ENUM('auto_resolve', 'manual')
* `created_at` TIMESTAMP
* Primary Key: (`ticket_id`, `task_id`)

### `ticket_time_entries`
Logged support hours (billable and non-billable) against a ticket.
* `id` VARCHAR(50) [PK]
* `ticket_id` VARCHAR(50) (References `tickets.id` ON DELETE CASCADE)
* `user_id` VARCHAR(50) [NULLable]
* `user_name` VARCHAR(100)
* `minutes` INT
* `billable` TINYINT(1)
* `note` VARCHAR(500) [NULLable]
* `logged_at` DATE
* `created_at` TIMESTAMP

### `time_entries`
Time tracking: one row per stretch of work, owned by the login that did it. No foreign keys on purpose (an entry outlives its task, ticket, project and user). Not written by `sync.php`; written by `public/api/time_entries.php`. Vocabulary: **project time** = `duration_sec` (what the client is billed), **worked time** = `worked_ms` (the person's real clock time, shared between parallel timers). Bill project time; pay and measure worked time.
* `id` VARCHAR(64) [PK]
* `user_id` VARCHAR(50) (Owner: the login whose time this is)
* `recorded_by_user_id` VARCHAR(50) (Who typed it in)
* `employee_id` VARCHAR(50) [NULLable] (Resolved from `user_id`; supplies the salary for the cost rate)
* `project_id` VARCHAR(50) [NULLable] (NULL = Assign project state)
* `task_id` VARCHAR(50) [NULLable]
* `ticket_id` VARCHAR(50) [NULLable]
* `description` VARCHAR(500) [NULLable] (Title ONLY for entries with no task and no ticket)
* `title_snapshot` VARCHAR(500) [NULLable]
* `legacy_note` VARCHAR(500) [NULLable] (Read-only note migrated from `ticket_time_entries`)
* `note` VARCHAR(1000) [NULLable] (The Description the person typed)
* `entry_date` DATE (Company-timezone date)
* `start_at` DATETIME [NULLable] (UTC; NULL for hours-only entries)
* `end_at` DATETIME [NULLable] (UTC; NULL while running or hours-only)
* `paused_at` DATETIME [NULLable] (TT2 D6: set = the item is paused and can be resumed; equals `end_at`. Cleared by resume, stop or expiry; `time_pause_migration.php`)
* `pause_reason` VARCHAR(16) [NULLable] (`manual` | `status` | `presence`; kept after the marker is cleared, as history)
* `resume_until` DATETIME [NULLable] (UTC; the pause expires after this. NULL = the pause day's `autoStopAt` in company time (C17); expired markers are cleared lazily on read)
* `continues_id` VARCHAR(64) [NULLable] (On an entry created by a resume: the paused entry it continues (C8))
* `end_reason` VARCHAR(16) [NULLable] (How the entry ended: `user` | `switch` | `status` | `presence` | `auto_stop`. NULL while running, while paused and after a resume; set by `ccrm_tt_end_entries()` in `time_pause_lib.php`)
* `duration_sec` INT [NULLable] (Project time, billed)
* `worked_ms` INT UNSIGNED [NULLable] (Worked time in ms; NULL while running; written only by `ccrm_tt_settle()`; backfilled `duration_sec * 1000` for closed entries)
* `billable` TINYINT(1) (default 1)
* `billable_rate` DECIMAL(10,2) [NULLable]
* `cost_rate` DECIMAL(10,4) [NULLable] (Snapshot of the hourly cost rate)
* `cost_rate_source` VARCHAR(32) (default `none`)
* `cost_rate_basis_days` TINYINT [NULLable]
* `cost` DECIMAL(14,4) [NULLable] (Widened from DECIMAL(12,2))
* `tags` TEXT [NULLable] (JSON array of strings)
* `source` VARCHAR(16) (default `manual`)
* `origin_type` VARCHAR(16) [NULLable]
* `origin_id` VARCHAR(64) [NULLable]
* `device_id` VARCHAR(64) [NULLable]
* `external_id` VARCHAR(100) [NULLable] (Toggl/Clockify id, or `tte:<id>` for migrated ticket time)
* `approval_status` VARCHAR(16) [NULLable]
* `running_guard` VARCHAR(50) (Generated: `user_id` while running and not deleted; plain index `idx_te_running` since TT2 phase 4: several entries of one user may run (parallel timers). The former UNIQUE `uq_te_running` is dropped by `time_parallel_migration.php`; serialisation is the per-user lock row in `time_presence`)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP
* `deleted_at` DATETIME [NULLable]

### `time_presence`
One row per user (TT2 D5.1, D7.1). Every timer mutation in `public/api/time_entries.php` locks the user's row first (`ccrm_tt_lock_user()` in `public/api/time_lock.php`: the row is created with `INSERT IGNORE` before the transaction, then `SELECT ... FOR UPDATE` inside it), so two clients never interleave a start, stop or undo. The presence columns are written from phase 6 (the presence engine). Not written by `sync.php` (no column healing).
* `user_id` VARCHAR(50) [PK]
* `anchor_at` DATETIME [NULLable] (UTC; the last answer of the presence cycle, NULL when nothing runs)
* `last_push_at` DATETIME [NULLable] (UTC; the last presence push sent)
* `auto_paused_at` DATETIME [NULLable] (UTC; when the presence engine paused everything)
* `updated_at` TIMESTAMP

### `time_rate_months`
Time tracking rate card (docs/TIME-TRACKING-V2.md D4.3): the hourly cost rate of a person paid monthly, per employee and month, and the inputs it came from (leave-aware formula D4.1). Written only by `ccrm_tt_rate_for()` (`public/api/time_rate_card.php`), never by `sync.php`. While the month is open a changed `inputs_hash` re-prices the person's entries of the month; the row freezes when the month's `employee_salaries` record is closed, else from the first day of month + 2; after that only the admin "Re-price a period" recomputes it. Daily and hourly pay have no rows. Created by `time_rate_months_migration.php`.
* `employee_id` VARCHAR(50) [PK part]
* `month` CHAR(7) [PK part] (`YYYY-MM`)
* `rate` DECIMAL(10,4) [NULLable] (Hourly cost rate)
* `source` VARCHAR(32) (`monthly` | `contractor_monthly`)
* `salary_type` VARCHAR(20) [NULLable]
* `salary_amount` DECIMAL(12,2) [NULLable]
* `working_days` INT [NULLable] (Working days of the month in the person's country)
* `paid_leave_days` DECIMAL(4,1) (default 0; approved/taken leave of a paid type)
* `unpaid_leave_days` DECIMAL(4,1) (default 0)
* `hours_per_day` DECIMAL(4,2) [NULLable] (Effective: `employees.hours_per_day`, else the company's)
* `multiplier` DECIMAL(6,4) [NULLable] (Employer multiplier; 1 for contractors)
* `fallback` TINYINT(1) (1 = the whole month was leave; the no-leave basis was used)
* `inputs_hash` CHAR(40) (sha1 of the inputs)
* `frozen_at` DATETIME [NULLable] (UTC; set when the month froze)
* `updated_at` TIMESTAMP

### `project_labour_exclusions`
Per-project, per-employee, per-month exclusion flags for time-tracking labour costs (e.g. fixed-agreement workers whose costs are tracked outside time tracking). Managed via `public/api/time_entries.php?action=setProjectCostExclusion`; subtracted from Project Finances, `#projects` Costs, Profitability, and Project Breakdown while leaving time-tracking hours and payroll untouched.
* `project_id` VARCHAR(50) [PK part]
* `user_id` VARCHAR(50) [PK part]
* `month` CHAR(7) [PK part] (`YYYY-MM`)

### `weekly_plan_cards`
Standalone planning cards displayed on the Weekly Plan board (by day date and vertical position). Cards are independent of `tasks` (no automatic sync), while their `refs_json` can reference projects, leads, clients, employees, tickets, tasks, and `#tags`.
* `id` VARCHAR(64) [PK]
* `date` VARCHAR(10) (ISO date `YYYY-MM-DD`, indexed with `position`)
* `content` TEXT
* `position` INT
* `completed` TINYINT(1)
* `color` VARCHAR(32) (Card color key: `''`, `'indigo'`, `'emerald'`, `'amber'`, `'rose'`, `'sky'`, `'purple'`, `'orange'`)
* `refs_json` LONGTEXT [NULLable] (JSON array of `{ kind, id, label }`)
* `created_by` VARCHAR(64) [NULLable]
* `deleted_at` DATETIME [NULLable] (Soft-delete / archive timestamp for MCP and reversible archival)
* `created_at` DATETIME
* `updated_at` DATETIME

### `weekly_plan_day_notes`
Per-day management notes displayed underneath each day header on the Weekly Plan board.
* `date` VARCHAR(10) [PK] (ISO date `YYYY-MM-DD`)
* `note` TEXT
* `updated_by` VARCHAR(64) [NULLable]
* `updated_at` DATETIME

### `custom_calendars`
Workspace-shared custom calendars under `#tasks` (e.g. Meeting Room, Company Van, Showroom). Written exclusively by `api/custom_calendars.php` (never by `sync.php`).
* `id` VARCHAR(64) [PK] (`ccal_<hex>`)
* `name` VARCHAR(150)
* `color` VARCHAR(32) (hex color, default `#6366f1`)
* `description` VARCHAR(500) [NULLable]
* `created_by` VARCHAR(150) [NULLable]
* `deleted_at` DATETIME [NULLable]
* `created_at` DATETIME
* `updated_at` DATETIME

### `custom_calendar_events`
Free-form events booked on a custom calendar (`custom_calendars.id`). Supports single-day, multi-day, all-day, and timed (`HH:MM`–`HH:MM`) slots with optional client/project links.
* `id` VARCHAR(64) [PK] (`ccevt_<hex>`)
* `calendar_id` VARCHAR(64) (references `custom_calendars.id`)
* `title` VARCHAR(255)
* `start_date` VARCHAR(10) (`YYYY-MM-DD`)
* `end_date` VARCHAR(10) (`YYYY-MM-DD`)
* `start_time` VARCHAR(5) [NULLable] (`HH:MM`; null = all-day)
* `end_time` VARCHAR(5) [NULLable] (`HH:MM`)
* `notes` TEXT [NULLable]
* `color` VARCHAR(32) [NULLable] (optional per-event color override)
* `owner` VARCHAR(150) [NULLable] (user who booked / owns the slot)
* `related_lead_id` VARCHAR(64) [NULLable]
* `related_project_id` VARCHAR(64) [NULLable]
* `created_by` VARCHAR(150) [NULLable]
* `deleted_at` DATETIME [NULLable]
* `created_at` DATETIME
* `updated_at` DATETIME

---

## 12. Newsletter

Spec: `docs/NEWSLETTER.md`. These tables are written only by `api/newsletter*.php`, never by `sync.php` (so the `sync.php` column-healing rule does not apply) and they are not part of the sync blob. No foreign keys. Times are UTC `DATETIME`. A later `ALTER` goes into a `ccrm_migrate_newsletter()` migration.

### `newsletter_campaigns`
One e-mail campaign. Only a `draft` is editable. Deleted campaigns are soft-deleted (`deleted_at`).
* `id` VARCHAR(64) [PK] (`nlc-<random hex>`)
* `name` VARCHAR(200) (internal name)
* `subject` VARCHAR(255)
* `preheader` VARCHAR(255) [NULLable]
* `from_name` VARCHAR(150) [NULLable] (NULL = `NEWSLETTER_CONFIG.sender.fromName`)
* `reply_to` VARCHAR(190) [NULLable] (NULL = `NEWSLETTER_CONFIG.sender.replyTo`)
* `audience_json` TEXT (the `Audience` of C5: clients required, leads / employees / extra optional)
* `body_json` MEDIUMTEXT [NULLable] (the `EmailDoc` of C6)
* `use_header` TINYINT(1) / `use_footer` TINYINT(1) (default 1: show the global header / footer)
* `html_snapshot` MEDIUMTEXT [NULLable] / `text_snapshot` MEDIUMTEXT [NULLable] (rendered by the browser at `start_send`, merge tags unresolved)
* `status` VARCHAR(16) (`draft` | `sending` | `paused` | `sent` | `cancelled`)
* `last_error` VARCHAR(500) [NULLable]
* `recipients_total` INT (queued rows at `start_send`)
* `created_by` VARCHAR(50) [NULLable] / `updated_by` VARCHAR(50) [NULLable] (the user's display name)
* `created_at`, `updated_at` DATETIME; `started_at`, `finished_at`, `deleted_at` DATETIME [NULLable]
* Indexes: `idx_nlc_status` (`status`), `idx_nlc_list` (`deleted_at`, `updated_at`)

### `newsletter_recipients`
One row per address of one campaign, frozen when sending starts. Doubles as the send queue.
* `id` BIGINT UNSIGNED [PK, AUTO_INCREMENT]
* `campaign_id` VARCHAR(64) (References `newsletter_campaigns.id`, no foreign key)
* `email` VARCHAR(190) (lower-cased, trimmed)
* `name` VARCHAR(255) [NULLable]
* `source` VARCHAR(16) (`client` | `lead` | `employee` | `extra`; on a duplicate address the first source wins: client > lead > employee > extra)
* `lead_id` VARCHAR(50) [NULLable], `employee_id` VARCHAR(50) [NULLable]
* `merge_json` TEXT [NULLable] (merge values `name`, `first_name`, `company`, `email` frozen at `start_send`)
* `token` CHAR(32) (`bin2hex(random_bytes(16))`, used by the unsubscribe and view-online links)
* `status` VARCHAR(16) (`queued` | `sent` | `failed` | `skipped` | `cancelled`)
* `skip_reason` VARCHAR(32) [NULLable] (`unsubscribed` | `invalid`)
* `attempts` TINYINT, `next_attempt_at` DATETIME [NULLable], `error` VARCHAR(500) [NULLable]
* `sent_at` DATETIME [NULLable], `unsubscribed_at` DATETIME [NULLable] (set when the person used this campaign's unsubscribe link)
* Unique: (`campaign_id`, `email`), `token`. Indexes: `idx_nlr_queue` (`campaign_id`, `status`, `next_attempt_at`), `idx_nlr_sent_at`, `idx_nlr_email`

### `newsletter_suppressions`
The one global opt-out list. Every send skips these addresses.
* `email` VARCHAR(190) [PK] (lower-cased)
* `reason` VARCHAR(16) (`unsubscribed` | `bounced` | `manual`)
* `campaign_id` VARCHAR(64) [NULLable] (the campaign whose link was used)
* `note` VARCHAR(255) [NULLable]
* `created_by` VARCHAR(50) [NULLable] (NULL = the recipient via the unsubscribe link, or the worker)
* `created_at` DATETIME

### `system_settings` key `NEWSLETTER_CONFIG`
JSON (C3), read and written only by `api/newsletter.php` (`settings_get` / `settings_save`); a missing key means the defaults.
`{ version: 1, header: EmailDoc | null, footer: EmailDoc | null, theme: { contentWidth 520..800, pageBackground, contentBackground, fontFamily, textColor, linkColor, buttonBackground, buttonTextColor }, sender: { fromName, replyTo }, sending: { batchSize 10..200 (40), perHourLimit 10..10000 (400), testRecipients: string[] (max 5) } }`.
`header` / `footer` `null` = the built-in default for the company and language. Uploaded images are plain files under `<uploads>/newsletter/YYYY/MM/<random hex>.<ext>` (no table).

---

## 13. Agency & Workforce Leasing

### `agency_workers`
Permanent candidate and rented-employee profiles (separate entity from `leads` contacts).
* `id` VARCHAR(100) [PK]
* `worker_code` VARCHAR(50) [NULLable] (Human-readable reference e.g. `AGW-001`)
* `full_name` VARCHAR(200)
* `preferred_name` VARCHAR(120) [NULLable]
* `email` VARCHAR(255) [NULLable]
* `phone` VARCHAR(60) [NULLable]
* `stage_id` VARCHAR(80) (Customizable recruitment stage key from `AGENCY_SETTINGS`)
* `worker_status` ENUM('candidate', 'rented', 'bench', 'archived')
* `nationality` VARCHAR(100) [NULLable]
* `date_of_birth` VARCHAR(20) [NULLable]
* `profile_json` LONGTEXT [NULLable] (Structured applicant, passport, permit, stayWork, addresses, family, and custom fields)
* `skills_json` TEXT [NULLable]
* `notes` LONGTEXT [NULLable]
* `default_pay_rate` DECIMAL(12, 2)
* `default_bill_rate` DECIMAL(12, 2)
* `currency` VARCHAR(10)
* `assigned_recruiter` VARCHAR(100) [NULLable]
* `created_by` VARCHAR(100) [NULLable]
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

### `agency_workplaces`
External company worksites / shifts locations linked to Business/Partner clients in `leads`.
* `id` VARCHAR(100) [PK]
* `company_client_id` VARCHAR(100) (References company `leads.id`)
* `name` VARCHAR(160)
* `address` VARCHAR(255) [NULLable]
* `contact_lead_id` VARCHAR(100) [NULLable] (Person contact in `leads` at that company)
* `default_shift_code` VARCHAR(50) [NULLable]
* `notes` TEXT [NULLable]
* `active` TINYINT(1)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

### `agency_placements`
Historical and active workforce leasing placements assigning an `agency_workers` row to an external client company and workplace.
* `id` VARCHAR(100) [PK]
* `worker_id` VARCHAR(100) (References `agency_workers.id`)
* `company_client_id` VARCHAR(100) (References company `leads.id`)
* `workplace_id` VARCHAR(100) [NULLable] (References `agency_workplaces.id`)
* `contact_lead_id` VARCHAR(100) [NULLable] (Client-side HR/site contact `leads.id`)
* `job_role` VARCHAR(160)
* `status` ENUM('planned', 'active', 'completed', 'terminated')
* `start_date` DATE
* `end_date` DATE [NULLable]
* `pay_rate` DECIMAL(12, 2)
* `pay_rate_type` ENUM('hourly', 'monthly')
* `bill_rate` DECIMAL(12, 2)
* `bill_rate_type` ENUM('hourly', 'monthly')
* `currency` VARCHAR(10)
* `notes` TEXT [NULLable]
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

### `agency_worker_checklists`
Customizable compliance and onboarding checklist items per worker.
* `id` VARCHAR(100) [PK]
* `worker_id` VARCHAR(100)
* `item_key` VARCHAR(100)
* `label` VARCHAR(200)
* `status` ENUM('pending', 'submitted', 'verified', 'expired')
* `expires_at` DATE [NULLable]
* `note` TEXT [NULLable]
* `file_id` VARCHAR(100) [NULLable]
* `sort_order` INT
* `updated_at` TIMESTAMP

### `agency_worker_files`
Private candidate/worker documents stored outside the web root under `uploads/private/agency/` and served through `api/agency_file.php`.
* `id` VARCHAR(100) [PK]
* `worker_id` VARCHAR(100)
* `category` VARCHAR(60)
* `checklist_item_id` VARCHAR(100) [NULLable]
* `file_name` VARCHAR(255)
* `mime_type` VARCHAR(120) [NULLable]
* `size_bytes` BIGINT
* `storage_name` VARCHAR(255)
* `uploaded_by` VARCHAR(100) [NULLable]
* `created_at` TIMESTAMP

### `agency_timeline_events`
Lifecycle timeline per worker (`stage_change`, `contact`, `placement`, `sick_leave`, `compliance`, `note`, `work_log`).
* `id` VARCHAR(100) [PK]
* `worker_id` VARCHAR(100)
* `event_type` ENUM('stage_change', 'contact', 'placement', 'sick_leave', 'compliance', 'note', 'work_log')
* `title` VARCHAR(255)
* `description` TEXT [NULLable]
* `meta_json` TEXT [NULLable]
* `occurred_at` DATETIME
* `created_by` VARCHAR(100) [NULLable]
* `created_at` TIMESTAMP

### `agency_shifts`
Daily scheduled shifts, worked shifts, and sick leave entries per rented worker, company, and workplace.
* `id` VARCHAR(100) [PK]
* `worker_id` VARCHAR(100)
* `placement_id` VARCHAR(100) [NULLable]
* `company_client_id` VARCHAR(100)
* `workplace_id` VARCHAR(100) [NULLable]
* `work_date` DATE
* `shift_template_id` VARCHAR(80) [NULLable]
* `shift_label` VARCHAR(120) [NULLable]
* `start_time` VARCHAR(10) [NULLable]
* `end_time` VARCHAR(10) [NULLable]
* `hours` DECIMAL(6, 2)
* `overtime_hours` DECIMAL(6, 2)
* `status` ENUM('scheduled', 'worked', 'sick', 'absent', 'holiday')
* `sick_note` TEXT [NULLable]
* `notes` TEXT [NULLable]
* `created_by` VARCHAR(100) [NULLable]
* `updated_at` TIMESTAMP

### `agency_payments`
Monthly worker payout and client billing calculation records linked to `financial_records`.
* `id` VARCHAR(100) [PK]
* `worker_id` VARCHAR(100)
* `placement_id` VARCHAR(100) [NULLable]
* `company_client_id` VARCHAR(100) [NULLable]
* `period_ym` VARCHAR(10)
* `regular_hours` DECIMAL(8, 2)
* `overtime_hours` DECIMAL(8, 2)
* `sick_days` DECIMAL(6, 1)
* `base_pay` DECIMAL(12, 2)
* `items_json` LONGTEXT [NULLable]
* `gross_pay` DECIMAL(12, 2)
* `deductions_total` DECIMAL(12, 2)
* `net_pay` DECIMAL(12, 2)
* `paid_amount` DECIMAL(12, 2)
* `billable_total` DECIMAL(12, 2)
* `currency` VARCHAR(10)
* `status` ENUM('draft', 'approved', 'paid')
* `paid_at` DATE [NULLable]
* `financial_record_id` VARCHAR(100) [NULLable]
* `notes` TEXT [NULLable]
* `updated_at` TIMESTAMP

### `notifications`
Persistent per-user notification feed for task assignments, completions, followed-task comments, chat tags, and @mentions (`api/notifications_lib.php`, `api/notifications.php`).
* `id` BIGINT UNSIGNED [PK, AUTO_INCREMENT]
* `user_id` VARCHAR(64)
* `actor_name` VARCHAR(100)
* `kind` VARCHAR(24) (task events of `api/task_notify.php`: `task_assigned`, `task_unassigned`, `mention`, `task_comment`, `task_status`, `task_completed`, `task_priority`, `task_dates`, `task_tags`, `task_due_today`, `task_overdue`, `task_reminder`; plus `chat_mention` for tickets and older rows)
* `entity_type` VARCHAR(24)
* `entity_id` VARCHAR(80)
* `title` VARCHAR(255)
* `body` VARCHAR(320)
* `url` VARCHAR(255)
* `is_read` TINYINT(1)
* `created_at` DATETIME(3)

### `notification_prefs`
Per-user task notification preferences (`api/task_notify.php`, `GET/POST api/notifications.php?action=prefs|save_prefs`; docs/TASK-NOTIFICATIONS.md C4). A missing row means the recommended defaults. Not written by `sync.php`.
* `user_id` VARCHAR(64) [PK] (`users.id`)
* `prefs_json` MEDIUMTEXT (`{version, preset, events: {<event id>: {inapp, push, email}}, options: {smartEmail, digestTime, digestWeekdaysOnly, emailLowPriorityAssigned, autoFollowCreated, autoFollowCommented}}`, stored merged and validated)
* `updated_at` DATETIME

### `notification_email_queue`
Task notification e-mails waiting to be sent, plus 30 days of history (`api/task_notify.php`, processed by `api/cron.php` and opportunistically after `sync.php` requests). Rows due for one user are sent as one mail. Rows are inserted inside the sync transaction; nothing here is network I/O.
* `id` BIGINT UNSIGNED [PK, AUTO_INCREMENT]
* `user_id` VARCHAR(64)
* `email` VARCHAR(255)
* `kind` VARCHAR(24) (event id, as `notifications.kind`, or `daily_digest`)
* `entity_id` VARCHAR(80) (task id, '' for the digest)
* `notification_id` BIGINT UNSIGNED [NULLable] (the in-app `notifications` row; read before `send_after` = skipped when the user has smart e-mail on)
* `subject` VARCHAR(255)
* `body_html` MEDIUMTEXT (inner HTML; the frame and settings footer are added at send time)
* `send_after` DATETIME (server-local time; now + 10 min with smart e-mail)
* `status` VARCHAR(12) (`pending`, `sent`, `skipped`, `failed`)
* `attempts` TINYINT UNSIGNED (max 3)
* `created_at` DATETIME
* `sent_at` DATETIME [NULLable]
* INDEX `idx_neq_status_after` (`status`, `send_after`)

### `notification_event_log`
Once-only keys for the task notification daily job: `due:<task>:<user>:<date>`, `overdue:<task>:<user>:<deadline>`, `digest:<user>:<date>`. Pruned after 60 days.
* `dedupe_key` VARCHAR(191) [PK]
* `created_at` DATETIME

### `task_followers`
Explicit follow/mute overrides per task (`following = 1` subscribed, `following = 0` muted; overrides implicit creator/owner/assignee follow).
* `task_id` VARCHAR(50) [PK]
* `user_id` VARCHAR(64) [PK]
* `following` TINYINT(1)

---

## 14. Meeting rooms ("Zasadačky")

Room booking, served by `api/rooms.php` (never `sync.php`). Not the Meetings module (`meeting_notes`). Spec: `docs/MEETING-ROOMS.md`. All times are UTC.

### `rooms`
A bookable room.
* `id` VARCHAR(50) [PK] (`rm-<16 hex>`)
* `name` VARCHAR(150)
* `description` TEXT [NULLable] (Location, seats, equipment, rules)
* `capacity` INT UNSIGNED [NULLable] (Seats; NULL = not set, no capacity warning)
* `max_minutes` INT UNSIGNED [NULLable] (Longest booking; NULL or 0 = no limit)
* `icon` VARCHAR(40) (One of 16 lucide keys, `ccrm_rooms_icon_keys()`)
* `color` VARCHAR(20) (`#rrggbb`)
* `active` TINYINT(1) (0 = not offered for booking; existing bookings stay)
* `sort_order` INT
* `created_by` VARCHAR(100) [NULLable] (`users.id`)
* `share_enabled` TINYINT(1) (Host: partner instances may use this room, `api/rooms_share.php`)
* `share_secret_hash` VARCHAR(255) [NULLable] (Host: `password_hash` of the share key; the plain key is shown once)
* `share_show_titles` TINYINT(1) (Host: partners see meeting titles of other people's bookings; default 0)
* `external_url` VARCHAR(500) [NULLable] (Consumer: share URL; a non-empty value makes this an external room owned by another instance)
* `external_secret` TEXT [NULLable] (Consumer: share key, `ccrm_encrypt_secret()`)
* `external_owner_title` VARCHAR(190) [NULLable] (Consumer: the host's system title)
* `external_status` VARCHAR(20) [NULLable] (Consumer: `ok` | `unreachable`)
* `external_synced_at` DATETIME [NULLable] (Consumer: last successful call, UTC)
* `external_rules_json` TEXT [NULLable] (Consumer: the host's booking rules, `{openMinute, closeMinute, stepMinutes, maxDaysAhead, allowWeekends}`)
* `rules_json` TEXT [NULLable] (Own booking rules, same shape; NULL = the company rules in `MEETING_ROOMS_SETTINGS`. Set in the room editor)
* `created_at` TIMESTAMP
* `updated_at` TIMESTAMP

### `room_reservations`
One booking, or one occurrence of a recurring booking. Overlaps in the same room are refused on the server under a `FOR UPDATE` lock on the `rooms` row. Cancelling deletes the row and leaves a `deleted_records` tombstone.
* `id` VARCHAR(50) [PK] (`rr-<16 hex>`)
* `room_id` VARCHAR(50) (References `rooms.id`)
* `title` VARCHAR(255) (Name of the meeting)
* `user_id` VARCHAR(50) (Who booked it, `users.id`)
* `starts_at` DATETIME (UTC)
* `ends_at` DATETIME (UTC)
* `note` TEXT [NULLable]
* `meeting_id` VARCHAR(50) [NULLable] (References `meeting_notes.id`)
* `series_id` VARCHAR(50) [NULLable] (`rrs-<16 hex>`, shared by the occurrences of one recurring booking)
* `recurrence_json` TEXT [NULLable] (`{freq: daily|weekly|biweekly|monthly, weekdays?: [1..7], until?: YYYY-MM-DD, count?: n}`)
* `reminded_at` DATETIME [NULLable] (UTC; the 15-minute reminder went out)
* `partner_id` VARCHAR(64) [NULLable] (Host: instance that made the booking through `api/rooms_share.php`; `user_id` is then `ext:<partner_id>`)
* `partner_name` VARCHAR(190) [NULLable] (Host: that instance's company title)
* `external_user_name` VARCHAR(190) [NULLable] (Host: who booked at the partner)
* `external_ref` VARCHAR(100) [NULLable] (Host: the partner's own reference)
* `remote_id` VARCHAR(50) [NULLable] (Consumer: id of the booking at the host; the row is a local mirror of it, on an external room)
* `created_at` DATETIME (UTC)
* `updated_at` DATETIME (UTC)

### `room_reservation_attendees`
Colleagues invited to a booking (the booker is implied, not listed).
* `reservation_id` VARCHAR(50) [PK] (References `room_reservations.id`)
* `user_id` VARCHAR(50) [PK] (References `users.id`)

### `meeting_room_partners`
Host: partner instances that have connected to a shared room (emptied when a new key is generated).
* `room_id` VARCHAR(50) [PK] (References `rooms.id`)
* `partner_id` VARCHAR(64) [PK] (`X-Koperniq-Instance-Id` of the caller)
* `partner_name` VARCHAR(190)
* `last_seen_at` DATETIME [NULLable] (UTC)

### `room_remote_cache`
Consumer: the host's `busy` answer per external room and window, valid 20 seconds (a stale one is shown when the host is unreachable).
* `room_id` VARCHAR(50) [PK]
* `window_key` VARCHAR(64) [PK] (md5 of the rounded window)
* `payload` MEDIUMTEXT (JSON)
* `fetched_at` DATETIME (UTC)

The shared columns are listed once in `public/api/rooms_schema.php` (migration + rollout healing; rooms never go through `sync.php`).

Module settings live in `system_settings.MEETING_ROOMS_SETTINGS`: `{ openMinute (480), closeMinute (1080), stepMinutes 15|30|60 (30), maxDaysAhead 0..365 (30), allowWeekends (false) }`.

### `agent_chat_bindings`
Backend-only Marveen security harness table pinning an external messaging conversation (`connector_id`, `chat_id`) to at most one CRM record (`agency_worker`, `lead`, `ticket`, or `group_watchdog`), preventing cross-user data leakage or phone/email hijacking. Never synced via `sync.php`.
* `connector_id` VARCHAR(64) [PK]
* `chat_id` VARCHAR(190) [PK]
* `channel_type` VARCHAR(32) (`whatsapp`, `messenger`, etc.)
* `is_group` TINYINT(1)
* `verified_phone_digits` VARCHAR(24) [NULLable] (populated ONLY from channel-authenticated 1-on-1 WhatsApp JIDs)
* `entity_type` ENUM('agency_worker','lead','ticket','group_watchdog')
* `entity_id` VARCHAR(100)
* `intake_state_json` TEXT [NULLable] (boolean presence of collected field keys for zero-PII-out channels)
* `synced_media_ids_json` TEXT [NULLable] (message/attachment IDs already copied into private storage)
* `last_escalation_task_id` VARCHAR(100) [NULLable]
* `last_escalation_category` VARCHAR(64) [NULLable]
* `last_escalation_at` DATETIME [NULLable]
* `created_at` DATETIME
* `updated_at` DATETIME

Portable Marveen Skill Packs are stored per instance in `system_settings.MARVEEN_SKILL_PACKS` (and mirrored to `uploads/.marveen/skills/<id>/`).

## 15. External Devices

### `device_screens`
Reusable screen layouts assignable to multiple devices of the same hardware model (`public/api/devices.php`). Never routed through `sync.php`; deletions unassign linked devices (`screen_id = NULL`) and leave a 30-day snapshot in `deleted_records`.
* `id` VARCHAR(64) [PK] (`scr-<16 hex>`)
* `name` VARCHAR(160) (Screen name)
* `model_key` VARCHAR(64) (Target hardware model key, e.g. `trmnl_og`, `trmnl_x`, `trmnl_byod`)
* `layout_json` MEDIUMTEXT [NULLable] (`TrmnlDashboardConfig` JSON: localization bar position + drag-and-drop sector widgets)
* `created_by_id` VARCHAR(64) [NULLable] (User id who created the screen)
* `created_at` DATETIME (UTC)
* `updated_at` DATETIME (UTC)

### `external_devices`
Hardware devices registered in the External Device Manager (`public/api/devices.php`). Never routed through `sync.php`; deletions use `api/devices.php?action=delete` and leave a 30-day snapshot in `deleted_records`.
* `id` VARCHAR(64) [PK] (`dev-<16 hex>`)
* `name` VARCHAR(160) (User-assigned device name)
* `model_key` VARCHAR(64) (Immutable code-defined catalog key from `ccrm_devices_catalog()`, e.g. `trmnl_og`, `trmnl_x`, `trmnl_byod`; manufacturer and device type are derived from this key)
* `screen_id` VARCHAR(64) [NULLable] (FK to `device_screens.id`, matching `model_key`)
* `mac_address` VARCHAR(32) [NULLable, UNIQUE] (Normalized `AA:BB:CC:DD:EE:FF` BYOS MAC address)
* `friendly_id` VARCHAR(16) [NULLable] (6-char TRMNL BYOS Friendly ID)
* `api_key_hash` VARCHAR(128) [NULLable] (SHA-256 hash of BYOS `Access-Token`)
* `battery_voltage` DECIMAL(4,2) [NULLable] (Latest battery voltage)
* `rssi` SMALLINT [NULLable] (Latest Wi-Fi signal strength in dBm)
* `fw_version` VARCHAR(32) [NULLable] (Latest firmware version)
* `last_seen_at` DATETIME [NULLable] (Latest BYOS check-in, UTC)
* `location` VARCHAR(160) [NULLable] (Optional physical location)
* `notes` TEXT [NULLable] (Optional plain-text notes)
* `config_json` MEDIUMTEXT [NULLable] (Device-specific configuration JSON)
* `created_by_id` VARCHAR(64) [NULLable] (User id who created the device)
* `created_at` DATETIME (UTC)
* `updated_at` DATETIME (UTC)

### `device_pairings`
Pending TRMNL BYOS devices that have polled `GET /api/trmnl/api/setup` and await pairing onto an `external_devices` row. Never routed through `sync.php`.
* `mac_address` VARCHAR(32) [PK] (Normalized `AA:BB:CC:DD:EE:FF`)
* `friendly_id` VARCHAR(16) (6-char pairing code displayed on the device)
* `api_key_hash` VARCHAR(128) (SHA-256 hash of issued `api_key`)
* `model_hint` VARCHAR(64) [NULLable]
* `fw_version` VARCHAR(32) [NULLable]
* `battery_voltage` DECIMAL(4,2) [NULLable]
* `rssi` SMALLINT [NULLable]
* `last_seen_at` DATETIME (UTC)
* `created_at` DATETIME (UTC)

### `backup_destinations`
Configured automated backup destinations (off-site targets, schedule, encryption, retention). Managed by `public/api/backups_schema.php` and backup endpoints; never routed through `sync.php`.
* `id` VARCHAR(64) [PK]
* `name` VARCHAR(191)
* `driver` VARCHAR(32)
* `format` VARCHAR(16) (Default: `'sqlite'`; `'sqlite'` | `'sql'`)
* `include_uploads` TINYINT(1) (Default: `0`)
* `is_enabled` TINYINT(1) (Default: `1`)
* `interval_minutes` INT (Default: `360`)
* `preferred_time` VARCHAR(5) [NULLable] (`HH:MM`)
* `preferred_weekday` TINYINT [NULLable]
* `skip_unchanged` TINYINT(1) (Default: `1`)
* `encryption_mode` VARCHAR(24) (Default: `'public_key'`; `'public_key'` | `'passphrase'` | `'none'`)
* `redact_secrets` TINYINT(1) (Default: `1`)
* `retention_mode` VARCHAR(24) (Default: `'append_only'`)
* `keep_remote_days` INT [NULLable]
* `config_json` MEDIUMTEXT [NULLable] (Driver configuration JSON; secrets stored as `enc:v1:*`)
* `last_run_at` DATETIME [NULLable]
* `last_ok_at` DATETIME [NULLable]
* `last_status` VARCHAR(24) [NULLable]
* `last_error` TEXT [NULLable]
* `last_data_version` VARCHAR(64) [NULLable]
* `created_at` DATETIME
* `updated_at` DATETIME

### `backup_runs`
Execution log of backup runs per destination. Transient state excluded from snapshots; never routed through `sync.php`.
* `id` BIGINT [PK, AUTO_INCREMENT]
* `destination_id` VARCHAR(64) [INDEX `idx_bkr_dest_started` (`destination_id`, `started_at`)]
* `trigger_source` VARCHAR(24)
* `format` VARCHAR(16) (Default: `'sqlite'`)
* `status` VARCHAR(24)
* `filename` VARCHAR(255) [NULLable]
* `remote_ref` VARCHAR(512) [NULLable]
* `table_count` INT (Default: `0`)
* `row_count` BIGINT (Default: `0`)
* `files_synced` INT (Default: `0`)
* `files_bytes` BIGINT (Default: `0`)
* `raw_bytes` BIGINT (Default: `0`)
* `uploaded_bytes` BIGINT (Default: `0`)
* `sha256` VARCHAR(64) [NULLable]
* `data_version` VARCHAR(64) [NULLable]
* `duration_ms` INT (Default: `0`)
* `error_message` TEXT [NULLable]
* `started_at` DATETIME
* `finished_at` DATETIME [NULLable]

### `backup_synced_files`
Incremental upload manifest tracking files already synced to each destination. Transient state excluded from snapshots; never routed through `sync.php`.
* `destination_id` VARCHAR(64) [PK part 1]
* `rel_path` VARCHAR(512) [PK part 2]
* `size_bytes` BIGINT
* `mtime` BIGINT
* `sha256` VARCHAR(64)
* `remote_ref` VARCHAR(512) [NULLable]
* `synced_at` DATETIME

### `backup_alert_settings`
Singleton alert configuration for backup failures. Never routed through `sync.php`.
* `id` TINYINT [PK]
* `enabled` TINYINT(1) (Default: `1`)
* `emails` TEXT [NULLable]
* `last_alert_at` DATETIME [NULLable]
* `updated_at` DATETIME [NULLable]

## Developer Specifications Module

Added in `public/api/dev_specs_schema.php` (registered in `ccrm_schema_fingerprint()`). Never routed through `sync.php`.

### `dev_specs`
* `id` VARCHAR(64) [PK]
* `code` VARCHAR(32) [UNIQUE] — Auto-generated `SPEC-YYYY-0001` identifier
* `title` VARCHAR(255)
* `content` LONGTEXT — Markdown specification body
* `client_id` VARCHAR(50) [NULLable, INDEX] — Optional link to `leads.id`
* `status` ENUM('draft','active','archived') (Default: `'active'`)
* `current_version` INT UNSIGNED (Default: `1`)
* `created_by`, `created_by_id`, `updated_by`, `updated_by_id`
* `created_at`, `updated_at` TIMESTAMP

### `dev_spec_versions`
* `id` VARCHAR(64) [PK]
* `spec_id` VARCHAR(64) [FK CASCADE -> `dev_specs.id`]
* `version` INT UNSIGNED [UNIQUE (`spec_id`, `version`)]
* `title` VARCHAR(255)
* `content` LONGTEXT
* `change_note` VARCHAR(500) [NULLable]
* `changed_by`, `changed_by_id`, `created_at`

### `dev_spec_attachments`
* `id` VARCHAR(64) [PK]
* `spec_id` VARCHAR(64) [FK CASCADE -> `dev_specs.id`]
* `file_name` VARCHAR(255), `mime_type` VARCHAR(120), `file_size` BIGINT UNSIGNED
* `storage_path` VARCHAR(255) — Opaque `ds_<24hex>.bin` in private `uploads/_dev_specs/`
* `uploaded_by`, `uploaded_by_id`, `created_at`

### `dev_spec_links`
* `id` VARCHAR(64) [PK]
* `spec_id` VARCHAR(64) [FK CASCADE -> `dev_specs.id`]
* `entity_type` ENUM('project','ticket','task')
* `entity_id` VARCHAR(64) [UNIQUE (`spec_id`, `entity_type`, `entity_id`)]
* `linked_by`, `linked_by_id`, `created_at`

### `dev_spec_reads`
* `spec_id` VARCHAR(64) [PK, FK CASCADE -> `dev_specs.id`]
* `user_id` VARCHAR(64) [PK]
* `last_seen_version` INT UNSIGNED (Default: `0`)
* `seen_at` DATETIME

## Advanced Tasks & Task Chains Module

Added in `public/api/task_chains_schema.php` (registered in `ccrm_schema_fingerprint()`). Uses existing `tasks.parent_task_id` for arbitrary-depth recursive subtasks (max depth 8).

### `task_dependencies`
* `id` VARCHAR(64) [PK]
* `task_id` VARCHAR(50) — Downstream task waiting on prerequisite
* `prerequisite_task_id` VARCHAR(50) — Upstream prerequisite task [UNIQUE (`task_id`, `prerequisite_task_id`)]
* `created_by`, `created_at`

### `task_chain_rules`
* `id` VARCHAR(64) [PK]
* `trigger_task_id` VARCHAR(50) [INDEX] — Primary anchor task
* `sort_order` INT (Default: `0`)
* `title` VARCHAR(255), `description` LONGTEXT, `priority` VARCHAR(20), `assignee_ids_json` TEXT
* `deadline_mode` ENUM('after_completion_workdays','after_completion_days','after_parent_deadline_workdays','after_parent_deadline_days','fixed_date') (Default: `'after_completion_workdays'`)
* `deadline_offset_days` INT (Default: `3`), `fixed_deadline` DATE [NULLable]
* `category`, `requires_conclusion` TINYINT(1), `inherit_links` TINYINT(1) (Default: `1`)
* `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`
* `dev_spec_ids_json`, `acceptance_criteria_json`, `subtasks_blueprint_json`, `next_rules_blueprint_json`
* `fired_at` DATETIME [NULLable], `spawned_task_id` VARCHAR(50) [NULLable, INDEX]
* `created_by`, `created_by_id`, `created_at`, `updated_at`

### `task_chain_rule_prerequisites`
* `rule_id` VARCHAR(64) [PK, FK CASCADE -> `task_chain_rules.id`]
* `prerequisite_task_id` VARCHAR(50) [PK, INDEX] — Enables multi-prerequisite fan-in rules

## Secondary Performance Indexes

Added in `public/api/schema.php` (`ccrm_schema_statements()` + idempotent `ccrm_apply_migrations()`) and `public/sync.php` (`ccrm_ensure_project_type_tables()`):

* `projects`: `idx_proj_lead (lead_id)`, `idx_proj_client (client_id)`, `idx_proj_status (status)`, `idx_proj_archived_created (archived, created_at)`
* `timeline_events`: `idx_event_lead_hidden_ts (lead_id, hidden, timestamp)`, `idx_event_type_hidden_ts (type, hidden, timestamp)`
* `proj_timeline_<type>`: `idx_ptl_project_ts (project_id, timestamp)` (applied to new dynamic tables in `ccrm_ensure_project_type_tables()` and existing `proj_timeline_%` tables in `ccrm_apply_migrations()`)
* `leads`: `idx_lead_client (client_id)`, `idx_lead_email (email)`, `idx_lead_company_id (company_id)`, `idx_lead_archived_created (archived, created_at)`
* `tasks`: `idx_task_archived_created (archived, created_at)`, `idx_task_owner (owner)`
* `meeting_notes`: `idx_meeting_date_created (date, created_at)`, `idx_meeting_lead (lead_id)`
* `tickets`: `idx_tickets_archived_created (archived, created_at)`
* `time_entries`: `idx_te_deleted_date (deleted_at, entry_date)`
* `error_logs`: `idx_error_logs_created (created_at)`
* `project_managers`: `idx_pm_user (user_id)`
* `project_employees`: `idx_pe_user (user_id)`
* `invoices_offers`: `idx_io_client (client_id)`


