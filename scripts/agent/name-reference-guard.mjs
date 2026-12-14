// Finds database columns that look like a reference by NAME (a person, a role, ...) with no id
// column beside them. Used by name-reference-guard.test.mjs; run directly to print the list:
//   node scripts/agent/name-reference-guard.mjs
// Rule: .agents/rules/identify-by-id.md. Reviewed exceptions: name-reference-baseline.json.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BASELINE_PATH = join(ROOT, 'scripts', 'agent', 'name-reference-baseline.json');

// A column whose name says "this holds who/what by name". Timestamps (`*_at`) never match.
const NAME_REF = /^(watchers_json|tag_name|tags_json|owner|assignee|assigned_user|assigned_to|assigned_employees|manager|author|reporter|approver|responsible|role|user_name|owner_name|assignee_name|author_name|manager_name|reporter_name|creator|creator_name|[a-z_]*_by|[a-z_]*_by_name|[a-z_]*user_name)$/;

/** The column list of a CREATE TABLE: from just after its "(" to the matching ")", skipping quoted text. */
function tableBody(src, start) {
  let depth = 1, quote = null;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '`') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return src.slice(start, i);
  }
  return src.slice(start);
}

/** Split a column list on the commas that are not inside brackets or quotes. */
function splitTopLevel(body) {
  const parts = []; let depth = 0, quote = null, last = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
    if (ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) { parts.push(body.slice(last, i)); last = i + 1; }
  }
  parts.push(body.slice(last));
  return parts;
}

/** Every `CREATE TABLE` and `ALTER TABLE ... ADD [COLUMN]` in the backend's PHP, as table => Set(columns). */
export function collectColumns(apiDir = join(ROOT, 'public', 'api')) {
  const tables = new Map();
  const add = (t, c) => { if (!tables.has(t)) tables.set(t, new Set()); tables.get(t).add(c); };
  const files = readdirSync(apiDir).filter((f) => f.endsWith('.php')).map((f) => join(apiDir, f));
  files.push(join(ROOT, 'public', 'sync.php'));
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/CREATE TABLE IF NOT EXISTS\s+`?(\w+)`?\s*\(/g)) {
      for (const line of splitTopLevel(tableBody(src, m.index + m[0].length))) {
        const c = line.match(/^\s*`(\w+)`\s+[A-Za-z]/) || line.match(/^\s*(\w+)\s+(?:VARCHAR|CHAR|TEXT|LONGTEXT|MEDIUMTEXT|JSON|INT|BIGINT|TINYINT|DATETIME|DATE|DECIMAL|ENUM)\b/i);
        if (c && !/^(PRIMARY|KEY|UNIQUE|INDEX|CONSTRAINT|FOREIGN)$/i.test(c[1])) add(m[1], c[1]);
      }
    }
    for (const m of src.matchAll(/ALTER TABLE\s+`?(\w+)`?\s+ADD(?:\s+COLUMN)?\s+`?(\w+)`?\s+[A-Za-z]/g)) add(m[1], m[2]);
    // ccrm_column_exists($pdo, 'table', 'column') next to an ALTER (healing helpers with variables)
    for (const m of src.matchAll(/ccrm_(?:add_column_if_missing|ensure_column)\(\s*\$\w+\s*,\s*'(\w+)'\s*,\s*'(\w+)'/g)) add(m[1], m[2]);
  }
  return tables;
}

/** The id column that would make `col` a label, if the table has one. */
export function idCounterpart(col, cols) {
  const base = col.replace(/_name$/, '');
  const candidates = [`${col}_id`, `${base}_id`, `${base}_ids_json`, `${col}_ids`, `${base}_ids`];
  if (/s_json$/.test(col)) candidates.push(col.replace(/s_json$/, '_ids_json'));
  if (col === 'user_name' || col.endsWith('_user_name')) candidates.push(col.replace(/user_name$/, 'user_id'));
  if (col === 'role') candidates.push('role_id');
  return candidates.find((c) => cols.has(c)) ?? null;
}

/** "table.column" for every name-reference column without an id beside it, sorted. */
export function findNameReferences(tables = collectColumns()) {
  const out = [];
  for (const [t, cols] of tables) {
    for (const c of cols) {
      if (NAME_REF.test(c) && !c.endsWith('_at') && !idCounterpart(c, cols)) out.push(`${t}.${c}`);
    }
  }
  return out.sort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const r of findNameReferences()) console.log(r);
}
