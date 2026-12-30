import test from "node:test";
import assert from "node:assert/strict";
import type { Task } from "../types";
import { buildRecursiveTaskTree, collectSubtasksFlat, rollupSubtaskCounts, wouldCreateParentCycle } from "./taskTree.ts";

const mkTask = (id: string, title: string, parentTaskId: string | null = null, status = "new"): Task => ({
  id,
  title,
  description: "",
  priority: "medium",
  deadline: "2026-12-31",
  status,
  owner: "Ada",
  parentTaskId,
  createdAt: "2026-12-30",
});

test("buildRecursiveTaskTree nests arbitrary levels and preserves orphan parent title", () => {
  const root = mkTask("t1", "Root");
  const c1 = mkTask("t2", "Child 1", "t1");
  const c1a = mkTask("t3", "Grandchild 1.1", "t2");
  const c1a1 = mkTask("t4", "Great-grandchild 1.1.1", "t3");
  const closedParent = mkTask("t-closed", "Closed Parent", null, "done");
  const orphan = mkTask("t5", "Orphan Open Child", "t-closed", "new");

  const tree = buildRecursiveTaskTree([root, c1, c1a, c1a1, orphan], [root, c1, c1a, c1a1, closedParent, orphan]);
  assert.equal(tree.length, 2);
  assert.equal(tree[0].task.id, "t1");
  assert.equal(tree[0].children[0].task.id, "t2");
  assert.equal(tree[0].children[0].children[0].task.id, "t3");
  assert.equal(tree[0].children[0].children[0].children[0].task.id, "t4");
  assert.equal(collectSubtasksFlat(tree[0]).length, 3);
  assert.equal(tree[1].task.id, "t5");
  assert.equal(tree[1].orphanParentTitle, "Closed Parent");
});

test("buildRecursiveTaskTree never drops tasks involved in a cycle", () => {
  const a = mkTask("a", "A", "b");
  const b = mkTask("b", "B", "a");
  const tree = buildRecursiveTaskTree([a, b]);
  const ids = new Set<string>();
  const walk = (nodes: typeof tree) => {
    for (const n of nodes) {
      ids.add(n.task.id);
      walk(n.children);
    }
  };
  walk(tree);
  assert.deepEqual([...ids].sort(), ["a", "b"]);
});

test("wouldCreateParentCycle rejects self, ancestor->descendant, and depth > 8", () => {
  const tasks = [
    mkTask("n1", "N1"),
    mkTask("n2", "N2", "n1"),
    mkTask("n3", "N3", "n2"),
    mkTask("n4", "N4", "n3"),
    mkTask("n5", "N5", "n4"),
    mkTask("n6", "N6", "n5"),
    mkTask("n7", "N7", "n6"),
    mkTask("n8", "N8", "n7"),
  ];
  assert.equal(wouldCreateParentCycle(tasks, "n1", "n1"), true);
  assert.equal(wouldCreateParentCycle(tasks, "n1", "n4"), true);
  assert.equal(wouldCreateParentCycle(tasks, "n9", "n8"), true);
  assert.equal(wouldCreateParentCycle(tasks, "n9", "n2"), false);
});

test("rollupSubtaskCounts counts nested open and done subtasks", () => {
  const tasks = [
    mkTask("r", "Root"),
    mkTask("s1", "S1", "r", "done"),
    mkTask("s2", "S2", "r", "new"),
    mkTask("s2a", "S2a", "s2", "done"),
    mkTask("s2b", "S2b", "s2", "in_progress"),
  ];
  const r = rollupSubtaskCounts(tasks, "r", (st) => st === "done");
  assert.deepEqual(r, { total: 4, done: 2, open: 2 });
});
