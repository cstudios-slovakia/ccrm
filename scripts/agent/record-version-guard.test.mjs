import assert from 'node:assert/strict';
import test from 'node:test';
import { runGuard, unbumpedWrites } from './record-version-guard.mjs';

const T = ['leads', 'projects'];
const KIDS = ['project_managers'];

test('an UPDATE of a versioned table with no bump is flagged', () => {
  const src = '<?php\n$pdo->prepare("UPDATE `leads` SET name = ? WHERE id = ?")->execute([$n, $id]);\n';
  assert.equal(unbumpedWrites(src, T, KIDS).length, 1);
});

test('a bump after the statement clears it, and so does a deliberate exemption', () => {
  const bumped = '$pdo->prepare("UPDATE leads SET status = ? WHERE id = ?")->execute([$s, $id]);\nccrm_bump_version($pdo, \'leads\', $id);\n';
  assert.equal(unbumpedWrites(bumped, T, KIDS).length, 0);
  const exempt = '// rv-exempt: derived\n$pdo->prepare("UPDATE leads SET x = 1 WHERE id = ?")->execute([$id]);\n';
  assert.equal(unbumpedWrites(exempt, T, KIDS).length, 0);
  const silent = '$pdo->prepare("UPDATE `leads` SET `y` = ?, `updated_at` = `updated_at` WHERE id = ?")->execute([1, $id]);\n';
  assert.equal(unbumpedWrites(silent, T, KIDS).length, 0, 'a bookkeeping write that keeps updated_at is not an edit');
});

test('a plain INSERT is fine, an upsert is not', () => {
  assert.equal(unbumpedWrites('$pdo->prepare("INSERT INTO projects (id) VALUES (?)")->execute([$i]);', T, KIDS).length, 0);
  assert.equal(unbumpedWrites('$pdo->prepare("INSERT INTO projects (id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)")->execute([$i, $n]);', T, KIDS).length, 1);
});

test('a child list rewrite counts as a write of the parent, a bump just before it is enough', () => {
  const src = 'ccrm_bump_version($pdo, \'projects\', $p);\n$pdo->prepare("DELETE FROM `project_managers` WHERE `project_id` = ?")->execute([$p]);\n';
  assert.equal(unbumpedWrites(src, T, KIDS).length, 0);
  assert.equal(unbumpedWrites('$pdo->prepare("DELETE FROM `project_managers` WHERE `project_id` = ?")->execute([$p]);', T, KIDS).length, 1);
});

test('the repository passes its own guard', () => {
  assert.deepEqual(runGuard(), []);
});
