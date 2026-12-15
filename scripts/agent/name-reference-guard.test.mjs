// Guard: a database column that references a person/role/tag BY NAME needs an id beside it,
// or a reviewed entry in name-reference-baseline.json saying why not (class A/B/C/D, see
// .agents/rules/identify-by-id.md). A renamed record must not break what points at it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BASELINE_PATH, collectColumns, findNameReferences, idCounterpart } from './name-reference-guard.mjs';

const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
const reviewed = new Map(baseline.entries.map((e) => [e.column, e]));

test('no new name-reference column without an id beside it', () => {
  const found = findNameReferences();
  const fresh = found.filter((c) => !reviewed.has(c));
  assert.deepEqual(fresh, [], `These columns look like a reference by name with no id column beside them:\n  ${fresh.join('\n  ')}\n`
    + 'Store the referenced record\'s id (rule: .agents/rules/identify-by-id.md). If the column really is a snapshot, an enum or free text, '
    + 'add it to scripts/agent/name-reference-baseline.json with its class and reason.');
});

test('the baseline lists only columns that still need it', () => {
  const found = new Set(findNameReferences());
  const stale = [...reviewed.keys()].filter((c) => !found.has(c));
  assert.deepEqual(stale, [], `Remove these from scripts/agent/name-reference-baseline.json (they have an id now, or are gone):\n  ${stale.join('\n  ')}`);
});

test('every baseline entry is classified and explained', () => {
  for (const e of baseline.entries) {
    assert.match(e.class, /^(A|B|C|D|ID)$/, `${e.column}: class must be A, B, C, D or ID`);
    assert.ok(typeof e.reason === 'string' && e.reason.length > 10, `${e.column}: give a reason`);
  }
});

test('the scanner sees an id column as the identity of its name column', () => {
  const cols = new Set(['owner', 'owner_id', 'assignee_name', 'assignee_id', 'user_name', 'created_by', 'created_by_id']);
  assert.equal(idCounterpart('owner', cols), 'owner_id');
  assert.equal(idCounterpart('assignee_name', cols), 'assignee_id');
  assert.equal(idCounterpart('created_by', cols), 'created_by_id');
  assert.equal(idCounterpart('user_name', new Set(['user_name', 'user_id'])), 'user_id');
  assert.equal(idCounterpart('owner', new Set(['owner'])), null);
  // The task family is the worked example: its name columns now have ids.
  const tables = collectColumns();
  for (const [t, c] of [['tasks', 'owner'], ['tasks', 'created_by'], ['tasks', 'completed_by'], ['task_assignees', 'user_name'], ['tickets', 'assignee_name'], ['tickets', 'watchers_json']]) {
    assert.ok(idCounterpart(c, tables.get(t) ?? new Set()), `${t}.${c} should have an id column beside it`);
  }
});

test('a new name-only column is caught; one with its id is not', () => {
  const tables = new Map([['invoices_x', new Set(['id', 'approved_by', 'manager', 'manager_id', 'title', 'created_at'])]]);
  assert.deepEqual(findNameReferences(tables), ['invoices_x.approved_by']);
});
