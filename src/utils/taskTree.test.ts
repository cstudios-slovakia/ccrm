import test from "node:test";
import assert from "node:assert/strict";
import type { Task } from "../types";
import {
  buildRecursiveTaskTree,
  collectSubtasksFlat,
  collectTaskHierarchy,
  filterTopLevelTasksInBucket,
  findTaskTreeRoot,
  getTaskLockState,
  resolveLiveTaskDeps,
  rollupSubtaskCounts,
  wouldCreateParentCycle,
} from "./taskTree.ts";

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

test("wouldCreateParentCycle rejects self, ancestor->descendant, and depth > 4", () => {
  const tasks = [
    mkTask("root", "Root"),
    mkTask("l1", "L1", "root"),
    mkTask("l2", "L2", "l1"),
    mkTask("l3", "L3", "l2"),
    mkTask("l4", "L4", "l3"),
  ];
  assert.equal(wouldCreateParentCycle(tasks, "root", "root"), true);
  assert.equal(wouldCreateParentCycle(tasks, "root", "l3"), true);
  assert.equal(wouldCreateParentCycle(tasks, "l4-new", "l3"), false);
  assert.equal(wouldCreateParentCycle(tasks, "l5-new", "l4"), true);
  assert.equal(wouldCreateParentCycle(tasks, "l3-new", "l2"), false);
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

test("filterTopLevelTasksInBucket nests same-bucket children, keeps orphans and cycles", () => {
  const root = mkTask("r", "Root");
  const child = mkTask("c1", "Child 1", "r");
  const grandchild = mkTask("c1a", "Grandchild", "c1");
  const orphan = mkTask("orph", "Orphan", "missing-parent");
  const cycA = mkTask("ca", "Cyc A", "cb");
  const cycB = mkTask("cb", "Cyc B", "ca");

  const top = filterTopLevelTasksInBucket([root, child, grandchild, orphan, cycA, cycB]);
  const ids = top.map((t) => t.id);
  assert.ok(ids.includes("r"));
  assert.ok(ids.includes("orph"));
  assert.ok(!ids.includes("c1"));
  assert.ok(!ids.includes("c1a"));
  assert.ok(ids.includes("ca") && ids.includes("cb"));
});

test("findTaskTreeRoot and collectTaskHierarchy resolve root and nested subtree", () => {
  const root = mkTask("r", "Root");
  const s1 = mkTask("s1", "Sub 1", "r", "done");
  const s2 = mkTask("s2", "Sub 2", "s1", "new");
  const solo = mkTask("solo", "Solo");
  const all = [root, s1, s2, solo];

  assert.equal(findTaskTreeRoot(all, "s2")?.id, "r");
  assert.equal(findTaskTreeRoot(all, "solo")?.id, "solo");
  assert.equal(findTaskTreeRoot(all, "missing"), null);

  const hier = collectTaskHierarchy(all, "s2");
  assert.ok(hier);
  assert.equal(hier.root.id, "r");
  assert.equal(hier.hasSubtasks, true);
  assert.equal(hier.tree.children[0].task.id, "s1");
  assert.equal(hier.tree.children[0].children[0].task.id, "s2");

  const soloHier = collectTaskHierarchy(all, "solo");
  assert.ok(soloHier);
  assert.equal(soloHier.hasSubtasks, false);
});

test("getTaskLockState locks direct tasks and descendant subtasks until prereqs are done", () => {
  const root = mkTask("r", "Root", null, "new");
  const sub = mkTask("s1", "Sub 1", "r", "new");
  const doneRoot = mkTask("done-r", "Done Root", null, "done");
  const all = [root, sub, doneRoot];
  const isDone = (st: string) => st === "done";

  const metaOpen = {
    r: {
      totalSubtasks: 1,
      openSubtasks: 1,
      totalPrerequisites: 1,
      openPrerequisites: 1,
      openPrerequisiteTitles: ["Stripe setup"],
      prerequisites: [{ id: "pre-1", title: "Stripe setup", status: "new", isDone: false }],
      queuedFollowups: 0,
      devSpecsCount: 0,
      hasSpecUpdate: false,
    },
    "done-r": {
      totalSubtasks: 0,
      openSubtasks: 0,
      totalPrerequisites: 1,
      openPrerequisites: 1,
      openPrerequisiteTitles: ["Stripe setup"],
      prerequisites: [{ id: "pre-1", title: "Stripe setup", status: "new", isDone: false }],
      queuedFollowups: 0,
      devSpecsCount: 0,
      hasSpecUpdate: false,
    },
  };

  const rootLock = getTaskLockState(root, all, metaOpen, isDone);
  assert.equal(rootLock.isLocked, true);
  assert.deepEqual(rootLock.openPrerequisites, [{ id: "pre-1", title: "Stripe setup" }]);

  // Subtask inherits lock from ancestor `r`
  const subLock = getTaskLockState(sub, all, metaOpen, isDone);
  assert.equal(subLock.isLocked, true);
  assert.deepEqual(subLock.openPrerequisites, [{ id: "pre-1", title: "Stripe setup" }]);

  // Already-done task is not locked
  assert.equal(getTaskLockState(doneRoot, all, metaOpen, isDone).isLocked, false);

  // Completed prerequisite unlocks both root and subtask
  const metaDone = {
    r: {
      ...metaOpen.r,
      openPrerequisites: 0,
      openPrerequisiteTitles: [],
      prerequisites: [{ id: "pre-1", title: "Stripe setup", status: "done", isDone: true }],
    },
  };
  assert.equal(getTaskLockState(root, all, metaDone, isDone).isLocked, false);
  assert.equal(getTaskLockState(sub, all, metaDone, isDone).isLocked, false);
});

test("resolveLiveTaskDeps and getTaskLockState react immediately to live status changes", () => {
  const isDone = (st: string) => st === "done";
  const preOpen = mkTask("pre-1", "Stripe setup (live)", null, "new");
  const preDone = mkTask("pre-1", "Stripe setup (live)", null, "done");
  const root = mkTask("r", "Launch Billing", null, "new");
  const sub = mkTask("s1", "Webhook handler", "r", "new");

  // Stale server snapshot still says pre-1 is open
  const staleOpenMeta = {
    r: {
      totalSubtasks: 1,
      openSubtasks: 1,
      totalPrerequisites: 1,
      openPrerequisites: 1,
      openPrerequisiteTitles: ["Stripe setup"],
      prerequisites: [{ id: "pre-1", title: "Stripe setup", status: "new", isDone: false }],
      queuedFollowups: 0,
      devSpecsCount: 0,
      hasSpecUpdate: false,
    },
  };

  // Completing pre-1 in memory immediately unlocks root and descendant subtask
  const liveAfterComplete = [preDone, root, sub];
  assert.equal(getTaskLockState(root, liveAfterComplete, staleOpenMeta, isDone).isLocked, false);
  assert.deepEqual(getTaskLockState(root, liveAfterComplete, staleOpenMeta, isDone).openPrerequisites, []);
  assert.equal(getTaskLockState(sub, liveAfterComplete, staleOpenMeta, isDone).isLocked, false);

  // resolveLiveTaskDeps updates status/isDone/title for present tasks and preserves absent ones
  const resolved = resolveLiveTaskDeps(
    [
      { id: "pre-1", title: "Stripe setup", status: "new", isDone: false },
      { id: "hidden-1", title: "Hidden task", status: "new", isDone: false },
    ],
    liveAfterComplete,
    isDone,
  );
  assert.deepEqual(resolved, [
    { id: "pre-1", title: "Stripe setup (live)", status: "done", isDone: true },
    { id: "hidden-1", title: "Hidden task", status: "new", isDone: false },
  ]);

  // If 1 visible prereq finishes while 1 RBAC-hidden prereq is still open, lock MUST remain
  const mixedMeta = {
    r: {
      ...staleOpenMeta.r,
      totalPrerequisites: 2,
      openPrerequisites: 2, // 1 visible + 1 hidden
    },
  };
  assert.equal(getTaskLockState(root, liveAfterComplete, mixedMeta, isDone).isLocked, true);
  assert.deepEqual(getTaskLockState(root, liveAfterComplete, mixedMeta, isDone).openPrerequisites, []);

  // Reopening pre-1 in memory immediately re-locks root and subtask even with stale isDone: true snapshot
  const staleDoneMeta = {
    r: {
      ...staleOpenMeta.r,
      openPrerequisites: 0,
      openPrerequisiteTitles: [],
      prerequisites: [{ id: "pre-1", title: "Stripe setup", status: "done", isDone: true }],
    },
  };
  const liveAfterReopen = [preOpen, root, sub];
  const relocked = getTaskLockState(root, liveAfterReopen, staleDoneMeta, isDone);
  assert.equal(relocked.isLocked, true);
  assert.deepEqual(relocked.openPrerequisites, [{ id: "pre-1", title: "Stripe setup (live)" }]);
  assert.equal(getTaskLockState(sub, liveAfterReopen, staleDoneMeta, isDone).isLocked, true);
});
