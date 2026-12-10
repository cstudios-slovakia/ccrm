# SQL schema drift audit: writes the real table cannot take (Opus 5.5, high effort)

## Goal

Find, and fix, every place where PHP sends SQL that the table it targets cannot accept:
an unknown column, a value the column type refuses, or a multi-row write that can fail halfway
and leave partial data. Then extend `scripts/lib/sql-audit.mjs` so `npm run check` catches the
same shape next time. In production these bugs show up only as "Database error (ref xxxx)".

## Context / links

- Read `CLAUDE.md` and `.agents/rules/*.md` first; they apply in full (worktree, changelog
  fragments, 4-place DB rule, backend mirror, large files).
- **The bug that prompted this:** commit `38c8421c`, Koperniq task `tsk_4e0ccbbfb8e8cd0c`. The MCP
  tool `log_project_timeline_note` (`public/api/mcp_ext_crm_plus.php`) ran
  `INSERT INTO `{$table}` (..., `author`)` on `proj_timeline_<type>`. Those tables are created by
  `ccrm_ensure_project_type_tables()` in `public/sync.php`, which has no `author` column. Every
  call failed, and the `notes` row written just before was kept with no timeline entry.
- **Why the existing scanner missed it:** `node scripts/audit-undefined-symbols.mjs --sql`
  (logic in `scripts/lib/sql-audit.mjs`, baseline `scripts/agent/undefined-symbols-baseline.json`)
  builds its table model from `CREATE TABLE` / `ALTER TABLE` with **literal** names in
  `schema.php` and migrations. It does not see:
  1. tables whose name is built at runtime (`proj_data_` / `proj_timeline_` / `proj_gantt_` +
     type id, `sim<id>_*`, anything in `{$table}` or `"..." . $var`);
  2. tables created outside `schema.php` (`ccrm_ensure_project_type_tables()` in `sync.php`, the
     `ccrm_*_ensure_table()` helpers, `demo_seed/`, module installers);
  3. anything about values: ENUM members, VARCHAR lengths, NOT NULL without a default.
- The earlier audit this one complements is `docs/prompts/undefined-symbol-audit-1-opus.md`
  (class F). Do not redo its literal-name checks; take its findings as known.

## Scope

Audit `public/` only (`api/` and `sync.php` at the root are mirrors; run `npm run sync:backend`
after edits). Cover every HTTP endpoint, MCP tool (`mcp_ext_*.php`, `mcp_lists_*.php`), cron and
CLI path, `demo_seed/`, workflows and integrations.

Hunt these classes, each with its own pass and its own section in the report:

**A. Dynamic tables.** List every family of runtime-named tables and the one function that
creates each. Then list every SQL statement that targets a table of that family, and check
its column list against that function's `CREATE TABLE` + `ALTER ... ADD COLUMN` (custom `attr_*`
columns excepted: confirm those writes check `ccrm_column_exists` or `SHOW COLUMNS` first, as
`sync.php` and `mcp_crm_plus_create_gantt_item` do).

**B. Tables created in more than one place.** Where a table has a `CREATE TABLE` in more than one
file (schema.php, an `ensure` helper, a seeder, the RAG mirror), diff the column lists. A column
present in only one of them breaks on whichever install took the other path.

**C. Columns that exist nowhere for that table**, with interpolated table names resolved by hand
where the scanner cannot. Also compare against copy-paste neighbours: a column that exists on
`timeline_events` (e.g. `author`, `is_outgoing`, `task_id`) being written to a lookalike table
that lacks it is exactly how `38c8421c` happened.

**D. Value fits.** For each INSERT/UPDATE with user, AI or MCP input:
- ENUM columns: the value written must be one of the members (e.g. `timeline_events.type`; a
  new type added in code but not to the ENUM and its migration).
- VARCHAR(n): free text (titles, names, subjects, e-mail headers) must be cut with
  `mb_substr(..., n)` or validated; MySQL strict mode refuses an over-long value.
- NOT NULL without DEFAULT: every such column is in the INSERT list.
- DATETIME: the value is `Y-m-d H:i:s`, never ISO with `T`/offset.

**E. Partial writes.** Two or more dependent writes (record + its trace, parent + children,
delete-then-insert) with no transaction or savepoint, so a failure in the second leaves the first.
Respect the rule that DDL never runs inside a transaction (do it before `beginTransaction()`),
and use `$ownTx = !$pdo->inTransaction()` where a caller may already hold one.

**F. Swallowed errors that hide C–E.** `catch (\Throwable $e) {}` around a write that then reports
success. Do not change read-side best-effort catches (e.g. extras in `get_project`).

## Out of scope

- Literal-name findings already in `undefined-symbols-baseline.json` (unless you fix one in passing
  and remove its line).
- Frontend code, renaming columns, changing stored data or API/MCP response shapes.
- Version bump, build, deploy, push.

## Definition of done

- [ ] Report written to `docs/audits/sql-schema-drift-<date>.md`: one row per finding with
  `file:line`, class, the statement, the table definition it conflicts with, evidence that it
  fails (or why it cannot), and status (fixed / asked / false positive).
- [ ] Every **confirmed** finding fixed, each as its own commit or clearly separated, with a
  changelog fragment (name it without a `-prompt` suffix: `.gitignore` drops `*-prompt.md`).
- [ ] `scripts/lib/sql-audit.mjs` extended to cover at least A and B (model the dynamic families
  from their ensure functions and resolve `{$table}` when it is assigned from a known prefix
  helper such as `mcp_crm_plus_safe_project_table()`); unit tests in `scripts/**/*.test.mjs`
  include the `38c8421c` case as a fixture that must fail before the fix. Baseline only real
  false positives, each with a reason.
- [ ] Each fix that touches a write is exercised against real MySQL: a throwaway database on the
  dev stack (root in `ccrm-db-1`, `GRANT` it to the app user, pipe the script to
  `docker exec -i crm php`, then `DROP DATABASE` and confirm it is gone). Never use the dev or
  production database.
- [ ] PHP linted: `docker exec -i crm php -l < file`.
- [ ] `npm run check` passes; `npm run sync:backend` run.
- [ ] Committed on the worktree branch; not pushed.

## Pre-existing failures

- The 193 baselined findings in `scripts/agent/undefined-symbols-baseline.json` (as of
  2026-12-09). Do not count them as new.
- RBAC / persistence probes failing with "other side closed" on :8085 are known (keep-alive),
  not a regression.

## Stop and ask when

- A fix needs a new column or table (that is the 4-place rule, and a product decision about
  whether the data should be stored at all).
- A fix would change what a user sees, what an MCP tool returns, or rewrite existing rows.
- A finding's correct fix is ambiguous (drop the value, or add the column?).
- More than ~25 confirmed findings: report and propose batches before fixing.

## Report format

Under 400 words in chat: count per class, the commits (hash + subject), what the scanner now
covers, checks run with results, findings left open with the reason, open questions. Full detail
lives in the report file.

> Verify with `npm run check` and the throwaway-database runs. No browser QA, no push, no waiting
> for CI. Commit on your worktree branch; the orchestrator merges.
