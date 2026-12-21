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
 *   3. sync.php lost one of its hooks, the announcement header or the client's fetch tap is gone, or a versioned table's CREATE TABLE has no `version` column.
 *
 * Exempt (a statement that is not an edit): it keeps `updated_at = updated_at` (backfills and bookkeeping
 * deliberately stay invisible to the conflict guard, and must stay invisible to this one), or it carries a
 * `rv-exempt: <reason>` comment in the statement or in the 300 characters before it. Whole files that are
 * one-off data migrations are listed below with their reason. A plain INSERT is never flagged: a new row
 * starts at version 0 and the first write after it counts.
 *
 *   node scripts/agent/record-version-guard.mjs
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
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
const BUMP_WINDOW = 3000; // characters after the statement, inside the same function, in which the bump must appear

/** Child lists whose rewrite is a write of the parent (ccrm_rv_child_tables()): child table => parent table. */
export function childTables(src) {
  const body = /function ccrm_rv_child_tables\(\): array \{\s*return \[([\s\S]*?)\];/.exec(src)?.[1] ?? '';
  return [...body.matchAll(/'(\w+)'\s*=>\s*'(\w+)'/g)].map((m) => ({ child: m[1], parent: m[2] }));
}

export function versionedTables(src) {
  const body = /function ccrm_rv_tables\(\): array \{\s*return \[([\s\S]*?)\];/.exec(src)?.[1] ?? '';
  return [...body.matchAll(/'(\w+)'\s*=>\s*'(\w+)'/g)].map((m) => ({ key: m[1], table: m[2] }));
}

function* phpFiles(dir, skip = SKIP_DIRS) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!skip.has(name)) yield* phpFiles(p, skip);
    } else if (name.endsWith('.php')) yield p;
  }
}

/** Dynamic child tables of a project (one set per project type): proj_gantt_<type>, proj_timeline_<type>, proj_data_<type>. */
const DYNAMIC_PROJECT_CHILD = 'proj_(?:gantt|timeline|data)_';

/**
 * The writes of versioned tables (and of their child lists) in one source text that count nothing.
 *
 * A write is flagged unless, in the SAME FUNCTION and within BUMP_WINDOW characters after it (or, for a child list, up
 * to 1500 characters before: a helper may bump first and then rewrite), there is a ccrm_bump_version() / ccrm_rv_mark()
 * of the right table (the parent, for a child list; any table when the call names it with a variable). Tables are found
 * by literal name, by the dynamic project names (proj_gantt_*, proj_timeline_*, proj_data_*) and by a variable used as a
 * table name (`{$table}`, `$table`), which can be anything and so needs a bump or an exemption.
 *
 * Exempt: `updated_at = updated_at` (bookkeeping that is deliberately invisible), or a `rv-exempt: reason` comment on the
 * statement's own line or one of the 2 lines above it.
 *
 * @param {string} text
 * @param {string[]} tables versioned table names
 * @param {Array<string|{child:string,parent:string}>} children child lists (with their parent)
 */
export function unbumpedWrites(text, tables, children = []) {
  const kids = children.map((c) => (typeof c === 'string' ? { child: c, parent: null } : c));
  const parentOf = new Map(kids.map((k) => [k.child, k.parent]));
  const lit = [...tables, ...kids.map((k) => k.child)].join('|');
  // A variable used as a table name is flagged when its NAME says it holds a project's child table (a generic `$table` could be
  // anything, and the dozens of category / registry helpers that use one would drown the real findings).
  const VAR_CHILD = '(?:gantt|timeline|data)(?:_?table|_?tbl)?|\\w*proj\\w*table|\\w*(?:gantt|timeline)\\w*';
  const name = `\`?(${lit}|${DYNAMIC_PROJECT_CHILD}[\\w{}$>\\-\\[\\]']*|\\{\\$(?:${VAR_CHILD})\\}|\\$(?:${VAR_CHILD})(?=\`?\\s+(?:SET|WHERE|VALUES)\\b|\`?\\s*\\())\`?`;
  const re = new RegExp(
    `\\bUPDATE\\s+(?:IGNORE\\s+)?${name}(?=[\\s\`"'])|\\bREPLACE\\s+INTO\\s+${name}(?=[\\s(\`"'])|\\bINSERT\\s+(?:IGNORE\\s+)?INTO\\s+${name}(?=[\\s(\`"'])|\\bDELETE\\s+FROM\\s+${name}(?=[\\s\`"'])`,
    'gi',
  );
  const functions = [...text.matchAll(/^[ \t]*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?\w+\s*\(/gm)].map((m) => m.index);
  const scopeOf = (i) => {
    let start = 0;
    let end = text.length;
    for (const f of functions) {
      if (f <= i) start = f;
      else { end = f; break; }
    }
    return [start, end];
  };
  const bumpRe = /ccrm_(?:bump_version|rv_mark)\(\s*(?:\$\w+\s*,\s*)?(?:'(\w+)'|"(\w+)"|[^,)]+)/g;
  const found = [];
  for (const m of text.matchAll(re)) {
    const verb = m[0].trim().split(/\s+/)[0].toUpperCase();
    const raw = (m[1] || m[2] || m[3] || m[4]);
    const target = raw.toLowerCase();
    const dynamicProject = new RegExp(`^${DYNAMIC_PROJECT_CHILD}`).test(target);
    const variable = target.startsWith('$') || target.startsWith('{$'); // named like a project child table (see VAR_CHILD)
    const isChild = parentOf.has(target) || dynamicProject || variable;
    const parent = (dynamicProject || variable) ? 'projects' : (parentOf.get(target) ?? (tables.includes(target) ? target : null));
    const isInsert = verb === 'INSERT';
    const isDelete = verb === 'DELETE';
    const rest = text.slice(m.index);
    const end = rest.search(/->\s*(?:execute|exec|query)\s*\(|\bexec\s*\(/);
    const stmt = rest.slice(0, end === -1 ? 1500 : Math.min(end, 6000));
    if (isInsert && !isChild && !variable && !/ON\s+DUPLICATE\s+KEY\s+UPDATE/i.test(stmt)) continue; // a plain insert of a record: a new row starts at version 0
    if (isDelete && !isChild && !variable) continue; // deleting a record is not an edit of it
    if (/`?updated_at`?\s*=\s*`?updated_at`?/i.test(stmt)) continue;
    const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
    const twoAbove = text.lastIndexOf('\n', Math.max(0, lineStart - 2));
    const near = text.slice(text.lastIndexOf('\n', Math.max(0, twoAbove - 1)) + 1, m.index);
    if (/rv-exempt:/.test(stmt) || /rv-exempt:/.test(near)) continue;
    const [fs, fe] = scopeOf(m.index);
    const from = isChild ? Math.max(fs, m.index - 1500) : m.index;
    const to = Math.min(fe, m.index + stmt.length + BUMP_WINDOW);
    let ok = false;
    for (const b of text.slice(from, to).matchAll(bumpRe)) {
      const named = (b[1] || b[2] || '').toLowerCase();
      if (!named || variable || parent === null || named === parent) { ok = true; break; }
    }
    if (ok) continue;
    const line = text.slice(0, m.index).split('\n').length;
    found.push({ line, table: target, snippet: stmt.replace(/\s+/g, ' ').slice(0, 110) });
  }
  return found;
}

export function runGuard(root = PUBLIC, scriptsDir = join(root, '..', 'scripts')) {
  const problems = [];
  const mod = join(root, 'api', 'record_versions.php');
  const tables = versionedTables(readFileSync(mod, 'utf8'));
  if (tables.length < 10) problems.push(`api/record_versions.php: ccrm_rv_tables() lists ${tables.length} tables (expected the registry)`);
  const names = tables.map((t) => t.table);
  const kids = childTables(readFileSync(mod, 'utf8'));
  if (kids.length < 8) problems.push(`api/record_versions.php: ccrm_rv_child_tables() lists ${kids.length} tables (expected 8)`);

  const files = [...phpFiles(root).map((f) => [f, relative(root, f).split('\\').join('/')])];
  // CLI tools under scripts/ write too (seeds, repairs, backfills); test files build their own scratch data.
  if (existsSync(scriptsDir)) for (const f of phpFiles(scriptsDir)) if (!/^test-/.test(basename(f))) files.push([f, 'scripts/' + relative(scriptsDir, f).split('\\').join('/')]);
  for (const [file, rel] of files) {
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
  for (const hook of ['ccrm_rv_pull_begin(', 'ccrm_rv_pull_end(', 'ccrm_rv_begin(', 'ccrm_rv_finish(', 'ccrm_rv_probe(', 'ccrm_rv_answer(', 'ccrm_heal_record_versions(', 'ccrm_rv_base(']) {
    if (!sync.includes(hook)) problems.push(`sync.php: the hook ${hook}) is gone`);
  }
  if (!readFileSync(join(root, 'api', 'record_versions.php'), 'utf8').includes('X-Record-Versions')) problems.push('api/record_versions.php: the X-Record-Versions announcement is gone (a tab would hold versions its own requests bumped)');
  const mainTsx = join(root, '..', 'src', 'main.tsx');
  if (existsSync(mainTsx) && !readFileSync(mainTsx, 'utf8').includes('installRecordVersionTap(')) problems.push('src/main.tsx: installRecordVersionTap() is gone (the tab would not drop versions its own requests bumped)');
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
