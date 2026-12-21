// A save never deletes a business record (docs/SYNC-SAFETY.md, phase 4). Records are deleted by
// api/record_delete.php (and the AI connector); public/sync.php is not allowed to. This check reads
// sync.php and fails when it
//   - runs `DELETE FROM` on a table the delete library or the recycle bin knows as a business record
//     (ccrm_record_delete_entities, ccrm_app_delete_entities, ccrm_deleted_entities), or
//   - runs `DELETE FROM` on any table that is not in CHILD_REWRITES below, or
//   - calls one of the library's delete helpers (ccrm_delete_omitted & co).
// It is wired into `npm run check` (scripts/agent/check.mjs, step "deletes"):
//   node scripts/agent/sync-delete-guard.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Tables sync.php may still DELETE FROM: rows that belong to ONE parent record and are rewritten
 * together with it from that record's own list, never a record of their own. Each entry says why it
 * cannot wipe a parent. A table is added here only with that reason (and after the parent's
 * own deletion is shown to go through api/record_delete.php).
 */
export const CHILD_REWRITES = {
  project_managers: 'managers/employees of one project, rewritten from that project (the project row is untouched)',
  project_employees: 'same as project_managers',
  lead_categories: 'category links of one lead, rewritten from that lead (the lead row is untouched)',
  task_tags: 'tag links of one task, rewritten from that task',
  meeting_tasks: 'action items of one meeting note, rewritten from that note',
  warehouse_movement_items: 'lines of one stock movement, rewritten from that movement',
  invoice_offer_items: 'lines of one invoice or offer, rewritten from that document',
  order_items: 'lines of one order, rewritten from that order',
  ticket_messages: 'messages of one ticket that the tab names in removedMessageIds (the agent removed the entry); a message merely missing from the tab\'s list is never deleted',
  ticket_task_links: 'task links of one ticket, rewritten from that ticket',
  // Dynamic tables of one project: `DELETE FROM `{$timelineTable}` WHERE project_id = ?` (savepoint-protected).
  '{$timelineTable}': 'timeline rows of one project, replaced from that project (savepoint-protected)',
  '{$ganttTable}': 'Gantt rows of one project, replaced from that project (savepoint-protected)',
};

/** Helpers of the delete library: sync.php must not call them. */
export const FORBIDDEN_CALLS = [
  'ccrm_delete_omitted', 'ccrm_filter_mass_delete', 'ccrm_delete_project_rows', 'ccrm_delete_ticket_rows',
  'ccrm_delete_item_prices', 'ccrm_delete_record_for_user', 'ccrm_app_delete_items', 'ccrm_delete_unified_entry_row_for_user',
];

const read = (root, rel) => readFileSync(join(root, rel), 'utf8');

/** Tables the delete library and the recycle bin know as business records. */
export function recordTables(root = ROOT) {
  const tables = new Set();
  for (const rel of ['public/api/record_delete_lib.php', 'public/api/record_delete_app_lib.php']) {
    for (const m of read(root, rel).matchAll(/'table'\s*=>\s*'([a-z_]+)'/g)) tables.add(m[1]);
  }
  const bin = read(root, 'public/api/deleted_records.php');
  const body = bin.slice(bin.indexOf('function ccrm_deleted_entities'));
  for (const m of body.slice(0, body.indexOf('];')).matchAll(/^\s*'([a-z_]+)'\s*=>/gm)) tables.add(m[1]);
  tables.add('leads'); tables.add('tasks'); tables.add('client_contacts');
  return tables;
}

/** Every `DELETE FROM <table>` and forbidden call in sync.php, with its line. */
export function findSyncDeletes(root = ROOT, source) {
  const src = source ?? read(root, 'public/sync.php');
  const records = recordTables(root);
  const problems = [];
  // Comment lines are blanked (keeping the line count), then the SQL is read across line breaks: a statement
  // split over several lines, in any case, is still a DELETE.
  const code = src
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('#') || trimmed.startsWith('/*') ? '' : line;
    })
    .join('\n');
  const lineAt = (index) => code.slice(0, index).split('\n').length;
  const report = (table, n) => {
    if (records.has(table)) problems.push(`public/sync.php:${n} deletes from \`${table}\`, a business record table: use api/record_delete.php`);
    else if (!(table in CHILD_REWRITES)) problems.push(`public/sync.php:${n} deletes from \`${table}\`, which is not an allowed child rewrite (scripts/agent/sync-delete-guard.mjs, CHILD_REWRITES)`);
  };
  const name = '`?(\\{\\$[A-Za-z_]+\\}|[A-Za-z0-9_]+)`?';
  // DELETE [LOW_PRIORITY|QUICK|IGNORE] [t1[, t2]] FROM <table>, over line breaks
  for (const m of code.matchAll(new RegExp(`\\bDELETE\\s+(?:(?:LOW_PRIORITY|QUICK|IGNORE)\\s+)*(?:[\\w\`.]+(?:\\s*,\\s*[\\w\`.]+)*\\s+)?FROM\\s+${name}`, 'gi'))) report(m[1], lineAt(m.index));
  for (const m of code.matchAll(new RegExp(`\\bTRUNCATE\\s+(?:TABLE\\s+)?${name}`, 'gi'))) report(m[1], lineAt(m.index));
  for (const fn of FORBIDDEN_CALLS) {
    for (const m of code.matchAll(new RegExp(`\\b${fn}\\s*\\(`, 'g'))) problems.push(`public/sync.php:${lineAt(m.index)} calls ${fn}(): a save never deletes a record`);
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const problems = findSyncDeletes();
  if (problems.length) {
    console.log(problems.join('\n'));
    process.exit(1);
  }
  console.log(`sync.php deletes no business record (${Object.keys(CHILD_REWRITES).length} child rewrites allowed)`);
}
