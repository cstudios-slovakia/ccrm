import assert from 'node:assert/strict';
import test from 'node:test';
import { CHILD_REWRITES, findSyncDeletes, recordTables } from './sync-delete-guard.mjs';

test('sync.php deletes no business record today', () => {
  assert.deepEqual(findSyncDeletes(), []);
});

test('the record tables are read from the delete library and the recycle bin', () => {
  const tables = recordTables();
  for (const t of ['leads', 'projects', 'employees', 'orders', 'users', 'tickets', 'warehouse_items', 'client_contacts', 'project_types', 'invoices_offers']) {
    assert.ok(tables.has(t), t);
  }
});

test('a DELETE of a record table in sync.php is caught', () => {
  const bad = findSyncDeletes(undefined, '$pdo->exec("DELETE FROM `leads` WHERE id = 1");\n');
  assert.equal(bad.length, 1);
  assert.match(bad[0], /business record table/);
});

test('a DELETE of an unlisted table is caught, an allowed child rewrite is not', () => {
  assert.equal(findSyncDeletes(undefined, '$pdo->prepare("DELETE FROM `mystery_rows` WHERE x = ?");\n').length, 1);
  assert.deepEqual(findSyncDeletes(undefined, '$pdo->prepare("DELETE FROM `order_items` WHERE `order_id` = ?");\n'), []);
});

test('the library delete helpers are caught, comments are not', () => {
  assert.equal(findSyncDeletes(undefined, 'ccrm_delete_omitted($pdo, "leads", $ids);\n').length, 1);
  assert.deepEqual(findSyncDeletes(undefined, '// ccrm_delete_omitted() used to run here\n'), []);
});

test('a DELETE split over several lines, in lower case, or by TRUNCATE is caught', () => {
  assert.equal(findSyncDeletes(undefined, '$pdo->exec("DELETE\n    FROM `leads`\n WHERE id = 1");\n').length, 1);
  assert.equal(findSyncDeletes(undefined, '$pdo->exec("delete from leads where 1");\n').length, 1);
  assert.equal(findSyncDeletes(undefined, '$pdo->exec(\'delete l from leads l join tasks t on 1\');\n').length, 1);
  assert.equal(findSyncDeletes(undefined, '$pdo->exec("TRUNCATE TABLE tasks");\n').length, 1);
  assert.deepEqual(findSyncDeletes(undefined, '$pdo->prepare("DELETE\n FROM `order_items`\n WHERE `order_id` = ?");\n'), []);
  assert.deepEqual(findSyncDeletes(undefined, '/* DELETE FROM leads */\n// delete from leads\n'), []);
});

test('every allowed child rewrite has a reason', () => {
  for (const [table, why] of Object.entries(CHILD_REWRITES)) assert.ok(why.length > 10, table);
});
