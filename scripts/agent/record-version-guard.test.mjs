import assert from 'node:assert/strict';
import test from 'node:test';
import { runGuard, unbumpedWrites } from './record-version-guard.mjs';

const T = ['leads', 'projects'];
const KIDS = [{ child: 'project_managers', parent: 'projects' }];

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

test('a bump of ANOTHER table, or in ANOTHER function, does not clear a write', () => {
  const wrongTable = '$pdo->prepare("UPDATE leads SET a = 1 WHERE id = ?")->execute([$i]);\nccrm_bump_version($pdo, \'projects\', $p);\n';
  assert.equal(unbumpedWrites(wrongTable, T, KIDS).length, 1);
  const otherFunction = 'function a($pdo) {\n  $pdo->prepare("UPDATE leads SET a = 1 WHERE id = ?")->execute([$i]);\n}\nfunction b($pdo) {\n  ccrm_bump_version($pdo, \'leads\', $i);\n}\n';
  assert.equal(unbumpedWrites(otherFunction, T, KIDS).length, 1, 'a bump a function away is not "after the write"');
  const sameFunction = 'function a($pdo) {\n  $pdo->prepare("UPDATE leads SET a = 1 WHERE id = ?")->execute([$i]);\n  ccrm_bump_version($pdo, \'leads\', $i);\n}\n';
  assert.equal(unbumpedWrites(sameFunction, T, KIDS).length, 0);
});

test('a bump far below the write (past the window) does not clear it', () => {
  const far = '$pdo->prepare("UPDATE leads SET a = 1 WHERE id = ?")->execute([$i]);\n' + '// filler\n'.repeat(500) + 'ccrm_bump_version($pdo, \'leads\', $i);\n';
  assert.equal(unbumpedWrites(far, T, KIDS).length, 1);
});

test('a child table of a project written under a dynamic name is found (proj_gantt_*, proj_timeline_*, $ganttTable)', () => {
  const lit = '$pdo->prepare("INSERT INTO `proj_gantt_{$safeId}` (id, project_id) VALUES (?, ?)")->execute([$i, $p]);';
  assert.equal(unbumpedWrites(lit, T, KIDS).length, 1);
  const tl = '$pdo->prepare("DELETE FROM `proj_timeline_" . $safe . "` WHERE project_id = ?")->execute([$p]);';
  assert.equal(unbumpedWrites(tl, T, KIDS).length, 1);
  const variable = '$ins = $pdo->prepare("INSERT INTO `{$ganttTable}` (id, project_id) VALUES (?, ?)");\n$ins->execute([$i, $p]);\n';
  assert.equal(unbumpedWrites(variable, T, KIDS).length, 1, 'the real realtime_session.php case: a milestone row with no bump');
  assert.equal(unbumpedWrites(variable + "ccrm_bump_version($pdo, 'projects', $p);\n", T, KIDS).length, 0);
  assert.equal(unbumpedWrites('// rv-exempt: new project\n' + variable, T, KIDS).length, 0, 'an exemption on the line above');
  assert.equal(unbumpedWrites('$pdo->prepare("UPDATE `{$table}` SET level = ? WHERE id = ?")->execute([$l, $i]);', T, KIDS).length, 0, 'a generic $table is not guessed at');
});

test('an exemption must sit next to the statement, not somewhere above it', () => {
  const far = '// rv-exempt: far away\n' + '$x = 1;\n'.repeat(10) + '$pdo->prepare("UPDATE leads SET a = 1 WHERE id = ?")->execute([$i]);\n';
  assert.equal(unbumpedWrites(far, T, KIDS).length, 1);
});

test('the repository passes its own guard', () => {
  assert.deepEqual(runGuard(), []);
});
