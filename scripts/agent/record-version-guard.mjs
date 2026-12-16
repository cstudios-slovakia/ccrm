#!/usr/bin/env node
/**
 * Guard for record versions (docs/SYNC-SAFETY.md, phase 6), step "record versions" of `npm run check`.
 *
 * A versioned table (ccrm_rv_tables() in public/api/record_versions.php) counts a write in its `version`
 * column, and a tab's save is refused when it was based on an older one. That only holds when EVERY
 * writer counts. sync.php does it for everything it writes (ccrm_rv_begin / ccrm_rv_finish); this guard
 * reads every other file under public/ and fails when:
 *
 *   1. an UPDATE, REPLACE or INSERT ... ON DUPLICATE KEY UPDATE of a versioned table is not followed by
 *      ccrm_bump_version() / ccrm_rv_mark() within the next lines, and is not exempt;
 *   2. a file calls ccrm_bump_version() / ccrm_rv_mark() without requiring record_versions.php;
 *   3. sync.php lost one of its hooks, or a versioned table's CREATE TABLE has no `version` column.
 *
 * Exempt (a statement that is not an edit): it keeps `updated_at = updated_at` (backfills and bookkeeping
 * deliberately stay invisible to the conflict guard, and must stay invisible to this one), or it carries a
 * `rv-exempt: <reason>` comment in the statement or in the 300 characters before it. Whole files that are
 * one-off data migrations are listed below with their reason. A plain INSERT is never flagged: a new row
 * starts at version 0 and the first write after it counts.
 *
 *   node scripts/agent/record-version-guard.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUBLIC = join(ROOT, 'public');

/** Files that are one-off data migrations or the module itself: they run once per schema fingerprint, not per edit. */
export const EXEMPT_FILES = new Map([
  ['api/record_versions.php', 'the module itself'],
  ['api/schema.php', 'schema and migrations: run once per fingerprint'],
  ['api/schema_defaults.php', 'default-filling migration'],
  ['api/project_breakdown_migrations.php', 'one-off migration'],
  ['api/task_people_migrations.php', 'one-off migration'],
  ['api/adjustment_client_migration.php', 'one-off migration (and its undo)'],
  ['api/lead_client_backfill.php', 'backfill that keeps updated_at'],
  ['dump_schema.php', 'schema dump'],
  ['sync.php', 'central hooks (checked below)'],
]);
const SKIP_DIRS = new Set(['demo_seed', 'downloads', 'module-screenshots', 'update-screenshots']);
const LOOKAHEAD = 6000; // characters after the statement in which the bump must appear

/** Child lists whose rewrite is a write of the parent (ccrm_rv_child_tables()). */
export function childTables(src) {
  const body = /function ccrm_rv_child_tables\(\): array \{\s*return \[([\s\S]*?)\];/.exec(src)?.[1] ?? '';
  return [...body.matchAll(/'(\w+)'\s*=>\s*'(\w+)'/g)].map((m) => m[1]);
}

export function versionedTables(src) {
  const body = /function ccrm_rv_tables\(\): array \{\s*return \[([\s\S]*?)\];/.exec(src)?.[1] ?? '';
  return [...body.matchAll(/'(\w+)'\s*=>\s*'(\w+)'/g)].map((m) => ({ key: m[1], table: m[2] }));
}

function* phpFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) yield* phpFiles(p);
    } else if (name.endsWith('.php')) yield p;
  }
}

/**
 * The writes of versioned tables (and of their child lists) in one source text that count nothing.
 * A child-list write may be counted by a call just BEFORE it (a helper bumps first, then rewrites).
 */
export function unbumpedWrites(text, tables, children = []) {
  const names = tables.join('|');
  const kids = children.join('|');
  const re = new RegExp(
    `\\bUPDATE\\s+(?:IGNORE\\s+)?\`?(${names}${kids ? '|' + kids : ''})\`?(?=[\\s\`])|\\bREPLACE\\s+INTO\\s+\`?(${names}${kids ? '|' + kids : ''})\`?\\b|\\bINSERT\\s+(?:IGNORE\\s+)?INTO\\s+\`?(${names}${kids ? '|' + kids : ''})\`?[\\s(\`]${kids ? '|\\bDELETE\\s+FROM\\s+\`?(' + kids + ')\`?\\b' : ''}`,
    'gi',
  );
  const bumpRe = /ccrm_bump_version\(|ccrm_rv_mark\(/;
  const found = [];
  for (const m of text.matchAll(re)) {
    const table = (m[1] || m[2] || m[3] || m[4]).toLowerCase();
    const isChild = children.includes(table);
    const isInsert = m[3] !== undefined;
    const rest = text.slice(m.index);
    const end = rest.search(/->\s*(?:execute|exec|query)\s*\(|\bexec\s*\(/);
    const stmt = rest.slice(0, end === -1 ? 1500 : Math.min(end, 6000));
    if (isInsert && !isChild && !/ON\s+DUPLICATE\s+KEY\s+UPDATE/i.test(stmt)) continue;
    if (/`?updated_at`?\s*=\s*`?updated_at`?/i.test(stmt)) continue;
    const before = text.slice(Math.max(0, m.index - 300), m.index);
    if (/rv-exempt:/.test(stmt) || /rv-exempt:/.test(before)) continue;
    const after = text.slice(m.index + stmt.length, m.index + stmt.length + LOOKAHEAD);
    if (bumpRe.test(stmt) || bumpRe.test(after)) continue;
    if (isChild && bumpRe.test(text.slice(Math.max(0, m.index - 1500), m.index))) continue;
    const line = text.slice(0, m.index).split('\n').length;
    found.push({ line, table, snippet: stmt.replace(/\s+/g, ' ').slice(0, 110) });
  }
  return found;
}

export function runGuard(root = PUBLIC) {
  const problems = [];
  const mod = join(root, 'api', 'record_versions.php');
  const tables = versionedTables(readFileSync(mod, 'utf8'));
  if (tables.length < 10) problems.push(`api/record_versions.php: ccrm_rv_tables() lists ${tables.length} tables (expected the registry)`);
  const names = tables.map((t) => t.table);
  const kids = childTables(readFileSync(mod, 'utf8'));
  if (kids.length < 8) problems.push(`api/record_versions.php: ccrm_rv_child_tables() lists ${kids.length} tables (expected 8)`);

  for (const file of phpFiles(root)) {
    const rel = relative(root, file).split('\\').join('/');
    if (EXEMPT_FILES.has(rel)) continue;
    const text = readFileSync(file, 'utf8');
    for (const w of unbumpedWrites(text, names, kids)) {
      problems.push(`${rel}:${w.line}: write of \`${w.table}\` (a versioned table or a child list of one) never calls ccrm_bump_version(): ${w.snippet}`);
    }
    if (/\bccrm_(bump_version|rv_mark)\(/.test(text) && !/record_versions\.php/.test(text)) {
      problems.push(`${rel}: calls ccrm_bump_version()/ccrm_rv_mark() but does not require record_versions.php`);
    }
  }

  const sync = readFileSync(join(root, 'sync.php'), 'utf8');
  for (const hook of ['ccrm_rv_pull_begin(', 'ccrm_rv_pull_end(', 'ccrm_rv_begin(', 'ccrm_rv_finish(', 'ccrm_heal_record_versions(', 'ccrm_rv_base(']) {
    if (!sync.includes(hook)) problems.push(`sync.php: the hook ${hook}) is gone`);
  }
  const schema = readFileSync(join(root, 'api', 'schema.php'), 'utf8');
  for (const t of names) {
    const i = schema.indexOf('CREATE TABLE IF NOT EXISTS `' + t + '`');
    const block = i < 0 ? '' : schema.slice(i, schema.indexOf('ENGINE=', i));
    if (!/`version` INT UNSIGNED NOT NULL DEFAULT 0/.test(block)) problems.push(`api/schema.php: CREATE TABLE \`${t}\` has no \`version\` column`);
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const problems = runGuard();
  if (problems.length) {
    console.error(`record versions: ${problems.length} problem(s)\n` + problems.map((p) => `  ${p}`).join('\n'));
    console.error('\nA writer of a versioned table calls ccrm_bump_version($pdo, $table, $id) after its UPDATE (see api/record_versions.php).');
    process.exit(1);
  }
  console.log('record versions: every writer of a versioned table counts its write');
}
